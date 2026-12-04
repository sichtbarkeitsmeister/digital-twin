/**
 * The Recherche before the Analyse (lib/dt/content/pipeline/research.ts): the tools and the
 * prompt, the live text from web_fetch, the two lists from the answer, the cost with the search
 * fee, errors and time-outs that let the Analyse go on, and DT_CONTENT_RESEARCH=off.
 * The model calls go to a local fake of the Messages API (scripts/support/fake-anthropic-api.ts).
 */

import assert from "node:assert/strict";

import Anthropic from "@anthropic-ai/sdk";

import { EMPTY_CONTENT_FRESHNESS } from "../lib/dt/content/freshness";
import {
  CONTENT_RESEARCH_MAX_FETCHES,
  CONTENT_RESEARCH_MAX_SEARCHES,
  CONTENT_RESEARCH_SYSTEM,
  CONTENT_RESEARCH_USAGE_MODE,
  contentResearchFetchTarget,
  contentResearchPrompt,
  contentResearchQuery,
  contentResearchTools,
  fetchedPlainText,
  runContentResearch,
} from "../lib/dt/content/pipeline/research";
import {
  CONTENT_RESEARCH_BLOCK_HEADING,
  contentResearchBlock,
  contentResearchDue,
  contentResearchEnabled,
  readContentResearch,
  withoutContentResearch,
} from "../lib/dt/content/pipeline/research-model";
import { contentStepSpec, normalizeAnalyse, type ContentPipelineContext } from "../lib/dt/content/pipeline/prompts";
import { loadContext, runResearchPart } from "../lib/dt/content/pipeline/run-step";
import { CONTENT_STEP_ANALYSE, contentStepDefinition } from "../lib/dt/content/pipeline/steps";
import { estimateCostEur, estimateWebSearchCostEur, roundEur } from "../lib/dt/content/pricing";
import { reviewContentResearch, type ContentPageRow, type ContentStepRow } from "../lib/dt/content/store";
import { DEFAULT_CONTENT_TYPE_PROMPTS } from "../lib/dt/content/type-prompts";

import { FakeDb } from "./fake-supabase";
import { messageStart, startFakeAnthropicApi, type FakeAnthropicApi, type FakeReply } from "./support/fake-anthropic-api";

const ORG = "11111111-1111-4111-8111-111111111111";
const PAGE_ID = "22222222-2222-4222-8222-222222222222";
const JOB_ID = "33333333-3333-4333-8333-333333333333";
const MODEL = "claude-sonnet-5-5";
const LIVE_URL = "https://www.musterumzug.de/klaviertransport";

const LIVE_HTML = `<html><head><title>Klaviertransport</title><script>var x = 1;</script></head><body>
<nav><a href="/">Start</a></nav>
<main><h1>Klaviertransport in Hamburg</h1>
<p>Wir transportieren Klaviere und Flügel sicher, mit Spezialgurten und einem eingespielten Team von vier Trägern.</p>
<p>Vor jedem Auftrag messen wir das Treppenhaus aus und planen den Weg vom Zimmer bis zum Fahrzeug.</p>
<p>Flügel bis 500 kg tragen wir über enge Treppen &amp; Altbauflure; die Versicherung ist im Festpreis enthalten.</p>
<p>Rufen Sie uns an, dann besprechen wir Termin, Weg und Preis für Ihr Instrument.</p></main>
</body></html>`;
const CRAWL_TEXT = "Klaviertransport. Alter Text aus dem Crawl: Klaviere tragen wir sicher.";

const A = "https://www.preise-ratgeber.de/klaviertransport-kosten";
const B = "https://forum.musik.de/fluegel-transport";
const C = "https://vergleich.de/klavier";

const context = (patch: Partial<ContentPipelineContext> = {}, page: Partial<ContentPipelineContext["page"]> = {}): ContentPipelineContext => ({
  organisationName: "Umzüge Muster",
  page: {
    name: "Klaviertransport", path: "/klaviertransport", level: 2, url: LIVE_URL, source: "crawl", page_role: "supporting", page_type: "unterseite",
    pillar_name: "Umzug", estimated_traffic: null, keywords: null, h1_options: [], user_questions: [], ki_prompt: null, internal_link_targets: [],
    ...page,
  },
  structureOutline: "",
  existingText: CRAWL_TEXT,
  sections: [{ key: "leistungen", label: "Leistungen & Schwerpunkte", current: "Privatumzüge, Firmenumzüge, Klaviertransporte." }],
  settings: { anrede: "Sie", branche: "Umzug", tonalitaet: "sachlich", verbotene_woerter: [] },
  avatar: { name: "Familie Berger", role: "Privatkunden", beschreibung: "Zieht mit Klavier um." },
  typePrompts: { ...DEFAULT_CONTENT_TYPE_PROMPTS },
  notes: [],
  contact: { lines: [{ label: "Firmenname", value: "Umzüge Muster GmbH" }, { label: "Adresse", value: "Musterstraße 1, 20095 Hamburg" }] } as ContentPipelineContext["contact"],
  freshness: EMPTY_CONTENT_FRESHNESS,
  outputs: {},
  blocks: [],
  title: null,
  metaDescription: null,
  ...patch,
});

