/**
 * Texte, Rolle je Abschnitt: every Abschnitt carries a role from a fixed list (Hero, Pain Points,
 * Ablauf …), stored as `data-block-role` next to `data-block-id`. The text steps set it, unknown
 * values become „sonstiges“, a missing one is carried over by id; Watermark Entfernung,
 * „Abschnitt überarbeiten“, „Antworten einarbeiten“ and edits keep it; exports never carry it.
 * After SEO the code checks Pain Points and Wunschergebnis (all page types but Ratgeber and Über
 * uns): one rerun with a note, then an open point. The model calls go to a local fake of the
 * Messages API; the database is the in-memory fake. No network.
 * Run: npm run test:content-block-roles
 */
import assert from "node:assert/strict";

import {
  CONTENT_BLOCK_ROLES,
  CONTENT_BLOCK_ROLE_LABELS,
  blockRoleLabelCss,
  contentBlockRoleLabel,
  keepBlockRoles,
  readBlockRole,
  settleBlockRoles,
  withRoleOf,
} from "../lib/dt/content/block-roles";
import { contentExportFile } from "../lib/dt/content/export";
import { EMPTY_CONTENT_FRESHNESS } from "../lib/dt/content/freshness";
import { CONTENT_API_KEY_ENV } from "../lib/dt/content/model-config";
import { CONTENT_PAGE_TYPES } from "../lib/dt/content/page-types";
import { normalizeAnswersOutput } from "../lib/dt/content/pipeline/answers";
import { checkKeptPassages, keptPassageItems } from "../lib/dt/content/pipeline/keep-guard";
import {
  BLOCK_ROLE_RULE,
  REQUIRED_ROLES_RULE,
  contentStepSpec,
  withSettledRoles,
  type ContentPipelineContext,
} from "../lib/dt/content/pipeline/prompts";
import { mergeRewrittenBlocks, parseRephrasedChunk, rephraseChunkHtml, rephrasedBlocks } from "../lib/dt/content/pipeline/rephrase";
import { checkRevision } from "../lib/dt/content/pipeline/revise";
import {
  ROLE_GUARD_FINDING_TITLES,
  ROLE_GUARD_SKIPPED_PAGE_TYPES,
  isRoleGuardFinding,
  missingRequiredRoles,
  readRoleGuardProgress,
  roleGuardApplies,
  roleGuardFindings,
  roleGuardProgressLabel,
  roleGuardRetryNote,
  roleGuardWaits,
  withRoleGuardFindings,
} from "../lib/dt/content/pipeline/role-guard";
import { roleGuardRerun, runContentStep } from "../lib/dt/content/pipeline/run-step";
import { stepPatchFor } from "../lib/dt/content/pipeline/step-patch";
import {
  CONTENT_STEP_ANALYSE,
  CONTENT_STEP_FAKTENCHECK,
  CONTENT_STEP_GEO,
  CONTENT_STEP_HORMOZI,
  CONTENT_STEP_LEKTORAT,
  CONTENT_STEP_SEO,
  CONTENT_STEP_VERMENSCHLICHUNG,
  contentStepDefinition,
} from "../lib/dt/content/pipeline/steps";
import {
  normalizeBlocks,
  parseBlocksFromHtml,
  renderBlocksHtml,
  replaceBlockContent,
  replaceBlockText,
  stripBlockRoles,
  type ContentTextBlock,
} from "../lib/dt/content/render";
import type { ContentPageRow, ContentStepRow } from "../lib/dt/content/store";
import { DEFAULT_CONTENT_TYPE_PROMPTS } from "../lib/dt/content/type-prompts";
import type { ContentFinding } from "../lib/dt/content/types";
import { FakeDb } from "./fake-supabase";
import { startFakeAnthropicApi, toolReply, type FakeAnthropicApi, type FakeRequestBody } from "./support/fake-anthropic-api";

const block = (id: string, html: string, heading: string | null, role?: ContentTextBlock["role"], level: ContentTextBlock["level"] = 2): ContentTextBlock => ({
  id,
  heading,
  level,
  html,
  ...(role ? { role } : {}),
});

const HERO = block("hero", "", "Klaviertransport in Köln", "hero", 1);
const PAIN = block("sorgen", "<p>Ein Klavier wiegt 250 Kilo und passt nicht durchs Treppenhaus.</p>", "Wenn das Klavier nicht durch die Tür passt", "pain_points");
const WISH = block("ziel", "<p>Ihr Klavier steht gestimmt im neuen Wohnzimmer.</p>", "Ankommen ohne Kratzer", "wunschergebnis");
const STEPS = block("ablauf", "<p>Besichtigung, Angebot, Transport mit Klavierrolle und Gurten.</p>", "So läuft der Transport ab", "ablauf");
const FULL = [HERO, PAIN, WISH, STEPS];

