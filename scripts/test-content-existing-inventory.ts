/**
 * Texte, „Bestehender Text“: on pages with an existing text (crawl with live URL, Word upload) the
 * Analyse sorts every passage into keep / rewrite / drop; kept passages count as belegt, every
 * text step gets them („Übernommene Inhalte“) with a locked rule, and the keep-guard checks after
 * each text step that their numbers and names are still there. Pages without an existing text,
 * the standalone tools and older Analyse outputs read exactly as before. No network.
 * Run: npm run test:content-existing-inventory
 */
import assert from "node:assert/strict";

import { aktualitaetResearchPrompt, aktualitaetWriteSpec } from "../lib/dt/content/pipeline/aktualitaet";
import { setExistingInventoryDecisions } from "../lib/dt/content/pipeline/actions";
import {
  EXISTING_INVENTORY_LOCKED_RUNNING,
  EXISTING_INVENTORY_LOCKED_SEO,
  applyExistingInventoryDecisions,
  existingInventoryLockReason,
  normalizeExistingInventory,
  pageHasExistingText,
  readExistingInventory,
  reviewExistingInventory,
  type ExistingInventoryPassage,
} from "../lib/dt/content/pipeline/existing-inventory";
import {
  KEEP_GUARD_FINDING_TITLE,
  blocksPlainText,
  checkKeptPassages,
  keepGuardFindings,
  keepGuardMisses,
  keepGuardMissLine,
  keepGuardProgressLabel,
  keepGuardRetryNote,
  keptPassageItems,
  readKeepGuardProgress,
  withKeepGuardFindings,
} from "../lib/dt/content/pipeline/keep-guard";
import {
  ANALYSE_INVENTORY_MAX_TOKENS,
  ANALYSE_MAX_TOKENS,
  EXISTING_INVENTORY_RULE,
  KEPT_PASSAGES_FAKTENCHECK_RULE,
  KEPT_PASSAGES_HEADING,
  KEPT_PASSAGES_KEEP_RULE,
  KEPT_PASSAGES_SEO_RULE,
  contentStepSpec,
  keptPassagesBlock,
  normalizeAnalyse,
  pageBlock,
  type ContentPipelineContext,
} from "../lib/dt/content/pipeline/prompts";
import { brands, numbers } from "../lib/dt/content/pipeline/rephrase-guard";
import { keepGuardRerun } from "../lib/dt/content/pipeline/run-step";
import { stepPatchFor } from "../lib/dt/content/pipeline/step-patch";
import {
  CONTENT_STEP_AKTUALITAET,
  CONTENT_STEP_ANALYSE,
  CONTENT_STEP_FAKTENCHECK,
  CONTENT_STEP_GEO,
  CONTENT_STEP_HORMOZI,
  CONTENT_STEP_LEKTORAT,
  CONTENT_STEP_SEO,
  CONTENT_STEP_VERMENSCHLICHUNG,
  contentStepDefinition,
} from "../lib/dt/content/pipeline/steps";
import { renderBlocksHtml, type ContentTextBlock } from "../lib/dt/content/render";
import type { ContentPageRow } from "../lib/dt/content/store";
import { DEFAULT_CONTENT_TYPE_PROMPTS } from "../lib/dt/content/type-prompts";
import type { ContentFinding } from "../lib/dt/content/types";
import { FakeDb } from "./fake-supabase";

const LIVE_TEXT = [
  "Uhrenreparatur in Köln",
  "Seit 1998 reparieren wir Uhren von IWC, Omega und Rolex in unserer Werkstatt.",
  "Eine Revision kostet ab 1.500 € und dauert drei bis vier Wochen.",
  "Unsere Uhren heilen Rückenschmerzen.",
].join("\n\n");

const INVENTORY: ExistingInventoryPassage[] = [
  { id: "p1", excerpt: "Seit 1998 reparieren wir Uhren von IWC, Omega und Rolex in unserer Werkstatt.", topic: "Werkstatt", decision: "keep", reason: "Stimmt und passt." },
  { id: "p2", excerpt: "Eine Revision kostet ab 1.500 € und dauert drei bis vier Wochen.", topic: "Revisionspreis", decision: "keep", reason: "Steht so in den Fakten." },
  { id: "p3", excerpt: "Unsere Uhren heilen Rückenschmerzen.", topic: "Heilversprechen", decision: "drop", reason: "Heilversprechen ohne Beleg." },
  { id: "p4", excerpt: "Uhrenreparatur in Köln", topic: "Einleitung", decision: "rewrite", reason: "Das Thema bleibt, der Text wird neu." },
];

