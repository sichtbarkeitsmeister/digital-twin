/**
 * „Bestehender Text“: on a page with an existing text (a crawl page with its live text, or a page
 * with an uploaded Word file) the Analyse sorts every passage of that text into keep, rewrite or
 * drop (`existing_inventory` in its output, no migration). Kept passages count as confirmed facts:
 * SEO builds them into the new structure, later steps keep them (`keptPassagesBlock` in
 * `prompts.ts`), and the code checks after every text step that their numbers and names are still
 * there (`keep-guard.ts`). The editor may change a decision in the page window until SEO runs.
 * Pure; safe for client code and tests.
 */

import { CONTENT_STEP_ANALYSE, CONTENT_STEP_SEO } from "@/lib/dt/content/pipeline/steps";

export const EXISTING_INVENTORY_DECISIONS = ["keep", "rewrite", "drop"] as const;
export type ExistingInventoryDecision = (typeof EXISTING_INVENTORY_DECISIONS)[number];

export type ExistingInventoryPassage = {
  /** p1, p2 … unique within the page. */
  id: string;
  /** The passage's wording, at most 600 characters. */
  excerpt: string;
  /** 1–4 words. */
  topic: string;
  /** keep = stays (wording may be smoothed), rewrite = topic stays, text new, drop = not on this page. */
  decision: ExistingInventoryDecision;
  /** One sentence. */
  reason: string;
};

/** At most this many passages; the Analyse prompt says so too. */
export const EXISTING_INVENTORY_MAX = 30;
/** An excerpt is cut here. */
export const EXISTING_INVENTORY_EXCERPT_MAX = 600;

/**
 * The page has an existing text for the Analyse to inventory: a crawl page with its live URL, or a
 * page with an uploaded Word file (the same pages on which SEO may be switched off).
 */
export function pageHasExistingText(page: { source: string; source_url: string | null }): boolean {
  return (page.source === "crawl" && Boolean(page.source_url)) || page.source === "upload";
}

/** The names of the three decisions in the page window. */
export const EXISTING_INVENTORY_DECISION_LABELS: Record<ExistingInventoryDecision, string> = {
  keep: "Übernehmen",
  rewrite: "Neu schreiben",
  drop: "Weglassen",
};

export function isExistingInventoryDecision(value: unknown): value is ExistingInventoryDecision {
  return typeof value === "string" && (EXISTING_INVENTORY_DECISIONS as readonly string[]).includes(value);
}

function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * `existing_inventory` read leniently: at most 30 passages, the excerpt cut at 600 characters, an
 * unknown decision becomes „keep“ (in doubt the content stays), every id unique (a missing or
 * repeated one gets the next free „pN“). A passage without excerpt is left out.
 */
export function normalizeExistingInventory(raw: unknown): ExistingInventoryPassage[] {
  if (!Array.isArray(raw)) return [];
  const items = raw
    .map((item) => {
      const r = rec(item);
      return {
        id: str(r.id, 20).replace(/\s+/g, ""),
        excerpt: str(r.excerpt, EXISTING_INVENTORY_EXCERPT_MAX),
        topic: str(r.topic, 80),
        decision: isExistingInventoryDecision(r.decision) ? r.decision : ("keep" as const),
        reason: str(r.reason, 400),
      };
    })
    .filter((p) => p.excerpt)
    .slice(0, EXISTING_INVENTORY_MAX);
  const used = new Set<string>();
  const given = new Set(items.map((p) => p.id.toLowerCase()).filter(Boolean));
  let next = 1;
  return items.map((p) => {
    let id = p.id;
    if (!id || used.has(id.toLowerCase())) {
      // A fresh id must not take the one a later passage brings along.
      while (used.has(`p${next}`) || given.has(`p${next}`)) next += 1;
      id = `p${next}`;
      next += 1;
    }
    used.add(id.toLowerCase());
    return { ...p, id };
  });
}

/** The inventory of a stored Analyse output; null when the output has none (older outputs, pages without existing text). */
export function readExistingInventory(analyse: unknown): ExistingInventoryPassage[] | null {
  const list = rec(analyse).existing_inventory;
  return Array.isArray(list) ? normalizeExistingInventory(list) : null;
}

export const EXISTING_INVENTORY_LOCKED_SEO = "SEO hat den Text schon geschrieben: Die Entscheidungen lassen sich nur ändern, solange SEO noch nicht gelaufen ist.";
export const EXISTING_INVENTORY_LOCKED_RUNNING = "Die Seite läuft gerade. Zum Ändern „Stoppen“, die Entscheidungen ändern und dann „Weiterlaufen lassen“.";

/**
 * Why the decisions cannot be changed now; null while they can. Only until SEO has run (a missing,
 * pending or failed SEO row), and not while the page runs: SEO could read them in that moment.
 */
export function existingInventoryLockReason(
  page: { state: string },
  steps: readonly { step: number; status: string }[],
): string | null {
  const seo = steps.find((s) => s.step === CONTENT_STEP_SEO);
  if (seo && seo.status !== "pending" && seo.status !== "error") return EXISTING_INVENTORY_LOCKED_SEO;
  if (page.state === "laeuft") return EXISTING_INVENTORY_LOCKED_RUNNING;
  return null;
}

/** The Analyse's inventory for the page window, with the lock; null while there is none. */
export function reviewExistingInventory(
  page: { state: string },
  steps: readonly { step: number; status: string; output?: unknown }[],
): { passages: ExistingInventoryPassage[]; locked: string | null } | null {
  const row = steps.find((s) => s.step === CONTENT_STEP_ANALYSE);
  if (!row || (row.status !== "done" && row.status !== "waiting")) return null;
  const passages = readExistingInventory(row.output);
  if (!passages) return null;
  return { passages, locked: existingInventoryLockReason(page, steps) };
}

/** The editor's decisions on the inventory; ids the inventory does not have are reported, not added. */
export function applyExistingInventoryDecisions(
  inventory: readonly ExistingInventoryPassage[],
  changes: ReadonlyArray<{ id: string; decision: ExistingInventoryDecision }>,
): { inventory: ExistingInventoryPassage[]; changed: number; unknown: string[] } {
  const wanted = new Map(changes.map((c) => [c.id, c.decision]));
  const known = new Set(inventory.map((p) => p.id));
  let changed = 0;
  const next = inventory.map((p) => {
    const decision = wanted.get(p.id);
    if (!decision || decision === p.decision) return p;
    changed += 1;
    return { ...p, decision };
  });
  return { inventory: next, changed, unknown: [...wanted.keys()].filter((id) => !known.has(id)) };
}
