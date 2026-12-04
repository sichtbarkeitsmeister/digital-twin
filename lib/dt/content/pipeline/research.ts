/**
 * The Recherche before the Analyse (Texte): one call with Anthropic's server tools, after the
 * Faktenauszug and before the Analyse call, tool_choice auto.
 *
 *   - web_fetch (at most once, only on the host of the page's live URL, crawl pages only): the
 *     live page read directly instead of the text the crawl stored. With at least 300 characters
 *     of plain text it becomes the page's existing text (`research.live_text`) for the Analyse
 *     and every later step (`loadContext`); otherwise the crawl text stays, as before.
 *   - web_search (at most three times, in German): what ranks for the main keyword or the page's
 *     topic and which questions people ask. The answer is two short lists, the users' questions
 *     (≤ 10) and the angles of the ranking pages (≤ 5), each with a source from the search.
 *
 * What the search returns only feeds `content_angle` and `fanout_questions`, never a fact about
 * the client: the Analyse gets it in a block that says so. The research never fails the step:
 * an error or a time-out is recorded in `errors`, and the Analyse runs exactly as before.
 * `DT_CONTENT_RESEARCH=off` switches the call off. Pages whose Analyse ran before this existed
 * have no `research` in their Analyse row and read the crawl text as before.
 */

import Anthropic from "@anthropic-ai/sdk";

import { AnthropicTimeoutError, callAnthropicFirstAvailable } from "@/lib/ai/anthropic-helpers";
import { resolveContentApiKey } from "@/lib/dt/content/model-config";
import { CONTENT_PAGE_TYPE_LABELS } from "@/lib/dt/content/page-types";
import { contentModelOutputLimit, contentModelParams, contentSystemBlocks, llmErrorMessage } from "@/lib/dt/content/pipeline/llm";
import type { ContentPipelineContext } from "@/lib/dt/content/pipeline/prompts";
import { estimateCostEur, estimateWebSearchCostEur, roundEur } from "@/lib/dt/content/pricing";
import { sumAnthropicUsage, type LlmTokenUsage } from "@/lib/dt/record-llm-usage";
import { readableText } from "@/lib/dt/seo/grounding-check/crawl";
import { DT_WEB_RESEARCH_TOOLS, sumServerToolUsage, type DtWebResearchUsage } from "@/lib/dt/seo/web-research";
import {
  CONTENT_RESEARCH_ITEM_MAX_CHARS as ITEM_MAX_CHARS,
  CONTENT_RESEARCH_MAX_ANGLES as MAX_ANGLES,
  CONTENT_RESEARCH_MAX_ERRORS as MAX_ERRORS,
  CONTENT_RESEARCH_MAX_QUERIES as MAX_QUERIES,
  CONTENT_RESEARCH_MAX_QUESTIONS as MAX_QUESTIONS,
  CONTENT_RESEARCH_MAX_SOURCES as MAX_SOURCES,
  contentResearchEnabled,
  type ContentPageResearch,
  type ContentResearchItem,
  type ContentResearchSource,
} from "@/lib/dt/content/pipeline/research-model";

/** Web searches of the research call (10 $ per 1,000 searches: at most 0.03 $ per page). */
export const CONTENT_RESEARCH_MAX_SEARCHES = 3;
/** Web fetches of the research call: the page's own live URL, once. */
export const CONTENT_RESEARCH_MAX_FETCHES = 1;
/** Output budget: two short lists (thinking comes on top through the model params). */
export const CONTENT_RESEARCH_MAX_TOKENS = 4_000;
/** A fetched page with less plain text than this (a JavaScript shell, a cookie wall) does not replace the crawl text. */
export const CONTENT_RESEARCH_MIN_LIVE_TEXT_CHARS = 300;
/** How much of the live page's text the prompts see (pages taken over from the crawl). */
export const EXISTING_TEXT_MAX_CHARS = 20_000;
/** What the fetch may put into the research call's context; a page of 20,000 characters is about 6,000 tokens. */
const FETCH_MAX_CONTENT_TOKENS = 10_000;
export const CONTENT_RESEARCH_USAGE_MODE = "content.research";

