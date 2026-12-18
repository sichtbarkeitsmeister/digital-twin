/**
 * Prompts, tool schemas and output normalisation for the steps, ported from the rules of the
 * old Step-by-Step-Content-Agent (step1_analyse … step5_vermenschlichung). The
 * Aktualitätsprüfung (two calls, web search) has its own module, `aktualitaet.ts`, built from
 * the helpers exported here. Pure: no Supabase, no Anthropic client. `run-step.ts` wires them
 * to the model.
 *
 * Every step receives the same context blocks: the page with its Excel briefing, the
 * Anbieterfakten (only source of facts), the confirmed settings (Anrede, Branche,
 * Tonalität, verbotene Wörter), the avatar and the editor's notes.
 */

import { pendingChecksBlock, type ContentPendingCheck } from "@/lib/dt/content/pipeline/kunde-prueft";
import { BLOCKED_HEADING, blockedBlock, extractBlockedStatements } from "@/lib/dt/content/pipeline/blocked";
import { audienceBlockText } from "@/lib/dt/content/zielgruppen";
import { rephraseChunkKeywords } from "@/lib/dt/content/pipeline/rephrase-guard";
import { pageFactsBlock, type ContentPageFacts } from "@/lib/dt/content/pipeline/page-facts-model";
import { contentResearchBlock, hasResearchLists, researchQuestionKey, type ContentPageResearch } from "@/lib/dt/content/pipeline/research-model";
import {
  EXISTING_INVENTORY_DECISIONS,
  EXISTING_INVENTORY_EXCERPT_MAX,
  EXISTING_INVENTORY_MAX,
  normalizeExistingInventory,
  readExistingInventory,
  type ExistingInventoryPassage,
} from "@/lib/dt/content/pipeline/existing-inventory";
import type Anthropic from "@anthropic-ai/sdk";

import type { ContactPromptData } from "@/lib/dt/contact-data";
import type { ContentKnowledge } from "@/lib/dt/content/pipeline/questions";
import {
  CLIENT_WISHES_TEXT_MAX,
  CLIENT_WISH_MAX_CHARS,
  hasClientWishes,
  parseClientWishes,
  type ContentClientWishes,
} from "@/lib/dt/content/client-wishes";
import type { ContentPageKeywords } from "@/lib/dt/content/excel-structure";
import { firstContentGap, hasContentGap } from "@/lib/dt/content/pipeline/gaps";
import { CONTENT_BLOCK_ROLES, CONTENT_BLOCK_ROLE_MEANINGS, settleBlockRoles } from "@/lib/dt/content/block-roles";
import {
  brancheRuleGroup,
  contentTonalitaetText,
  type ContentTextSettings,
  type WorkshopAnbieterSection,
} from "@/lib/dt/content/mapping";
import {
  CONTENT_PAGE_ROLE_LABELS,
  CONTENT_PAGE_TYPE_LABELS,
  type ContentPageRole,
  type ContentPageType,
} from "@/lib/dt/content/page-types";
import { REPHRASE_SYSTEM, rephraseChunkHtml } from "@/lib/dt/content/pipeline/rephrase";
import { roleGuardApplies } from "@/lib/dt/content/pipeline/role-guard";
import {
  TRUST_ELEMENTS_BLOCK_ID,
  TRUST_ELEMENTS_MARKER,
  keepTrustElementsBlock,
  placeTrustElementsBlock,
} from "@/lib/dt/content/trust-elements";
import {
  CONTENT_STEP_AKTUALITAET,
  CONTENT_STEP_ANALYSE,
  CONTENT_STEP_ENDABNAHME,
  CONTENT_STEP_FAKTENCHECK,
  CONTENT_STEP_GEO,
  CONTENT_STEP_HORMOZI,
  CONTENT_STEP_LEKTORAT,
  CONTENT_STEP_SEO,
  CONTENT_STEP_VERMENSCHLICHUNG,
  CONTENT_STEP_WATERMARK,
} from "@/lib/dt/content/pipeline/steps";
import { blocksToPromptText, escapeHtml, htmlToPlainText, normalizeBlocks, type ContentTextBlock } from "@/lib/dt/content/render";
import {
  CONTENT_FLOSKELN,
  CONTENT_FUELLWOERTER,
  CONTENT_HERO_PLACEHOLDER,
  CONTENT_HERO_PLACEHOLDER_LEGACY,
  KEEP_RULES,
  fillContentStepPrompt,
  resolveContentStepPrompt,
  type ContentStepPromptKey,
  type ContentStepPrompts,
} from "@/lib/dt/content/step-prompts";
import { DEFAULT_TEXTER_PROMPT } from "@/lib/dt/content/texter-prompt";
import { renderContentTypePrompt, type ContentTypePrompts } from "@/lib/dt/content/type-prompts";
import type { ContentFinding, ContentFreshness, ContentPageSource, ContentQuestion } from "@/lib/dt/content/types";

/**
 * Where a page of the prompt comes from: the Excel structure, the crawl, or — only in the
 * standalone SEO and Hormozi tools (lib/dt/text-tools/seo.ts, hormozi.ts) — an upload with
 * a form. The third value never reaches `dt_content_pages`; it is a prompt-time label.
 */
export type ContentPipelinePageSource = ContentPageSource | "standalone";

export type ContentPipelinePage = {
  name: string;
  path: string | null;
  level: number;
  url?: string | null;
  source: ContentPipelinePageSource;
  page_role: ContentPageRole | null;
  /** Effective type (a row without one gets a guess before the prompt is built). */
  page_type: ContentPageType;
  pillar_name: string | null;
  estimated_traffic: number | null;
  keywords: ContentPageKeywords | null;
  h1_options: string[];
  user_questions: string[];
  ki_prompt: string | null;
  internal_link_targets: string[];
  /** The targets were derived from the table of pages (the Seitenstruktur named none). */
  internal_link_targets_derived?: boolean;
};

export type ContentPipelineContext = {
  organisationName: string;
  page: ContentPipelinePage;
  /** The other pages of the organisation (name, type, keyword) for cannibalisation and deferred questions. */
  structureOutline: string;
  /**
   * Current text of the live page for pages taken over from the crawl; for a page with an
   * uploaded Word file that file's text (headings as Markdown); for a standalone page the
   * uploaded material (briefing or old text); null otherwise.
   */
  existingText: string | null;
  sections: WorkshopAnbieterSection[];
  settings: ContentTextSettings;
  avatar: { name: string; role: string; beschreibung: string } | null;
  /**
   * Zielgruppen of this page (`dt_content_pages.zielgruppen`): when set, every step gets them
   * instead of `avatar` (the Standard-Zielgruppe). Primary sets the address, secondary is served along.
   */
  audience?: {
    primary: Array<{ name: string; role: string; beschreibung: string }>;
    secondary: Array<{ name: string; role: string; beschreibung: string }>;
  } | null;
  /** The agency's writing recipes per page type („Textvorlagen“); only the SEO step reads them. */
  typePrompts: ContentTypePrompts;
  /**
   * General rules for every page type (Globale Prompts → Texter). Only the SEO step reads
   * them; a missing value means the code default.
   */
  texterPrompt?: string;
  /**
   * The editable step instructions (Globale Prompts → SEO … Lektorat). A missing or empty
   * one means the built-in default; the locked rules and the tool schema are added in code.
   */
  stepPrompts?: Partial<ContentStepPrompts>;
  /** Human notes from "Mit Anmerkung wiederholen", oldest first. */
  notes: string[];
  /**
   * The organisation's Kontaktdaten, filled fields only (`contactPromptData`), read fresh for
   * every step. Confirmed facts; SEO, Faktencheck, GEO, Hormozi and the Endabnahme see them.
   * The standalone tools have none.
   */
  contact?: ContactPromptData | null;
  /**
   * „Hinweise zum Texten“ (stored as `client_wishes`): the organisation's (`dt_content_settings.client_wishes`) and this page's
   * (`dt_content_pages.client_wishes`), one wish per entry, read fresh for every step. Every
   * step that writes text gets them, and the Watermark step of Texte; the standalone tools never.
   */
  wishes?: ContentClientWishes;
  /**
   * Answers to „Fragen zum Unternehmen“ that are no Kontaktdaten field: confirmed facts for
   * every later step, shown in the Anbieterfakten block as „Antworten des Kunden“.
   */
  customerAnswers?: Array<{ question: string; answer: string }>;
  /**
   * The page's „Faktenauszug“ from the customer's conversations (`page-facts-model.ts`); part of
   * the Anbieterfakten block of every step. Null on pages started before it existed and in the
   * standalone tools.
   */
  pageFacts?: ContentPageFacts | null;
  /**
   * The Recherche made before the Analyse (`research-model.ts`): the users' questions and the
   * ranking pages' angles from a web search; only the Analyse reads them, for content_angle and
   * fanout_questions, never as facts. Its live text is `existingText`. Null on pages whose
   * Analyse ran before it existed, with `DT_CONTENT_RESEARCH=off`, and in the standalone tools.
   */
  research?: ContentPageResearch | null;
  /** Questions answered with „KUNDE PRÜFT“ and their placeholders; part of the Anbieterfakten block. */
  pendingChecks?: ContentPendingCheck[];
  /** What is known for the question rules (Kontaktdaten, pool, notes, Anbieterfakten); the pipeline only. */
  knowledge?: ContentKnowledge;
  /**
   * The Aktualitätsprüfung's state on this page (`dt_content_pages.freshness`). GEO reads its
   * `pending_sections` after a send-back; the standalone tools have none.
   */
  freshness?: ContentFreshness;
  /** Open points on the page (`dt_content_pages.findings`); the Endabnahme lists the ones still open. */
  openFindings?: ContentFinding[];
  /** Open points the editor left as they are („So lassen“, `question_stop.kept`): the Endabnahme does not report them again. */
  keptFindings?: ReadonlyArray<{ title: string; problem: string; block_id: string | null }>;
  /** Normalised outputs of earlier steps, by step number. */
  outputs: Partial<Record<number, unknown>>;
  /** Current text (page HTML parsed into blocks); empty before the SEO step. */
  blocks: ContentTextBlock[];
  title: string | null;
  metaDescription: string | null;
};

// --- allowed values of the Analyse (from the old step1_analyse rules) --------------------------

export const CONTENT_INTENTS = ["informationell", "navigational", "transaktional", "kommerziell-vergleichend"] as const;
export const CONTENT_INTENT_MODIFIERS = ["lokal", "problemorientiert", "ymyl"] as const;
export const CONTENT_JOURNEY_PHASES = [
  "problembewusstsein",
  "loesungssuche",
  "anbietervergleich",
  "entscheidung",
  "nach_dem_auftrag",
] as const;
export const CONTENT_CONVERSION_GOALS = [
  "anfrage",
  "anruf",
  "termin",
  "angebot",
  "rueckruf",
  "newsletter",
  "download",
  "weiterlesen",
] as const;
export const CONTENT_ANGLES = [
  "problem_loesung",
  "ablauf_und_prozess",
  "vergleich_und_entscheidung",
  "lokaler_anbieter",
  "vertrauen_und_beweise",
  "kosten_und_preis",
  "ratgeber_und_anleitung",
  "checkliste",
] as const;
export const CONTENT_QUESTION_SOURCES = ["Spalte H", "Recherche", "Avatar", "Anbieterfakten"] as const;

export {
  EXISTING_INVENTORY_DECISIONS,
  EXISTING_INVENTORY_EXCERPT_MAX,
  EXISTING_INVENTORY_MAX,
  normalizeExistingInventory,
  readExistingInventory,
  type ExistingInventoryPassage,
};

export type AnalyseOutput = {
  intent: { primary: (typeof CONTENT_INTENTS)[number]; modifiers: (typeof CONTENT_INTENT_MODIFIERS)[number][] };
  journey_phase: (typeof CONTENT_JOURNEY_PHASES)[number];
  conversion_goal: (typeof CONTENT_CONVERSION_GOALS)[number];
  content_angle: (typeof CONTENT_ANGLES)[number];
  main_keyword: string;
  secondary_keywords: string[];
  main_question: string;
  fanout_questions: Array<{ question: string; source: string; theme: string }>;
  deferred_questions: Array<{ question: string; link_to: string; short_answer_hint: string }>;
  dropped_questions: Array<{ question: string; reason: string }>;
  hormozi: {
    traumziel: string;
    hauptschmerz: string;
    groesste_huerde: string;
    /** The Avatar's 2–4 main objections, in his order (since 12.11.; older outputs have none). */
    einwaende?: string[];
    moeglicher_beweis: string;
    gewuenschter_cta: string;
  };
  usable_facts: string[];
  missing_facts: string[];
  assumptions: string[];
  /**
   * The page's existing text in passages, each with keep / rewrite / drop. Only on pages with an
   * existing text (crawl with a live URL, or an uploaded Word file); older outputs have none.
   */
  existing_inventory?: ExistingInventoryPassage[];
};

/** At most this many fan-out questions are marked for the Fragen-Abschnitt („FAQ:“). */
export const CONTENT_FAQ_MAX = 6;

const FAQ_THEME_RE = /^\s*FAQ\s*:\s*/i;

/** Beyond the first six questions marked „FAQ:“ the mark goes: they are answered in the text. */
export function limitFaqThemes(fanout: AnalyseOutput["fanout_questions"]): AnalyseOutput["fanout_questions"] {
  let faq = 0;
  return fanout.map((q) => {
    if (!FAQ_THEME_RE.test(q.theme)) return q;
    faq += 1;
    return faq <= CONTENT_FAQ_MAX ? q : { ...q, theme: q.theme.replace(FAQ_THEME_RE, "") };
  });
}

export type TextOutput = {
  blocks: ContentTextBlock[];
  title: string | null;
  meta_description: string | null;
};

export type SelfScore = { direktheit: number; rhythmus: number; vertrauen: number; natuerlichkeit: number; dichte: number };
export type VermenschlichungOutput = TextOutput & { self_score: SelfScore | null };
export type FaktencheckOutput = { findings: ContentFinding[]; questions: ContentQuestion[] };
export type LektoratOutput = TextOutput & { final_findings: ContentFinding[] };
export type EndabnahmeOutput = { unresolved: ContentFinding[]; summary: string };

