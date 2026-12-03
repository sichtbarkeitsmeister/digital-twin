/**
 * Tests for the content pipeline's pure parts: mapping, rendering, presentation,
 * state → actions, model config and pricing. Run: npm run test:content-mapping
 */
import assert from "node:assert/strict";

import {
  anbieterFromWorkshop,
  avatarFromAgent,
  CONTENT_TONALITAETEN,
  CONTENT_WORDS_MAX,
  brancheRuleGroup,
  cleanBranche,
  cleanTextSettings,
  contentTonalitaetText,
  filledWorkshopSections,
  fragebogenSections,
  mergeAnbieterSections,
  mergeContentAnbieter,
  parseWordFile,
  parseWordList,
  sectionsForSuggestion,
  suggestTextSettings,
  type ContentFragebogenFact,
  type WorkshopAnbieterSection,
} from "../lib/dt/content/mapping";
import {
  cleanCrawledTitle,
  isRedirectedCrawlPage,
  pageNameFromCrawl,
  planCrawlContentPages,
  sameContentPath,
  type CrawledSitePage,
} from "../lib/dt/content/crawl-pages";
import {
  describeRunningPage,
  interruptedStepMessage,
  judgeContentJob,
  type ContentJobState,
} from "../lib/dt/content/job-state";
import {
  approveContentStep,
  deleteContentPage,
  editContentBlock,
  resetContentPage,
  resetContentTool,
  stopContentRun,
} from "../lib/dt/content/pipeline/actions";
import { briefingToStructureText, parseContentStructureWorkbook } from "../lib/dt/content/excel-structure";
import { CONTENT_PAGE_TYPE_LABELS } from "../lib/dt/content/page-types";
import { CONTENT_JOB_GONE_MESSAGE, planContentPageRepairs } from "../lib/dt/content/pipeline/health";
import { describeAnbieterSources, describeSeiten, readinessFromLocal } from "../lib/dt/content/route-helpers";
import {
  CONTENT_API_KEY_ENV,
  CONTENT_MODEL_ENV,
  CONTENT_MODEL_SETTING_KEYS,
  DEFAULT_CONTENT_MODEL,
  resolveContentApiKey,
  resolveContentModels,
} from "../lib/dt/content/model-config";
import { loadContentModelConfig } from "../lib/dt/content/model-config-db";
import { normalizeFindings, normalizeQuestions } from "../lib/dt/content/pipeline/prompts";
import {
  CONTENT_STEP_ENDABNAHME,
  CONTENT_STEP_HORMOZI,
  CONTENT_STEP_LEKTORAT,
  CONTENT_STEPS,
  nextContentStep,
} from "../lib/dt/content/pipeline/steps";
import { EMPTY_CONTENT_FRESHNESS } from "../lib/dt/content/freshness";
import { JOB_LOCK_TTL_MS, JOB_WORKER_BUDGET_MS, shouldClaimAnotherJob, stepBudgetMs } from "../lib/jobs/schedule";
import {
  EMPTY_CONTENT_PAGE_FILTER,
  anyContentPageRunning,
  contentActionLabel,
  contentStateMeta,
  countContentPagesByState,
  approveNeedsConfirm,
  currentContentProblems,
  describeEmptyContentFilter,
  extractContentBlocks,
  filterContentPages,
  isContentPageFilterActive,
  normalizeSearchText,
} from "../lib/dt/content/presentation";
import { estimateCostEur, priceForModel } from "../lib/dt/content/pricing";
import {
  htmlToMarkdown,
  htmlToPlainText,
  normalizeBlocks,
  parseBlocksFromHtml,
  renderBlocksHtml,
  replaceBlockText,
  sanitizeBlockHtml,
  slugify,
} from "../lib/dt/content/render";
import {
  applyContentBriefingUpdates,
  applyStoredContentBriefing,
  buildOverview,
  buildReview,
  canEditContentPageType,
  contentBriefingToStore,
  contentStructurePlanResult,
  createMissingContentPages,
  flattenStructure,
  loadContentStructurePlan,
  pageActions,
  pageSummary,
  rerunStepFor,
  syncContentPagesFromCrawl,
  syncContentPagesFromStructure,
  type ContentPageRow,
  type ContentStepRow,
} from "../lib/dt/content/store";
import { normalizeAnbieterItems } from "../lib/dt/transcripts/workshop-model";
import type { ContentPageState } from "../lib/dt/content/types";

/** Workshop sections as `dt_workshop_corpus.anbieter` holds them (11 of 13 filled). */
const DEMO_WORKSHOP_ANBIETER: WorkshopAnbieterSection[] = [
  {
    key: "unternehmen",
    label: "Unternehmen & Kern",
    current:
      "Einfach Entrümpelung ist ein Familienbetrieb aus Düsseldorf mit 14 Mitarbeitenden. Kern ist die Räumung von Wohnungen, Häusern und Kellern zum Festpreis.",
  },
  { key: "gruendung", label: "Gründungsgeschichte", current: "2012 von Markus Brandt gegründet." },
  { key: "leistungen", label: "Leistungen & Schwerpunkte", current: "Haushaltsauflösung, Kellerentrümpelung, Gewerbe." },
  { key: "ablauf", label: "Ablauf & Mitwirkung", current: "Kostenlose Besichtigung, Festpreis innerhalb von 24 Stunden." },
  { key: "alleinstellung", label: "Alleinstellung", current: "Verbindlicher Festpreis ohne Nachforderungen." },
  { key: "wettbewerb", label: "Wettbewerb", current: "" },
  { key: "team", label: "Team & Partner", current: "Feste Teams, keine Subunternehmer." },
  { key: "werte", label: "Werte & Haltung", current: "Respekt vor der Lebensgeschichte in jeder Wohnung." },
  { key: "beweise", label: "Beweise & Erfolge", current: "Über 1.800 Aufträge laut Inhaber. 4,9 Sterne bei Google." },
  {
    key: "sprache",
    label: "Sprache & Ton",
    current:
      "Kunden werden gesiezt, auch in Social Media. Der Ton soll ruhig, ehrlich und bodenständig klingen, nie flapsig. Wörter wie „Schrott“, „Ramsch“ oder „Messie“ sollen nicht vorkommen.",
  },
  { key: "preis", label: "Preis & Positionierung", current: "Mittleres Preissegment, Festpreis nach Besichtigung." },
  { key: "kanaele", label: "Anfragen & Kanäle", current: "Die meisten Anfragen kommen per Telefon und WhatsApp." },
  { key: "ziele", label: "Ziele & Weiterentwicklung", current: "" },
];

const sections = (texts: Record<string, string>): WorkshopAnbieterSection[] =>
  normalizeAnbieterItems([]).map((item) => ({
    key: item.key,
    label: item.label,
    current: texts[item.key] ?? "",
  }));

// --- anbieterFromWorkshop -------------------------------------------------------------------
assert.equal(DEMO_WORKSHOP_ANBIETER.length, normalizeAnbieterItems([]).length, "fixture has all 13 sections");
assert.deepEqual(
  DEMO_WORKSHOP_ANBIETER.map((s) => s.key),
  normalizeAnbieterItems([]).map((s) => s.key),
  "fixture keys follow ANBIETER_POINTS",
);
assert.equal(filledWorkshopSections(DEMO_WORKSHOP_ANBIETER), 11);

const anbieter = anbieterFromWorkshop(DEMO_WORKSHOP_ANBIETER, { organisationName: "  Einfach Entrümpelung " });
assert.equal(anbieter.name, "Einfach Entrümpelung");
assert.match(anbieter.unternehmen!, /^Einfach Entrümpelung ist ein Familienbetrieb/);
assert.match(anbieter.leistungen!, /Haushaltsauflösung/);
assert.match(anbieter.sprache!, /gesiezt/);
assert.equal("wettbewerb" in anbieter, false, "empty sections are left out");
assert.equal("ziele" in anbieter, false);
assert.equal(Object.keys(anbieter).length, 12, "name + 11 filled sections");

const guarded = anbieterFromWorkshop(
  [
    { key: "name", label: "x", current: "überschreibt nicht" },
    { key: "branche", label: "x", current: "auch nicht" },
    { key: "Böse Taste", label: "x", current: "ungültiger Schlüssel" },
    { key: "werte", label: "Werte", current: "  Ehrlich. " },
    { key: "werte", label: "Werte", current: "Pünktlich." },
  ],
  { organisationName: "Muster GmbH" },
);
assert.deepEqual(guarded, { name: "Muster GmbH", werte: "Ehrlich.\n\nPünktlich." });
assert.deepEqual(anbieterFromWorkshop([], { organisationName: "" }), { name: "" });

// --- suggestTextSettings: heuristics over "sprache" and "unternehmen" ------------------------
const demo = suggestTextSettings(DEMO_WORKSHOP_ANBIETER);
assert.equal(demo.settings.anrede, "Sie");
assert.equal(demo.reasons.anrede, "„gesiezt“ in „Sprache & Ton“");
assert.equal(demo.settings.branche, "Handwerk & Dienstleistung", "keyword signals pre-fill the group label");
assert.equal(demo.reasons.branche, "„Entrümpelung“ in „Unternehmen & Kern“", "trade words are a finding, not a silent default");
assert.deepEqual(demo.unclear, []);
assert.equal(demo.settings.tonalitaet, "herzlich", "ehrlich + bodenständig beat the single ruhig");
assert.equal(demo.reasons.tonalitaet, "„ehrlich“, „bodenständig“ in „Sprache & Ton“");
assert.deepEqual(demo.settings.verbotene_woerter, ["Schrott", "Ramsch", "Messie"]);

// --- tone options: distinct, complete, and the heuristic lands on each of them --------------
assert.equal(new Set(CONTENT_TONALITAETEN.map((t) => t.key)).size, CONTENT_TONALITAETEN.length);
assert.equal(new Set(CONTENT_TONALITAETEN.map((t) => t.label)).size, CONTENT_TONALITAETEN.length);
for (const tone of CONTENT_TONALITAETEN) {
  assert.ok(tone.text.length > 40 && tone.short.length > 10, `${tone.key}: has texts`);
  assert.match(contentTonalitaetText(tone.key), new RegExp(`^${tone.label.replace(/[&]/g, "&")}: `));
}
const toneCases: Array<[string, string]> = [
  ["Bitte nüchtern und fachlich, keine Werbesprache.", "sachlich"],
  ["Seriös, kompetent, Vertrauen aufbauen.", "serioes"],
  ["Warm und nahbar, wie der Betrieb nebenan.", "herzlich"],
  ["Kurz, klar, auf den Punkt. Keine Floskeln.", "direkt"],
  ["Gern locker und mit Humor, ein Augenzwinkern darf sein.", "locker"],
  ["Behutsam und respektvoll, die Kunden sind in einer schweren Lage.", "einfuehlsam"],
  ["Hochwertig und exklusiv, wir sprechen anspruchsvolle Kunden an.", "premium"],
  ["Lebendig, motivierend, mit Begeisterung für den Sport.", "energisch"],
];
for (const [text, expected] of toneCases) {
  assert.equal(suggestTextSettings(sections({ sprache: text })).settings.tonalitaet, expected, text);
}
assert.equal(
  suggestTextSettings(sections({ sprache: "Bitte nicht locker und ohne Humor. Lieber sachlich." })).settings.tonalitaet,
  "sachlich",
  "negated words do not score",
);
assert.equal(
  suggestTextSettings(sections({ sprache: "Kunden mögen das Wort „locker“ nicht. Ruhig und respektvoll." })).settings.tonalitaet,
  "einfuehlsam",
  "quoted words do not score",
);

const du = suggestTextSettings(
  sections({ sprache: "Wir duzen unsere Kunden. Locker und witzig, wie unter Nachbarn. Bitte nie „Sie“ oder „Kunde“ schreiben." }),
);
assert.equal(du.settings.anrede, "Du");
assert.equal(du.settings.tonalitaet, "locker");
assert.deepEqual(du.settings.verbotene_woerter, ["Kunde"], "Du/Sie are never forbidden words");

const looseDu = suggestTextSettings(sections({ sprache: "Anrede immer mit du, auch in E-Mails." }));
assert.equal(looseDu.settings.anrede, "Du");