function context(patch: Partial<ContentPipelineContext["page"]> = {}, extra: Partial<ContentPipelineContext> = {}): ContentPipelineContext {
  return {
    organisationName: "Umzüge Muster",
    page: {
      name: "Klaviertransport", path: "/klaviertransport", level: 2, url: null, source: "structure", page_role: "supporting", page_type: "unterseite",
      pillar_name: "Umzug", estimated_traffic: null, keywords: null, h1_options: [], user_questions: [], ki_prompt: null, internal_link_targets: [],
      ...patch,
    },
    structureOutline: "",
    existingText: null,
    sections: [{ key: "leistungen", label: "Leistungen & Schwerpunkte", current: "Klaviertransporte in Köln, seit 1998, 250 Kilo kein Problem." }],
    settings: { anrede: "Sie", branche: "Umzug", tonalitaet: "sachlich", verbotene_woerter: [] },
    avatar: null,
    typePrompts: { ...DEFAULT_CONTENT_TYPE_PROMPTS },
    notes: [],
    freshness: EMPTY_CONTENT_FRESHNESS,
    outputs: {},
    blocks: [],
    title: null,
    metaDescription: null,
    ...extra,
  };
}

const HORMOZI = {
  traumziel: "Das Klavier steht unbeschädigt und gestimmt im neuen Zuhause.",
  hauptschmerz: "Angst, dass das Klavier im Treppenhaus beschädigt wird.",
  groesste_huerde: "Unklare Kosten.",
  einwaende: ["Zu teuer", "Wer haftet bei Schäden?"],
  moeglicher_beweis: "kein belegter Beweis",
  gewuenschter_cta: "Besichtigung anfragen",
};

function analyseOutput(): Record<string, unknown> {
  return {
    intent: { primary: "transaktional", modifiers: [] },
    main_keyword: "klaviertransport köln",
    secondary_keywords: [],
    fanout_questions: [],
    hormozi: HORMOZI,
    usable_facts: ["Klaviertransporte seit 1998."],
    missing_facts: [],
    assumptions: [],
  };
}

const other: ContentFinding = { title: "Anderes", problem: "x", proposal: "", severity: "low", severity_label: "Hinweis", block_id: null };

// --- 1. the list and the labels ---------------------------------------------------------------------

function listTests() {
  assert.deepEqual([...CONTENT_BLOCK_ROLES], [
    "hero", "zusammenfassung", "einleitung", "pain_points", "wunschergebnis", "ablauf", "leistung", "beweis", "bewertungen", "vertrauenselemente", "frage", "kontakt_cta", "sonstiges",
  ]);
  for (const role of CONTENT_BLOCK_ROLES) assert.ok(CONTENT_BLOCK_ROLE_LABELS[role].length > 0, `label for ${role}`);
  assert.equal(contentBlockRoleLabel("pain_points"), "Pain Points");
  assert.equal(contentBlockRoleLabel("kontakt_cta"), "Kontakt / CTA");
  assert.equal(contentBlockRoleLabel(undefined), "");
  assert.equal(readBlockRole("pain_points"), "pain_points");
  assert.equal(readBlockRole(" Pain Points "), "pain_points", "case and spaces forgiven");
  assert.equal(readBlockRole("kontakt-cta"), "kontakt_cta");
  assert.equal(readBlockRole("usp"), "sonstiges", "unknown → sonstiges");
  assert.equal(readBlockRole(""), undefined, "nothing stays nothing (carried over later)");
  assert.equal(readBlockRole(42), undefined);
  const css = blockRoleLabelCss();
  assert.ok(css.includes('[data-block-role="pain_points"]') && css.includes('content:"Pain Points"'), "the label is drawn by CSS");
  console.log("list and labels: ok");
}

// --- 2. parse / render round trip, exports ------------------------------------------------------------