function analyseOutput(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    intent: { primary: "transaktional", modifiers: [] },
    main_keyword: "uhrenreparatur köln",
    secondary_keywords: [],
    fanout_questions: [],
    usable_facts: ["Revision ab 1.500 €."],
    missing_facts: [],
    assumptions: [],
    ...extra,
  };
}

function context(
  patch: Partial<ContentPipelineContext["page"]> = {},
  extra: Partial<ContentPipelineContext> = {},
): ContentPipelineContext {
  return {
    organisationName: "Uhrenwerkstatt Berg",
    page: {
      name: "Uhrenreparatur",
      path: "/uhrenreparatur",
      level: 1,
      url: "https://uhren-berg.de/uhrenreparatur",
      source: "crawl",
      page_role: null,
      page_type: "unterseite",
      pillar_name: null,
      estimated_traffic: null,
      keywords: null,
      h1_options: [],
      user_questions: [],
      ki_prompt: null,
      internal_link_targets: [],
      ...patch,
    },
    structureOutline: "",
    existingText: LIVE_TEXT,
    sections: [{ key: "unternehmen", label: "Unternehmen & Kern", current: "Uhrenwerkstatt Berg in Köln, Revision ab 1.500 €." }],
    settings: { anrede: "Sie", branche: "handwerk", tonalitaet: "sachlich", verbotene_woerter: [] },
    avatar: null,
    typePrompts: { ...DEFAULT_CONTENT_TYPE_PROMPTS },
    notes: [],
    outputs: {},
    blocks: [],
    title: null,
    metaDescription: null,
    ...extra,
  };
}

const withInventory = (patch: Partial<ContentPipelineContext["page"]> = {}, extra: Partial<ContentPipelineContext> = {}) =>
  context(patch, { outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput({ existing_inventory: INVENTORY }) }, ...extra });

const block = (id: string, html: string, heading: string | null = null, level: ContentTextBlock["level"] = 2): ContentTextBlock => ({ id, heading, level, html });

// --- the normaliser --------------------------------------------------------------------------------

{
  const raw = [
    { id: "p1", excerpt: "  Erste Passage.  ", topic: "Eins", decision: "keep", reason: "Gut." },
    { id: "p2", excerpt: "Zweite.", topic: "Zwei", decision: "behalten", reason: "Unbekannte Entscheidung." },
    { id: "p1", excerpt: "Doppelte id.", topic: "Drei", decision: "drop", reason: "x" },
    { excerpt: "Ohne id.", topic: "Vier", decision: "rewrite" },
    { id: "p5", excerpt: "", topic: "Leer", decision: "keep" },
    { id: "p3", excerpt: "x".repeat(700), topic: "Lang", decision: "keep", reason: "" },
    "kein Objekt",
  ];
  const out = normalizeExistingInventory(raw);
  assert.deepEqual(out.map((p) => p.id), ["p1", "p2", "p4", "p5", "p3"], "ids unique; a fresh one never takes an id a later passage brings (p3), a dropped one is free (p5)");
  assert.equal(out[0]!.excerpt, "Erste Passage.");
  assert.equal(out[1]!.decision, "keep", "an unknown decision becomes keep");
  assert.equal(out[2]!.decision, "drop");
  assert.equal(out[3]!.decision, "rewrite");
  assert.equal(out[3]!.reason, "");
  assert.equal(out[4]!.excerpt.length, 600, "the excerpt is cut at 600 characters");
  assert.ok(!out.some((p) => p.topic === "Leer"), "a passage without excerpt is left out");

  const many = normalizeExistingInventory(Array.from({ length: 40 }, (_, i) => ({ id: `p${i + 1}`, excerpt: `Passage ${i + 1}`, topic: "t", decision: "keep", reason: "r" })));
  assert.equal(many.length, 30, "at most 30 passages");
  assert.deepEqual(normalizeExistingInventory(null), []);
  assert.deepEqual(normalizeExistingInventory(normalizeExistingInventory(raw)), normalizeExistingInventory(raw), "idempotent");

  assert.equal(readExistingInventory({ main_keyword: "x" }), null, "an older Analyse has none");
  assert.deepEqual(readExistingInventory({ existing_inventory: [] }), []);
  console.log("normaliser: ok");
}

// --- normalizeAnalyse: only pages with an existing text get the field -----------------------------