export type ContentStepSpec = {
  system: string;
  user: string;
  tool: Anthropic.Tool;
  maxTokens: number;
  normalize: (json: unknown, context: ContentPipelineContext) => unknown;
  /**
   * Optional second attempt inside the same step: returns the extra instruction for the
   * retry when the first output is not good enough, null when it is. At most one retry.
   */
  retryHint?: (output: unknown) => string | null;
  /** Ranks two outputs of the same step; the higher one is kept after a retry. */
  score?: (output: unknown) => number;
};

// Defined with the editable step defaults (step-prompts.ts), which quote them; kept importable from here.
export { CONTENT_FLOSKELN, CONTENT_FUELLWOERTER, CONTENT_HERO_PLACEHOLDER, CONTENT_HERO_PLACEHOLDER_LEGACY, KEEP_RULES };
export const CONTENT_HERO_BLOCK_ID = "hero";
/** Sum of the five self-scores (1–10 each) under which the Vermenschlichung tries once more. */
export const CONTENT_SELF_SCORE_MIN = 35;

/**
 * How much of one Anbieter section the prompts read: all of it. The workshop evaluation stores
 * up to 24,000 characters per point (`POINT_TEXT_MAX` in workshop-model.ts); the former 6,000
 * dropped the rest of a long point (several workshops, many Leistungen) without a word.
 */
const MAX_SECTION_CHARS = 24_000;
/** The avatar's description (`avatarTextForContent`); fits nine in ten avatar texts whole. */
/** A confirmed answer of the customer; long ones (a price list, a procedure) used to be cut at 1,000. */
const MAX_CUSTOMER_ANSWER_CHARS = 4_000;
const MAX_AVATAR_CHARS = 20_000;
const MAX_OUTLINE_CHARS = 5_000;
/** The live page's text; 6,000 characters (about 900 words) cut a normal service page in half. */
const MAX_EXISTING_TEXT_CHARS = 20_000;
/** An upload in the standalone SEO tool is the whole briefing, so it may be longer than a crawl excerpt. */
export const MAX_STANDALONE_MATERIAL_CHARS = 30_000;
/**
 * How much of an earlier step's result (Analyse, Faktencheck, Lektorat) a prompt quotes. It used
 * to be cut at 12,000 characters in the middle of the JSON, and the Analyse's `usable_facts`
 * stand at its end. Now whole list entries go first (`shrinkStepOutput`).
 */
export const MAX_OUTPUT_CHARS = 40_000;

const SEVERITY_LABELS: Record<string, string> = {
  high: "Wichtig",
  medium: "Mittel",
  low: "Hinweis",
};

// --- helpers --------------------------------------------------------------------------------

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max)}\n… (gekürzt)` : t;
}

function str(value: unknown, max = 2_000): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function strList(value: unknown, max = 30): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => str(v, 400))
    .filter(Boolean)
    .slice(0, max);
}

function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function dedupeText(values: readonly string[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const key = v.trim().toLowerCase().replace(/[?!.\s]+$/g, "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(v.trim());
    if (out.length >= max) break;
  }
  return out;
}

/** At most this many findings and questions of one answer are kept; the Faktencheck's schema says so too. */
export const CONTENT_MAX_FINDINGS = 30;
export const CONTENT_MAX_QUESTIONS = 20;

export function normalizeFindings(raw: unknown, knownBlockIds: ReadonlySet<string>): ContentFinding[] {
  if (!Array.isArray(raw)) return [];
  const out: ContentFinding[] = [];
  for (const item of raw.slice(0, CONTENT_MAX_FINDINGS)) {
    const r = rec(item);
    const title = str(r.title, 200);
    const problem = str(r.problem, 1_000);
    if (!title && !problem) continue;
    const severity = ["high", "medium", "low"].includes(String(r.severity)) ? String(r.severity) : "medium";
    const blockId = str(r.block_id, 80);
    out.push({
      title: title || problem.slice(0, 80),
      problem,
      proposal: str(r.proposal, 1_000),
      severity,
      severity_label: SEVERITY_LABELS[severity] ?? "Mittel",
      block_id: knownBlockIds.has(blockId) ? blockId : null,
    });
  }
  return out;
}

export function normalizeQuestions(raw: unknown, knownBlockIds: ReadonlySet<string>): ContentQuestion[] {
  if (!Array.isArray(raw)) return [];
  const out: ContentQuestion[] = [];
  for (const item of raw.slice(0, CONTENT_MAX_QUESTIONS)) {
    const r = rec(item);
    const question = str(r.question, 600);
    if (!question) continue;
    const blockId = str(r.block_id, 80);
    const excerpt = str(r.excerpt, 500) || null;
    const given = str(r.placeholder, 200) || null;
    // Seen in a real run: the expected answer in `placeholder`, the text's placeholder in `excerpt`.
    const placeholder = given && hasContentGap(given) ? given : (excerpt ? firstContentGap(excerpt) : null) ?? given;
    out.push({
      kind: ["fact", "decision", "missing", "outdated"].includes(String(r.kind)) ? String(r.kind) : "fact",
      question,
      field: str(r.field, 80) || null,
      placeholder,
      block_id: knownBlockIds.has(blockId) ? blockId : null,
      excerpt,
      blocking: r.blocking !== false,
      ...(r.scope === "firma" || r.scope === "seite" ? { scope: r.scope } : {}),
      ...(["high", "medium", "low"].includes(String(r.severity)) ? { severity: String(r.severity) } : {}),
      ...(r.grundlegend === true ? { grundlegend: true } : {}),
    });
  }
  return out;
}

function blockIds(blocks: readonly ContentTextBlock[]): Set<string> {
  return new Set(blocks.map((b) => b.id));
}

/** The text a rewriting step starts from; the whole pipeline context or the GEO tool's. */
export type ContentCurrentText = Pick<ContentPipelineContext, "blocks" | "title" | "metaDescription">;

export function normalizeTextOutput(json: unknown, context: ContentCurrentText): TextOutput {
  const r = rec(json);
  const blocks = normalizeBlocks(r.blocks);
  return {
    blocks: blocks.length > 0 ? blocks : context.blocks,
    title: str(r.title, 200) || context.title,
    meta_description: str(r.meta_description, 400) || context.metaDescription,
  };
}

export function isHeroPlaceholder(block: ContentTextBlock | null | undefined): boolean {
  if (!block) return false;
  return /\[HERO\b/i.test(`${block.heading ?? ""} ${block.html}`);
}

/**
 * The hero section as the SEO step leaves it: nothing but the placeholder (either spelling,
 * in the heading or the body). A hero Hormozi filled, or one an editor wrote into, is not.
 */
export function isEmptyHeroPlaceholder(block: ContentTextBlock | null | undefined): boolean {
  if (!block) return false;
  const text = `${block.heading ?? ""} ${htmlToPlainText(block.html)}`.replace(/\s+/g, " ").trim();
  return /^\[\s*HERO\b[^\]]*\]$/i.test(text);
}

export function heroBlock(blocks: readonly ContentTextBlock[]): ContentTextBlock | null {
  return blocks.find((b) => b.id === CONTENT_HERO_BLOCK_ID) ?? null;
}

/**
 * The hero is the page's H1: the block `hero` with level 1 (the agency's Textvorlagen since
 * November: `hero` = the short SEO-H1, html empty; `zusammenfassung` = the Hero-Überschrift as
 * H2). The older recipe used `hero` as a slot under the H1 that Hormozi filled.
 */
export function isHeroH1(block: ContentTextBlock | null | undefined): boolean {
  return Boolean(block && block.id === CONTENT_HERO_BLOCK_ID && block.level === 1);
}

/**
 * The SEO step's blocks. With the hero as the H1 (current Textvorlagen) the text stays exactly as
 * the model wrote it. With the older recipe the hero slot sits right under the first block: the
 * model's own hero is reset to the placeholder, a missing one is inserted.
 *
 * No level is ever changed here. It used to set the first remaining block to level 1, which
 * dropped the SEO-H1 (`hero`, level 1) and made the Hero-Überschrift the H1 (11.11.). A text
 * without a level-1 block is reported by the step (`missingH1Finding`), never repaired by
 * promoting another heading.
 */
export function ensureHeroPlaceholder(blocks: readonly ContentTextBlock[]): ContentTextBlock[] {
  if (blocks.some(isHeroH1)) return [...blocks];
  const placeholder: ContentTextBlock = { id: CONTENT_HERO_BLOCK_ID, heading: CONTENT_HERO_PLACEHOLDER, level: 2, html: "" };
  const rest = blocks.filter((b) => b.id !== CONTENT_HERO_BLOCK_ID);
  if (rest.length === 0) return [];
  const [first, ...others] = rest;
  return [first!, placeholder, ...others];
}

/**
 * Later rewrites must not lose the hero block. When the model dropped it, the previous version
 * returns where it was: as the first block when it is the H1 (then no other block stays an H1),
 * else right after the first block (older recipe: GEO/Lektorat keep the placeholder, Hormozi fills it).
 */
export function keepHeroBlock(blocks: readonly ContentTextBlock[], previous: readonly ContentTextBlock[]): ContentTextBlock[] {
  const before = heroBlock(previous);
  if (!before || heroBlock(blocks) || blocks.length === 0) return [...blocks];
  if (isHeroH1(before)) {
    return [{ ...before }, ...blocks.map((b) => (b.level === 1 ? { ...b, level: 2 as const } : b))];
  }
  const [first, ...others] = blocks;
  return [first!, { ...before }, ...others];
}

/** The open point a text step reports when its text has no H1 (no block with level 1). */
export function missingH1Finding(blocks: readonly ContentTextBlock[]): ContentFinding | null {
  if (blocks.length === 0 || blocks.some((b) => b.level === 1)) return null;
  return {
    title: "H1 fehlt",
    problem: `Der Text hat keinen Abschnitt mit Ebene 1 (H1). Der erste Abschnitt ist „${blocks[0]!.heading?.trim() || blocks[0]!.id}“ auf Ebene ${blocks[0]!.level}. Es wurde keine andere Überschrift zur H1 hochgestuft.`,
    proposal: "Die SEO-H1 als ersten Abschnitt (id hero, Ebene 1) ergänzen, z. B. über „Mit Anmerkung wiederholen“ ab Schritt 2, oder den Abschnitt von Hand ändern.",
    severity: "high",
    severity_label: "Wichtig",
    block_id: null,
  };
}

/**
 * Hormozi's hero (older recipe): one sentence as a paragraph, no heading, so the H1 stays the only
 * H1 and no H2 carries marketing copy. A sentence the model put into the heading moves into the
 * body. A hero that is the H1 is left as it is.
 */
export function settleHeroSentence(blocks: readonly ContentTextBlock[]): ContentTextBlock[] {
  return blocks.map((b) => {
    // The hero as the H1 (current Textvorlagen) keeps its heading: it is the page title.
    if (b.id !== CONTENT_HERO_BLOCK_ID || isHeroPlaceholder(b) || isHeroH1(b)) return b;
    const heading = b.heading?.trim() ?? "";
    if (!heading) return { ...b, heading: null, level: 2 };
    const body = b.html.trim();
    const alreadyInBody = body.toLowerCase().includes(heading.toLowerCase());
    const html = alreadyInBody ? body : `<p><strong>${escapeHtml(heading)}</strong></p>${body ? `\n${body}` : ""}`;
    return { ...b, heading: null, level: 2, html };
  });
}

// --- shared prompt parts ----------------------------------------------------------------------
// Exported for the standalone GEO and Hormozi tools (lib/dt/text-tools/geo.ts, hormozi.ts),
// which build the same blocks around an uploaded text instead of a page of the pipeline.

export function anbieterBlock(context: Pick<ContentPipelineContext, "sections"> & Partial<Pick<ContentPipelineContext, "customerAnswers" | "pageFacts" | "pendingChecks">>): string {
  const filled = context.sections.filter((s) => s.current.trim());
  const answers = (context.customerAnswers ?? []).filter((a) => a.question.trim() && a.answer.trim());
  const answersPart = answers.length
    ? [`### Antworten des Kunden (bestätigt)\n${answers.map((a) => `- ${clip(a.question, 400)} → ${clip(a.answer, MAX_CUSTOMER_ANSWER_CHARS)}`).join("\n")}`]
    : [];
  const pendingPart = pendingChecksBlock(context.pendingChecks) ? [pendingChecksBlock(context.pendingChecks)] : [];
  const excerpt = pageFactsBlock(context.pageFacts);
  const excerptPart = excerpt ? [excerpt] : [];
  // Statements the evaluation marks as blocked, pulled out so no step can overlook the note.
  const blocked = blockedBlock(extractBlockedStatements(filled));
  const blockedPart = blocked ? [blocked] : [];
  if (filled.length === 0 && answersPart.length === 0 && excerptPart.length === 0 && pendingPart.length === 0) return "## Anbieterfakten\n(keine)";
  return [
    "## Anbieterfakten aus Fragebogen und Kundengesprächen (einzige Quelle für Tatsachen)",
    ...filled.map((s) => `### ${s.label}\n${clip(s.current, MAX_SECTION_CHARS)}`),
    ...answersPart,
    ...pendingPart,
    ...excerptPart,
    ...blockedPart,
  ].join("\n\n");
}

export function settingsBlock(settings: ContentTextSettings): string {
  const forbidden = settings.verbotene_woerter.length
    ? settings.verbotene_woerter.map((w) => `„${w}“`).join(", ")
    : "keine";
  return [
    "## Vorgaben",
    `Anrede: ${settings.anrede === "Du" ? "Du (Leser werden geduzt)" : "Sie (Leser werden gesiezt)"}`,
    `Branche: ${settings.branche || "nicht angegeben"}`,
    `Tonalität: ${contentTonalitaetText(settings.tonalitaet)}`,
    `Verbotene Wörter (dürfen nirgends vorkommen, auch nicht in Überschriften): ${forbidden}`,
  ].join("\n");
}

