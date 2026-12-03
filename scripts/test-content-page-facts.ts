/**
 * Texte: the „Faktenauszug“ of a page. The steps used to read only the Anbieter evaluation
 * (thirteen sections for the whole company); what a workshop said about one Leistung rarely
 * reached the page about it. Now one call before the Analyse reads all conversations and keeps
 * what they say about this page's topic; the excerpt is stored in the Analyse's step row and is
 * part of the Anbieterfakten block of every step. Before the Analyse has made it, a start that
 * would write the page without it (evaluation missing, not approved or outdated) is refused
 * until „Trotzdem starten“; the page window warns when a page went on without it.
 * In-memory database; no network, no model.
 * Run: npm run test:content-page-facts
 */
import assert from "node:assert/strict";

import { EMPTY_CONTENT_FRESHNESS } from "../lib/dt/content/freshness";
import { startContentRun, type enqueuePageJob } from "../lib/dt/content/pipeline/actions";
import { ContentLlmError, contentUserText, type callContentTool } from "../lib/dt/content/pipeline/llm";
import { BLOCKED_MARKERS, blockedBlock, blockedMarkerOf, extractBlockedStatements } from "../lib/dt/content/pipeline/blocked";
import {
  PAGE_FACTS_CACHE_TTL,
  PAGE_FACTS_NO_CONVERSATIONS_WARNING,
  PAGE_FACTS_SYSTEM,
  PAGE_FACTS_TOOL,
  PAGE_FACTS_USAGE_MODE,
  emptyPageFacts,
  evaluationSkipReason,
  loadPageFactsReadiness,
  pageFactsCorpus,
  pageFactsPrompt,
  pageFactsReadiness,
  type PageFactsReadiness,
} from "../lib/dt/content/pipeline/page-facts";
import {
  PAGE_FACTS_BLOCKED_CODE,
  PAGE_FACTS_MAX,
  normalizePageFactLists,
  pageFactsBlock,
  pageFactsMissingReason,
  pageFactsSummary,
  readPageFacts,
  withoutPageFacts,
  type ContentPageFacts,
} from "../lib/dt/content/pipeline/page-facts-model";
import { contentStepSpec, type ContentPipelineContext } from "../lib/dt/content/pipeline/prompts";
import { runPageFactsPart } from "../lib/dt/content/pipeline/run-step";
import { CONTENT_STEPS, contentStepDefinition } from "../lib/dt/content/pipeline/steps";
import { reviewPageFacts, type ContentPageRow, type ContentStepRow } from "../lib/dt/content/store";
import { DEFAULT_CONTENT_TYPE_PROMPTS } from "../lib/dt/content/type-prompts";
import type { WorkshopSource } from "../lib/dt/transcripts/workshop-model";
import { loadWorkshopState } from "../lib/dt/transcripts/workshop-store";

import { FakeDb } from "./fake-supabase";

const ORG = "11111111-1111-4111-8111-111111111111";
const PAGE_ID = "22222222-2222-4222-8222-222222222222";
const JOB_ID = "33333333-3333-4333-8333-333333333333";

const context = (patch: Partial<ContentPipelineContext> = {}): ContentPipelineContext => ({
  organisationName: "Umzüge Muster",
  page: {
    name: "Klaviertransport", path: "/umzug/klaviertransport", level: 2, url: null, source: "structure", page_role: "supporting", page_type: "unterseite",
    pillar_name: "Umzug", estimated_traffic: null, keywords: null, h1_options: [], user_questions: ["Was kostet ein Klaviertransport?"], ki_prompt: null, internal_link_targets: [],
  },
  structureOutline: "",
  existingText: null,
  sections: [{ key: "leistungen", label: "Leistungen & Schwerpunkte", current: "Privatumzüge, Firmenumzüge, Klaviertransporte." }],
  settings: { anrede: "Sie", branche: "Umzug", tonalitaet: "sachlich", verbotene_woerter: [] },
  avatar: { name: "Familie Berger", role: "Privatkunden", beschreibung: "Zieht mit Klavier um und hat Angst vor Schäden." },
  typePrompts: { ...DEFAULT_CONTENT_TYPE_PROMPTS },
  notes: [],
  freshness: EMPTY_CONTENT_FRESHNESS,
  outputs: {},
  blocks: [{ id: "intro", heading: "Klaviertransport", level: 1, html: "<p>Text.</p>" }],
  title: null,
  metaDescription: null,
  ...patch,
});

const source = (n: number, patch: Partial<WorkshopSource> = {}): WorkshopSource => ({
  id: `s${n}`, title: `Workshop ${n}`, filename: null, sourceKind: "raw", spokenOn: `2026-0${n}-10`, createdAt: `2026-0${n}-11T10:00:00Z`,
  updatedAt: `2026-0${n}-11T10:00:00Z`, summary: `Zusammenfassung ${n}: Klaviere tragen wir zu viert.`, rawText: `Wortlaut ${n}: Ein Flügel kostet ab 480 Euro, das Treppenhaus messen wir vorher aus.`,
  ...patch,
});

