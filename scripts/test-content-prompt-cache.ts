/**
 * Texte: Anthropic prompt caching. The Faktenauszug sends the organisation's whole conversation
 * corpus (up to 400,000 characters) once for every page. The request now puts what is the same
 * for all pages of an organisation first (evaluation, blocked statements, conversations) and
 * caches it for an hour, then the page and its avatar; every step caches its system prompt.
 * Checked here on the wire (local fake API): the request shape, the usage read back from the
 * stream, the cost with cache writes and reads, and the usage event.
 * Local fake API; no network, no model.
 * Run: npm run test:content-prompt-cache
 */
import assert from "node:assert/strict";

import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";

import { EMPTY_CONTENT_FRESHNESS } from "../lib/dt/content/freshness";
import { callContentTool, contentUserText } from "../lib/dt/content/pipeline/llm";
import { PAGE_FACTS_SYSTEM, PAGE_FACTS_TOOL, pageFactsPrompt } from "../lib/dt/content/pipeline/page-facts";
import type { ContentPipelineContext } from "../lib/dt/content/pipeline/prompts";
import { estimateCostEur } from "../lib/dt/content/pricing";
import { DEFAULT_CONTENT_TYPE_PROMPTS } from "../lib/dt/content/type-prompts";
import type { WorkshopSource } from "../lib/dt/transcripts/workshop-model";
import { mergeUsage, recordLlmUsageEvent, sumAnthropicUsage, usageEventTokens } from "../lib/dt/record-llm-usage";

import { startFakeAnthropicApi, toolReply, type FakeRequestBody } from "./support/fake-anthropic-api";

type TextBlock = { type: string; text: string; cache_control?: { type: string; ttl?: string } };

const context = (name: string, path: string): ContentPipelineContext => ({
  organisationName: "Umzüge Muster",
  page: {
    name, path, level: 2, url: null, source: "structure", page_role: "supporting", page_type: "unterseite",
    pillar_name: "Umzug", estimated_traffic: null, keywords: null, h1_options: [], user_questions: [`Was kostet ${name}?`], ki_prompt: null, internal_link_targets: [],
  },
  structureOutline: "",
  existingText: null,
  sections: [],
  settings: { anrede: "Sie", branche: "Umzug", tonalitaet: "sachlich", verbotene_woerter: [] },
  avatar: { name: "Familie Berger", role: "Privatkunden", beschreibung: "Zieht mit Klavier um." },
  typePrompts: { ...DEFAULT_CONTENT_TYPE_PROMPTS },
  notes: [],
  freshness: EMPTY_CONTENT_FRESHNESS,
  outputs: {},
  blocks: [{ id: "intro", heading: name, level: 1, html: "<p>Text.</p>" }],
  title: null,
  metaDescription: null,
});

const source = (n: number): WorkshopSource => ({
  id: `s${n}`, title: `Workshop ${n}`, filename: null, sourceKind: "raw", spokenOn: `2026-0${n}-10`, createdAt: `2026-0${n}-11T10:00:00Z`,
  updatedAt: `2026-0${n}-11T10:00:00Z`, summary: `Zusammenfassung ${n}: Klaviere tragen wir zu viert.`, rawText: `Wortlaut ${n}: Ein Flügel kostet ab 480 Euro.`,
});

const EVALUATION = [
  { label: "Leistungen & Schwerpunkte", current: "Klaviertransporte bundesweit." },
  { label: "Preis & Positionierung", current: "Nicht für Content verwenden: Einkaufspreise der Transporter." },
];

const FACTS = { facts: [{ fact: "Ein Flügeltransport kostet ab 480 Euro.", topic: "Preis", source: "Gespräch 1", quote: "" }], gaps: [] };

function userBlocks(body: FakeRequestBody): TextBlock[] {
  const content = body.messages[0]?.content;
  assert.ok(Array.isArray(content), "the user message goes as text blocks");
  return content as TextBlock[];
}

