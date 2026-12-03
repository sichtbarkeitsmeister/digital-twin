/**
 * Texte, Analyse step: the Hormozi building blocks and the content angle come from the topic
 * of THIS page, not from the avatar in general, so pages of one client stop getting the same
 * pain point. Checks the Analyse system prompt only; no network.
 * Run: npm run test:content-analyse-prompt
 */
import assert from "node:assert/strict";

import { contentStepSpec, type ContentPipelineContext } from "../lib/dt/content/pipeline/prompts";
import { CONTENT_STEP_ANALYSE } from "../lib/dt/content/pipeline/steps";
import { DEFAULT_CONTENT_TYPE_PROMPTS } from "../lib/dt/content/type-prompts";

const context = (patch: Partial<ContentPipelineContext["page"]> = {}, extra: Partial<ContentPipelineContext> = {}): ContentPipelineContext => ({
  organisationName: "Steiner Umzüge",
  page: {
    name: "Klaviertransport",
    path: "/klaviertransport",
    level: 1,
    url: null,
    source: "structure",
    page_role: "pillar",
    page_type: "hauptsilo",
    pillar_name: null,
    estimated_traffic: null,
    keywords: null,
    h1_options: [],
    user_questions: ["Was kostet ein Klaviertransport?"],
    ki_prompt: null,
    internal_link_targets: [],
    ...patch,
  },
  structureOutline: "",
  existingText: null,
  sections: [{ key: "unternehmen", label: "Unternehmen & Kern", current: "Steiner Umzüge aus Köln, Festpreis nach Besichtigung." }],
  settings: { anrede: "Sie", branche: "handwerk", tonalitaet: "herzlich", verbotene_woerter: [] },
  avatar: { name: "Familie Berg", role: "Privatkunde", beschreibung: "Zieht mit zwei Kindern innerhalb Kölns um." },
  typePrompts: { ...DEFAULT_CONTENT_TYPE_PROMPTS },
  notes: [],
  outputs: {},
  blocks: [],
  title: null,
  metaDescription: null,
  ...extra,
});

const variants: Array<[string, ContentPipelineContext]> = [
  ["structure", context()],
  ["crawl", context({ source: "crawl" })],
  ["upload", context({ source: "upload" })],
  ["standalone", context({ source: "standalone" })],
  ["no avatar", context({}, { avatar: null })],
];

for (const [label, ctx] of variants) {
  const { system } = contentStepSpec(CONTENT_STEP_ANALYSE, ctx);
  assert.ok(system.includes("Alle Bausteine gelten für das Thema DIESER Seite"), `${label}: Hormozi blocks are tied to this page`);
  assert.ok(system.includes("content_angle wählst du nach Thema"), `${label}: content_angle follows the page topic`);
  assert.ok(!system.includes("Nur aus Avatar und Anbieterfakten"), `${label}: old avatar-only rule is gone`);
  assert.ok(
    system.includes("Quellen in dieser Reihenfolge: Faktenauszug dieser Seite, Nutzerfragen, Seitenname, Keywords und KI-Prompt der Seite, dann die übrigen Anbieterfakten."),
    `${label}: source order`,
  );
  assert.ok(system.includes("Der Avatar bestimmt Blickwinkel, Sprache und Entscheidungsverhalten, nicht das Thema."), `${label}: avatar sets perspective, not topic`);
  // the new content_angle line sits directly after the Suchintention paragraph
  assert.match(system, /^Suchintention: .*Nur diese Werte\.\ncontent_angle wählst du nach Thema und Nutzerfragen dieser Seite, nicht nach dem Avatar\.\nKeywords: /m, `${label}: content_angle line after Suchintention`);
  // interpolations still resolve
  assert.doesNotMatch(system, /\$\{/, `${label}: no raw interpolation`);
}
console.log("analyse prompt: page topic drives Hormozi and content_angle: ok");