{
  const json = analyseOutput({ existing_inventory: [{ id: "p1", excerpt: "Seit 1998.", topic: "Werkstatt", decision: "nope", reason: "" }] });
  const crawl = normalizeAnalyse(json, context());
  assert.deepEqual(crawl.existing_inventory, [{ id: "p1", excerpt: "Seit 1998.", topic: "Werkstatt", decision: "keep", reason: "" }]);
  assert.deepEqual(normalizeAnalyse(analyseOutput(), context()).existing_inventory, [], "omitted by the model: an empty list");
  assert.deepEqual(normalizeAnalyse(json, context({ source: "upload", url: null })).existing_inventory?.length, 1);
  for (const [label, ctx] of [
    ["structure", context({ source: "structure", url: null }, { existingText: null })],
    ["standalone", context({ source: "standalone", url: null })],
    ["crawl without text", context({}, { existingText: null })],
  ] as const) {
    assert.ok(!("existing_inventory" in normalizeAnalyse(json, ctx)), `${label}: no field, as before`);
  }
  assert.ok(pageHasExistingText({ source: "crawl", source_url: "https://x.de/a" }));
  assert.ok(pageHasExistingText({ source: "upload", source_url: null }));
  assert.ok(!pageHasExistingText({ source: "crawl", source_url: null }));
  assert.ok(!pageHasExistingText({ source: "structure", source_url: "https://x.de/a" }));
  console.log("normalizeAnalyse: ok");
}

// --- the Analyse prompt and tool -------------------------------------------------------------------

{
  for (const [label, ctx] of [
    ["crawl", context()],
    ["upload", context({ source: "upload", url: null })],
  ] as const) {
    const spec = contentStepSpec(CONTENT_STEP_ANALYSE, ctx);
    assert.ok(spec.system.includes("Der bisherige Text ist Quelle: Du inventarisierst ihn in existing_inventory."), `${label}: source sentence`);
    assert.ok(!spec.system.includes("Der bisherige Text ist nur Orientierung für Thema und Begriffe."), `${label}: old sentence gone`);
    assert.ok(spec.system.includes(EXISTING_INVENTORY_RULE), `${label}: inventory paragraph`);
    assert.ok(spec.system.includes("existing_inventory: Teile den bisherigen Text in inhaltliche Passagen (je Absatz, Liste oder Abschnitt, höchstens 30). id: p1, p2 … excerpt: der Wortlaut, höchstens 600 Zeichen."));
    assert.ok(spec.system.includes("Immer drop: Heil- oder Wirkversprechen ohne Beleg, Aussagen, die den Anbieterfakten widersprechen oder unter „Gesperrt“ stehen, Veraltetes, Themen einer anderen Seite. Im Zweifel keep."));
    const schema = spec.tool.input_schema as { properties: Record<string, { type: string; items?: { properties: Record<string, { enum?: string[] }> } }>; required: string[] };
    assert.equal(schema.properties.existing_inventory?.type, "array", `${label}: schema has the field`);
    assert.deepEqual(schema.properties.existing_inventory?.items?.properties.decision?.enum, ["keep", "rewrite", "drop"]);
    assert.ok(!schema.required.includes("existing_inventory"), `${label}: optional`);
    assert.equal(spec.maxTokens, ANALYSE_INVENTORY_MAX_TOKENS, `${label}: room for the passages`);
  }
  // A crawl page with an Excel briefing (keywords set): no keyword hint, but the inventory all the same.
  const briefed = contentStepSpec(CONTENT_STEP_ANALYSE, context({ keywords: { main: { text: "uhrenreparatur köln" }, secondary: [], source: "excel" } as never }));
  assert.ok(briefed.system.includes(EXISTING_INVENTORY_RULE));
  for (const [label, ctx] of [
    ["structure", context({ source: "structure", url: null }, { existingText: null })],
    ["standalone", context({ source: "standalone", url: null })],
    ["crawl without text", context({}, { existingText: null })],
  ] as const) {
    const spec = contentStepSpec(CONTENT_STEP_ANALYSE, ctx);
    assert.ok(!spec.system.includes("existing_inventory"), `${label}: no inventory`);
    assert.ok(!("existing_inventory" in (spec.tool.input_schema as { properties: object }).properties), `${label}: schema as before`);
    assert.equal(spec.maxTokens, ANALYSE_MAX_TOKENS);
  }
  const crawlNoText = contentStepSpec(CONTENT_STEP_ANALYSE, context({}, { existingText: null }));
  assert.ok(crawlNoText.system.includes("Der bisherige Text ist nur Orientierung für Thema und Begriffe."), "crawl page without text: as before");
  console.log("analyse prompt: ok");
}

// --- pageBlock: crawl, upload, standalone ---------------------------------------------------------