/** The free-text branch picks one of three rule groups; the text itself is in the Vorgaben block. */
export function brancheRules(settings: ContentTextSettings): string {
  switch (brancheRuleGroup(settings.branche)) {
    case "rechtsanwalt":
      return "Branchenregel Kanzlei: keine Erfolgsversprechen, keine Garantien zum Ausgang eines Verfahrens, keine Superlative wie „der beste Anwalt“. Fachgebiete nur nennen, wenn sie in den Anbieterfakten stehen.";
    case "arzt":
      return "Branchenregel Praxis (Heilmittelwerbegesetz): keine Heilversprechen, keine Erfolgsquoten, keine Vorher-nachher-Vergleiche, keine Angst machenden Formulierungen. Behandlungen nur nennen, wenn sie in den Anbieterfakten stehen.";
    default:
      return "Branchenregel Dienstleistung & Handwerk: Preise, Fristen und Garantien nur so, wie sie in den Anbieterfakten stehen. Keine erfundenen Referenzen oder Zahlen.";
  }
}

/** The Analyse's rule for a page with several Zielgruppen (with its line break); empty otherwise. */
export function analyseAudienceRule(context: Partial<Pick<ContentPipelineContext, "audience">>): string {
  const a = context.audience;
  if (!a || a.primary.length + a.secondary.length < 2) return "";
  return "Bei mehreren Zielgruppen: traumziel, hauptschmerz, groesste_huerde und einwaende kommen aus der primären Zielgruppe. Einen wichtigen Einwand einer sekundären Zielgruppe darfst du in einwaende ergänzen, mit ihrem Namen in Klammern.\n";
}

/**
 * The Zielgruppen of the page, each profile complete (never shortened). The block's size is
 * checked against CONTENT_AUDIENCE_MAX_CHARS before any call (`audienceBudget`): over it, the
 * step fails with the explanation instead of cutting a profile.
 */
export function avatarBlock(context: Pick<ContentPipelineContext, "avatar"> & Partial<Pick<ContentPipelineContext, "audience">>): string {
  const audience = context.audience;
  if (audience && audience.primary.length > 0) return audienceBlockText(audience);
  if (!context.avatar) return "## Avatar (Wunschkunde)\n(kein Avatar hinterlegt)";
  return [
    "## Avatar (Wunschkunde, für den der Text geschrieben wird)",
    `Name: ${context.avatar.name}`,
    context.avatar.role ? `Rolle: ${context.avatar.role}` : "",
    clip(context.avatar.beschreibung, MAX_AVATAR_CHARS),
  ]
    .filter(Boolean)
    .join("\n");
}

function keywordText(k: { text: string; volume?: number }): string {
  return k.volume != null ? `${k.text} (${k.volume}/Monat)` : k.text;
}

function list(items: readonly string[]): string {
  return items.map((i) => `- ${i}`).join("\n");
}

/** Which briefing the page's keywords, H1 options and questions come from, as the prompt names it. */
function briefingLabel(page: Pick<ContentPipelinePage, "source">): string {
  return page.source === "standalone" ? "aus dem Briefing" : "aus der Excel";
}

/**
 * Where the page's set keywords come from, as the prompt names it: the briefing (Excel), the
 * Zwilling's keyword analysis or the editor's own entry. All three are set and not replaced.
 */
function keywordLabel(page: Pick<ContentPipelinePage, "source" | "keywords">): string {
  if (page.keywords?.source === "analyse") return "aus der Keyword-Analyse";
  if (page.keywords?.source === "manuell") return "von der Redaktion";
  return briefingLabel(page);
}

/** A page whose existing text is an uploaded Word file: the website is not live yet. */
const UPLOAD_SOURCE_WORDING = "aus der hochgeladenen Word-Datei (Website noch nicht live)";

function sourceLine(page: ContentPipelinePage): string {
  if (page.source === "structure") return "Excel-Seitenstruktur (Briefing der Redaktion)";
  if (page.source === "upload") {
    return page.page_role
      ? `Bestehender Text ${UPLOAD_SOURCE_WORDING} mit Briefing aus der Excel-Seitenstruktur`
      : `Bestehender Text ${UPLOAD_SOURCE_WORDING}; kein Briefing, Keywords und Fragen werden hier erarbeitet`;
  }
  // A crawl page that a Seitenstruktur matched („Verbesserung“): only the Excel sets a role.
  if (page.source === "crawl" && page.page_role) {
    return "Bestehende Website (Crawl) mit Briefing aus der Excel-Seitenstruktur";
  }
  if (page.source === "standalone") {
    return "eigenständiges SEO-Werkzeug (Briefing-Formular und ggf. hochgeladenes Material; keine Seitenstruktur, keine anderen Seiten bekannt)";
  }
  return "Crawl der bestehenden Website (kein Briefing, Keywords und Fragen werden hier erarbeitet)";
}

// --- the existing text as a source: inventory of the Analyse ------------------------------------

/**
 * The page has an existing text the Analyse sorts into keep / rewrite / drop: a crawl page with
 * its live text or a page with an uploaded Word file. Never the standalone tools, whose upload is
 * briefing material, and never a page without text.
 */
export function inventoriesExistingText(context: Pick<ContentPipelineContext, "page" | "existingText">): boolean {
  return (context.page.source === "crawl" || context.page.source === "upload") && Boolean(context.existingText?.trim());
}

/**
 * The prompts treat the existing text as a source: the page has one, and the Analyse is still to
 * come or has inventoried it. An Analyse from before the inventory leaves everything as it was.
 */
function existingTextIsSource(context: Pick<ContentPipelineContext, "page" | "existingText"> & { outputs?: ContentPipelineContext["outputs"] }): boolean {
  if (!inventoriesExistingText(context)) return false;
  const analyse = context.outputs?.[CONTENT_STEP_ANALYSE];
  return !analyse || readExistingInventory(analyse) !== null;
}

/** The passages the Analyse kept („keep“); empty without an inventory. */
export function keptPassages(context: { outputs?: ContentPipelineContext["outputs"] }): ExistingInventoryPassage[] {
  return (readExistingInventory(context.outputs?.[CONTENT_STEP_ANALYSE]) ?? []).filter((p) => p.decision === "keep");
}

export const KEPT_PASSAGES_HEADING = "## Übernommene Inhalte der bisherigen Seite (müssen erhalten bleiben)";

/**
 * The passages of the existing text the Analyse kept, one line each: „- [p3] Thema: Wortlaut“.
 * Empty string when there are none (no existing text, an older Analyse, nothing kept).
 */
export function keptPassagesBlock(context: { outputs?: ContentPipelineContext["outputs"] }): string {
  const kept = keptPassages(context);
  if (kept.length === 0) return "";
  const line = (text: string) => text.replace(/\s+/g, " ").trim();
  return [KEPT_PASSAGES_HEADING, ...kept.map((p) => `- [${p.id}] ${line(p.topic) || "ohne Thema"}: ${line(p.excerpt)}`)].join("\n");
}

/** Locked rule of the SEO step when passages were kept. */
export const KEPT_PASSAGES_SEO_RULE =
  "Übernommene Inhalte (feste Regel): Jede Passage unter „Übernommene Inhalte“ kommt mit allen Aussagen, Zahlen und Namen in einen passenden Abschnitt; die Formulierung darfst du anpassen. Passagen mit drop verwendest du nicht.";
/** Locked rule of GEO, Aktualitätsprüfung, Hormozi, Vermenschlichung and Lektorat when passages were kept. */
export const KEPT_PASSAGES_KEEP_RULE = "Übernommene Inhalte (feste Regel): Aussagen, Zahlen und Namen aus „Übernommene Inhalte“ bleiben erhalten.";
/** Locked rule of the Faktencheck when passages were kept. */
export const KEPT_PASSAGES_FAKTENCHECK_RULE =
  "Übernommene Inhalte (feste Regel): Aussagen aus „Übernommene Inhalte“ sind belegt und kein Befund „unbelegt“.";

/** The rule as a list for `stepSystem`'s extras: empty when nothing was kept, so such pages read as before. */
export function keptPassagesRules(context: { outputs?: ContentPipelineContext["outputs"] }, rule: string): string[] {
  return keptPassages(context).length > 0 ? [rule] : [];
}

/** Fakten-Satz of the existing text in the page block: keep passages count, the rest as before. */
const EXISTING_TEXT_FACTS_RULE =
  "Fakten aus Passagen, die die Analyse mit keep markiert, gelten als belegt, außer sie widersprechen den Anbieterfakten oder stehen unter „Gesperrt“. Alles andere gilt nur, wenn es auch in den Anbieterfakten steht.";

function existingTextBlock(context: ContentPipelineContext): string {
  const { page } = context;
  if (!context.existingText) return "";
  if (page.source === "standalone") {
    return `\n## Hochgeladenes Material (Briefing oder bisheriger Text, nur zur Orientierung)\nThema, Umfang, Begriffe, Aufbau. Fakten daraus gelten nur, wenn sie auch in den Anbieterfakten oder den Anmerkungen der Redaktion stehen – sonst sind sie unbelegt und bekommen [BITTE PRÜFEN: …].\n${clip(context.existingText, MAX_STANDALONE_MATERIAL_CHARS)}`;
  }
  const source = existingTextIsSource(context);
  if (page.source === "upload") {
    return source
      ? `\n## Bisheriger Text der Seite (${UPLOAD_SOURCE_WORDING})\nSo hat der Kunde die Seite bisher geschrieben: Thema, Umfang, Begriffe, Aufbau. ${EXISTING_TEXT_FACTS_RULE}\n${clip(context.existingText, MAX_STANDALONE_MATERIAL_CHARS)}`
      : `\n## Bisheriger Text der Seite (${UPLOAD_SOURCE_WORDING}; nur zur Orientierung)\nSo hat der Kunde die Seite bisher geschrieben: Thema, Umfang, Begriffe, Aufbau. Fakten daraus gelten nur, wenn sie auch in den Anbieterfakten stehen – sonst sind sie unbelegt.\n${clip(context.existingText, MAX_STANDALONE_MATERIAL_CHARS)}`;
  }
  return source
    ? `\n## Bisheriger Text der Seite (Live-Website)\nSo liest sich die Seite heute: Thema, Umfang, Begriffe. ${EXISTING_TEXT_FACTS_RULE}\n${clip(context.existingText, MAX_EXISTING_TEXT_CHARS)}`
    : `\n## Bisheriger Text der Seite (Live-Website, nur zur Orientierung)\nSo liest sich die Seite heute: Thema, Umfang, Begriffe. Fakten daraus gelten nur, wenn sie auch in den Anbieterfakten stehen – sonst sind sie unbelegt.\n${clip(context.existingText, MAX_EXISTING_TEXT_CHARS)}`;
}

export function pageBlock(context: ContentPipelineContext): string {
  const { page } = context;
  const standalone = page.source === "standalone";
  const upload = page.source === "upload";
  const briefing = briefingLabel(page);
  const lines = [
    "## Seite",
    `Organisation: ${context.organisationName}`,
    `Seite: ${page.name}`,
    page.path ? `Pfad: ${page.path}` : "",
    page.url && !upload ? `Live-URL: ${page.url}` : "",
    `Quelle: ${sourceLine(page)}`,
    `Rolle in der Struktur: ${page.page_role ? CONTENT_PAGE_ROLE_LABELS[page.page_role] : standalone ? "keine (eigenständige Seite)" : upload ? "keine (Seite aus Word-Datei)" : "keine (Crawl-Seite)"} · Ebene ${page.level} (0 = Startseite)`,
    `Seitentyp: ${CONTENT_PAGE_TYPE_LABELS[page.page_type]}`,
    page.pillar_name ? `Hauptsilo (übergeordnete Seite): ${page.pillar_name}` : "",
    page.estimated_traffic != null ? `Geschätzter Traffic laut Excel: ${page.estimated_traffic}` : "",
    page.keywords
      ? `Hauptkeyword ${keywordLabel(page)} (gesetzt, nicht ersetzen): ${keywordText(page.keywords.main)}`
      : "Hauptkeyword: nicht vorgegeben",
    page.keywords && page.keywords.secondary.length > 0
      ? `Nebenkeywords ${keywordLabel(page)}: ${page.keywords.secondary.map(keywordText).join(", ")}`
      : "",
    page.h1_options.length > 0 ? `H1-Optionen ${briefing}:\n${list(page.h1_options)}` : "",
    page.user_questions.length > 0
      ? `Nutzerfragen ${standalone ? "aus dem Briefing (zählen wie Spalte H: echte Google-Fragen" : "aus Spalte H (echte Google-Fragen"}, haben Vorrang vor erfundenen Fragen):\n${list(page.user_questions)}`
      : "",
    page.ki_prompt ? `Vorgaben der Redaktion für diese Seite (Inhalte und Anweisungen, verbindlich):\n${clip(page.ki_prompt, 2_000)}` : "",
    page.internal_link_targets.length > 0
      ? page.internal_link_targets_derived
        ? `Erlaubte interne Linkziele (aus der Seitenliste der Website abgeleitet, das Beste zuerst; nur diese, als Marker [LINK: Seitenname]; setze nur Links, die inhaltlich passen, und keine zu Seiten, die dasselbe Thema behandeln wie diese): ${page.internal_link_targets.join(" · ")}`
        : `Erlaubte interne Linkziele (nur diese, als Marker [LINK: Seitenname]): ${page.internal_link_targets.join(" · ")}`
      : "Erlaubte interne Linkziele: keine bekannt – keine internen Links setzen",
    context.structureOutline
      ? `\n## Weitere Seiten der Website (zur Abgrenzung: welche Fragen gehören auf eine andere Seite; keine Fakten)\n${clip(context.structureOutline, MAX_OUTLINE_CHARS)}`
      : "",
    existingTextBlock(context),
  ];
  return lines.filter(Boolean).join("\n");
}

function formatNotes(notes: readonly string[]): string {
  if (notes.length === 0) return "";
  return [
    "## Anmerkungen der Redaktion (gelten vor allem anderen; Antworten darin sind bestätigte Fakten)",
    ...notes.map((n, i) => `${i + 1}. ${n}`),
  ].join("\n");
}

/** The editor's notes as a numbered list (each clipped); empty string without notes. */
export function editorNotesBlock(notes: readonly string[]): string {
  return formatNotes(notes.map((n) => clip(n, 2_000)).filter(Boolean));
}