const pageRow = (patch: Partial<ContentPageRow> = {}): ContentPageRow => ({
  id: PAGE_ID, organisation_id: ORG, slug: "klaviertransport", name: "Klaviertransport", path: "/klaviertransport", level: 2, position: 0, source: "crawl",
  source_url: LIVE_URL, crawled_at: "2026-11-01T09:00:00Z", main_keyword: null, page_role: "supporting", page_type: "unterseite", pillar_name: "Umzug",
  estimated_traffic: null, keywords: null, h1_options: [], user_questions: [], ki_prompt: null, internal_link_targets: [],
  state: "laeuft", step: 1, released: false, released_at: null, title: null, meta_description: null, html: "", markdown: "",
  findings: [], final_findings: [], unresolved: [], questions: [], notes: [], freshness: EMPTY_CONTENT_FRESHNESS, skip_steps: [], client_wishes: "", question_stop: { handled: [] },
  error: null, job_id: JOB_ID, cost_eur: 0.1, started_by: null, created_at: "2026-11-10T09:00:00Z", updated_at: "2026-11-10T09:00:00Z",
  ...patch,
});

// --- fake API replies ------------------------------------------------------------------------------

type Block = Record<string, unknown>;

/** One streamed answer: the blocks as the API streams them, then the final usage and stop reason. */
function reply(blocks: Block[], opts: { stop?: string | null; searches?: number; fetches?: number; stall?: boolean } = {}): FakeReply {
  const events: Array<Record<string, unknown>> = [messageStart(MODEL, { input_tokens: 6_000, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 })];
  blocks.forEach((block, index) => {
    if (block.type === "text") {
      events.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
      for (const citation of (block.citations as unknown[] | undefined) ?? []) {
        events.push({ type: "content_block_delta", index, delta: { type: "citations_delta", citation } });
      }
      events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } });
    } else if (block.type === "server_tool_use") {
      events.push({ type: "content_block_start", index, content_block: { ...block, input: {} } });
      events.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
    } else {
      events.push({ type: "content_block_start", index, content_block: block });
    }
    events.push({ type: "content_block_stop", index });
  });
  if (!opts.stall) {
    events.push({
      type: "message_delta",
      delta: { stop_reason: opts.stop === undefined ? "end_turn" : opts.stop, stop_sequence: null },
      usage: { output_tokens: 700, server_tool_use: { web_search_requests: opts.searches ?? 2, web_fetch_requests: opts.fetches ?? 1 } },
    });
    events.push({ type: "message_stop" });
  }
  return { events, stall: opts.stall };
}