function renderTests() {
  const html = renderBlocksHtml(FULL);
  assert.ok(html.includes('<section data-block-id="sorgen" data-block-role="pain_points">'), "stored next to the id");
  assert.deepEqual(parseBlocksFromHtml(html), FULL, "parse ∘ render keeps every role");
  assert.equal(renderBlocksHtml(parseBlocksFromHtml(html)), html, "render ∘ parse is stable");

  const noRole = block("alt", "<p>Alter Text.</p>", "Alt");
  const old = renderBlocksHtml([noRole]);
  assert.ok(!old.includes("data-block-role"), "a block without a role renders as before");
  assert.deepEqual(parseBlocksFromHtml(old), [noRole], "older pages read as before");
  assert.equal(parseBlocksFromHtml('<section data-block-id="x" data-block-role="evil"><p>T</p></section>')[0]!.role, "sonstiges", "a foreign value → sonstiges");
  assert.equal(parseBlocksFromHtml(`<section data-block-role="ablauf" data-block-id="y"><p>T</p></section>`)[0]!.role, "ablauf", "attribute order does not matter");
  assert.ok(!renderBlocksHtml(FULL, { roles: false }).includes("data-block-role"), "roles: false leaves them out");
  assert.ok(!stripBlockRoles(html).includes("data-block-role") && stripBlockRoles(html).includes('data-block-id="sorgen"'), "strip keeps the ids");

  const source = { slug: "klavier", title: "Klaviertransport", metaDescription: "M", html, markdown: "" };
  for (const format of ["html", "fragment", "txt", "md"] as const) {
    const body = contentExportFile(format, source, { levelLabels: true }).body;
    assert.ok(!body.includes("data-block-role") && !body.includes("Pain Points"), `${format}: no role in the export`);
  }

  // normalizeBlocks: a role from the model; an unknown one → sonstiges; none → none (carried over later).
  const normalized = normalizeBlocks([
    { id: "a", heading: "A", level: 2, html: "<p>A</p>", role: "Ablauf" },
    { id: "b", heading: "B", level: 2, html: "<p>B</p>", role: "unbekannt" },
    { id: "c", heading: "C", level: 2, html: "<p>C</p>" },
  ]);
  assert.deepEqual(normalized.map((b) => b.role), ["ablauf", "sonstiges", undefined]);

  // Edits in the page window and „Abschnitt ändern“ keep the role.
  const edited = replaceBlockContent(html, "sorgen", { heading: "Neue Überschrift", bodyHtml: "<p>Neu.</p>" })!;
  assert.equal(edited.block.role, "pain_points");
  assert.ok(edited.html.includes('data-block-id="sorgen" data-block-role="pain_points"'));
  assert.equal(parseBlocksFromHtml(replaceBlockText(html, "ziel", "Anderer Text")!).find((b) => b.id === "ziel")!.role, "wunschergebnis");
  console.log("parse/render and exports: ok");
}

// --- 3. normalising: unknown, missing, carried over by id ---------------------------------------------

