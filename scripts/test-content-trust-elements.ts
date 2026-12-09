/**
 * Texte, Vertrauenselemente: every page text gets the bar `[VERTRAUENSELEMENTE]` right after the
 * hero (block `vertrauenselemente`, role `vertrauenselemente`, no heading), placed by the code
 * after step 2 and put back after every later step; Watermark Entfernung, Aktualitätsprüfung,
 * „Abschnitt überarbeiten“ and „Antworten einarbeiten“ never change it. Headings that announce a
 * trust section become an open point. The Startseite shows the organisation's bullets in place of
 * the marker (export and page window), every other page keeps the marker. The bullets live in
 * `dt_content_settings.trust_elements`; without the migration Texte keeps running.
 * Model calls go to a local fake of the Messages API, the database is the in-memory fake. No network.
 * Run: npm run test:content-trust-elements
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import type { SupabaseClient } from "@supabase/supabase-js";

import { contentExportFile } from "../lib/dt/content/export";
import { EMPTY_CONTENT_FRESHNESS } from "../lib/dt/content/freshness";
import { CONTENT_API_KEY_ENV } from "../lib/dt/content/model-config";
import { aktualitaetSystemPrompt, normalizeAktualitaetOutput } from "../lib/dt/content/pipeline/aktualitaet";
import { normalizeAnswersOutput } from "../lib/dt/content/pipeline/answers";
import { TRUST_ELEMENTS_RULE, contentStepSpec, type ContentPipelineContext } from "../lib/dt/content/pipeline/prompts";
import { REPHRASE_SYSTEM, needsRephrase, planRephraseChunks, rephrasedBlocks } from "../lib/dt/content/pipeline/rephrase";
import { brands, numbers } from "../lib/dt/content/pipeline/rephrase-guard";
import { checkRevision } from "../lib/dt/content/pipeline/revise";
import { applyRevision, previewRevision } from "../lib/dt/content/pipeline/revise-actions";
import { runContentStep } from "../lib/dt/content/pipeline/run-step";
import { stepPatchFor } from "../lib/dt/content/pipeline/step-patch";
import {
  CONTENT_STEP_ANALYSE,
  CONTENT_STEP_GEO,
  CONTENT_STEP_HORMOZI,
  CONTENT_STEP_LEKTORAT,
  CONTENT_STEP_SEO,
  CONTENT_STEP_VERMENSCHLICHUNG,
  contentStepDefinition,
} from "../lib/dt/content/pipeline/steps";
import { CONTENT_MAX_BLOCKS, parseBlocksFromHtml, renderBlocksHtml, type ContentTextBlock } from "../lib/dt/content/render";
import { DEFAULT_CONTENT_STEP_PROMPTS } from "../lib/dt/content/step-prompts";
import type { ContentPageRow, ContentStepRow } from "../lib/dt/content/store";
import { DEFAULT_TEXTER_PROMPT } from "../lib/dt/content/texter-prompt";
import {
  TRUST_ELEMENTS_BLOCK_ID,
  TRUST_ELEMENTS_MARKER,
  TRUST_ELEMENTS_MAX,
  TRUST_ELEMENTS_MIGRATION_FILE,
  TRUST_ELEMENTS_NOT_REVISABLE,
  TRUST_HEADING_FINDING_TITLE,
  countTrustElements,
  exportTrustElementsHtml,
  isTrustHeadingFinding,
  keepTrustElementsBlock,
  looksLikeTrustHeading,
  parseTrustElements,
  placeTrustElementsBlock,
  previewTrustElementsHtml,
  readTrustElements,
  trustElementsBlock,
  trustHeadingFindings,
} from "../lib/dt/content/trust-elements";
import { loadContentTrustElements, saveContentTrustElements } from "../lib/dt/content/trust-elements-store";
import { DEFAULT_CONTENT_TYPE_PROMPTS } from "../lib/dt/content/type-prompts";
import type { ContentFinding } from "../lib/dt/content/types";
import { FakeDb } from "./fake-supabase";
import { startFakeAnthropicApi, toolReply, type FakeAnthropicApi } from "./support/fake-anthropic-api";

const block = (id: string, html: string, heading: string | null, level: ContentTextBlock["level"] = 2, role?: ContentTextBlock["role"]): ContentTextBlock => ({
  id,
  heading,
  level,
  html,
  ...(role ? { role } : {}),
});

const HERO = block("hero", "", "Umzug in Köln", 1, "hero");
const SUMMARY = block("zusammenfassung", "<p>Ihr Umzug, geplant und pünktlich.</p>", "Entspannt ins neue Zuhause", 2, "zusammenfassung");
const PAIN = block("sorgen", "<p>Kisten, Termine, Halteverbot: Ein Umzug frisst Wochen.</p>", "Wenn der Umzug über den Kopf wächst", 2, "pain_points");
const STEPS = block("ablauf", "<p>Besichtigung, Festpreis, Umzugstag.</p>", "So läuft Ihr Umzug ab", 2, "ablauf");
const BAR = trustElementsBlock();
const ids = (blocks: readonly ContentTextBlock[]) => blocks.map((b) => b.id).join(",");

function context(patch: Partial<ContentPipelineContext["page"]> = {}, extra: Partial<ContentPipelineContext> = {}): ContentPipelineContext {
  return {
    organisationName: "Umzüge Muster",
    page: {
      name: "Umzug Köln", path: "/umzug-koeln", level: 2, url: null, source: "structure", page_role: "supporting", page_type: "unterseite",
      pillar_name: "Umzug", estimated_traffic: null, keywords: null, h1_options: [], user_questions: [], ki_prompt: null, internal_link_targets: [],
      ...patch,
    },
    structureOutline: "",
    existingText: null,
    sections: [{ key: "leistungen", label: "Leistungen & Schwerpunkte", current: "Umzüge in Köln seit 1998, Festpreis vor Auftrag." }],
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

const toJson = (blocks: readonly ContentTextBlock[]) => ({
  blocks: blocks.map((b) => ({ id: b.id, heading: b.heading ?? "", level: b.level, html: b.html, role: b.role ?? "sonstiges" })),
  title: "Umzug Köln",
  meta_description: "Umzug in Köln zum Festpreis.",
  final_findings: [],
});

// --- 1. the list in the settings ------------------------------------------------------------------

function listTests() {
  assert.deepEqual(parseTrustElements("- Festpreis\n• Seit 1998\n\n1. 4,9 Sterne\nfestpreis\n  Meisterbetrieb  "), ["Festpreis", "Seit 1998", "4,9 Sterne", "Meisterbetrieb"], "bullets, numbering, empty lines and repeats out");
  const many = Array.from({ length: 15 }, (_, i) => `Punkt ${i + 1}`).join("\n");
  assert.equal(parseTrustElements(many).length, TRUST_ELEMENTS_MAX, "at most 12");
  assert.equal(countTrustElements(many), 15, "the route sees the real count and refuses");
  assert.equal(parseTrustElements("x".repeat(500))[0]!.length, 160, "one bullet is short");
  assert.deepEqual(readTrustElements(["Festpreis", 3, "", "Festpreis", "Seit 1998"]), ["Festpreis", "Seit 1998"]);
  assert.deepEqual(readTrustElements(null), []);
  console.log("settings list: ok");
}

// --- 2. the block: inserted after step 2, kept by every later step ----------------------------------

function placementTests() {
  assert.deepEqual(BAR, { id: "vertrauenselemente", heading: null, level: 2, html: "<p>[VERTRAUENSELEMENTE]</p>", role: "vertrauenselemente" });
  assert.equal(ids(placeTrustElementsBlock([HERO, SUMMARY, PAIN])), "hero,zusammenfassung,vertrauenselemente,sorgen", "after the hero: H1 and Hero-Überschrift");
  const legacyHero = block("hero", "", "[HERO – wird von Hormozi gefuellt]", 2);
  const h1 = block("intro", "", "Umzug in Köln", 1);
  assert.equal(ids(placeTrustElementsBlock([h1, legacyHero, PAIN])), "intro,hero,vertrauenselemente,sorgen", "older recipe: after the hero slot");
  assert.equal(ids(placeTrustElementsBlock([HERO, PAIN])), "hero,vertrauenselemente,sorgen", "no Hero-Überschrift: right after the H1");
  assert.equal(ids(placeTrustElementsBlock([h1, PAIN])), "intro,vertrauenselemente,sorgen", "no hero at all: after the H1");
  assert.deepEqual(placeTrustElementsBlock([]), []);

  // Whatever a model did with it, exactly one bar comes back, as the code writes it.
  const moved = [HERO, SUMMARY, PAIN, { ...BAR, html: "<p>[VERTRAUENSELEMENTE] Seit 1998!</p>", heading: "Darum wir" }, STEPS];
  const placed = placeTrustElementsBlock(moved);
  assert.equal(ids(placed), "hero,zusammenfassung,vertrauenselemente,sorgen,ablauf");
  assert.deepEqual(placed[2], BAR, "heading, text and role back to the code's");
  const copied = placeTrustElementsBlock([HERO, SUMMARY, block("trust2", "<p>[VERTRAUENSELEMENTE]</p>", null), block("x", "<p>Text.</p><p>[VERTRAUENSELEMENTE]</p>", "X")]);
  assert.equal(ids(copied), "hero,zusammenfassung,vertrauenselemente,x", "a copy under another id goes, a stray marker too");
  assert.equal(copied[3]!.html, "<p>Text.</p>");
  assert.equal(placed.filter((b) => b.html.includes(TRUST_ELEMENTS_MARKER)).length, 1);
  const full = Array.from({ length: CONTENT_MAX_BLOCKS }, (_, i) => block(`b${i}`, "<p>x</p>", `B${i}`));
  assert.equal(placeTrustElementsBlock(full).length, CONTENT_MAX_BLOCKS, "the block limit is never exceeded");

  assert.equal(ids(keepTrustElementsBlock([HERO, SUMMARY, PAIN], [HERO, SUMMARY, BAR, PAIN])), "hero,zusammenfassung,vertrauenselemente,sorgen", "dropped: back after the hero");
  assert.equal(ids(keepTrustElementsBlock([HERO, SUMMARY, PAIN], [HERO, SUMMARY, PAIN])), "hero,zusammenfassung,sorgen", "a page started before the bar existed stays as it is");

  // Through the steps' own normalisers (contentStepSpec): SEO inserts, every later step keeps.
  const analyse = { [CONTENT_STEP_ANALYSE]: { intent: { primary: "transaktional", modifiers: [] }, main_keyword: "umzug köln", secondary_keywords: [], fanout_questions: [], usable_facts: [], missing_facts: [], assumptions: [] } };
  const seoCtx = context({}, { outputs: analyse });
  const seo = contentStepSpec(CONTENT_STEP_SEO, seoCtx).normalize(toJson([HERO, SUMMARY, PAIN, STEPS]), seoCtx) as { blocks: ContentTextBlock[] };
  assert.equal(ids(seo.blocks), "hero,zusammenfassung,vertrauenselemente,sorgen,ablauf", "SEO: the code inserts the bar");
  assert.equal(seo.blocks[2]!.role, "vertrauenselemente");
  const later = context({}, { outputs: analyse, blocks: seo.blocks });
  for (const step of [CONTENT_STEP_GEO, CONTENT_STEP_HORMOZI, CONTENT_STEP_VERMENSCHLICHUNG, CONTENT_STEP_LEKTORAT]) {
    const spec = contentStepSpec(step, later);
    const dropped = spec.normalize(toJson([HERO, SUMMARY, PAIN, STEPS]), later) as { blocks: ContentTextBlock[] };
    assert.equal(ids(dropped.blocks), "hero,zusammenfassung,vertrauenselemente,sorgen,ablauf", `step ${step}: dropped → back`);
    const rewritten = spec.normalize(toJson([HERO, SUMMARY, PAIN, { ...BAR, heading: "Warum wir", html: "<ul><li>Seit 1998</li></ul>", role: "leistung" }, STEPS]), later) as { blocks: ContentTextBlock[] };
    assert.deepEqual(rewritten.blocks.find((b) => b.id === TRUST_ELEMENTS_BLOCK_ID), BAR, `step ${step}: rewritten → the code's again`);
    assert.ok(`${spec.system}\n${spec.user}`.includes(TRUST_ELEMENTS_RULE), `step ${step}: the fixed rule`);
  }
  assert.ok(`${contentStepSpec(CONTENT_STEP_SEO, seoCtx).system}`.includes(TRUST_ELEMENTS_RULE), "SEO: the fixed rule");
  assert.ok(aktualitaetSystemPrompt(later).includes(TRUST_ELEMENTS_RULE), "Aktualitätsprüfung: the fixed rule");
  assert.ok(TRUST_ELEMENTS_RULE.includes("keinen eigenen Abschnitt") && TRUST_ELEMENTS_RULE.includes("höchstens einmal kurz"));

  // The editable prompts are untouched: the rule is code only.
  for (const text of [...Object.values(DEFAULT_CONTENT_STEP_PROMPTS), DEFAULT_TEXTER_PROMPT, ...Object.values(DEFAULT_CONTENT_TYPE_PROMPTS)]) {
    assert.ok(!String(text).includes(TRUST_ELEMENTS_MARKER), "no editable default mentions the marker");
  }
  console.log("placement after step 2 and in every later step: ok");
}

// --- 3. Aktualitätsprüfung, Watermark, revise, answers ------------------------------------------------

async function keepTests() {
  const text = [HERO, SUMMARY, BAR, PAIN, STEPS];

  // Aktualitätsprüfung: the bar is protected like the hero; its text comes from the input.
  const ctx = context({}, { blocks: text });
  const out = normalizeAktualitaetOutput(
    {
      blocks: text.map((b) => (b.id === TRUST_ELEMENTS_BLOCK_ID ? { ...b, html: "<p>Seit 2026 Festpreis</p>" } : b)),
      checked: [],
      updates: [{ block_id: TRUST_ELEMENTS_BLOCK_ID, old_text: "[VERTRAUENSELEMENTE]", new_text: "Seit 2026", reason: "x", source_url: "https://www.gesetze-im-internet.de/geg/" }],
      questions: [],
      outdated_sections: [],
    },
    ctx,
    { sources: [{ url: "https://www.gesetze-im-internet.de/geg/", title: "GEG" }], searches: 1, fetches: 0, claims: 1, search_limit_hit: false },
  );
  assert.deepEqual(out.blocks.find((b) => b.id === TRUST_ELEMENTS_BLOCK_ID), BAR, "the Aktualitätsprüfung never changes the bar");

  // Watermark Entfernung: skipped like the hero placeholder; the guards know the marker.
  assert.equal(needsRephrase(BAR), false);
  assert.ok(!planRephraseChunks(text).flat().some((b) => b.id === TRUST_ELEMENTS_BLOCK_ID), "never sent to Grok");
  assert.deepEqual(rephrasedBlocks(text, { sorgen: "<p>Neu.</p>" })[2], BAR);
  assert.deepEqual(brands(`Text ${TRUST_ELEMENTS_MARKER} IWC`), ["IWC"], "the marker is no brand name");
  assert.deepEqual(numbers(TRUST_ELEMENTS_MARKER), []);
  assert.ok(REPHRASE_SYSTEM.includes(TRUST_ELEMENTS_MARKER), "Grok keeps the marker");

  // „Abschnitt überarbeiten“: a revision that drops the marker is refused; the bar itself cannot be revised.
  const withMarker = block("mix", `<p>Text.</p><p>${TRUST_ELEMENTS_MARKER}</p>`, "Mix");
  const dropped = checkRevision({ block: { id: "mix", heading: "Mix", level: 2, html: "<p>Anderer Text.</p>" } }, withMarker, { instruction: "Kürzer" }, "");
  assert.ok(!dropped.ok && dropped.reasons.some((r) => r.includes(TRUST_ELEMENTS_MARKER)));
  const page = { state: "braucht_sie", html: renderBlocksHtml(text), findings: [], final_findings: [], unresolved: [], notes: [], released: false } as unknown as ContentPageRow;
  const refused = await previewRevision({} as SupabaseClient, page, [], { block_id: TRUST_ELEMENTS_BLOCK_ID, instruction: "Mehr Text" }, null);
  assert.deepEqual(refused, { ok: false, status: 422, message: TRUST_ELEMENTS_NOT_REVISABLE });
  const refusedApply = await applyRevision({} as SupabaseClient, page, {
    block_id: TRUST_ELEMENTS_BLOCK_ID,
    before: { heading: null, html: BAR.html },
    after: { heading: null, html: "<p>Seit 1998</p>" },
    instruction: "x",
  });
  assert.deepEqual(refusedApply, { ok: false, status: 422, message: TRUST_ELEMENTS_NOT_REVISABLE });

  // „Antworten einarbeiten“ (question stop): only target Abschnitte change, the bar stays.
  const preis = block("preis", "<p>Ein Umzug kostet [BITTE PRÜFEN: Preis].</p>", "Preis", 2, "leistung");
  const answered = normalizeAnswersOutput(
    { blocks: [{ ...BAR, html: "<p>weg</p>" }, { id: "preis", heading: "Preis", level: 2, html: "<p>Ein Umzug kostet 390 €.</p>" }] },
    { blocks: [HERO, BAR, preis], targets: new Map([["preis", [{ placeholder: "[BITTE PRÜFEN: Preis]", action: "answer", answer: "390 €", question: "Preis?" } as never]]]) },
  );
  assert.deepEqual(answered.blocks[1], BAR);
  assert.deepEqual(parseBlocksFromHtml(renderBlocksHtml(answered.blocks))[1], BAR, "stored and read back with its role");
  console.log("Aktualitätsprüfung, Watermark, revise and answers keep it: ok");
}

// --- 4. the code check: no section of its own ----------------------------------------------------------

function headingTests() {
  for (const heading of ["Warum Umzüge Muster?", "Warum wir", "Warum Sie mit uns umziehen sollten", "Darum lohnt sich ein Fachbetrieb", "Ihre Vorteile auf einen Blick", "Unsere Vorteile", "Vertrauen durch Erfahrung", "Darauf können Sie vertrauen"]) {
    assert.equal(looksLikeTrustHeading(heading), true, heading);
  }
  for (const heading of ["Warum ist ein Klaviertransport teurer als ein Umzug?", "So läuft Ihr Umzug ab", "Vorteile einer Wärmepumpe", "Was kostet ein Umzug?", null, ""]) {
    assert.equal(looksLikeTrustHeading(heading), false, String(heading));
  }
  const why = block("warum", "<p>Seit 1998, Festpreis, 4,9 Sterne.</p>", "Warum Umzüge Muster?", 2, "beweis");
  const findings = trustHeadingFindings([HERO, SUMMARY, BAR, PAIN, why]);
  assert.deepEqual(findings.map((f) => [f.title, f.block_id]), [[TRUST_HEADING_FINDING_TITLE, "warum"]]);
  assert.ok(findings[0]!.problem.includes("„Warum Umzüge Muster?“") && findings[0]!.problem.includes(TRUST_ELEMENTS_MARKER));
  assert.deepEqual(trustHeadingFindings([{ ...BAR, heading: "Vertrauen" }]), [], "the bar itself is never reported");
  assert.deepEqual(trustHeadingFindings([block("h", "", "Vertrauen Sie uns", 1)]), [], "the H1 is not a section");

  // After step 2 (and every later text step) the open point follows the text; the text is never rewritten.
  const other: ContentFinding = { title: "Anderes", problem: "x", proposal: "", severity: "low", severity_label: "Hinweis", block_id: null };
  const seo = stepPatchFor(contentStepDefinition(CONTENT_STEP_SEO)!, { blocks: [HERO, SUMMARY, BAR, PAIN, why] }, { html: "", findings: [other] });
  assert.deepEqual((seo.pagePatch.findings as ContentFinding[]).map((f) => f.title), ["Anderes", TRUST_HEADING_FINDING_TITLE]);
  assert.ok(String(seo.pagePatch.html).includes("<h2>Warum Umzüge Muster?</h2>"), "no auto-rewrite");
  const geo = stepPatchFor(contentStepDefinition(CONTENT_STEP_GEO)!, { blocks: [HERO, SUMMARY, BAR, PAIN, why] }, { html: "", findings: seo.pagePatch.findings as ContentFinding[] });
  assert.deepEqual((geo.pagePatch.findings as ContentFinding[]).filter(isTrustHeadingFinding).length, 1, "GEO clears the old points; the check reports it again");
  const fixed = stepPatchFor(contentStepDefinition(CONTENT_STEP_HORMOZI)!, { blocks: [HERO, SUMMARY, BAR, PAIN] }, { html: "", findings: geo.pagePatch.findings as ContentFinding[] });
  assert.deepEqual((fixed.pagePatch.findings as ContentFinding[]).filter(isTrustHeadingFinding), [], "the heading is gone: so is the point");
  const kept = stepPatchFor(contentStepDefinition(CONTENT_STEP_HORMOZI)!, { blocks: [HERO, SUMMARY, BAR, PAIN, why] }, { html: "", findings: [], question_stop: { kept: [{ title: TRUST_HEADING_FINDING_TITLE, problem: findings[0]!.problem }] as never } });
  assert.deepEqual(((kept.pagePatch.findings as ContentFinding[] | undefined) ?? []).filter(isTrustHeadingFinding), [], "„So lassen“: it does not come back");
  console.log("trust heading check: ok");
}

// --- 5. output: Startseite list, other pages marker / grey box --------------------------------------------

function outputTests() {
  const html = renderBlocksHtml([HERO, SUMMARY, BAR, PAIN]);
  const items = ["Festpreis vor Auftrag", "Seit 1998 in Köln", "<script>alert(1)</script>"];
  const start = exportTrustElementsHtml(html, { pageType: "startseite", items });
  assert.ok(!start.includes(TRUST_ELEMENTS_MARKER), "Startseite: the marker is replaced");
  assert.ok(start.includes("<li>Festpreis vor Auftrag</li>") && start.includes("<li>&lt;script&gt;alert(1)&lt;/script&gt;</li>"), "as an escaped list");
  const source = (h: string) => ({ slug: "start", title: "Start", metaDescription: null, html: h });
  assert.match(contentExportFile("txt", source(start), { levelLabels: true }).body, /- Festpreis vor Auftrag\n+- Seit 1998 in Köln/);
  assert.match(contentExportFile("md", source(start)).body, /- Festpreis vor Auftrag/);
  assert.ok(contentExportFile("html", source(start)).body.includes("<li>Seit 1998 in Köln</li>"));
  assert.ok(!contentExportFile("html", source(start)).body.includes("data-block-role"), "still no roles in the export");
  assert.equal(exportTrustElementsHtml(html, { pageType: "unterseite", items }), html, "other pages: the marker stays for the web team");
  assert.equal(exportTrustElementsHtml(html, { pageType: "startseite", items: [] }), html, "Startseite without bullets: the marker stays");
  assert.equal(exportTrustElementsHtml(html, { pageType: "startseite", items: null }), html, "no column yet: the marker stays");
  assert.ok(contentExportFile("txt", source(html)).body.includes(TRUST_ELEMENTS_MARKER));

  const previewStart = previewTrustElementsHtml(html, { pageType: "startseite", items });
  assert.ok(previewStart.includes("<li>Seit 1998 in Köln</li>") && !previewStart.includes(TRUST_ELEMENTS_MARKER), "page window, Startseite: the list");
  const previewEmpty = previewTrustElementsHtml(html, { pageType: "startseite", items: [] });
  assert.ok(previewEmpty.includes("Vertrauenselemente (Leiste)") && previewEmpty.includes("Vertrauenselemente in den Einstellungen eintragen"), "Startseite without bullets: the box asks for them");
  const previewOther = previewTrustElementsHtml(html, { pageType: "hauptseite", items });
  assert.ok(previewOther.includes('<div class="dt-trust-box"><strong>Vertrauenselemente (Leiste)</strong></div>'), "other pages: the grey box");
  assert.ok(!previewOther.includes("<li>"), "other pages never show the bullets");
  assert.equal(previewTrustElementsHtml(renderBlocksHtml([HERO, PAIN]), { pageType: "startseite", items }), renderBlocksHtml([HERO, PAIN]), "older texts without the bar: unchanged");
  console.log("output (export and page window): ok");
}

// --- 6. the column: with and without the migration ------------------------------------------------------

const ORG = "11111111-1111-4111-8111-111111111111";

/** A client whose every call answers with `error` (the column is missing). */
function failingService(error: { code: string; message: string }): SupabaseClient {
  const chain: Record<string, unknown> = {};
  const result = Promise.resolve({ data: null, error });
  for (const name of ["select", "eq", "update"]) chain[name] = () => chain;
  chain.maybeSingle = () => result;
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => result.then(resolve, reject);
  return { from: () => chain } as unknown as SupabaseClient;
}