const both = suggestTextSettings(sections({ sprache: "Früher wurde geduzt, inzwischen wird gesiezt." }));
assert.equal(both.settings.anrede, "Sie", "conflicting hints fall back to Sie");
assert.equal(both.reasons.anrede, undefined);

const law = suggestTextSettings(sections({ unternehmen: "Kanzlei Weber & Partner, Fachanwälte für Arbeitsrecht in Köln." }));
assert.equal(law.settings.branche, "Rechtsanwalt & Kanzlei");
assert.equal(law.reasons.branche, "„Kanzlei“ in „Unternehmen & Kern“");
assert.equal(suggestTextSettings(sections({ unternehmen: "Rechtsanwältin Dr. Kaya" })).settings.branche, "Rechtsanwalt & Kanzlei");

const doctor = suggestTextSettings(sections({ unternehmen: "Zahnarztpraxis Dr. Lenz in Essen, 3 Behandlungsräume." }));
assert.equal(doctor.settings.branche, "Arzt & Praxis");
assert.equal(suggestTextSettings(sections({ unternehmen: "Physiotherapie-Praxis am Markt" })).settings.branche, "Arzt & Praxis");
assert.equal(suggestTextSettings(sections({ unternehmen: "Hausärztin mit eigener Praxis" })).settings.branche, "Arzt & Praxis");
assert.equal(
  suggestTextSettings(sections({ unternehmen: "Malerbetrieb. In der Praxis zeigt sich: Kunden wollen Festpreise." })).settings.branche,
  "Handwerk & Dienstleistung",
  "the idiom „in der Praxis“ is not a medical practice",
);
assert.equal(suggestTextSettings(sections({ unternehmen: "Notarztdienst-Zulieferer" })).settings.branche, "Arzt & Praxis");

const empty = suggestTextSettings(sections({}));
assert.deepEqual(empty.settings, { anrede: "Sie", branche: "", tonalitaet: "herzlich", verbotene_woerter: [] }, "no signal → the field stays empty for the specialist");
assert.deepEqual(empty.unclear, ["branche"], "no signal at all → the person has to pick");
assert.match(empty.reasons.branche ?? "", /^Branche unklar – in den Anbieterfakten steht nichts zur Branche/);
assert.deepEqual(Object.keys(empty.reasons), ["branche"]);

// Branche: every client section counts, specific words beat generic trade vocabulary, ties are flagged.
const mixed = suggestTextSettings(sections({ unternehmen: "Kanzlei am Markt. Unser Betrieb versteht sich als Dienstleister." }));
assert.deepEqual(mixed.unclear, ["branche"]);
assert.equal(mixed.settings.branche, "", "on a tie the field stays empty");
assert.equal(
  mixed.reasons.branche,
  "Branche unklar – „Kanzlei“ (Unternehmen & Kern) spricht für Rechtsanwalt & Kanzlei, „Betrieb“ (Unternehmen & Kern) für Handwerk & Dienstleistung. Bitte eintragen.",
);
const clearLaw = suggestTextSettings(sections({ unternehmen: "Kanzlei am Markt für unsere Mandanten.", kanaele: "Kunden rufen meist an." }));
assert.equal(clearLaw.settings.branche, "Rechtsanwalt & Kanzlei");
assert.deepEqual(clearLaw.unclear, [], "a lead of two points is a finding despite a generic hit elsewhere");
const fromOtherSection = suggestTextSettings(sections({ unternehmen: "Wir sind ein kleines Team in Essen.", leistungen: "Physiotherapie für Patienten nach Sportverletzungen." }));
assert.equal(fromOtherSection.settings.branche, "Arzt & Praxis");
assert.equal(fromOtherSection.reasons.branche, "„Physiotherapie“ in „Leistungen & Schwerpunkte“", "not only „unternehmen“ is read");
const facts2: ContentFragebogenFact[] = [
  { label: "Wen behandeln Sie?", stepTitle: "Leistungen", value: "Patienten mit Rückenschmerzen, Physiotherapie und Reha." },
];
const fromFragebogen = suggestTextSettings(sectionsForSuggestion(sections({ unternehmen: "Wir sind ein kleines Team in Essen." }), facts2));
assert.equal(fromFragebogen.settings.branche, "Arzt & Praxis", "Fragebogen answers count even when the workshop has an unternehmen text");
assert.equal(fromFragebogen.reasons.branche, "„Patienten“ in „Anbieter-Fragebogen“");
assert.equal(suggestTextSettings(sections({ unternehmen: "Kanzlei Weber" })).settings.tonalitaet, "serioes", "branch default");
assert.equal(suggestTextSettings(sections({ unternehmen: "Zahnarztpraxis" })).settings.tonalitaet, "einfuehlsam", "branch default");
assert.deepEqual(suggestTextSettings([]).settings, empty.settings);

// --- settings input and merge -----------------------------------------------------------------
assert.deepEqual(parseWordList(" Schrott, „Ramsch“;\n billig ,schrott,, "), ["Schrott", "Ramsch", "billig"]);
assert.deepEqual(
  cleanTextSettings({ anrede: "Du", branche: "  Zahnarzt-Praxis  ", tonalitaet: "egal" as never, verbotene_woerter: [" a ", "A", ""] }),
  { anrede: "Du", branche: "Zahnarzt-Praxis", tonalitaet: "einfuehlsam", verbotene_woerter: ["a"] },
  "free text stays; an unknown tone falls back to the default of the branch's rule group",
);

// Branche as free text: an outright answer wins, legacy keys become labels, the rule group follows the text.
const answered = suggestTextSettings(
  sectionsForSuggestion(sections({ unternehmen: "Wir sind ein Team von zwölf Leuten." }), [
    { label: "In welcher Branche sind Sie tätig?", stepTitle: "Unternehmen", value: " Steuerberatung " },
  ]),
);
assert.equal(answered.settings.branche, "Steuerberatung", "the Fragebogen answer is taken as typed");
assert.equal(answered.reasons.branche, "Antwort „Steuerberatung“ in „Anbieter-Fragebogen“");
assert.deepEqual(answered.unclear, []);
assert.equal(answered.settings.tonalitaet, "serioes", "the tone default follows the rule group of the answer");
assert.equal(
  suggestTextSettings(sections({ unternehmen: "Familienbetrieb seit 1980.\nBranche: Dachdeckerei" })).settings.branche,
  "Dachdeckerei",
  "a „Branche:“ line in a workshop section counts too",
);
assert.equal(suggestTextSettings(sections({ unternehmen: "Die Branche: hart umkämpft?" })).settings.branche, "", "a question is no answer");
assert.deepEqual(
  ["Zahnarztpraxis", "Physiotherapie", "Pflegedienst", "Rechtsanwalt & Kanzlei", "Steuerberatung", "Notariat", "Umzugsunternehmen", "Gebäudepflege", "IT-Beratung", "arzt", "handwerk", ""].map(brancheRuleGroup),
  ["arzt", "arzt", "arzt", "rechtsanwalt", "rechtsanwalt", "rechtsanwalt", "handwerk", "handwerk", "handwerk", "arzt", "handwerk", "handwerk"],
  "the Branchenregel group is read from the text",
);
assert.equal(cleanBranche("handwerk"), "Handwerk & Dienstleistung", "rows from before the migration show their label");
assert.equal(cleanBranche("  „Zahnarzt-Praxis“. "), "Zahnarzt-Praxis");
assert.equal(cleanBranche("x".repeat(100)).length, 80);
assert.deepEqual(
  parseWordFile("\uFEFFSchrott\r\n- Ramsch\n\n  billig, aber gut \nschrott\n„Messie“\n"),
  ["Schrott", "Ramsch", "billig, aber gut", "Messie"],
  "one word per line, bullets and quotes stripped, a comma inside a line stays",
);
assert.equal(parseWordFile(Array.from({ length: 250 }, (_, i) => `w${i}`).join("\n")).length, CONTENT_WORDS_MAX);

const merged = mergeContentAnbieter(
  { ...anbieter, anrede: "aus Text", tonalitaet: "aus Text" } as typeof anbieter,
  { anrede: "Sie", branche: "handwerk", tonalitaet: "direkt", verbotene_woerter: ["Schrott"] },
);
assert.equal(merged.name, "Einfach Entrümpelung");
assert.equal(merged.unternehmen, anbieter.unternehmen);
assert.equal(merged.anrede, "Sie", "confirmed settings win");
assert.equal(merged.tonalitaet, contentTonalitaetText("direkt"));
assert.match(merged.tonalitaet, /^Direkt & unkompliziert: Kurz und klar\./, "the service receives the full tone text");
assert.deepEqual(merged.verbotene_woerter, ["Schrott"]);
assert.equal(merged.branche, "Handwerk & Dienstleistung", "a legacy key is sent as its label");

// --- avatarFromAgent ------------------------------------------------------------------------
const avatar = avatarFromAgent({
  name: "  Petra ",
  role: "Erbin, 58",
  prompt_template: "Du bist Petra …",
  avatar_data: { emoji: "👩", disg: "S", name: "alter Name" },
});
assert.deepEqual(avatar, {
  emoji: "👩",
  disg: "S",
  name: "Petra",
  role: "Erbin, 58",
  beschreibung: "Du bist Petra …",
});
assert.deepEqual(avatarFromAgent({ name: "X", role: null, prompt_template: null, avatar_data: [] }), {
  name: "X",
  role: "",
  beschreibung: "",
});

// An avatar on the global DigitalTwin prompt (survey, transcript, Avatar-Plan): its text is in
// prompt_append, prompt_template only holds the stub. The chat-only blocks stay out.
const globalAvatar = avatarFromAgent({
  name: "Julia Berg",
  role: "Hausverwalterin",
  prompt_template: "Avatar: Julia Berg",
  uses_global_prompt: true,
  prompt_append: [
    "## ANKER: GLOBALER DIGITALTWIN-PROMPT",
    "Dieser Text ist nur der avatar-spezifische Teil.",
    "---",
    "## ANREDE",
    "Im Gespräch mit deinem Gesprächspartner duzt du ganz normal.",
    "---",
    "## GESPRÄCHSKANAL: TELEFONAT",
    "Du rufst an.",
    "---",
    "## WER DU BIST",
    "Du bist Julia Berg, {{alter}} Jahre alt.",
    "---",
    "## DEINE SPRACHE",
    "- Wörter: Treppenhaus, Termin",
  ].join("\n"),
  avatar_data: { alter: 52, source: "transcript" },
});
assert.equal(globalAvatar.beschreibung, "## WER DU BIST\nDu bist Julia Berg, 52 Jahre alt.\n\n## DEINE SPRACHE\n- Wörter: Treppenhaus, Termin");
assert.equal(globalAvatar.source, "transcript");
assert.equal(
  avatarFromAgent({ name: "X", prompt_template: "Avatar: X", prompt_append: null, uses_global_prompt: true }).beschreibung,
  "",
  "a stub is no description",
);
// Older avatars go on right below the anchor's three lines, without a heading of their own.
assert.equal(
  avatarFromAgent({
    name: "Sergej",
    prompt_template: "Avatar: Sergej",
    uses_global_prompt: true,
    prompt_append: [
      "## ANKER: GLOBALER DIGITALTWIN-PROMPT",
      "Dieser Text ist nur der avatar-spezifische Teil (Persönlichkeit, Situation, Sprachstil).",
      "Die verbindlichen Regeln stehen im globalen DigitalTwin-Prompt.",
      "Bei Widerspruch gilt der globale Prompt — nicht dieser Avatar-Teil.",
      "",
      "Ich heiße Sergej.",
      "",
      "**Situation:** Mein Vater hat ein Haus in Hannover.",
    ].join("\n"),
  }).beschreibung,
  "Ich heiße Sergej.\n\n**Situation:** Mein Vater hat ein Haus in Hannover.",
);
// Legacy prompts with `#` headings: a chat-only `##` block ends at the next `#` heading.
assert.equal(
  avatarFromAgent({
    name: "Uwe",
    role: "Bauherr",
    uses_global_prompt: false,
    prompt_template: "## AKTUELLES DATUM\nHeute ist {{current_date}}.\n\nDu bist {{name}}, {{rolle_kurz}}.\n\n# ROLLENDEFINITION\nDu bist {{name}}, {{rolle_kurz}}, und baust ein Haus.",
  }).beschreibung,
  "# ROLLENDEFINITION\nDu bist Uwe, Bauherr, und baust ein Haus.",
);
assert.equal(
  avatarFromAgent({ name: "X", prompt_template: "Avatar-spezifischer Teil in den zusätzlichen Anweisungen.", prompt_append: "Du bist X.", uses_global_prompt: true }).beschreibung,
  "Du bist X.",
);