function normaliseTests() {
  const previous = [HERO, PAIN, WISH];
  const settled = settleBlockRoles([block("sorgen", "<p>neu</p>", "Neu"), block("neu", "<p>x</p>", "Neu"), block("ziel", "<p>y</p>", "Y", "beweis")], previous);
  assert.deepEqual(settled.map((b) => b.role), ["pain_points", "sonstiges", "beweis"], "missing → previous by id → sonstiges; the model's own wins");
  assert.deepEqual(keepBlockRoles([block("sorgen", "<p>neu</p>", "Neu", "sonstiges"), block("neu", "<p>x</p>", "X", "frage")], previous).map((b) => b.role), ["pain_points", "frage"]);
  assert.equal(withRoleOf(block("x", "", "X", "beweis"), block("x", "", "X")).role, undefined, "a block that had none keeps none");

  const out = withSettledRoles({ blocks: [block("hero", "", "H1", undefined, 1), block("sorgen", "<p>neu</p>", "Neu")] }, []);
  assert.deepEqual(out.blocks.map((b) => b.role), ["hero", "sonstiges"], "the hero block is hero");

  // Every text step's normaliser settles the roles against the text before it.
  const ctx = context({}, { outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput() }, blocks: FULL });
  for (const step of [CONTENT_STEP_SEO, CONTENT_STEP_GEO, CONTENT_STEP_HORMOZI, CONTENT_STEP_VERMENSCHLICHUNG, CONTENT_STEP_LEKTORAT]) {
    const spec = contentStepSpec(step, ctx);
    const json = {
      blocks: [
        { id: "hero", heading: "Klaviertransport in Köln", level: 1, html: "" },
        { id: "sorgen", heading: "Sorgen", level: 2, html: "<p>Ein Klavier wiegt 250 Kilo.</p>" },
        { id: "ziel", heading: "Ziel", level: 2, html: "<p>Gestimmt im Wohnzimmer.</p>", role: "Wunschergebnis" },
        { id: "neu", heading: "Neu", level: 2, html: "<p>Neu.</p>", role: "erfunden" },
      ],
      title: "T",
      meta_description: "M",
      final_findings: [],
    };
    const blocks = (spec.normalize(json, ctx) as { blocks: ContentTextBlock[] }).blocks;
    const roles = Object.fromEntries(blocks.map((b) => [b.id, b.role]));
    assert.equal(roles.sorgen, "pain_points", `step ${step}: carried over by id`);
    assert.equal(roles.ziel, "wunschergebnis", `step ${step}: the model's role`);
    assert.equal(roles.neu, "sonstiges", `step ${step}: unknown → sonstiges`);
    const schema = JSON.stringify(spec.tool.input_schema);
    assert.ok(schema.includes('"role"') && schema.includes('"pain_points"'), `step ${step}: role in the tool schema`);
    assert.ok(`${spec.system}\n${spec.user}`.includes(BLOCK_ROLE_RULE), `step ${step}: the fixed role rule`);
    assert.equal(`${spec.system}\n${spec.user}`.includes(REQUIRED_ROLES_RULE), step === CONTENT_STEP_SEO, `step ${step}: the required roles only in SEO`);
  }
  const seoSchema = contentStepSpec(CONTENT_STEP_SEO, ctx).tool.input_schema as { properties: { blocks: { items: { required: string[] } } } };
  assert.ok(seoSchema.properties.blocks.items.required.includes("role"), "SEO: role is required");
  const ratgeber = contentStepSpec(CONTENT_STEP_SEO, context({ page_type: "ratgeber" }, { outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput() } }));
  assert.ok(!`${ratgeber.system}\n${ratgeber.user}`.includes(REQUIRED_ROLES_RULE), "Ratgeber: no required roles");
  assert.ok(`${ratgeber.system}\n${ratgeber.user}`.includes(BLOCK_ROLE_RULE), "Ratgeber: roles all the same");
  const seoOut = contentStepSpec(CONTENT_STEP_SEO, context({}, { outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput() } })).normalize(
    { blocks: [{ id: "sorgen", heading: "Sorgen", level: 2, html: "<p>Ein Klavier wiegt 250 Kilo.</p>", role: "pain_points" }], title: "T", meta_description: "M" },
    context(),
  ) as { blocks: ContentTextBlock[] };
  assert.deepEqual(seoOut.blocks.map((b) => [b.id, b.role]), [["sorgen", "pain_points"], ["hero", "hero"], ["vertrauenselemente", "vertrauenselemente"]], "the hero placeholder SEO puts in (older recipe) is hero; the trust bar follows it");
  console.log("normalising and step schemas: ok");
}

// --- 4. carry-over: Watermark, revise, answers ---------------------------------------------------------

function carryTests() {
  // The text step changed the wording; the role stays by id (above). Then the Watermark Entfernung:
  const chunkHtml = rephraseChunkHtml([PAIN, WISH]);
  assert.ok(!chunkHtml.includes("data-block-role"), "Grok gets the sections without roles");
  const answer = `<section data-block-id="sorgen" data-block-role="sonstiges"><h2>Anders</h2><p>Ein Klavier hat 250 Kilo, das Treppenhaus ist eng.</p></section>
<section data-block-id="ziel"><h2>Ziel</h2><p>Am Ende steht es gestimmt im Wohnzimmer.</p></section>`;
  const rephrased = parseRephrasedChunk(answer, [PAIN, WISH]);
  assert.deepEqual(rephrased.map((b) => b.role), ["pain_points", "wunschergebnis"], "Grok cannot change a role");
  assert.deepEqual(rephrased.map((b) => b.heading), [PAIN.heading, WISH.heading]);
  const page = rephrasedBlocks(FULL, Object.fromEntries(rephrased.map((b) => [b.id, b.html])));
  assert.deepEqual(page.map((b) => b.role), FULL.map((b) => b.role), "the whole page keeps every role");
  assert.deepEqual(mergeRewrittenBlocks(FULL, [block("x1", "<p>a</p>", null), block("x2", "<p>b</p>", null), block("x3", "<p>c</p>", null), block("x4", "<p>d</p>", null)]).map((b) => b.role), FULL.map((b) => b.role), "by position too");

  // „Abschnitt überarbeiten“: id, level and role are the old ones.
  const revised = checkRevision(
    { block: { id: "anders", heading: "Wenn das Klavier nicht passt", level: 3, html: "<p>Ein Klavier wiegt 250 Kilo, die Tür ist schmal.</p>", role: "beweis" } },
    PAIN,
    { instruction: "Kürzer" },
    "",
  );
  assert.ok(revised.ok);
  assert.deepEqual([revised.block.id, revised.block.level, revised.block.role], ["sorgen", 2, "pain_points"]);

  // „Antworten einarbeiten“: only the text changes.
  const withPlaceholder = block("preis", "<p>Ein Transport kostet [BITTE PRÜFEN: Preis].</p>", "Preis", "leistung");
  const answered = normalizeAnswersOutput(
    { blocks: [{ id: "preis", heading: "Preis", level: 2, html: "<p>Ein Transport kostet 390 €.</p>", role: "sonstiges" }] },
    { blocks: [withPlaceholder], targets: new Map([["preis", [{ placeholder: "[BITTE PRÜFEN: Preis]", action: "answer", answer: "390 €", question: "Preis?" } as never]]]) },
  );
  assert.equal(answered.blocks[0]!.role, "leistung");
  console.log("carry-over (Watermark, revise, answers): ok");
}