/** An evaluation with the notes as the agency writes them (invented content). */
const EVALUATION = [
  {
    key: "leistungen",
    label: "Leistungen & Schwerpunkte",
    current: `Klaviertransporte bundesweit. Flügel bis 500 kg. Use Case (ausgedacht, Freigabe durch den Inhaber noch offen): Eine Pianistin zog nach Wien um. Der Flügel kam ohne Kratzer an.

Tresortransporte: Wir tragen auch Tresore, z. B. für Banken. Kundennamen nicht nennen, solange keine Erlaubnis vorliegt.`,
  },
  { key: "ablauf", label: "Ablauf & Mitwirkung", current: "Besichtigung vor Ort: kostenlos, aber nur bei ernsthaftem Interesse. Nicht aktiv bewerben, damit niemand nur ein Gutachten will." },
  {
    key: "preis",
    label: "Preis & Positionierung",
    current: "Festpreis nach Besichtigung. Nicht für Content verwenden: Einkaufspreise der Transporter. Keine Rabatte.",
  },
  { key: "ziele", label: "Ziele & Weiterentwicklung", current: "Noch nicht verwenden (erst nach Abschluss): Zertifikat Klavierbauer; Standort Köln.\nOffener Punkt: Freigabe Use Case Pianistin durch den Inhaber." },
  { key: "team", label: "Team & Partner", current: "" },
];

const facts = (patch: Partial<ContentPageFacts> = {}): ContentPageFacts => ({
  facts: [
    { fact: "Ein Flügeltransport kostet ab 480 Euro.", topic: "Preis", source: "Gespräch 2", quote: "ab 480 Euro, je nach Stockwerk" },
    { fact: "Das Treppenhaus wird vor dem Termin ausgemessen.", topic: "Ablauf", source: "Gespräch 1", quote: "" },
  ],
  gaps: ["Versicherungssumme"],
  conversations: 2, shortened: false, error: null, skipped: null, blocked: [], at: "2026-11-10T10:00:00.000Z", model: "claude-sonnet-4-6", input_tokens: 90_000, output_tokens: 1_200,
  cache_write_tokens: 0, cache_read_tokens: 0, cost_eur: 0.27,
  ...patch,
});