async function storeTests() {
  const db = new FakeDb({ dt_content_settings: [{ organisation_id: ORG, anrede: "Sie", branche: "Umzug", trust_elements: ["Festpreis", "Seit 1998"] }] });
  assert.deepEqual(await loadContentTrustElements(db.service, ORG), { available: true, items: ["Festpreis", "Seit 1998"], message: null });
  assert.deepEqual(await saveContentTrustElements(db.service, ORG, ["Meisterbetrieb"]), { ok: true });
  assert.deepEqual(db.rows("dt_content_settings")[0]!.trust_elements, ["Meisterbetrieb"]);
  const empty = new FakeDb({ dt_content_settings: [] });
  assert.deepEqual(await loadContentTrustElements(empty.service, ORG), { available: true, items: [], message: null });
  const unconfirmed = await saveContentTrustElements(empty.service, ORG, ["x"]);
  assert.ok(!unconfirmed.ok && unconfirmed.status === 409 && unconfirmed.error.includes("Einstellungen für Texte bestätigen"));

  const missingRead = await loadContentTrustElements(failingService({ code: "42703", message: "column dt_content_settings.trust_elements does not exist" }), ORG);
  assert.equal(missingRead.available, false);
  assert.ok(missingRead.message!.startsWith("Die Datenbank ist noch nicht auf dem neuesten Stand") && missingRead.message!.includes(TRUST_ELEMENTS_MIGRATION_FILE));
  const missingWrite = await saveContentTrustElements(failingService({ code: "PGRST204", message: "Could not find the 'trust_elements' column of 'dt_content_settings' in the schema cache" }), ORG, ["x"]);
  assert.ok(!missingWrite.ok && missingWrite.status === 409 && missingWrite.error.includes(TRUST_ELEMENTS_MIGRATION_FILE));
  const other = await saveContentTrustElements(failingService({ code: "XX000", message: "internal secret detail" }), ORG, ["x"]);
  assert.ok(!other.ok && other.status === 500 && !other.error.includes("secret"), "a generic message, never the database's");
  await assert.rejects(loadContentTrustElements(failingService({ code: "XX000", message: "internal secret detail" }), ORG), /Vertrauenselemente konnten nicht geladen werden/);

  // The migration: idempotent, on the existing settings table (RLS is on since 20261006).
  assert.ok(existsSync(TRUST_ELEMENTS_MIGRATION_FILE), "the migration file exists");
  const sql = readFileSync(TRUST_ELEMENTS_MIGRATION_FILE, "utf8");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS trust_elements text\[\] NOT NULL DEFAULT '\{\}'::text\[\]/);
  assert.match(sql, /EXCEPTION WHEN duplicate_object THEN NULL/);
  assert.match(sql, /cardinality\(trust_elements\) <= 12/);
  console.log("column with and without the migration: ok");
}