// --- 5. the role guard (pure) ---------------------------------------------------------------------------

function guardTests() {
  for (const type of CONTENT_PAGE_TYPES) {
    assert.equal(roleGuardApplies(type), !(ROLE_GUARD_SKIPPED_PAGE_TYPES as readonly string[]).includes(type), type);
  }
  assert.deepEqual([...ROLE_GUARD_SKIPPED_PAGE_TYPES], ["ratgeber", "ueber_uns"]);
  assert.equal(roleGuardApplies(null), false);
  assert.deepEqual(missingRequiredRoles(FULL), []);
  assert.deepEqual(missingRequiredRoles([HERO, STEPS]), ["pain_points", "wunschergebnis"]);
  assert.deepEqual(missingRequiredRoles([HERO, PAIN]), ["wunschergebnis"]);

  const note = roleGuardRetryNote(["pain_points", "wunschergebnis"], HORMOZI, [HERO, STEPS]);
  assert.ok(note.startsWith("## Zweiter Versuch: Pain Points und Wunschergebnis fehlen"));
  assert.ok(note.includes(`hormozi.hauptschmerz: ${HORMOZI.hauptschmerz}`));
  assert.ok(note.includes("hormozi.einwaende: „Zu teuer“; „Wer haftet bei Schäden?“"));
  assert.ok(note.includes(`hormozi.traumziel: ${HORMOZI.traumziel}`));
  assert.ok(note.includes("[Abschnitt ablauf · role ablauf]"), "with the first attempt and its roles");
  const onlyWish = roleGuardRetryNote(["wunschergebnis"], null, [HERO]);
  assert.ok(onlyWish.startsWith("## Zweiter Versuch: Wunschergebnis fehlt"));
  assert.ok(onlyWish.includes("hormozi.traumziel: (keine Angabe in der Analyse)") && !onlyWish.includes("hauptschmerz"));

  const findings = roleGuardFindings(["pain_points", "wunschergebnis"], "dem Schritt SEO");
  assert.deepEqual(findings.map((f) => f.title), ["Pain Points fehlen", "Wunschergebnis fehlt"]);
  assert.deepEqual(Object.values(ROLE_GUARD_FINDING_TITLES), ["Pain Points fehlen", "Wunschergebnis fehlt"]);
  assert.ok(findings[0]!.problem.includes("Nach dem Schritt SEO"));
  assert.ok(findings.every(isRoleGuardFinding) && !isRoleGuardFinding(other));
  assert.deepEqual(withRoleGuardFindings([other, ...findings], []), [other], "the latest check replaces the earlier points");

  const progress = { version: 1, phase: "role_guard", text_key: "k", output: { blocks: [] }, keep_findings: null, model: "m", input_tokens: 10, output_tokens: 20, cost_eur: 0.5, stop_reason: "tool_use" };
  assert.equal(readRoleGuardProgress(progress, "k")?.cost_eur, 0.5);
  assert.equal(readRoleGuardProgress(progress, "other"), null, "another text: start again");
  assert.equal(readRoleGuardProgress({ ...progress, phase: "keep_guard" }, "k"), null, "the keep-guard's progress is not ours");
  assert.equal(roleGuardProgressLabel(progress), "Pain Points oder Wunschergebnis fehlen – zweiter Versuch folgt");
  assert.equal(roleGuardProgressLabel({ blocks: [] }), null);
  assert.equal(roleGuardWaits({ remainingMs: 100_000, minMs: 150_000, resumed: false }), true);
  assert.equal(roleGuardWaits({ remainingMs: 100_000, minMs: 150_000, resumed: true }), false, "a resumed answer never waits twice");
  assert.equal(roleGuardWaits({ remainingMs: 200_000, minMs: 150_000, resumed: false }), false);
  console.log("role guard: ok");
}

