/**
 * The model request for the Kundenbereich summaries (Anbieterprofil, Zielkunden): the source
 * text, the forced tool and the check of the answer. Pure: the call is passed in, so
 * scripts/test-client-portal-profile.ts runs it with a fake model. The server side
 * (./profile-summary.ts) loads the sources and passes the workshop helper's call.
 */
import type Anthropic from "@anthropic-ai/sdk";

import {
  ANBIETER_PROFILE_SECTIONS,
  normalizeAnbieterSections,
  normalizeZielkundenCards,
  ZIELKUNDEN_MAX_CARDS,
  type AnbieterProfileSection,
  type ClientProfileKind,
  type ClientProfileSources,
  type ZielkundenCard,
} from "@/lib/dt/client-portal/profile";
import type { WorkshopToolCall } from "@/lib/dt/transcripts/avatar-plan-llm";

export type ProfileSourceBundle = {
  organisationName: string;
  websiteUrl: string;
  /** "PLZ Ort" from the Kontaktdaten, when known. */
  place: string;
  /** `dt_workshop_corpus.anbieter` (status: proposed, approved, stale or empty). */
  workshop: { status: string; points: Array<{ label: string; current: string }> };
  /** The newest completed Anbieter-Fragebogen, answered questions only. */
  fragebogen: { title: string; facts: Array<{ label: string; stepTitle?: string | null; value: string }> } | null;
  /** Anbieterwissen and Wunschkunden from the evaluated transcripts (already formatted). */
  transcripts: string;
  /** Enabled persona agents (no SEO advisor, no default twin, no Mix). */
  agents: Array<{ id: string; name: string; role: string; description: string }>;
};

const AGENT_TEXT_MAX = 4_000;
const FACT_VALUE_MAX = 1_500;
const PROMPT_MAX = 150_000;

export const PROFILE_SUMMARY_TIMEOUT_MS = 200_000;

export function profileSourcesSummary(bundle: ProfileSourceBundle): ClientProfileSources {
  return {
    workshopPoints: bundle.workshop.points.filter((point) => point.current.trim()).length,
    workshopStatus: bundle.workshop.status || null,
    fragebogenTitle: bundle.fragebogen?.title ?? null,
    fragebogenFacts: bundle.fragebogen?.facts.length ?? 0,
    transcripts: bundle.transcripts.trim().length > 0,
    agents: bundle.agents.length,
  };
}

