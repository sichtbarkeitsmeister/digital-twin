/**
 * Watermark tool: chunk planning, merging by id, the shared Grok runner with a stubbed
 * `fetch` (no network, no database), pausing and resuming, the prompt wiring that must
 * match the Watermark step of Texte, and the standalone flow (plan → one call per chunk → export). Run: npx tsx scripts/test-text-tools-watermark.ts
 */
import assert from "node:assert/strict";

import { contentExportFile } from "../lib/dt/content/export";
import type { ContentTextSettings } from "../lib/dt/content/mapping";
import { ContentLlmError } from "../lib/dt/content/pipeline/llm";
import { REPHRASE_OWN_VORGABEN, rephraseBlockedBlock, rephraseKeywordsBlock, rephraseChunkPrompt, settingsBlock, type ContentPipelineContext } from "../lib/dt/content/pipeline/prompts";
import {
  REPHRASE_CHUNK_CHARS,
  REPHRASE_MIN_REMAINING_MS,
  REPHRASE_SYSTEM,
  emptyRephraseProgress,
  mergeRewrittenBlocks,
  needsRephrase,
  parseRephrasedChunk,
  planRephraseChunks,
  readRephraseProgress,
  rephraseBlockCount,
  rephraseProgressLabel,
  rephrasedBlocks,
  type RephraseProgress,
} from "../lib/dt/content/pipeline/rephrase";
import { rephraseChunkKeywords, rephraseKeywords, rephraseLosses, rephraseProtectedTerms, rephraseRejectedFindings, termKey } from "../lib/dt/content/pipeline/rephrase-guard";
import { runRephraseOnBlocks, type RephraseRunOptions } from "../lib/dt/content/pipeline/rephrase-runner";
import { XAI_MISSING_KEY_MESSAGE, XaiEmptyAnswerError, XaiTimeoutError, callXaiText, type XaiTextCall } from "../lib/dt/content/pipeline/xai";
import { renderBlocksHtml, type ContentTextBlock } from "../lib/dt/content/render";
import { blocksFromDocument } from "../lib/dt/text-tools/ingest";
import {
  WATERMARK_CHUNK_MAX_BLOCKS,
  prepareWatermarkDocument,
  rephraseWatermarkChunk,
  watermarkChunkRequestSchema,
} from "../lib/dt/text-tools/watermark";
import { mergeWatermarkBlocks, watermarkExportFile } from "../lib/dt/text-tools/watermark-export";

const settings: ContentTextSettings = { anrede: "Sie", branche: "Zahnarztpraxis", tonalitaet: "sachlich", verbotene_woerter: ["günstig"] };
const MODELS = ["grok-test-fast", "grok-test-slow"] as const;

/** A long paragraph of roughly `words` words, so chunks fill up. */
function paragraph(seed: string, words: number): string {
  return `<p>${Array.from({ length: words }, (_, i) => `${seed}${i % 7}`).join(" ")}.</p>`;
}

/** An upload as the ingest module hands it over: seven sections, two of them too short to rewrite. */
function uploadBlocks(): ContentTextBlock[] {
  const text = [
    "Zahnarzt in Münster",
    "",
    "Kurz.",
    "",
    "Prophylaxe",
    "",
    "Die professionelle Zahnreinigung dauert in unserer Praxis etwa eine Stunde und wird von geschulten Fachkräften durchgeführt. Wir empfehlen sie zweimal im Jahr.",
    "",
    "Implantate",
    "",
    "Ein Implantat ersetzt die Zahnwurzel. Die Behandlung läuft in drei Schritten: Beratung, Einsetzen, Einheilen. [BITTE PRÜFEN: Einheilzeit]",
    "",
    "Öffnungszeiten",
    "",
    "Mo–Fr 8–18 Uhr.",
    "",
    "Anfahrt",
    "",
    "Die Praxis liegt am Hauptbahnhof Münster, Parkplätze finden Sie im Parkhaus gegenüber. Rufen Sie an unter 0251 123456.",
  ].join("\n");
  const result = blocksFromDocument({ kind: "text", content: text });
  assert.ok(result.ok, result.ok ? "" : result.message);
  return result.value.blocks;
}

/** Big blocks for the size limits of the planner. */
function bigBlocks(count: number, words: number): ContentTextBlock[] {
  return Array.from({ length: count }, (_, i) => ({ id: `b-${i + 1}`, heading: `Teil ${i + 1}`, level: 2 as const, html: paragraph("wort", words) }));
}

// --- chunk planning ------------------------------------------------------------------------------

function testChunkPlanning() {
  const blocks = uploadBlocks();
  const total = rephraseBlockCount(blocks);
  assert.equal(total, 3, "H1 one-liner, „Mo–Fr“ and „Kurz.“ sections stay as they are");
  assert.deepEqual(blocks.filter(needsRephrase).map((b) => b.heading), ["Prophylaxe", "Implantate", "Anfahrt"]);

  const chunks = planRephraseChunks(blocks);
  assert.equal(chunks.length, 1, "three short sections fit one call");
  assert.deepEqual(chunks[0]!.map((b) => b.heading), ["Prophylaxe", "Implantate", "Anfahrt"]);

  // Already rewritten blocks are left out, so a resumed run pays only for what is open.
  const resumed = planRephraseChunks(blocks, { [chunks[0]![0]!.id]: "<p>done</p>" });
  assert.deepEqual(resumed.flat().map((b) => b.heading), ["Implantate", "Anfahrt"]);
  assert.deepEqual(planRephraseChunks(blocks, Object.fromEntries(chunks[0]!.map((b) => [b.id, "<p>x</p>"]))), []);

  // At most four blocks per chunk, and never more than REPHRASE_CHUNK_CHARS of text.
  const many = planRephraseChunks(bigBlocks(9, 20));
  assert.deepEqual(many.map((c) => c.length), [4, 4, 1]);
  const big = planRephraseChunks(bigBlocks(3, 250));
  assert.equal(big.length, 3, "a block near the chunk size gets its own call");
  for (const chunk of big) assert.ok(chunk.reduce((n, b) => n + b.html.length, 0) <= REPHRASE_CHUNK_CHARS + 60);
  console.log("chunk planning: ok");
}