// An avatar with its own prompt: prompt_template, without the blocks that only steer the
// chat, markers removed, placeholders of older avatars filled (unknown ones stay).
const ownPrompt = avatarFromAgent({
  name: "Petra",
  role: "Erbin",
  uses_global_prompt: false,
  prompt_template: [
    "## AKTUELLES DATUM",
    "Heute ist {{current_date}}. Du bist {{name_clean}}, {{rolle_kurz}}.",
    "",
    "## WER DU BIST",
    "Du bist {{name_clean}}, {{rolle_kurz}}, {{disg}}-Typ, {{unbekannt}}.",
    "",
    "## WICHTIGE VERHALTENSREGELN IM GESPRÄCH",
    "- Du bist Interessent, kein Kunde.",
    "",
    "## WER MIT DIR SPRICHT",
    "Der User ist ein Mitarbeiter.",
    "",
    "## WAS DU KANNST — ERKENNE SELBST WAS GEFRAGT IST",
    "**MEINUNG GEBEN:** Antworte authentisch.",
    "",
    "## REAKTION AUF PROBLEME UND VERZÖGERUNGEN",
    "Du bleibst ruhig.",
    "<!-- DT_TRANSCRIPT_PERSONA_START -->",
    "## Aus Kundeninterviews",
    "### Petra",
    "Priorität: A",
    "<!-- DT_TRANSCRIPT_PERSONA_END -->",
  ].join("\n"),
  avatar_data: { disg: "S" },
});
assert.equal(
  ownPrompt.beschreibung,
  [
    "## WER DU BIST\nDu bist Petra, Erbin, S-Typ, {{unbekannt}}.",
    "## REAKTION AUF PROBLEME UND VERZÖGERUNGEN\nDu bleibst ruhig.",
    "## Aus Kundeninterviews\n### Petra\nPriorität: A",
  ].join("\n\n"),
);

// --- presentation ---------------------------------------------------------------------------
assert.equal(contentStateMeta("braucht_sie").tone, "orange");
assert.equal(contentStateMeta("laeuft").tone, "blue");
assert.equal(contentStateMeta("unbekannt").label, "Nicht begonnen");
assert.equal(contentActionLabel("approve"), "Freigeben");
assert.equal(contentActionLabel("edit"), "Abschnitt ändern");
assert.equal(contentActionLabel("rerun_with_note"), "Mit Anmerkung wiederholen");
assert.equal(contentActionLabel("run_through"), "Weiterlaufen lassen");
assert.equal(contentActionLabel("export"), "HTML exportieren");
assert.equal(contentActionLabel("export_txt"), "Text exportieren (.txt)");
assert.equal(contentActionLabel("stop"), "Stoppen");
assert.equal(contentActionLabel("reset"), "Zurücksetzen");
assert.equal(contentActionLabel("delete"), "Löschen");
assert.equal(anyContentPageRunning([{ state: "fertig" }, { state: "laeuft" }]), true);
assert.equal(anyContentPageRunning([{ state: "fertig" }]), false);

// --- search and status filter --------------------------------------------------------------
const filterable = [
  { name: "Fahrradträger", path: "/fahrradtraeger", source_url: "https://x.de/fahrradtraeger", main_keyword: "Fahrradträger Anhängerkupplung", state: "in_arbeit" as const },
  { name: "Kontakt", path: "/kontakt", source_url: null, main_keyword: null, state: "fertig" as const },
  { name: "Über uns", path: "/ueber-uns", source_url: "https://x.de/%C3%BCber-uns", main_keyword: null, state: "laeuft" as const },
  { name: "Impressum", path: null, source_url: null, main_keyword: null, state: "nicht_begonnen" as const },
];
const names = (query: string, states: ContentPageState[] = []) =>
  filterContentPages(filterable, { query, states }).map((p) => p.name);
assert.equal(normalizeSearchText("Fahrradträger Straße"), "fahrradtraeger strasse");
assert.equal(isContentPageFilterActive(EMPTY_CONTENT_PAGE_FILTER), false);
assert.equal(isContentPageFilterActive({ query: " ", states: [] }), false);
assert.equal(isContentPageFilterActive({ query: "", states: ["fertig"] }), true);
assert.deepEqual(names(""), ["Fahrradträger", "Kontakt", "Über uns", "Impressum"], "no filter → every page");
assert.deepEqual(names("träger"), ["Fahrradträger"], "umlaut in the query");
assert.deepEqual(names("trager"), ["Fahrradträger"], "umlaut dropped in the query");
assert.deepEqual(names("TRAEGER"), ["Fahrradträger"], "ae spelling, any case");
assert.deepEqual(names("x.de/fahrrad"), ["Fahrradträger"], "the live URL counts");
assert.deepEqual(names("/kontakt"), ["Kontakt"], "the path counts");
assert.deepEqual(names("über"), ["Über uns"], "name and percent-encoded URL both decode");
assert.deepEqual(names("x.de über"), ["Über uns"], "every word must match");
assert.deepEqual(names("anhängerkupplung"), ["Fahrradträger"], "the keyword counts");
assert.deepEqual(names("gibtsnicht"), []);
assert.deepEqual(names("", ["fertig", "laeuft"]), ["Kontakt", "Über uns"], "several states at once");
assert.deepEqual(names("", ["braucht_sie"]), []);
assert.deepEqual(names("kon", ["fertig"]), ["Kontakt"], "search and status combine");
assert.deepEqual(names("kon", ["laeuft"]), []);
assert.deepEqual(countContentPagesByState(filterable), { nicht_begonnen: 1, laeuft: 1, in_arbeit: 1, braucht_sie: 0, fertig: 1 });
assert.deepEqual(describeEmptyContentFilter({ query: "", states: ["laeuft"] }, 47), {
  title: "Keine Seite hat den Status „Läuft“",
  detail: "47 Seiten sind in der Tabelle. Filter zurücksetzen, dann sind sie sichtbar.",
});
assert.match(describeEmptyContentFilter({ query: "kontakt", states: [] }, 47).detail, /kontakt/);
assert.match(describeEmptyContentFilter({ query: "", states: ["fertig", "braucht_sie"] }, 2).detail, /„Fertig“ und „Braucht Sie“/);
assert.match(describeEmptyContentFilter({ query: "dach", states: ["laeuft"] }, 47).title, /Suche und Filter/);
const readyChecks = [
  { ok: true, hint: "31 Seiten aus der Seitenstruktur „s.xlsx“." },
  { ok: true, hint: "4 Avatare verfügbar." },
];
assert.deepEqual(
  currentContentProblems({ checks: readyChecks }, ["29 Seiten gecrawlt – unter „Seitenquelle“ auf „Seiten übernehmen“ klicken."]),
  [],
  "an Excel upload clears the stale crawl warning",
);
assert.deepEqual(
  currentContentProblems({ checks: [{ ok: false, hint: "Noch kein Avatar." }, { ok: true, hint: "Seiten da." }] }, ["alt"]),
  ["Noch kein Avatar."],
);
assert.deepEqual(currentContentProblems(null, ["  ", "Noch keine Seiten."]), ["Noch keine Seiten."]);

const blocks = extractContentBlocks(
  `<section data-block-id="intro"><h1>Titel</h1><p>A &amp; B</p></section>` +
    `<div data-block-id='faq'><p>Frage?</p></div><p>ohne Block</p>` +
    `<section data-block-id="intro"><p>doppelt</p></section>`,
);
assert.deepEqual(blocks, [
  { id: "intro", text: "Titel\nA & B" },
  { id: "faq", text: "Frage?" },
]);

// --- render: blocks ⇄ HTML, sanitizing, edits, markdown ------------------------------------
assert.equal(slugify("Über uns & Team!"), "ueber-uns-team");
assert.equal(
  sanitizeBlockHtml('<p onclick="x()">Hi <script>evil()</script><a href="javascript:alert(1)">x</a> <a href="https://a.de">ok</a><div>d</div></p>'),
  '<p>Hi <a>x</a> <a href="https://a.de">ok</a>d</p>',
);
const normalized = normalizeBlocks([
  { id: "Intro", heading: "Entrümpelung Düsseldorf", level: 1, html: "<p>Hallo</p>" },
  { id: "intro", heading: "Ablauf", level: 2, text: "Erst A.\n\nDann B." },
  { id: "", heading: "", level: 2, html: "" },
  { heading: "FAQ", level: 7, html: "<ul><li>Q</li></ul>" },
]);
assert.deepEqual(normalized.map((b) => [b.id, b.level]), [["intro", 1], ["intro-2", 2], ["faq", 2]]);
assert.equal(normalized[1]!.html, "<p>Erst A.</p>\n<p>Dann B.</p>");
const html = renderBlocksHtml(normalized);
assert.match(html, /^<section data-block-id="intro"><h1>Entrümpelung Düsseldorf<\/h1>\n<p>Hallo<\/p><\/section>/);
assert.deepEqual(parseBlocksFromHtml(html), normalized, "render → parse round-trips");
assert.deepEqual(extractContentBlocks(html).map((b) => b.id), ["intro", "intro-2", "faq"], "drawer sees the same blocks");

const edited = replaceBlockText(html, "intro-2", "Ablauf\nNur noch ein Satz.\n\nUnd <b>kein</b> HTML.")!;
assert.match(edited, /<h2>Ablauf<\/h2>\n<p>Nur noch ein Satz.<\/p>\n<p>Und &lt;b&gt;kein&lt;\/b&gt; HTML.<\/p>/, "heading kept once, text escaped");
assert.equal(replaceBlockText(html, "nope", "x"), null);
assert.equal(
  htmlToMarkdown(html),
  "# Entrümpelung Düsseldorf\n\nHallo\n\n## Ablauf\n\nErst A.\n\nDann B.\n\n## FAQ\n\n- Q",
);
assert.equal(htmlToMarkdown("<ol><li>eins</li><li>zwei</li></ol><p><strong>fett</strong> &amp; <em>kursiv</em></p>"), "1. eins\n2. zwei\n\n**fett** & *kursiv*");
assert.equal(
  htmlToPlainText(
    '<section data-block-id="h"><h1>Titel</h1>\n<p>Erster <strong>Absatz</strong> &amp; mehr.</p></section>\n<section data-block-id="l"><h2>Liste</h2>\n<ul><li>eins</li><li>zwei</li></ul><ol><li>drei</li></ol><p>Siehe <a href="https://x.de/a">Seite</a>.<br>Ende</p></section>',
  ),
  "Titel\n\nErster Absatz & mehr.\n\nListe\n\n- eins\n- zwei\n\n1. drei\n\nSiehe Seite (https://x.de/a).\nEnde\n",
  "plain text: headings as lines, dashes for list items, links with their address, no markup",
);

// --- prompts: findings and questions from LLM JSON ------------------------------------------
const ids = new Set(["intro", "faq"]);
assert.deepEqual(normalizeFindings([{ title: "Zahl", problem: "unbelegt", proposal: "streichen", severity: "high", block_id: "intro" }, { severity: "low" }, { problem: "x", severity: "weird", block_id: "nope" }], ids), [
  { title: "Zahl", problem: "unbelegt", proposal: "streichen", severity: "high", severity_label: "Wichtig", block_id: "intro" },
  { title: "x", problem: "x", proposal: "", severity: "medium", severity_label: "Mittel", block_id: null },
]);
const questions = normalizeQuestions([{ question: "Stimmt 1.800?", blocking: true, block_id: "faq", kind: "fact" }, { question: "Egal", blocking: false, kind: "other" }, { kind: "fact" }], ids);
assert.equal(questions.length, 2);
assert.deepEqual(questions.map((q) => [q.blocking, q.block_id, q.kind]), [[true, "faq", "fact"], [false, null, "fact"]]);