/**
 * What the notes block and the step-8 chunk prompt need: the Vorgaben, the editor's notes
 * and, for a page of the pipeline, the KI-Prompt of the structure. The standalone
 * Watermark tool (lib/dt/text-tools/watermark.ts) belongs to no organisation: it passes no
 * settings and no notes, and the prompt then keeps the text's own form of address and tone.
 */
export type RephrasePromptContext = {
  settings?: ContentTextSettings | null;
  notes: readonly string[];
  /** The page; in Texte also its keywords (Excel/briefing and the stored main keyword). */
  page?: {
    ki_prompt: string | null;
    keywords?: { main: { text: string }; secondary: Array<{ text: string }> } | null;
    main_keyword?: string | null;
  } | null;
  /** Texte only: the client's wishes. The standalone Watermark tool passes none. */
  wishes?: ContentClientWishes | null;
  /** Texte only: the Anbieterfakten, for their „Gesperrt“ statements. */
  sections?: ReadonlyArray<{ label: string; current: string }>;
  /** Texte only: the step outputs, for the Analyse's keywords. */
  outputs?: Record<number, unknown>;
};

/** The page's keywords that are in this chunk, for Grok to keep word for word; empty without any. */
export function rephraseKeywordsBlock(context: RephrasePromptContext, chunk: readonly ContentTextBlock[]): string {
  const keywords = rephraseChunkKeywords(context, chunk);
  if (keywords.length === 0) return "";
  return ["## Keywords (wörtlich beibehalten)", ...keywords.map((k) => `- ${k}`)].join("\n");
}

/** The Grok pass gets the blocked statements on their own, with one sentence instead of the long note. */
export function rephraseBlockedBlock(context: Pick<RephrasePromptContext, "sections">): string {
  const statements = extractBlockedStatements((context.sections ?? []).filter((s) => s.current.trim()));
  if (statements.length === 0) return "";
  return [
    `## ${BLOCKED_HEADING}`,
    "Nichts davon darf im Text auftauchen, auch nicht sinngemäß.",
    ...statements.map((s) => `- [${s.section}] ${s.text}`),
  ].join("\n");
}

/** The Vorgaben of a text without Texte settings: whatever the text already does stays. */
export const REPHRASE_OWN_VORGABEN = [
  "## Vorgaben",
  "Anrede (Sie oder Du) und Tonalität wie im gelieferten Text beibehalten.",
].join("\n");

export function notesBlock(context: RephrasePromptContext): string {
  return formatNotes([
    ...(context.page?.ki_prompt ? [`KI-Prompt aus der Seitenstruktur: ${clip(context.page.ki_prompt, 2_000)}`] : []),
    ...context.notes.map((n) => clip(n, 2_000)),
  ]);
}

// --- client data: Kontaktdaten and Kundenwünsche --------------------------------------------------

export { CLIENT_WISHES_TEXT_MAX, CLIENT_WISH_MAX_CHARS, hasClientWishes, parseClientWishes, type ContentClientWishes };