// --- the prompt of the excerpt call ------------------------------------------------------------
{
  const prompt = pageFactsPrompt(context(), [source(2), source(1)]);
  const text = contentUserText(prompt.user);
  assert.match(text, /Seite: Klaviertransport/);
  assert.match(text, /Was kostet ein Klaviertransport\?/, "the page's questions say what to look for");
  assert.match(text, /Familie Berger/, "the chosen avatar is part of the request");
  assert.ok(text.indexOf("Gespräch 1: 10.01.2026 · Workshop 1") < text.indexOf("Gespräch 2: 10.02.2026 · Workshop 2"), "conversation order, not upload order");
  assert.match(text, /Zusammenfassung 1[\s\S]*Wortlaut 1/, "summary and wording of each conversation");
  assert.doesNotMatch(text, /Leistungen & Schwerpunkte/, "the thirteen sections are not the source here");
  assert.equal(prompt.tool, PAGE_FACTS_TOOL);
  assert.equal(prompt.shortened, false);

  // Prompt caching: the organisation's part (conversations) first and cached for an hour, the
  // page and its avatar after it, so the next page of the run-through reads the corpus from the cache.
  assert.equal(prompt.user.length, 2);
  assert.equal(prompt.user[0]!.cache, true, "the stable part ends the cached prefix");
  assert.ok(!prompt.user[1]!.cache, "the page part is not cached");
  assert.equal(prompt.cacheTtl, "1h");
  assert.equal(PAGE_FACTS_CACHE_TTL, "1h");
  assert.match(prompt.user[0]!.text, /^## Kundengespräche/);
  assert.doesNotMatch(prompt.user[0]!.text, /Klaviertransport|Familie Berger/, "nothing of the page in the cached part");
  assert.match(prompt.user[1]!.text, /Seite: Klaviertransport[\s\S]*Familie Berger/);
  assert.ok(text.indexOf("## Kundengespräche") < text.indexOf("Seite: Klaviertransport"), "the corpus before the page block");
  // Another page of the same organisation: the cached part is the same, byte for byte.
  const other = pageFactsPrompt(context({ page: { ...context().page, name: "Seniorenumzug", path: "/umzug/senioren" } }), [source(1), source(2)]);
  assert.equal(other.user[0]!.text, prompt.user[0]!.text, "same organisation, same cached part");
  assert.notEqual(other.user[1]!.text, prompt.user[1]!.text);

  // The approved evaluation goes first, and what it blocks is its own block.
  const withEvaluation = pageFactsPrompt(context(), [source(1), source(2)], EVALUATION);
  const user = contentUserText(withEvaluation.user);
  assert.match(withEvaluation.user[0]!.text, /^## Anbieter-Auswertung \(vorrangig\)[\s\S]*## Gesperrt[\s\S]*## Kundengespräche/, "evaluation, blocked statements and conversations are the cached part");
  assert.ok(user.indexOf("## Anbieter-Auswertung (vorrangig)") < user.indexOf("## Gesperrt (nicht verwenden, auch nicht sinngemäß)"));
  assert.ok(user.indexOf("## Gesperrt (nicht verwenden, auch nicht sinngemäß)") < user.indexOf("## Kundengespräche"), "evaluation and blocked statements before the conversations");
  assert.match(user, /### Leistungen & Schwerpunkte\nKlaviertransporte bundesweit\./);
  assert.match(user, /- \[Preis & Positionierung\] Nicht für Content verwenden: Einkaufspreise der Transporter\./);
  assert.equal(withEvaluation.blocked.length, 6);
  for (const rule of [
    "Die Anbieter-Auswertung (vorrangig) geht den Gesprächen vor.",
    "Ein Fakt aus einem Gespräch, der der Anbieter-Auswertung widerspricht, entfällt.",
    "ziehst du nicht, auch nicht sinngemäß",
    "Widersprechen sich zwei Gespräche, gilt das spätere",
  ]) {
    assert.ok(PAGE_FACTS_SYSTEM.includes(rule), rule);
  }
  assert.doesNotMatch(text, /Gesperrt|Anbieter-Auswertung/, "nothing without an evaluation");
  const schema = PAGE_FACTS_TOOL.input_schema as { properties: { facts: { maxItems: number } } };
  assert.equal(schema.properties.facts.maxItems, PAGE_FACTS_MAX);

  // Conversations longer than one call reads: summaries whole, the wording shortened evenly.
  const long = [source(1, { rawText: "a".repeat(300_000) }), source(2, { rawText: "b".repeat(300_000) })];
  const corpus = pageFactsCorpus(long, 100_000);
  assert.equal(corpus.shortened, true);
  assert.ok(corpus.text.length < 110_000, `shortened to about the budget (${corpus.text.length})`);
  assert.match(corpus.text, /Zusammenfassung 1[\s\S]*Zusammenfassung 2/);
  assert.match(corpus.text, /…\[gekürzt\]/);
  console.log("excerpt prompt: ok");
}

// --- normalising and storing -------------------------------------------------------------------
{
  const many = Array.from({ length: 80 }, (_, i) => ({ fact: `Fakt ${i}`, topic: "x", source: "Gespräch 1", quote: "" }));
  const out = normalizePageFactLists({ facts: [...many, { fact: "Fakt 0" }, { fact: "  " }], gaps: ["a", "", 3] });
  assert.equal(out.facts.length, PAGE_FACTS_MAX, "capped");
  assert.deepEqual(out.gaps, ["a"]);
  assert.deepEqual(normalizePageFactLists(null), { facts: [], gaps: [] });

  const stored = { intent: { primary: "transaktional" }, main_keyword: "klaviertransport", page_facts: facts() };
  assert.deepEqual(readPageFacts(stored), facts());
  assert.equal(readPageFacts({ intent: {} }), null, "a page started before the excerpt existed has none");
  assert.deepEqual(withoutPageFacts(stored), { intent: { primary: "transaktional" }, main_keyword: "klaviertransport" }, "the later prompts quote the Analyse without the excerpt");
  assert.equal(pageFactsSummary(facts()), "2 Fakten aus 2 Gesprächen");
  assert.equal(pageFactsSummary(facts({ facts: [], conversations: 0 })), "Kein Faktenauszug: keine Gespräche hochgeladen");
  assert.equal(pageFactsSummary(facts({ facts: [], error: "400" })), "Faktenauszug fehlgeschlagen");
  console.log("excerpt model: ok");
}

// --- every step with Anbieterfakten gets the excerpt --------------------------------------------
{
  const block = pageFactsBlock(facts());
  assert.match(block, /^### Faktenauszug für diese Seite \(aus den Kundengesprächen\)/);
  assert.match(block, /1\. \[Preis\] Ein Flügeltransport kostet ab 480 Euro\. \(Gespräch 2\) – Wortlaut: „ab 480 Euro, je nach Stockwerk“/);
  assert.equal(pageFactsBlock(null), "");
  assert.equal(pageFactsBlock(facts({ facts: [] })), "");

  const withFacts = context({ pageFacts: facts() });
  for (const key of ["analyse", "seo", "faktencheck", "geo", "hormozi", "vermenschlichung", "lektorat", "endabnahme"] as const) {
    const def = CONTENT_STEPS.find((s) => s.key === key)!;
    const user = contentStepSpec(def.step, withFacts).user;
    assert.ok(user.includes("Ein Flügeltransport kostet ab 480 Euro."), `${def.name} reads the excerpt`);
    assert.ok(user.indexOf("### Leistungen & Schwerpunkte") < user.indexOf("### Faktenauszug für diese Seite"), `${def.name}: inside the Anbieterfakten block, after the sections`);
    assert.ok(!contentStepSpec(def.step, context()).user.includes("Faktenauszug"), `${def.name}: nothing without an excerpt`);
  }
  console.log("excerpt in the prompts: ok");
}

// --- „Gesperrt“: what the evaluation blocks ------------------------------------------------------
{
  const blocked = extractBlockedStatements(EVALUATION);
  assert.deepEqual(
    blocked.map((b) => [b.section, b.marker, b.text]),
    [
      [
        "Leistungen & Schwerpunkte",
        "Freigabe … noch offen",
        "Use Case (ausgedacht, Freigabe durch den Inhaber noch offen): Eine Pianistin zog nach Wien um. Der Flügel kam ohne Kratzer an.",
      ],
      ["Leistungen & Schwerpunkte", "nicht nennen", "Kundennamen nicht nennen, solange keine Erlaubnis vorliegt."],
      [
        "Ablauf & Mitwirkung",
        "nicht aktiv bewerben",
        "Besichtigung vor Ort: kostenlos, aber nur bei ernsthaftem Interesse. Nicht aktiv bewerben, damit niemand nur ein Gutachten will.",
      ],
      ["Preis & Positionierung", "nicht für Content verwenden", "Nicht für Content verwenden: Einkaufspreise der Transporter."],
      ["Ziele & Weiterentwicklung", "noch nicht verwenden", "Noch nicht verwenden (erst nach Abschluss): Zertifikat Klavierbauer; Standort Köln."],
      ["Ziele & Weiterentwicklung", "Freigabe offen", "Offener Punkt: Freigabe Use Case Pianistin durch den Inhaber."],
    ],
    "a labelled use case runs to the end of its paragraph; a bare note takes the sentence before it; unmarked sentences stay out",
  );
  assert.ok(!blocked.some((b) => /Festpreis|Keine Rabatte|Flügel bis 500/.test(b.text)));

  // The other spellings, and a note that heads a list.
  const more = extractBlockedStatements([
    { label: "Beweise", current: "Preis ca. 80 € pro Stunde (nicht nennen). Referenz Stadttheater: Freigabe offen. Gutachten nur erwähnen, wenn der Kunde danach fragt.\nNicht verwenden:\n- Kunde Müller\n- 1.200 Transporte im Jahr\nSeit 2009 am Markt." },
  ]);
  assert.deepEqual(more.map((b) => b.text), [
    "Preis ca. 80 € pro Stunde (nicht nennen).",
    "Referenz Stadttheater: Freigabe offen.",
    "Gutachten nur erwähnen, wenn der Kunde danach fragt.",
    "Nicht verwenden: Kunde Müller",
    "Nicht verwenden: 1.200 Transporte im Jahr",
  ]);
  assert.deepEqual(extractBlockedStatements([{ label: "x", current: "Wir verwenden nur Gurte. Das nennen wir Sorgfalt." }]), [], "the words alone block nothing");

  // Rules that stand for themselves: only their own sentence, never the one before.
  const rules = extractBlockedStatements([
    {
      label: "Wettbewerb",
      current:
        "Bei Auktionen gehen bis zu 40 % an Gebühren verloren. Konkurrenzangebote: Kunden dürfen vergleichen, wir scheuen keinen Vergleich (nicht aktiv dazu auffordern). Keine Speditionen namentlich nennen. Allgemein formulieren: „eine Spedition in Köln“. Nicht formulieren, dass ein Flügel „garantiert“ heil ankommt. Seit 2009 am Markt – aber nie als „Spedition“ darstellen. Keine pauschalen Preis- oder Terminversprechen – alle Zahlen sind Beispiele.",
    },
  ]);
  assert.deepEqual(
    rules.map((b) => [b.marker, b.text]),
    [
      ["nicht aktiv", "Konkurrenzangebote: Kunden dürfen vergleichen, wir scheuen keinen Vergleich (nicht aktiv dazu auffordern)."],
      ["namentlich nennen", "Keine Speditionen namentlich nennen."],
      ["nicht formulieren", "Nicht formulieren, dass ein Flügel „garantiert“ heil ankommt."],
      ["nie als … darstellen", "Seit 2009 am Markt – aber nie als „Spedition“ darstellen."],
      ["keine pauschalen … versprechen", "Keine pauschalen Preis- oder Terminversprechen – alle Zahlen sind Beispiele."],
    ],
  );

  // Never a bare „kein“, „keine“ or „nicht“: these are what the text is supposed to say.
  const selling = [
    "Direktankauf: fester Preis, sofortige Zahlung, keine Provision, keine Lagergebühren.",
    "Kein Pauschalangebot: Jeder Umzug wird einzeln kalkuliert.",
    "Kostenlose und unverbindliche Bewertung, kein Verkaufszwang.",
    "Übriges Kristall wird nicht angekauft.",
    "Schmuck wird als Schmuck angekauft, nicht bloß nach Materialgewicht.",
    "Keine versteckten Kosten wie bei Auktionen.",
    "Wir arbeiten aktiv mit Restauratoren zusammen und nennen Preise offen.",
    "Ein Verkauf ist nicht garantiert, das Geld kommt nie sofort.",
    "Keine Anfahrtskosten, keine Mindestmenge, kein Risiko.",
    "Pauschalen gibt es nicht; wir versprechen einen festen Termin.",
  ];
  for (const sentence of selling) {
    assert.equal(blockedMarkerOf(sentence), null, sentence);
  }
  assert.deepEqual(extractBlockedStatements([{ label: "Preis & Positionierung", current: selling.join(" ") }]), [], "no selling point is blocked");
  assert.ok(!contentStepSpec(2, context({ sections: [{ key: "preis", label: "Preis & Positionierung", current: selling.join(" ") }] })).user.includes("Gesperrt"));
  assert.ok(BLOCKED_MARKERS.every((m) => !/^(kein|keine|nicht)$/i.test(m.label)), "no marker is a bare negation");

  // Every step with Anbieterfakten gets the block, after the sections and the excerpt.
  const ctx = context({ sections: EVALUATION.filter((e) => e.current), pageFacts: facts() });
  for (const key of ["analyse", "seo", "faktencheck", "geo", "hormozi", "vermenschlichung", "lektorat", "endabnahme"] as const) {
    const def = CONTENT_STEPS.find((s) => s.key === key)!;
    const user = contentStepSpec(def.step, ctx).user;
    const at = user.indexOf("### Gesperrt (nicht verwenden, auch nicht sinngemäß)");
    assert.ok(at > user.indexOf("### Faktenauszug für diese Seite"), `${def.name}: the block follows the excerpt`);
    assert.ok(user.includes("- [Leistungen & Schwerpunkte] Kundennamen nicht nennen, solange keine Erlaubnis vorliegt."), def.name);
  }
  assert.ok(!contentStepSpec(2, context()).user.includes("Gesperrt"), "no block when nothing is blocked");
  assert.equal(blockedBlock([]), "");
  console.log("blocked statements: ok");
}

// --- the first part of the Analyse step ----------------------------------------------------------
const pageRow = (): ContentPageRow => ({
  id: PAGE_ID, organisation_id: ORG, slug: "klaviertransport", name: "Klaviertransport", path: "/umzug/klaviertransport", level: 2, position: 0, source: "structure",
  source_url: null, crawled_at: null, main_keyword: null, page_role: "supporting", page_type: "unterseite", pillar_name: "Umzug",
  estimated_traffic: null, keywords: null, h1_options: [], user_questions: [], ki_prompt: null, internal_link_targets: [],
  state: "laeuft", step: 1, released: false, released_at: null, title: null, meta_description: null, html: "", markdown: "",
  findings: [], final_findings: [], unresolved: [], questions: [], notes: [], freshness: EMPTY_CONTENT_FRESHNESS, skip_steps: [], client_wishes: "", question_stop: { handled: [] },
  error: null, job_id: JOB_ID, cost_eur: 0.1, started_by: null, created_at: "2026-11-10T09:00:00Z", updated_at: "2026-11-10T09:00:00Z",
});

const transcript = (n: number) => ({
  id: `t${n}`, organisation_id: ORG, title: `Workshop ${n}`, filename: null, source_kind: "raw", spoken_on: `2026-0${n}-10`,
  created_at: `2026-0${n}-11T10:00:00Z`, updated_at: `2026-0${n}-11T10:00:00Z`, summary: `Zusammenfassung ${n}`, raw_text: `Wortlaut ${n}`,
});

type ToolCall = typeof callContentTool;

type EvaluationState = "approved" | "proposed" | "stale" | "none";

/** The organisation's conversations and, unless „none“, its evaluation in the given state. */
async function workshopDb(input: { transcripts: number; evaluation?: EvaluationState; steps?: Record<string, unknown>[]; page?: ContentPageRow }) {
  const transcripts = Array.from({ length: input.transcripts }, (_, i) => transcript(i + 1));
  const db = new FakeDb({
    dt_content_pages: [(input.page ?? pageRow()) as unknown as Record<string, unknown>],
    dt_content_steps: input.steps ?? [{ page_id: PAGE_ID, organisation_id: ORG, step: 1, name: "Analyse", status: "running" }],
    dt_meeting_transcripts: transcripts,
    dt_llm_usage_events: [],
  });
  const evaluation = input.evaluation ?? "approved";
  if (evaluation !== "none" && input.transcripts > 0) {
    // The evaluation as „Anbieter auswerten“ and the approval store it, for today's conversations.
    const fingerprint = (await loadWorkshopState(db.service, ORG)).fingerprint;
    db.tables.dt_workshop_corpus = [
      {
        organisation_id: ORG,
        avatar_plan: {},
        anbieter: {
          items: [
            { key: "leistungen", current: EVALUATION[0]!.current },
            { key: "preis", current: EVALUATION[2]!.current },
          ],
          sourceFingerprint: evaluation === "stale" ? "an-older-state" : fingerprint,
          approvedFingerprint: evaluation === "approved" ? fingerprint : null,
        },
      },
    ];
  }
  return db;
}

async function firstPart(input: { transcripts: number; callTool: ToolCall; evaluation?: EvaluationState }) {
  const db = await workshopDb(input);
  const outcome = await runPageFactsPart({
    service: db.service, page: pageRow(), def: contentStepDefinition(1)!, context: context(), avatarId: null,
    models: ["claude-sonnet-4-6"], timeoutMs: 200_000, callTool: input.callTool,
  });
  const row = db.rows("dt_content_steps")[0] as unknown as ContentStepRow;
  return { db, outcome, row, page: db.rows("dt_content_pages")[0]! };
}

async function runnerTests() {
  // With conversations: one call, the excerpt in the step row, the step not done yet.
  const seen: Array<{ user: string; maxTokens: number; cacheTtl: string | undefined }> = [];
  const answering: ToolCall = async (input) => {
    seen.push({ user: contentUserText(input.user), maxTokens: input.maxTokens, cacheTtl: input.cacheTtl });
    return {
      json: { facts: [{ fact: "Ein Flügeltransport kostet ab 480 Euro.", topic: "Preis", source: "Gespräch 2", quote: "" }], gaps: ["Versicherungssumme"] },
      usage: { inputTokens: 900, outputTokens: 1_200, cacheReadTokens: 89_100 },
      model: "claude-sonnet-4-6",
      stopReason: "tool_use",
    };
  };
  const ok = await firstPart({ transcripts: 2, callTool: answering });
  assert.equal(seen.length, 1);
  assert.match(seen[0]!.user, /Gespräch 2: 10\.02\.2026 · Workshop 2/);
  assert.equal(seen[0]!.cacheTtl, "1h", "the excerpt call caches the conversations for an hour");
  assert.deepEqual([ok.outcome.partial, ok.outcome.halted], [true, false], "the Analyse follows in the next loop turn");
  assert.equal(ok.row.status, "pending");
  const stored = readPageFacts(ok.row.output)!;
  assert.deepEqual([stored.facts.length, stored.gaps, stored.conversations, stored.error], [1, ["Versicherungssumme"], 2, null]);
  assert.ok(stored.cost_eur > 0 && ok.row.output_tokens === 1_200);
  assert.deepEqual([stored.input_tokens, stored.cache_read_tokens, stored.cache_write_tokens], [900, 89_100, 0], "the cache tokens are kept with the excerpt");
  assert.deepEqual([ok.row.cache_read_tokens, ok.row.cache_write_tokens], [89_100, 0], "and on the step row");
  const event = ok.db.rows("dt_llm_usage_events")[0] as { input_tokens: number; cache_read_tokens: number; cache_write_tokens: number };
  assert.deepEqual([event.input_tokens, event.cache_read_tokens, event.cache_write_tokens], [900, 89_100, 0], "and in the usage event");
  assert.ok(Number(ok.page.cost_eur) > 0.1, "the call is on the page's cost");
  assert.equal((ok.db.rows("dt_llm_usage_events")[0] as { mode: string }).mode, PAGE_FACTS_USAGE_MODE);
  assert.equal(reviewPageFacts([ok.row])!.summary, "1 Fakt aus 2 Gesprächen");

  assert.match(seen[0]!.user, /## Anbieter-Auswertung \(vorrangig\)[\s\S]*### Leistungen & Schwerpunkte\nKlaviertransporte bundesweit\./, "the approved evaluation is in the call");
  assert.match(seen[0]!.user, /## Gesperrt[\s\S]*Nicht für Content verwenden: Einkaufspreise der Transporter\./);
  assert.equal(stored.blocked.length, 3, "what was blocked is kept for the page window");
  assert.deepEqual(reviewPageFacts([ok.row])!.blocked, stored.blocked);

  // Not approved, or a conversation newer than the evaluation: no call, no excerpt, the reason.
  for (const [state, reason] of [
    ["proposed", /noch nicht freigegeben/],
    ["stale", /Seit der letzten Anbieter-Auswertung wurde ein Gespräch hochgeladen oder geändert/],
    ["none", /noch keine Anbieter-Auswertung/],
  ] as const) {
    const skipped = await firstPart({ transcripts: 2, callTool: async () => { throw new Error("no call expected"); }, evaluation: state });
    const kept = readPageFacts(skipped.row.output)!;
    assert.deepEqual([skipped.outcome.partial, kept.facts.length, kept.error, kept.conversations], [true, 0, null, 2], state);
    assert.match(kept.skipped ?? "", reason);
    assert.equal(reviewPageFacts([skipped.row])!.summary, "Kein Faktenauszug: Anbieter-Auswertung nicht freigegeben");
    assert.equal(Number(skipped.page.cost_eur), 0.1, "nothing was paid");
  }

  // No conversations: no call, an empty excerpt, the Analyse runs as before.
  const never: ToolCall = async () => {
    throw new Error("no call expected");
  };
  const none = await firstPart({ transcripts: 0, callTool: never });
  assert.equal(none.outcome.partial, true);
  assert.deepEqual([readPageFacts(none.row.output)!.conversations, readPageFacts(none.row.output)!.facts.length], [0, 0]);
  assert.equal(Number(none.page.cost_eur), 0.1);

  // A refused request does not stop the page: it runs without the excerpt and says why.
  const refusing: ToolCall = async () => {
    throw new ContentLlmError("prompt is too long", false);
  };
  const refused = await firstPart({ transcripts: 2, callTool: refusing });
  assert.equal(refused.outcome.partial, true);
  assert.equal(readPageFacts(refused.row.output)!.error, "prompt is too long");
  assert.equal(reviewPageFacts([refused.row])!.summary, "Faktenauszug fehlgeschlagen");

  // Overload or the time limit: the step fails and the job tries it again.
  const busy: ToolCall = async () => {
    throw new ContentLlmError("Die KI ist gerade ausgelastet.", true);
  };
  await assert.rejects(() => firstPart({ transcripts: 2, callTool: busy }), /ausgelastet/);
  console.log("first part of the Analyse: ok");
}

// --- the check before a page starts ---------------------------------------------------------------
function readinessTests() {
  // Conversations, but no approved and current evaluation: the start asks first.
  for (const status of ["empty", "proposed", "stale"] as const) {
    assert.deepEqual(pageFactsReadiness({ sources: 2, status, loadError: null }), { level: "block", message: evaluationSkipReason(status) }, status);
  }
  // No conversations: the page runs without the excerpt, and the start says so.
  assert.deepEqual(pageFactsReadiness({ sources: 0, status: "empty", loadError: null }), { level: "warn", message: PAGE_FACTS_NO_CONVERSATIONS_WARNING });
  assert.equal(PAGE_FACTS_NO_CONVERSATIONS_WARNING, "Keine Kundengespräche hochgeladen: Die Texte entstehen ohne Faktenauszug aus den Gesprächen.");
  // The conversations could not be read: a warning with the reason, never a block.
  const loadError = "Die Gespräche konnten nicht gelesen werden: timeout";
  assert.deepEqual(pageFactsReadiness({ sources: 0, status: "empty", loadError }), { level: "warn", message: loadError }, "the reason, not „keine Gespräche“");
  assert.deepEqual(pageFactsReadiness({ sources: 3, status: "approved", loadError }), { level: "warn", message: loadError });
  // Approved and current: nothing to say.
  assert.deepEqual(pageFactsReadiness({ sources: 3, status: "approved", loadError: null }), { level: "ok", message: null });
  console.log("start readiness: ok");
}

function missingReasonTests() {
  const facts = (patch: Partial<ContentPageFacts>): ContentPageFacts => ({ ...emptyPageFacts({ conversations: 2 }), ...patch });
  const skip = evaluationSkipReason("proposed")!;
  assert.equal(pageFactsMissingReason(null), null, "not started");
  assert.equal(pageFactsMissingReason(facts({ skipped: skip })), skip);
  assert.equal(pageFactsMissingReason(facts({ error: "prompt is too long" })), "prompt is too long");
  assert.equal(pageFactsMissingReason(facts({})), "In den Gesprächen steht nichts zum Thema dieser Seite.");
  assert.equal(pageFactsMissingReason(facts({ conversations: 0 })), null, "no conversations: nothing was missed");
  assert.equal(pageFactsMissingReason(facts({ facts: [{ fact: "Ein Flügel kostet ab 480 Euro.", topic: "Preis", source: "Gespräch 1", quote: "" }] })), null);
  console.log("page window warning: ok");
}

async function startTests() {
  const startable = (patch: Partial<ContentPageRow> = {}): ContentPageRow => ({ ...pageRow(), state: "in_arbeit", job_id: null, ...patch });
  const analyseRow = (status: string, output: unknown = null) => ({ page_id: PAGE_ID, organisation_id: ORG, step: 1, name: "Analyse", status, output });
  const enqueued: string[] = [];
  const enqueue: typeof enqueuePageJob = async (_service, page) => {
    enqueued.push(page.id);
    return { ok: true, jobId: JOB_ID };
  };

  // Conversations, evaluation not approved, Analyse not run yet: refused with the code, nothing changes.
  for (const evaluation of ["proposed", "stale", "none"] as const) {
    enqueued.length = 0;
    const db = await workshopDb({ transcripts: 2, evaluation, steps: [analyseRow("error")] });
    const refused = await startContentRun(db.service, startable(), "u1", undefined, { enqueue });
    assert.equal(refused.ok, false, evaluation);
    if (refused.ok) throw new Error("unreachable");
    assert.deepEqual([refused.status, refused.code], [409, PAGE_FACTS_BLOCKED_CODE], evaluation);
    assert.equal(refused.message, evaluationSkipReason(evaluation === "none" ? "empty" : evaluation));
    assert.deepEqual(enqueued, [], "no job");
    assert.equal(db.rows("dt_content_steps")[0]!.status, "error", "the error row stays until a start goes through");
  }

  // „Trotzdem starten“: the same page with force runs, and the evaluation is not read again.
  enqueued.length = 0;
  const forcedDb = await workshopDb({ transcripts: 2, evaluation: "proposed", steps: [analyseRow("error")] });
  let reads = 0;
  const counted = async (): Promise<PageFactsReadiness> => {
    reads += 1;
    return pageFactsReadiness({ sources: 2, status: "proposed", loadError: null });
  };
  const forced = await startContentRun(forcedDb.service, startable(), "u1", true, { enqueue, readiness: counted });
  assert.deepEqual(forced, { ok: true, jobId: JOB_ID });
  assert.deepEqual([enqueued, reads], [[PAGE_ID], 0]);
  assert.equal(forcedDb.rows("dt_content_steps")[0]!.status, "pending", "the error row goes back to pending as before");

  // A page that was never started (no step rows) is checked as well.
  enqueued.length = 0;
  const fresh = await workshopDb({ transcripts: 2, evaluation: "stale", steps: [] });
  const freshRefused = await startContentRun(fresh.service, startable({ state: "nicht_begonnen" }), "u1", false, { enqueue });
  assert.equal(freshRefused.ok === false && freshRefused.code, PAGE_FACTS_BLOCKED_CODE);
  assert.deepEqual(enqueued, []);

  // Once the Analyse is done (or skipped), the start does not ask: the evaluation is not even read.
  for (const status of ["done", "skipped"]) {
    enqueued.length = 0;
    reads = 0;
    const db = await workshopDb({ transcripts: 2, evaluation: "proposed", steps: [analyseRow(status, { page_facts: emptyPageFacts({ conversations: 2 }) })] });
    const started = await startContentRun(db.service, startable(), "u1", false, { enqueue, readiness: counted });
    assert.deepEqual(started, { ok: true, jobId: JOB_ID }, status);
    assert.deepEqual([enqueued, reads], [[PAGE_ID], 0], status);
  }

  // The Analyse stopped after its first part: the excerpt is stored (here skipped) and the run uses
  // it as it is, so the evaluation no longer decides anything; the page window shows the reason.
  enqueued.length = 0;
  reads = 0;
  const storedSkip = emptyPageFacts({ conversations: 2, skipped: evaluationSkipReason("proposed") });
  const partDb = await workshopDb({ transcripts: 2, evaluation: "proposed", steps: [analyseRow("pending", { page_facts: storedSkip })] });
  const continued = await startContentRun(partDb.service, startable(), "u1", false, { enqueue, readiness: counted });
  assert.deepEqual([continued.ok, enqueued, reads], [true, [PAGE_ID], 0]);

  // Approved and current: starts as before, no warning.
  enqueued.length = 0;
  const approved = await workshopDb({ transcripts: 2, evaluation: "approved", steps: [] });
  assert.equal((await loadPageFactsReadiness(approved.service, ORG)).level, "ok");
  const ok = await startContentRun(approved.service, startable({ state: "nicht_begonnen" }), "u1", false, { enqueue });
  assert.deepEqual(ok, { ok: true, jobId: JOB_ID });
  assert.deepEqual(enqueued, [PAGE_ID]);

  // No conversations: never blocked; the start carries the warning.
  enqueued.length = 0;
  const empty = await workshopDb({ transcripts: 0, steps: [] });
  const warned = await startContentRun(empty.service, startable({ state: "nicht_begonnen" }), "u1", false, { enqueue });
  assert.deepEqual(warned, { ok: true, jobId: JOB_ID, warning: PAGE_FACTS_NO_CONVERSATIONS_WARNING });

  // The bulk start hands in the organisation's readiness: one read for many pages.
  enqueued.length = 0;
  reads = 0;
  const once = (() => {
    let load: Promise<PageFactsReadiness> | null = null;
    return () => (load ??= counted());
  })();
  const bulk = await workshopDb({ transcripts: 2, evaluation: "proposed", steps: [] });
  for (let i = 0; i < 3; i += 1) {
    const r = await startContentRun(bulk.service, startable({ state: "nicht_begonnen" }), "u1", false, { enqueue, readiness: once });
    assert.equal(r.ok === false && r.code, PAGE_FACTS_BLOCKED_CODE);
  }
  assert.equal(reads, 1, "read once");

  // A page that cannot start at all says why, before any check.
  const running = await startContentRun(bulk.service, startable({ state: "laeuft" }), "u1", false, { enqueue, readiness: counted });
  assert.deepEqual(running, { ok: false, status: 409, message: "Läuft bereits" });
  console.log("start check: ok");
}

readinessTests();
missingReasonTests();
startTests()
  .then(() => runnerTests())
  .then(() => console.log("OK: page facts tests passed"))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