// --- merge by id ---------------------------------------------------------------------------------

function testMergeById() {
  const chunk = uploadBlocks().filter(needsRephrase);
  const [a, b, c] = chunk as [ContentTextBlock, ContentTextBlock, ContentTextBlock];
  // Answer in another order, with a changed heading, one section missing, and a script tag.
  const answer = [
    "```html",
    `<section data-block-id="${c.id}"><h2>Umbenannt</h2><p>Neu C.</p><script>alert(1)</script></section>`,
    `<section data-block-id="${a.id}"><h2>${a.heading}</h2><p>Neu A.</p></section>`,
    "```",
  ].join("\n");
  const merged = parseRephrasedChunk(answer, chunk);
  assert.deepEqual(
    merged.map((m) => [m.id, m.heading, m.level]),
    chunk.map((m) => [m.id, m.heading, m.level]),
    "ids, headings, levels and order come from the previous text",
  );
  assert.equal(merged[0]!.html, "<p>Neu A.</p>");
  assert.equal(merged[1]!.html, b.html, "a section the answer lost keeps its old text");
  assert.equal(merged[2]!.html, "<p>Neu C.</p>", "script tags are sanitised away");

  // A single block answered as bare paragraphs counts too.
  const bare = parseRephrasedChunk(`<h2>${a.heading}</h2><p>Nur Absatz.</p>`, [a]);
  assert.deepEqual(bare.map((m) => m.html), ["<p>Nur Absatz.</p>"]);

  // Positional match when the answer renamed every id but kept the count; empty bodies fall back.
  const positional = mergeRewrittenBlocks(
    [a, b],
    [
      { id: "x1", heading: "", level: 2, html: "<p>P1</p>" },
      { id: "x2", heading: "", level: 2, html: "   " },
    ],
  );
  assert.deepEqual(positional.map((m) => [m.id, m.html]), [[a.id, "<p>P1</p>"], [b.id, b.html]]);
  console.log("merge by id: ok");
}

// --- prompt: same as the Watermark step of Texte, nothing from the menu label --------------------

function testPromptMatchesStepEight() {
  const chunk = uploadBlocks().filter(needsRephrase);
  const notes = ["Die Praxis heißt Dr. Test.", "Keine Du-Form."];
  const tool = rephraseChunkPrompt({ settings, notes }, chunk);
  assert.equal(tool.system, REPHRASE_SYSTEM);
  assert.ok(tool.user.includes(settingsBlock(settings)));
  assert.match(tool.user, /## Anmerkungen der Redaktion[\s\S]*1\. Die Praxis heißt Dr\. Test\.\n2\. Keine Du-Form\./);
  assert.match(tool.user, /## Abschnitte \(bitte in derselben Form zurückgeben/);
  assert.match(tool.user, new RegExp(`<section data-block-id="${chunk[0]!.id}">`));
  const forbidden = /wasserzeichen|watermark|ai act|ki-verordnung/i;
  assert.doesNotMatch(tool.system, forbidden, "the model prompt never mentions the step's UI name");
  assert.doesNotMatch(tool.user, forbidden);

  // The very same prompt as the pipeline builds for a page with these settings and notes.
  const pipeline = rephraseChunkPrompt(
    { settings, notes, page: { ki_prompt: null }, blocks: chunk, outputs: {} } as unknown as ContentPipelineContext,
    chunk,
  );
  assert.deepEqual(tool, pipeline);
  // A page's KI-Prompt is the one addition the pipeline makes; the tool has no page.
  const withKi = rephraseChunkPrompt({ settings, notes: [], page: { ki_prompt: "Immer die Praxis nennen." } }, chunk);
  assert.match(withKi.user, /KI-Prompt aus der Seitenstruktur: Immer die Praxis nennen\./);
  assert.doesNotMatch(rephraseChunkPrompt({ settings, notes: [] }, chunk).user, /## Anmerkungen/);

  // The standalone tool: no settings, no notes. Same system prompt and section block; the
  // Vorgaben keep the text's own address and tone instead of naming any organisation's.
  const standalone = rephraseChunkPrompt({ notes: [] }, chunk);
  assert.equal(standalone.system, REPHRASE_SYSTEM);
  assert.equal(standalone.user.split("\n\n## Vorgaben")[0], tool.user.split("\n\n## Vorgaben")[0], "same sections block as the Watermark step");
  assert.ok(standalone.user.endsWith(REPHRASE_OWN_VORGABEN));
  assert.doesNotMatch(standalone.user, /Branche|Verbotene Wörter|## Anmerkungen/);
  assert.doesNotMatch(standalone.user, forbidden);
  assert.doesNotMatch(REPHRASE_OWN_VORGABEN, forbidden);
  console.log("prompt matches the Watermark step: ok");
}

// --- the runner on a stubbed Grok ------------------------------------------------------------------

type StubOptions = { model?: string; text?: (ids: string[], body: string) => string };

/** A `fetch` that answers like xAI: every section of the request comes back with a new paragraph. */
function stubFetch(seen: Array<{ model: string; user: string; maxTokens: number }>, options: StubOptions = {}) {
  return async (_url: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as { model: string; messages: Array<{ role: string; content: string }>; max_tokens: number };
    const user = body.messages.find((m) => m.role === "user")!.content;
    seen.push({ model: body.model, user, maxTokens: body.max_tokens });
    const ids = Array.from(user.matchAll(/data-block-id="([^"]+)"/g), (m) => m[1]!);
    const text = options.text
      ? options.text(ids, user)
      : ids.map((id) => `<section data-block-id="${id}"><h2>Egal</h2><p>Neu ${id}.</p></section>`).join("\n");
    return new Response(
      JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: text } }],
        usage: { prompt_tokens: 120, completion_tokens: 60 },
      }),
      { status: 200 },
    );
  };
}