const fetchUse = { type: "server_tool_use", id: "srvtoolu_f", name: "web_fetch", input: { url: LIVE_URL } };
const fetchOk = (data: string) => ({
  type: "web_fetch_tool_result",
  tool_use_id: "srvtoolu_f",
  content: {
    type: "web_fetch_result",
    url: LIVE_URL,
    content: { type: "document", source: { type: "text", media_type: "text/plain", data }, title: "Klaviertransport", citations: { enabled: false } },
    retrieved_at: "2026-12-03T10:00:00Z",
  },
});
const fetchError = { type: "web_fetch_tool_result", tool_use_id: "srvtoolu_f", content: { type: "web_fetch_tool_result_error", error_code: "url_not_accessible" } };
const searchUse = (id: string, query: string) => ({ type: "server_tool_use", id, name: "web_search", input: { query } });
const searchResult = (id: string, results: Array<[string, string]>) => ({
  type: "web_search_tool_result",
  tool_use_id: id,
  content: results.map(([url, title]) => ({ type: "web_search_result", url, title, encrypted_content: "enc", page_age: null })),
});
const searches = [
  searchUse("s1", "Klaviertransport Hamburg"),
  searchResult("s1", [[A, "Was kostet ein Klaviertransport?"], [B, "Flügel transportieren – Forum"]]),
  searchUse("s2", "Klaviertransport Kosten Ablauf"),
  searchResult("s2", [[C, "Klaviertransport im Vergleich"]]),
];
/** The answer after the tools, split by a citation the way the API splits it. */
const answer: Block[] = [
  { type: "text", text: "## Fragen der Nutzer\n- Was kostet ein Klaviertransport? (Quelle: https://preise-ratgeber.de/klaviertransport-kosten/)\n- " },
  { type: "text", text: "Wie kommt ein Flügel durch ein enges Treppenhaus?", citations: [{ type: "web_search_result_location", url: B, title: "Forum", encrypted_index: "x", cited_text: "Treppenhaus" }] },
  { type: "text", text: "\n- Brauche ich eine Versicherung für den Transport?\n- Was kostet ein Klaviertransport?\n\n## Blickwinkel der rankenden Seiten\n- **Preisratgeber** mit Rechenbeispielen (Quelle: https://vergleich.de/klavier)\n- Ablauf Schritt für Schritt (Quelle: https://unbekannt.de/x)\n" },
];
const fullReply = (fetch: Block = fetchOk(LIVE_HTML)) => reply([{ type: "text", text: "Ich rufe die Seite ab." }, fetchUse, fetch, ...searches, ...answer]);

let api: FakeAnthropicApi;
const client = () => new Anthropic({ apiKey: "test", baseURL: api.url, maxRetries: 0 });
const research = (ctx: ContentPipelineContext, opts: { env?: Record<string, string | undefined>; timeoutMs?: number; onCall?: Parameters<typeof runContentResearch>[0]["onCall"] } = {}) =>
  runContentResearch({ context: ctx, models: [MODEL], timeoutMs: opts.timeoutMs ?? 30_000, env: opts.env ?? {}, anthropic: client(), onCall: opts.onCall, now: new Date("2026-12-03T10:00:00Z") });

// --- 1. tools, query, prompt -------------------------------------------------------------------------