async function wireTests() {
  const api = await startFakeAnthropicApi();
  const anthropic = new Anthropic({ apiKey: "test", baseURL: api.url, maxRetries: 0 });
  // Page 1 writes the cache (1 h), page 2 reads it: the usage the API reports for each.
  const usages = [
    { input_tokens: 820, output_tokens: 1, cache_creation_input_tokens: 95_000, cache_read_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 95_000 } },
    { input_tokens: 810, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 95_000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } },
  ];
  api.handle((_body, index) => toolReply(PAGE_FACTS_TOOL.name, FACTS, usages[index] ?? usages[1]));
  try {
    const sources = [source(2), source(1)];
    const pages = [context("Klaviertransport", "/umzug/klaviertransport"), context("Seniorenumzug", "/umzug/senioren")];
    const calls = [];
    for (const page of pages) {
      const prompt = pageFactsPrompt(page, sources, EVALUATION);
      calls.push(
        await callContentTool({
          models: ["claude-sonnet-5-5"],
          system: prompt.system,
          user: prompt.user,
          cacheTtl: prompt.cacheTtl,
          tool: prompt.tool,
          maxTokens: prompt.maxTokens,
          anthropic,
        }),
      );
    }
    assert.equal(api.seen.length, 2);
    const [first, second] = api.seen as [FakeRequestBody, FakeRequestBody];

    // The system prompt is one text block that ends a cached prefix, with the call's TTL.
    assert.deepEqual(first.system, [{ type: "text", text: PAGE_FACTS_SYSTEM, cache_control: { type: "ephemeral", ttl: "1h" } }]);

    // The Faktenauszug: the stable part first and cached (1 h), the page part after it, uncached.
    const blocks = userBlocks(first);
    assert.equal(blocks.length, 2);
    assert.deepEqual(blocks[0]!.cache_control, { type: "ephemeral", ttl: "1h" }, "cache_control on the stable part");
    assert.equal(blocks[1]!.cache_control, undefined, "the page part is not cached");
    assert.match(blocks[0]!.text, /^## Anbieter-Auswertung \(vorrangig\)[\s\S]*## Gesperrt[\s\S]*## Kundengespräche/);
    assert.match(blocks[1]!.text, /Seite: Klaviertransport[\s\S]*Familie Berger/);
    const sent = blocks.map((b) => b.text).join("\n\n");
    assert.ok(sent.indexOf("## Kundengespräche") < sent.indexOf("Seite: Klaviertransport"), "the corpus before the page block");
    assert.ok(sent.indexOf("Gespräch 1: 10.01.2026 · Workshop 1") < sent.indexOf("Gespräch 2: 10.02.2026 · Workshop 2"));

    // The next page: tools, system and the stable part are byte for byte the same, only the page part differs.
    const next = userBlocks(second);
    assert.deepEqual(second.system, first.system);
    assert.deepEqual(second.tools, first.tools);
    assert.equal(next[0]!.text, blocks[0]!.text, "the cached prefix is identical across pages");
    assert.match(next[1]!.text, /Seite: Seniorenumzug/);
    assert.doesNotMatch(next[0]!.text, /Seite: |Seniorenumzug|Familie Berger/, "nothing of the page in the cached part");

    // Usage read back from the stream, cache fields included.
    assert.deepEqual(calls[0]!.usage, { inputTokens: 820, outputTokens: 40, cacheWriteTokens: 95_000, cacheWrite1hTokens: 95_000, cacheReadTokens: 0 });
    assert.deepEqual(calls[1]!.usage, { inputTokens: 810, outputTokens: 40, cacheWriteTokens: 0, cacheWrite1hTokens: 0, cacheReadTokens: 95_000 });
    const uncached = estimateCostEur("claude-sonnet-5-5", { inputTokens: 95_820, outputTokens: 40 }, 1);
    assert.ok(estimateCostEur("claude-sonnet-5-5", calls[0]!.usage, 1) > uncached, "the first page pays the 1-hour write");
    assert.ok(estimateCostEur("claude-sonnet-5-5", calls[1]!.usage, 1) < uncached / 10, "the next page reads the corpus for a fraction");

    // Every other step: a plain string user message as before, the system cached with the default TTL.
    api.seen.length = 0;
    api.handle(() => toolReply("submit_seo_text", { blocks: [] }, { input_tokens: 500, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 1_200 }));
    const step = await callContentTool({
      models: ["claude-sonnet-4-6"],
      system: "Systemprompt des Schritts",
      user: "Nutzertext des Schritts",
      tool: { name: "submit_seo_text", description: "Seitentext", input_schema: { type: "object", properties: { blocks: { type: "array" } } } },
      maxTokens: 1_000,
      anthropic,
    });
    const plain = api.seen[0]!;
    assert.deepEqual(plain.system, [{ type: "text", text: "Systemprompt des Schritts", cache_control: { type: "ephemeral" } }], "system cached, 5 minutes (no ttl)");
    assert.equal(plain.messages[0]!.content, "Nutzertext des Schritts", "a string user message is sent unchanged");
    assert.deepEqual([step.usage.inputTokens, step.usage.cacheReadTokens], [500, 1_200]);
  } finally {
    await api.close();
  }
  console.log("request shape and usage on the wire: ok");
}