// --- store: pages from the structure, state → label/actions ---------------------------------
assert.equal(CONTENT_STEPS.length, 10);
const flat = flattenStructure([
  { label: "Startseite", path: "/", children: [{ label: "Leistungen", path: "/leistungen", children: [{ label: "Keller", path: "/leistungen/keller", children: [] }] }] },
  { label: "Über uns", children: [] },
  { label: "Über uns", children: [] },
]);
assert.deepEqual(flat.map((p) => [p.slug, p.level, p.position]), [["startseite", 0, 0], ["leistungen", 1, 1], ["keller", 2, 2], ["ueber-uns", 0, 3], ["ueber-uns-2", 0, 4]]);

const base: ContentPageRow = {
  id: "p1", organisation_id: "o1", slug: "keller", name: "Keller", path: "/keller", level: 1, position: 0, source: "structure", source_url: null, crawled_at: null, main_keyword: null,
  page_role: "pillar", page_type: "hauptsilo", pillar_name: null, estimated_traffic: null, keywords: null, h1_options: [], user_questions: [], ki_prompt: null, internal_link_targets: [],
  state: "nicht_begonnen", step: null, released: false, released_at: null, title: null, meta_description: null, html: "", markdown: "",
  findings: [], final_findings: [], unresolved: [], questions: [], notes: [], freshness: EMPTY_CONTENT_FRESHNESS, skip_steps: [], client_wishes: "", question_stop: { handled: [] }, error: null, job_id: null, cost_eur: "0", started_by: null,
  created_at: "2026-10-06T10:00:00Z", updated_at: "2026-10-06T10:00:00Z",
};
const q = questions[0]!;
const cases: Array<[Partial<ContentPageRow>, string[], string | null]> = [
  [{}, ["run_through", "delete"], null],
  [{ page_type: "nicht_bearbeiten" }, ["delete"], null],
  [{ state: "laeuft", step: 2 }, ["stop", "reset", "delete"], "Schritt 2 von 10: SEO läuft"],
  [{ state: "braucht_sie", step: 3, html, questions: [q] }, ["approve", "edit", "revise", "rerun_with_note", "export", "export_txt", "reset", "delete"], "Abschnitt „faq“ braucht eine Angabe"],
  [{ state: "braucht_sie", step: 3, html, questions: [{ ...q, block_id: null }] }, ["approve", "edit", "revise", "rerun_with_note", "export", "export_txt", "reset", "delete"], "1 Frage an den Kunden, bevor es weitergeht"],
  [{ state: "in_arbeit", step: 2, error: "Ratenlimit" }, ["run_through", "rerun_with_note", "reset", "delete"], "Fehler in Schritt 2: Ratenlimit"],
  [{ state: "in_arbeit", step: CONTENT_STEP_HORMOZI, html }, ["run_through", "edit", "revise", "rerun_with_note", "export", "export_txt", "reset", "delete"], "Pausiert nach Schritt 6: Hormozi"],
  [{ state: "in_arbeit", step: 5, html }, ["run_through", "edit", "revise", "rerun_with_note", "export", "export_txt", "reset", "delete"], "Pausiert nach Schritt 5: Aktualitätsprüfung"],
  [{ state: "fertig", step: CONTENT_STEP_ENDABNAHME, html }, ["approve", "edit", "revise", "rerun_with_note", "export", "export_txt", "reset", "delete"], "Wartet auf Freigabe"],
  [{ state: "fertig", step: CONTENT_STEP_ENDABNAHME, html, released: true }, ["revise", "export", "export_txt", "reset", "delete"], "Freigegeben"],
];
for (const [patch, kinds, detail] of cases) {
  const page = { ...base, ...patch };
  assert.deepEqual(pageActions(page).map((a) => a.kind), kinds, `${page.state}: actions`);
  assert.equal(pageSummary(page).detail, detail, `${page.state}: detail`);
  for (const action of pageActions(page)) {
    assert.ok(contentActionLabel(action.kind));
    if (["approve", "edit", "rerun_with_note"].includes(action.kind)) assert.equal(typeof action.step, "number");
  }
}
assert.deepEqual(pageActions({ ...base, state: "braucht_sie", step: 3, html, questions: [q] }).find((a) => a.kind === "approve")?.step, 3, "Freigeben after the Faktencheck (step 3)");
assert.deepEqual(pageActions({ ...base, state: "fertig", step: CONTENT_STEP_ENDABNAHME, html }).find((a) => a.kind === "approve")?.step, 10);
assert.equal(rerunStepFor({ ...base, state: "braucht_sie", step: 3 }), 3);
assert.equal(rerunStepFor({ ...base, state: "fertig", step: CONTENT_STEP_ENDABNAHME }), CONTENT_STEP_LEKTORAT);
assert.equal(CONTENT_STEP_LEKTORAT, 8);
assert.equal(rerunStepFor({ ...base, state: "in_arbeit", step: 6 }), 6);
assert.equal(pageSummary({ ...base, keywords: { main: { text: "Kellerentrümpelung", volume: 90 }, secondary: [] }, user_questions: ["Was kostet das?"] }).main_keyword, "Kellerentrümpelung", "the Excel keyword shows before the Analyse ran");
assert.equal(pageSummary({ ...base, user_questions: ["Was kostet das?"] }).user_questions, 1);
assert.equal(pageSummary({ ...base, cost_eur: "1.2345" }).cost, "1,23\u00a0€");
assert.equal(pageSummary(base).updated_at, null, "not started → no date");

const steps: ContentStepRow[] = [1, 2].map((step) => ({
  id: `s${step}`, page_id: "p1", organisation_id: "o1", step, name: CONTENT_STEPS[step - 1]!.name, status: "done", output: {},
  model: "claude-sonnet-4-6", input_tokens: 1000, output_tokens: 500, cost_eur: "0.01", error: null, started_at: null, finished_at: null, approved_by: null, approved_at: null,
}));
const review = buildReview({ ...base, state: "braucht_sie", step: 3, html, markdown: htmlToMarkdown(html), questions: [q] }, [
  ...steps,
  { ...steps[0]!, id: "s3", step: 3, name: "Faktencheck", status: "waiting" },
]);
assert.equal(review.steps.length, 10);
assert.deepEqual(review.steps.map((s) => s.status), ["done", "done", "waiting", "pending", "pending", "pending", "pending", "pending", "pending", "pending"]);
assert.deepEqual(review.steps.map((s) => s.name).slice(3, 6), ["GEO", "Aktualitätsprüfung", "Hormozi"]);
assert.deepEqual(review.freshness, { sendbacks: 0, updates: [], pending_sections: [], sent_back_sections: [], converted_sections: [] }, "the drawer gets the freshness state without the carried questions");
assert.equal(review.text_step, 2, "the text on screen comes from the SEO step");
assert.equal(review.questions.length, 1);
assert.equal(review.public.cost, "0,00\u00a0€");
assert.equal(review.legacy_steps, false);
assert.deepEqual([review.briefing.page_type, review.briefing.page_role, review.briefing.main_keyword, review.briefing.user_questions], ["hauptsilo", "pillar", null, []]);
const legacy = buildReview({ ...base, state: "in_arbeit", step: 3, html }, [
  { ...steps[0]!, name: "Recherche" },
  { ...steps[1]!, name: "Gliederung" },
  { ...steps[0]!, id: "s3", step: 3, name: "Rohtext" },
]);
assert.equal(legacy.legacy_steps, true, "a page from the old step order asks for a reset");
const betweenSteps = buildReview({ ...base, state: "laeuft", step: 2 }, [
  { ...steps[0]!, status: "done" },
  { ...steps[1]!, status: "done" },
]);
assert.equal(betweenSteps.public.detail, "Schritt 3 von 10 startet: Faktencheck");
assert.equal(nextContentStep([{ step: 1, status: "done" }, { step: 2, status: "done" }]), 3);
assert.equal(nextContentStep([{ step: 1, status: "done" }, { step: 2, status: "running" }]), 2);
const tickStart = 1_000_000;
assert.equal(shouldClaimAnotherJob(tickStart, tickStart + JOB_WORKER_BUDGET_MS, 0, 5), true);
assert.equal(shouldClaimAnotherJob(tickStart + JOB_WORKER_BUDGET_MS - 10_000, tickStart + JOB_WORKER_BUDGET_MS, 1, 5), false, "no second job when the tick is almost over");
assert.equal(stepBudgetMs(tickStart, tickStart + 240_000, 150_000), 225_000);
assert.equal(stepBudgetMs(tickStart, tickStart + 100_000, 150_000), null, "a text step waits for a tick that can finish it");

const overview = buildOverview({ ready: true, checks: [] }, [
  base,
  { ...base, id: "p2", slug: "a", state: "braucht_sie", questions: [q], cost_eur: "0.5" },
  { ...base, id: "p3", slug: "b", state: "laeuft", step: 2, cost_eur: 0.25 },
  { ...base, id: "p4", slug: "c", state: "fertig", released: true, cost_eur: "1" },
]);
assert.deepEqual([overview.needs_you, overview.running, overview.finished, overview.cost_eur, overview.cost], [1, 1, 1, 1.75, "1,75\u00a0€"]);
assert.equal(overview.pages[1]!.questions, 1);

// --- Anbieter-Fragebogen as fact source --------------------------------------------------------
const facts: ContentFragebogenFact[] = [
  { label: "Wie heißt Ihr Unternehmen?", stepTitle: "Unternehmen", value: "Kanzlei Berger & Partner" },
  { label: "Wie sprechen Sie Ihre Mandanten an?", stepTitle: "Sprache", value: "Wir siezen immer, seriös und ruhig." },
  { label: "Leer", stepTitle: "x", value: "   " },
  { label: "Preise", stepTitle: "Preise", value: "Erstgespräch 150 €" },
];
const fbSections = fragebogenSections(facts);
assert.deepEqual(
  fbSections.map((s) => [s.key, s.label]),
  [
    ["fragebogen_01", "Unternehmen – Wie heißt Ihr Unternehmen?"],
    ["fragebogen_02", "Sprache – Wie sprechen Sie Ihre Mandanten an?"],
    ["fragebogen_03", "Preise"],
  ],
  "empty answers dropped, step prefixed only when different",
);
const emptyWorkshop = normalizeAnbieterItems([]).map((i) => ({ key: i.key, label: i.label, current: i.current }));
const fbMerged = mergeAnbieterSections(emptyWorkshop, fbSections);
assert.equal(fbMerged.length, 3, "empty workshop sections are not sent");
assert.equal(
  mergeAnbieterSections(DEMO_WORKSHOP_ANBIETER, fbSections).length,
  filledWorkshopSections(DEMO_WORKSHOP_ANBIETER) + 3,
);
const fbAnbieter = anbieterFromWorkshop(fbMerged, { organisationName: "Berger" });
assert.equal(fbAnbieter.fragebogen_02, "Wir siezen immer, seriös und ruhig.", "fragebogen keys pass the section filter");
const fbSuggestion = suggestTextSettings(sectionsForSuggestion(emptyWorkshop, facts));
assert.equal(fbSuggestion.settings.branche, "Rechtsanwalt & Kanzlei", "branche from Fragebogen answers");
assert.equal(fbSuggestion.settings.anrede, "Sie");
assert.equal(fbSuggestion.settings.tonalitaet, "serioes");
assert.match(fbSuggestion.reasons.branche ?? "", /Anbieter-Fragebogen/);
const workshopWins = sectionsForSuggestion(DEMO_WORKSHOP_ANBIETER, facts);
assert.equal(workshopWins.find((s) => s.key === "unternehmen")?.current, DEMO_WORKSHOP_ANBIETER.find((s) => s.key === "unternehmen")?.current, "filled workshop text is kept");
assert.deepEqual(sectionsForSuggestion(DEMO_WORKSHOP_ANBIETER, []), DEMO_WORKSHOP_ANBIETER);