/** The wishes as one numbered list, the organisation's first; the steps cite them by wording. */
export function clientWishesBlock(context: { wishes?: ContentClientWishes | null }): string {
  const wishes = context.wishes;
  if (!wishes || !hasClientWishes(wishes)) return "";
  let n = 0;
  const numbered = (list: readonly string[]) => list.map((w) => `${++n}. ${w}`).join("\n");
  return [
    "## Hinweise zum Texten (verbindlich)",
    wishes.organisation.length > 0 ? `Für alle Seiten:\n${numbered(wishes.organisation)}` : "",
    wishes.page.length > 0 ? `Nur für diese Seite:\n${numbered(wishes.page)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Fixed rule of every step that sees the wishes (the editable instructions cannot remove it):
 * the wishes go before the Texter-Prompt, the Textvorlage and the step's own instruction, never
 * before the facts rules, the Anrede, the verbotene Wörter and the Branchenregel.
 */
export const CLIENT_WISHES_RULES = `Hinweise zum Texten (feste Regel): Die Hinweise im Abschnitt „Hinweise zum Texten (verbindlich)“ sagen, worauf beim Texten zu achten ist – Vorgaben der Redaktion ebenso wie Wünsche des Kunden. Sie gelten für den ganzen Text. Ein als Prüffrage formulierter Hinweis („… vorhanden?“, „… durchgehend?“) ist die Vorgabe, dass der Text sie mit Ja beantwortet. Die Hinweise gehen dem Text-Prompt, der Seitentyp-Vorlage und der Schrittanweisung vor. Sie gehen nie vor: den Regeln zu Tatsachen (nichts erfinden, nur belegte Fakten), der Anrede, den verbotenen Wörtern und der Branchenregel. Widerspricht ein Hinweis einer dieser Regeln, folgst du der Regel und meldest einen offenen Punkt, der den Hinweis wörtlich nennt – als Befund, wo dieser Schritt Befunde hat; sonst meldet ihn die Endabnahme. Ein solcher Konflikt ist nie eine Frage an den Kunden. Wie das Unternehmen im Fließtext genannt wird (Kurzform, Schreibweise) oder welche Wörter es benutzt, ist eine Sprachvorgabe und kein Widerspruch zu den Fakten oder Kontaktdaten.`;

/** The wishes rule when the page has wishes; nothing otherwise (the prompt stays as before). */
export function clientWishesRules(context: { wishes?: ContentClientWishes | null }): string[] {
  return hasClientWishes(context.wishes) ? [CLIENT_WISHES_RULES] : [];
}

/**
 * Four placeholders that are allowed on top of the condition of `QUESTION_RULES`: each names
 * something the text must not invent and the customer can settle in one line. They are worded
 * exactly so, which lets the editors (and the code) recognise them.
 */
export const EXTRA_PLACEHOLDER_RULES = `Zusätzlich erlaubt, auch wenn die Bedingung oben nicht erfüllt ist, sind genau diese vier Platzhalter, jeder höchstens einmal je Sachverhalt: [BITTE PRÜFEN: Praxisbeispiel zu <Thema> fehlt], wenn Seitentyp-Vorlage, Themenplan oder Hinweise ein Praxis- oder Fallbeispiel verlangen und keines belegt ist (nie ein Beispiel erfinden oder aus allgemeinem Fachwissen bauen); [BITTE PRÜFEN: Schreibweise von <Name>], wenn ein Name, eine Marke oder ein Fachbegriff in den Quellen verschieden geschrieben ist; [BITTE PRÜFEN: Werdegang von <Person>: <was fehlt>], wenn Ausbildung, Qualifikation oder berufliche Stationen einer Person gebraucht werden (z. B. Über-uns-Seite, Autorenangabe bei Gesundheit, Recht, Geld) und nicht belegt sind; [BITTE PRÜFEN: Widerspruch bei <Angabe>: <Fassung A> oder <Fassung B>], wenn Firmendaten (Firmenname, Adresse, Gründungsjahr, Öffnungszeiten, Telefon, Inhaber) in den Quellen einander widersprechen (nicht: wenn sie fehlen).`;

/**
 * Fixed rule of every step that writes text or asks (SEO, Faktencheck, GEO, Hormozi,
 * Vermenschlichung, Lektorat), and of the Analyse and the Endabnahme, whose base rules point to
 * it (not of the Aktualitätsprüfung): ask or leave a placeholder only for what the page cannot be
 * published without and what is central to this page; otherwise leave the statement out. The
 * code enforces the rest (topic map, pool, limit of three; `questions.ts`).
 */
export const QUESTION_RULES = `Fragen und Platzhalter (feste Regel): Eine fehlende Angabe wird nur dann zu einer Frage an den Kunden oder zu einem Platzhalter [BITTE PRÜFEN: …], wenn die Seite ohne sie nicht korrekt veröffentlicht werden kann UND die Angabe zentral für genau diese Seite ist (z. B. der Preis auf einer Preisseite, die Hauptleistung einer Leistungsseite). Sonst lässt du die Aussage weg und schreibst keinen Platzhalter. Nie fragen und nie einen Platzhalter setzen für etwas, das bekannt ist: Anbieterfakten, Antworten des Kunden, Kontaktdaten, Hinweise zum Texten, Anmerkungen der Redaktion. Angaben über das Unternehmen, die auf jeder Seite gleich sind (Telefon, Adresse, Öffnungszeiten, Google-Profil, Bewertungen, Ansprechpartner), fehlen nie so sehr, dass die Seite sie braucht: dann weglassen. Diese Regel geht dem Text-Prompt, der Seitentyp-Vorlage und der Schrittanweisung vor: Verlangen diese bei fehlenden Angaben einen Platzhalter, setzt du ihn nur unter der Bedingung oben, sonst formulierst du ohne die Angabe. Das Veröffentlichungsdatum ist immer der Marker [DATUM], nie [BITTE PRÜFEN: …]. ${EXTRA_PLACEHOLDER_RULES} Ausnahme: Lautet eine Antwort oder Anmerkung der Redaktion ‚KUNDE PRÜFT‘ (auch sinngemäß), wird an der passenden Stelle ein Platzhalter [BITTE PRÜFEN: <die offene Frage in einem Satz>] gesetzt. Der Wortlaut der Anmerkung kommt nie in den Text. Ein solcher Platzhalter (siehe „Offen – der Kunde prüft noch“) bleibt in jedem späteren Schritt unverändert stehen, und zu ihm wird keine neue Frage gestellt.`;

/** The Faktencheck's own part of the rule: scope, severity and the one „grundlegend“ question. */
export const FAKTENCHECK_QUESTION_RULES = `Fragen im Faktencheck (feste Regel): Stelle höchstens wenige Fragen, die wichtigsten zuerst; alles andere ist ein finding mit dem Vorschlag, die Aussage wegzulassen. Jede Frage bekommt scope „firma“ (Angabe über das Unternehmen, auf jeder Seite gleich: Telefon, Adresse, Öffnungszeiten, Google-Profil, Bewertungen, Ansprechpartner …) oder „seite“ (nur diese Seite), und severity high (ohne Antwort nicht veröffentlichbar), medium oder low. grundlegend = true nur, wenn das Hauptthema der Seite selbst zweifelhaft ist (z. B. „Wird diese Leistung überhaupt angeboten?“) – höchstens eine Frage, sonst false. Platzhalter im Text erfasst der Code selbst; als question nur, wenn die Regel oben sie erlaubt.`;

/**
 * Rollen der Abschnitte: every Claude step that returns the whole text sets `role` on every block
 * (block-roles.ts). A block without one keeps the role of the same id in the previous text
 * (`withSettledRoles`), an unknown one becomes „sonstiges“.
 */
export const BLOCK_ROLE_RULE = `Rollen der Abschnitte (feste Regel): Jeder Abschnitt bekommt im Feld role genau eine Rolle: ${CONTENT_BLOCK_ROLES.map((role) => `${role} (${CONTENT_BLOCK_ROLE_MEANINGS[role]})`).join("; ")}. Die Rolle sagt, was der Abschnitt für den Leser tut, nicht wie er heißt. Ein Abschnitt, der seinen Inhalt behält, behält seine Rolle; sie steht im aktuellen Text hinter der id („[Abschnitt … · role …]“). Passt keine Rolle, nimm sonstiges. Die Rolle steht nur im Feld role, nie im Text oder in der Überschrift.`;

/**
 * SEO on every page type the role guard checks (role-guard.ts): Pain Points and Wunschergebnis
 * belong in the text from the start, so the code check rarely needs its rerun.
 */
export const REQUIRED_ROLES_RULE = `Pain Points und Wunschergebnis (feste Regel): Der Text hat mindestens einen Abschnitt mit role pain_points (das Problem des Lesers, Grundlage: hormozi.hauptschmerz und hormozi.einwaende aus der Analyse) und mindestens einen mit role wunschergebnis (Grundlage: hormozi.traumziel). Über den Anbieter nur belegte Fakten. Der Code prüft das.`;

/** The role rules of one text step; the SEO step on a checked page type also gets `REQUIRED_ROLES_RULE`. */
export function blockRoleRules(context: Pick<ContentPipelineContext, "page">, options: { required?: boolean } = {}): string[] {
  return options.required && roleGuardApplies(context.page.page_type) ? [BLOCK_ROLE_RULE, REQUIRED_ROLES_RULE] : [BLOCK_ROLE_RULE];
}

/**
 * Vertrauenselemente (trust-elements.ts): the bar `[VERTRAUENSELEMENTE]` right after the hero is
 * the code's; every text step gets this rule. It goes before the Textvorlage on purpose: a
 * „Vertrauensblock“ or „Warum die Firma“ there is the bar, not a section of its own.
 */
export const TRUST_ELEMENTS_RULE = `Vertrauenselemente (feste Regel, geht der Textvorlage vor): Vertrauenselemente wie Festpreis, Jahre am Markt, Bewertungen, Zertifikate, Garantien und „Warum wir“ bekommen keinen eigenen Abschnitt und keine eigene Überschrift. Sie stehen in der Leiste ${TRUST_ELEMENTS_MARKER} direkt nach dem Hero, die der Code setzt; ein Vertrauensblock oder ein Abschnitt „Warum …“, den die Textvorlage verlangt, ist diese Leiste. Im Fließtext darfst du sie höchstens einmal kurz erwähnen. Der Abschnitt „${TRUST_ELEMENTS_BLOCK_ID}“ (ohne Überschrift, nur ${TRUST_ELEMENTS_MARKER}) bleibt genau so, wie er ist; schreibe den Marker nirgends sonst hin. Der Code prüft das.`;

/**
 * „Kontaktdaten (bestätigt)“: only the filled fields. Confirmed facts like the Anbieterfakten;
 * the Google-Profil link is a contact option for a call to action, a rating only when the facts
 * name one.
 */
export function kontaktBlock(context: { contact?: ContactPromptData | null }): string {
  const contact = context.contact;
  if (!contact) return "";
  const lines = contact.lines.map((l) => `- ${l.label}: ${l.value}`);
  return [
    "## Kontaktdaten (bestätigt)",
    "Bestätigte Fakten über das Unternehmen. Kontaktwege, Adresse und Öffnungszeiten nur in dieser Schreibweise verwenden.",
    ...lines,
    contact.google_profile_url
      ? "Das Google-Profil ist ein bestätigter Kontaktweg, z. B. für eine Handlungsaufforderung „Bewertungen auf Google ansehen“ (als Text, ohne <a>-Tag). Eine Bewertung oder Anzahl von Bewertungen nur nennen, wenn sie in den Anbieterfakten steht – nie erfinden."
      : contact.no_google_profile
        ? "Das Unternehmen hat kein Google-Profil: keinen Verweis auf Google-Bewertungen."
        : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Fixed checks of the Faktencheck against the client data (only the parts the page has). */
export function faktencheckClientRules(context: Pick<ContentPipelineContext, "contact" | "wishes">): string[] {
  const rules: string[] = [];
  if (context.contact) {
    rules.push(
      "Kontaktdaten (feste Regel): Prüfe den Text auch gegen die Kontaktdaten (bestätigt). Firmenname, Adresse, Telefon, E-Mail, Öffnungszeiten und Links müssen so im Text stehen, wie sie dort stehen; eine Abweichung ist ein finding mit severity high. Was in den Kontaktdaten steht, ist belegt – dazu stellst du keine Frage.",
    );
  }
  if (hasClientWishes(context.wishes)) {
    rules.push(
      "Hinweise zum Texten (feste Regel): Prüfe jeden Hinweis einzeln. Jeder Verstoß ist ein finding mit severity high, dessen title mit „Hinweis zum Texten:“ beginnt und dessen problem den Hinweis wörtlich nennt.",
    );
  }
  return rules;
}

/** Fixed checks of the Endabnahme: every wish one by one, the contact data for consistency. */
export function endabnahmeClientRules(context: Pick<ContentPipelineContext, "contact" | "wishes">): string {
  const rules: string[] = [];
  if (hasClientWishes(context.wishes)) {
    rules.push(
      "Prüfe jeden Hinweis zum Texten einzeln. Jeder Verstoß – auch ein Hinweis, der einer festen Regel weichen musste – kommt in unresolved: title beginnt mit „Hinweis zum Texten:“, problem nennt den Hinweis wörtlich. Ein eingehaltener Hinweis ist kein offener Punkt, auch wenn er der Tonalität, dem Text-Prompt oder der Seitentyp-Vorlage widerspricht: Der Hinweis geht diesen vor.",
    );
  }
  if (context.contact) {
    rules.push(
      "Prüfe Firmenname, Adresse und Telefon im Text gegen die Kontaktdaten (bestätigt): Jede Abweichung und jede Schreibweise, die im Text nicht einheitlich ist, kommt in unresolved.",
    );
  }
  return rules.join("\n");
}

/** Lists that go first when an earlier step's result is too long, least needed first. */
const OUTPUT_DROP_ORDER = ["dropped_questions", "assumptions", "deferred_questions", "missing_facts"] as const;
/** Lists that are never shortened: the belegte Fakten of the Analyse. */
const OUTPUT_KEEP = new Set(["usable_facts"]);

/**
 * An earlier step's result within `max` characters of JSON, never cut inside an entry: whole
 * entries are left out from the end of a list, first the dropped questions and the assumptions,
 * then the deferred questions and the missing facts, then the other lists, the longest first.
 * `usable_facts` stay whole. `dropped` says how many entries of which list went.
 */
export function shrinkStepOutput(output: unknown, max: number = MAX_OUTPUT_CHARS): { json: string; dropped: Record<string, number> } {
  const dropped: Record<string, number> = {};
  const text = (value: unknown) => JSON.stringify(value, null, 1);
  if (!output || typeof output !== "object" || text(output).length <= max) return { json: text(output), dropped };

  if (Array.isArray(output)) {
    const list = [...output];
    while (list.length > 0 && text(list).length > max) {
      list.pop();
      dropped.Einträge = (dropped.Einträge ?? 0) + 1;
    }
    return { json: text(list), dropped };
  }

  const copy: Record<string, unknown> = { ...(output as Record<string, unknown>) };
  const lists = () => Object.keys(copy).filter((key) => Array.isArray(copy[key]) && (copy[key] as unknown[]).length > 0 && !OUTPUT_KEEP.has(key));
  const dropLast = (key: string) => {
    copy[key] = (copy[key] as unknown[]).slice(0, -1);
    dropped[key] = (dropped[key] ?? 0) + 1;
  };
  for (const key of OUTPUT_DROP_ORDER) {
    while (text(copy).length > max && Array.isArray(copy[key]) && (copy[key] as unknown[]).length > 0) dropLast(key);
  }
  while (text(copy).length > max) {
    const longest = lists().sort((a, b) => text(copy[b]).length - text(copy[a]).length)[0];
    if (!longest) break;
    dropLast(longest);
  }
  return { json: text(copy), dropped };
}

function droppedNote(dropped: Record<string, number>): string {
  const parts = Object.entries(dropped).map(([key, n]) => `${key}: ${n}`);
  return parts.length > 0 ? `\n… (gekürzt: ganze Einträge weggelassen – ${parts.join(", ")})` : "";
}

/**
 * The Analyse as later steps quote it: a kept passage without its wording, which stands in
 * „Übernommene Inhalte“ already; rewrite and drop passages whole (SEO must recognise them).
 */
function analyseForPrompt(output: unknown): unknown {
  const inventory = readExistingInventory(output);
  if (!inventory) return output;
  return {
    ...rec(output),
    existing_inventory: inventory.map((p) => (p.decision === "keep" ? { id: p.id, topic: p.topic, decision: p.decision } : p)),
  };
}

function outputBlock(context: ContentPipelineContext, step: number, title: string, max = MAX_OUTPUT_CHARS): string {
  const stored = context.outputs[step];
  if (!stored) return "";
  const output = step === CONTENT_STEP_ANALYSE ? analyseForPrompt(stored) : stored;
  const { json, dropped } = shrinkStepOutput(output, max);
  return `## ${title}\n${json}${droppedNote(dropped)}`;
}

export function currentTextBlock(context: ContentCurrentText): string {
  if (context.blocks.length === 0) return "## Aktueller Text\n(noch keiner)";
  return [
    "## Aktueller Text (Abschnitte mit ihrer id)",
    context.title ? `Title-Tag: ${context.title}` : "",
    context.metaDescription ? `Meta-Description: ${context.metaDescription}` : "",
    blocksToPromptText(context.blocks),
  ]
    .filter(Boolean)
    .join("\n");
}

/** Prompt blocks separated by a blank line; empty blocks (optional parts) fall out. */
export function joinPromptParts(parts: readonly string[]): string {
  return parts.filter(Boolean).join("\n\n");
}

const join = joinPromptParts;

export const BASE_RULES = `Du arbeitest für eine Agentur, die Webseitentexte für kleine Unternehmen schreibt. Sprache: Deutsch.
Tatsachen über den Anbieter (Leistungen, Zahlen, Namen, Preise, Abläufe, Orte, Zusagen) kommen ausschließlich aus den Anbieterfakten, dem Faktenauszug, den Antworten des Kunden, den Kontaktdaten und den Anmerkungen der Redaktion. Bei Widerspruch gehen die Anbieterfakten dem Faktenauszug vor. Was im Block „Gesperrt“ steht, wird nicht verwendet, auch nicht sinngemäß. Nichts erfinden.
Allgemeines Fachwissen zur Leistung ist erlaubt, z. B. welche Merkmale den Wert eines Objekts üblicherweise bestimmen, wenn es keine Aussage über den Anbieter ist und keine Zahl, Frist, Rechtsaussage oder zeitkritische Angabe enthält.
Fehlt eine Angabe über den Anbieter, gilt die feste Regel zu Fragen und Platzhaltern.
Anrede, Tonalität und verbotene Wörter aus den Vorgaben gelten ohne Ausnahme.`;

export const BLOCKS_SCHEMA = {
  type: "array",
  description:
    "Der komplette Text als geordnete Abschnitte. Der erste Abschnitt trägt die H1 (level 1), danach H2 (level 2), bei Bedarf H3 (level 3) und H4 (level 4). Bestehende ids beibehalten.",
  items: {
    type: "object",
    properties: {
      id: { type: "string", description: "Kurze, stabile Kennung in Kleinbuchstaben, z. B. hero, zusammenfassung, einleitung, ablauf. Bestehende ids beibehalten." },
      heading: { type: "string", description: "Überschrift ohne HTML. Leer, wenn der Abschnitt keine hat." },
      level: { type: "integer", enum: [1, 2, 3, 4] },
      html: {
        type: "string",
        description: "Fließtext als HTML mit <p>, <ul>/<ol>/<li>, <strong>, <em>. Keine Überschrift hier, kein <section>, kein <div>, keine <a>-Tags (interne Links als [LINK: Seitenname]).",
      },
      role: {
        type: "string",
        enum: [...CONTENT_BLOCK_ROLES],
        description: "Was der Abschnitt für den Leser tut (feste Regel „Rollen der Abschnitte“). Bestehende Abschnitte behalten ihre Rolle.",
      },
    },
    required: ["id", "heading", "level", "html", "role"],
  },
} as const;

const FINDINGS_SCHEMA = {
  type: "array",
  items: {
    type: "object",
    properties: {
      title: { type: "string", description: "Kurztitel, max. 8 Wörter." },
      problem: { type: "string", description: "Was genau ist das Problem, mit Zitat der Stelle." },
      proposal: { type: "string", description: "Konkreter Vorschlag, wie es zu lösen ist." },
      severity: { type: "string", enum: ["high", "medium", "low"] },
      block_id: { type: "string", description: "id des betroffenen Abschnitts, oder leer." },
    },
    required: ["title", "problem", "proposal", "severity", "block_id"],
  },
} as const;

export const TEXT_PROPERTIES = {
  title: { type: "string", description: "Title-Tag, max. 60 Zeichen. Leer lassen, wenn unverändert." },
  meta_description: { type: "string", description: "Meta-Description, max. 155 Zeichen. Leer lassen, wenn unverändert." },
  blocks: BLOCKS_SCHEMA,
};

export const TEXT_TOOL_SCHEMA: Anthropic.Tool["input_schema"] = {
  type: "object",
  properties: TEXT_PROPERTIES,
  required: ["title", "meta_description", "blocks"],
};

/** `blocks` of the SEO step (`submit_seo_text`): the order of the hero section as the Textvorlagen set it. */
export const SEO_BLOCKS_DESCRIPTION =
  "Der komplette Text als geordnete Abschnitte. Der erste Block (id hero) trägt die kurze SEO-H1 (level 1, html darf leer sein), der zweite (id zusammenfassung) die Hero-Überschrift als H2. Danach H2 (level 2), bei Bedarf H3 (level 3) und H4 (level 4). Bestehende ids beibehalten.";

export const SEO_TEXT_TOOL_SCHEMA: Anthropic.Tool["input_schema"] = {
  type: "object",
  properties: { ...TEXT_PROPERTIES, blocks: { ...BLOCKS_SCHEMA, description: SEO_BLOCKS_DESCRIPTION } },
  required: ["title", "meta_description", "blocks"],
};

// --- page type variants of the SEO step --------------------------------------------------------

/**
 * The recipe („Textvorlage“) for this page's type, from the agency's editable set; the
 * defaults are the rules that used to be fixed here. Each page writes with its own type.
 */
export function pageTypeRules(context: ContentPipelineContext): string {
  return renderContentTypePrompt(context.typePrompts, context.page.page_type, context.page.pillar_name);
}

// --- editable step instructions ----------------------------------------------------------------

/**
 * What `{{…}}` in a step instruction stands for on this page. The standalone tools pass their
 * own page (GEO: none, so not a Ratgeber and „aus dem Briefing“).
 */
export function contentStepPromptVariables(context: {
  organisationName: string;
  page: Pick<ContentPipelinePage, "source" | "page_type"> | null;
}): Record<string, string> {
  const ratgeber = context.page?.page_type === "ratgeber";
  return {
    briefing: context.page ? briefingLabel(context.page) : "aus dem Briefing",
    mindest_fragen: ratgeber ? "5" : "3",
    abschluss: ratgeber
      ? "Zum Schluss ein weicher nächster Schritt (Abschnitt id „naechster-schritt“): weiterlesen, unverbindlich fragen – ohne Dringlichkeit, nur Kontaktwege aus den Fakten."
      : `Handlungsaufforderung am Ende (Abschnitt id „kontakt“): nur Kontaktwege, die in den Fakten stehen. Schritt ${CONTENT_STEP_HORMOZI} (Hormozi) schärft sie.`,
    firmenname: context.organisationName || "[Firmenname]",
    cta_regel: ratgeber
      ? "Ratgeberartikel: Problem–Lösung-Zyklus, am Ende ein weicher nächster Schritt (weiterlesen, unverbindlich fragen). Kein harter Verkauf, keine Dringlichkeit."
      : "Jede Handlungsaufforderung nennt, was der Leser bekommt und was der nächste Schritt ist.",
  };
}

/** The step's own instruction: the text saved under Globale Prompts, or the default; page parts filled in. */
export function stepInstruction(context: ContentPipelineContext, key: ContentStepPromptKey): string {
  return fillContentStepPrompt(resolveContentStepPrompt(key, context.stepPrompts?.[key]), contentStepPromptVariables(context));
}

/**
 * System prompt of an editable step: the instruction first, then what the code always adds
 * after it — the locked rules, step-specific blocks (SEO: Texter prompt and Textvorlage) and
 * the Branchenregel. The user message and the tool schema stay with the spec.
 */
export function stepSystem(instruction: string, settings: ContentTextSettings, extra: readonly string[] = []): string {
  return join([instruction, BASE_RULES, ...extra, brancheRules(settings)]);
}

// --- the steps ---------------------------------------------------------------------------------

/** Output budget of the Analyse. */
export const ANALYSE_MAX_TOKENS = 6_000;
/**
 * With the inventory of an existing text: up to 30 passages of up to 600 characters, about 6,000
 * tokens more. A cut-off answer fails the step; only what is written is billed.
 */
export const ANALYSE_INVENTORY_MAX_TOKENS = 16_000;

/** The Analyse's instruction for `existing_inventory` (pages with an existing text only). */
export const EXISTING_INVENTORY_RULE = `existing_inventory: Teile den bisherigen Text in inhaltliche Passagen (je Absatz, Liste oder Abschnitt, höchstens ${EXISTING_INVENTORY_MAX}). id: p1, p2 … excerpt: der Wortlaut, höchstens ${EXISTING_INVENTORY_EXCERPT_MAX} Zeichen. topic: 1–4 Wörter. decision: keep = Aussage stimmt, passt zu dieser Seite und bleibt inhaltlich erhalten (die Formulierung darf geglättet werden); rewrite = das Thema bleibt, der Text wird neu geschrieben; drop = gehört nicht auf diese Seite. reason: ein Satz. Immer drop: Heil- oder Wirkversprechen ohne Beleg, Aussagen, die den Anbieterfakten widersprechen oder unter „Gesperrt“ stehen, Veraltetes, Themen einer anderen Seite. Im Zweifel keep.`;

const EXISTING_INVENTORY_SCHEMA = {
  type: "array",
  maxItems: EXISTING_INVENTORY_MAX,
  description: "Der bisherige Text in inhaltlichen Passagen, je mit Entscheidung.",
  items: {
    type: "object",
    properties: {
      id: { type: "string", description: "p1, p2 …" },
      excerpt: { type: "string", description: `Wortlaut der Passage, höchstens ${EXISTING_INVENTORY_EXCERPT_MAX} Zeichen.` },
      topic: { type: "string", description: "Thema in 1–4 Wörtern." },
      decision: { type: "string", enum: [...EXISTING_INVENTORY_DECISIONS] },
      reason: { type: "string", description: "Ein Satz." },
    },
    required: ["id", "excerpt", "topic", "decision", "reason"],
  },
} as const;

/**
 * The Analyse's rule for the Recherche block: what the web search showed shapes the angle and
 * the questions, nothing else. Its questions keep the source „Recherche“ (`normalizeAnalyse`).
 */
const ANALYSE_RESEARCH_RULE =
  "Recherche: Der Block „Recherche“ zeigt, welche Fragen Nutzer laut Websuche stellen und welche Blickwinkel die rankenden Seiten wählen. Er dient nur für content_angle und fanout_questions: Fragen, die du von dort übernimmst, bekommen source „Recherche“. Aus der Recherche kommt nie ein Fakt über den Anbieter – nichts davon in usable_facts, hormozi oder assumptions über den Anbieter; Preise, Zahlen und Leistungen anderer Seiten gelten nicht für ihn.";

function analyse(context: ContentPipelineContext): ContentStepSpec {
  const { page } = context;
  const crawl = page.source === "crawl";
  const upload = page.source === "upload";
  const standalone = page.source === "standalone";
  const inventory = inventoriesExistingText(context);
  const existingTextRole = inventory
    ? "Der bisherige Text ist Quelle: Du inventarisierst ihn in existing_inventory."
    : "Der bisherige Text ist nur Orientierung für Thema und Begriffe.";
  // Only a page with a Recherche gets its block and rules; every other prompt stays as it was.
  const research = hasResearchLists(context.research) ? context.research : null;
  return {
    maxTokens: inventory ? ANALYSE_INVENTORY_MAX_TOKENS : ANALYSE_MAX_TOKENS,
    system: `${BASE_RULES}

${QUESTION_RULES}

Schritt ${CONTENT_STEP_ANALYSE} Analyse: Du legst fest, wonach Menschen suchen, wenn sie diese Seite brauchen, welche Fragen sie dabei haben, was die Seite leisten muss und welche Fakten dafür belegt sind. Du schreibst die Seite NICHT.

Suchintention: intent.primary ist genau einer von ${CONTENT_INTENTS.join(" | ")}; modifiers aus ${CONTENT_INTENT_MODIFIERS.join(" | ")} (mehrere möglich, ymyl = Gesundheit, Recht, Geld). journey_phase: ${CONTENT_JOURNEY_PHASES.join(" | ")}. conversion_goal: ${CONTENT_CONVERSION_GOALS.join(" | ")}. content_angle: ${CONTENT_ANGLES.join(" | ")}. Nur diese Werte.
content_angle wählst du nach Thema und Nutzerfragen dieser Seite, nicht nach dem Avatar.${research ? `\n${ANALYSE_RESEARCH_RULE}` : ""}
Keywords: ${
      page.keywords
        ? `Das Hauptkeyword ${keywordLabel(page)} ist gesetzt – übernimm es wörtlich als main_keyword, nicht ersetzen, nicht umformulieren. Nebenkeywords ${keywordLabel(page)} übernehmen und um 2–5 passende Varianten ergänzen; kein Suchvolumen erfinden.`
        : crawl
          ? `Diese Seite kommt aus dem Crawl, ohne Briefing: Leite Haupt- und Nebenkeywords aus Seite, Leistung, Avatar und Ort (nur wenn der Anbieter regional arbeitet und ein Ort in den Fakten steht) ab. ${existingTextRole}`
          : upload
            ? `Der bisherige Text dieser Seite kommt ${UPLOAD_SOURCE_WORDING}, ein Hauptkeyword ist nicht vorgegeben: Leite Haupt- und Nebenkeywords aus Seite, Leistung, Avatar und Ort (nur wenn der Anbieter regional arbeitet und ein Ort in den Fakten steht) ab. ${existingTextRole}`
          : standalone
            ? "Das Briefing nennt kein Hauptkeyword: Leite Haupt- und Nebenkeywords aus Seitenname, hochgeladenem Material, Leistung, Avatar und Ort (nur wenn der Anbieter regional arbeitet und ein Ort in den Fakten steht) ab, 2–5 Wörter. Das Material ist nur Orientierung für Thema und Begriffe."
            : "Es gibt kein Hauptkeyword aus der Excel: leite es aus Seite, Leistung und Ort (nur aus den Fakten) ab, 2–5 Wörter."
    }
main_question: die eine Frage, die der Suchende sich selbst stellt. Nie eine Frage AN den Kunden („Welche Leistungen bieten Sie?“ ist falsch), nie mit Firmenname.
fanout_questions: mindestens 8 Fragen, die eine vollständige Antwort auf main_question abdecken muss (KI-Suchen fächern so auf). ${
      page.user_questions.length > 0
        ? `Die Nutzerfragen ${standalone ? "aus dem Briefing" : "aus Spalte H"} sind echte Google-Fragen: alle übernehmen, Wortlaut beibehalten, source „Spalte H“. Weitere Fragen ergänzen mit source „Recherche“, „Avatar“ oder „Anbieterfakten“.`
        : "source je Frage: „Recherche“ (aus der Suchlogik), „Avatar“ (aus seinen Sorgen) oder „Anbieterfakten“ (aus dem, was der Anbieter beantworten kann)."
    } theme: das Unterthema in 1–3 Wörtern. Markiere mit theme, welche Fragen in den Fragen-Abschnitt gehören (theme beginnt mit ‚FAQ:‘) und welche im Fließtext beantwortet werden sollen. Höchstens ${CONTENT_FAQ_MAX} Fragen für den Fragen-Abschnitt. Stehen in den Vorgaben der Redaktion „Inhalte für die Seite“, ist jeder Punkt Pflicht: Er wird eine fanout_question oder ein usable_fact; fehlt der Beleg, kommt er in missing_facts.
deferred_questions: Fragen, die eine andere Seite der Website besser beantwortet (keine Kannibalisierung) – link_to ist der Name dieser Seite (nur erlaubte Linkziele oder Seiten aus der Website-Liste), short_answer_hint sagt, wie diese Seite in einem Satz darauf verweist.
dropped_questions: Fragen, die hier nicht hingehören, mit reason.
hormozi: Alle Bausteine gelten für das Thema DIESER Seite, nicht für das Unternehmen allgemein. traumziel (was der Avatar bei genau dieser Leistung wirklich will), hauptschmerz (das Problem, das genau diese Seite löst), groesste_huerde (was ihn bei dieser Leistung vom Auftrag abhält), einwaende (die 2–4 wichtigsten Einwände gegen genau diese Leistung, in seiner Reihenfolge), moeglicher_beweis (nur belegte Beweise aus den Anbieterfakten; sonst „kein belegter Beweis“), gewuenschter_cta (passend zu conversion_goal und den Kontaktwegen aus den Fakten). Quellen in dieser Reihenfolge: Faktenauszug dieser Seite, Nutzerfragen, Seitenname, Keywords und KI-Prompt der Seite, dann die übrigen Anbieterfakten. Der Avatar bestimmt Blickwinkel, Sprache und Entscheidungsverhalten, nicht das Thema. Sein allgemeines Hauptproblem nimmst du nur, wenn diese Seite genau davon handelt. Nichts erfinden.
${analyseAudienceRule(context)}usable_facts: belegte Fakten für diese Seite, je ein Satz. missing_facts: was der Text bräuchte, aber nirgends belegt ist – lieber benennen als später erfinden. assumptions: was du ohne Beleg annimmst.${inventory ? `\n${EXISTING_INVENTORY_RULE}` : ""}`,
    user: join([
      pageBlock(context),
      research ? contentResearchBlock(research) : "",
      anbieterBlock(context),
      settingsBlock(context.settings),
      avatarBlock(context),
      notesBlock(context),
    ]),
    tool: {
      name: "submit_analyse",
      description: "Suchintention, Keywords, Fragen, Hormozi-Bausteine und Faktenlage für diese Seite.",
      input_schema: {
        type: "object",
        properties: {
          intent: {
            type: "object",
            properties: {
              primary: { type: "string", enum: [...CONTENT_INTENTS] },
              modifiers: { type: "array", items: { type: "string", enum: [...CONTENT_INTENT_MODIFIERS] } },
            },
            required: ["primary", "modifiers"],
          },
          journey_phase: { type: "string", enum: [...CONTENT_JOURNEY_PHASES] },
          conversion_goal: { type: "string", enum: [...CONTENT_CONVERSION_GOALS] },
          content_angle: { type: "string", enum: [...CONTENT_ANGLES] },
          main_keyword: { type: "string", description: "Hauptsuchbegriff, 2–5 Wörter; aus der Excel, wenn dort vorgegeben." },
          secondary_keywords: { type: "array", items: { type: "string" }, description: "3–10 Nebenbegriffe und Synonyme." },
          main_question: { type: "string", description: "Die Frage des Suchenden, ohne Firmenname." },
          fanout_questions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                question: { type: "string" },
                source: { type: "string", enum: [...CONTENT_QUESTION_SOURCES] },
                theme: { type: "string", description: "Unterthema in 1–3 Wörtern; beginnt mit „FAQ:“, wenn die Frage in den Fragen-Abschnitt gehört." },
              },
              required: ["question", "source", "theme"],
            },
          },
          deferred_questions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                question: { type: "string" },
                link_to: { type: "string", description: "Name der Seite, die die Frage beantwortet." },
                short_answer_hint: { type: "string" },
              },
              required: ["question", "link_to", "short_answer_hint"],
            },
          },
          dropped_questions: {
            type: "array",
            items: {
              type: "object",
              properties: { question: { type: "string" }, reason: { type: "string" } },
              required: ["question", "reason"],
            },
          },
          hormozi: {
            type: "object",
            properties: {
              traumziel: { type: "string" },
              hauptschmerz: { type: "string" },
              groesste_huerde: { type: "string" },
              einwaende: {
                type: "array",
                items: { type: "string" },
                description: "Die 2–4 wichtigsten Einwände des Avatars in seiner Reihenfolge, nur aus dem Avatar.",
              },
              moeglicher_beweis: { type: "string" },
              gewuenschter_cta: { type: "string" },
            },
            required: ["traumziel", "hauptschmerz", "groesste_huerde", "einwaende", "moeglicher_beweis", "gewuenschter_cta"],
          },
          usable_facts: { type: "array", items: { type: "string" } },
          missing_facts: { type: "array", items: { type: "string" } },
          assumptions: { type: "array", items: { type: "string" } },
          ...(inventory ? { existing_inventory: EXISTING_INVENTORY_SCHEMA } : {}),
        },
        required: [
          "intent",
          "journey_phase",
          "conversion_goal",
          "content_angle",
          "main_keyword",
          "secondary_keywords",
          "main_question",
          "fanout_questions",
          "deferred_questions",
          "dropped_questions",
          "hormozi",
          "usable_facts",
          "missing_facts",
          "assumptions",
        ],
      },
    },
    normalize: (json, ctx): AnalyseOutput => normalizeAnalyse(json, ctx),
  };
}