function costTests() {
  const M = 1_000_000;
  // Sonnet 4.6: input 3 $/MTok. Write 5 m 1.25×, write 1 h 2×, read 0.1×.
  assert.equal(estimateCostEur("claude-sonnet-4-6", { inputTokens: M, outputTokens: 0 }, 1), 3);
  assert.equal(estimateCostEur("claude-sonnet-4-6", { inputTokens: 0, outputTokens: 0, cacheWriteTokens: M }, 1), 3.75);
  assert.equal(estimateCostEur("claude-sonnet-4-6", { inputTokens: 0, outputTokens: 0, cacheWriteTokens: M, cacheWrite1hTokens: M }, 1), 6);
  assert.equal(estimateCostEur("claude-sonnet-4-6", { inputTokens: 0, outputTokens: 0, cacheReadTokens: M }, 1), 0.3);
  // Mixed: half the write with 1 h, plus a read and output.
  assert.equal(
    estimateCostEur("claude-sonnet-4-6", { inputTokens: M, outputTokens: M, cacheWriteTokens: M, cacheWrite1hTokens: M / 2, cacheReadTokens: M }, 1),
    3 + 15 + 0.5 * 3.75 + 0.5 * 6 + 0.3,
  );
  // Sonnet 5.5 and Opus 5.5 read at 0.05× (Anthropic price list), Sonnet 5 at 0.1×.
  assert.equal(estimateCostEur("claude-sonnet-5-5", { inputTokens: 0, outputTokens: 0, cacheReadTokens: M }, 1), 0.1);
  assert.equal(estimateCostEur("claude-sonnet-5", { inputTokens: 0, outputTokens: 0, cacheReadTokens: M }, 1), 0.2);
  assert.equal(estimateCostEur("claude-opus-5-5", { inputTokens: 0, outputTokens: 0, cacheReadTokens: M }, 1), 0.2);
  assert.equal(estimateCostEur("claude-sonnet-5-5", { inputTokens: 0, outputTokens: 0, cacheWriteTokens: M, cacheWrite1hTokens: M }, 1), 4);
  // Without cache fields (xAI, old stubs) the price is the same as before.
  assert.equal(estimateCostEur("grok-4.7", { inputTokens: M, outputTokens: M }, 1), 8);
  // A 1-hour count above the write count is capped at it.
  assert.equal(estimateCostEur("claude-sonnet-4-6", { inputTokens: 0, outputTokens: 0, cacheWriteTokens: M, cacheWrite1hTokens: 2 * M }, 1), 6);

  // The API's usage → our fields; null cache fields (older responses) count as 0.
  assert.deepEqual(sumAnthropicUsage({ input_tokens: 5, output_tokens: 7, cache_creation_input_tokens: null, cache_read_input_tokens: null }), {
    inputTokens: 5, outputTokens: 7, cacheWriteTokens: 0, cacheWrite1hTokens: 0, cacheReadTokens: 0,
  });
  assert.deepEqual(mergeUsage({ inputTokens: 1, outputTokens: 2, cacheReadTokens: 3 }, { inputTokens: 1, outputTokens: 2, cacheWriteTokens: 4, cacheWrite1hTokens: 4 }), {
    inputTokens: 2, outputTokens: 4, cacheWriteTokens: 4, cacheWrite1hTokens: 4, cacheReadTokens: 3,
  });
  assert.deepEqual(usageEventTokens({ inputTokens: 1, outputTokens: 2 }), { inputTokens: 1, outputTokens: 2, cacheWriteTokens: 0, cacheReadTokens: 0 });
  console.log("cost with cache writes and reads: ok");
}