assert.equal(describeAnbieterSources(null), null);
assert.equal(describeAnbieterSources({ workshop: null, fragebogen: { title: "Anbieter 2026", facts: 1 } }), "1 Antwort aus dem Anbieter-Fragebogen „Anbieter 2026“");
assert.equal(
  describeAnbieterSources({ workshop: { filled: 11, total: 13 }, fragebogen: { title: "A", facts: 24 } }),
  "11 von 13 Abschnitten aus den Gesprächen · 24 Antworten aus dem Anbieter-Fragebogen „A“",
);
const noCrawl = { websiteUrl: null, pageCount: 0, lastCrawledAt: null };
const readyFb = readinessFromLocal({
  anbieter: { workshop: null, fragebogen: { title: "A", facts: 3 } },
  avatarCount: 1,
  structure: { filename: "s.xlsx", uploadedAt: "2026-03-01T00:00:00Z", nodeCount: 4 },
  crawl: noCrawl,
  pages: { total: 4, structure: 4, crawl: 0, upload: 0 },
  textUploads: 0,
});
assert.equal(readyFb.ready, true, "Fragebogen alone satisfies the Anbieter check");
assert.equal(readyFb.checks.find((c) => c.id === "structure")?.hint, "4 Seiten aus der Seitenstruktur „s.xlsx“.");
assert.equal(
  readinessFromLocal({ anbieter: null, avatarCount: 1, structure: null, crawl: noCrawl, pages: { total: 0, structure: 0, crawl: 0, upload: 0 }, textUploads: 0 }).checks[0]!.ok,
  false,
);
const crawlLocal = {
  structure: null,
  crawl: { websiteUrl: "https://x.de", pageCount: 40, lastCrawledAt: "2026-10-07T10:00:00Z" },
  pages: { total: 12, structure: 0, crawl: 12, upload: 0 },
};
assert.deepEqual(describeSeiten(crawlLocal), { ok: true, hint: "12 Seiten aus dem Crawl (Stand 7.10.2026)." });
assert.deepEqual(
  describeSeiten({ ...crawlLocal, structure: { filename: "s.xlsx", uploadedAt: null, nodeCount: 3 }, pages: { total: 15, structure: 3, crawl: 12, upload: 0 } }),
  { ok: true, hint: "3 Seiten aus der Seitenstruktur „s.xlsx“ · 12 Seiten aus dem Crawl (Stand 7.10.2026)." },
  "both sources can feed the table at once",
);
const justUploaded = describeSeiten({ structure: { filename: "s.xlsx", uploadedAt: null, nodeCount: 3 }, crawl: noCrawl, pages: { total: 0, structure: 0, crawl: 0, upload: 0 } });
assert.equal(justUploaded.ok, true, "an upload counts before the table synced it");
assert.match(justUploaded.hint, /Seiten werden übernommen/);
const crawledOnly = describeSeiten({ ...crawlLocal, pages: { total: 0, structure: 0, crawl: 0, upload: 0 } });
assert.equal(crawledOnly.ok, false, "a crawl is not a page list until it is taken over");
assert.equal(
  crawledOnly.hint,
  "40 Seiten gecrawlt – unter „Seitenquelle“ die Karte „Verbesserung“ wählen und auf „40 Seiten übernehmen“ klicken.",
);
const nothing = describeSeiten({ structure: null, crawl: noCrawl, pages: { total: 0, structure: 0, crawl: 0, upload: 0 } });
assert.equal(nothing.ok, false);
assert.match(nothing.hint, /Excel-Seitenstruktur hochladen/);
assert.match(nothing.hint, /Website crawlen/);
assert.doesNotMatch(nothing.hint, /eintragen/, "the typed list is gone");
assert.equal(
  describeSeiten({ structure: null, crawl: noCrawl, pages: { total: 2, structure: 2, crawl: 0, upload: 0 } }).hint,
  "2 Seiten in der Tabelle.",
  "rows without a structure file (older manual pages) are still pages",
);

// --- pages from the crawl of the live site ---------------------------------------------------
const crawledAt = "2026-10-07T10:00:00.000Z";
const site = (patch: Partial<CrawledSitePage> & { url: string }): CrawledSitePage => ({
  title: null, h1: null, text_content: "Text", is_excluded: false, crawled_at: crawledAt, final_url: null, ...patch,
});
assert.equal(cleanCrawledTitle("Dachsanierung | Müller Bedachungen"), "Dachsanierung");
assert.equal(cleanCrawledTitle("Kontakt – Müller Bedachungen GmbH"), "Kontakt");
assert.equal(cleanCrawledTitle("Müller Bedachungen"), "Müller Bedachungen");
assert.equal(cleanCrawledTitle("A – B"), "A – B", "a one-letter first part is not a title");
assert.equal(pageNameFromCrawl({ h1: "  Dach  sanieren ", title: "x | y" }, "/dach"), "Dach sanieren", "h1 wins");
assert.equal(pageNameFromCrawl({ h1: null, title: null }, "/leistungen/flach-dach"), "flach dach");
assert.equal(pageNameFromCrawl({ h1: null, title: null }, "/"), "Startseite");
assert.equal(isRedirectedCrawlPage({ url: "http://x.de/a", final_url: "https://www.x.de/a/" }), false, "scheme and www are the same page");
assert.equal(isRedirectedCrawlPage({ url: "https://x.de/alt", final_url: "https://x.de/neu" }), true);
assert.equal(isRedirectedCrawlPage({ url: "https://x.de/alt", final_url: null }), false);

const crawlPlan = planCrawlContentPages([], [
  site({ url: "https://x.de/leistungen/dach", h1: "Dachsanierung", title: "Dachsanierung | Firma" }),
  site({ url: "https://x.de/agb", title: "AGB", is_excluded: true }),
  site({ url: "https://x.de/alt", title: "Alt", final_url: "https://x.de/leistungen/dach" }),
  site({ url: "https://x.de/kaputt", text_content: null }),
  site({ url: "https://x.de/", title: "Start | Firma" }),
  site({ url: "http://www.x.de/", title: "Start (http)" }),
  site({ url: "https://x.de/leistungen", title: "Leistungen – Firma" }),
  site({ url: "https://x.de/kontakt/", title: "Kontakt" }),
  site({ url: "https://x.de/ueber-uns/kontakt", title: "Kontakt im Team" }),
]);
assert.deepEqual(
  crawlPlan.inserts.map((p) => [p.slug, p.name, p.path, p.level, p.position]),
  [
    ["startseite", "Start", "/", 0, 0],
    ["kontakt", "Kontakt", "/kontakt", 1, 1],
    ["leistungen", "Leistungen", "/leistungen", 1, 2],
    ["dach", "Dachsanierung", "/leistungen/dach", 2, 3],
    ["kontakt-2", "Kontakt im Team", "/ueber-uns/kontakt", 2, 4],
  ],
  "shallow first, then by path; brand suffix stripped; slug collisions get -2",
);
assert.equal(crawlPlan.inserts[0]!.source_url, "https://x.de/");
assert.equal(crawlPlan.inserts[0]!.crawled_at, crawledAt);
assert.deepEqual(crawlPlan.skipped, { excluded: 1, empty: 1, redirected: 1, duplicate: 1, over_limit: 0 });
assert.deepEqual(crawlPlan.attach, []);
const crawlPlan2 = planCrawlContentPages(
  [{ slug: "kontakt", position: 7, source_url: null }, { slug: "startseite", position: 0, source_url: "https://x.de/" }],
  [site({ url: "https://x.de/kontakt", title: "Kontakt" }), site({ url: "https://x.de/", title: "Start" }), site({ url: "https://x.de/neu", title: "Neu" })],
);
assert.deepEqual(crawlPlan2.attach, [{ slug: "kontakt", source_url: "https://x.de/kontakt", crawled_at: crawledAt }], "existing rows only get the URL, once");
assert.deepEqual(crawlPlan2.inserts.map((p) => [p.slug, p.position]), [["neu", 8]], "positions continue after the table");
const capped = planCrawlContentPages([{ slug: "a", position: 0 }], [site({ url: "https://x.de/b", title: "B" }), site({ url: "https://x.de/c", title: "C" })], { limit: 2 });
assert.deepEqual([capped.inserts.length, capped.skipped.over_limit], [1, 1]);
assert.equal(sameContentPath("/Kontakt/", "/kontakt"), true);
assert.equal(sameContentPath("https://x.de/kontakt", "/kontakt"), true);
assert.equal(sameContentPath(null, "/kontakt"), true, "a structure page without a path is matched by slug");
assert.equal(sameContentPath("/kontakt", "/ueber-uns/kontakt"), false);
const sameSlugOtherPath = planCrawlContentPages(
  [{ slug: "kontakt", path: "/kontakt", position: 0, source_url: null }],
  [site({ url: "https://x.de/ueber-uns/kontakt", title: "Kontakt im Team" })],
);
assert.deepEqual(sameSlugOtherPath.attach, [], "a different page with the same last segment is not linked");
assert.deepEqual(sameSlugOtherPath.inserts.map((p) => p.slug), ["kontakt-2"]);

// --- what a running page's job means ----------------------------------------------------------
const now = Date.parse("2026-10-08T12:00:00.000Z");
const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();
const jobRow = (patch: Partial<ContentJobState>): ContentJobState => ({
  id: "j1", status: "pending", run_after: iso(0), locked_at: null, last_error: null, attempts: 0, max_attempts: 3, ...patch,
});
assert.deepEqual(judgeContentJob(jobRow({ status: "running", locked_at: iso(-60_000) }), now), { kind: "running" });
assert.deepEqual(judgeContentJob(jobRow({ status: "running", locked_at: iso(-JOB_LOCK_TTL_MS - 1_000) }), now), { kind: "stale_lock", sinceMs: JOB_LOCK_TTL_MS + 1_000 });
assert.deepEqual(judgeContentJob(jobRow({ run_after: iso(90_000), attempts: 1, last_error: "Ratenlimit" }), now), { kind: "retry", inMs: 90_000, error: "Ratenlimit" });
assert.deepEqual(judgeContentJob(jobRow({ run_after: iso(-5_000) }), now), { kind: "queued", waitMs: 5_000, error: null });
assert.deepEqual(judgeContentJob(jobRow({ status: "dead", last_error: "Schlüssel" }), now), { kind: "gone", status: "dead", error: "Schlüssel" });
assert.deepEqual(judgeContentJob(jobRow({ status: "succeeded" }), now), { kind: "gone", status: "succeeded", error: null });
assert.deepEqual(judgeContentJob(null, now), { kind: "gone", status: null, error: null });

const runningSteps = [{ step: 1, status: "done" }, { step: 2, status: "done" }, { step: 3, status: "pending" }];
assert.equal(describeRunningPage({ step: 3, error: null }, null, null), "Schritt 3 von 10: Faktencheck läuft", "no job info → old text");
assert.equal(describeRunningPage({ step: 2, error: null }, runningSteps, { kind: "running" }), "Schritt 3 von 10 startet: Faktencheck");
assert.equal(describeRunningPage({ step: 3, error: null }, [{ step: 3, status: "running" }], { kind: "running" }), "Schritt 3 von 10: Faktencheck läuft");
assert.equal(
  describeRunningPage({ step: 3, error: "Ratenlimit" }, runningSteps, { kind: "retry", inMs: 90_000, error: "Ratenlimit" }),
  "Schritt 3 von 10: Faktencheck – erneuter Versuch in ca. 2 Min. (Ratenlimit)",
);
assert.equal(describeRunningPage({ step: 2, error: null }, runningSteps, { kind: "queued", waitMs: 5_000, error: null }), "Schritt 3 von 10: Faktencheck startet gleich");
assert.equal(describeRunningPage({ step: null, error: null }, [], { kind: "queued", waitMs: 5_000, error: null }), "Schritt 1 von 10: Analyse startet gleich");
assert.match(describeRunningPage({ step: null, error: null }, [], { kind: "queued", waitMs: 200_000, error: null }), /^Wartet seit 3 Min\. auf den Start/);
assert.equal(describeRunningPage({ step: 3, error: null }, runningSteps, { kind: "stale_lock", sinceMs: 1 }), "Schritt 3 von 10: Faktencheck wurde unterbrochen – wird fortgesetzt");
assert.match(describeRunningPage({ step: 3, error: null }, runningSteps, { kind: "gone", status: "dead", error: null }), /Weiterlaufen lassen/);
assert.match(interruptedStepMessage(2, iso(-7 * 60_000), { attempts: 0, max_attempts: 3 }, now), /^Schritt 2 \(SEO\) wurde unterbrochen.*gestartet vor 7 Min\..*Versuch 1 von 3/);
assert.match(interruptedStepMessage(2, null, { attempts: 2, max_attempts: 3 }, now), /3-mal abgebrochen.*Zeitlimit/);