{
  const NEW_FACTS =
    "Fakten aus Passagen, die die Analyse mit keep markiert, gelten als belegt, außer sie widersprechen den Anbieterfakten oder stehen unter „Gesperrt“. Alles andere gilt nur, wenn es auch in den Anbieterfakten steht.";
  const OLD_FACTS = "Fakten daraus gelten nur, wenn sie auch in den Anbieterfakten stehen – sonst sind sie unbelegt.";

  const crawl = pageBlock(context());
  assert.ok(crawl.includes("## Bisheriger Text der Seite (Live-Website)\n"), "crawl heading without „nur zur Orientierung“");
  assert.ok(crawl.includes(NEW_FACTS));
  assert.ok(!crawl.includes("nur zur Orientierung") && !crawl.includes(OLD_FACTS));
  assert.ok(crawl.includes("Seit 1998 reparieren wir Uhren"));
  assert.equal(pageBlock(withInventory()), crawl, "with an inventory: the same wording");

  const upload = pageBlock(context({ source: "upload", url: null }));
  assert.ok(upload.includes("## Bisheriger Text der Seite (aus der hochgeladenen Word-Datei (Website noch nicht live))\n"));
  assert.ok(upload.includes(NEW_FACTS));
  assert.ok(!upload.includes("nur zur Orientierung"));

  const standalone = pageBlock(context({ source: "standalone", url: null }));
  assert.ok(standalone.includes("## Hochgeladenes Material (Briefing oder bisheriger Text, nur zur Orientierung)"), "standalone tools: as before");
  assert.ok(standalone.includes("sonst sind sie unbelegt und bekommen [BITTE PRÜFEN: …]"));
  assert.ok(!standalone.includes(NEW_FACTS));

  // An Analyse from before the inventory: everything as it was.
  const older = context({}, { outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput() } });
  const olderBlock = pageBlock(older);
  assert.ok(olderBlock.includes("## Bisheriger Text der Seite (Live-Website, nur zur Orientierung)"));
  assert.ok(olderBlock.includes(OLD_FACTS));
  const olderUpload = pageBlock(context({ source: "upload", url: null }, { outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput() } }));
  assert.ok(olderUpload.includes("; nur zur Orientierung)"));
  console.log("pageBlock: ok");
}

// --- keptPassagesBlock ---------------------------------------------------------------------------------

{
  const kept = keptPassagesBlock(withInventory());
  assert.equal(
    kept,
    [
      KEPT_PASSAGES_HEADING,
      "- [p1] Werkstatt: Seit 1998 reparieren wir Uhren von IWC, Omega und Rolex in unserer Werkstatt.",
      "- [p2] Revisionspreis: Eine Revision kostet ab 1.500 € und dauert drei bis vier Wochen.",
    ].join("\n"),
  );
  assert.equal(KEPT_PASSAGES_HEADING, "## Übernommene Inhalte der bisherigen Seite (müssen erhalten bleiben)");
  assert.equal(keptPassagesBlock(context()), "", "no Analyse yet");
  assert.equal(keptPassagesBlock(context({}, { outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput() } })), "", "older Analyse");
  const noneKept = INVENTORY.map((p) => ({ ...p, decision: "drop" as const }));
  assert.equal(keptPassagesBlock(context({}, { outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput({ existing_inventory: noneKept }) } })), "", "nothing kept");
  const multiline = keptPassagesBlock(
    context({}, { outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput({ existing_inventory: [{ id: "p9", excerpt: "Zeile eins\n\n- Zeile zwei", topic: "Liste", decision: "keep", reason: "" }] }) } }),
  );
  assert.ok(multiline.endsWith("- [p9] Liste: Zeile eins - Zeile zwei"), "one line per passage");
  console.log("keptPassagesBlock: ok");
}

// --- the steps' prompts: block and locked rule ---------------------------------------------------------