/** Null when there is something to summarise, else why not (for the admin). */
export function missingProfileSourcesMessage(kind: ClientProfileKind, bundle: ProfileSourceBundle): string | null {
  const s = profileSourcesSummary(bundle);
  if (kind === "anbieter") {
    return s.workshopPoints > 0 || s.fragebogenFacts > 0 || s.transcripts
      ? null
      : "Keine Quellen: Weder Anbieter-Auswertung aus den Workshops noch ausgefüllter Anbieter-Fragebogen noch ausgewertete Transkripte.";
  }
  return s.agents > 0 || s.transcripts
    ? null
    : "Keine Quellen: Keine Zielgruppen-Agenten und keine ausgewerteten Transkripte mit Wunschkunden.";
}

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max).trimEnd()} …[gekürzt]` : t;
}

const WORKSHOP_STATUS_LABEL: Record<string, string> = {
  approved: "vom Team freigegeben",
  proposed: "Vorschlag, noch nicht freigegeben",
  stale: "veraltet, neue Gespräche noch nicht ausgewertet",
};

function sourceBlocks(kind: ClientProfileKind, bundle: ProfileSourceBundle): string {
  const blocks: string[] = [];
  blocks.push(
    [
      "# Betrieb",
      `Name: ${bundle.organisationName}`,
      bundle.websiteUrl ? `Website: ${bundle.websiteUrl}` : "",
      bundle.place ? `Ort laut Kontaktdaten: ${bundle.place}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );

  if (kind === "zielkunden" && bundle.agents.length > 0) {
    blocks.push(
      [
        "# Zielgruppen-Agenten (Personas, die unser Team aus den Workshops gebaut hat)",
        ...bundle.agents.map((agent) =>
          [
            `## ${agent.name}${agent.role ? ` (${agent.role})` : ""}`,
            `agent_id: ${agent.id}`,
            clip(agent.description, AGENT_TEXT_MAX) || "(keine Beschreibung)",
          ].join("\n"),
        ),
      ].join("\n\n"),
    );
  }

  const points = bundle.workshop.points.filter((point) => point.current.trim());
  if (points.length > 0) {
    const status = WORKSHOP_STATUS_LABEL[bundle.workshop.status] ?? "";
    blocks.push(
      [
        `# Anbieter-Auswertung aus den Workshops${status ? ` (${status})` : ""}`,
        ...points.map((point) => `## ${point.label}\n${point.current.trim()}`),
      ].join("\n\n"),
    );
  }

  if (bundle.fragebogen && bundle.fragebogen.facts.length > 0) {
    blocks.push(
      [
        `# Anbieter-Fragebogen „${bundle.fragebogen.title}“ (vom Kunden ausgefüllt)`,
        ...bundle.fragebogen.facts.map(
          (fact) => `- ${fact.stepTitle ? `${fact.stepTitle} › ` : ""}${fact.label}: ${clip(fact.value, FACT_VALUE_MAX)}`,
        ),
      ].join("\n"),
    );
  }

  if (bundle.transcripts.trim()) blocks.push(bundle.transcripts.trim());

  return clip(blocks.join("\n\n"), PROMPT_MAX);
}

const RULES = `Du schreibst für den Kundenbereich einer Agentur. Der Kunde (Inhaber eines Betriebs) liest, was die Agentur über seinen Betrieb weiß, und bestätigt es oder schlägt eine Änderung vor.
Regeln:
- Deutsch, sachlich beschreibend, in der dritten Person über den Betrieb („Der Betrieb …“, „Die Kunden …“). Keine Anrede, kein „Sie“, kein „wir“.
- NUR Fakten aus den Quellen. Nichts erfinden, nichts ausschmücken, keine Zahlen, Jahre, Preise oder Orte, die nicht in den Quellen stehen.
- Widersprechen sich Quellen, gilt die neuere Aussage; die Workshop-Auswertung geht dem Fragebogen vor.
- Sagen die Quellen zu einem Feld nichts, bleibt es ein leerer String. Lieber leer als geraten.
- Keine Quellenangaben, keine Namen von Dateien, Agenten oder Tools im Text, keine Fachbegriffe der Agentur (Persona, Prompt, Agent, Transkript, Workshop).
- Kurze, klare Sätze ohne Werbesprache.`;

function anbieterTool(): Anthropic.Tool {
  return {
    name: "submit_anbieterprofil",
    description: "Anbieterprofil des Betriebs: ein Textfeld pro Abschnitt, 1–3 Sätze, leer wenn die Quellen nichts dazu sagen.",
    input_schema: {
      type: "object",
      properties: Object.fromEntries(
        ANBIETER_PROFILE_SECTIONS.map((section) => [
          section.key,
          {
            type: "string",
            description: `${section.title}: ${section.hint} 1–3 Sätze. Leerer String, wenn die Quellen nichts dazu sagen.`,
          },
        ]),
      ),
      required: ANBIETER_PROFILE_SECTIONS.map((section) => section.key),
    },
  };
}