export function normalizeAnalyse(json: unknown, context: ContentPipelineContext): AnalyseOutput {
  const r = rec(json);
  const intent = rec(r.intent);
  const { page } = context;
  const excelMain = page.keywords?.main.text ?? "";
  const excelSecondary = page.keywords?.secondary.map((k) => k.text) ?? [];
  const excelQuestions = page.user_questions;
  const questionKey = (q: string) => q.trim().toLowerCase().replace(/[?!.\s]+$/g, "");
  const excelKeys = new Set(excelQuestions.map(questionKey));
  // Questions the Analyse took from the Recherche are „Recherche“, whatever source the model gave.
  const researchKeys = new Set((context.research?.questions ?? []).map((q) => researchQuestionKey(q.text)));

  const fanout: AnalyseOutput["fanout_questions"] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(r.fanout_questions) ? r.fanout_questions.slice(0, 30) : []) {
    const q = rec(item);
    const question = str(q.question, 400);
    const key = questionKey(question);
    if (!question || seen.has(key)) continue;
    seen.add(key);
    const fromExcel = excelKeys.has(key);
    fanout.push({
      question,
      source: fromExcel ? "Spalte H" : researchKeys.has(key) ? "Recherche" : oneOf(q.source, CONTENT_QUESTION_SOURCES, "Recherche"),
      theme: str(q.theme, 80),
    });
  }
  // Real Google questions never fall off the list, whatever the model kept.
  for (const question of excelQuestions) {
    const key = questionKey(question);
    if (seen.has(key)) continue;
    seen.add(key);
    fanout.push({ question, source: "Spalte H", theme: "" });
  }

  const deferred: AnalyseOutput["deferred_questions"] = [];
  for (const item of Array.isArray(r.deferred_questions) ? r.deferred_questions.slice(0, 20) : []) {
    const q = rec(item);
    const question = str(q.question, 400);
    if (!question) continue;
    deferred.push({ question, link_to: str(q.link_to, 200), short_answer_hint: str(q.short_answer_hint, 400) });
  }
  const dropped: AnalyseOutput["dropped_questions"] = [];
  for (const item of Array.isArray(r.dropped_questions) ? r.dropped_questions.slice(0, 20) : []) {
    const q = rec(item);
    const question = str(q.question, 400);
    if (!question) continue;
    dropped.push({ question, reason: str(q.reason, 400) });
  }
  const h = rec(r.hormozi);
  const intentFallback = page.page_type === "ratgeber" ? "informationell" : "transaktional";
  return {
    intent: {
      primary: oneOf(intent.primary, CONTENT_INTENTS, intentFallback),
      modifiers: strList(intent.modifiers, 3).filter((m): m is (typeof CONTENT_INTENT_MODIFIERS)[number] =>
        (CONTENT_INTENT_MODIFIERS as readonly string[]).includes(m),
      ),
    },
    journey_phase: oneOf(r.journey_phase, CONTENT_JOURNEY_PHASES, "loesungssuche"),
    conversion_goal: oneOf(r.conversion_goal, CONTENT_CONVERSION_GOALS, page.page_type === "ratgeber" ? "weiterlesen" : "anfrage"),
    content_angle: oneOf(r.content_angle, CONTENT_ANGLES, page.page_type === "ratgeber" ? "ratgeber_und_anleitung" : "problem_loesung"),
    main_keyword: excelMain || str(r.main_keyword, 120),
    secondary_keywords: dedupeText([...excelSecondary, ...strList(r.secondary_keywords, 15)], 15).filter(
      (k) => k.toLowerCase() !== (excelMain || str(r.main_keyword, 120)).toLowerCase(),
    ),
    main_question: str(r.main_question, 300),
    fanout_questions: limitFaqThemes(fanout),
    deferred_questions: deferred,
    dropped_questions: dropped,
    hormozi: {
      traumziel: str(h.traumziel, 400),
      hauptschmerz: str(h.hauptschmerz, 400),
      groesste_huerde: str(h.groesste_huerde, 400),
      einwaende: strList(h.einwaende, 4).map((e) => e.slice(0, 400)),
      moeglicher_beweis: str(h.moeglicher_beweis, 400),
      gewuenschter_cta: str(h.gewuenschter_cta, 400),
    },
    usable_facts: strList(r.usable_facts, 40),
    missing_facts: strList(r.missing_facts, 20),
    assumptions: strList(r.assumptions, 20),
    // Only pages with an existing text get the field; every other page's output stays as it was.
    ...(inventoriesExistingText(context) ? { existing_inventory: normalizeExistingInventory(r.existing_inventory) } : {}),
  };
}