{
  const textBlocks = [block("hero", "", "Uhrenreparatur in Köln", 1), block("werkstatt", "<p>Seit 1998 reparieren wir Uhren von IWC.</p>", "Werkstatt")];
  const ctx = withInventory({}, { blocks: textBlocks });
  const rules: Array<[number, string]> = [
    [CONTENT_STEP_SEO, KEPT_PASSAGES_SEO_RULE],
    [CONTENT_STEP_FAKTENCHECK, KEPT_PASSAGES_FAKTENCHECK_RULE],
    [CONTENT_STEP_GEO, KEPT_PASSAGES_KEEP_RULE],
    [CONTENT_STEP_HORMOZI, KEPT_PASSAGES_KEEP_RULE],
    [CONTENT_STEP_VERMENSCHLICHUNG, KEPT_PASSAGES_KEEP_RULE],
    [CONTENT_STEP_LEKTORAT, KEPT_PASSAGES_KEEP_RULE],
  ];
  for (const [step, rule] of rules) {
    const spec = contentStepSpec(step, ctx);
    const name = contentStepDefinition(step)!.name;
    assert.ok(spec.user.includes(KEPT_PASSAGES_HEADING), `${name}: the block`);
    assert.ok(spec.user.includes("- [p2] Revisionspreis: Eine Revision kostet ab 1.500 €"), `${name}: kept passage`);
    assert.ok(!spec.user.includes("- [p3]"), `${name}: no drop passage in the block`);
    assert.ok(spec.system.includes(rule), `${name}: its locked rule`);
    for (const other of [KEPT_PASSAGES_SEO_RULE, KEPT_PASSAGES_FAKTENCHECK_RULE, KEPT_PASSAGES_KEEP_RULE].filter((r) => r !== rule)) {
      assert.ok(!spec.system.includes(other), `${name}: no other rule`);
    }
    // Without kept passages (older Analyse): neither block nor rule.
    const older = contentStepSpec(step, context({}, { blocks: textBlocks, outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput() } }));
    assert.ok(!older.user.includes(KEPT_PASSAGES_HEADING) && !older.system.includes("Übernommene Inhalte"), `${name}: as before without inventory`);
  }
  assert.ok(KEPT_PASSAGES_SEO_RULE.includes("Jede Passage unter „Übernommene Inhalte“ kommt mit allen Aussagen, Zahlen und Namen in einen passenden Abschnitt; die Formulierung darfst du anpassen. Passagen mit drop verwendest du nicht."));
  assert.ok(KEPT_PASSAGES_KEEP_RULE.includes("Aussagen, Zahlen und Namen aus „Übernommene Inhalte“ bleiben erhalten."));
  assert.ok(KEPT_PASSAGES_FAKTENCHECK_RULE.includes("Aussagen aus „Übernommene Inhalte“ sind belegt und kein Befund „unbelegt“."));

  // The rule is in code, not in the editable instruction: a saved SEO prompt does not drop it.
  const own = contentStepSpec(CONTENT_STEP_SEO, { ...ctx, stepPrompts: { seo: "Eigene SEO-Anweisung." } });
  assert.ok(own.system.startsWith("Eigene SEO-Anweisung.") && own.system.includes(KEPT_PASSAGES_SEO_RULE));

  // SEO's Analyse quote: kept passages without their wording (it stands in the block), drop passages whole.
  const seo = contentStepSpec(CONTENT_STEP_SEO, ctx);
  const analyseJson = seo.user.slice(seo.user.indexOf("## Analyse"), seo.user.indexOf(KEPT_PASSAGES_HEADING));
  assert.ok(analyseJson.includes('"decision": "drop"') && analyseJson.includes("Unsere Uhren heilen Rückenschmerzen."), "drop passage whole");
  assert.ok(!analyseJson.includes("Eine Revision kostet ab 1.500 €"), "kept wording only once");

  // Aktualitätsprüfung: the result call has block and rule, the web research neither.
  const research = { text: "Protokoll", sources: [], searches: 0, fetches: 0, claims: 0, search_limit_hit: false } as never;
  const write = aktualitaetWriteSpec(ctx, research);
  assert.ok(write.user.includes(KEPT_PASSAGES_HEADING) && write.system.includes(KEPT_PASSAGES_KEEP_RULE), "Aktualitätsprüfung result call");
  const look = aktualitaetResearchPrompt(ctx);
  assert.ok(!look.user.includes(KEPT_PASSAGES_HEADING) && !look.system.includes("Übernommene Inhalte"), "no kept passages in the web research");
  const olderWrite = aktualitaetWriteSpec(context({}, { blocks: textBlocks, outputs: { [CONTENT_STEP_ANALYSE]: analyseOutput() } }), research);
  assert.ok(!olderWrite.system.includes("Übernommene Inhalte"));
  console.log("step prompts: ok");
}

// --- keep-guard ----------------------------------------------------------------------------------------------