/** A Supabase stand-in for one table; `missingCacheColumns` answers like the database before migration 20261203. */
function usageStore(missingCacheColumns: boolean) {
  const rows: Array<Record<string, unknown>> = [];
  const client = {
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        if (missingCacheColumns && ("cache_write_tokens" in row || "cache_read_tokens" in row)) {
          return { error: { code: "PGRST204", message: "Could not find the 'cache_read_tokens' column of 'dt_llm_usage_events' in the schema cache" } };
        }
        rows.push(row);
        return { error: null };
      },
    }),
  };
  return { rows, client: client as unknown as SupabaseClient };
}

async function usageEventTests() {
  const event = { organisationId: "org", userId: null, mode: "content.facts", via: "direct" as const, model: "claude-sonnet-5-5" };
  const migrated = usageStore(false);
  await recordLlmUsageEvent(migrated.client, { ...event, ...usageEventTokens({ inputTokens: 810, outputTokens: 40, cacheReadTokens: 95_000 }) });
  assert.deepEqual([migrated.rows[0]!.input_tokens, migrated.rows[0]!.cache_read_tokens, migrated.rows[0]!.cache_write_tokens], [810, 95_000, 0]);
  // A call without cache tokens writes no cache columns (every other caller records as before).
  await recordLlmUsageEvent(migrated.client, { ...event, inputTokens: 10, outputTokens: 5 });
  assert.ok(!("cache_read_tokens" in migrated.rows[1]!));
  // Before the migration the event is recorded without its cache tokens instead of not at all.
  const old = usageStore(true);
  await recordLlmUsageEvent(old.client, { ...event, ...usageEventTokens({ inputTokens: 810, outputTokens: 40, cacheReadTokens: 95_000 }) });
  assert.equal(old.rows.length, 1);
  assert.deepEqual([old.rows[0]!.input_tokens, old.rows[0]!.output_tokens, "cache_read_tokens" in old.rows[0]!], [810, 40, false]);
  // A call that only read from the cache is still recorded.
  const onlyCache = usageStore(false);
  await recordLlmUsageEvent(onlyCache.client, { ...event, inputTokens: 0, outputTokens: 0, cacheReadTokens: 100 });
  assert.equal(onlyCache.rows.length, 1);
  console.log("usage events: ok");
}

// The joined text of the parts is what the prompt said before, only in the new order.
{
  const prompt = pageFactsPrompt(context("Klaviertransport", "/umzug/klaviertransport"), [source(1)], EVALUATION);
  const text = contentUserText(prompt.user);
  assert.equal(text, `${prompt.user[0]!.text}\n\n${prompt.user[1]!.text}`);
}

costTests();
usageEventTests()
  .then(() => wireTests())
  .then(() => console.log("OK: prompt cache tests passed"))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