// --- 6. the rerun (stubbed model) and the patch ----------------------------------------------------------

async function rerunTests() {
  const ctx = context({}, { outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput() } });
  const spec = contentStepSpec(CONTENT_STEP_SEO, ctx);
  const first = { blocks: [HERO, STEPS], title: "T", meta_description: "M" };
  const toJson = (blocks: ContentTextBlock[]) => ({ blocks: blocks.map((b) => ({ ...b, heading: b.heading ?? "" })), title: "T", meta_description: "M" });

  const users: string[] = [];
  const stub = (json: unknown) =>
    (async (input: { user: string }) => {
      users.push(input.user);
      return { json, usage: { inputTokens: 100, outputTokens: 50 }, model: "claude-test", stopReason: "tool_use" };
    }) as never;
  let billed = 0;
  const run = (callTool: never, opts: { missing?: ("pain_points" | "wunschergebnis")[]; keepItems?: ReturnType<typeof keptPassageItems>; output?: unknown } = {}) =>
    roleGuardRerun({
      spec, context: ctx, models: ["m"], timeoutMs: 1_000, output: opts.output ?? first, missing: opts.missing ?? ["pain_points", "wunschergebnis"],
      keepItems: opts.keepItems ?? [], fromScratch: true, onCall: async () => void billed++, callTool,
    });

  const good = await run(stub(toJson(FULL)));
  assert.deepEqual(good.missing, [], "the rerun brought both");
  assert.deepEqual((good.output as { blocks: ContentTextBlock[] }).blocks.map((b) => b.role), ["hero", "vertrauenselemente", "pain_points", "wunschergebnis", "ablauf"]);
  assert.ok(users[0]!.startsWith(spec.user) && users[0]!.includes("## Zweiter Versuch: Pain Points und Wunschergebnis fehlen"), "the note follows the step's prompt");
  assert.ok(users[0]!.includes(HORMOZI.hauptschmerz) && users[0]!.includes(HORMOZI.traumziel), "with what the Analyse found");

  const half = await run(stub(toJson([HERO, PAIN, STEPS])));
  assert.deepEqual(half.missing, ["wunschergebnis"], "one of two: kept, the other stays missing");
  const still = await run(stub(toJson([HERO, STEPS])));
  assert.equal(still.output, first, "no better: the first answer stands");
  assert.deepEqual(still.missing, ["pain_points", "wunschergebnis"]);
  const empty = await run(stub({ blocks: [] }));
  assert.equal(empty.output, first, "an empty answer is never taken");

  // A rerun that loses a kept passage (keep-guard) is not taken.
  const items = keptPassageItems([{ id: "p1", excerpt: "Klaviertransporte seit 1998.", topic: "Erfahrung", decision: "keep", reason: "" }]);
  const keeps = { blocks: [HERO, block("erfahrung", "<p>Klaviertransporte seit 1998.</p>", "Erfahrung", "beweis")], title: "T", meta_description: "M" };
  assert.deepEqual(checkKeptPassages(items, [], keeps.blocks, { fromScratch: true }).missing, []);
  const loses = await run(stub(toJson(FULL)), { keepItems: items, output: keeps });
  assert.equal(loses.output, keeps, "fewer missing roles but a kept passage lost: not taken");

  const failed = await run((async () => {
    throw new Error("überlastet");
  }) as never);
  assert.equal(failed.output, first, "a failed rerun leaves the first answer");
  assert.equal(failed.call, null);
  assert.equal(billed, 5, "every answered call is billed");

  // stepPatchFor: the role guard's points replace the earlier ones; the Faktencheck and GEO keep them.
  const seoDef = contentStepDefinition(CONTENT_STEP_SEO)!;
  const earlier = roleGuardFindings(["pain_points", "wunschergebnis"], "dem Schritt SEO");
  const missingWish = roleGuardFindings(["wunschergebnis"], "dem Schritt Hormozi");
  const hormozi = stepPatchFor(contentStepDefinition(CONTENT_STEP_HORMOZI)!, { blocks: [HERO, PAIN] }, { html: "", findings: [other, ...earlier], roleGuardFindings: missingWish });
  assert.deepEqual((hormozi.pagePatch.findings as ContentFinding[]).map((f) => f.title), ["Anderes", "Wunschergebnis fehlt"]);
  const clean = stepPatchFor(seoDef, { blocks: FULL }, { html: "", findings: [other, ...earlier], roleGuardFindings: [] });
  assert.deepEqual((clean.pagePatch.findings as ContentFinding[]).map((f) => f.title), ["Anderes"], "both there: the points go");
  const untouched = stepPatchFor(seoDef, { blocks: FULL }, { html: "", findings: [other] });
  assert.equal(untouched.pagePatch.findings, undefined, "Ratgeber, Über uns: findings as before");
  const faktencheck = stepPatchFor(contentStepDefinition(CONTENT_STEP_FAKTENCHECK)!, { findings: [], questions: [] }, { html: renderBlocksHtml([HERO, STEPS]), findings: [other, ...earlier] });
  assert.deepEqual((faktencheck.pagePatch.findings as ContentFinding[]).map((f) => f.title), ["Pain Points fehlen", "Wunschergebnis fehlt"], "the Faktencheck keeps them");
  const geo = stepPatchFor(contentStepDefinition(CONTENT_STEP_GEO)!, { blocks: [HERO, PAIN, STEPS] }, { html: "", findings: [other, ...earlier], roleGuardFindings: missingWish });
  assert.deepEqual((geo.pagePatch.findings as ContentFinding[]).map((f) => f.title), ["Wunschergebnis fehlt"], "GEO clears the Faktencheck's points, the role check counts anew");
  console.log("rerun and patch: ok");
}