{
  // numbers() and brands() are the Watermark guard's, unchanged.
  assert.deepEqual(numbers("ab 1.500 € seit 1998 [BITTE PRÜFEN: 2024]"), ["1500", "1998"]);
  assert.deepEqual(brands("Uhren von IWC und das iPhone, nicht Köln"), ["IWC", "iPhone"]);

  const items = keptPassageItems(INVENTORY);
  assert.deepEqual(items, [
    { id: "p1", topic: "Werkstatt", numbers: ["1998"], names: ["IWC"] },
    { id: "p2", topic: "Revisionspreis", numbers: ["1500"], names: [] },
  ], "only keep passages, only what code can check");
  assert.deepEqual(
    keptPassageItems([{ id: "p7", excerpt: "1. Termin\n2. Abholung\nTel. 0511 / 554 785 85", topic: "Ablauf", decision: "keep", reason: "" }])[0]!.numbers,
    ["051155478585"],
    "list numbering is no number; a phone number counts as one",
  );

  const reworded = [
    block("hero", "", "Uhrenreparatur in Köln", 1),
    block("werkstatt", "<p>Unsere Werkstatt kümmert sich seit 1998 um Ihre Uhr – ob IWC, Omega oder Rolex.</p>", "Werkstatt mit Erfahrung"),
    block("preis", "<ul><li>Revision: ab 1500 €</li></ul>", "Preise"),
  ];
  assert.deepEqual(keepGuardMisses(items, reworded), [], "reworded with the same numbers and names: passes");

  const lostNumber = [
    block("hero", "", "Uhrenreparatur in Köln", 1),
    block("werkstatt", "<p>Seit 1998 reparieren wir Uhren von IWC.</p>", "Werkstatt"),
    block("preis", "<p>Eine Revision ist günstiger als gedacht.</p>", "Preise"),
  ];
  const miss = keepGuardMisses(items, lostNumber);
  assert.deepEqual(miss, [{ id: "p2", topic: "Revisionspreis", numbers: ["1500"], names: [] }], "a missing number is a violation");
  const lostName = keepGuardMisses(items, [block("a", "<p>Seit 1998 reparieren wir Uhren. Revision ab 1.500 €.</p>")]);
  assert.deepEqual(lostName, [{ id: "p1", topic: "Werkstatt", numbers: [], names: ["IWC"] }], "a missing name is a violation");
  assert.equal(blocksPlainText([block("x", "<p>A <strong>B</strong></p>", "Kopf")]), "Kopf A B");

  // SEO writes anew: everything missing counts. A later step answers for what it lost.
  assert.deepEqual(checkKeptPassages(items, [], lostNumber, { fromScratch: true }).lost, miss);
  const geo = checkKeptPassages(items, lostNumber, lostNumber, { fromScratch: false });
  assert.deepEqual([geo.missing, geo.lost], [miss, []], "already missing before: open point, no rerun");
  const later = checkKeptPassages(items, reworded, lostNumber, { fromScratch: false });
  assert.deepEqual(later.lost, miss, "lost by this step");

  assert.equal(keepGuardMissLine(miss), "Aus „Übernommene Inhalte“ fehlt: [p2] Zahl 1500");
  assert.equal(keepGuardMissLine([...miss, { id: "p1", topic: "", numbers: ["1998", "24"], names: ["IWC"] }]), "Aus „Übernommene Inhalte“ fehlt: [p2] Zahl 1500; [p1] Zahlen 1998, 24, Name „IWC“");
  const note = keepGuardRetryNote(miss, lostNumber);
  assert.ok(note.includes("Aus „Übernommene Inhalte“ fehlt: [p2] Zahl 1500.") && note.includes("[Abschnitt preis]"), "the note with the first attempt");
  assert.ok(!keepGuardRetryNote(miss, null).includes("[Abschnitt"), "Aktualitätsprüfung: no first attempt");

  const findings = keepGuardFindings(miss, "dem Schritt GEO");
  assert.deepEqual(findings, [
    {
      title: "Übernommener Inhalt fehlt (p2)",
      problem: "Die Analyse hat die Passage p2 („Revisionspreis“) des bisherigen Texts übernommen. Nach dem Schritt GEO fehlt im Text: Zahl 1500.",
      proposal: "Die fehlenden Angaben mit ihrer Aussage in einen passenden Abschnitt einbauen (Abschnitt ändern oder überarbeiten lassen) – oder so lassen, wenn sie nicht mehr gelten.",
      severity: "high",
      severity_label: "Wichtig",
      block_id: null,
    },
  ]);
  const other: ContentFinding = { title: "Anderes", problem: "x", proposal: "", severity: "low", severity_label: "Hinweis", block_id: null };
  assert.deepEqual(withKeepGuardFindings([other, ...findings], []), [other], "the latest check replaces the earlier points");

  const progress = { version: 1, phase: "keep_guard", text_key: "k", output: { blocks: [] }, model: "m", input_tokens: 10, output_tokens: 20, cost_eur: 0.5, stop_reason: "tool_use" };
  assert.equal(readKeepGuardProgress(progress, "k")?.cost_eur, 0.5);
  assert.equal(readKeepGuardProgress(progress, "other"), null, "another text: start again");
  assert.equal(readKeepGuardProgress({ blocks: [] }, "k"), null);
  assert.equal(keepGuardProgressLabel(progress), "übernommene Inhalte fehlen – zweiter Versuch folgt");
  assert.equal(keepGuardProgressLabel({ blocks: [] }), null);
  console.log("keep-guard: ok");
}

// --- the rerun (stubbed model) ---------------------------------------------------------------------------