/** Routes the runner's calls through the real xAI client, against the stubbed fetch. */
function viaFetch(fetchImpl: (url: string, init: RequestInit) => Promise<Response>): RephraseRunOptions["call"] {
  return (input: XaiTextCall) => callXaiText({ ...input, env: { XAI_API_KEY: "test-key" }, fetchImpl });
}

type Save = { reason: string; model: string; done: number };

async function testRunnerFullRun() {
  const blocks = bigBlocks(6, 120);
  const progress = emptyRephraseProgress(rephraseBlockCount(blocks));
  const seen: Array<{ model: string; user: string; maxTokens: number }> = [];
  const saves: Save[] = [];
  const usage: Array<{ model: string; inputTokens: number; outputTokens: number; costEur: number }> = [];

  const run = await runRephraseOnBlocks({ settings, notes: ["Nur Sie."] }, blocks, {
    progress,
    deadline: Date.now() + 600_000,
    models: MODELS,
    call: viaFetch(stubFetch(seen)),
    onUsage: async (u) => {
      usage.push(u);
    },
    save: async (p, info) => {
      saves.push({ reason: info.reason, model: info.model, done: Object.keys(p.rewritten).length });
    },
  });

  assert.equal(run.state, "done");
  if (run.state !== "done") return;
  const chunks = planRephraseChunks(blocks);
  assert.equal(seen.length, chunks.length, "one Grok call per chunk");
  assert.ok(seen.every((s) => s.model === "grok-test-fast"), "first candidate answers");
  assert.ok(seen.every((s) => s.user.includes("## Vorgaben") && s.user.includes("1. Nur Sie.")));
  assert.deepEqual(run.blocks.map((b) => b.html), blocks.map((b) => `<p>Neu ${b.id}.</p>`));
  assert.deepEqual(run.blocks.map((b) => [b.id, b.heading, b.level]), blocks.map((b) => [b.id, b.heading, b.level]));
  assert.equal(run.model, "grok-test-fast");

  assert.equal(progress.calls, chunks.length);
  assert.equal(progress.input_tokens, 120 * chunks.length);
  assert.equal(progress.output_tokens, 60 * chunks.length);
  assert.deepEqual(progress.models, ["grok-test-fast"]);
  assert.equal(Object.keys(progress.rewritten).length, blocks.length);
  assert.equal(usage.length, chunks.length, "every call is billed");
  assert.equal(saves.length, chunks.length, "progress is saved after every chunk");
  assert.ok(saves.every((s) => s.reason === "chunk" && s.model === "grok-test-fast"));
  assert.deepEqual(saves.map((s) => s.done), chunks.map((_, i) => chunks.slice(0, i + 1).flat().length), "each save holds every block answered so far");
  assert.equal(rephraseProgressLabel(progress), `${blocks.length} von ${blocks.length} Abschnitten`);
  console.log("runner full run: ok");
}

async function testRunnerPausesAndResumes() {
  const blocks = bigBlocks(6, 120);
  const chunks = planRephraseChunks(blocks);
  assert.ok(chunks.length >= 2);
  const progress = emptyRephraseProgress(rephraseBlockCount(blocks));
  const seen: Array<{ model: string; user: string; maxTokens: number }> = [];
  const saves: Save[] = [];
  let clock = 1_000_000;
  const common = {
    models: MODELS,
    call: viaFetch(stubFetch(seen)),
    onUsage: async () => undefined,
    save: async (p: RephraseProgress, info: { reason: string; model: string }) => {
      saves.push({ reason: info.reason, model: info.model, done: Object.keys(p.rewritten).length });
    },
    now: () => clock,
  };

  // Budget for exactly one chunk: after it, less than the minimum remains → partial.
  const first = await runRephraseOnBlocks({ settings, notes: [] }, blocks, {
    ...common,
    progress,
    deadline: clock + REPHRASE_MIN_REMAINING_MS + 1,
    call: async (input) => {
      clock += 10_000;
      return common.call!(input);
    },
  });
  assert.equal(first.state, "partial");
  assert.equal(seen.length, 1, "only the first chunk was called");
  assert.equal(saves.at(-1)?.reason, "paused", "the pause saves the progress");
  assert.equal(Object.keys(progress.rewritten).length, chunks[0]!.length);
  assert.equal(rephraseProgressLabel(progress), `${chunks[0]!.length} von ${blocks.length} Abschnitten`);

  // The next tick reads the saved progress back and only pays for the open chunks.
  const resumed = readRephraseProgress(JSON.parse(JSON.stringify(progress)), rephraseBlockCount(blocks));
  assert.deepEqual(resumed, progress);
  const second = await runRephraseOnBlocks({ settings, notes: [] }, blocks, { ...common, progress: resumed, deadline: clock + 600_000 });
  assert.equal(second.state, "done");
  assert.equal(seen.length, chunks.length, "the resumed run called only the remaining chunks");
  assert.equal(resumed.calls, chunks.length);
  if (second.state === "done") assert.deepEqual(second.blocks.map((b) => b.html), blocks.map((b) => `<p>Neu ${b.id}.</p>`));

  // No budget at all: nothing is called, the run pauses at once.
  const none = await runRephraseOnBlocks({ settings, notes: [] }, blocks, { ...common, progress: emptyRephraseProgress(6), deadline: clock + 1_000 });
  assert.equal(none.state, "partial");
  assert.equal(seen.length, chunks.length);
  console.log("runner pauses and resumes: ok");
}

