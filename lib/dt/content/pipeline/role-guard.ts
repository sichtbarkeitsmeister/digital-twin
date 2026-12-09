/**
 * The code check for Pain Points and Wunschergebnis. After step 2 (SEO) the text of every page
 * type except Ratgeberartikel and Über-uns-Seite must have at least one Abschnitt with role
 * `pain_points` and one with role `wunschergebnis` (block-roles.ts). When one is missing the step
 * runs once more with a precise note (`roleGuardRetryNote`, wired in `run-step.ts` like the
 * keep-guard: with too little time left the first answer waits in the step row for the next
 * tick, `RoleGuardProgress`); what is still missing then becomes an open point „Pain Points
 * fehlen“ / „Wunschergebnis fehlt“. The later text steps check again without a rerun, so the
 * open point follows the current text. Pure; no Supabase, no model.
 */

import type { ContentPageType } from "@/lib/dt/content/page-types";
import { blocksToPromptText, type ContentTextBlock } from "@/lib/dt/content/render";
import type { ContentFinding } from "@/lib/dt/content/types";

/** The roles every page text needs (except the skipped page types). */
export const ROLE_GUARD_REQUIRED_ROLES = ["pain_points", "wunschergebnis"] as const;
export type RoleGuardRole = (typeof ROLE_GUARD_REQUIRED_ROLES)[number];

/** Page types without the check: a Ratgeberartikel informs, the Über-uns-Seite presents the company. */
export const ROLE_GUARD_SKIPPED_PAGE_TYPES = ["ratgeber", "ueber_uns"] as const satisfies readonly ContentPageType[];

export function roleGuardApplies(pageType: ContentPageType | null | undefined): boolean {
  return Boolean(pageType) && !(ROLE_GUARD_SKIPPED_PAGE_TYPES as readonly string[]).includes(pageType!);
}

/** The required roles no block of the text has, in the order of the list. */
export function missingRequiredRoles(blocks: readonly Pick<ContentTextBlock, "role">[]): RoleGuardRole[] {
  const present = new Set(blocks.map((b) => b.role));
  return ROLE_GUARD_REQUIRED_ROLES.filter((role) => !present.has(role));
}

const ROLE_NAMES: Record<RoleGuardRole, string> = {
  pain_points: "Pain Points",
  wunschergebnis: "Wunschergebnis",
};

const ROLE_TASKS: Record<RoleGuardRole, string> = {
  pain_points: "das Problem bzw. die Sorge des Lesers in seinen Worten (Grundlage: Hauptschmerz und Einwände aus der Analyse)",
  wunschergebnis: "das Ergebnis, das sich der Leser wünscht, und wie es sich anfühlt (Grundlage: Traumziel aus der Analyse)",
};

/** What the Analyse found for the note: `hormozi.hauptschmerz`, `einwaende`, `traumziel`. */
export type RoleGuardAnalyse = { hauptschmerz?: string; einwaende?: readonly string[]; traumziel?: string } | null | undefined;

function analyseLines(analyse: RoleGuardAnalyse, missing: readonly RoleGuardRole[]): string[] {
  const lines: string[] = [];
  const none = "(keine Angabe in der Analyse)";
  if (missing.includes("pain_points")) {
    lines.push(`- hormozi.hauptschmerz: ${analyse?.hauptschmerz?.trim() || none}`);
    const objections = (analyse?.einwaende ?? []).map((e) => e.trim()).filter(Boolean);
    lines.push(`- hormozi.einwaende: ${objections.length > 0 ? objections.map((e) => `„${e}“`).join("; ") : none}`);
  }
  if (missing.includes("wunschergebnis")) lines.push(`- hormozi.traumziel: ${analyse?.traumziel?.trim() || none}`);
  return lines;
}

/**
 * The extra note of the rerun, appended to the step's user prompt: which role is missing, what
 * the Analyse found for it, and the first answer as the starting point.
 */
export function roleGuardRetryNote(missing: readonly RoleGuardRole[], analyse: RoleGuardAnalyse, firstAttempt: readonly ContentTextBlock[]): string {
  const names = missing.map((role) => ROLE_NAMES[role]).join(" und ");
  return [
    `## Zweiter Versuch: ${names} ${missing.length === 1 ? (missing[0] === "pain_points" ? "fehlen" : "fehlt") : "fehlen"}`,
    ...missing.map((role) => `Kein Abschnitt hat role „${role}“. Gebraucht wird ein Abschnitt (H2) für ${ROLE_TASKS[role]}, mit role „${role}“.`),
    "Aus der Analyse (Schritt 1):",
    ...analyseLines(analyse, missing),
    "Nimm den folgenden ersten Versuch als Ausgangspunkt und gib den ganzen Text zurück. Hat ein Abschnitt diesen Inhalt schon, gib ihm nur die passende role. Sonst ergänze einen eigenen Abschnitt an passender Stelle: Pain Points vor der Lösung, Wunschergebnis danach. Alles andere bleibt, wie es ist. Über den Anbieter nur belegte Fakten.",
    blocksToPromptText(firstAttempt),
  ].join("\n");
}