const runningPage = (patch: Partial<ContentPageRow>): ContentPageRow => ({ ...base, state: "laeuft", step: 3, ...patch });
const health = planContentPageRepairs(
  [
    runningPage({ id: "dead", job_id: "j-dead" }),
    runningPage({ id: "done", job_id: "j-done" }),
    runningPage({ id: "orphan", job_id: null }),
    runningPage({ id: "fine", job_id: "j-run" }),
    runningPage({ id: "stuck", job_id: "j-stale" }),
    runningPage({ id: "waiting", job_id: "j-wait" }),
    runningPage({ id: "later", job_id: "j-retry" }),
    { ...base, id: "paused", state: "in_arbeit", job_id: "j-dead" },
  ],
  new Map<string, ContentJobState>([
    ["j-dead", jobRow({ id: "j-dead", status: "dead", last_error: "Anthropic lehnt den API-Schlüssel ab" })],
    ["j-done", jobRow({ id: "j-done", status: "succeeded" })],
    ["j-run", jobRow({ id: "j-run", status: "running", locked_at: iso(-30_000) })],
    ["j-stale", jobRow({ id: "j-stale", status: "running", locked_at: iso(-JOB_LOCK_TTL_MS - 60_000) })],
    ["j-wait", jobRow({ id: "j-wait", run_after: iso(-120_000) })],
    ["j-retry", jobRow({ id: "j-retry", run_after: iso(60_000), attempts: 1, last_error: "überlastet" })],
  ]),
  now,
);
assert.deepEqual(
  health.repairs.map((r) => [r.pageId, r.error]),
  [
    ["dead", "Abgebrochen: Anthropic lehnt den API-Schlüssel ab"],
    ["done", CONTENT_JOB_GONE_MESSAGE],
    ["orphan", CONTENT_JOB_GONE_MESSAGE],
  ],
  "pages whose job will never return are paused with the reason",
);
assert.deepEqual(health.releaseJobIds, ["j-stale"], "a dead worker's lock is released");
assert.equal(health.kick, true, "stale lock or a long wait pokes the worker");
assert.deepEqual([...health.verdicts.keys()], ["dead", "done", "orphan", "fine", "stuck", "waiting", "later"], "only running pages are judged");
assert.equal(health.verdicts.get("later")?.kind, "retry");
assert.equal(planContentPageRepairs([runningPage({ id: "fine", job_id: "j-run" })], new Map([["j-run", jobRow({ id: "j-run", status: "running", locked_at: iso(-30_000) })]]), now).kick, false);

// --- structure sync and crawl take-over against an in-memory table -------------------------
type MemRow = Record<string, unknown>;
function memoryClient() {
  const tables = new Map<string, MemRow[]>();
  const rowsOf = (name: string) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };
  class Builder {
    /** `alias:column->>key` in a select, as PostgREST reads one field of a JSON column. */
    private jsonFields: Array<[alias: string, column: string, key: string]> = [];
    private filters: Array<(row: MemRow) => boolean> = [];
    private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    private payload: MemRow[] = [];
    private single = false;
    private limitN: number | null = null;
    constructor(private name: string) {}
    select(columns?: string) {
      for (const m of (columns ?? "").matchAll(/(\w+):(\w+)->>(\w+)/g)) this.jsonFields.push([m[1]!, m[2]!, m[3]!]);
      return this;
    }
    eq(col: string, value: unknown) { this.filters.push((row) => row[col] === value); return this; }
    neq(col: string, value: unknown) { this.filters.push((row) => row[col] !== value); return this; }
    not(col: string, op: string, value: unknown) {
      if (op === "is" && value === null) this.filters.push((row) => row[col] != null);
      return this;
    }
    is(col: string, value: unknown) {
      if (value === null) this.filters.push((row) => row[col] == null);
      return this;
    }
    in(col: string, values: unknown[]) { this.filters.push((row) => values.includes(row[col])); return this; }
    delete() { this.op = "delete"; return this; }
    or() { return this; }
    order() { return this; }
    limit(n: number) { this.limitN = n; return this; }
    maybeSingle() { this.single = true; return this; }
    insert(rows: MemRow | MemRow[]) { this.op = "insert"; this.payload = Array.isArray(rows) ? rows : [rows]; return this; }
    upsert(rows: MemRow | MemRow[]) { this.op = "upsert"; this.payload = Array.isArray(rows) ? rows : [rows]; return this; }
    update(patch: MemRow) { this.op = "update"; this.payload = [patch]; return this; }
    private execute() {
      const table = rowsOf(this.name);
      if (this.op === "update") {
        const hits = table.filter((row) => this.filters.every((filter) => filter(row)));
        for (const row of hits) Object.assign(row, this.payload[0]);
        return { data: null, error: null };
      }
      if (this.op === "delete") {
        for (let i = table.length - 1; i >= 0; i--) {
          if (this.filters.every((filter) => filter(table[i]!))) table.splice(i, 1);
        }
        return { data: null, error: null };
      }
      if (this.op === "insert") {
        for (const row of this.payload) table.push({ html: "", structure_uploaded_at: null, ...row });
        return { data: this.payload, error: null };
      }
      if (this.op === "upsert") {
        for (const row of this.payload) {
          const hit = table.find((existing) => existing.organisation_id === row.organisation_id && existing.slug === row.slug);
          if (hit) Object.assign(hit, row);
          else table.push({ html: "", structure_uploaded_at: null, ...row });
        }
        return { data: null, error: null };
      }
      let found = table.filter((row) => this.filters.every((filter) => filter(row)));
      if (this.limitN != null) found = found.slice(0, this.limitN);
      if (this.jsonFields.length > 0) {
        found = found.map((row) => {
          const out: MemRow = { ...row };
          for (const [alias, column, key] of this.jsonFields) {
            const value = (row[column] as Record<string, unknown> | null | undefined)?.[key];
            out[alias] = value == null ? null : String(value);
          }
          return out;
        });
      }
      return { data: this.single ? (found[0] ?? null) : found, error: null };
    }
    then<T>(onfulfilled?: (value: { data: unknown; error: null }) => T) {
      return Promise.resolve(this.execute()).then(onfulfilled);
    }
  }
  return {
    tables,
    client: { from(name: string) { return new Builder(name); } } as unknown as Parameters<typeof syncContentPagesFromCrawl>[0],
  };
}

async function runStoredPages() {
  const ORG = "00000000-0000-0000-0000-00000000aaaa";
  const mem = memoryClient();
  mem.tables.set("dt_website_structures", [{
    organisation_id: ORG,
    raw_text: "Startseite /\n  Kontakt /kontakt",
    uploaded_at: "2026-03-01T00:00:00.000Z",
  }]);
  const synced = await syncContentPagesFromStructure(mem.client, ORG);
  assert.equal(synced.synced, true);
  const stored = mem.tables.get("dt_content_pages")!;
  assert.equal(stored.length, 2, "structure raw_text seeds one row per node");
  assert.ok(stored.every((row) => row.source === "structure"));
  stored[0]!.html = "<p>bleibt</p>";

  const crawled = (patch: MemRow) => ({ organisation_id: ORG, title: null, h1: null, is_excluded: false, crawled_at: crawledAt, final_url: null, ...patch });
  mem.tables.set("dt_site_pages", [
    crawled({ url: "https://x.de/", title: "Start | Firma" }),
    crawled({ url: "https://x.de/kontakt", title: "Kontakt | Firma" }),
    crawled({ url: "https://x.de/leistungen", title: "Leistungen | Firma" }),
    crawled({ url: "https://x.de/leistungen/dach", h1: "Dachsanierung", title: "Dach | Firma" }),
    crawled({ url: "https://x.de/agb", title: "AGB", is_excluded: true }),
    crawled({ url: "https://x.de/alt", title: "Alt", final_url: "https://x.de/leistungen/dach" }),
    crawled({ url: "https://x.de/kaputt" }),
    crawled({ url: "https://x.de/fremd", title: "Andere Firma", organisation_id: "andere" }),
  ]);
  const taken = await syncContentPagesFromCrawl(mem.client, ORG);
  assert.deepEqual([taken.imported, taken.attached], [2, 2], "structure pages are kept and linked, new pages added");
  assert.equal(stored.length, 4);
  assert.equal(stored[0]!.html, "<p>bleibt</p>", "taking pages over never touches text");
  assert.equal(stored[0]!.source, "structure", "a structure page stays a structure page");
  assert.equal(stored[0]!.source_url, "https://x.de/", "… but knows its live URL now");
  assert.equal(stored.find((row) => row.slug === "kontakt")?.source_url, "https://x.de/kontakt");
  const dach = stored.find((row) => row.slug === "dach")!;
  assert.deepEqual(
    [dach.name, dach.path, dach.level, dach.position, dach.source, dach.source_url, dach.crawled_at],
    ["Dachsanierung", "/leistungen/dach", 2, 3, "crawl", "https://x.de/leistungen/dach", crawledAt],
  );
  assert.equal(stored.find((row) => row.slug === "leistungen")?.position, 2);
  assert.ok(!stored.some((row) => row.slug === "fremd"), "other organisations are not read");

  const again = await syncContentPagesFromCrawl(mem.client, ORG);
  assert.deepEqual([again.imported, again.attached], [0, 0], "taking over twice changes nothing");
  assert.equal(stored.length, 4);

  mem.tables.get("dt_website_structures")![0]!.uploaded_at = "2026-03-02T00:00:00.000Z";
  mem.tables.get("dt_website_structures")![0]!.raw_text = "Startseite /\n  Kontakt /kontakt\n  Impressum /impressum";
  const resynced = await syncContentPagesFromStructure(mem.client, ORG);
  assert.equal(resynced.synced, true);
  assert.ok(stored.some((row) => row.slug === "impressum"));
  assert.ok(stored.some((row) => row.slug === "dach"), "a later structure upload keeps crawl pages");
  assert.equal(stored[0]!.html, "<p>bleibt</p>");
  assert.equal(stored[0]!.source_url, "https://x.de/", "a structure re-sync keeps the live URL");
}

async function runStopAndReset() {
  const ORG = "00000000-0000-0000-0000-00000000bbbb";
  const mem = memoryClient();
  const running: ContentPageRow = { ...base, id: "p-run", organisation_id: ORG, slug: "a", state: "laeuft", step: 3, job_id: "j1", html: "<p>x</p>", markdown: "x", cost_eur: "1.5", notes: ["kürzer"] };
  mem.tables.set("dt_content_pages", [{ ...running }]);
  mem.tables.set("dt_content_steps", [
    { page_id: "p-run", step: 1, status: "done" },
    { page_id: "p-run", step: 2, status: "done" },
    { page_id: "p-run", step: 3, status: "running", error: null },
  ]);
  mem.tables.set("jobs", [
    { id: "j0", kind: "content.page", dedupe_key: "content.page:p-run", status: "succeeded" },
    { id: "j1", kind: "content.page", dedupe_key: "content.page:p-run", status: "running" },
    { id: "jx", kind: "content.page", dedupe_key: "content.page:other", status: "pending" },
  ]);
  const client = mem.client as unknown as Parameters<typeof stopContentRun>[0];

  const notRunning = await stopContentRun(client, { ...running, state: "in_arbeit" }, []);
  assert.deepEqual(notRunning, { ok: false, status: 409, message: "Diese Seite läuft gerade nicht." });

  const stopped = await stopContentRun(client, running, mem.tables.get("dt_content_steps") as { step: number; status: string }[]);
  assert.equal(stopped.ok, true);
  const jobs = mem.tables.get("jobs")!;
  assert.equal(jobs.find((j) => j.id === "j1")?.status, "dead", "the live job of the page is ended");
  assert.equal(jobs.find((j) => j.id === "j1")?.last_error, "Vom Benutzer gestoppt.");
  assert.equal(jobs.find((j) => j.id === "j0")?.status, "succeeded", "finished jobs are left alone");
  assert.equal(jobs.find((j) => j.id === "jx")?.status, "pending", "other pages' jobs are left alone");
  assert.equal(mem.tables.get("dt_content_steps")!.find((s) => s.step === 3)?.status, "pending", "the interrupted step runs again on „Weiterlaufen lassen“");
  const row = mem.tables.get("dt_content_pages")![0]!;
  assert.deepEqual([row.state, row.step, row.job_id, row.error], ["in_arbeit", 2, null, null], "paused after the last finished step");
  assert.equal(row.html, "<p>x</p>", "stopping keeps the text");

  const reset = await resetContentPage(client, { ...running, state: "in_arbeit" });
  assert.equal(reset.ok, true);
  assert.equal(mem.tables.get("dt_content_steps")!.length, 0, "steps are gone");
  assert.deepEqual(
    [row.state, row.step, row.html, row.markdown, row.cost_eur, row.notes, row.job_id, row.released, row.main_keyword],
    ["nicht_begonnen", null, "", "", 0, [], null, false, null],
  );
  assert.deepEqual([row.slug, row.name, row.source], ["a", "Keller", "structure"], "identity and source stay");

  jobs.push({ id: "j2", kind: "content.page", dedupe_key: "content.page:p-run", status: "pending" });
  const deleted = await deleteContentPage(client, { ...running, state: "nicht_begonnen" });
  assert.equal(deleted.ok, true);
  assert.equal(mem.tables.get("dt_content_pages")!.length, 0, "the row is gone");
  assert.equal(jobs.find((j) => j.id === "j2")?.status, "dead", "a queued job of a deleted page is ended");
  assert.equal(jobs.find((j) => j.id === "jx")?.status, "pending");
}