// --- 7. the whole SEO step: check, rerun (also after a „partial“ tick), finding, skipped types --------------

const ORG = "11111111-1111-4111-8111-111111111111";
const PAGE_ID = "22222222-2222-4222-8222-222222222222";
const JOB_ID = "33333333-3333-4333-8333-333333333333";

const pageRow = (patch: Partial<ContentPageRow> = {}): ContentPageRow =>
  ({
    id: PAGE_ID, organisation_id: ORG, slug: "klaviertransport", name: "Klaviertransport", path: "/klaviertransport", level: 2, position: 0, source: "structure",
    source_url: null, crawled_at: null, main_keyword: null, page_role: "supporting", page_type: "unterseite", pillar_name: "Umzug",
    estimated_traffic: null, keywords: null, h1_options: [], user_questions: [], ki_prompt: null, internal_link_targets: [],
    state: "laeuft", step: 2, released: false, released_at: null, title: null, meta_description: null, html: "", markdown: "",
    findings: [], final_findings: [], unresolved: [], questions: [], notes: [], freshness: EMPTY_CONTENT_FRESHNESS, skip_steps: [], client_wishes: "", question_stop: { handled: [] },
    error: null, job_id: JOB_ID, cost_eur: 0, started_by: null, created_at: "2026-11-10T09:00:00Z", updated_at: "2026-11-10T09:00:00Z",
    ...patch,
  }) as ContentPageRow;

function stepDb(page: ContentPageRow) {
  return new FakeDb({
    organisations: [{ id: ORG, name: "Umzüge Muster" }],
    dt_content_settings: [{ organisation_id: ORG, anrede: "Sie", branche: "Umzug", tonalitaet: "sachlich", verbotene_woerter: [], avatar_agent_id: null, confirmed_by: null, confirmed_at: "2026-11-01T09:00:00Z", client_wishes: "" }],
    dt_workshop_corpus: [{ organisation_id: ORG, anbieter: { items: [{ key: "leistungen", label: "Leistungen & Schwerpunkte", current: "Klaviertransporte in Köln seit 1998. 250 Kilo kein Problem." }] } }],
    dt_content_pages: [page as unknown as Record<string, unknown>],
    dt_content_steps: [{ page_id: PAGE_ID, organisation_id: ORG, step: CONTENT_STEP_ANALYSE, name: "Analyse", status: "done", output: analyseOutput() }],
  });
}

const seoJson = (blocks: ContentTextBlock[]) => ({
  blocks: blocks.map((b) => ({ id: b.id, heading: b.heading ?? "", level: b.level, html: b.html, role: b.role ?? "sonstiges" })),
  title: "Klaviertransport Köln",
  meta_description: "Klaviertransport in Köln: sicher und versichert.",
});