export const ROLE_GUARD_FINDING_TITLES: Record<RoleGuardRole, string> = {
  pain_points: "Pain Points fehlen",
  wunschergebnis: "Wunschergebnis fehlt",
};

export function isRoleGuardFinding(finding: Pick<ContentFinding, "title">): boolean {
  return Object.values(ROLE_GUARD_FINDING_TITLES).includes(finding.title);
}

/** The open points for what is still missing after the rerun (or after a later text step). */
export function roleGuardFindings(missing: readonly RoleGuardRole[], stepName: string): ContentFinding[] {
  return missing.map((role) => ({
    title: ROLE_GUARD_FINDING_TITLES[role],
    problem: `Nach ${stepName} hat der Text keinen Abschnitt mit der Rolle „${ROLE_NAMES[role]}“ (${role}).`,
    proposal:
      role === "pain_points"
        ? "Einen Abschnitt zum Problem des Lesers ergänzen (Hauptschmerz und Einwände aus der Analyse), z. B. über „Mit Anmerkung wiederholen“ ab Schritt 2 oder „Abschnitt überarbeiten lassen“."
        : "Einen Abschnitt zum Wunschergebnis des Lesers ergänzen (Traumziel aus der Analyse), z. B. über „Mit Anmerkung wiederholen“ ab Schritt 2 oder „Abschnitt überarbeiten lassen“.",
    severity: "medium",
    severity_label: "Mittel",
    block_id: null,
  }));
}

/** The page's open points with the role guard's ones replaced by `next` (the latest text counts). */
export function withRoleGuardFindings(findings: readonly ContentFinding[], next: readonly ContentFinding[]): ContentFinding[] {
  return [...findings.filter((f) => !isRoleGuardFinding(f)), ...next];
}

// --- the rerun in the next tick ------------------------------------------------------------------

/**
 * SEO's answer that lacks a required role, saved in the step row when the job's time is too short
 * for the rerun. The next tick reruns from it instead of asking for the first answer again. It
 * carries the keep-guard's result for that answer, so the keep-guard does not run twice.
 */
export type RoleGuardProgress = {
  version: 1;
  phase: "role_guard";
  /** Fingerprint of what the step read (as the keep-guard's); another one means start again. */
  text_key: string;
  output: unknown;
  /** The keep-guard's open points for `output`; null on a page without kept passages. */
  keep_findings: ContentFinding[] | null;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_write_tokens: number;
  cache_read_tokens: number;
  cost_eur: number;
  stop_reason: string | null;
};

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** The saved answer of this step for exactly this input; null otherwise. */
export function readRoleGuardProgress(raw: unknown, textKey: string): RoleGuardProgress | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1 || r.phase !== "role_guard" || r.text_key !== textKey || !r.output || typeof r.output !== "object") return null;
  return {
    version: 1,
    phase: "role_guard",
    text_key: textKey,
    output: r.output,
    keep_findings: Array.isArray(r.keep_findings) ? (r.keep_findings as ContentFinding[]) : null,
    model: typeof r.model === "string" ? r.model : "",
    input_tokens: num(r.input_tokens),
    output_tokens: num(r.output_tokens),
    cache_write_tokens: num(r.cache_write_tokens),
    cache_read_tokens: num(r.cache_read_tokens),
    cost_eur: num(r.cost_eur),
    stop_reason: typeof r.stop_reason === "string" ? r.stop_reason : null,
  };
}

/** Status line suffix while the step waits for its rerun; null for any other output. */
export function roleGuardProgressLabel(raw: unknown): string | null {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return r.version === 1 && r.phase === "role_guard" ? "Pain Points oder Wunschergebnis fehlen – zweiter Versuch folgt" : null;
}

/**
 * Whether the rerun has to wait for the next tick: a whole page text takes most of a tick, so
 * with less than `minMs` left the first answer is saved instead. A resumed answer never waits
 * again (its tick has the full budget).
 */
export function roleGuardWaits(input: { remainingMs: number; minMs: number; resumed: boolean }): boolean {
  return !input.resumed && input.remainingMs < input.minMs;
}