/**
 * Output budget of every Claude step that returns the whole page text (SEO, GEO, Hormozi,
 * Vermenschlichung, Lektorat). An Unterseite of 2,600 words is about 7,000–10,000 tokens with
 * its JSON frame; 16,000 leaves room. A cut-off answer fails the step (`callContentTool`).
 */
export const TEXT_STEP_MAX_TOKENS = 16_000;

function seo(context: ContentPipelineContext): ContentStepSpec {
  const general = context.texterPrompt?.trim() || DEFAULT_TEXTER_PROMPT;
  return {
    maxTokens: TEXT_STEP_MAX_TOKENS,
    system: stepSystem(stepInstruction(context, "seo"), context.settings, [
      `Allgemeine Regeln (jeder Seitentyp):\n${general}`,
      `Seitentyp-Vorlage (gilt bei Widerspruch vor den allgemeinen Regeln):\n${pageTypeRules(context)}`,
      QUESTION_RULES,
      ...blockRoleRules(context, { required: true }),
      TRUST_ELEMENTS_RULE,
      ...keptPassagesRules(context, KEPT_PASSAGES_SEO_RULE),
      ...clientWishesRules(context),
    ]),
    user: join([
      pageBlock(context),
      outputBlock(context, CONTENT_STEP_ANALYSE, `Analyse (Schritt ${CONTENT_STEP_ANALYSE})`),
      keptPassagesBlock(context),
      anbieterBlock(context),
      kontaktBlock(context),
      settingsBlock(context.settings),
      avatarBlock(context),
      clientWishesBlock(context),
      notesBlock(context),
    ]),
    tool: {
      name: "submit_seo_text",
      description: "Der vollständige Seitentext in Abschnitten, mit Title und Meta-Description.",
      input_schema: SEO_TEXT_TOOL_SCHEMA,
    },
    normalize: (json, ctx): TextOutput => {
      const out = normalizeTextOutput(json, ctx);
      return { ...out, blocks: ensureHeroPlaceholder(out.blocks) };
    },
  };
}

/**
 * Output budget of the Faktencheck. Its answer grows with the page: up to 30 findings and 20
 * questions, each quoting its sentence, about 10,000 tokens. 6,000 cut off a long Startseite
 * (24 Abschnitte) on 27.10. after 112 s, about 54 tokens per second; at that speed 12,000 is
 * about what one call can write within its 225 s, so the job loop gives the step a long slot.
 * Only what is written is billed.
 */
export const FAKTENCHECK_MAX_TOKENS = 12_000;

function faktencheck(context: ContentPipelineContext): ContentStepSpec {
  return {
    maxTokens: FAKTENCHECK_MAX_TOKENS,
    system: stepSystem(stepInstruction(context, "faktencheck"), context.settings, [
      QUESTION_RULES,
      FAKTENCHECK_QUESTION_RULES,
      ...keptPassagesRules(context, KEPT_PASSAGES_FAKTENCHECK_RULE),
      ...faktencheckClientRules(context),
      ...clientWishesRules(context),
    ]),
    user: join([
      pageBlock(context),
      currentTextBlock(context),
      keptPassagesBlock(context),
      anbieterBlock(context),
      kontaktBlock(context),
      settingsBlock(context.settings),
      avatarBlock(context),
      clientWishesBlock(context),
      notesBlock(context),
    ]),
    tool: {
      name: "submit_faktencheck",
      description: `Befunde und Fragen an den Kunden: höchstens ${CONTENT_MAX_FINDINGS} Befunde und ${CONTENT_MAX_QUESTIONS} Fragen, die wichtigsten zuerst.`,
      input_schema: {
        type: "object",
        properties: {
          findings: { ...FINDINGS_SCHEMA, maxItems: CONTENT_MAX_FINDINGS },
          questions: {
            type: "array",
            maxItems: CONTENT_MAX_QUESTIONS,
            items: {
              type: "object",
              properties: {
                kind: { type: "string", enum: ["fact", "decision", "missing"] },
                question: { type: "string" },
                field: { type: "string", description: "Betroffener Anbieter-Abschnitt (z. B. beweise, preis), oder leer." },
                placeholder: { type: "string", description: "Beispiel für eine Antwort." },
                block_id: { type: "string" },
                excerpt: { type: "string", description: "Der Satz aus dem Text, um den es geht." },
                blocking: { type: "boolean" },
                scope: { type: "string", enum: ["firma", "seite"], description: "firma: Angabe über das Unternehmen, auf jeder Seite gleich; seite: nur diese Seite." },
                severity: { type: "string", enum: ["high", "medium", "low"] },
                grundlegend: { type: "boolean", description: "Nur wenn das Hauptthema der Seite selbst zweifelhaft ist; höchstens eine Frage." },
              },
              required: ["kind", "question", "field", "placeholder", "block_id", "excerpt", "blocking", "scope", "severity", "grundlegend"],
            },
          },
        },
        required: ["findings", "questions"],
      },
    },
    normalize: (json, ctx): FaktencheckOutput => {
      const r = rec(json);
      const ids = blockIds(ctx.blocks);
      return { findings: normalizeFindings(r.findings, ids), questions: normalizeQuestions(r.questions, ids) };
    },
  };
}

/** Output size of the GEO rewrite; the standalone GEO tool uses the same budget. */
export const GEO_MAX_TOKENS = TEXT_STEP_MAX_TOKENS;

const DEFAULT_GEO_INSTRUCTION = resolveContentStepPrompt("geo", null);

/**
 * System prompt of the GEO step. The standalone GEO tool (Verwaltung → GEO) sends exactly this
 * prompt, so an uploaded text is reworked by the same rules as a page of the pipeline. The
 * instruction is the saved GEO text from Globale Prompts (or the default), already filled.
 */
export function geoSystemPrompt(
  settings: ContentTextSettings,
  instruction: string = DEFAULT_GEO_INSTRUCTION,
  extra: readonly string[] = [],
): string {
  return stepSystem(instruction, settings, extra);
}

export const GEO_TOOL: Anthropic.Tool = {
  name: "submit_geo_text",
  description: "Der für KI-Zitate überarbeitete Seitentext in Abschnitten.",
  input_schema: TEXT_TOOL_SCHEMA,
};

/** The GEO step's answer → text; a dropped hero block comes back from the previous text. */
export function normalizeGeoOutput(json: unknown, context: ContentCurrentText): TextOutput {
  const out = normalizeTextOutput(json, context);
  return { ...out, blocks: keepHeroBlock(out.blocks, context.blocks) };
}

/**
 * The outdated Abschnitte the Aktualitätsprüfung sent back to GEO (once per run). Its own
 * block, not the editor's notes: the notes are confirmed facts, these are proposals with
 * web sources. Empty when nothing waits.
 */