function zielkundenTool(): Anthropic.Tool {
  return {
    name: "submit_zielkunden",
    description: `Die Zielgruppen des Betriebs als Karten, höchstens ${ZIELKUNDEN_MAX_CARDS}.`,
    input_schema: {
      type: "object",
      properties: {
        zielkunden: {
          type: "array",
          maxItems: ZIELKUNDEN_MAX_CARDS,
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Kurzer Name der Zielgruppe, 2–5 Wörter, z. B. „Bauherren mit Altbau“. Kein Personenname." },
              who: { type: "string", description: "Eine Zeile: wer diese Kunden sind." },
              trigger: { type: "string", description: "Auslöser: was sie dazu bringt, den Betrieb zu suchen. 1–2 Sätze." },
              fears: { type: "string", description: "Sorgen und Einwände vor dem Auftrag. 1–2 Sätze." },
              proof: { type: "string", description: "Was sie überzeugt, den Betrieb zu beauftragen. 1–2 Sätze." },
              question: { type: "string", description: "Eine typische Frage in den Worten dieser Kunden, ohne Anführungszeichen." },
              agent_id: { type: "string", description: "agent_id des Zielgruppen-Agenten, aus dem die Karte stammt; leer, wenn keiner passt." },
            },
            required: ["name", "who", "trigger", "fears", "proof", "question", "agent_id"],
          },
        },
      },
      required: ["zielkunden"],
    },
  };
}

export function buildProfileSummaryRequest(
  kind: ClientProfileKind,
  bundle: ProfileSourceBundle,
): { system: string; user: string; tool: Anthropic.Tool; maxTokens: number; timeoutMs: number } {
  const sources = sourceBlocks(kind, bundle);
  if (kind === "anbieter") {
    return {
      system: `${RULES}\n\nAufgabe: Fasse zusammen, was über den Betrieb bekannt ist, in den Abschnitten ${ANBIETER_PROFILE_SECTIONS.map((section) => section.title).join(", ")}. Jeder Abschnitt 1–3 Sätze.`,
      user: sources,
      tool: anbieterTool(),
      maxTokens: 4_096,
      timeoutMs: PROFILE_SUMMARY_TIMEOUT_MS,
    };
  }
  return {
    system: `${RULES}\n\nAufgabe: Beschreibe die Zielkunden des Betriebs als Karten, eine Karte pro Zielgruppe, höchstens ${ZIELKUNDEN_MAX_CARDS}. Gibt es Zielgruppen-Agenten, wird jeder Agent zu genau einer Karte (mit seiner agent_id); Wunschkunden aus den Gesprächen ohne Agent werden nur zu einer eigenen Karte, wenn sie klar eine andere Gruppe sind. Die typische Frage klingt wie der Kunde selbst, nicht wie die Agentur.`,
    user: sources,
    tool: zielkundenTool(),
    maxTokens: 6_000,
    timeoutMs: PROFILE_SUMMARY_TIMEOUT_MS,
  };
}

export type ProfileSummaryResult = {
  items: AnbieterProfileSection[] | ZielkundenCard[];
  usage: { inputTokens: number; outputTokens: number };
  model: string | null;
};

/** One forced tool call; the answer goes through the normaliser. Nothing usable throws. */
export async function generateProfileSummaryWith(input: {
  kind: ClientProfileKind;
  bundle: ProfileSourceBundle;
  call: WorkshopToolCall;
  /** Runs right after the call, before the answer is checked: tokens count even for an empty answer. */
  onUsage?: (usage: ProfileSummaryResult["usage"], model: string | null) => Promise<void> | void;
}): Promise<ProfileSummaryResult> {
  const request = buildProfileSummaryRequest(input.kind, input.bundle);
  const result = await input.call(request);
  await input.onUsage?.(result.usage, result.model);
  const items =
    input.kind === "anbieter"
      ? normalizeAnbieterSections(result.json)
      : normalizeZielkundenCards(result.json, { agentIds: new Set(input.bundle.agents.map((agent) => agent.id)) });
  if (items.length === 0) {
    throw new Error(
      input.kind === "anbieter"
        ? "Die KI fand in den Quellen nichts für das Anbieterprofil. Es wurde nichts gespeichert."
        : "Die KI fand in den Quellen keine Zielgruppe. Es wurde nichts gespeichert.",
    );
  }
  return { items, usage: result.usage, model: result.model };
}
