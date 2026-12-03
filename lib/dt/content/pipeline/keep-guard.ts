/**
 * The code check for the passages the Analyse kept from a page's existing text („keep“ in
 * `existing_inventory`, see `existing-inventory.ts`). After every step that writes text, except
 * the Watermark Entfernung (it has its own guard, `rephrase-guard.ts`), the whole new text as
 * plain text must still contain every number and every brand-like name of every kept passage.
 * The same rules as the Watermark guard: digits without separators („1.500“ = „1500“), names as
 * `brands()` finds them (all capitals like „IWC“, a capital inside the word like „iPhone“).
 * Written-out numbers are not checked („drei“ is no number here), the wording may change freely.
 *
 * A miss reruns the step once with the note „Aus „Übernommene Inhalte“ fehlt: …“
 * (`keepGuardRetryNote`, wired in `run-step.ts`); what is still missing then becomes an open point
 * „Übernommener Inhalt fehlt“ with severity high (`keepGuardFindings`), and the text is saved.
 * Pure; no Supabase, no model.
 */

import type { ExistingInventoryPassage } from "@/lib/dt/content/pipeline/existing-inventory";
import { brands, numbers } from "@/lib/dt/content/pipeline/rephrase-guard";
import { blocksToPromptText, htmlToPlainText, type ContentTextBlock } from "@/lib/dt/content/render";
import type { ContentFinding } from "@/lib/dt/content/types";

/** What of one kept passage the code can check: its numbers (digits only) and its brand-like names. */
export type KeptPassageItems = { id: string; topic: string; numbers: string[]; names: string[] };

/** What of one kept passage a text lacks. */
export type KeepGuardMiss = KeptPassageItems;

/** „1. “ or „2) “ at the start of a line is a list's numbering, not a number of the passage. */
const LIST_NUMBER_RE = /^[ \t]*\d{1,2}[.)][ \t]+/gm;
/** A phone number in any grouping („0511 / 554 785 85“), as `step-patch.ts` finds it. */
const PHONE_RE = /(?:\+\s?49|\b0)[\d\s/().‑-]{5,}\d/g;