export type ContentResearchCall = { model: string; usage: LlmTokenUsage; web: DtWebResearchUsage };

function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

// --- the call ------------------------------------------------------------------------------------

type ResearchPage = Pick<ContentPipelineContext["page"], "name" | "path" | "url" | "source" | "page_type" | "keywords">;
type ResearchContext = Pick<ContentPipelineContext, "settings" | "contact" | "existingText"> & { page: ResearchPage };

/** The live URL the research may fetch: only a crawl page's own http(s) URL. */
export function contentResearchFetchTarget(page: Pick<ResearchPage, "source" | "url">): { url: string; host: string } | null {
  if (page.source !== "crawl" || !page.url) return null;
  try {
    const url = new URL(page.url.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    // The bare host also covers „www.“ and its other subdomains (a redirect between them).
    return { url: url.toString(), host: url.hostname.toLowerCase().replace(/^www\./, "") };
  } catch {
    return null;
  }
}

/** What the research searches for: the main keyword, else the page name. */
export function contentResearchQuery(page: Pick<ResearchPage, "name" | "keywords">): string {
  return page.keywords?.main.text.trim() || page.name.trim();
}

/**
 * The web tools of `web-research.ts` with this call's limits: three searches; one fetch, only on
 * the page's host and only when there is one. Both are called directly (`allowed_callers`),
 * not through dynamic filtering's code execution, so their results arrive as readable blocks.
 */
export function contentResearchTools(fetchHost: string | null): Anthropic.ToolUnion[] {
  const tools: Anthropic.ToolUnion[] = [];
  for (const tool of DT_WEB_RESEARCH_TOOLS) {
    if (tool.type === "web_search_20260209") {
      tools.push({ ...tool, max_uses: CONTENT_RESEARCH_MAX_SEARCHES, allowed_callers: ["direct"] });
    } else if (tool.type === "web_fetch_20260209" && fetchHost) {
      tools.push({
        ...tool,
        max_uses: CONTENT_RESEARCH_MAX_FETCHES,
        max_content_tokens: FETCH_MAX_CONTENT_TOKENS,
        allowed_domains: [fetchHost],
        allowed_callers: ["direct"],
      });
    }
  }
  return tools;
}

export const CONTENT_RESEARCH_SYSTEM =
  "Recherche für eine Seite. 1. Rufe die Live-URL mit web_fetch ab, falls angegeben. 2. Suche bis zu dreimal auf Deutsch nach dem Hauptkeyword oder Seitenthema (Ort nur, wenn er in den Fakten steht), um zu sehen, was rankt und welche Fragen Nutzer stellen. Antworte danach kurz mit zwei Listen: Fragen der Nutzer (höchstens 10) und Blickwinkel der rankenden Seiten (höchstens 5). Keine Fakten über den Anbieter.";

export const CONTENT_RESEARCH_QUESTIONS_HEADING = "## Fragen der Nutzer";
export const CONTENT_RESEARCH_ANGLES_HEADING = "## Blickwinkel der rankenden Seiten";

/** The town of the Kontaktdaten's address („Musterstr. 1, 20095 Hamburg“ → „Hamburg“), or null. */
function contactTown(contact: ResearchContext["contact"]): string | null {
  const address = contact?.lines.find((l) => l.label === "Adresse")?.value ?? "";
  const match = address.match(/(?:^|[,·]\s*)\d{4,5}\s+([^,·]+)$/u);
  return match ? match[1]!.trim() : null;
}

/**
 * The research call's prompt: the page's topic and its live URL, nothing internal (no
 * Anbieterfakten, no avatar, no notes, no company name), so nothing of it reaches a search query.
 * The only fact is the town of the public address, for the system prompt's „Ort“ rule.
 */
export function contentResearchPrompt(context: ResearchContext): {
  system: string;
  user: string;
  query: string;
  fetch: { url: string; host: string } | null;
} {
  const { page } = context;
  const fetch = contentResearchFetchTarget(page);
  const query = contentResearchQuery(page);
  const town = contactTown(context.contact);
  const keywords = page.keywords;
  const user = [
    [
      "## Seite",
      `Seite: ${page.name}`,
      page.path ? `Pfad: ${page.path}` : "",
      `Seitentyp: ${CONTENT_PAGE_TYPE_LABELS[page.page_type]}`,
      `Branche: ${context.settings.branche || "nicht angegeben"}`,
      `Hauptkeyword: ${keywords?.main.text.trim() || "nicht vorgegeben"}`,
      keywords && keywords.secondary.length > 0 ? `Nebenkeywords: ${keywords.secondary.map((k) => k.text).join(", ")}` : "",
      fetch ? `Live-URL: ${fetch.url}` : "Live-URL: keine",
    ]
      .filter(Boolean)
      .join("\n"),
    ["## Fakten", town ? `Ort: ${town}` : "Ort: keiner angegeben"].join("\n"),
    `## Suchanfrage\n${query}`,
    [
      "## Auftrag",
      fetch
        ? `- web_fetch: genau einmal auf die Live-URL ${fetch.url}. Den abgerufenen Text gibst du nicht wieder.`
        : "- Es gibt keine Live-URL: kein web_fetch.",
      `- web_search: höchstens ${CONTENT_RESEARCH_MAX_SEARCHES} Suchen auf Deutsch, ausgehend von der Suchanfrage oben. Nie den Firmennamen, keine Personen.`,
      "Antworte danach genau in diesem Format, ohne weiteren Text:",
      CONTENT_RESEARCH_QUESTIONS_HEADING,
      "- Frage, wie Nutzer sie stellen? (Quelle: URL aus der Websuche)",
      CONTENT_RESEARCH_ANGLES_HEADING,
      "- Blickwinkel in einem Satz (Quelle: URL aus der Websuche)",
    ].join("\n"),
  ].join("\n\n");
  return { system: CONTENT_RESEARCH_SYSTEM, user, query, fetch };
}

// --- reading the answer ----------------------------------------------------------------------------

/** Same URL for matching a source: scheme, „www.“, fragment and a trailing slash do not count. */
function urlKey(raw: string): string | null {
  const trimmed = raw.trim().replace(/[)\]>.,;:!?"'“”]+$/, "");
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.hostname.toLowerCase().replace(/^www\./, "")}${url.pathname.replace(/\/+$/, "")}${url.search}`;
  } catch {
    return null;
  }
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

/**
 * The fetched page as plain text. web_fetch usually returns text already; HTML (tags) goes
 * through the crawler's reader (no menus, scripts or styles), Markdown loses its marks and link
 * targets. Lines stay, blank runs collapse.
 */
export function fetchedPlainText(raw: string): string {
  let out = raw;
  if (/<(?:html|body|main|div|p|h[1-6]|li|span|section|article|br)\b[^>]*>/i.test(out)) out = readableText(out);
  out = out
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/^[ \t]*>[ \t]?/gm, "");
  return out
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

type LooseBlock = { type?: string; name?: string; input?: unknown; content?: unknown; text?: unknown; citations?: unknown };

type Inspection = {
  /** Every search result, first title wins. */
  results: Map<string, ContentResearchSource>;
  liveText: string | null;
  liveTextChars: number;
  fetchResults: number;
  searchResults: number;
  queries: string[];
  errors: string[];
};

function inspectBlocks(blocks: readonly unknown[], fetch: { url: string } | null): Inspection {
  const results = new Map<string, ContentResearchSource>();
  const queries: string[] = [];
  const errors: string[] = [];
  let liveText: string | null = null;
  let liveTextChars = 0;
  let fetchResults = 0;
  let searchResults = 0;
  let fetchSeen = false;
  const addResult = (url: unknown, title: unknown) => {
    if (typeof url !== "string") return;
    const key = urlKey(url);
    if (!key) return;
    const clean = text(title, 300) || null;
    const existing = results.get(key);
    if (!existing) results.set(key, { url: url.trim(), title: clean });
    else if (!existing.title && clean) existing.title = clean;
  };

  for (const raw of blocks) {
    if (!raw || typeof raw !== "object") continue;
    const block = raw as LooseBlock;
    if (block.type === "server_tool_use" && block.name === "web_search") {
      const query = text(rec(block.input).query, 300);
      if (query) queries.push(query);
    } else if (block.type === "web_search_tool_result") {
      if (Array.isArray(block.content)) {
        searchResults += 1;
        for (const item of block.content as Array<{ type?: string; url?: unknown; title?: unknown }>) {
          if (item?.type === "web_search_result") addResult(item.url, item.title);
        }
      } else {
        errors.push(`web_search: ${text(rec(block.content).error_code, 60) || "unbekannter Fehler"}`);
      }
    } else if (block.type === "web_fetch_tool_result") {
      fetchSeen = true;
      const content = rec(block.content);
      if (content.type !== "web_fetch_result") {
        errors.push(`web_fetch: ${text(content.error_code, 60) || "unbekannter Fehler"}`);
        continue;
      }
      fetchResults += 1;
      const source = rec(rec(content.content).source);
      if (source.type !== "text" || typeof source.data !== "string") {
        errors.push("web_fetch: kein Text (z. B. PDF)");
        continue;
      }
      const plain = fetchedPlainText(source.data).slice(0, EXISTING_TEXT_MAX_CHARS);
      if (liveText == null) {
        liveTextChars = plain.length;
        if (plain.length >= CONTENT_RESEARCH_MIN_LIVE_TEXT_CHARS) liveText = plain;
        else errors.push(`web_fetch: zu wenig Text (${plain.length} Zeichen)`);
      }
    }
  }
  if (fetch && !fetchSeen) errors.push("web_fetch: nicht aufgerufen");
  return { results, liveText, liveTextChars, fetchResults, searchResults, queries: [...new Set(queries)].slice(0, MAX_QUERIES), errors };
}

type Line = { text: string; urls: string[] };

/**
 * The answer as lines, each with the URLs its text blocks cite. Only the text after the last
 * tool result counts (the model's preamble before its searches is no answer). Citation-split
 * text blocks of one line are joined without a break.
 */
function answerLines(blocks: readonly unknown[]): Line[] {
  let start = 0;
  blocks.forEach((raw, i) => {
    const type = (raw as LooseBlock | null)?.type;
    if (type === "web_search_tool_result" || type === "web_fetch_tool_result") start = i + 1;
  });
  const lines: Line[] = [{ text: "", urls: [] }];
  for (const raw of blocks.slice(start)) {
    const block = raw as LooseBlock;
    if (block?.type !== "text" || typeof block.text !== "string") {
      lines.push({ text: "", urls: [] });
      continue;
    }
    const urls = (Array.isArray(block.citations) ? block.citations : [])
      .map((c) => rec(c))
      .filter((c) => c.type === "web_search_result_location" && typeof c.url === "string")
      .map((c) => c.url as string);
    block.text.split("\n").forEach((part, i) => {
      if (i > 0) lines.push({ text: "", urls: [] });
      const line = lines[lines.length - 1]!;
      line.text += part;
      if (part.trim()) line.urls.push(...urls);
    });
  }
  return lines;
}

const ITEM_RE = /^(?:[-*•–]|\d{1,2}[.)])\s+/;
const QUELLE_RE = /\s*\(?\s*Quelle\s*:\s*(\S+?)\s*\)?\s*$/i;
const URL_RE = /https?:\/\/[^\s)\]>]+/i;

/** The two lists of the answer, each item with a source the search returned (or none). */
export function parseResearchAnswer(
  blocks: readonly unknown[],
  results: ReadonlyMap<string, ContentResearchSource>,
): { questions: ContentResearchItem[]; angles: ContentResearchItem[] } {
  const known = (url: string | undefined): string | null => {
    if (!url) return null;
    const key = urlKey(url);
    return key ? (results.get(key)?.url ?? null) : null;
  };
  const questions: ContentResearchItem[] = [];
  const angles: ContentResearchItem[] = [];
  const seen = new Set<string>();
  let section: "questions" | "angles" | null = null;
  for (const line of answerLines(blocks)) {
    const t = line.text.trim();
    if (!t) continue;
    if (!ITEM_RE.test(t)) {
      const heading = t.replace(/^#+\s*/, "").replace(/\*\*|__/g, "");
      if (/blickwinkel/i.test(heading)) section = "angles";
      else if (/fragen/i.test(heading)) section = "questions";
      continue;
    }
    if (!section) continue;
    let item = t.replace(ITEM_RE, "");
    const quelle = item.match(QUELLE_RE);
    const explicit = quelle?.[1] ?? item.match(URL_RE)?.[0];
    if (quelle) item = item.slice(0, quelle.index);
    item = item
      .replace(URL_RE, "")
      .replace(/\*\*|__/g, "")
      .replace(/\[\d+\]/g, "")
      .replace(/\(\s*\)/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, ITEM_MAX_CHARS);
    const key = `${section}|${item.toLowerCase().replace(/[?!.\s]+$/g, "")}`;
    if (!item || seen.has(key)) continue;
    seen.add(key);
    const source = known(explicit) ?? line.urls.map((u) => known(u)).find(Boolean) ?? null;
    const list = section === "questions" ? questions : angles;
    list.push({ text: item, source_url: source });
  }
  return { questions: questions.slice(0, MAX_QUESTIONS), angles: angles.slice(0, MAX_ANGLES) };
}

/** The search results for the record: those the lists cite first, then the others. */
function orderedSources(results: ReadonlyMap<string, ContentResearchSource>, cited: readonly (string | null)[]): ContentResearchSource[] {
  const all = [...results.values()];
  const citedUrls = new Set(cited.filter((u): u is string => Boolean(u)));
  return [...all.filter((s) => citedUrls.has(s.url)), ...all.filter((s) => !citedUrls.has(s.url))].slice(0, MAX_SOURCES);
}

function emptyResearch(context: ResearchContext, at: string): ContentPageResearch {
  return {
    live_text_source: context.page.source === "crawl" && context.existingText?.trim() ? "crawl" : "none",
    live_text_chars: 0,
    questions: [],
    angles: [],
    sources: [],
    queries: [],
    searches: 0,
    fetches: 0,
    errors: [],
    at,
    model: null,
    input_tokens: 0,
    output_tokens: 0,
    cache_write_tokens: 0,
    cache_read_tokens: 0,
    cost_eur: 0,
  };
}

function withBilling(research: ContentPageResearch, call: ContentResearchCall): ContentPageResearch {
  return {
    ...research,
    model: call.model,
    input_tokens: call.usage.inputTokens,
    output_tokens: call.usage.outputTokens,
    cache_write_tokens: call.usage.cacheWriteTokens ?? 0,
    cache_read_tokens: call.usage.cacheReadTokens ?? 0,
    searches: call.web.webSearchRequests,
    fetches: call.web.webFetchRequests,
    cost_eur: roundEur(estimateCostEur(call.model, call.usage) + estimateWebSearchCostEur(call.web.webSearchRequests)),
  };
}

function shortError(error: unknown): string {
  if (error instanceof AnthropicTimeoutError) return `Zeitlimit erreicht (${Math.round(error.timeoutMs / 1000)} s)`;
  return llmErrorMessage(error).replace(/\s+/g, " ").slice(0, 300);
}

/**
 * The research call. Null only when it is switched off (`DT_CONTENT_RESEARCH=off`): then no
 * call is made. Otherwise it always returns the research: on an error or a time-out with the
 * error in `errors`, no live text and no lists, so the Analyse runs as before. Every answered
 * call is billed through `onCall` (tokens and searches), also one whose answer is not used.
 */
export async function runContentResearch(input: {
  context: ResearchContext;
  models: string[];
  timeoutMs: number;
  env?: Record<string, string | undefined>;
  /** Defaults to the Texte key. */
  apiKey?: string | null;
  onCall?: (call: ContentResearchCall) => Promise<void> | void;
  now?: Date;
  /** Tests hand in a client pointed at the local fake API. */
  anthropic?: Anthropic;
}): Promise<ContentPageResearch | null> {
  if (!contentResearchEnabled(input.env)) return null;
  const { context } = input;
  const at = (input.now ?? new Date()).toISOString();
  const empty = emptyResearch(context, at);
  const fail = (message: string, base: ContentPageResearch = empty): ContentPageResearch => ({
    ...base,
    errors: [...base.errors, message].slice(0, MAX_ERRORS),
  });

  let anthropic = input.anthropic;
  if (!anthropic) {
    const apiKey = input.apiKey ?? resolveContentApiKey();
    if (!apiKey) return fail("Der KI-Zugang für Texte ist nicht eingerichtet (Schlüssel fehlt).");
    anthropic = new Anthropic({ apiKey });
  }

  const prompt = contentResearchPrompt(context);
  let result: Awaited<ReturnType<typeof callAnthropicFirstAvailable>>;
  try {
    result = await callAnthropicFirstAvailable({
      anthropic,
      models: input.models,
      maxTokens: CONTENT_RESEARCH_MAX_TOKENS,
      modelParams: (model) => {
        const params = contentModelParams(model, CONTENT_RESEARCH_MAX_TOKENS);
        return { ...params, maxTokens: Math.min(params.maxTokens, contentModelOutputLimit(model)) };
      },
      timeoutMs: Math.max(1_000, input.timeoutMs),
      stream: true,
      // A cut stream still returns its blocks, so the searches that ran are billed.
      partialOnTimeout: true,
      system: contentSystemBlocks(prompt.system),
      tools: contentResearchTools(prompt.fetch?.host ?? null),
      toolChoice: { type: "auto" },
      messages: [{ role: "user", content: prompt.user }],
    });
  } catch (error) {
    return fail(`Recherche übersprungen: ${shortError(error)}`);
  }
  if (!result) return fail("Recherche übersprungen: Das KI-Modell ist nicht verfügbar.");

  const { response } = result;
  const content = response.content as unknown[];
  const inspection = inspectBlocks(content, prompt.fetch);
  const reported = sumServerToolUsage(response.usage);
  // A cut stream has no final usage: the result blocks count what ran.
  const web: DtWebResearchUsage = {
    webSearchRequests: Math.max(reported.webSearchRequests, inspection.searchResults),
    webFetchRequests: Math.max(reported.webFetchRequests, inspection.fetchResults),
  };
  const call: ContentResearchCall = { model: result.model, usage: sumAnthropicUsage(response.usage), web };
  try {
    await input.onCall?.(call);
  } catch (error) {
    console.warn("[content] research usage not recorded:", error instanceof Error ? error.message : error);
  }
  const billed = { ...withBilling(empty, call), queries: inspection.queries };

  // Only a finished answer counts; anything else skips the research (the call stays billed).
  if (result.timedOut || response.stop_reason == null) {
    return fail(`Recherche übersprungen: Zeitlimit erreicht (${Math.round(input.timeoutMs / 1000)} s)`, billed);
  }
  if (response.stop_reason !== "end_turn" && response.stop_reason !== "stop_sequence") {
    return fail(`Recherche übersprungen: Antwort unvollständig (${response.stop_reason})`, billed);
  }

  const lists = parseResearchAnswer(content, inspection.results);
  const live = inspection.liveText;
  return {
    ...billed,
    live_text_source: live ? "web_fetch" : empty.live_text_source,
    live_text_chars: inspection.liveTextChars,
    ...(live ? { live_text: live } : {}),
    questions: lists.questions,
    angles: lists.angles,
    sources: orderedSources(inspection.results, [...lists.questions, ...lists.angles].map((i) => i.source_url)),
    errors: inspection.errors.slice(0, MAX_ERRORS),
  };
}