/** „Alles zurücksetzen“: the tool of one organisation is empty afterwards, other organisations untouched. */
async function runResetTool() {
  const ORG = "00000000-0000-0000-0000-00000000cccc";
  const OTHER = "00000000-0000-0000-0000-00000000dddd";
  const mem = memoryClient();
  mem.tables.set("dt_content_pages", [
    { ...base, id: "p-a", organisation_id: ORG, slug: "a", state: "laeuft", step: 2, job_id: "j-a", html: "<p>a</p>" },
    { ...base, id: "p-b", organisation_id: ORG, slug: "b", state: "fertig", released: true, html: "<p>b</p>" },
    { ...base, id: "p-o", organisation_id: OTHER, slug: "o", state: "in_arbeit", html: "<p>o</p>" },
  ]);
  mem.tables.set("dt_content_steps", [
    { page_id: "p-a", organisation_id: ORG, step: 1, status: "done" },
    { page_id: "p-o", organisation_id: OTHER, step: 1, status: "done" },
  ]);
  mem.tables.set("dt_content_settings", [{ organisation_id: ORG, anrede: "Sie" }, { organisation_id: OTHER, anrede: "Du" }]);
  mem.tables.set("dt_website_structures", [{ organisation_id: ORG, raw_text: "- A /a" }, { organisation_id: OTHER, raw_text: "- O /o" }]);
  mem.tables.set("jobs", [
    { id: "j-a", kind: "content.page", organisation_id: ORG, dedupe_key: "content.page:p-a", status: "running" },
    { id: "j-done", kind: "content.page", organisation_id: ORG, dedupe_key: "content.page:p-b", status: "succeeded" },
    { id: "j-o", kind: "content.page", organisation_id: OTHER, dedupe_key: "content.page:p-o", status: "pending" },
    { id: "j-crawl", kind: "seo.crawl", organisation_id: ORG, dedupe_key: null, status: "pending" },
  ]);
  const client = mem.client as unknown as Parameters<typeof resetContentTool>[0];

  const result = await resetContentTool(client, ORG, { settings: true, structure: true });
  assert.equal(result.ok, true);
  assert.deepEqual(mem.tables.get("dt_content_pages")!.map((r) => r.organisation_id), [OTHER], "only this organisation's pages go");
  assert.deepEqual(mem.tables.get("dt_content_settings")!.map((r) => r.organisation_id), [OTHER], "the confirmed settings are forgotten");
  assert.deepEqual(mem.tables.get("dt_website_structures")!.map((r) => r.organisation_id), [OTHER], "the structure goes, so no page comes back on the next load");
  const jobs = mem.tables.get("jobs")!;
  assert.equal(jobs.find((j) => j.id === "j-a")?.status, "dead", "the running content job is ended");
  assert.equal(jobs.find((j) => j.id === "j-done")?.status, "succeeded", "finished jobs stay as history");
  assert.equal(jobs.find((j) => j.id === "j-o")?.status, "pending", "another organisation's job is left alone");
  assert.equal(jobs.find((j) => j.id === "j-crawl")?.status, "pending", "a crawl job is not a content job");

  const keep = await resetContentTool(client, OTHER, { settings: false, structure: false });
  assert.equal(keep.ok, true);
  assert.equal(mem.tables.get("dt_content_pages")!.length, 0);
  assert.equal(mem.tables.get("dt_content_settings")!.length, 1, "settings kept on request");
  assert.equal(mem.tables.get("dt_website_structures")!.length, 1, "structure kept on request");
}

// --- model config and pricing -----------------------------------------------------------------
const defaults = resolveContentModels({}, {});
assert.equal(defaults.write[0], DEFAULT_CONTENT_MODEL);
assert.deepEqual(defaults.write, ["claude-sonnet-5-5", "claude-sonnet-4-6", "claude-sonnet-4-20250514"], "Sonnet 5.5 by default, the older models only as fallbacks");
assert.deepEqual(defaults.check, defaults.write, "check tier follows write tier unless set");
assert.deepEqual(defaults.analyse, defaults.write, "analyse tier follows write tier unless set");
assert.deepEqual(defaults.source, { write: "default", check: "default", analyse: "default" });
const fromEnv = resolveContentModels({}, { [CONTENT_MODEL_ENV.write]: " claude-opus-4-6 ", [CONTENT_MODEL_ENV.check]: "claude-haiku-4-5" });
assert.equal(fromEnv.write[0], "claude-opus-4-6");
assert.equal(fromEnv.check[0], "claude-haiku-4-5");
assert.deepEqual(fromEnv.analyse, fromEnv.write, "analyse takes the write model from env");
assert.deepEqual(fromEnv.source, { write: "env", check: "env", analyse: "env" });
assert.ok(fromEnv.write.includes(DEFAULT_CONTENT_MODEL), "default stays as fallback");
const fromDb = resolveContentModels({ write: "claude-sonnet-4-6", check: null }, { [CONTENT_MODEL_ENV.write]: "claude-opus-4-6" });
assert.equal(fromDb.write[0], "claude-sonnet-4-6", "app_settings beats env");
assert.equal(fromDb.check[0], "claude-sonnet-4-6");
assert.deepEqual(fromDb.analyse, fromDb.write);
assert.deepEqual(fromDb.source, { write: "app_settings", check: "app_settings", analyse: "app_settings" });
assert.equal(new Set(fromDb.write).size, fromDb.write.length, "no duplicate candidates");
assert.deepEqual(fromDb.write, ["claude-sonnet-4-6", "claude-sonnet-5-5", "claude-sonnet-4-20250514"], "a chosen model goes first, the default follows as fallback");

// The Analyse's own tier: app_settings over env over the write model.
async function runAnalyseModel() {
  const env = { [CONTENT_MODEL_ENV.write]: "claude-sonnet-4-6", [CONTENT_MODEL_ENV.analyse]: " claude-opus-4-6 " };
  const analyseFromDb = resolveContentModels({ write: "claude-sonnet-5-5", analyse: "claude-opus-5-5" }, env);
  assert.deepEqual(analyseFromDb.analyse, ["claude-opus-5-5", "claude-sonnet-5-5", "claude-sonnet-4-6", "claude-sonnet-4-20250514"], "app_settings first, the fallbacks after it");
  assert.equal(analyseFromDb.source.analyse, "app_settings");
  assert.deepEqual(analyseFromDb.write, ["claude-sonnet-5-5", "claude-sonnet-4-6", "claude-sonnet-4-20250514"], "the write tier is untouched");
  assert.deepEqual(analyseFromDb.check, analyseFromDb.write, "and so is the check tier");

  const analyseFromEnv = resolveContentModels({ write: "claude-sonnet-5-5", analyse: "  " }, env);
  assert.equal(analyseFromEnv.analyse[0], "claude-opus-4-6", "a blank app_settings value falls through to env");
  assert.equal(analyseFromEnv.source.analyse, "env");
  assert.equal(analyseFromEnv.write[0], "claude-sonnet-5-5");

  const analyseFromWrite = resolveContentModels({ write: "claude-sonnet-4-6", analyse: null }, { [CONTENT_MODEL_ENV.analyse]: "" });
  assert.deepEqual(analyseFromWrite.analyse, analyseFromWrite.write, "nothing set: the Analyse runs on the write model");
  assert.equal(analyseFromWrite.source.analyse, "app_settings", "and reports where the write model came from");

  const writeFromEnv = resolveContentModels({}, { [CONTENT_MODEL_ENV.write]: "claude-sonnet-4-6" });
  assert.deepEqual(writeFromEnv.analyse, writeFromEnv.write);
  assert.equal(writeFromEnv.source.analyse, "env");

  // The third app_settings key is read; without it every tier is what it was.
  const settingsDb = (rows: Array<{ key: string; value: string }>) =>
    ({
      from: (table: string) => ({
        select: () => ({
          in: async (_column: string, keys: string[]) => {
            assert.equal(table, "app_settings");
            assert.deepEqual([...keys].sort(), Object.values(CONTENT_MODEL_SETTING_KEYS).sort());
            return { data: rows.filter((r) => keys.includes(r.key)), error: null };
          },
        }),
      }),
    }) as unknown as Parameters<typeof loadContentModelConfig>[0];
  const withAnalyse = await loadContentModelConfig(
    settingsDb([
      { key: "content_model", value: "claude-sonnet-5-5" },
      { key: "content_analyse_model", value: "claude-opus-5-5" },
    ]),
  );
  assert.equal(withAnalyse.analyse[0], "claude-opus-5-5");
  assert.equal(withAnalyse.source.analyse, "app_settings");
  assert.equal(withAnalyse.write[0], "claude-sonnet-5-5");
  assert.equal(withAnalyse.check[0], "claude-sonnet-5-5");
  const withoutAnalyse = await loadContentModelConfig(settingsDb([{ key: "content_model", value: "claude-sonnet-5-5" }]));
  assert.deepEqual(withoutAnalyse.analyse, withoutAnalyse.write, "no content_analyse_model: the Analyse runs on content_model");
  assert.equal(CONTENT_STEPS.find((s) => s.key === "analyse")?.tier, "analyse");
  assert.deepEqual(
    CONTENT_STEPS.filter((s) => s.key !== "analyse").map((s) => s.tier),
    ["write", "check", "write", "write", "write", "write", "check", "write", "check"],
    "every other step keeps its tier",
  );
  console.log("analyse model: ok");
}

assert.deepEqual([priceForModel("claude-sonnet-4-6").inputUsd, priceForModel("claude-haiku-4-5-20251001").inputUsd, priceForModel("claude-opus-4-1").inputUsd, priceForModel("claude-opus-4-6").inputUsd, priceForModel(null).inputUsd], [3, 1, 15, 5, 3]);
assert.equal(estimateCostEur("claude-sonnet-4-6", { inputTokens: 1_000_000, outputTokens: 0 }, 1), 3);
assert.equal(estimateCostEur("claude-sonnet-4-6", { inputTokens: 10_000, outputTokens: 2_000 }, 0.92), 0.0552);
assert.equal(estimateCostEur("claude-haiku-4-5", { inputTokens: 0, outputTokens: 0 }), 0);
assert.equal(resolveContentApiKey({}), null, "Texte does not fall back to ANTHROPIC_API_KEY");
assert.equal(resolveContentApiKey({ ANTHROPIC_API_KEY: "shared", [CONTENT_API_KEY_ENV]: "  content-key  " }), "content-key");

/**
 * „Verbesserung“: the uploaded Seitenstruktur briefs the pages the site has, creates none of
 * the others until „Diese Seiten anlegen“, and works in both orders (crawl first, Excel first).
 */
