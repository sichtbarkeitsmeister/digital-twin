/**
 * Texte: every step in „Details“ of the page window says where its prompt is edited. A step
 * with an editable instruction gets „Prompt öffnen“ (Globale Prompts, its card as hash), the
 * SEO step also the Textvorlage of the page type and the Text-Prompt (the only step whose
 * prompt contains them, see `seo()` in pipeline/prompts.ts), Analyse, Watermark Entfernung and
 * Endabnahme show „Prompt fest im Code“. Card titles carry the number and name from
 * pipeline/steps.ts, like the steps table. No network, no React.
 * Run: npm run test:content-step-prompt-links
 */
import assert from "node:assert/strict";

import { CONTENT_PAGE_TYPES } from "../lib/dt/content/page-types";
import { CONTENT_STEPS, contentStepByKey } from "../lib/dt/content/pipeline/steps";
import {
  CONTENT_STEP_PROMPT_FIXED_HINT,
  GLOBAL_PROMPTS_PATH,
  TEXTE_PATH,
  TEXTER_PROMPT_ANCHOR,
  TYPE_PROMPTS_ANCHOR,
  anchorFromHash,
  contentStepPromptAnchor,
  contentStepPromptHref,
  contentStepPromptLinks,
  contentStepTitle,
  contentTypePromptAnchor,
  contentTypePromptHref,
} from "../lib/dt/content/step-prompt-links";
import { CONTENT_STEP_PROMPT_KEYS, CONTENT_STEP_PROMPT_META } from "../lib/dt/content/step-prompts";
import { TEXTER_PROMPT_HREF } from "../lib/dt/content/texter-prompt";
import { CONTENT_TYPE_PROMPT_KEYS } from "../lib/dt/content/type-prompts";

const ORG = "6f1c2a9e-0000-4000-8000-000000000001";

// 1. Every editable step opens its own card; the hash is the card's id.
{
  for (const key of CONTENT_STEP_PROMPT_KEYS) {
    const { links, fixedInCode } = contentStepPromptLinks(key, { pageType: "unterseite", organisationId: ORG });
    assert.equal(fixedInCode, false, key);
    const step = links.find((l) => l.kind === "step");
    assert.ok(step, `${key} has „Prompt öffnen“`);
    assert.equal(step.label, "Prompt öffnen");
    assert.equal(step.href, `${GLOBAL_PROMPTS_PATH}#schritt-prompt-${key}`);
    assert.equal(step.href, contentStepPromptHref(key));
    assert.equal(anchorFromHash(new URL(step.href, "https://x.test").hash), contentStepPromptAnchor(key));
  }
  console.log("step prompt links: ok");
}

// 2. SEO adds the Textvorlage of the page's type and the Text-Prompt; no other step does.
{
  const seo = contentStepPromptLinks("seo", { pageType: "startseite", organisationId: ORG });
  assert.deepEqual(
    seo.links.map((l) => l.kind),
    ["step", "type", "texter"],
  );
  const type = seo.links.find((l) => l.kind === "type")!;
  assert.equal(type.label, "Textvorlage: Startseite");
  assert.equal(type.href, `${TEXTE_PATH}?org=${ORG}#textvorlage-startseite`);
  const texter = seo.links.find((l) => l.kind === "texter")!;
  assert.equal(texter.label, "Text-Prompt");
  assert.equal(texter.href, TEXTER_PROMPT_HREF);
  assert.equal(anchorFromHash(new URL(TEXTER_PROMPT_HREF, "https://x.test").hash), TEXTER_PROMPT_ANCHOR);

  // Every page type finds a template; „Nicht bearbeiten“ writes like an Unterseite.
  for (const pageType of CONTENT_PAGE_TYPES) {
    const href = contentTypePromptHref(pageType, ORG);
    const anchor = anchorFromHash(new URL(href, "https://x.test").hash);
    assert.ok(
      CONTENT_TYPE_PROMPT_KEYS.some((key) => contentTypePromptAnchor(key) === anchor),
      `${pageType} → ${anchor} is a field of the Textvorlagen card`,
    );
  }
  assert.ok(contentTypePromptHref("nicht_bearbeiten", ORG).endsWith("#textvorlage-unterseite"));
  // Without a type: the card itself, without a field.
  const untyped = contentStepPromptLinks("seo", { pageType: null, organisationId: ORG });
  assert.equal(untyped.links[1]!.label, "Textvorlagen");
  assert.equal(untyped.links[1]!.href, `${TEXTE_PATH}?org=${ORG}#${TYPE_PROMPTS_ANCHOR}`);
  assert.equal(contentTypePromptHref(null), `${TEXTE_PATH}#${TYPE_PROMPTS_ANCHOR}`);
  // The SEO tool's own card uses other ids, so the two sets never share one.
  assert.notEqual(contentTypePromptAnchor("startseite", "seo_tool"), contentTypePromptAnchor("startseite"));

  for (const key of CONTENT_STEP_PROMPT_KEYS.filter((k) => k !== "seo")) {
    const { links } = contentStepPromptLinks(key, { pageType: "startseite", organisationId: ORG });
    assert.deepEqual(
      links.map((l) => l.kind),
      ["step"],
      `${key} reads neither the Text-Prompt nor a Textvorlage`,
    );
  }
  console.log("SEO extra links: ok");
}

// 3. Steps without an editable prompt.
{
  const fixed = CONTENT_STEPS.filter((def) => !(CONTENT_STEP_PROMPT_KEYS as readonly string[]).includes(def.key)).map((d) => d.key);
  assert.deepEqual(fixed, ["analyse", "watermark", "endabnahme"]);
  for (const key of fixed) {
    assert.deepEqual(contentStepPromptLinks(key, { pageType: "unterseite" }), { links: [], fixedInCode: true }, key);
  }
  assert.equal(CONTENT_STEP_PROMPT_FIXED_HINT, "Prompt fest im Code");
  assert.deepEqual(contentStepPromptLinks("unbekannt", { pageType: null }), { links: [], fixedInCode: true });
  console.log("fixed in code: ok");
}

// 4. Card titles: same number and name as the steps table (CONTENT_STEPS), never a literal.
{
  for (const def of CONTENT_STEPS) {
    assert.equal(contentStepTitle(def.key), `Schritt ${def.step} · ${def.name}`);
  }
  for (const key of CONTENT_STEP_PROMPT_KEYS) {
    const def = contentStepByKey(key)!;
    assert.ok(def, key);
    assert.equal(CONTENT_STEP_PROMPT_META[key].step, def.step, `${key}: card meta and steps table agree on the number`);
    assert.equal(CONTENT_STEP_PROMPT_META[key].label, def.name, `${key}: card meta and steps table agree on the name`);
  }
  console.log("card titles: ok");
}

// 5. Hash parsing: with or without „#“, encoded, empty.
{
  assert.equal(anchorFromHash("#schritt-prompt-geo"), "schritt-prompt-geo");
  assert.equal(anchorFromHash("schritt-prompt-geo"), "schritt-prompt-geo");
  assert.equal(anchorFromHash("#textvorlage-ueber_uns"), "textvorlage-ueber_uns");
  assert.equal(anchorFromHash("#%74exter-prompt"), "texter-prompt");
  assert.equal(anchorFromHash("#%E0%A4%A"), "%E0%A4%A", "a broken escape is kept as it is");
  assert.equal(anchorFromHash(""), "");
  assert.equal(anchorFromHash(null), "");
  console.log("hash: ok");
}

console.log("OK: step prompt link tests passed");