function promptTests() {
  const tools = contentResearchTools("musterumzug.de") as unknown as Array<Record<string, unknown>>;
  const search = tools.find((t) => t.name === "web_search")!;
  const fetch = tools.find((t) => t.name === "web_fetch")!;
  assert.deepEqual([search.type, search.max_uses, search.allowed_callers], ["web_search_20260209", CONTENT_RESEARCH_MAX_SEARCHES, ["direct"]]);
  assert.deepEqual([fetch.type, fetch.max_uses, fetch.allowed_domains, fetch.allowed_callers], ["web_fetch_20260209", CONTENT_RESEARCH_MAX_FETCHES, ["musterumzug.de"], ["direct"]]);
  assert.deepEqual([CONTENT_RESEARCH_MAX_SEARCHES, CONTENT_RESEARCH_MAX_FETCHES], [3, 1]);
  assert.deepEqual((search as { user_location?: { country?: string } }).user_location?.country, "DE", "the search keeps web-research.ts' German location");
  assert.deepEqual(
    contentResearchTools(null).map((t) => (t as { name: string }).name),
    ["web_search"],
    "without a live URL: no fetch tool",
  );

  assert.deepEqual(contentResearchFetchTarget({ source: "crawl", url: LIVE_URL }), { url: LIVE_URL, host: "musterumzug.de" });
  assert.equal(contentResearchFetchTarget({ source: "structure", url: LIVE_URL }), null, "only crawl pages are fetched");
  assert.equal(contentResearchFetchTarget({ source: "upload", url: LIVE_URL }), null);
  assert.equal(contentResearchFetchTarget({ source: "crawl", url: null }), null);
  assert.equal(contentResearchFetchTarget({ source: "crawl", url: "javascript:alert(1)" }), null);

  assert.equal(contentResearchQuery({ name: "Klaviertransport", keywords: null }), "Klaviertransport", "without keywords: the page name");
  assert.equal(
    contentResearchQuery({ name: "Klaviertransport", keywords: { main: { text: "klaviertransport hamburg" }, secondary: [] } as never }),
    "klaviertransport hamburg",
    "the main keyword first",
  );

  const prompt = contentResearchPrompt(context());
  assert.equal(prompt.system, CONTENT_RESEARCH_SYSTEM);
  assert.equal(
    CONTENT_RESEARCH_SYSTEM,
    "Recherche für eine Seite. 1. Rufe die Live-URL mit web_fetch ab, falls angegeben. 2. Suche bis zu dreimal auf Deutsch nach dem Hauptkeyword oder Seitenthema (Ort nur, wenn er in den Fakten steht), um zu sehen, was rankt und welche Fragen Nutzer stellen. Antworte danach kurz mit zwei Listen: Fragen der Nutzer (höchstens 10) und Blickwinkel der rankenden Seiten (höchstens 5). Keine Fakten über den Anbieter.",
  );
  assert.match(prompt.user, /Live-URL: https:\/\/www\.musterumzug\.de\/klaviertransport/);
  assert.match(prompt.user, /## Fakten\nOrt: Hamburg/, "the town of the Kontaktdaten's address is the only fact");
  assert.match(prompt.user, /## Suchanfrage\nKlaviertransport/);
  assert.doesNotMatch(prompt.user, /Umzüge Muster|Privatumzüge|Familie Berger/, "no company name, no Anbieterfakten, no avatar");
  const structure = contentResearchPrompt(context({ contact: null }, { source: "structure", url: null }));
  assert.equal(structure.fetch, null);
  assert.match(structure.user, /Live-URL: keine[\s\S]*Ort: keiner angegeben[\s\S]*kein web_fetch/);

  const plain = fetchedPlainText(LIVE_HTML);
  assert.match(plain, /Wir transportieren Klaviere und Flügel sicher/);
  assert.match(plain, /enge Treppen & Altbauflure/);
  assert.doesNotMatch(plain, /var x|<p>|<script/, "no tags, no scripts");
  assert.equal(fetchedPlainText("# Titel\n\nEin [Link](https://x.de) und **fett**."), "Titel\n\nEin Link und fett.", "Markdown loses its marks");

  for (const off of ["off", "OFF", " aus ", "0", "false"]) assert.equal(contentResearchEnabled({ DT_CONTENT_RESEARCH: off }), false, off);
  assert.equal(contentResearchEnabled({}), true, "on by default");
  assert.equal(contentResearchEnabled({ DT_CONTENT_RESEARCH: "on" }), true);
  console.log("tools, query, prompt: ok");
}

// --- 2. the call against the fake API ----------------------------------------------------------------

async function callTests() {
  // Fetch and searches succeed: the live text replaces the crawl text, the lists are parsed.
  api.handle(() => fullReply());
  api.seen.length = 0;
  const calls: Array<{ model: string; searches: number; fetches: number; input: number }> = [];
  const ok = (await research(context(), { onCall: (c) => void calls.push({ model: c.model, searches: c.web.webSearchRequests, fetches: c.web.webFetchRequests, input: c.usage.inputTokens }) }))!;
  const body = api.seen[0]!;
  assert.equal(api.seen.length, 1, "one call");
  assert.equal(body.tool_choice?.type, "auto", "no forced tool");
  assert.deepEqual(body.tools?.map((t) => t.name), ["web_search", "web_fetch"]);
  assert.equal((body.tools?.find((t) => t.name === "web_fetch") as { allowed_domains?: string[] }).allowed_domains?.[0], "musterumzug.de");
  assert.match(JSON.stringify(body.system), /Recherche für eine Seite\./);
  assert.match(JSON.stringify(body.messages), /Live-URL: https:\/\/www\.musterumzug\.de\/klaviertransport/);

  assert.equal(ok.live_text_source, "web_fetch");
  assert.ok(ok.live_text && ok.live_text.length >= 300, "at least 300 characters");
  assert.equal(ok.live_text_chars, ok.live_text!.length);
  assert.match(ok.live_text!, /Flügel bis 500 kg tragen wir über enge Treppen & Altbauflure/);
  assert.doesNotMatch(ok.live_text!, /<p>/);
  assert.deepEqual(ok.errors, []);

  // The two lists: sources from „(Quelle: …)“ or the text's citation, matched to the search results.
  assert.deepEqual(ok.questions, [
    { text: "Was kostet ein Klaviertransport?", source_url: A },
    { text: "Wie kommt ein Flügel durch ein enges Treppenhaus?", source_url: B },
    { text: "Brauche ich eine Versicherung für den Transport?", source_url: null },
  ], "the duplicate is dropped, a citation-split line stays one question");
  assert.deepEqual(ok.angles, [
    { text: "Preisratgeber mit Rechenbeispielen", source_url: C },
    { text: "Ablauf Schritt für Schritt", source_url: null },
  ], "a URL the search never returned is no source");
  assert.deepEqual(ok.sources.map((s) => s.url), [A, B, C], "every search result, the cited ones first");
  assert.equal(ok.sources[0]!.title, "Was kostet ein Klaviertransport?");
  assert.deepEqual(ok.queries, ["Klaviertransport Hamburg", "Klaviertransport Kosten Ablauf"]);
  assert.deepEqual([ok.searches, ok.fetches], [2, 1]);

  // Cost: tokens plus the search fee, as the Aktualitätsprüfung bills it.
  const usage = { inputTokens: 6_000, outputTokens: 700, cacheWriteTokens: 0, cacheWrite1hTokens: 0, cacheReadTokens: 0 };
  const tokenCost = estimateCostEur(MODEL, usage);
  assert.equal(ok.cost_eur, roundEur(tokenCost + estimateWebSearchCostEur(2)));
  assert.ok(estimateWebSearchCostEur(2) > 0 && ok.cost_eur > roundEur(tokenCost), "the search fee is in the cost");
  assert.deepEqual([ok.input_tokens, ok.output_tokens, ok.model], [6_000, 700, MODEL]);
  assert.deepEqual(calls, [{ model: MODEL, searches: 2, fetches: 1, input: 6_000 }], "the call is reported for the usage event");

  // The fetch fails: the crawl text stays, the reason is kept; the lists still count.
  api.handle(() => fullReply(fetchError));
  const failed = (await research(context()))!;
  assert.equal(failed.live_text_source, "crawl");
  assert.equal(failed.live_text, undefined);
  assert.deepEqual(failed.errors, ["web_fetch: url_not_accessible"]);
  assert.equal(failed.questions.length, 3);

  // Too little text (a cookie wall): the crawl text stays.
  api.handle(() => fullReply(fetchOk("Bitte akzeptieren Sie Cookies.")));
  const short = (await research(context()))!;
  assert.deepEqual([short.live_text_source, short.live_text, short.live_text_chars], ["crawl", undefined, 30]);
  assert.match(short.errors[0]!, /zu wenig Text \(30 Zeichen\)/);

  // The model never fetched: said so; a page without live text has none.
  api.handle(() => reply([...searches, ...answer]));
  const unfetched = (await research(context()))!;
  assert.deepEqual(unfetched.errors, ["web_fetch: nicht aufgerufen"]);
  api.seen.length = 0;
  const structure = (await research(context({ existingText: null }, { source: "structure", url: null })))!;
  assert.deepEqual(api.seen[0]!.tools?.map((t) => t.name), ["web_search"], "a structure page gets no fetch tool");
  assert.deepEqual([structure.live_text_source, structure.errors], ["none", []]);

  // A failed search is recorded; the searches are counted from the result blocks when the usage lacks them.
  api.handle(() =>
    reply(
      [searchUse("s1", "Klaviertransport"), { type: "web_search_tool_result", tool_use_id: "s1", content: { type: "web_search_tool_result_error", error_code: "too_many_requests" } }, ...searches, ...answer],
      { searches: 0, fetches: 0 },
    ),
  );
  const searchError = (await research(context({ existingText: null }, { source: "structure", url: null })))!;
  assert.deepEqual(searchError.errors, ["web_search: too_many_requests"]);
  assert.equal(searchError.searches, 2, "the successful result blocks count when the usage reports none");
  console.log("research call (fetch ok, fetch failed, short text, searches, cost): ok");
}

// --- 3. errors and time-outs: skipped, the Analyse goes on ------------------------------------------

async function errorTests() {
  // The API fails: the research is skipped with the error, nothing billed.
  api.handle(() => ({ events: [messageStart(MODEL), { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }] }));
  const overloaded = (await research(context()))!;
  assert.deepEqual([overloaded.live_text_source, overloaded.questions, overloaded.angles, overloaded.cost_eur], ["crawl", [], [], 0]);
  assert.match(overloaded.errors[0]!, /^Recherche übersprungen: .*Overloaded/);

  // Time-out after the fetch and one search: skipped, but what ran is billed (searches from the result blocks).
  api.handle(() => reply([fetchUse, fetchOk(LIVE_HTML), searches[0]!, searches[1]!], { stall: true }));
  const started = Date.now();
  const billed: number[] = [];
  const cut = (await research(context(), { timeoutMs: 1_500, onCall: (c) => void billed.push(c.web.webSearchRequests) }))!;
  assert.ok(Date.now() - started < 10_000, "the time limit holds");
  assert.deepEqual([cut.live_text_source, cut.live_text, cut.questions], ["crawl", undefined, []], "a cut answer is not used, not even its fetch");
  assert.match(cut.errors.join(" "), /Recherche übersprungen: Zeitlimit erreicht/);
  assert.deepEqual([cut.searches, billed], [1, [1]], "the search that ran is billed");
  assert.ok(cut.cost_eur >= estimateWebSearchCostEur(1));

  // A stall before any block: a time-out error, no cost.
  api.handle(() => ({ events: [], stall: true }));
  const silent = (await research(context(), { timeoutMs: 1_000 }))!;
  assert.match(silent.errors[0]!, /Zeitlimit erreicht/);
  assert.equal(silent.cost_eur, 0);

  // A cut-off answer (max_tokens): skipped, billed.
  api.handle(() => reply([fetchUse, fetchOk(LIVE_HTML), ...searches, ...answer], { stop: "max_tokens" }));
  const cutOff = (await research(context()))!;
  assert.match(cutOff.errors.at(-1)!, /Antwort unvollständig \(max_tokens\)/);
  assert.deepEqual([cutOff.questions, cutOff.live_text], [[], undefined]);
  assert.ok(cutOff.cost_eur > 0);

  // Off: no call at all.
  api.seen.length = 0;
  assert.equal(await research(context(), { env: { DT_CONTENT_RESEARCH: "off" } }), null);
  assert.equal(api.seen.length, 0, "DT_CONTENT_RESEARCH=off makes no call");
  console.log("errors, time-outs, off: ok");
}

// --- 4. the step part: stored, billed, partial; off and errors go on -------------------------------

function stepsDb(output: Record<string, unknown> | null, page = pageRow()) {
  return new FakeDb({
    dt_content_pages: [page as unknown as Record<string, unknown>],
    dt_content_steps: [{ page_id: PAGE_ID, organisation_id: ORG, step: CONTENT_STEP_ANALYSE, name: "Analyse", status: "running", output, cost_eur: 0.05, input_tokens: 900, output_tokens: 1_200 }],
    dt_llm_usage_events: [],
  });
}

const FACTS = { facts: [], gaps: [], conversations: 0, shortened: false, error: null, skipped: null, blocked: [], input_tokens: 900, output_tokens: 1_200, cache_write_tokens: 0, cache_read_tokens: 0, cost_eur: 0.05, model: MODEL };

async function partTests() {
  api.handle(() => fullReply());
  const db = stepsDb({ page_facts: FACTS });
  const outcome = await runResearchPart({
    service: db.service, page: pageRow(), def: contentStepDefinition(CONTENT_STEP_ANALYSE)!, context: context({ pageFacts: FACTS as never }), avatarId: null,
    models: [MODEL], timeoutMs: 200_000, priorOutput: { page_facts: FACTS }, env: {}, anthropic: client(),
  });
  assert.deepEqual([outcome?.partial, outcome?.halted], [true, false], "the Analyse follows in the next loop turn");
  const row = db.rows("dt_content_steps")[0] as unknown as ContentStepRow;
  assert.equal(row.status, "pending");
  const stored = readContentResearch(row.output)!;
  assert.equal(stored.live_text_source, "web_fetch");
  assert.ok((row.output as { page_facts?: unknown }).page_facts, "the Faktenauszug stays in the row");
  assert.equal(contentResearchDue(row.output, {}), false, "done: not run again");
  assert.equal(Number(row.cost_eur), roundEur(0.05 + stored.cost_eur), "the step's cost: Faktenauszug plus research with the search fee");
  assert.equal(row.input_tokens, 900 + 6_000);
  assert.equal(Number(db.rows("dt_content_pages")[0]!.cost_eur), roundEur(0.1 + stored.cost_eur), "and on the page");
  const event = db.rows("dt_llm_usage_events")[0] as { mode: string; web_search_requests: number; web_fetch_requests: number; input_tokens: number };
  assert.deepEqual([event.mode, event.web_search_requests, event.web_fetch_requests, event.input_tokens], [CONTENT_RESEARCH_USAGE_MODE, 2, 1, 6_000]);

  // The page window: source of the existing text, the questions with sources; never the live text.
  const review = reviewContentResearch([row])!;
  assert.equal(review.live_text_source, "web_fetch");
  assert.equal(review.questions[0]!.source_url, A);
  assert.equal("live_text" in review, false);

  // An error lets the step go on: stored with the error, partial, the Analyse runs as before.
  api.handle(() => ({ events: [messageStart(MODEL), { type: "error", error: { type: "api_error", message: "Internal" } }] }));
  const errDb = stepsDb({ page_facts: FACTS });
  const errOutcome = await runResearchPart({
    service: errDb.service, page: pageRow(), def: contentStepDefinition(CONTENT_STEP_ANALYSE)!, context: context(), avatarId: null,
    models: [MODEL], timeoutMs: 200_000, priorOutput: { page_facts: FACTS }, env: {}, anthropic: client(),
  });
  assert.equal(errOutcome?.partial, true, "the step does not fail");
  const errRow = errDb.rows("dt_content_steps")[0] as unknown as ContentStepRow;
  const errResearch = readContentResearch(errRow.output)!;
  assert.match(errResearch.errors[0]!, /Recherche übersprungen/);
  assert.equal(errResearch.live_text_source, "crawl");
  assert.equal(contentResearchDue(errRow.output, {}), false, "not tried again in a loop");
  const withError = contentStepSpec(CONTENT_STEP_ANALYSE, context({ research: errResearch }));
  const before = contentStepSpec(CONTENT_STEP_ANALYSE, context());
  assert.equal(withError.user, before.user, "the Analyse gets exactly the prompt it had before");
  assert.equal(withError.system, before.system);

  // Off: nothing called, nothing stored; the Analyse runs in the same turn.
  api.seen.length = 0;
  const offDb = stepsDb({ page_facts: FACTS });
  const off = await runResearchPart({
    service: offDb.service, page: pageRow(), def: contentStepDefinition(CONTENT_STEP_ANALYSE)!, context: context(), avatarId: null,
    models: [MODEL], timeoutMs: 200_000, priorOutput: { page_facts: FACTS }, env: { DT_CONTENT_RESEARCH: "off" }, anthropic: client(),
  });
  assert.equal(off, null);
  assert.equal(api.seen.length, 0);
  assert.deepEqual((offDb.rows("dt_content_steps")[0] as { output: unknown }).output, { page_facts: FACTS }, "nothing stored");
  assert.equal(contentResearchDue({ page_facts: FACTS }, { DT_CONTENT_RESEARCH: "off" }), false, "and the job does not wait for it");
  assert.equal(contentResearchDue({ page_facts: FACTS }, {}), true);
  console.log("research part (stored, billed, error goes on, off): ok");
}

// --- 5. the Analyse and the later steps --------------------------------------------------------------

async function analyseTests() {
  api.handle(() => fullReply());
  const stored = (await research(context()))!;
  const round = readContentResearch(JSON.parse(JSON.stringify({ page_facts: FACTS, research: stored })))!;
  assert.deepEqual(round, stored, "stored and read back unchanged");
  assert.equal(readContentResearch({ intent: {} }), null, "an Analyse from before has none");
  assert.deepEqual(withoutContentResearch({ intent: { primary: "x" }, research: stored }), { intent: { primary: "x" } });

  // The Analyse's input: the block with questions, angles and sources, after the page block.
  const spec = contentStepSpec(CONTENT_STEP_ANALYSE, context({ research: stored }));
  assert.ok(spec.user.includes(CONTENT_RESEARCH_BLOCK_HEADING));
  assert.equal(CONTENT_RESEARCH_BLOCK_HEADING, "## Recherche (nur für Blickwinkel und Fragen, keine Fakten über den Anbieter)");
  assert.match(spec.user, /- Was kostet ein Klaviertransport\? \(Quelle: https:\/\/www\.preise-ratgeber\.de\/klaviertransport-kosten\)/);
  assert.match(spec.user, /Blickwinkel der rankenden Seiten:\n- Preisratgeber mit Rechenbeispielen \(Quelle: https:\/\/vergleich\.de\/klavier\)/);
  assert.match(spec.user, /Quellen der Websuche:\n- Was kostet ein Klaviertransport\? – https:\/\/www\.preise-ratgeber\.de/);
  assert.match(spec.system, /Fragen, die du von dort übernimmst, bekommen source „Recherche“/);
  assert.match(spec.system, /nie ein Fakt über den Anbieter/);
  assert.ok(spec.user.indexOf(CONTENT_RESEARCH_BLOCK_HEADING) < spec.user.indexOf("Leistungen & Schwerpunkte"), "before the Anbieterfakten, apart from them");
  assert.equal(contentResearchBlock({ ...stored, questions: [], angles: [] }), "", "no lists, no block");

  // Without research (pages from before, off, standalone): the prompt is byte for byte the old one.
  const none = contentStepSpec(CONTENT_STEP_ANALYSE, context());
  assert.equal(contentStepSpec(CONTENT_STEP_ANALYSE, context({ research: null })).user, none.user);
  assert.doesNotMatch(none.user, /## Recherche/);
  assert.doesNotMatch(none.system, /Block „Recherche“/);

  // Questions taken over keep the source „Recherche“; Spalte H stays Spalte H.
  const normalized = normalizeAnalyse(
    {
      fanout_questions: [
        { question: "Was kostet ein Klaviertransport", source: "Avatar", theme: "Preis" },
        { question: "Wie lange dauert es?", source: "Avatar", theme: "Ablauf" },
        { question: "Brauche ich eine Versicherung für den Transport?", source: "Anbieterfakten", theme: "FAQ: Versicherung" },
      ],
    },
    context({ research: stored }, { user_questions: ["Brauche ich eine Versicherung für den Transport?"] }),
  );
  assert.deepEqual(
    normalized.fanout_questions.map((q) => q.source),
    ["Recherche", "Avatar", "Spalte H"],
  );
  console.log("Analyse input and sources: ok");
}

// --- 6. loadContext: the live text replaces the crawl text -------------------------------------------

function contextDb() {
  return new FakeDb({
    organisations: [{ id: ORG, name: "Umzüge Muster" }],
    dt_content_settings: [{ organisation_id: ORG, anrede: "Sie", branche: "Umzug", tonalitaet: "sachlich", verbotene_woerter: [], avatar_agent_id: null, confirmed_by: null, confirmed_at: "2026-11-01T09:00:00Z", client_wishes: "" }],
    dt_workshop_corpus: [{ organisation_id: ORG, anbieter: { items: [{ key: "leistungen", label: "Leistungen & Schwerpunkte", current: "Klaviertransporte bundesweit." }] } }],
    dt_site_pages: [{ organisation_id: ORG, url: LIVE_URL, text_content: CRAWL_TEXT }],
    dt_content_pages: [pageRow() as unknown as Record<string, unknown>],
  });
}

async function contextTests() {
  api.handle(() => fullReply());
  const live = (await research(context()))!;
  const analyseRow = (output: unknown, status = "pending"): ContentStepRow =>
    ({ page_id: PAGE_ID, organisation_id: ORG, step: CONTENT_STEP_ANALYSE, name: "Analyse", status, output }) as unknown as ContentStepRow;

  const withLive = await loadContext(contextDb().service, pageRow(), [analyseRow({ page_facts: FACTS, research: live })]);
  assert.equal(withLive.context.existingText, live.live_text, "the fetched text is the page's existing text");
  assert.equal(withLive.context.research?.questions.length, 3);
  assert.match(contentStepSpec(CONTENT_STEP_ANALYSE, withLive.context).user, /Flügel bis 500 kg tragen wir über enge Treppen/, "the Analyse reads the live text");

  api.handle(() => fullReply(fetchError));
  const failed = (await research(context()))!;
  const crawl = await loadContext(contextDb().service, pageRow(), [analyseRow({ page_facts: FACTS, research: failed })]);
  assert.equal(crawl.context.existingText, CRAWL_TEXT, "fetch failed: the crawl text as before");

  const before = await loadContext(contextDb().service, pageRow(), [analyseRow({ intent: { primary: "transaktional" }, page_facts: FACTS }, "done")]);
  assert.equal(before.context.existingText, CRAWL_TEXT, "a page from before reads the crawl text");
  assert.equal(before.context.research, null);

  // Later steps: the live text stays the existing text; the Analyse is quoted without the research.
  const done = await loadContext(contextDb().service, pageRow({ step: 2 }), [analyseRow({ intent: { primary: "transaktional" }, page_facts: FACTS, research: live }, "done")]);
  assert.equal(done.context.existingText, live.live_text);
  assert.deepEqual(done.context.outputs[CONTENT_STEP_ANALYSE], { intent: { primary: "transaktional" } }, "neither the research nor the excerpt is quoted");

  // An upload page never takes a live text, whatever is stored.
  const upload = await loadContext(contextDb().service, pageRow({ source: "upload" }), [analyseRow({ research: live })]);
  assert.notEqual(upload.context.existingText, live.live_text);
  console.log("loadContext: ok");
}

async function main() {
  api = await startFakeAnthropicApi();
  try {
    promptTests();
    await callTests();
    await errorTests();
    await partTests();
    await analyseTests();
    await contextTests();
  } finally {
    await api.close();
  }
  console.log("OK: content research tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
