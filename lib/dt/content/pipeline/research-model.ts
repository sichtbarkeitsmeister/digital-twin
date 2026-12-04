/**
 * The Recherche's stored shape and what reads it (no SDK, no network): the Analyse's prompt
 * block, the job's „still to run“ check, the page window. The call itself is in `research.ts`.
 * Stored in the Analyse's step row under `research`, next to `page_facts` (no migration).
 */

/** `off` switches the research call off. */
export const CONTENT_RESEARCH_ENV = "DT_CONTENT_RESEARCH";
/** How long the research call may take; the job gives the part this much of a tick. */
export const CONTENT_RESEARCH_MAX_MS = 90_000;

export const CONTENT_RESEARCH_MAX_QUESTIONS = 10;
export const CONTENT_RESEARCH_MAX_ANGLES = 5;
export const CONTENT_RESEARCH_MAX_SOURCES = 15;
export const CONTENT_RESEARCH_MAX_QUERIES = 10;
export const CONTENT_RESEARCH_MAX_ERRORS = 10;
export const CONTENT_RESEARCH_ITEM_MAX_CHARS = 300;

/** Where the page's existing text comes from after the research. */
export type ContentResearchLiveTextSource = "web_fetch" | "crawl" | "none";

export type ContentResearchSource = { url: string; title: string | null };

/** A question or an angle with the search result it rests on (null when none could be matched). */
export type ContentResearchItem = { text: string; source_url: string | null };

export type ContentPageResearch = {
  live_text_source: ContentResearchLiveTextSource;
  /** Characters of the fetched page as plain text (capped); 0 when nothing was fetched. */
  live_text_chars: number;
  /** The fetched text, when it had at least 300 characters: the page's existing text from now on. */
  live_text?: string;
  /** The users' questions the search showed (≤ 10). */
  questions: ContentResearchItem[];
  /** The angles of the ranking pages (≤ 5). */
  angles: ContentResearchItem[];
  /** What the search returned, the cited results first. */
  sources: ContentResearchSource[];
  /** The search queries the model ran. */
  queries: string[];
  searches: number;
  fetches: number;
  /** Why something is missing: a failed fetch or search, a time-out, the call's error. */
  errors: string[];
  at: string;
  model: string | null;
  input_tokens: number;
  output_tokens: number;
  cache_write_tokens: number;
  cache_read_tokens: number;
  /** Tokens plus the search fee. */
  cost_eur: number;
};

export function contentResearchEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = env[CONTENT_RESEARCH_ENV]?.trim().toLowerCase() ?? "";
  return !["off", "0", "false", "no", "aus", "nein"].includes(value);
}

function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function count(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function readItems(value: unknown, max: number): ContentResearchItem[] {
  if (!Array.isArray(value)) return [];
  const items: ContentResearchItem[] = [];
  for (const raw of value) {
    const r = rec(raw);
    const t = text(r.text, CONTENT_RESEARCH_ITEM_MAX_CHARS);
    if (!t) continue;
    const url = text(r.source_url, 2_000);
    items.push({ text: t, source_url: url || null });
  }
  return items.slice(0, max);
}

/** The research stored in the Analyse's step row, or null (not run yet, or a page from before). */
export function readContentResearch(output: unknown): ContentPageResearch | null {
  const raw = rec(rec(output).research);
  const source = raw.live_text_source;
  if (source !== "web_fetch" && source !== "crawl" && source !== "none") return null;
  const liveText = typeof raw.live_text === "string" && raw.live_text.trim() ? raw.live_text : undefined;
  return {
    live_text_source: source === "web_fetch" && !liveText ? "crawl" : source,
    live_text_chars: count(raw.live_text_chars),
    ...(liveText ? { live_text: liveText } : {}),
    questions: readItems(raw.questions, CONTENT_RESEARCH_MAX_QUESTIONS),
    angles: readItems(raw.angles, CONTENT_RESEARCH_MAX_ANGLES),
    sources: (Array.isArray(raw.sources) ? raw.sources : [])
      .map((s) => ({ url: text(rec(s).url, 2_000), title: text(rec(s).title, 300) || null }))
      .filter((s) => s.url)
      .slice(0, CONTENT_RESEARCH_MAX_SOURCES),
    queries: (Array.isArray(raw.queries) ? raw.queries : [])
      .map((q) => text(q, 300))
      .filter(Boolean)
      .slice(0, CONTENT_RESEARCH_MAX_QUERIES),
    searches: count(raw.searches),
    fetches: count(raw.fetches),
    errors: (Array.isArray(raw.errors) ? raw.errors : [])
      .map((e) => text(e, 500))
      .filter(Boolean)
      .slice(0, CONTENT_RESEARCH_MAX_ERRORS),
    at: text(raw.at, 40),
    model: text(raw.model, 120) || null,
    input_tokens: count(raw.input_tokens),
    output_tokens: count(raw.output_tokens),
    cache_write_tokens: count(raw.cache_write_tokens),
    cache_read_tokens: count(raw.cache_read_tokens),
    cost_eur: count(raw.cost_eur),
  };
}

/** The Analyse's output as later prompts quote it: without the research (its lists are in the Analyse, its text is the existing text). */
export function withoutContentResearch(output: unknown): unknown {
  if (!output || typeof output !== "object" || Array.isArray(output) || !("research" in output)) return output;
  const rest = { ...(output as Record<string, unknown>) };
  delete rest.research;
  return rest;
}

/** The research is still to run for this Analyse row: switched on and not stored yet. */
export function contentResearchDue(output: unknown, env: Record<string, string | undefined> = process.env): boolean {
  return contentResearchEnabled(env) && readContentResearch(output) == null;
}

// --- what the Analyse reads ------------------------------------------------------------------------

export const CONTENT_RESEARCH_BLOCK_HEADING = "## Recherche (nur für Blickwinkel und Fragen, keine Fakten über den Anbieter)";

/** The research has something for the Analyse's prompt. */
export function hasResearchLists(research: ContentPageResearch | null | undefined): research is ContentPageResearch {
  return Boolean(research && (research.questions.length > 0 || research.angles.length > 0));
}

/** The Analyse's block: questions, angles and the source URLs; empty string without lists. */
export function contentResearchBlock(research: ContentPageResearch | null | undefined): string {
  if (!hasResearchLists(research)) return "";
  const item = (i: ContentResearchItem) => `- ${i.text}${i.source_url ? ` (Quelle: ${i.source_url})` : ""}`;
  return [
    CONTENT_RESEARCH_BLOCK_HEADING,
    research.questions.length > 0 ? `Fragen der Nutzer:\n${research.questions.map(item).join("\n")}` : "",
    research.angles.length > 0 ? `Blickwinkel der rankenden Seiten:\n${research.angles.map(item).join("\n")}` : "",
    research.sources.length > 0
      ? `Quellen der Websuche:\n${research.sources
          .slice(0, 10)
          .map((s) => `- ${s.title ? `${s.title} – ` : ""}${s.url}`)
          .join("\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** How a question is matched between the research and the Analyse's fan-out list. */
export function researchQuestionKey(question: string): string {
  return question.trim().toLowerCase().replace(/[?!.\s]+$/g, "");
}

/** „Live-Abruf“ / „Crawl“ for the page window; null when the page has no live text (structure, upload). */
export function liveTextSourceLabel(source: ContentResearchLiveTextSource): string | null {
  if (source === "web_fetch") return "Live-Abruf";
  if (source === "crawl") return "Crawl";
  return null;
}