async function testRunnerSlowModelAndErrors() {
  const blocks = bigBlocks(2, 120);
  const progress = emptyRephraseProgress(2);
  const saves: Save[] = [];
  const save = async (p: RephraseProgress, info: { reason: string; model: string }) => {
    saves.push({ reason: info.reason, model: info.model, done: Object.keys(p.rewritten).length });
  };

  // A model that ran into the time limit is noted and the progress saved before the error goes up.
  await assert.rejects(
    runRephraseOnBlocks({ settings, notes: [] }, blocks, {
      progress,
      deadline: Date.now() + 600_000,
      models: MODELS,
      call: async () => {
        throw new XaiTimeoutError("grok-test-fast", 70_000);
      },
      onUsage: async () => undefined,
      save,
    }),
    (error: unknown) => error instanceof XaiTimeoutError && error.model === "grok-test-fast",
  );
  assert.deepEqual(progress.slow_models, ["grok-test-fast"]);
  assert.deepEqual(saves, [{ reason: "paused", model: "grok-test-fast", done: 0 }]);

  // The retry asks the remaining candidate first.
  const seen: Array<{ model: string; user: string; maxTokens: number }> = [];
  let candidates: readonly string[] | undefined;
  const run = await runRephraseOnBlocks({ settings, notes: [] }, blocks, {
    progress,
    deadline: Date.now() + 600_000,
    models: MODELS,
    call: (input) => {
      candidates = input.models;
      return viaFetch(stubFetch(seen))!(input);
    },
    onUsage: async () => undefined,
    save,
  });
  assert.equal(run.state, "done");
  assert.deepEqual(candidates, ["grok-test-slow", "grok-test-fast"], "the slow model goes last");
  assert.ok(seen.every((s) => s.model === "grok-test-slow"));
  assert.deepEqual(progress.models, ["grok-test-slow"]);

  // A quick failure is not a slow model: nothing is noted, the error goes up as it is.
  const fresh = emptyRephraseProgress(2);
  await assert.rejects(
    runRephraseOnBlocks({ settings, notes: [] }, blocks, {
      progress: fresh,
      deadline: Date.now() + 600_000,
      models: MODELS,
      call: viaFetch(async () => new Response(JSON.stringify({ error: { message: "busy" } }), { status: 429 })),
      onUsage: async () => undefined,
      save,
    }),
    (error: unknown) => error instanceof ContentLlmError && error.retryable && /ausgelastet/.test(error.message),
  );
  assert.deepEqual(fresh.slow_models, []);

  // No Grok key: the German message, no call, never a fallback to another provider.
  await assert.rejects(
    runRephraseOnBlocks({ settings, notes: [] }, blocks, {
      progress: emptyRephraseProgress(2),
      deadline: Date.now() + 600_000,
      models: MODELS,
      call: (input) =>
        callXaiText({
          ...input,
          env: {},
          fetchImpl: async () => {
            throw new Error("must not be called");
          },
        }),
      onUsage: async () => undefined,
      save,
    }),
    (error: unknown) => error instanceof ContentLlmError && error.message === XAI_MISSING_KEY_MESSAGE && !error.retryable,
  );
  console.log("runner slow model and errors: ok");
}

// --- the standalone tool around the runner ----------------------------------------------------------

function testPrepareDocument() {
  const blocks = uploadBlocks();
  const doc = prepareWatermarkDocument("praxis.docx", "docx", { blocks, title: null, chars: 500 });
  assert.equal(doc.fileName, "praxis.docx");
  assert.equal(doc.format, "docx");
  assert.equal(doc.total, 3);
  assert.deepEqual(doc.chunks, planRephraseChunks(blocks).map((c) => c.map((b) => b.id)), "planned exactly like the Watermark step");
  assert.equal(doc.chunks.flat().length, doc.total, "every rewritable block is in exactly one call");

  const big = bigBlocks(9, 20);
  const bigDoc = prepareWatermarkDocument("a.txt", "txt", { blocks: big, title: "T", chars: 9_000 });
  assert.deepEqual(bigDoc.chunks.map((c) => c.length), [4, 4, 1]);
  assert.ok(bigDoc.chunks.every((c) => c.length <= WATERMARK_CHUNK_MAX_BLOCKS), "every planned chunk passes the request limit");
  for (const ids of bigDoc.chunks) {
    const request = watermarkChunkRequestSchema.safeParse({ blocks: ids.map((id) => big.find((b) => b.id === id)) });
    assert.ok(request.success, "a planned chunk is a valid request");
    assert.deepEqual(request.data.slowModels, [], "slowModels default to none");
  }
  console.log("prepare document: ok");
}