async function rerunTests() {
  const ctx = withInventory();
  const spec = contentStepSpec(CONTENT_STEP_SEO, ctx);
  const items = keptPassageItems(INVENTORY);
  const first = { blocks: [block("hero", "", "Uhrenreparatur", 1), block("werkstatt", "<p>Seit 1998 reparieren wir Uhren von IWC.</p>", "Werkstatt")], title: null, meta_description: null };
  const check = checkKeptPassages(items, [], first.blocks, { fromScratch: true });
  assert.deepEqual(check.lost.map((m) => m.id), ["p2"]);
  const fixed = { blocks: [...first.blocks, block("preis", "<p>Eine Revision gibt es ab 1.500 €.</p>", "Preis")], title: "T", meta_description: "M" };

  const users: string[] = [];
  const stub = (json: unknown) =>
    (async (input: { user: string }) => {
      users.push(input.user);
      return { json, usage: { inputTokens: 100, outputTokens: 50 }, model: "claude-test", stopReason: "tool_use" };
    }) as never;
  let billed = 0;
  const run = (callTool: never) =>
    keepGuardRerun({ spec, context: ctx, models: ["m"], timeoutMs: 1_000, output: first, check, items, fromScratch: true, fromFirstAttempt: true, onCall: async () => void billed++, callTool });

  const good = await run(stub(fixed));
  assert.deepEqual(good.check.missing, [], "the rerun brought it back");
  assert.equal((good.output as { blocks: ContentTextBlock[] }).blocks.map((b) => b.id).join(","), "hero,vertrauenselemente,werkstatt,preis", "the retry's text is taken (with the trust bar after the hero)");
  assert.ok(users[0]!.startsWith(spec.user) && users[0]!.includes("Aus „Übernommene Inhalte“ fehlt: [p2] Zahl 1500."), "the note follows the step's prompt");
  assert.ok(users[0]!.includes("[Abschnitt werkstatt]"), "with the first attempt");

  const still = await run(stub(first));
  assert.deepEqual(still.check.missing.map((m) => m.id), ["p2"], "still missing: open point follows");
  const worse = await run(stub({ blocks: [block("hero", "", "Uhrenreparatur", 1), block("x", "<p>Nichts.</p>")] }));
  assert.equal(worse.output, first, "a rerun that loses more is not kept");
  const failed = await run((async () => {
    throw new Error("überlastet");
  }) as never);
  assert.equal(failed.output, first, "a failed rerun leaves the first answer");
  assert.equal(failed.call, null);
  assert.equal(billed, 3, "every answered call is billed");

  // stepPatchFor: the guard's points replace the earlier ones; the Faktencheck keeps them; other pages untouched.
  const seoDef = contentStepDefinition(CONTENT_STEP_SEO)!;
  const earlier = keepGuardFindings([{ id: "p1", topic: "Werkstatt", numbers: ["1998"], names: [] }], "dem Schritt SEO");
  const other: ContentFinding = { title: "Anderes", problem: "x", proposal: "", severity: "low", severity_label: "Hinweis", block_id: null };
  const now = keepGuardFindings(still.check.missing, "dem Schritt Hormozi");
  const hormozi = stepPatchFor(contentStepDefinition(CONTENT_STEP_HORMOZI)!, first, { html: "", findings: [other, ...earlier], keepGuardFindings: now });
  assert.deepEqual((hormozi.pagePatch.findings as ContentFinding[]).map((f) => f.title), ["Anderes", "Übernommener Inhalt fehlt (p2)"]);
  const clean = stepPatchFor(seoDef, fixed, { html: "", findings: [other, ...earlier], keepGuardFindings: [] });
  assert.deepEqual((clean.pagePatch.findings as ContentFinding[]).map((f) => f.title), ["Anderes"], "restored: the point goes");
  const untouched = stepPatchFor(seoDef, fixed, { html: "", findings: [other] });
  assert.equal(untouched.pagePatch.findings, undefined, "a page without kept passages: findings as before");
  const nothingNew = stepPatchFor(seoDef, fixed, { html: "", findings: [other], keepGuardFindings: [] });
  assert.equal(nothingNew.pagePatch.findings, undefined, "nothing to change: no findings patch");
  const faktencheck = stepPatchFor(
    contentStepDefinition(CONTENT_STEP_FAKTENCHECK)!,
    { findings: [], questions: [] },
    { html: renderBlocksHtml(fixed.blocks), findings: [other, ...earlier] },
  );
  assert.deepEqual((faktencheck.pagePatch.findings as ContentFinding[]).map((f) => f.title), ["Übernommener Inhalt fehlt (p1)"], "the Faktencheck keeps the guard's points");
  assert.ok(KEEP_GUARD_FINDING_TITLE === "Übernommener Inhalt fehlt");
  const akt = contentStepDefinition(CONTENT_STEP_AKTUALITAET)!;
  assert.ok(akt.writesText, "the Aktualitätsprüfung writes text and is guarded too");
  console.log("rerun and patch: ok");
}