const userText = (body: FakeRequestBody): string =>
  body.messages
    .map((m) => (typeof m.content === "string" ? m.content : (m.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n")))
    .join("\n");

async function pipelineTests(api: FakeAnthropicApi) {
  const steps = (db: FakeDb) => db.rows("dt_content_steps") as unknown as ContentStepRow[];
  const seoRow = (db: FakeDb) => steps(db).find((r) => r.step === CONTENT_STEP_SEO)!;
  const pageOf = (db: FakeDb) => db.rows("dt_content_pages")[0] as unknown as ContentPageRow;
  const replies = (...answers: ContentTextBlock[][]) => api.handle((_body, index) => toolReply("submit_seo_text", seoJson(answers[Math.min(index, answers.length - 1)]!)));

  // a) Too little time for the rerun: the first answer waits in the step row („partial“), the next tick reruns from it.
  {
    const db = stepDb(pageRow());
    api.seen.length = 0;
    replies([HERO, STEPS], [HERO, PAIN, WISH, STEPS]);
    const first = await runContentStep(db.service, pageRow(), steps(db), CONTENT_STEP_SEO, 100_000);
    assert.equal(first.partial, true, "too little time: partial");
    assert.equal(api.seen.length, 1, "one call so far");
    assert.equal(seoRow(db).status, "pending");
    assert.equal((seoRow(db).output as { phase?: string }).phase, "role_guard");
    assert.equal(pageOf(db).html, "", "nothing saved on the page yet");

    const second = await runContentStep(db.service, pageOf(db), steps(db), CONTENT_STEP_SEO, 200_000);
    assert.ok(!second.partial && !second.halted, "the next tick finishes the step");
    assert.equal(api.seen.length, 2, "only the rerun is paid; the first answer is not asked again");
    const note = userText(api.seen[1]!);
    assert.ok(note.includes("## Zweiter Versuch: Pain Points und Wunschergebnis fehlen") && note.includes("hormozi.hauptschmerz"), "the rerun carries the note");
    assert.equal(seoRow(db).status, "done");
    assert.ok(pageOf(db).html.includes('data-block-role="pain_points"') && pageOf(db).html.includes('data-block-role="wunschergebnis"'));
    assert.deepEqual(pageOf(db).findings.filter(isRoleGuardFinding), [], "both there: no open point");
  }

  // b) Enough time, the rerun still lacks the Wunschergebnis: an open point.
  {
    const db = stepDb(pageRow());
    api.seen.length = 0;
    replies([HERO, STEPS], [HERO, PAIN, STEPS]);
    const outcome = await runContentStep(db.service, pageRow(), steps(db), CONTENT_STEP_SEO, 200_000);
    assert.ok(!outcome.partial);
    assert.equal(api.seen.length, 2, "exactly one rerun");
    assert.deepEqual(pageOf(db).findings.filter(isRoleGuardFinding).map((f) => f.title), ["Wunschergebnis fehlt"]);
    assert.ok(pageOf(db).html.includes('data-block-role="pain_points"'), "the better rerun is saved");
  }

  // c) Both there at once: no rerun, no open point.
  {
    const db = stepDb(pageRow());
    api.seen.length = 0;
    replies([HERO, PAIN, WISH, STEPS]);
    await runContentStep(db.service, pageRow(), steps(db), CONTENT_STEP_SEO, 200_000);
    assert.equal(api.seen.length, 1, "no rerun");
    assert.deepEqual(pageOf(db).findings.filter(isRoleGuardFinding), []);
  }

  // d) Ratgeber and Über uns: never checked.
  for (const pageType of ["ratgeber", "ueber_uns"] as const) {
    const page = pageRow({ page_type: pageType });
    const db = stepDb(page);
    api.seen.length = 0;
    replies([HERO, STEPS]);
    const outcome = await runContentStep(db.service, page, steps(db), CONTENT_STEP_SEO, 100_000);
    assert.ok(!outcome.partial, `${pageType}: never waits for a rerun`);
    assert.equal(api.seen.length, 1, `${pageType}: no rerun`);
    assert.deepEqual(pageOf(db).findings.filter(isRoleGuardFinding), [], `${pageType}: no open point`);
  }
  console.log("SEO step with check, rerun, partial and finding: ok");
}

async function main() {
  listTests();
  renderTests();
  normaliseTests();
  carryTests();
  guardTests();
  await rerunTests();

  const api = await startFakeAnthropicApi();
  const env = { key: process.env[CONTENT_API_KEY_ENV], base: process.env.ANTHROPIC_BASE_URL };
  process.env[CONTENT_API_KEY_ENV] = "test";
  process.env.ANTHROPIC_BASE_URL = api.url;
  try {
    await pipelineTests(api);
  } finally {
    await api.close();
    if (env.key === undefined) delete process.env[CONTENT_API_KEY_ENV];
    else process.env[CONTENT_API_KEY_ENV] = env.key;
    if (env.base === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = env.base;
  }
  console.log("OK: content block role tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