function testChunkRequestValidation() {
  const [block] = bigBlocks(1, 10);
  assert.equal(watermarkChunkRequestSchema.safeParse({ blocks: [] }).success, false);
  assert.equal(watermarkChunkRequestSchema.safeParse({ blocks: bigBlocks(5, 5) }).success, false, "more than four blocks");
  assert.equal(watermarkChunkRequestSchema.safeParse({ blocks: [{ ...block!, html: "x".repeat(30_000) }] }).success, false, "too much HTML");
  assert.equal(watermarkChunkRequestSchema.safeParse({ blocks: [{ ...block!, level: 4 }] }).success, true, "an H4 block is a block (level 4 since 10.11.)");
  assert.equal(watermarkChunkRequestSchema.safeParse({ blocks: [{ ...block!, level: 5 }] }).success, false);
  assert.equal(watermarkChunkRequestSchema.safeParse({ blocks: [block], slowModels: ["grok-3"] }).success, true);
  console.log("chunk request validation: ok");
}

async function testChunkCall() {
  const blocks = bigBlocks(3, 60);
  const seen: Array<{ model: string; user: string; maxTokens: number }> = [];
  const usage: Array<{ model: string; inputTokens: number }> = [];
  const result = await rephraseWatermarkChunk(blocks, {
    models: MODELS,
    call: viaFetch(stubFetch(seen)),
    onUsage: async (u) => {
      usage.push(u);
    },
  });
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(seen.length, 1, "one planned chunk is one Grok call");
  assert.ok(seen[0]!.user.endsWith(REPHRASE_OWN_VORGABEN), "no organisation settings in the prompt");
  assert.deepEqual(result.value.blocks.map((b) => [b.id, b.heading, b.level, b.html]), blocks.map((b) => [b.id, b.heading, b.level, `<p>Neu ${b.id}.</p>`]));
  assert.equal(result.value.model, "grok-test-fast");
  assert.deepEqual(result.value.slowModels, []);
  assert.equal(usage.length, 1);
  assert.equal(usage[0]!.inputTokens, 120);

  // German quotes in the answer (xAI sends them unescaped) reach the blocks as they are: the
  // body is read strictly and the section parser keeps „…“, “…” and ’ too. Before, they broke the
  // body and every section counted as an empty answer.
  const quoted = (id: string) => `<p>„Gesund leben“ in ${id}: ein “quick win”. Geht’s auch ohne?</p>`;
  const german = await rephraseWatermarkChunk(blocks, {
    models: MODELS,
    call: viaFetch(stubFetch([], { text: (ids) => ids.map((id) => `<section data-block-id="${id}"><h2>Egal</h2>${quoted(id)}</section>`).join("\n") })),
  });
  assert.ok(german.ok, german.ok ? "" : german.error.message);
  if (german.ok) assert.deepEqual(german.value.blocks.map((b) => [b.id, b.html]), blocks.map((b) => [b.id, quoted(b.id)]));

  // Slow models from earlier chunks go last.
  let candidates: readonly string[] | undefined;
  const ordered = await rephraseWatermarkChunk(blocks, {
    models: MODELS,
    slowModels: ["grok-test-fast"],
    call: (input) => {
      candidates = input.models;
      return viaFetch(stubFetch([]))!(input);
    },
  });
  assert.ok(ordered.ok);
  assert.deepEqual(candidates, ["grok-test-slow", "grok-test-fast"]);
  if (ordered.ok) assert.deepEqual(ordered.value.slowModels, ["grok-test-fast"]);

  // A model that ran into the time limit comes back as retryable, with the model noted for the browser.
  const slow = await rephraseWatermarkChunk(blocks, {
    models: MODELS,
    call: async () => {
      throw new XaiTimeoutError("grok-test-fast", 70_000);
    },
  });
  assert.deepEqual(slow.ok ? null : slow.error.slowModels, ["grok-test-fast"]);
  assert.equal(slow.ok ? null : slow.error.retryable, true);

  // Rate limit: retryable, German message.
  const busy = await rephraseWatermarkChunk(blocks, {
    models: MODELS,
    call: viaFetch(async () => new Response(JSON.stringify({ error: { message: "busy" } }), { status: 429 })),
  });
  assert.ok(!busy.ok && busy.error.retryable && /ausgelastet/.test(busy.error.message));

  // No key: the German message, not retryable, no network, no other provider.
  const noKey = await rephraseWatermarkChunk(blocks, {
    models: MODELS,
    call: (input) =>
      callXaiText({
        ...input,
        env: {},
        fetchImpl: async () => {
          throw new Error("must not be called");
        },
      }),
  });
  assert.deepEqual(noKey.ok ? null : { message: noKey.error.message, retryable: noKey.error.retryable }, { message: XAI_MISSING_KEY_MESSAGE, retryable: false });

  // An unexpected error never escapes as a throw.
  const broken = await rephraseWatermarkChunk(blocks, {
    models: MODELS,
    call: async () => {
      throw new TypeError("boom");
    },
  });
  assert.ok(!broken.ok && broken.error.retryable);
  console.log("chunk call: ok");
}