// --- 7. a real SEO and GEO step (fake model, fake database) -------------------------------------------------

const PAGE_ID = "22222222-2222-4222-8222-222222222222";
const JOB_ID = "33333333-3333-4333-8333-333333333333";

const pageRow = (patch: Partial<ContentPageRow> = {}): ContentPageRow =>
  ({
    id: PAGE_ID, organisation_id: ORG, slug: "umzug-koeln", name: "Umzug Köln", path: "/umzug-koeln", level: 2, position: 0, source: "structure",
    source_url: null, crawled_at: null, main_keyword: null, page_role: "supporting", page_type: "unterseite", pillar_name: "Umzug",
    estimated_traffic: null, keywords: null, h1_options: [], user_questions: [], ki_prompt: null, internal_link_targets: [],
    state: "laeuft", step: 2, released: false, released_at: null, title: null, meta_description: null, html: "", markdown: "",
    findings: [], final_findings: [], unresolved: [], questions: [], notes: [], freshness: EMPTY_CONTENT_FRESHNESS, skip_steps: [], client_wishes: "", question_stop: { handled: [] },
    error: null, job_id: JOB_ID, cost_eur: 0, started_by: null, created_at: "2026-11-10T09:00:00Z", updated_at: "2026-11-10T09:00:00Z",
    ...patch,
  }) as ContentPageRow;