async function runVerbesserung() {
  const UPLOADED = "2026-10-16T09:00:00.000Z";
  const excel = parseContentStructureWorkbook([{
    name: "Webseitenstruktur",
    rows: [
      ["URL", "Startseite", "Ebene 1", "Ebene 2", "Traffic", "Keywords", "H1-Optionen", "Nutzerfragen", "KI-Prompt"],
      ["https://x.de/", "Startseite", "", "", "", "Dachdecker Köln (500)", "", "", ""],
      ["https://x.de/leistungen/", "", "Leistungen", "", "", "", "", "", ""],
      ["https://x.de/leistungen/dachsanierung", "", "", "Dachsanierung", "90", "Dachsanierung Köln (90)", "Dachsanierung in Köln", "Was kostet eine Dachsanierung?", "Förderung erwähnen."],
      ["https://x.de/leistungen/fassade", "", "", "Fassadenreinigung", "", "Fassadenreinigung (40)", "", "Wie oft reinigen?", ""],
      ["https://x.de/kontakt", "", "Kontakt", "", "", "", "", "", ""],
    ],
  }]).pages;
  const structureRow = (org: string, mode: "structure" | "crawl", uploadedAt = UPLOADED) => ({
    organisation_id: org,
    filename: "struktur.xlsx",
    raw_text: briefingToStructureText(excel),
    uploaded_at: uploadedAt,
    // As jsonb comes back from the database.
    content_briefing: JSON.parse(JSON.stringify(contentBriefingToStore(mode, uploadedAt, excel, "briefing"))) as unknown,
  });
  const site = (org: string, patch: MemRow) => ({ organisation_id: org, title: null, h1: null, is_excluded: false, crawled_at: crawledAt, final_url: null, ...patch });
  const livePages = (org: string) => [
    site(org, { url: "https://x.de/", title: "Start | Firma" }),
    site(org, { url: "https://x.de/leistungen/dachsanierung/", h1: "Dachsanierung vom Meister" }),
    site(org, { url: "https://x.de/kontakt", title: "Kontakt | Firma" }),
    site(org, { url: "https://x.de/blog/tipps", h1: "Tipps fürs Dach" }),
  ];

  // Crawl first, then the Excel.
  const ORG = "00000000-0000-0000-0000-00000000eeee";
  const mem = memoryClient();
  mem.tables.set("dt_site_pages", livePages(ORG));
  await syncContentPagesFromCrawl(mem.client, ORG);
  const rows = mem.tables.get("dt_content_pages")!;
  const dach = rows.find((r) => r.slug === "dachsanierung")!;
  Object.assign(dach, { html: "<p>Überarbeitet</p>", state: "fertig", step: 9, cost_eur: 1.25 });
  const before = rows.length;
  mem.tables.set("dt_website_structures", [structureRow(ORG, "crawl")]);

  const state = await loadContentStructurePlan(mem.client, ORG);
  assert.equal(state.briefing?.mode, "crawl", "the stored briefing belongs to the current upload");
  const updated = await applyContentBriefingUpdates(mem.client, ORG, state.plan!.updates, UPLOADED, "briefing");
  assert.equal(updated, 3, "Startseite, Dachsanierung and Kontakt are on the site");
  assert.equal(rows.length, before, "the upload creates no row and duplicates none");
  assert.deepEqual(
    [dach.page_type, dach.pillar_name, dach.keywords, dach.h1_options, dach.user_questions, dach.ki_prompt, dach.internal_link_targets, dach.main_keyword],
    ["unterseite", "Leistungen", { main: { text: "Dachsanierung Köln", volume: 90 }, secondary: [] }, ["Dachsanierung in Köln"], ["Was kostet eine Dachsanierung?"], "Förderung erwähnen.", ["Leistungen", "Fassadenreinigung"], "Dachsanierung Köln"],
    "the matched crawl row takes the Excel briefing",
  );
  assert.deepEqual(
    [dach.html, dach.state, dach.step, dach.cost_eur, dach.source, dach.source_url, dach.name],
    ["<p>Überarbeitet</p>", "fertig", 9, 1.25, "crawl", "https://x.de/leistungen/dachsanierung/", "Dachsanierung vom Meister"],
    "text, state, step, cost, source and live URL (so the crawled text) stay",
  );
  assert.equal(canEditContentPageType({ source: "crawl", page_role: dach.page_role as ContentPageRow["page_role"] }), true, "the Excel type stays editable on the briefed row");
  const tipps = rows.find((r) => r.slug === "tipps")!;
  assert.ok(tipps && tipps.page_role == null && tipps.keywords == null, "a crawled page the Excel does not name stays as it was");

  assert.deepEqual(await syncContentPagesFromStructure(mem.client, ORG), { synced: false, pages: 0 }, "the overview sync creates nothing in „Verbesserung“");
  assert.equal(rows.length, before);

  const listed = contentStructurePlanResult(await loadContentStructurePlan(mem.client, ORG));
  assert.equal(listed.crawled, true);
  assert.deepEqual(
    listed.missing.map((p) => [p.slug, p.name, p.path, p.page_type_label]),
    [
      ["leistungen", "Leistungen", "/leistungen", CONTENT_PAGE_TYPE_LABELS.hauptsilo],
      ["fassade", "Fassadenreinigung", "/leistungen/fassade", CONTENT_PAGE_TYPE_LABELS.unterseite],
    ],
    "listed: in the Seitenstruktur, not on the website",
  );
  assert.deepEqual([listed.structure?.mode, listed.structure?.pages, listed.matched, listed.on_site], ["crawl", 5, 3, 0]);

  const created = await createMissingContentPages(mem.client, ORG, ["fassade", "nicht-gelistet"]);
  assert.equal(created, 1, "only listed pages that are still missing are created");
  const fassade = rows.find((r) => r.slug === "fassade")!;
  assert.deepEqual(
    [fassade.source, fassade.source_url ?? null, fassade.page_type, fassade.name, (fassade.keywords as { main: { text: string } }).main.text, fassade.user_questions],
    ["structure", null, "unterseite", "Fassadenreinigung", "Fassadenreinigung", ["Wie oft reinigen?"]],
    "created like „Neue Website“: source structure, no live URL, with its briefing",
  );
  assert.equal(canEditContentPageType({ source: "structure" }), true, "the Excel type stays editable");
  assert.ok(!rows.some((r) => r.slug === "leistungen"), "a page that was not asked for is not created");
  assert.deepEqual(contentStructurePlanResult(await loadContentStructurePlan(mem.client, ORG)).missing.map((p) => p.slug), ["leistungen"]);

  // Excel first, then the crawl.
  const ORG2 = "00000000-0000-0000-0000-00000000ffff";
  const mem2 = memoryClient();
  mem2.tables.set("dt_website_structures", [structureRow(ORG2, "crawl")]);
  mem2.tables.set("dt_content_pages", []);
  const early = contentStructurePlanResult(await loadContentStructurePlan(mem2.client, ORG2));
  assert.equal(early.crawled, false, "no crawl yet");
  assert.deepEqual(early.missing.map((p) => p.slug), ["startseite", "leistungen", "dachsanierung", "fassade"], "without a crawl: every Excel page not in the table (Kontakt is never listed)");
  assert.deepEqual(await syncContentPagesFromStructure(mem2.client, ORG2), { synced: false, pages: 0 });
  assert.equal(mem2.tables.get("dt_content_pages")!.length, 0, "the upload alone inserts nothing");

  mem2.tables.set("dt_site_pages", livePages(ORG2));
  await syncContentPagesFromCrawl(mem2.client, ORG2);
  assert.equal(await applyStoredContentBriefing(mem2.client, ORG2), 3, "„Seiten übernehmen“ briefs the pages the Excel names");
  const dach2 = mem2.tables.get("dt_content_pages")!.find((r) => r.slug === "dachsanierung")!;
  assert.deepEqual([dach2.page_type, (dach2.keywords as { main: { text: string } }).main.text, dach2.source], ["unterseite", "Dachsanierung Köln", "crawl"]);
  dach2.page_type = "ratgeber";
  assert.equal(await applyStoredContentBriefing(mem2.client, ORG2), 0, "a second take-over does not brief the same rows again");
  assert.equal(dach2.page_type, "ratgeber");
  assert.deepEqual(contentStructurePlanResult(await loadContentStructurePlan(mem2.client, ORG2)).missing.map((p) => p.slug), ["leistungen", "fassade"]);

  // „Neue Website“ is unchanged: every row on upload.
  const ORG3 = "00000000-0000-0000-0000-000000001111";
  const mem3 = memoryClient();
  mem3.tables.set("dt_website_structures", [structureRow(ORG3, "structure")]);
  const synced = await syncContentPagesFromStructure(mem3.client, ORG3);
  assert.deepEqual(synced, { synced: true, pages: excel.length }, "„Neue Website“ creates every row");

  // A later upload under SEO → Struktur makes the stored briefing stale: the old sync rules apply.
  const ORG4 = "00000000-0000-0000-0000-000000002222";
  const mem4 = memoryClient();
  mem4.tables.set("dt_website_structures", [{ ...structureRow(ORG4, "crawl"), uploaded_at: "2026-10-16T10:00:00.000Z" }]);
  assert.equal((await loadContentStructurePlan(mem4.client, ORG4)).briefing, null);
  assert.equal((await syncContentPagesFromStructure(mem4.client, ORG4)).synced, true);
}

/** „Freigeben“ after the Endabnahme stopped for a placeholder; „Abschnitt ändern“ clears what the warning counts. */
async function runApproveAndEdit() {
  const ORG = "00000000-0000-0000-0000-000000003333";
  const mem = memoryClient();
  const client = mem.client as unknown as Parameters<typeof approveContentStep>[0];
  const gapHtml = renderBlocksHtml([
    { id: "intro", heading: "Keller", level: 1, html: "" },
    { id: "kosten", heading: "Kosten", level: 2, html: "<p>Ab [BITTE PRÜFEN: Preis].</p>" },
    { id: "ablauf", heading: "Ablauf", level: 2, html: "<p>Besichtigung, dann Angebot.</p>" },
  ]);
  const question = { kind: "missing", question: "Preis – was soll hier stehen?", block_id: "kosten", section: "Kosten", blocking: true };
  const waiting: ContentPageRow = { ...base, id: "p-wait", organisation_id: ORG, slug: "keller", state: "braucht_sie", step: CONTENT_STEP_ENDABNAHME, html: gapHtml, questions: [question] };
  mem.tables.set("dt_content_pages", [{ ...waiting }]);
  mem.tables.set("dt_content_steps", [{ page_id: "p-wait", step: CONTENT_STEP_ENDABNAHME, status: "waiting" }]);
  const row = mem.tables.get("dt_content_pages")![0]!;

  assert.deepEqual(await approveContentStep(client, waiting, 3, "u1"), { ok: false, status: 409, message: "Dieser Schritt wartet gerade nicht auf eine Freigabe." }, "only the step the page waits at");

  const edited = await editContentBlock(client, { ...waiting, findings: [{ title: "Preis", problem: "fehlt", proposal: "", severity: "high", severity_label: "Wichtig", block_id: "kosten" }] }, "kosten", "Ab 290 € pro Keller.");
  assert.equal(edited.ok, true);
  assert.deepEqual([row.questions, row.findings], [[], []], "„Abschnitt ändern“ settles the question and the open point of that Abschnitt");
  assert.equal(approveNeedsConfirm({ questions: row.questions as unknown[], findings: row.findings as unknown[] }), false, "then „Freigeben“ asks nothing");
  assert.doesNotMatch(String(row.html), /BITTE PRÜFEN/);

  const released = await approveContentStep(client, waiting, CONTENT_STEP_ENDABNAHME, "u1");
  assert.deepEqual(released, { ok: true, jobId: null });
  assert.deepEqual([row.state, row.released, row.released_by, row.questions], ["fertig", true, "u1", []], "after the Endabnahme „Freigeben“ releases");
  assert.equal(mem.tables.get("dt_content_steps")![0]!.status, "done");
}

runStoredPages()
  .then(() => runStopAndReset())
  .then(() => runResetTool())
  .then(() => runVerbesserung())
  .then(() => console.log("verbesserung store: ok"))
  .then(() => runApproveAndEdit())
  .then(() => console.log("freigeben and edit: ok"))
  .then(() => runAnalyseModel())
  .then(() => console.log("OK: content tests passed"))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