async function testBrowserRunAndExport() {
  // What the browser does: parse → every planned chunk through the chunk call → merge → export.
  const blocks = uploadBlocks();
  const doc = prepareWatermarkDocument("Praxis Dr. Test.docx", "docx", { blocks, title: null, chars: 500 });
  const rewritten: Record<string, string> = {};
  for (const ids of doc.chunks) {
    const chunk = ids.map((id) => doc.blocks.find((b) => b.id === id)!);
    const result = await rephraseWatermarkChunk(chunk, { models: MODELS, call: viaFetch(stubFetch([])) });
    assert.ok(result.ok);
    if (result.ok) for (const b of result.value.blocks) rewritten[b.id] = b.html;
  }
  const merged = mergeWatermarkBlocks(doc.blocks, rewritten);
  assert.deepEqual(merged, rephrasedBlocks(doc.blocks, rewritten), "same merge rule as the Watermark step");
  assert.deepEqual(merged.map((b) => [b.id, b.heading]), blocks.map((b) => [b.id, b.heading]), "headings and order unchanged");
  assert.equal(merged.filter((b, i) => b.html !== blocks[i]!.html).length, doc.total, "exactly the planned blocks changed");

  const html = watermarkExportFile("html", { fileName: doc.fileName, title: doc.title, blocks: merged });
  assert.equal(html.filename, "praxis-dr-test-ueberarbeitet.html");
  assert.match(html.contentType, /^text\/html/);
  assert.match(html.body, /<title>Praxis Dr\. Test<\/title>/);
  assert.equal(html.body, contentExportFile("html", { slug: "praxis-dr-test-ueberarbeitet", title: "Praxis Dr. Test", html: renderBlocksHtml(merged) }).body);

  const txt = watermarkExportFile("txt", { fileName: doc.fileName, title: doc.title, blocks: merged });
  assert.equal(txt.filename, "praxis-dr-test-ueberarbeitet.txt");
  assert.match(txt.contentType, /^text\/plain/);
  assert.doesNotMatch(txt.body, /<[a-z]/i, "plain text, no markup");
  assert.match(txt.body, /^Zahnarzt in Münster\n/);
  assert.match(txt.body, /Neu abschnitt-\d+\./);
  assert.equal(watermarkExportFile("txt", { fileName: ".docx", title: null, blocks: merged }).filename, "text-ueberarbeitet.txt");
  console.log("browser run and export: ok");
}

/**
 * 31.10.: Grok answered 200 without any text, nine times in a row on the first group of a page,
 * and the step failed. Now the group is retried section by section and with the other models; in
 * Texte a section that still gets no text keeps its wording and is listed (`progress.kept`).
 */
async function testRunnerEmptyAnswers() {
  const blocks = bigBlocks(4, 120);
  const empty = () =>
    new Response(JSON.stringify({ choices: [{ finish_reason: null, message: { content: "" } }], usage: { prompt_tokens: 90, completion_tokens: 0 } }), { status: 200 });
  const seen: Array<{ model: string; ids: string[] }> = [];
  // The first model returns nothing for the group and for section 2 alone; the second model can do section 2.
  const fetchImpl = async (_url: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as { model: string; messages: Array<{ role: string; content: string }> };
    const user = body.messages.find((m) => m.role === "user")!.content;
    const ids = Array.from(user.matchAll(/data-block-id="([^"]+)"/g), (m) => m[1]!);
    seen.push({ model: body.model, ids });
    const hard = ids.includes(blocks[1]!.id);
    const alwaysEmpty = ids.includes(blocks[2]!.id);
    if (alwaysEmpty || (hard && body.model === MODELS[0])) return empty();
    return new Response(
      JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: ids.map((id) => `<section data-block-id="${id}"><h2>x</h2><p>Neu ${id}.</p></section>`).join("") } }], usage: { prompt_tokens: 100, completion_tokens: 40 } }),
      { status: 200 },
    );
  };
  const progress = emptyRephraseProgress(rephraseBlockCount(blocks));
  const run = await runRephraseOnBlocks({ settings, notes: [] }, blocks, {
    progress,
    deadline: Date.now() + 600_000,
    models: MODELS,
    call: viaFetch(fetchImpl),
    onUsage: async () => undefined,
    save: async () => undefined,
    keepOnEmpty: true,
  });
  assert.equal(run.state, "done", "the step finishes");
  if (run.state !== "done") return;
  assert.equal(run.blocks[1]!.html, `<p>Neu ${blocks[1]!.id}.</p>`, "alone and with the next model it worked");
  assert.equal(run.blocks[2]!.html, blocks[2]!.html, "no model gave text: the section keeps its wording");
  assert.deepEqual(progress.kept?.map((k) => k.block_id), [blocks[2]!.id]);
  assert.match(progress.kept![0]!.reason, /keinen Text.*choices=1/, "the reason with what the response held");
  assert.ok(seen.some((c) => c.ids.length === 1 && c.model === MODELS[1]), "the other model was asked");

  // The standalone tool (no keepOnEmpty) still reports the error, after trying the same way.
  await assert.rejects(
    runRephraseOnBlocks({ notes: [] }, blocks, {
      progress: emptyRephraseProgress(rephraseBlockCount(blocks)),
      deadline: Date.now() + 600_000,
      models: MODELS,
      call: viaFetch(fetchImpl),
      onUsage: async () => undefined,
      save: async () => undefined,
    }),
    (error: unknown) => error instanceof XaiEmptyAnswerError,
  );
  console.log("runner: empty Grok answers (split, other models, keep in Texte): ok");
}