async function pipelineTests(api: FakeAnthropicApi) {
  const why = block("warum", "<p>Seit 1998 in Köln.</p>", "Warum wir?", 2, "beweis");
  const wish = block("ziel", "<p>Am Abend steht alles.</p>", "Ankommen ohne Stress", 2, "wunschergebnis");
  const db = new FakeDb({
    organisations: [{ id: ORG, name: "Umzüge Muster" }],
    dt_content_settings: [{ organisation_id: ORG, anrede: "Sie", branche: "Umzug", tonalitaet: "sachlich", verbotene_woerter: [], avatar_agent_id: null, confirmed_by: null, confirmed_at: "2026-11-01T09:00:00Z", client_wishes: "" }],
    dt_workshop_corpus: [{ organisation_id: ORG, anbieter: { items: [{ key: "leistungen", label: "Leistungen & Schwerpunkte", current: "Umzüge in Köln seit 1998." }] } }],
    dt_content_pages: [pageRow() as unknown as Record<string, unknown>],
    dt_content_steps: [
      { page_id: PAGE_ID, organisation_id: ORG, step: CONTENT_STEP_ANALYSE, name: "Analyse", status: "done", output: { intent: { primary: "transaktional", modifiers: [] }, main_keyword: "umzug köln", secondary_keywords: [], fanout_questions: [], usable_facts: [], missing_facts: [], assumptions: [] } },
    ],
  });
  const steps = () => db.rows("dt_content_steps") as unknown as ContentStepRow[];
  const pageOf = () => db.rows("dt_content_pages")[0] as unknown as ContentPageRow;

  api.handle(() => toolReply("submit_seo_text", toJson([HERO, SUMMARY, PAIN, wish, why])));
  await runContentStep(db.service, pageRow(), steps(), CONTENT_STEP_SEO, 200_000);
  const afterSeo = parseBlocksFromHtml(pageOf().html);
  assert.equal(ids(afterSeo), "hero,zusammenfassung,vertrauenselemente,sorgen,ziel,warum", "step 2: the bar right after the hero, stored");
  assert.ok(pageOf().html.includes('<section data-block-id="vertrauenselemente" data-block-role="vertrauenselemente">\n<p>[VERTRAUENSELEMENTE]</p></section>'));
  assert.deepEqual(pageOf().findings.filter(isTrustHeadingFinding).map((f) => f.block_id), ["warum"], "the trust heading is an open point");

  // GEO drops the bar and moves its marker into another Abschnitt: the code puts it back.
  db.rows("dt_content_pages")[0]!.step = CONTENT_STEP_GEO;
  api.handle(() => toolReply("submit_geo_text", toJson([HERO, SUMMARY, { ...PAIN, html: `${PAIN.html}<p>${TRUST_ELEMENTS_MARKER}</p>` }, wish])));
  await runContentStep(db.service, pageOf(), steps(), CONTENT_STEP_GEO, 200_000);
  const afterGeo = parseBlocksFromHtml(pageOf().html);
  assert.equal(ids(afterGeo), "hero,zusammenfassung,vertrauenselemente,sorgen,ziel", "GEO: back after the hero, once");
  assert.equal(afterGeo.find((b) => b.id === "sorgen")!.html, PAIN.html, "the stray marker is gone");
  assert.deepEqual(pageOf().findings.filter(isTrustHeadingFinding), [], "GEO removed the heading: the point goes");
  console.log("SEO and GEO steps: ok");
}

async function main() {
  listTests();
  placementTests();
  await keepTests();
  headingTests();
  outputTests();
  await storeTests();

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
  console.log("OK: content trust elements tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