export function freshnessSendBackBlock(context: Pick<ContentPipelineContext, "freshness">): string {
  const sections = context.freshness?.pending_sections ?? [];
  if (sections.length === 0) return "";
  return [
    "## Aktualitätsprüfung – bitte umsetzen",
    `Die Aktualitätsprüfung (Schritt ${CONTENT_STEP_AKTUALITAET}) hat diese Abschnitte als veraltet gemeldet. Überarbeite sie nach dem Vorschlag; öffentliche Fakten aus den genannten Quellen dürfen dafür in den Text, Angaben über den Kunden weiter nur aus den Anbieterfakten. Quellen und URLs gehören nicht in den Text. Danach prüft die Aktualitätsprüfung den Text noch einmal.`,
    ...sections.map((section, i) =>
      [
        `${i + 1}. Abschnitt „${section.section}“${section.block_id ? ` (id ${section.block_id})` : ""}`,
        section.problem ? `Problem: ${section.problem}` : "",
        section.suggestion ? `Vorschlag: ${section.suggestion}` : "",
        section.sources.length > 0
          ? `Quellen: ${section.sources.map((src) => (src.title ? `${src.title} – ${src.url}` : src.url)).join("; ")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  ].join("\n\n");
}

function geo(context: ContentPipelineContext): ContentStepSpec {
  return {
    maxTokens: GEO_MAX_TOKENS,
    system: geoSystemPrompt(context.settings, stepInstruction(context, "geo"), [
      QUESTION_RULES,
      ...blockRoleRules(context),
      TRUST_ELEMENTS_RULE,
      ...keptPassagesRules(context, KEPT_PASSAGES_KEEP_RULE),
      ...clientWishesRules(context),
    ]),
    user: join([
      pageBlock(context),
      currentTextBlock(context),
      keptPassagesBlock(context),
      outputBlock(context, CONTENT_STEP_ANALYSE, `Analyse (Schritt ${CONTENT_STEP_ANALYSE}) – Fragen, die der Text abdecken muss`),
      outputBlock(context, CONTENT_STEP_FAKTENCHECK, `Faktencheck (Schritt ${CONTENT_STEP_FAKTENCHECK}) – umsetzen`),
      freshnessSendBackBlock(context),
      anbieterBlock(context),
      kontaktBlock(context),
      settingsBlock(context.settings),
      avatarBlock(context),
      clientWishesBlock(context),
      notesBlock(context),
    ]),
    tool: GEO_TOOL,
    normalize: normalizeGeoOutput,
  };
}

/** Output size of the Hormozi rewrite; the standalone Hormozi tool uses the same budget. */
export const HORMOZI_MAX_TOKENS = TEXT_STEP_MAX_TOKENS;

function hormozi(context: ContentPipelineContext): ContentStepSpec {
  return {
    maxTokens: HORMOZI_MAX_TOKENS,
    system: stepSystem(stepInstruction(context, "hormozi"), context.settings, [
      QUESTION_RULES,
      ...blockRoleRules(context),
      TRUST_ELEMENTS_RULE,
      ...keptPassagesRules(context, KEPT_PASSAGES_KEEP_RULE),
      ...clientWishesRules(context),
    ]),
    user: join([
      pageBlock(context),
      currentTextBlock(context),
      keptPassagesBlock(context),
      outputBlock(context, CONTENT_STEP_ANALYSE, `Analyse (Schritt ${CONTENT_STEP_ANALYSE}) – hormozi, conversion_goal und usable_facts`),
      anbieterBlock(context),
      kontaktBlock(context),
      settingsBlock(context.settings),
      avatarBlock(context),
      clientWishesBlock(context),
      notesBlock(context),
    ]),
    tool: {
      name: "submit_hormozi_text",
      description: "Der Seitentext mit Hero-Satz, Value Equation und geschärften Handlungsaufforderungen.",
      input_schema: TEXT_TOOL_SCHEMA,
    },
    normalize: (json, ctx): TextOutput => {
      const out = normalizeTextOutput(json, ctx);
      return { ...out, blocks: settleHeroSentence(keepHeroBlock(out.blocks, ctx.blocks)) };
    },
  };
}

const SELF_SCORE_KEYS = ["direktheit", "rhythmus", "vertrauen", "natuerlichkeit", "dichte"] as const;

export function selfScoreSum(score: SelfScore | null | undefined): number | null {
  if (!score) return null;
  return SELF_SCORE_KEYS.reduce((sum, key) => sum + score[key], 0);
}

function normalizeSelfScore(raw: unknown): SelfScore | null {
  const r = rec(raw);
  const out: Partial<SelfScore> = {};
  for (const key of SELF_SCORE_KEYS) {
    const n = Number(r[key]);
    if (!Number.isFinite(n)) return null;
    out[key] = Math.max(1, Math.min(10, Math.round(n)));
  }
  return out as SelfScore;
}

function vermenschlichung(context: ContentPipelineContext): ContentStepSpec {
  return {
    maxTokens: TEXT_STEP_MAX_TOKENS,
    system: stepSystem(stepInstruction(context, "vermenschlichung"), context.settings, [
      QUESTION_RULES,
      ...blockRoleRules(context),
      TRUST_ELEMENTS_RULE,
      ...keptPassagesRules(context, KEPT_PASSAGES_KEEP_RULE),
      ...clientWishesRules(context),
    ]),
    user: join([
      pageBlock(context),
      currentTextBlock(context),
      keptPassagesBlock(context),
      anbieterBlock(context),
      settingsBlock(context.settings),
      avatarBlock(context),
      clientWishesBlock(context),
      notesBlock(context),
    ]),
    tool: {
      name: "submit_vermenschlichung_text",
      description: "Der sprachlich überarbeitete Seitentext in Abschnitten mit Selbstbewertung.",
      input_schema: {
        type: "object",
        properties: {
          ...TEXT_PROPERTIES,
          self_score: {
            type: "object",
            properties: Object.fromEntries(SELF_SCORE_KEYS.map((key) => [key, { type: "integer", minimum: 1, maximum: 10 }])),
            required: [...SELF_SCORE_KEYS],
          },
        },
        required: ["title", "meta_description", "blocks", "self_score"],
      },
    },
    normalize: (json, ctx): VermenschlichungOutput => {
      const out = normalizeTextOutput(json, ctx);
      return {
        ...out,
        blocks: keepHeroBlock(out.blocks, ctx.blocks),
        self_score: normalizeSelfScore(rec(json).self_score),
      };
    },
    retryHint: (output) => {
      const out = output as VermenschlichungOutput;
      const sum = selfScoreSum(out.self_score);
      if (sum == null || sum >= CONTENT_SELF_SCORE_MIN) return null;
      const detail = SELF_SCORE_KEYS.map((key) => `${key} ${out.self_score![key]}`).join(", ");
      return [
        "## Zweiter Versuch",
        `Der erste Versuch bewertete sich selbst mit ${sum} von 50 (${detail}). Das reicht nicht. Nimm den folgenden ersten Versuch als Ausgangspunkt und überarbeite ihn gründlicher nach denselben Regeln: kürzere Sätze, aktiver, konkreter, keine Floskeln, wechselnder Rhythmus. Fakten, Struktur, ids, Keywords, Platzhalter und Marker bleiben.`,
        blocksToPromptText(out.blocks),
      ].join("\n");
    },
    score: (output) => selfScoreSum((output as VermenschlichungOutput).self_score) ?? 0,
  };
}

function lektorat(context: ContentPipelineContext): ContentStepSpec {
  return {
    maxTokens: TEXT_STEP_MAX_TOKENS,
    system: stepSystem(stepInstruction(context, "lektorat"), context.settings, [
      QUESTION_RULES,
      ...blockRoleRules(context),
      TRUST_ELEMENTS_RULE,
      ...keptPassagesRules(context, KEPT_PASSAGES_KEEP_RULE),
      ...clientWishesRules(context),
    ]),
    user: join([
      pageBlock(context),
      currentTextBlock(context),
      keptPassagesBlock(context),
      anbieterBlock(context),
      settingsBlock(context.settings),
      avatarBlock(context),
      clientWishesBlock(context),
      notesBlock(context),
    ]),
    tool: {
      name: "submit_lektorat",
      description: "Korrigierter Text und verbleibende Befunde.",
      input_schema: {
        type: "object",
        properties: {
          ...TEXT_PROPERTIES,
          final_findings: FINDINGS_SCHEMA,
        },
        required: ["title", "meta_description", "blocks", "final_findings"],
      },
    },
    normalize: (json, ctx): LektoratOutput => {
      const out = normalizeTextOutput(json, ctx);
      const blocks = keepHeroBlock(out.blocks, ctx.blocks);
      return { ...out, blocks, final_findings: normalizeFindings(rec(json).final_findings, blockIds(blocks)) };
    },
  };
}

/** The open points as JSON; when they are too many, whole entries go from the end, with a note. */
function openFindingsJson(findings: readonly unknown[]): string {
  const { json, dropped } = shrinkStepOutput([...findings]);
  return `${json}${droppedNote(dropped)}`;
}

/** Open points still on the page when the Endabnahme runs (the Aktualitätsprüfung's ones survive the later rewrites). */
function openFindingsBlock(context: Pick<ContentPipelineContext, "openFindings">): string {
  const findings = context.openFindings ?? [];
  if (findings.length === 0) return "";
  return `## Offene Punkte aus früheren Schritten (z. B. Aktualitätsprüfung) – in unresolved übernehmen, solange sie zutreffen\n${openFindingsJson(findings)}`;
}

/** „So lassen“: the points the editor decided to leave, so the Endabnahme does not report them again. */
export function keptFindingsBlock(context: Pick<ContentPipelineContext, "keptFindings">): string {
  const kept = context.keptFindings ?? [];
  if (kept.length === 0) return "";
  const lines = kept.map((k) => `- ${k.title}: ${k.problem.replace(/\s+/g, " ").slice(0, 400)}${k.block_id ? ` (Abschnitt ${k.block_id})` : ""}`);
  return `## Von der Redaktion bewusst so gelassen (kein Befund)
Diese Punkte hat die Redaktion geprüft und entschieden, dass der Text so bleibt. Melde sie nicht erneut, auch nicht mit anderen Worten. Ein neuer, anderer Verstoß an derselben Stelle ist weiterhin ein Befund.
${lines.join("\n")}`;
}

/**
 * Output budget of the Endabnahme. It carries the open points of earlier steps into
 * `unresolved`: with GEO switched off for the page the Faktencheck's findings are still open
 * too (a real page: 13 of them plus 8 from the Lektorat, about 3,500 tokens), and 3,000 cut
 * the answer off. Only what is written is billed.
 */
export const ENDABNAHME_MAX_TOKENS = 8_000;

function endabnahme(context: ContentPipelineContext): ContentStepSpec {
  return {
    maxTokens: ENDABNAHME_MAX_TOKENS,
    system: `${BASE_RULES}

${QUESTION_RULES}

Schritt ${CONTENT_STEP_ENDABNAHME} Endabnahme: Du bist die letzte Kontrolle vor der Freigabe durch einen Menschen. Du änderst nichts mehr.
unresolved: alles, was die Freigabe noch verhindern könnte – unbelegte Zahl, rechtliches Risiko, fehlender Kontaktweg, verbotenes Wort, Anredebruch, ein stehengebliebener Platzhalter [BITTE PRÜFEN: …] oder [QUELLE BITTE ERGÄNZEN], eine fehlende Verlinkung auf das Hauptsilo bei einer Unterseite, ein offener Punkt der Aktualitätsprüfung. Leer, wenn der Text freigegeben werden kann. Gewollt und kein Befund: [LINK: …]-Marker (setzt das Web-Team), der Marker [VERTRAUENSELEMENTE] (die Leiste setzt der Code bzw. das Web-Team), der Marker [DATUM] (das Datum setzt das Web-Team beim Veröffentlichen), z. B. „Zuletzt aktualisiert: [DATUM]“ oder „Stand: [DATUM]“, und Platzhalter aus „Offen – der Kunde prüft noch“ (die meldet das System selbst).
summary: 2–3 Sätze für die Redaktion: Was die Seite leistet, worauf beim Freigeben zu achten ist.${endabnahmeClientRules(context) ? `\n${endabnahmeClientRules(context)}` : ""}`,
    user: join([
      pageBlock(context),
      currentTextBlock(context),
      outputBlock(context, CONTENT_STEP_LEKTORAT, `Lektorat (Schritt ${CONTENT_STEP_LEKTORAT}) – gemeldete Befunde`),
      openFindingsBlock(context),
      keptFindingsBlock(context),
      anbieterBlock(context),
      kontaktBlock(context),
      settingsBlock(context.settings),
      avatarBlock(context),
      clientWishesBlock(context),
      notesBlock(context),
    ]),
    tool: {
      name: "submit_endabnahme",
      description: "Offene Punkte und Zusammenfassung für die Freigabe.",
      input_schema: {
        type: "object",
        properties: {
          unresolved: FINDINGS_SCHEMA,
          summary: { type: "string" },
        },
        required: ["unresolved", "summary"],
      },
    },
    normalize: (json, ctx): EndabnahmeOutput => {
      const r = rec(json);
      return { unresolved: normalizeFindings(r.unresolved, blockIds(ctx.blocks)), summary: str(r.summary, 1_000) };
    },
  };
}

// --- Watermark Entfernung: AI-sounding sentences rephrased, on Grok --------------------------------

/**
 * The Watermark step runs on Grok (xAI, see `xai.ts` and `rephrase.ts`), not on Claude, and not through
 * a tool-forced JSON answer: one chunk of sections goes in as HTML and comes back as HTML.
 * This builds the prompt for one chunk; the same settings and notes as every other step.
 * The Watermark tool under Verwaltung builds its chunks with this very function (without
 * settings, see `REPHRASE_OWN_VORGABEN`), so the two never drift apart.
 */
export function rephraseChunkPrompt(context: RephrasePromptContext, chunk: readonly ContentTextBlock[]): { system: string; user: string } {
  return {
    system: REPHRASE_SYSTEM,
    user: join([
      `## Abschnitte (bitte in derselben Form zurückgeben, nur der Text darin neu formuliert)\n${rephraseChunkHtml(chunk)}`,
      context.settings ? settingsBlock(context.settings) : REPHRASE_OWN_VORGABEN,
      rephraseKeywordsBlock(context, chunk),
      rephraseBlockedBlock(context),
      rephraseWishesBlock(context),
      notesBlock(context),
    ]),
  };
}

/**
 * The wishes for the Grok pass, with the priority in a sentence: the system prompt is shared
 * with the standalone Watermark tool and stays as it is.
 */
export function rephraseWishesBlock(context: Pick<RephrasePromptContext, "wishes">): string {
  const block = clientWishesBlock(context);
  if (!block) return "";
  return `${block}\nDiese Hinweise gelten auch beim Neuformulieren, außer sie widersprechen den Fakten, der Anrede oder den verbotenen Wörtern; dann gilt die Regel.`;
}

const SPECS: Record<number, (context: ContentPipelineContext) => ContentStepSpec> = {
  [CONTENT_STEP_ANALYSE]: analyse,
  [CONTENT_STEP_SEO]: seo,
  [CONTENT_STEP_FAKTENCHECK]: faktencheck,
  [CONTENT_STEP_GEO]: geo,
  [CONTENT_STEP_HORMOZI]: hormozi,
  [CONTENT_STEP_VERMENSCHLICHUNG]: vermenschlichung,
  [CONTENT_STEP_LEKTORAT]: lektorat,
  [CONTENT_STEP_ENDABNAHME]: endabnahme,
};

/** The Claude steps that return the whole text with a role per block (the Aktualitätsprüfung keeps every role in its own normaliser). */
const ROLE_TEXT_STEPS: ReadonlySet<number> = new Set([
  CONTENT_STEP_SEO,
  CONTENT_STEP_GEO,
  CONTENT_STEP_HORMOZI,
  CONTENT_STEP_VERMENSCHLICHUNG,
  CONTENT_STEP_LEKTORAT,
]);

/**
 * A text step's output with a role on every block: the model's, else the one of the same id in
 * the previous text, else „sonstiges“ (the hero block: „hero“). Any other output stays as it is.
 */
export function withSettledRoles<T>(output: T, previous: readonly ContentTextBlock[]): T {
  const blocks = (output as { blocks?: unknown } | null)?.blocks;
  if (!Array.isArray(blocks)) return output;
  const hero = (b: ContentTextBlock): ContentTextBlock =>
    b.role || b.id !== CONTENT_HERO_BLOCK_ID ? b : { ...b, role: previous.find((p) => p.id === b.id)?.role ?? "hero" };
  return { ...(output as object), blocks: settleBlockRoles((blocks as ContentTextBlock[]).map(hero), previous) } as T;
}

/** A text step's output with the bar placed by `place`; any other output stays as it is. */
export function withTrustElements<T>(
  output: T,
  previous: readonly ContentTextBlock[],
  place: (blocks: readonly ContentTextBlock[], previous: readonly ContentTextBlock[]) => ContentTextBlock[],
): T {
  const blocks = (output as { blocks?: unknown } | null)?.blocks;
  if (!Array.isArray(blocks)) return output;
  return { ...(output as object), blocks: place(blocks as ContentTextBlock[], previous) } as T;
}

export function contentStepSpec(step: number, context: ContentPipelineContext): ContentStepSpec {
  if (step === CONTENT_STEP_WATERMARK) {
    throw new Error(`Schritt ${step} läuft in Abschnittsgruppen auf Grok (rephraseChunkPrompt), nicht als Tool-Aufruf.`);
  }
  if (step === CONTENT_STEP_AKTUALITAET) {
    throw new Error(`Schritt ${step} läuft in zwei Aufrufen mit Websuche (aktualitaet.ts), nicht als einzelner Tool-Aufruf.`);
  }
  const build = SPECS[step];
  if (!build) throw new Error(`Unbekannter Schritt ${step}.`);
  const spec = build(context);
  if (!ROLE_TEXT_STEPS.has(step)) return spec;
  const normalize = spec.normalize;
  // The bar `[VERTRAUENSELEMENTE]`: SEO puts it right after the hero, every later step gets it back there.
  const trust = step === CONTENT_STEP_SEO ? placeTrustElementsBlock : (blocks: readonly ContentTextBlock[], previous: readonly ContentTextBlock[]) => keepTrustElementsBlock(blocks, previous);
  return { ...spec, normalize: (json, ctx) => withSettledRoles(withTrustElements(normalize(json, ctx), ctx.blocks, trust), ctx.blocks) };
}