/** Texte: the code check after Grok (numbers, placeholders, names, keywords) and the „Gesperrt“ block. */
async function testGuard() {
  const before = { html: "<p>Die Rolex Daytona von 1980 brachte 2.500 € mehr. Ankauf bei Antikankauf Krause in Düsseldorf, Ansprechpartner Peter Krause. IWC und eBay prüfen wir auch. [BITTE PRÜFEN: Gutachten?] [LINK: Ankauf] Luxusuhren Ankauf Düsseldorf seit Jahren.</p>" };
  const terms = rephraseProtectedTerms({
    contact: {
      lines: [
        { label: "Firmenname", value: "Antikankauf Krause" },
        { label: "Ansprechpartner", value: "Peter Krause (Inhaber)" },
        { label: "Adresse", value: "Königsallee 12, 40212 Düsseldorf" },
        { label: "Telefon", value: "0211 123" },
      ],
      google_profile_url: null,
      no_google_profile: false,
    },
    page: { keywords: null, main_keyword: null },
    outputs: { 1: { main_keyword: "Luxusuhren Ankauf Düsseldorf", secondary_keywords: ["Rolex verkaufen"] } },
  });
  assert.deepEqual(terms, ["Antikankauf Krause", "Peter Krause", "Königsallee", "Düsseldorf", "Luxusuhren Ankauf Düsseldorf", "Rolex verkaufen"]);
  assert.deepEqual(rephraseLosses(before, before, terms), [], "unchanged: nothing to check");
  const good = { html: "<p>1980 gebaut, 2500 € mehr: die Rolex Daytona. Antikankauf Krause in Düsseldorf, Ihr Ansprechpartner ist Peter Krause. Auch IWC und eBay prüfen wir. [BITTE PRÜFEN: Gutachten?] [LINK: Ankauf] Luxusuhren Ankauf Düsseldorf seit Jahren.</p>" };
  assert.deepEqual(rephraseLosses(before, good, terms), [], "reordered, „2.500“ = „2500“: fine");
  const bad = { html: "<p>Die Daytona aus den Achtzigern brachte 3 Tausend mehr. Ankauf bei Krause in Düsseldorf. IWC prüfen wir auch. [LINK: Ankauf] Uhrenankauf seit Jahren.</p>" };
  assert.deepEqual(rephraseLosses(before, bad, terms), [
    "Zahl 1980, 2500",
    "neue Zahl 3",
    "Platzhalter [BITTE PRÜFEN: Gutachten?]",
    "Name oder Keyword „Antikankauf Krause“, „Peter Krause“, „Luxusuhren Ankauf Düsseldorf“, „eBay“",
  ]);
  assert.deepEqual(rephraseLosses({ html: "<p>Drei Schritte.</p>" }, { html: "<p>3 Schritte.</p>" }, []), ["neue Zahl 3"], "written-out numbers count strictly");
  // Keywords: hyphen, space and capitals do not count („Antiquitäten Ankauf“ = „Antiquitäten-Ankauf“).
  const kw = ["Antiquitäten Ankauf"];
  const kwBefore = { html: "<p>Unser Antiquitäten Ankauf in Köln ist kostenlos.</p>" };
  for (const variant of ["Antiquitäten-Ankauf", "antiquitäten ankauf", "Antiquitäten\u00a0Ankauf", "Antiquitätenankauf", "Antiquitäten\u2011Ankauf"]) {
    assert.deepEqual(rephraseLosses(kwBefore, { html: `<p>Der ${variant} in Köln kostet Sie nichts.</p>` }, kw), [], `„${variant}“ is the same keyword`);
  }
  assert.deepEqual(rephraseLosses({ html: "<p>Der Antiquitäten-Ankauf ist kostenlos.</p>" }, { html: "<p>Der Antiquitäten Ankauf kostet nichts.</p>" }, ["Antiquitäten-Ankauf"]), [], "and the other way round");
  assert.deepEqual(rephraseLosses(kwBefore, { html: "<p>Wir kaufen alte Möbel in Köln kostenlos an.</p>" }, kw), ["Name oder Keyword „Antiquitäten Ankauf“"], "a keyword that is really gone is still a loss");
  assert.equal(termKey("Antiquitäten-Ankauf"), termKey("antiquitäten  ankauf"));
  assert.deepEqual(rephraseChunkKeywords({ page: { keywords: { main: { text: "Antiquitäten Ankauf" }, secondary: [] } } }, [{ html: "<p>Der Antiquitäten-Ankauf in Köln.</p>" }]), ["Antiquitäten Ankauf"], "Grok is told the keyword also when the text spells it with a hyphen");

  // In the runner: a failing section keeps its wording and is listed; the standalone tool has no guard.
  const blocks: ContentTextBlock[] = [
    { id: "a", heading: "A", level: 2, html: "<p>Seit 1980 kaufen wir Uhren an, mit Antikankauf Krause als Ansprechpartner vor Ort.</p>" },
    { id: "b", heading: "B", level: 2, html: "<p>Wir prüfen jede Uhr am Objekt, ruhig und ohne Druck, mit genug Zeit.</p>" },
  ];
  const call: RephraseRunOptions["call"] = async (input) => ({
    text: [...input.user.matchAll(/data-block-id="([^"]+)"/g)].map((m) => `<section data-block-id="${m[1]}"><p>Neu formuliert ${m[1]} ohne Jahr.</p></section>`).join(""),
    model: "grok-test-fast",
    usage: { inputTokens: 10, outputTokens: 10 },
    finishReason: "stop",
  });
  const progress = emptyRephraseProgress(rephraseBlockCount(blocks));
  const run = await runRephraseOnBlocks({ notes: [] }, blocks, {
    progress, deadline: Date.now() + 600_000, models: MODELS, call, onUsage: async () => undefined, save: async () => undefined, keepOnEmpty: true,
    guard: { terms: ["Antikankauf Krause"] },
  });
  assert.ok(run.state === "done");
  if (run.state !== "done") return;
  assert.equal(run.blocks[0]!.html, blocks[0]!.html, "a: lost 1980 and the company, keeps its wording");
  assert.equal(run.blocks[1]!.html, "<p>Neu formuliert b ohne Jahr.</p>", "b: fine");
  assert.deepEqual(progress.rejected, [{ block_id: "a", missing: "Zahl 1980; Name oder Keyword „Antikankauf Krause“" }]);
  assert.deepEqual(readRephraseProgress(JSON.parse(JSON.stringify(progress)), 2).rejected, progress.rejected, "stored and read back");
  const tool = await runRephraseOnBlocks({ notes: [] }, blocks, { progress: emptyRephraseProgress(2), deadline: Date.now() + 600_000, models: MODELS, call, onUsage: async () => undefined, save: async () => undefined });
  assert.ok(tool.state === "done" && tool.blocks[0]!.html.startsWith("<p>Neu formuliert"), "the standalone tool has no guard");

  assert.deepEqual(rephraseRejectedFindings(progress.rejected!, blocks).map((f) => [f.title, f.severity, f.block_id]), [
    ["Umformulierung verworfen: Zahl 1980; Name oder Keyword „Antikankauf Krause“", "low", "a"],
  ]);
  assert.match(rephraseRejectedFindings(progress.rejected!, blocks)[0]!.problem, /^Grok hat beim Abschnitt „A“ etwas verloren oder hinzugefügt/);

  // The keywords go to Grok too, only those in the chunk, word for word.
  const kwContext = {
    notes: [],
    page: { ki_prompt: null, keywords: { main: { text: "Luxusuhren Ankauf Düsseldorf" }, secondary: [{ text: "Rolex verkaufen" }] }, main_keyword: "Luxusuhren Ankauf Düsseldorf" },
    outputs: { 1: { main_keyword: "Luxusuhren Ankauf Düsseldorf", secondary_keywords: ["Uhren Ankauf", "rolex verkaufen"] } },
  };
  assert.deepEqual(rephraseKeywords(kwContext), ["Luxusuhren Ankauf Düsseldorf", "Rolex verkaufen", "Uhren Ankauf"], "Excel and Analyse, once each");
  const kwChunk: ContentTextBlock[] = [{ id: "a", heading: "A", level: 2, html: "<p>Beim luxusuhren Ankauf Düsseldorf zählt der Zustand. Uhren Ankauf seit Jahren.</p>" }];
  assert.deepEqual(rephraseChunkKeywords(kwContext, kwChunk), ["Luxusuhren Ankauf Düsseldorf", "Uhren Ankauf"], "only the ones in the chunk");
  assert.equal(rephraseKeywordsBlock(kwContext, kwChunk), "## Keywords (wörtlich beibehalten)\n- Luxusuhren Ankauf Düsseldorf\n- Uhren Ankauf");
  assert.equal(rephraseKeywordsBlock({ notes: [] }, kwChunk), "", "the standalone tool has no keywords");
  assert.match(rephraseChunkPrompt({ ...kwContext, settings }, kwChunk).user, /## Keywords \(wörtlich beibehalten\)\n- Luxusuhren Ankauf Düsseldorf/);
  assert.match(REPHRASE_SYSTEM, /alle Fakten, Namen, Zahlen, die Keywords aus dem Block ‚Keywords‘, \[LINK: …\]/);

  // „Gesperrt“ goes to Grok with one sentence.
  const sections = [{ label: "Ankauf", current: "Wir kaufen Uhren. Bewertung per Video (nicht verwenden)." }];
  const blocked = rephraseBlockedBlock({ sections });
  assert.match(blocked, /^## Gesperrt \(nicht verwenden, auch nicht sinngemäß\)\nNichts davon darf im Text auftauchen, auch nicht sinngemäß\.\n- \[Ankauf\] /);
  assert.match(rephraseChunkPrompt({ settings, notes: [], sections }, blocks).user, /## Gesperrt/);
  assert.equal(rephraseBlockedBlock({}), "");
  console.log("guard and Gesperrt: ok");
}

async function main() {
  await testGuard();
  testChunkPlanning();
  testMergeById();
  testPromptMatchesStepEight();
  await testRunnerFullRun();
  await testRunnerPausesAndResumes();
  await testRunnerSlowModelAndErrors();
  await testRunnerEmptyAnswers();
  testPrepareDocument();
  testChunkRequestValidation();
  await testChunkCall();
  await testBrowserRunAndExport();
  console.log("ok: text-tools watermark");
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
