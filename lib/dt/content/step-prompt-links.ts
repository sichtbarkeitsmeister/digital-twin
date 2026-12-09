/**
 * Which prompts a step of Texte reads, and where each one is edited: the links under
 * „Details“ in the page window („Prompt öffnen“, Textvorlage, Text-Prompt) and the anchors
 * of the cards they open. The cards and the links use the same functions below, so a link
 * never points at an id that no card carries.
 *
 * What the links say mirrors the code in `pipeline/prompts.ts`: every key of
 * `CONTENT_STEP_PROMPT_KEYS` has its own instruction under Globale Prompts; only the SEO
 * step adds the Text-Prompt and the Textvorlage of the page type (`seo()` there). Analyse,
 * Watermark Entfernung and Endabnahme have no editable prompt. Step numbers and names come
 * from `pipeline/steps.ts`, never from literals. Pure.
 */

import { contentPageTypeLabel, type ContentPageType } from "@/lib/dt/content/page-types";
import { contentStepByKey, type ContentStepKey } from "@/lib/dt/content/pipeline/steps";
import { isContentStepPromptKey, type ContentStepPromptKey } from "@/lib/dt/content/step-prompts";
import { TEXTER_PROMPT_HREF } from "@/lib/dt/content/texter-prompt";
import { contentTypePromptKeyFor, type ContentTypePromptKey } from "@/lib/dt/content/type-prompts";

export const GLOBAL_PROMPTS_PATH = "/dashboard/verwaltung/globale-prompts";
export const TEXTE_PATH = "/dashboard/verwaltung/texte";

/** Id of the Text-Prompt card (on Globale Prompts and on Texte). */
export const TEXTER_PROMPT_ANCHOR = "texter-prompt";
/** Id of the Textvorlagen card on Texte; the hash opens the card without picking a type. */
export const TYPE_PROMPTS_ANCHOR = "textvorlagen";

/** Shown instead of a link where the step has no editable prompt. */
export const CONTENT_STEP_PROMPT_FIXED_HINT = "Prompt fest im Code";

/** Id of a step's card under Globale Prompts („#schritt-prompt-geo“). */
export function contentStepPromptAnchor(key: ContentStepPromptKey): string {
  return `schritt-prompt-${key}`;
}

export function contentStepPromptHref(key: ContentStepPromptKey): string {
  return `${GLOBAL_PROMPTS_PATH}#${contentStepPromptAnchor(key)}`;
}

/** Which card set a Textvorlage belongs to: Texte's or the SEO tool's own (Verwaltung → SEO). */
export type ContentTypePromptsAnchorVariant = "texte" | "seo_tool";

/** Id of one type's field in the Textvorlagen card („#textvorlage-startseite“). */
export function contentTypePromptAnchor(key: ContentTypePromptKey, variant: ContentTypePromptsAnchorVariant = "texte"): string {
  return variant === "seo_tool" ? `seo-textvorlage-${key}` : `textvorlage-${key}`;
}

/**
 * The Textvorlage a page of this type is written with, on Texte (the card lives there, not
 * under Globale Prompts). `org` keeps the organisation of the page window selected.
 */
export function contentTypePromptHref(pageType: ContentPageType | null, organisationId?: string | null): string {
  const query = organisationId ? `?org=${encodeURIComponent(organisationId)}` : "";
  const anchor = pageType ? contentTypePromptAnchor(contentTypePromptKeyFor(pageType)) : TYPE_PROMPTS_ANCHOR;
  return `${TEXTE_PATH}${query}#${anchor}`;
}

/** „Schritt 2 · SEO“: the same number and name as the steps table of the page window. */
export function contentStepTitle(key: ContentStepKey): string {
  const def = contentStepByKey(key);
  return def ? `Schritt ${def.step} · ${def.name}` : "";
}

export type ContentStepPromptLinkKind = "step" | "type" | "texter";

export type ContentStepPromptLink = {
  kind: ContentStepPromptLinkKind;
  label: string;
  href: string;
  /** Tooltip: what the link opens. */
  title: string;
};

export type ContentStepPromptLinks = {
  links: ContentStepPromptLink[];
  /** The step has no editable prompt: show `CONTENT_STEP_PROMPT_FIXED_HINT` instead. */
  fixedInCode: boolean;
};

/** The links one row of „Details“ shows. */
export function contentStepPromptLinks(
  stepKey: string,
  page: { pageType: ContentPageType | null; organisationId?: string | null },
): ContentStepPromptLinks {
  if (!isContentStepPromptKey(stepKey)) return { links: [], fixedInCode: true };
  const title = contentStepTitle(stepKey);
  const links: ContentStepPromptLink[] = [
    {
      kind: "step",
      label: "Prompt öffnen",
      href: contentStepPromptHref(stepKey),
      title: `Globale Prompts: Anweisung für ${title}`,
    },
  ];
  if (stepKey === "seo") {
    const typeLabel = page.pageType ? contentPageTypeLabel(contentTypePromptKeyFor(page.pageType)) : null;
    links.push({
      kind: "type",
      label: typeLabel ? `Textvorlage: ${typeLabel}` : "Textvorlagen",
      href: contentTypePromptHref(page.pageType, page.organisationId),
      title: typeLabel
        ? `Texte: Textvorlage „${typeLabel}“, mit der ${title} diese Seite schreibt`
        : `Texte: Textvorlagen, die ${title} je Seitentyp liest`,
    });
    links.push({
      kind: "texter",
      label: "Text-Prompt",
      href: TEXTER_PROMPT_HREF,
      title: `Globale Prompts: allgemeine Regeln, die ${title} vor der Textvorlage liest`,
    });
  }
  return { links, fixedInCode: false };
}

/** The hash of a URL without „#“, decoded; empty when there is none. */
export function anchorFromHash(hash: string | null | undefined): string {
  const raw = (hash ?? "").replace(/^#/, "").trim();
  if (!raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