// --- decisions in the page window: lock, review, route action -------------------------------------------------

async function decisionTests() {
  const analyseRow = (status: string, output: unknown) => ({ step: CONTENT_STEP_ANALYSE, status, output });
  assert.equal(existingInventoryLockReason({ state: "in_arbeit" }, [analyseRow("done", {})]), null, "SEO not run: editable");
  assert.equal(existingInventoryLockReason({ state: "in_arbeit" }, [{ step: CONTENT_STEP_SEO, status: "pending" }]), null);
  assert.equal(existingInventoryLockReason({ state: "in_arbeit" }, [{ step: CONTENT_STEP_SEO, status: "error" }]), null, "a failed SEO wrote nothing");
  assert.equal(existingInventoryLockReason({ state: "in_arbeit" }, [{ step: CONTENT_STEP_SEO, status: "done" }]), EXISTING_INVENTORY_LOCKED_SEO);
  assert.equal(existingInventoryLockReason({ state: "in_arbeit" }, [{ step: CONTENT_STEP_SEO, status: "skipped" }]), EXISTING_INVENTORY_LOCKED_SEO);
  assert.equal(existingInventoryLockReason({ state: "laeuft" }, []), EXISTING_INVENTORY_LOCKED_RUNNING);

  assert.equal(reviewExistingInventory({ state: "in_arbeit" }, [analyseRow("done", analyseOutput())]), null, "older Analyse: no section");
  assert.equal(reviewExistingInventory({ state: "in_arbeit" }, [analyseRow("pending", { existing_inventory: INVENTORY })]), null);
  assert.deepEqual(reviewExistingInventory({ state: "in_arbeit" }, [analyseRow("done", { existing_inventory: INVENTORY })]), { passages: INVENTORY, locked: null });

  const applied = applyExistingInventoryDecisions(INVENTORY, [{ id: "p3", decision: "keep" }, { id: "p1", decision: "keep" }, { id: "p99", decision: "drop" }]);
  assert.equal(applied.changed, 1);
  assert.deepEqual(applied.unknown, ["p99"]);
  assert.equal(applied.inventory.find((p) => p.id === "p3")!.decision, "keep");

  const PAGE = "page-1";
  const facts = { facts: [], gaps: [], conversations: 0 };
  const db = new FakeDb({
    dt_content_steps: [
      { page_id: PAGE, organisation_id: "org", step: CONTENT_STEP_ANALYSE, name: "Analyse", status: "done", output: analyseOutput({ existing_inventory: INVENTORY, page_facts: facts }) },
    ],
  });
  const page = { id: PAGE, organisation_id: "org", state: "in_arbeit" } as unknown as ContentPageRow;
  const ok = await setExistingInventoryDecisions(db.service, page, [{ id: "p3", decision: "rewrite" }]);
  assert.deepEqual(ok, { ok: true, jobId: null });
  const stored = db.rows("dt_content_steps")[0]!.output as Record<string, unknown>;
  assert.equal(readExistingInventory(stored)!.find((p) => p.id === "p3")!.decision, "rewrite");
  assert.deepEqual(stored.page_facts, facts, "the Faktenauszug stays in the row");
  assert.equal(stored.main_keyword, "uhrenreparatur köln");

  const unknown = await setExistingInventoryDecisions(db.service, page, [{ id: "p42", decision: "drop" }]);
  assert.deepEqual([unknown.ok, !unknown.ok && unknown.status], [false, 400]);
  const running = await setExistingInventoryDecisions(db.service, { ...page, state: "laeuft" } as ContentPageRow, [{ id: "p1", decision: "drop" }]);
  assert.deepEqual([running.ok, !running.ok && running.message], [false, EXISTING_INVENTORY_LOCKED_RUNNING]);
  db.rows("dt_content_steps").push({ page_id: PAGE, organisation_id: "org", step: CONTENT_STEP_SEO, name: "SEO", status: "done", output: {} });
  const afterSeo = await setExistingInventoryDecisions(db.service, page, [{ id: "p1", decision: "drop" }]);
  assert.deepEqual([afterSeo.ok, !afterSeo.ok && afterSeo.status], [false, 409]);
  assert.equal(readExistingInventory(db.rows("dt_content_steps")[0]!.output)!.find((p) => p.id === "p1")!.decision, "keep", "nothing changed after SEO");
  console.log("decisions: ok");
}

void (async () => {
  await rerunTests();
  await decisionTests();
  console.log("\ncontent existing inventory: all tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