/** Phone numbers in one piece, so a new grouping („0511 55478585“) is no lost number. */
function joinPhones(text: string): string {
  return text.replace(PHONE_RE, (match) => match.replace(/\D/g, ""));
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/**
 * The checkable items of the kept passages. A passage without numbers and names is not listed:
 * the code cannot check it, the prompts carry it („Übernommene Inhalte“).
 */
export function keptPassageItems(passages: readonly ExistingInventoryPassage[]): KeptPassageItems[] {
  return passages
    .filter((p) => p.decision === "keep")
    .map((p) => {
      const text = joinPhones(p.excerpt.replace(LIST_NUMBER_RE, ""));
      return { id: p.id, topic: p.topic, numbers: unique(numbers(text)), names: brands(text) };
    })
    .filter((item) => item.numbers.length > 0 || item.names.length > 0);
}

/** The whole text as plain text: every heading and every Abschnitt. */
export function blocksPlainText(blocks: readonly Pick<ContentTextBlock, "heading" | "html">[]): string {
  return blocks
    .map((b) => `${b.heading ?? ""}\n${htmlToPlainText(b.html)}`)
    .join("\n")
    .replace(/\s+/g, " ")
    .trim();
}

/** What of the kept passages the text lacks, per passage; empty when everything is there. */
export function keepGuardMisses(items: readonly KeptPassageItems[], blocks: readonly Pick<ContentTextBlock, "heading" | "html">[]): KeepGuardMiss[] {
  if (items.length === 0) return [];
  const plain = blocksPlainText(blocks);
  const present = new Set(numbers(joinPhones(plain)));
  return items
    .map((item) => ({
      id: item.id,
      topic: item.topic,
      numbers: item.numbers.filter((n) => !present.has(n)),
      names: item.names.filter((name) => !plain.includes(name)),
    }))
    .filter((miss) => miss.numbers.length > 0 || miss.names.length > 0);
}

export type KeepGuardCheck = {
  /** Everything of the kept passages the new text lacks: what the open points name. */
  missing: KeepGuardMiss[];
  /**
   * What of it the text before the step still had, i.e. what this step lost: what a rerun asks
   * for. A step that writes the text anew (SEO) lost everything that is missing.
   */
  lost: KeepGuardMiss[];
};

/**
 * The check after one step. `fromScratch`: the step writes the page anew (SEO), so every kept item
 * must be in its text; any other step only answers for what the text before it had: an item the
 * text already lacked stays an open point but does not rerun the step again.
 */
export function checkKeptPassages(
  items: readonly KeptPassageItems[],
  before: readonly Pick<ContentTextBlock, "heading" | "html">[],
  after: readonly Pick<ContentTextBlock, "heading" | "html">[],
  options: { fromScratch: boolean },
): KeepGuardCheck {
  const missing = keepGuardMisses(items, after);
  if (options.fromScratch || missing.length === 0) return { missing, lost: missing };
  const earlier = new Map(keepGuardMisses(items, before).map((m) => [m.id, m]));
  const lost = missing
    .map((miss) => {
      const had = earlier.get(miss.id);
      if (!had) return miss;
      return {
        ...miss,
        numbers: miss.numbers.filter((n) => !had.numbers.includes(n)),
        names: miss.names.filter((name) => !had.names.includes(name)),
      };
    })
    .filter((miss) => miss.numbers.length > 0 || miss.names.length > 0);
  return { missing, lost };
}

/** How many items are missing in all; the fewer, the better the attempt. */
export function keepGuardMissCount(misses: readonly KeepGuardMiss[]): number {
  return misses.reduce((sum, m) => sum + m.numbers.length + m.names.length, 0);
}

/** „Zahl 1500, „IWC““ – what one passage lacks, in words. */
export function describeKeepGuardMiss(miss: Pick<KeepGuardMiss, "numbers" | "names">): string {
  const parts: string[] = [];
  if (miss.numbers.length > 0) parts.push(`${miss.numbers.length === 1 ? "Zahl" : "Zahlen"} ${miss.numbers.join(", ")}`);
  if (miss.names.length > 0) parts.push(`${miss.names.length === 1 ? "Name" : "Namen"} ${miss.names.map((n) => `„${n}“`).join(", ")}`);
  return parts.join(", ");
}

/** „Aus „Übernommene Inhalte“ fehlt: [p3] Zahl 1500; [p7] Name „IWC““ */
export function keepGuardMissLine(misses: readonly KeepGuardMiss[]): string {
  return `Aus „Übernommene Inhalte“ fehlt: ${misses.map((m) => `[${m.id}] ${describeKeepGuardMiss(m)}`).join("; ")}`;
}

/**
 * The extra note of the rerun, appended to the step's user prompt. With `firstAttempt` the model
 * works on its own first text instead of starting again; the Aktualitätsprüfung gets none (it
 * changes only single statements of the text it was given).
 */
export function keepGuardRetryNote(misses: readonly KeepGuardMiss[], firstAttempt: readonly ContentTextBlock[] | null): string {
  return [
    "## Zweiter Versuch: Übernommene Inhalte fehlen",
    `${keepGuardMissLine(misses)}.`,
    firstAttempt
      ? "Nimm den folgenden ersten Versuch als Ausgangspunkt und gib den ganzen Text zurück: Bau das Fehlende mit der Aussage seiner Passage aus „Übernommene Inhalte“ in einen passenden Abschnitt ein. Alles andere bleibt, wie es ist."
      : "Diese Angaben stehen im Text, den du bekommen hast, und bleiben dort stehen. Ändere keine Stelle so, dass sie verloren gehen.",
    firstAttempt ? blocksToPromptText(firstAttempt) : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export const KEEP_GUARD_FINDING_TITLE = "Übernommener Inhalt fehlt";

export function isKeepGuardFinding(finding: Pick<ContentFinding, "title">): boolean {
  return finding.title.startsWith(KEEP_GUARD_FINDING_TITLE);
}

/**
 * The open points for what is still missing after the rerun: one per passage, severity high. The
 * title names the passage, so „So lassen“ holds across the later steps.
 */
export function keepGuardFindings(misses: readonly KeepGuardMiss[], stepName: string): ContentFinding[] {
  return misses.map((miss) => ({
    title: `${KEEP_GUARD_FINDING_TITLE} (${miss.id})`,
    problem: `Die Analyse hat die Passage ${miss.id}${miss.topic ? ` („${miss.topic}“)` : ""} des bisherigen Texts übernommen. Nach ${stepName} fehlt im Text: ${describeKeepGuardMiss(miss)}.`,
    proposal: "Die fehlenden Angaben mit ihrer Aussage in einen passenden Abschnitt einbauen (Abschnitt ändern oder überarbeiten lassen) – oder so lassen, wenn sie nicht mehr gelten.",
    severity: "high",
    severity_label: "Wichtig",
    block_id: null,
  }));
}

/** The page's open points with the keep-guard's ones replaced by `next` (the latest check counts). */
export function withKeepGuardFindings(findings: readonly ContentFinding[], next: readonly ContentFinding[]): ContentFinding[] {
  return [...findings.filter((f) => !isKeepGuardFinding(f)), ...next];
}

// --- the rerun in the next tick ------------------------------------------------------------------

/**
 * A text step's first answer that lost kept content, saved in the step row when the job's time
 * is too short for the rerun (a whole page text takes most of a tick). The next tick reruns the
 * step with the note, from this answer, instead of calling the model for the first answer again.
 */
export type KeepGuardProgress = {
  version: 1;
  phase: "keep_guard";
  /** Fingerprint of what the step read (text, title, meta, kept passages); another one means start again. */
  text_key: string;
  output: unknown;
  model: string;
  input_tokens: number;
  output_tokens: number;
  /** Prompt-cache tokens of the first answer (written / read); absent in rows saved before. */
  cache_write_tokens?: number;
  cache_read_tokens?: number;
  cost_eur: number;
  stop_reason: string | null;
};

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** The saved first answer of this step for exactly this input; null otherwise. */
export function readKeepGuardProgress(raw: unknown, textKey: string): KeepGuardProgress | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1 || r.phase !== "keep_guard" || r.text_key !== textKey || !r.output || typeof r.output !== "object") return null;
  return {
    version: 1,
    phase: "keep_guard",
    text_key: textKey,
    output: r.output,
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
export function keepGuardProgressLabel(raw: unknown): string | null {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return r.version === 1 && r.phase === "keep_guard" ? "übernommene Inhalte fehlen – zweiter Versuch folgt" : null;
}
