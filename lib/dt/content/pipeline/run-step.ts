/**
 * Executes one pipeline step for a page: loads the context, calls the model, stores the
 * result on `dt_content_steps` and `dt_content_pages`. Called by the `content.page` job.
 * A step the editor switched off for the page goes through `skipContentStep` instead.
 */

import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";

import { defaultAvatarOptionId } from "@/lib/dt/agents/mix";
import { contactPromptData } from "@/lib/dt/contact-data";
import { loadOrgContactData } from "@/lib/dt/contact-data-store";
import { addOrgQuestions, customerAnswersFromPool, loadOrgQuestions } from "@/lib/dt/content/org-questions";
import {
  ANSWERS_MAX_TOKENS,
  ANSWERS_TOOL,
  ANSWERS_USAGE_MODE,
  answerTargets,
  answersPassPrompt,
  applyDrops,
  normalizeAnswersOutput,
} from "@/lib/dt/content/pipeline/answers";
import type { ContentFinding } from "@/lib/dt/content/types";
import { rephraseProtectedTerms, rephraseRejectedFindings } from "@/lib/dt/content/pipeline/rephrase-guard";
import { planQuestionStop, questionStopOutcome, questionStopKeep, questionStopPassItems, readQuestionStop } from "@/lib/dt/content/pipeline/question-stop";
import { buildContentKnowledge, customerAnswerNote } from "@/lib/dt/content/pipeline/questions";
import { parseClientWishes } from "@/lib/dt/content/client-wishes";
import {
  loadContentAnbieterSources,
  loadContentAvatarOptions,
  loadContentAvatarRow,
  loadContentZielgruppenAvatars,
} from "@/lib/dt/content/load-sources";
import { contentTextKey, readAktualitaetProgress, type AktualitaetProgress } from "@/lib/dt/content/freshness";
import { avatarFromAgent } from "@/lib/dt/content/mapping";
import {
  EMPTY_CONTENT_ZIELGRUPPEN,
  audienceBudget,
  audienceBudgetMessage,
  contentPrimaryMax,
  hasContentZielgruppen,
  normalizeZielgruppenLists,
} from "@/lib/dt/content/zielgruppen";
import { suggestContentZielgruppen } from "@/lib/dt/content/pipeline/zielgruppen-suggest";
import { loadDuplicateFindings } from "@/lib/dt/content/pipeline/duplicate-findings";
import { deriveInternalLinkTargets, withStandortLinkTargets } from "@/lib/dt/content/link-targets";
import { loadContentModelConfig } from "@/lib/dt/content/model-config-db";
import { effectiveContentPageType } from "@/lib/dt/content/page-types";
import {
  aktualitaetNeedsNoResult,
  aktualitaetResearchPrompt,
  aktualitaetTextKey,
  aktualitaetWriteSpec,
  inspectResearchBlocks,
  researchFromCall,
  researchProblem,
  unchangedAktualitaetOutput,
  type AktualitaetOutput,
} from "@/lib/dt/content/pipeline/aktualitaet";
import { ContentLlmError, callContentResearch, callContentTool } from "@/lib/dt/content/pipeline/llm";
import { extractBlockedStatements } from "@/lib/dt/content/pipeline/blocked";
import {
  checkKeptPassages,
  keepGuardFindings,
  keepGuardMissCount,
  keepGuardRetryNote,
  keptPassageItems,
  readKeepGuardProgress,
  type KeepGuardCheck,
  type KeepGuardProgress,
  type KeptPassageItems,
} from "@/lib/dt/content/pipeline/keep-guard";
import { keepPendingPlaceholders } from "@/lib/dt/content/pipeline/kunde-prueft";
import {
  missingRequiredRoles,
  readRoleGuardProgress,
  roleGuardApplies,
  roleGuardFindings,
  roleGuardRetryNote,
  roleGuardWaits,
  type RoleGuardProgress,
  type RoleGuardRole,
} from "@/lib/dt/content/pipeline/role-guard";
import { PAGE_FACTS_USAGE_MODE, emptyPageFacts, evaluationSkipReason, pageFactsFromCall, pageFactsPrompt } from "@/lib/dt/content/pipeline/page-facts";
import { readPageFacts, withoutPageFacts, type ContentPageFacts } from "@/lib/dt/content/pipeline/page-facts-model";
import { CONTENT_RESEARCH_USAGE_MODE, EXISTING_TEXT_MAX_CHARS, runContentResearch } from "@/lib/dt/content/pipeline/research";
import {
  CONTENT_RESEARCH_MAX_MS,
  contentResearchDue,
  readContentResearch,
  withoutContentResearch,
  type ContentPageResearch,
} from "@/lib/dt/content/pipeline/research-model";
import {
  contentStepSpec,
  keptPassages,
  keptPassagesBlock,
  type AnalyseOutput,
  type ContentPipelineContext,
  type ContentStepSpec,
  type FaktencheckOutput,
  type TextOutput,
  MAX_STANDALONE_MATERIAL_CHARS,
} from "@/lib/dt/content/pipeline/prompts";
import { readRephraseProgress, rephraseBlockCount, type RephraseProgress } from "@/lib/dt/content/pipeline/rephrase";
import { runRephraseOnBlocks } from "@/lib/dt/content/pipeline/rephrase-runner";
import {
  liveTextFailureMessage,
  uploadTextFailureMessage,
  skippedStepPatch,
  stepPatchFor,
  type LiveTextImport,
  type StepPatch,
} from "@/lib/dt/content/pipeline/step-patch";
import {
  CONTENT_STEP_AKTUALITAET,
  CONTENT_STEP_ANALYSE,
  CONTENT_STEP_ENDABNAHME,
  CONTENT_STEP_FAKTENCHECK,
  CONTENT_STEP_SEO,
  contentStepDefinition,
  contentStepSkippable,
  type ContentStepDefinition,
} from "@/lib/dt/content/pipeline/steps";
import { estimateCostEur, estimateWebSearchCostEur, roundEur } from "@/lib/dt/content/pricing";
import {
  ContentTextLimitError,
  blocksToPromptText,
  htmlToMarkdown,
  parseBlocksFromHtml,
  renderBlocksHtml,
  type ContentTextBlock,
} from "@/lib/dt/content/render";
import {
  contentDbErrorMessage,
  contentStructureOutline,
  isMissingCacheTokensColumnError,
  isMissingStopReasonColumnError,
  loadContentPageOutline,
  loadContentSettings,
  num,
  resetContentStepsFrom,
  settingsFromRow,
  type ContentPageRow,
  type ContentStepRow,
} from "@/lib/dt/content/store";
import { loadContentStepPrompts } from "@/lib/dt/content/step-prompts";
import { loadTexterPrompt } from "@/lib/dt/content/texter-prompt";
import { loadContentTypePromptsForRun } from "@/lib/dt/content/type-prompts-db";
import { recordLlmUsageEvent, usageEventTokens, type LlmTokenUsage } from "@/lib/dt/record-llm-usage";
import { loadPageTextUpload } from "@/lib/dt/content/text-uploads";
import { uploadBlocksToMarkdown } from "@/lib/dt/content/upload-match";
import { loadCrawledPageInput } from "@/lib/dt/text-tools/crawl-source";
import type { WorkshopSectionStatus, WorkshopSource } from "@/lib/dt/transcripts/workshop-model";
import { loadWorkshopState } from "@/lib/dt/transcripts/workshop-store";

export type StepOutcome = {
  step: number;
  /** True when the pipeline must stop here (questions for the customer, finished, or stopped). */
  halted: boolean;
  /** The page was stopped or reset while the model was answering; nothing was saved. */
  discarded?: boolean;
  /**
   * The step saved its progress but is not done (Watermark Entfernung ran out of job budget
   * between two chunks, the Aktualitätsprüfung between its research and its result): the job
   * continues it in the next tick, without counting a failed attempt.
   */
  partial?: boolean;
  /** The editor switched the step off: marked „skipped“, no model call, 0 €. */
  skipped?: boolean;
  model: string;
  costEur: number;
};

/**
 * How much of an uploaded Word text the prompts see. 6.000 characters (about 900 words) cut a
 * normal service page in half; unlike the crawl text, which is page chrome plus body and only a
 * hint, the Word file IS the page the customer wrote and the step improves. 30.000 covers a
 * page of about 4.500 words whole and is the budget the standalone SEO tool already gives an
 * uploaded text (`MAX_STANDALONE_MATERIAL_CHARS`); the ingest refuses files over 60.000.
 */
export const UPLOAD_EXISTING_TEXT_MAX_CHARS = MAX_STANDALONE_MATERIAL_CHARS;
/** „Antworten einarbeiten“ with a model call starts only with this much of the job's budget left. */
const ANSWERS_MIN_MS = 60_000;
/** A second attempt inside one step (Vermenschlichung) needs this much of the budget left. */
const MIN_RETRY_MS = 60_000;
const DEFAULT_STEP_TIMEOUT_MS = 240_000;
/**
 * The Aktualitätsprüfung's web research may use nearly the whole tick: the job handler starts it
 * only with `FULL_TEXT_STEP_MS` left, so it gets 185–210 s. With 150 s it ran into the time limit
 * on long pages with many legal figures (Seniorenbetreuung, „Ambulante Pflege“, 15.12. and 17.12.):
 * one research answer took about 65 s to over 150 s. The result call then follows in the next tick.
 */
const AKTUALITAET_RESEARCH_MAX_MS = 210_000;
/**
 * The result call returns the changes and the Abschnitte they touch. With less budget than this
 * left after the research, it waits for the next tick; the research is saved and not paid twice.
 */
const AKTUALITAET_WRITE_MIN_MS = 100_000;
/**
 * The keep-guard's rerun of a whole-text step (`keep-guard.ts`) runs at once only with this much
 * of the job's budget left. The first answer usually takes most of a tick: then it is saved in the
 * step row and the next tick reruns with a full slot (`partial`), without paying the first again.
 */
const KEEP_GUARD_RERUN_MIN_MS = 150_000;

/**
 * The text the page has today, or null (structure pages, no crawl row): for a page taken over
 * from the crawl the stored text of the live page; for a page with an uploaded Word file that
 * file's text with its headings as Markdown lines. An upload page never reads the crawl, also
 * when the row carries a live URL.
 */
export async function loadExistingText(service: SupabaseClient, page: ContentPageRow): Promise<string | null> {
  if (page.source === "upload") {
    const upload = await loadPageTextUpload(service, page);
    const markdown = upload ? uploadBlocksToMarkdown(upload.blocks).trim() : "";
    return markdown ? markdown.slice(0, UPLOAD_EXISTING_TEXT_MAX_CHARS) : null;
  }
  if (!page.source_url) return null;
  const { data, error } = await service
    .from("dt_site_pages")
    .select("text_content")
    .eq("organisation_id", page.organisation_id)
    .eq("url", page.source_url)
    .maybeSingle();
  if (error) {
    console.warn("[content] live page text not readable:", error.message);
    return null;
  }
  const text = (data?.text_content as string | null | undefined)?.trim() ?? "";
  return text ? text.slice(0, EXISTING_TEXT_MAX_CHARS) : null;
}

export async function loadContext(
  service: SupabaseClient,
  page: ContentPageRow,
  steps: ContentStepRow[],
): Promise<{ context: ContentPipelineContext; avatarId: string | null }> {
  // The editable texts (Texter prompt, Textvorlagen, step instructions) are read for every
  // step, so a save under Globale Prompts reaches the next step without a deploy. So are the
  // client data: the Kontaktdaten and the Kundenwünsche (settings row and page row).
  // The Analyse's row holds the Faktenauszug and the Recherche, made before the Analyse and kept
  // whatever the row's status is. The Recherche's live text (web_fetch) replaces the crawl text.
  const analyseOutput = steps.find((row) => row.step === CONTENT_STEP_ANALYSE)?.output;
  const research = readContentResearch(analyseOutput);
  const liveText = page.source === "crawl" ? (research?.live_text ?? null) : null;
  const [{ data: organisation }, settingsRow, anbieter, outlinePages, existingText, typePrompts, texterPrompt, stepPrompts, contactData, pool] = await Promise.all([
    service.from("organisations").select("name").eq("id", page.organisation_id).maybeSingle(),
    loadContentSettings(service, page.organisation_id),
    loadContentAnbieterSources(service, page.organisation_id),
    loadContentPageOutline(service, page.organisation_id),
    liveText ?? loadExistingText(service, page),
    loadContentTypePromptsForRun(service),
    loadTexterPrompt(service),
    loadContentStepPrompts(service),
    loadOrgContactData(service, page.organisation_id),
    loadOrgQuestions(service, page.organisation_id),
  ]);
  const contact = contactPromptData(contactData.data, { ansprechpartnerRole: contactData.columns.firstContact?.role ?? null });
  if (!settingsRow) {
    throw new ContentLlmError("Die Einstellungen für Texte sind noch nicht bestätigt.", false);
  }
  const sections = anbieter.sections;
  if (sections.length === 0) {
    throw new ContentLlmError(
      "Keine Anbieterfakten vorhanden (weder Anbieter-Fragebogen noch ausgewertete Gespräche).",
      false,
    );
  }

  let avatarId = settingsRow.avatar_agent_id;
  if (!avatarId) {
    avatarId = defaultAvatarOptionId(await loadContentAvatarOptions(service, page.organisation_id));
  }
  let avatarRow = avatarId ? await loadContentAvatarRow(service, page.organisation_id, avatarId) : null;
  const avatar = avatarRow ? avatarFromAgent(avatarRow) : null;

  // Zielgruppen of this page: they replace the Standard-Zielgruppe for every step. Avatars that were
  // deleted or switched off meanwhile drop out; without a primary one left, the standard applies.
  // The page type's limit applies here too: after a change of type, primary ones over it count as secondary.
  const stored = page.zielgruppen ?? EMPTY_CONTENT_ZIELGRUPPEN;
  const zielgruppen = { ...stored, ...normalizeZielgruppenLists(stored.primary, stored.secondary, undefined, contentPrimaryMax(page.page_type)) };
  let audience: ContentPipelineContext["audience"] = null;
  if (hasContentZielgruppen(zielgruppen)) {
    const rows = await loadContentZielgruppenAvatars(service, page.organisation_id);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const member = (id: string) => {
      const row = byId.get(id);
      if (!row) return null;
      const a = avatarFromAgent(row);
      return { name: a.name, role: a.role, beschreibung: a.beschreibung };
    };
    const primary = zielgruppen.primary.map(member).filter((m): m is NonNullable<typeof m> => m !== null);
    if (primary.length > 0) {
      audience = { primary, secondary: zielgruppen.secondary.map(member).filter((m): m is NonNullable<typeof m> => m !== null) };
      // Usage events name the first primary Zielgruppe.
      avatarRow = byId.get(zielgruppen.primary.find((id) => byId.has(id))!) ?? avatarRow;
    }
  }

  const outputs: ContentPipelineContext["outputs"] = {};
  for (const row of steps) {
    // The Analyse's row also holds the Faktenauszug and the Recherche; the prompts quote the Analyse without them.
    if (row.status === "done" || row.status === "waiting") outputs[row.step] = withoutContentResearch(withoutPageFacts(row.output));
  }
  const pageFacts = readPageFacts(analyseOutput);

  // A page whose Seitenstruktur named no link targets (crawl pages, an Excel row without Hauptsilo) would get
  // no internal link at all: its targets are the best fitting other pages of the table.
  const derivedLinkTargets =
    page.internal_link_targets.length === 0
      ? (() => {
          const derived = deriveInternalLinkTargets(
            { slug: page.slug, name: page.name, path: page.path, level: page.level, pillar_name: page.pillar_name, page_role: page.page_role, page_type: page.page_type, main_keyword: page.main_keyword, keywords: page.keywords },
            outlinePages,
          );
          return derived.length > 0 ? derived : null;
        })()
      : null;

  const pageType = effectiveContentPageType(page);
  // The Seitenstruktur's targets; without them (crawl pages) the best fitting other pages of the table.
  // A Hauptsilo Standort-Übersicht may link every Standortseite of the table on top of that.
  const linkTargets = withStandortLinkTargets({ slug: page.slug, name: page.name, page_type: pageType }, derivedLinkTargets ?? page.internal_link_targets, outlinePages);

  const built: { context: ContentPipelineContext; avatarId: string | null } = {
    avatarId: avatarRow?.id ?? null,
    context: {
      organisationName: (organisation?.name as string | undefined)?.trim() || "",
      page: {
        name: page.name,
        path: page.path,
        level: page.level,
        url: page.source_url,
        source: page.source,
        page_role: page.page_role,
        page_type: pageType,
        pillar_name: page.pillar_name,
        estimated_traffic: page.estimated_traffic,
        keywords: page.keywords,
        h1_options: page.h1_options,
        user_questions: page.user_questions,
        ki_prompt: page.ki_prompt,
        internal_link_targets: linkTargets,
        internal_link_targets_derived: derivedLinkTargets != null,
      },
      structureOutline: contentStructureOutline(outlinePages, page),
      existingText,
      sections,
      settings: settingsFromRow(settingsRow),
      avatar: avatar ? { name: avatar.name, role: avatar.role, beschreibung: avatar.beschreibung } : null,
      audience,
      typePrompts,
      texterPrompt,
      stepPrompts,
      notes: page.notes,
      contact,
      customerAnswers: customerAnswersFromPool(pool),
      knowledge: buildContentKnowledge({
        contact: contactData.data,
        pool,
        notes: page.notes,
        anbieterText: [...anbieter.sections.map((s) => s.current), ...(pageFacts?.facts ?? []).map((f) => f.fact)].join("\n"),
      }),
      pageFacts,
      research,
      wishes: {
        organisation: parseClientWishes(settingsRow.client_wishes),
        page: parseClientWishes(page.client_wishes),
      },
      freshness: page.freshness,
      openFindings: page.findings,
      keptFindings: readQuestionStop(page.question_stop).kept ?? [],
      outputs,
      blocks: parseBlocksFromHtml(page.html),
      title: page.title,
      metaDescription: page.meta_description,
    },
  };
  // „KUNDE PRÜFT“ answers (pool and notes): every step sees them with their placeholders.
  built.context.pendingChecks = built.context.knowledge?.pending ?? [];
  return built;
}

async function upsertStep(
  service: SupabaseClient,
  page: ContentPageRow,
  step: number,
  patch: Partial<ContentStepRow>,
): Promise<void> {
  const def = contentStepDefinition(step);
  const row = { page_id: page.id, organisation_id: page.organisation_id, step, name: def?.name ?? `Schritt ${step}`, ...patch };
  let { error } = await service.from("dt_content_steps").upsert(row, { onConflict: "page_id,step" });
  if (error && ("cache_write_tokens" in row || "cache_read_tokens" in row) && isMissingCacheTokensColumnError(error)) {
    // Migration 20261203 not run yet: the step is saved without its prompt-cache tokens.
    const rest: Record<string, unknown> = { ...row };
    delete rest.cache_write_tokens;
    delete rest.cache_read_tokens;
    ({ error } = await service.from("dt_content_steps").upsert(rest, { onConflict: "page_id,step" }));
  }
  if (error && "stop_reason" in row && isMissingStopReasonColumnError(error)) {
    // Migration 20261111 not run yet: the step is saved without its stop_reason (nor cache tokens).
    const rest: Record<string, unknown> = { ...row };
    delete rest.stop_reason;
    delete rest.cache_write_tokens;
    delete rest.cache_read_tokens;
    ({ error } = await service.from("dt_content_steps").upsert(rest, { onConflict: "page_id,step" }));
  }
  if (error) throw new Error(contentDbErrorMessage(error, "Schritt konnte nicht gespeichert werden"));
}

type ModelCall = { json: unknown; usage: LlmTokenUsage; model: string; stopReason?: string | null };

/** The step's tokens summed over its calls, from what an earlier attempt already paid (`carried`). */
function sumCallUsage(calls: readonly ModelCall[], carried: Required<Omit<LlmTokenUsage, "cacheWrite1hTokens">>) {
  return calls.reduce(
    (sum, call) => ({
      inputTokens: sum.inputTokens + call.usage.inputTokens,
      outputTokens: sum.outputTokens + call.usage.outputTokens,
      cacheWriteTokens: sum.cacheWriteTokens + (call.usage.cacheWriteTokens ?? 0),
      cacheReadTokens: sum.cacheReadTokens + (call.usage.cacheReadTokens ?? 0),
    }),
    carried,
  );
}

/** `stop_reason` of the step's last call, for the step row. */
function lastStopReason(calls: readonly ModelCall[]): string | null {
  return calls[calls.length - 1]?.stopReason ?? null;
}

/**
 * After a step's patch: its company questions go into the organisation's pool, and the step row
 * records what the question rules did (asked, company, unasked, suppressed).
 */
async function settleQuestionPlan(
  service: SupabaseClient,
  page: ContentPageRow,
  patch: Pick<StepPatch, "firmaQuestions" | "questionPlan">,
  output: unknown,
): Promise<Record<string, unknown>> {
  if (patch.firmaQuestions?.length) await addOrgQuestions(service, page.organisation_id, page.slug, patch.firmaQuestions);
  const stored = (output && typeof output === "object" ? output : {}) as Record<string, unknown>;
  return patch.questionPlan ? { ...stored, question_plan: patch.questionPlan } : stored;
}

/** A text step's output with every „KUNDE PRÜFT“ placeholder of the previous text still in it. */
function keepPending(output: unknown, context: ContentPipelineContext): unknown {
  const blocks = (output as { blocks?: unknown } | null)?.blocks;
  if (!Array.isArray(blocks) || !context.pendingChecks?.length) return output;
  const kept = keepPendingPlaceholders(blocks as ContentTextBlock[], context.blocks, context.pendingChecks);
  if (kept.restored.length > 0) console.warn("[content] KUNDE-PRÜFT-Platzhalter wiederhergestellt:", kept.restored);
  return { ...(output as Record<string, unknown>), blocks: kept.blocks };
}

function outputBlocks(output: unknown): ContentTextBlock[] {
  const blocks = (output as { blocks?: unknown } | null)?.blocks;
  return Array.isArray(blocks) ? (blocks as ContentTextBlock[]) : [];
}

/** What a saved first answer was made from; another text, title, meta or kept passages mean start again. */
function keepGuardTextKey(context: ContentPipelineContext): string {
  return contentTextKey([blocksToPromptText(context.blocks), context.title, context.metaDescription, keptPassagesBlock(context)]);
}

/** The checkable items of the passages the Analyse kept; empty on every page without them. */
function keepGuardItems(context: ContentPipelineContext): KeptPassageItems[] {
  return keptPassageItems(keptPassages(context));
}

/**
 * The keep-guard's rerun: the step once more with the note what is missing (`keepGuardRetryNote`).
 * The new answer is kept unless it misses more than the first; a failed call leaves the first.
 */
export async function keepGuardRerun(input: {
  spec: ContentStepSpec;
  context: ContentPipelineContext;
  models: string[];
  timeoutMs: number | undefined;
  output: unknown;
  check: KeepGuardCheck;
  items: readonly KeptPassageItems[];
  fromScratch: boolean;
  /** The model works on its first answer (all Claude text steps but the Aktualitätsprüfung). */
  fromFirstAttempt: boolean;
  onCall: (call: ModelCall) => Promise<void>;
  /** Tests hand in a stub; no network. */
  callTool?: typeof callContentTool;
}): Promise<{ output: unknown; check: KeepGuardCheck; call: ModelCall | null }> {
  const { spec, context, check } = input;
  const note = keepGuardRetryNote(check.missing, input.fromFirstAttempt ? outputBlocks(input.output) : null);
  let call: ModelCall | null = null;
  try {
    call = await (input.callTool ?? callContentTool)({
      models: input.models,
      system: spec.system,
      user: `${spec.user}\n\n${note}`,
      tool: spec.tool,
      maxTokens: spec.maxTokens,
      timeoutMs: input.timeoutMs,
    });
    await input.onCall(call);
    const retried = keepPending(spec.normalize(call.json, context), context);
    const recheck = checkKeptPassages(input.items, context.blocks, outputBlocks(retried), { fromScratch: input.fromScratch });
    if (outputBlocks(retried).length > 0 && keepGuardMissCount(recheck.missing) <= keepGuardMissCount(check.missing)) {
      return { output: retried, check: recheck, call };
    }
  } catch (error) {
    // The first answer stands; what it lacks becomes an open point.
    console.warn("[content] keep-guard rerun failed:", error instanceof Error ? error.message : error);
  }
  return { output: input.output, check, call };
}

/**
 * The role guard's rerun after SEO (`role-guard.ts`): the step once more with the note which of
 * Pain Points and Wunschergebnis is missing, what the Analyse found for it and the first answer.
 * The new answer is kept only when it misses fewer roles and loses no more kept passages than the
 * first; a failed call leaves the first.
 */
export async function roleGuardRerun(input: {
  spec: ContentStepSpec;
  context: ContentPipelineContext;
  models: string[];
  timeoutMs: number | undefined;
  output: unknown;
  missing: readonly RoleGuardRole[];
  /** The kept passages of the page (keep-guard); empty on pages without them. */
  keepItems: readonly KeptPassageItems[];
  fromScratch: boolean;
  onCall: (call: ModelCall) => Promise<void>;
  /** Tests hand in a stub; no network. */
  callTool?: typeof callContentTool;
}): Promise<{ output: unknown; missing: RoleGuardRole[]; call: ModelCall | null }> {
  const { spec, context } = input;
  const analyse = (context.outputs[CONTENT_STEP_ANALYSE] as Partial<AnalyseOutput> | undefined)?.hormozi;
  const note = roleGuardRetryNote(input.missing, analyse, outputBlocks(input.output));
  let call: ModelCall | null = null;
  try {
    call = await (input.callTool ?? callContentTool)({
      models: input.models,
      system: spec.system,
      user: `${spec.user}\n\n${note}`,
      tool: spec.tool,
      maxTokens: spec.maxTokens,
      timeoutMs: input.timeoutMs,
    });
    await input.onCall(call);
    const retried = keepPending(spec.normalize(call.json, context), context);
    const blocks = outputBlocks(retried);
    const missing = missingRequiredRoles(blocks);
    const keptLosses = (output: unknown) =>
      input.keepItems.length > 0
        ? keepGuardMissCount(checkKeptPassages(input.keepItems, context.blocks, outputBlocks(output), { fromScratch: input.fromScratch }).missing)
        : 0;
    if (blocks.length > 0 && missing.length < input.missing.length && keptLosses(retried) <= keptLosses(input.output)) {
      return { output: retried, missing, call };
    }
  } catch (error) {
    // The first answer stands; what it lacks becomes an open point.
    console.warn("[content] role-guard rerun failed:", error instanceof Error ? error.message : error);
  }
  return { output: input.output, missing: [...input.missing], call };
}

/**
 * One tool call on Claude, plus the step's own second attempt when its `retryHint` asks for
 * one and enough of the budget is left. Both calls are billed; the better-scored output is
 * kept. Watermark Entfernung does not come through here (see `runRephraseStep`); the
 * Aktualitätsprüfung uses it for its result call only.
 */
async function callStep(
  spec: ContentStepSpec,
  context: ContentPipelineContext,
  models: string[],
  timeoutMs: number | undefined,
): Promise<{ output: unknown; calls: ModelCall[] }> {
  const budget = timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
  const started = Date.now();
  const invoke = (user: string, timeout: number | undefined): Promise<ModelCall> =>
    callContentTool({ models, system: spec.system, user, tool: spec.tool, maxTokens: spec.maxTokens, timeoutMs: timeout });
  const first = await invoke(spec.user, timeoutMs);
  let output: unknown;
  try {
    output = spec.normalize(first.json, context);
  } catch (error) {
    // More Abschnitte than a text may have, or one that is too long: the step fails, nothing of
    // the answer is saved.
    if (error instanceof ContentTextLimitError) {
      throw new ContentLlmError(error.message, false, { stopReason: first.stopReason ?? null, outputTokens: first.usage.outputTokens });
    }
    throw error;
  }
  output = keepPending(output, context);
  const calls: ModelCall[] = [first];

  const hint = spec.retryHint?.(output) ?? null;
  const remaining = budget - (Date.now() - started);
  if (hint && remaining >= MIN_RETRY_MS) {
    try {
      const second = await invoke(`${spec.user}\n\n${hint}`, remaining);
      calls.push(second);
      const retried = keepPending(spec.normalize(second.json, context), context);
      const better = spec.score ? spec.score(retried) >= spec.score(output) : true;
      if (better) output = retried;
    } catch (error) {
      // The first attempt stands; a failed retry must not cost the step.
      console.warn("[content] retry inside step failed:", error instanceof Error ? error.message : error);
    }
  }
  return { output, calls };
}

/**
 * The step's refusal when the page's Zielgruppen do not fit into the prompt (profiles are never
 * shortened): a final error with the explanation, raised before any model call. Null when they fit.
 */
export function audienceBudgetError(context: Pick<ContentPipelineContext, "audience">): ContentLlmError | null {
  if (!context.audience) return null;
  const budget = audienceBudget(context.audience);
  return budget.over ? new ContentLlmError(audienceBudgetMessage(budget), false) : null;
}

export async function runContentStep(
  service: SupabaseClient,
  page: ContentPageRow,
  steps: ContentStepRow[],
  step: number,
  timeoutMs?: number,
): Promise<StepOutcome> {
  const def = contentStepDefinition(step);
  if (!def) throw new ContentLlmError(`Unbekannter Schritt ${step}.`, false);

  await upsertStep(service, page, step, {
    status: "running",
    error: null,
    started_at: new Date().toISOString(),
    finished_at: null,
  });
  await service.from("dt_content_pages").update({ step, error: null }).eq("id", page.id);

  // Zielgruppen je Seite: a page without any gets the DigitalTwin's suggestion before the Analyse
  // and runs with it (unconfirmed is fine). A failure never stops the page: it runs with the
  // Standard-Zielgruppe as before. Without the migration (`zielgruppen` not read) nothing happens.
  if (def.step === CONTENT_STEP_ANALYSE && page.zielgruppen && !hasContentZielgruppen(page.zielgruppen)) {
    const suggested = await suggestContentZielgruppen(service, page, page.started_by).catch((error: unknown) => ({
      ok: false as const,
      status: 500,
      message: error instanceof Error ? error.message : String(error),
    }));
    if (suggested.ok) {
      page = { ...page, zielgruppen: suggested.zielgruppen, cost_eur: roundEur(num(page.cost_eur) + suggested.cost_eur) };
    } else {
      console.warn("[dt/content] Zielgruppen-Vorschlag vor der Analyse:", suggested.message);
    }
  }

  const { context, avatarId } = await loadContext(service, page, steps);
  // Profiles are never shortened: a Zielgruppen block over the limit stops the step before any
  // model call, with the explanation (which Zielgruppen, how long, what to do). Nothing is saved.
  const tooLong = audienceBudgetError(context);
  if (tooLong) throw tooLong;
  if (def.provider === "xai") {
    return runRephraseStep({ service, page, def, steps, context, avatarId, timeoutMs });
  }
  if (def.step === CONTENT_STEP_AKTUALITAET) {
    return runAktualitaetStep({ service, page, def, steps, context, avatarId, timeoutMs });
  }
  const models = await loadContentModelConfig(service);
  if (def.step === CONTENT_STEP_ANALYSE && !context.pageFacts) {
    // First the Faktenauszug from the conversations; the Analyse itself follows in the next turn.
    return runPageFactsPart({ service, page, def, context, avatarId, models: models[def.tier], timeoutMs });
  }
  const priorOutput = steps.find((s) => s.step === step)?.output;
  if (def.step === CONTENT_STEP_ANALYSE && contentResearchDue(priorOutput)) {
    // Then the Recherche (live page, web search); the Analyse follows in the next turn.
    const researched = await runResearchPart({ service, page, def, context, avatarId, models: models[def.tier], timeoutMs, priorOutput });
    if (researched) return researched;
  }
  const spec = contentStepSpec(step, context);
  const deadline = Date.now() + (timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS);
  const recordCall = (call: ModelCall) =>
    recordLlmUsageEvent(service, {
      organisationId: page.organisation_id,
      userId: page.started_by,
      agentId: avatarId,
      mode: `content.${step}`,
      via: "direct",
      model: call.model,
      ...usageEventTokens(call.usage),
    });

  // Passages the Analyse kept from the existing text: every text step must keep their numbers and
  // names (`keep-guard.ts`). A first answer saved for the rerun is taken up instead of asked again.
  const keepItems = def.writesText ? keepGuardItems(context) : [];
  const guardKey = keepItems.length > 0 ? keepGuardTextKey(context) : "";
  const stepOutput = steps.find((s) => s.step === step)?.output;
  const resumed = guardKey ? readKeepGuardProgress(stepOutput, guardKey) : null;
  // Pain Points and Wunschergebnis (`role-guard.ts`): checked after every text step on every page
  // type but Ratgeber and Über uns; only SEO reruns. Its answer may wait in the step row like the keep-guard's.
  const rolesChecked = def.writesText && roleGuardApplies(context.page.page_type);
  const roleKey = rolesChecked && def.step === CONTENT_STEP_SEO ? keepGuardTextKey(context) : "";
  const roleResumed = roleKey && !resumed ? readRoleGuardProgress(stepOutput, roleKey) : null;
  const saved = resumed ?? roleResumed;

  let output: unknown;
  const calls: ModelCall[] = [];
  if (saved) {
    output = saved.output;
  } else {
    const first = await callStep(spec, context, models[def.tier], timeoutMs);
    output = first.output;
    for (const call of first.calls) {
      calls.push(call);
      await recordCall(call);
    }
  }
  const carried = {
    inputTokens: saved?.input_tokens ?? 0,
    outputTokens: saved?.output_tokens ?? 0,
    cacheWriteTokens: saved?.cache_write_tokens ?? 0,
    cacheReadTokens: saved?.cache_read_tokens ?? 0,
  };
  const totals = () => ({
    model: calls[calls.length - 1]?.model ?? saved?.model ?? "",
    usage: sumCallUsage(calls, carried),
    costEur: calls.reduce((sum, call) => sum + estimateCostEur(call.model, call.usage), saved?.cost_eur ?? 0),
    stopReason: lastStopReason(calls) ?? saved?.stop_reason ?? null,
  });
  /**
   * Too little time for a second whole text: the answer so far waits in the step row and the next
   * tick reruns from it (`partial`), without paying the first call again.
   */
  const waitForRerun = async (record: (sofar: ReturnType<typeof totals>) => KeepGuardProgress | RoleGuardProgress): Promise<StepOutcome> => {
    const sofar = totals();
    if (!(await pageStillOurs(service, page))) {
      return { step, halted: true, discarded: true, model: sofar.model, costEur: sofar.costEur };
    }
    const progress = record(sofar);
    await upsertStep(service, page, step, {
      status: "pending",
      output: progress as unknown as Record<string, unknown>,
      model: sofar.model || null,
      input_tokens: progress.input_tokens,
      output_tokens: progress.output_tokens,
      cache_write_tokens: sofar.usage.cacheWriteTokens,
      cache_read_tokens: sofar.usage.cacheReadTokens,
      cost_eur: progress.cost_eur,
      error: null,
      stop_reason: sofar.stopReason,
      finished_at: null,
    });
    return { step, halted: false, partial: true, model: sofar.model, costEur: 0 };
  };

  let keepFindings: ContentFinding[] | undefined = roleResumed?.keep_findings ?? undefined;
  // A resumed role-guard answer has been through the keep-guard already (its result is saved with it).
  if (keepItems.length > 0 && !roleResumed) {
    const fromScratch = def.step === CONTENT_STEP_SEO;
    let check = checkKeptPassages(keepItems, context.blocks, outputBlocks(output), { fromScratch });
    if (check.lost.length > 0) {
      const remaining = deadline - Date.now();
      if (!resumed && remaining < KEEP_GUARD_RERUN_MIN_MS) {
        // Too little time for a second whole text: the first answer waits in the step row.
        return waitForRerun((sofar) => ({
          version: 1,
          phase: "keep_guard",
          text_key: guardKey,
          output,
          model: sofar.model,
          input_tokens: sofar.usage.inputTokens,
          output_tokens: sofar.usage.outputTokens,
          cache_write_tokens: sofar.usage.cacheWriteTokens,
          cache_read_tokens: sofar.usage.cacheReadTokens,
          cost_eur: roundEur(sofar.costEur),
          stop_reason: sofar.stopReason,
        }));
      }
      const rerun = await keepGuardRerun({
        spec,
        context,
        models: models[def.tier],
        timeoutMs: resumed ? timeoutMs : remaining,
        output,
        check,
        items: keepItems,
        fromScratch,
        fromFirstAttempt: true,
        onCall: async (call) => {
          calls.push(call);
          await recordCall(call);
        },
      });
      output = rerun.output;
      check = rerun.check;
    }
    keepFindings = keepGuardFindings(check.missing, `dem Schritt ${def.name}`);
  }

  let roleFindings: ContentFinding[] | undefined;
  if (rolesChecked) {
    let missing = missingRequiredRoles(outputBlocks(output));
    if (def.step === CONTENT_STEP_SEO && missing.length > 0) {
      const remaining = deadline - Date.now();
      if (roleGuardWaits({ remainingMs: remaining, minMs: KEEP_GUARD_RERUN_MIN_MS, resumed: Boolean(roleResumed) })) {
        return waitForRerun((sofar) => ({
          version: 1,
          phase: "role_guard",
          text_key: roleKey,
          output,
          keep_findings: keepFindings ?? null,
          model: sofar.model,
          input_tokens: sofar.usage.inputTokens,
          output_tokens: sofar.usage.outputTokens,
          cache_write_tokens: sofar.usage.cacheWriteTokens,
          cache_read_tokens: sofar.usage.cacheReadTokens,
          cost_eur: roundEur(sofar.costEur),
          stop_reason: sofar.stopReason,
        }));
      }
      const rerun = await roleGuardRerun({
        spec,
        context,
        models: models[def.tier],
        timeoutMs: roleResumed ? timeoutMs : remaining,
        output,
        missing,
        keepItems,
        fromScratch: true,
        onCall: async (call) => {
          calls.push(call);
          await recordCall(call);
        },
      });
      if (rerun.output !== output) {
        output = rerun.output;
        // The kept passages are checked again on the text that is saved.
        if (keepItems.length > 0) {
          keepFindings = keepGuardFindings(checkKeptPassages(keepItems, context.blocks, outputBlocks(output), { fromScratch: true }).missing, `dem Schritt ${def.name}`);
        }
      }
      missing = rerun.missing;
    }
    roleFindings = roleGuardFindings(missing, `dem Schritt ${def.name}`);
  }
  const { model, usage, costEur, stopReason } = totals();

  // „Stoppen“, „Zurücksetzen“ or a new start while the model was answering: the cost is
  // recorded above, the result must not land on a page that is no longer this job's.
  if (!(await pageStillOurs(service, page))) {
    return { step, halted: true, discarded: true, model, costEur };
  }

  // The Endabnahme also lists what this text repeats from the other pages (code only).
  const duplicateFindings = def.step === CONTENT_STEP_ENDABNAHME ? await loadDuplicateFindings(service, page) : undefined;
  const patch = stepPatchFor(def, output, {
    ...page,
    knowledge: context.knowledge,
    duplicateFindings,
    keepGuardFindings: keepFindings,
    roleGuardFindings: roleFindings,
  });
  const { pagePatch, stepStatus, halted } = patch;
  pagePatch.cost_eur = roundEur(num(page.cost_eur) + costEur);
  const settled = await settleQuestionPlan(service, page, patch, output);
  // The Analyse's row keeps the Faktenauszug and the Recherche made before it, and their tokens
  // and cost (the page has them already).
  const facts = def.step === CONTENT_STEP_ANALYSE ? context.pageFacts ?? null : null;
  const research = def.step === CONTENT_STEP_ANALYSE ? context.research ?? null : null;
  const storedOutput = {
    ...(settled as Record<string, unknown>),
    ...(facts ? { page_facts: facts } : {}),
    ...(research ? { research } : {}),
  };

  await upsertStep(service, page, step, {
    status: stepStatus,
    output: facts || research ? storedOutput : settled,
    model,
    input_tokens: usage.inputTokens + (facts?.input_tokens ?? 0) + (research?.input_tokens ?? 0),
    output_tokens: usage.outputTokens + (facts?.output_tokens ?? 0) + (research?.output_tokens ?? 0),
    cache_write_tokens: usage.cacheWriteTokens + (facts?.cache_write_tokens ?? 0) + (research?.cache_write_tokens ?? 0),
    cache_read_tokens: usage.cacheReadTokens + (facts?.cache_read_tokens ?? 0) + (research?.cache_read_tokens ?? 0),
    cost_eur: roundEur(costEur + (facts?.cost_eur ?? 0) + (research?.cost_eur ?? 0)),
    error: null,
    stop_reason: stopReason,
    finished_at: new Date().toISOString(),
  });
  const { error } = await service.from("dt_content_pages").update(pagePatch).eq("id", page.id);
  if (error) throw new Error(`Seite konnte nicht gespeichert werden: ${error.message}`);

  return { step, halted, model, costEur };
}

/**
 * The first part of the Analyse step: the page's Faktenauszug (`page-facts.ts`). One call reads
 * all conversations of the organisation and keeps what they say about this page's topic; the
 * result is saved in the step row and the step hands back `partial`, so the Analyse runs in the
 * next loop turn with its own time. Without conversations no call is made, and none while the
 * Anbieter evaluation is not approved or older than a conversation (the page window says why). A call the job can
 * try again (overload, time limit) fails the step like any other; one it cannot (a refused
 * request, a cut-off answer) does not stop the page: it runs with the Anbieter sections alone,
 * as before, and the page window says that the excerpt is missing and why.
 */
export async function runPageFactsPart(input: {
  service: SupabaseClient;
  page: ContentPageRow;
  def: ContentStepDefinition;
  context: ContentPipelineContext;
  avatarId: string | null;
  models: string[];
  timeoutMs: number | undefined;
  /** Tests hand in a stub; no network. */
  callTool?: typeof callContentTool;
}): Promise<StepOutcome> {
  const { service, page, def, context } = input;
  let sources: WorkshopSource[] = [];
  let evaluation: Array<{ label: string; current: string }> = [];
  let status: WorkshopSectionStatus = "empty";
  let loadError: string | null = null;
  try {
    const state = await loadWorkshopState(service, page.organisation_id);
    sources = state.sources;
    evaluation = state.anbieter.items.map((item) => ({ label: item.label, current: item.current }));
    status = state.anbieter.status;
  } catch (error) {
    loadError = `Die Gespräche konnten nicht gelesen werden: ${error instanceof Error ? error.message : String(error)}`;
  }
  const blocked = extractBlockedStatements(evaluation);
  const skipReason = sources.length > 0 ? evaluationSkipReason(status) : null;

  let facts: ContentPageFacts;
  let model = "";
  if (sources.length === 0) {
    facts = emptyPageFacts({ conversations: 0, error: loadError, blocked });
  } else if (skipReason) {
    // Not approved or older than a conversation: nothing is pulled from unchecked conversations.
    facts = emptyPageFacts({ conversations: sources.length, skipped: skipReason, blocked });
  } else {
    const prompt = pageFactsPrompt(context, sources, evaluation);
    try {
      const call = await (input.callTool ?? callContentTool)({
        models: input.models,
        system: prompt.system,
        user: prompt.user,
        cacheTtl: prompt.cacheTtl,
        tool: prompt.tool,
        maxTokens: prompt.maxTokens,
        timeoutMs: input.timeoutMs,
      });
      model = call.model;
      const costEur = roundEur(estimateCostEur(call.model, call.usage));
      await recordLlmUsageEvent(service, {
        organisationId: page.organisation_id,
        userId: page.started_by,
        agentId: input.avatarId,
        mode: PAGE_FACTS_USAGE_MODE,
        via: "direct",
        model: call.model,
        ...usageEventTokens(call.usage),
      });
      facts = pageFactsFromCall({ json: call.json, conversations: sources.length, shortened: prompt.shortened, model: call.model, usage: call.usage, costEur, blocked });
    } catch (error) {
      // Overload, rate limit, time limit: the job tries the step again, like every other call.
      if (error instanceof ContentLlmError && error.retryable) throw error;
      console.warn("[content] Faktenauszug failed:", error instanceof Error ? error.message : error);
      facts = emptyPageFacts({ conversations: sources.length, error: error instanceof Error ? error.message : String(error), blocked });
    }
  }

  if (!(await pageStillOurs(service, page))) {
    return { step: def.step, halted: true, discarded: true, model, costEur: facts.cost_eur };
  }
  await upsertStep(service, page, def.step, {
    status: "pending",
    output: { page_facts: facts },
    model: model || null,
    input_tokens: facts.input_tokens,
    output_tokens: facts.output_tokens,
    cache_write_tokens: facts.cache_write_tokens ?? 0,
    cache_read_tokens: facts.cache_read_tokens ?? 0,
    cost_eur: facts.cost_eur,
    error: null,
    finished_at: null,
  });
  if (facts.cost_eur > 0) {
    const { error } = await service
      .from("dt_content_pages")
      .update({ cost_eur: roundEur(num(page.cost_eur) + facts.cost_eur) })
      .eq("id", page.id);
    if (error) throw new Error(contentDbErrorMessage(error, "Seite konnte nicht gespeichert werden"));
  }
  return { step: def.step, halted: false, partial: true, model, costEur: 0 };
}

/**
 * The second part of the Analyse step: the Recherche (`research.ts`). One call with web fetch
 * (the page's live URL, crawl pages only) and web search (up to three searches); the result is
 * saved in the step row next to the Faktenauszug and the step hands back `partial`, so the Analyse
 * runs in the next loop turn with its own time and reads the live text and the two lists. The
 * call is billed like the Aktualitätsprüfung's research: tokens plus the search fee, on the step
 * and the page, and recorded with its searches and fetches. An error or a time-out never stops
 * the page: the error is stored and the Analyse runs as before. Null when the Recherche is
 * switched off (`DT_CONTENT_RESEARCH=off`): then nothing is called or stored.
 */
export async function runResearchPart(input: {
  service: SupabaseClient;
  page: ContentPageRow;
  def: ContentStepDefinition;
  context: ContentPipelineContext;
  avatarId: string | null;
  models: string[];
  timeoutMs: number | undefined;
  /** The Analyse row's output so far (the Faktenauszug), kept beside the Recherche. */
  priorOutput: unknown;
  env?: Record<string, string | undefined>;
  /** Tests hand in a client pointed at the local fake API. */
  anthropic?: Anthropic;
}): Promise<StepOutcome | null> {
  const { service, page, def, context } = input;
  const timeoutMs = Math.min(CONTENT_RESEARCH_MAX_MS, input.timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS);
  let research: ContentPageResearch | null;
  try {
    research = await runContentResearch({
      context,
      models: input.models,
      timeoutMs,
      env: input.env,
      anthropic: input.anthropic,
      onCall: (call) =>
        recordLlmUsageEvent(service, {
          organisationId: page.organisation_id,
          userId: page.started_by,
          agentId: input.avatarId,
          mode: CONTENT_RESEARCH_USAGE_MODE,
          via: "direct",
          model: call.model,
          ...usageEventTokens(call.usage),
          webSearchRequests: call.web.webSearchRequests,
          webFetchRequests: call.web.webFetchRequests,
        }),
    });
  } catch (error) {
    // `runContentResearch` catches the call's errors itself; this is the last line of defence.
    console.warn("[content] Recherche failed:", error instanceof Error ? error.message : error);
    research = null;
  }
  if (!research) return null;

  if (!(await pageStillOurs(service, page))) {
    return { step: def.step, halted: true, discarded: true, model: research.model ?? "", costEur: research.cost_eur };
  }
  const facts = context.pageFacts ?? null;
  const prior =
    input.priorOutput && typeof input.priorOutput === "object" && !Array.isArray(input.priorOutput)
      ? (input.priorOutput as Record<string, unknown>)
      : {};
  await upsertStep(service, page, def.step, {
    status: "pending",
    output: { ...prior, research },
    model: research.model ?? (facts?.model || null),
    input_tokens: (facts?.input_tokens ?? 0) + research.input_tokens,
    output_tokens: (facts?.output_tokens ?? 0) + research.output_tokens,
    cache_write_tokens: (facts?.cache_write_tokens ?? 0) + research.cache_write_tokens,
    cache_read_tokens: (facts?.cache_read_tokens ?? 0) + research.cache_read_tokens,
    cost_eur: roundEur((facts?.cost_eur ?? 0) + research.cost_eur),
    error: null,
    finished_at: null,
  });
  if (research.cost_eur > 0) {
    const { error } = await service
      .from("dt_content_pages")
      .update({ cost_eur: roundEur(num(page.cost_eur) + research.cost_eur) })
      .eq("id", page.id);
    if (error) throw new Error(contentDbErrorMessage(error, "Seite konnte nicht gespeichert werden"));
  }
  return { step: def.step, halted: false, partial: true, model: research.model ?? "", costEur: 0 };
}

/**
 * The Aktualitätsprüfung in two calls (`aktualitaet.ts`): the web research with web search and
 * web fetch, then the tool-forced result that may only cite what the research returned. The
 * research and its cost are saved in the step row as soon as they are in, so a job budget that
 * runs out before the result (`partial`) or a failed result call does not search again. Every
 * call is recorded with its tokens and searches; the searches are billed on the step and the
 * page like the tokens. A send-back to GEO resets GEO and this step and the job goes on.
 */
async function runAktualitaetStep(input: {
  service: SupabaseClient;
  page: ContentPageRow;
  def: ContentStepDefinition;
  steps: ContentStepRow[];
  context: ContentPipelineContext;
  avatarId: string | null;
  timeoutMs: number | undefined;
}): Promise<StepOutcome> {
  const { service, page, def, context } = input;
  const deadline = Date.now() + (input.timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS);
  const progress: AktualitaetProgress = readAktualitaetProgress(
    input.steps.find((s) => s.step === def.step)?.output,
    aktualitaetTextKey(context),
  );
  const modelConfig = await loadContentModelConfig(service);
  const models = modelConfig[def.tier];
  // The web research runs on the Analyse's model (`content_analyse_model`, else the write model);
  // the result call that rewrites the text stays on the step's tier.
  const researchModels = modelConfig.analyse;
  let model = progress.models[progress.models.length - 1] ?? models[0] ?? "";

  const bill = async (call: { model: string; usage: LlmTokenUsage; web?: { webSearchRequests: number; webFetchRequests: number } }) => {
    const searches = call.web?.webSearchRequests ?? 0;
    const fetches = call.web?.webFetchRequests ?? 0;
    progress.calls += 1;
    progress.input_tokens += call.usage.inputTokens;
    progress.output_tokens += call.usage.outputTokens;
    progress.cache_write_tokens = (progress.cache_write_tokens ?? 0) + (call.usage.cacheWriteTokens ?? 0);
    progress.cache_read_tokens = (progress.cache_read_tokens ?? 0) + (call.usage.cacheReadTokens ?? 0);
    progress.web_search_requests += searches;
    progress.web_fetch_requests += fetches;
    progress.cost_eur = roundEur(progress.cost_eur + estimateCostEur(call.model, call.usage) + estimateWebSearchCostEur(searches));
    progress.models = [...progress.models, call.model].slice(-10);
    model = call.model;
    await recordLlmUsageEvent(service, {
      organisationId: page.organisation_id,
      userId: page.started_by,
      agentId: input.avatarId,
      mode: `content.${def.step}`,
      via: "direct",
      model: call.model,
      ...usageEventTokens(call.usage),
      webSearchRequests: searches,
      webFetchRequests: fetches,
    });
  };
  const saveProgress = (patch: Partial<ContentStepRow> = {}) =>
    upsertStep(service, page, def.step, {
      output: progress as unknown as Record<string, unknown>,
      model,
      input_tokens: progress.input_tokens,
      output_tokens: progress.output_tokens,
      cache_write_tokens: progress.cache_write_tokens ?? 0,
      cache_read_tokens: progress.cache_read_tokens ?? 0,
      cost_eur: progress.cost_eur,
      error: null,
      ...patch,
    });

  if (!progress.research) {
    const prompt = aktualitaetResearchPrompt(context);
    const billedBefore = progress.calls;
    let result: Awaited<ReturnType<typeof callContentResearch>>;
    try {
      result = await callContentResearch({
        models: researchModels,
        system: prompt.system,
        user: prompt.user,
        maxTokens: prompt.maxTokens,
        timeoutMs: Math.min(AKTUALITAET_RESEARCH_MAX_MS, deadline - Date.now()),
        onCall: bill,
      });
    } catch (error) {
      // Rounds that were answered are paid: their cost stays on the step for the page total.
      if (progress.calls > billedBefore && (await pageStillOurs(service, page))) {
        await saveProgress().catch((err) => console.error("[content] research cost not stored", err));
      }
      throw error;
    }
    if (!(await pageStillOurs(service, page))) {
      return { step: def.step, halted: true, discarded: true, model, costEur: progress.cost_eur };
    }
    const inspection = inspectResearchBlocks(result.blocks);
    const research = researchFromCall(result.text, inspection, {
      searches: result.calls.reduce((sum, call) => sum + call.web.webSearchRequests, 0),
      fetches: result.calls.reduce((sum, call) => sum + call.web.webFetchRequests, 0),
    });
    const problem = researchProblem(research, inspection);
    if (problem) console.warn("[content] research not usable, protocol:", research.text.slice(0, 1500));
    if (problem) {
      // Never „alles aktuell“ without a source: the step fails visibly, the cost stays recorded.
      await saveProgress();
      throw new ContentLlmError(problem.message, problem.retryable);
    }
    progress.research = research;
    if (deadline - Date.now() < AKTUALITAET_WRITE_MIN_MS) {
      await saveProgress({ status: "pending", finished_at: null });
      return { step: def.step, halted: false, partial: true, model, costEur: 0 };
    }
    await saveProgress({ status: "running" });
  }

  const research = progress.research;
  if (!research) throw new ContentLlmError("Die Recherche der Aktualitätsprüfung fehlt. Der Schritt wird erneut versucht.", true);
  let output: AktualitaetOutput;
  let stopReason: string | null = null;
  const keepItems = keepGuardItems(context);
  let keepCheck: KeepGuardCheck | null = null;
  if (aktualitaetNeedsNoResult(research)) {
    output = unchangedAktualitaetOutput(context, research);
  } else {
    const spec = aktualitaetWriteSpec(context, research);
    const { output: written, calls } = await callStep(spec, context, models, Math.max(30_000, deadline - Date.now()));
    for (const call of calls) await bill(call);
    output = written as AktualitaetOutput;
    stopReason = lastStopReason(calls);
    if (keepItems.length > 0) {
      keepCheck = checkKeptPassages(keepItems, context.blocks, output.blocks, { fromScratch: false });
      // This step changes single statements only, so the rerun is short; without the time for it
      // the loss is an open point at once (the research is not paid twice for it).
      if (keepCheck.lost.length > 0 && deadline - Date.now() >= AKTUALITAET_WRITE_MIN_MS) {
        const rerun = await keepGuardRerun({
          spec,
          context,
          models,
          timeoutMs: deadline - Date.now(),
          output,
          check: keepCheck,
          items: keepItems,
          fromScratch: false,
          fromFirstAttempt: false,
          onCall: bill,
        });
        if (rerun.output !== output && rerun.call) stopReason = rerun.call.stopReason ?? null;
        output = rerun.output as AktualitaetOutput;
        keepCheck = rerun.check;
      }
    }
  }
  const keepFindings =
    keepItems.length > 0
      ? keepGuardFindings((keepCheck ?? checkKeptPassages(keepItems, context.blocks, output.blocks, { fromScratch: false })).missing, `der ${def.name}`)
      : undefined;

  if (!(await pageStillOurs(service, page))) {
    return { step: def.step, halted: true, discarded: true, model, costEur: progress.cost_eur };
  }

  // With GEO switched off the Faktencheck's findings are still open; the patch keeps them.
  const faktencheck = context.outputs[CONTENT_STEP_FAKTENCHECK] as Partial<FaktencheckOutput> | undefined;
  const patch = stepPatchFor(def, output, {
    ...page,
    knowledge: context.knowledge,
    faktencheck_findings: Array.isArray(faktencheck?.findings) ? faktencheck.findings : [],
    keepGuardFindings: keepFindings,
    // The check keeps every role; its own findings replace the page's, so the role guard's come back here.
    roleGuardFindings: roleGuardApplies(context.page.page_type)
      ? roleGuardFindings(missingRequiredRoles(output.blocks), `der ${def.name}`)
      : undefined,
  });
  const { pagePatch, stepStatus, halted, resetFrom } = patch;
  pagePatch.cost_eur = roundEur(num(page.cost_eur) + progress.cost_eur);
  const storedOutput = await settleQuestionPlan(service, page, patch, output);
  await upsertStep(service, page, def.step, {
    status: stepStatus,
    output: storedOutput,
    model,
    input_tokens: progress.input_tokens,
    output_tokens: progress.output_tokens,
    cache_write_tokens: progress.cache_write_tokens ?? 0,
    cache_read_tokens: progress.cache_read_tokens ?? 0,
    cost_eur: progress.cost_eur,
    error: null,
    stop_reason: stopReason,
    finished_at: new Date().toISOString(),
  });
  const { error } = await service.from("dt_content_pages").update(pagePatch).eq("id", page.id);
  if (error) throw new Error(contentDbErrorMessage(error, "Seite konnte nicht gespeichert werden"));
  if (resetFrom != null) {
    // Send-back: GEO reworks the outdated Abschnitte, then this step checks once more.
    await resetContentStepsFrom(service, page.id, resetFrom);
  }
  return { step: def.step, halted, model, costEur: progress.cost_eur };
}

/**
 * Stopped, reset or started again while the model was answering? Then this worker saves
 * nothing more for the page: it must still run, and still under this worker's job
 * (`page.job_id` as the step loop adopted it). „Stoppen“ ends the job but not the model call
 * in flight; when the page was started again meanwhile, the new job owns it. A read error
 * counts as yes, as before: the save itself then fails visibly.
 */
export async function pageStillOurs(
  service: SupabaseClient,
  page: Pick<ContentPageRow, "id" | "job_id">,
): Promise<boolean> {
  const { data, error } = await service.from("dt_content_pages").select("state, job_id").eq("id", page.id).maybeSingle();
  if (error) return true;
  return data?.state === "laeuft" && (page.job_id == null || data.job_id === page.job_id);
}

/**
 * Watermark Entfernung on Grok, in chunks (`rephrase-runner.ts`, shared with the Watermark
 * tool under Verwaltung). Each group of sections is one short call; the rewritten HTML lands in the
 * step row's output after every call, so a worker that dies or a job budget that runs out
 * loses at most one chunk. With little budget left the step hands back `partial`, the job
 * reschedules without a failed attempt, and the next tick resumes with the chunks still
 * open. Every call is billed on the page like the Claude steps.
 */
async function runRephraseStep(input: {
  service: SupabaseClient;
  page: ContentPageRow;
  def: ContentStepDefinition;
  steps: ContentStepRow[];
  context: ContentPipelineContext;
  avatarId: string | null;
  timeoutMs: number | undefined;
}): Promise<StepOutcome> {
  const { service, page, def, context } = input;
  const deadline = Date.now() + (input.timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS);
  const progress: RephraseProgress = readRephraseProgress(
    input.steps.find((s) => s.step === def.step)?.output,
    rephraseBlockCount(context.blocks),
  );

  const saveProgress = (model: string, patch: Partial<ContentStepRow>) =>
    upsertStep(service, page, def.step, {
      output: progress as unknown as Record<string, unknown>,
      model,
      input_tokens: progress.input_tokens,
      output_tokens: progress.output_tokens,
      cost_eur: progress.cost_eur,
      error: null,
      ...patch,
    });

  const run = await runRephraseOnBlocks(context, context.blocks, {
    progress,
    deadline,
    // A section Grok gives no text for keeps its wording and becomes an open point (31.10.).
    keepOnEmpty: true,
    // Numbers, placeholders, names and keywords stay; a section that loses one keeps its wording.
    guard: { terms: rephraseProtectedTerms(context) },
    onUsage: (usage) =>
      recordLlmUsageEvent(service, {
        organisationId: page.organisation_id,
        userId: page.started_by,
        agentId: input.avatarId,
        mode: `content.${def.step}`,
        via: "direct",
        model: usage.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
      }),
    save: (_progress, info) =>
      saveProgress(info.model, info.reason === "paused" ? { status: "pending", finished_at: null } : { status: "running" }),
    stillWanted: () => pageStillOurs(service, page),
  });
  if (run.state === "partial") {
    return { step: def.step, halted: false, partial: true, model: run.model, costEur: 0 };
  }
  if (run.state === "discarded") {
    return { step: def.step, halted: true, discarded: true, model: run.model, costEur: progress.cost_eur };
  }

  const output: TextOutput = {
    blocks: run.blocks,
    title: context.title,
    meta_description: context.metaDescription,
  };
  // Watermark Entfernung writes text but is no gap-checked step: no question plan here.
  const { pagePatch, stepStatus, halted } = stepPatchFor(def, output, { ...page, knowledge: context.knowledge });
  if (progress.kept?.length) {
    const names = new Map(context.blocks.map((b) => [b.id, b.heading?.trim() || b.id]));
    pagePatch.findings = [
      ...page.findings,
      ...progress.kept.map((k) => ({
        title: "Abschnitt nicht umformuliert",
        problem: `Grok hat für den Abschnitt „${names.get(k.block_id) ?? k.block_id}“ keinen Text geliefert (auch einzeln und mit den anderen Grok-Modellen). Er steht so da, wie das Lektorat ihn gelassen hat. ${k.reason}`.trim(),
        proposal: "Abschnitt so lassen oder von Hand umformulieren (Abschnitt ändern).",
        severity: "low",
        severity_label: "Hinweis",
        block_id: k.block_id,
      })),
    ];
  }
  if (progress.rejected?.length) {
    pagePatch.findings = [...((pagePatch.findings as ContentFinding[] | undefined) ?? page.findings), ...rephraseRejectedFindings(progress.rejected, context.blocks)];
  }
  pagePatch.cost_eur = roundEur(num(page.cost_eur) + progress.cost_eur);
  await saveProgress(run.model, { status: stepStatus, finished_at: new Date().toISOString() });
  const { error } = await service.from("dt_content_pages").update(pagePatch).eq("id", page.id);
  if (error) throw new Error(`Seite konnte nicht gespeichert werden: ${error.message}`);
  return { step: def.step, halted, model: run.model, costEur: progress.cost_eur };
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * SEO switched off on a crawl page: the live page as the text tools read it (live HTML with
 * headings, else the stored crawl text). On a page with an uploaded Word file: that file's
 * sections, no fetch and no website needed. Any failure is final for this attempt: the page
 * pauses with the reason instead of going on without a text.
 */
async function loadLiveText(
  service: SupabaseClient,
  page: ContentPageRow,
  fetchImpl: FetchLike | undefined,
): Promise<LiveTextImport> {
  if (page.source === "upload") {
    const upload = await loadPageTextUpload(service, page);
    if (!upload) throw new ContentLlmError(uploadTextFailureMessage("Zur Seite gibt es keine lesbare Word-Datei (mehr)"), false);
    return {
      source: "upload",
      url: null,
      file: upload.file_name,
      ingested: { blocks: upload.blocks, title: upload.title, metaDescription: upload.meta_description },
    };
  }
  const allowed = contentStepSkippable(page, "seo");
  if (!allowed.ok || !page.source_url) {
    throw new ContentLlmError(liveTextFailureMessage("Die Seite stammt nicht (mehr) aus dem Crawl der Website"), false);
  }
  const loaded = await loadCrawledPageInput(service, page.organisation_id, page.source_url, fetchImpl ? { fetchImpl } : {});
  if (!loaded.ok) throw new ContentLlmError(liveTextFailureMessage(loaded.message), false);
  return { source: loaded.value.source, url: loaded.value.url, ingested: loaded.value.ingested };
}

/**
 * The run reached a step the editor switched off (`skipsContentStep`): no model, no usage
 * event, 0 €. The row becomes „skipped“, the page moves on to it with its text unchanged,
 * except where `skippedStepPatch` says (SEO: the live text, Hormozi: no empty hero). Saved
 * progress of an earlier attempt (Watermark chunks, the Aktualitätsprüfung's research) is
 * dropped. Like every step, nothing is written when the page was stopped or reset meanwhile.
 */
export async function skipContentStep(
  service: SupabaseClient,
  page: ContentPageRow,
  steps: readonly ContentStepRow[],
  step: number,
  options: { fetchImpl?: FetchLike; now?: Date } = {},
): Promise<StepOutcome> {
  const def = contentStepDefinition(step);
  if (!def) throw new ContentLlmError(`Unbekannter Schritt ${step}.`, false);

  const live = def.key === "seo" ? await loadLiveText(service, page, options.fetchImpl) : null;
  if (!(await pageStillOurs(service, page))) {
    return { step, halted: true, discarded: true, skipped: true, model: "", costEur: 0 };
  }

  const row = steps.find((s) => s.step === step);
  const { stepRow, pagePatch, halted } = skippedStepPatch(def, page, { live, paidBefore: num(row?.cost_eur), now: options.now });
  await upsertStep(service, page, step, stepRow);
  const { error } = await service.from("dt_content_pages").update(pagePatch).eq("id", page.id).eq("state", "laeuft");
  if (error) throw new Error(contentDbErrorMessage(error, "Seite konnte nicht gespeichert werden"));
  return { step, halted, skipped: true, model: "", costEur: 0 };
}

/** What a failed model call left for the step's log: why it stopped and how much it had written. */
export type StepFailureDetail = { stopReason?: string | null; outputTokens?: number | null };

/** The log fields of a failed call as the error carries them (`ContentLlmError`); empty for other errors. */
export function stepFailureDetail(error: unknown): StepFailureDetail {
  if (!(error instanceof ContentLlmError)) return {};
  return { stopReason: error.stopReason, outputTokens: error.outputTokens };
}

function failurePatch(detail: StepFailureDetail): Partial<ContentStepRow> {
  return {
    ...(detail.stopReason ? { stop_reason: detail.stopReason } : {}),
    ...(detail.outputTokens != null ? { output_tokens: detail.outputTokens } : {}),
  };
}

/**
 * Pause the page with the error visible in the table and drawer. Not when the page is no
 * longer this job's (stopped, or started again under a new job): the failure of a stopped
 * worker must not pause the new run.
 */
export async function markContentStepError(
  service: SupabaseClient,
  page: ContentPageRow,
  step: number,
  message: string,
  detail: StepFailureDetail = {},
): Promise<void> {
  if (!(await pageStillOurs(service, page))) return;
  const text = message.slice(0, 500);
  await upsertStep(service, page, step, {
    status: "error",
    error: text,
    finished_at: new Date().toISOString(),
    ...failurePatch(detail),
  }).catch((err) => console.error("[content] step error not stored", err));
  const { error } = await service
    .from("dt_content_pages")
    .update({ state: "in_arbeit", step, error: text, job_id: null })
    .eq("id", page.id);
  if (error) {
    // The step number itself may be what the database rejects (fewer steps allowed, migration
    // 20261027 not run): pause the page anyway, with the reason, on its last stored step.
    await service
      .from("dt_content_pages")
      .update({ state: "in_arbeit", error: contentDbErrorMessage(error, text).slice(0, 500), job_id: null })
      .eq("id", page.id);
  }
}

/**
 * The runner will try the step again later (rate limit, overload, interrupted worker). The
 * page stays `laeuft`, but the step row goes back to `pending` and the reason is on the page,
 * so the table says „wird erneut versucht“ instead of „läuft“ for minutes.
 */
export async function markContentStepRetry(
  service: SupabaseClient,
  page: ContentPageRow,
  step: number,
  message: string,
  detail: StepFailureDetail = {},
): Promise<void> {
  if (!(await pageStillOurs(service, page))) return;
  const text = message.slice(0, 500);
  await upsertStep(service, page, step, {
    status: "pending",
    error: text,
    finished_at: new Date().toISOString(),
    ...failurePatch(detail),
  }).catch((err) => console.error("[content] step retry not stored", err));
  await service
    .from("dt_content_pages")
    .update({ step, error: text })
    .eq("id", page.id)
    .eq("state", "laeuft");
}

// --- the page's one stop for questions, before the Watermark Entfernung ----------------------------

export type QuestionStopOutcome = {
  /** ask: the page stopped as „Braucht Sie“; pass: answers were worked in; go_on: nothing to do. */
  action: "ask" | "pass" | "go_on";
  halted: boolean;
  discarded?: boolean;
  /** The pass needs a model call and the job's budget is too short: nothing changed, next tick. */
  deferred?: boolean;
  model: string;
  costEur: number;
};

/**
 * The stop (`question-stop.ts`): what only the customer knows stops the page once, with one
 * merged list; known answers and the customer's answers go through the short pass
 * „Antworten einarbeiten“ (`answers.ts`, usage `content.answers`, cost on the page and in
 * `question_stop.pass`, no step row). Afterwards the run goes on with the Watermark Entfernung.
 */
export async function runQuestionStop(
  service: SupabaseClient,
  page: ContentPageRow,
  steps: ContentStepRow[],
  timeoutMs?: number,
  options: { callTool?: typeof callContentTool; now?: Date; context?: ContentPipelineContext; models?: string[] } = {},
): Promise<QuestionStopOutcome> {
  const at = (options.now ?? new Date()).toISOString();
  // Tests hand in the context (the loader reads the survey service); the job always loads it fresh.
  const { context, avatarId } = options.context ? { context: options.context, avatarId: null } : await loadContext(service, page, steps);
  const knowledge = context.knowledge ?? buildContentKnowledge({});
  const stop = readQuestionStop(page.question_stop);
  const blocks = parseBlocksFromHtml(page.html);
  const decisions = stop.handled.filter((h) => h.source === "kunde");
  const plan = planQuestionStop({ blocks, questions: page.questions, knowledge, decisions, slug: page.slug });

  if (stop.status !== "answered") {
    const outcome = questionStopOutcome(plan);
    if (outcome === "ask") {
      if (plan.newFirma.length > 0) await addOrgQuestions(service, page.organisation_id, page.slug, plan.newFirma);
      if (!(await pageStillOurs(service, page))) return { action: "ask", halted: true, discarded: true, model: "", costEur: 0 };
      const { error } = await service
        .from("dt_content_pages")
        .update({
          state: "braucht_sie",
          job_id: null,
          questions: plan.ask,
          question_stop: { ...questionStopKeep(stop, { keepKept: true }), status: "waiting", at, asked: plan.ask.length + plan.askPool.length + plan.newFirma.length, handled: plan.handled },
        })
        .eq("id", page.id);
      if (error) throw new Error(contentDbErrorMessage(error, "Seite konnte nicht gespeichert werden"));
      return { action: "ask", halted: true, model: "", costEur: 0 };
    }
    if (outcome === "go_on") {
      const { error } = await service
        .from("dt_content_pages")
        .update({ questions: [], question_stop: { ...questionStopKeep(stop, { keepKept: true }), status: "done", at, asked: 0, handled: [] } })
        .eq("id", page.id)
        .eq("state", "laeuft");
      if (error) throw new Error(contentDbErrorMessage(error, "Seite konnte nicht gespeichert werden"));
      return { action: "go_on", halted: false, model: "", costEur: 0 };
    }
  }

  // „Antworten einarbeiten“: drops in code, answers through one short call on the affected Abschnitte.
  // Page questions never asked (over the limit) go like „Ohne Angabe weiter“.
  const handled = questionStopPassItems(plan);
  const dropped = applyDrops(blocks, handled);
  const forModel = [...handled.filter((h) => h.action === "answer" && h.answer), ...dropped.unresolved];
  const targets = answerTargets(dropped.blocks, forModel);
  let result = { blocks: dropped.blocks, changed: dropped.changed, fallback: [] as string[], rejected: [] as Array<{ block_id: string; reason: string }> };
  let costEur = 0;
  let model = "";
  let usage = { inputTokens: 0, outputTokens: 0 };
  if (targets.size > 0 && timeoutMs != null && timeoutMs < ANSWERS_MIN_MS) {
    // Nothing is saved yet: the next tick evaluates the stop again and has the time for the call.
    return { action: "pass", halted: false, deferred: true, model: "", costEur: 0 };
  }
  if (targets.size > 0) {
    const targetBlocks = dropped.blocks.filter((b) => targets.has(b.id));
    const prompt = answersPassPrompt(context, targetBlocks, forModel);
    const models = options.models ?? (await loadContentModelConfig(service)).write;
    const call = await (options.callTool ?? callContentTool)({
      models,
      system: prompt.system,
      user: prompt.user,
      tool: ANSWERS_TOOL,
      maxTokens: ANSWERS_MAX_TOKENS,
      timeoutMs: timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS,
    });
    model = call.model;
    usage = call.usage;
    costEur = estimateCostEur(call.model, call.usage);
    await recordLlmUsageEvent(service, {
      organisationId: page.organisation_id,
      userId: page.started_by,
      agentId: avatarId,
      mode: ANSWERS_USAGE_MODE,
      via: "direct",
      model: call.model,
      ...usageEventTokens(call.usage),
    });
    const normalized = normalizeAnswersOutput(call.json, { blocks: dropped.blocks, targets });
    result = { ...normalized, changed: [...new Set([...dropped.changed, ...normalized.changed])] };
  }
  if (!(await pageStillOurs(service, page))) return { action: "pass", halted: true, discarded: true, model, costEur };

  const html = renderBlocksHtml(result.blocks);
  const answerNotes = handled
    .filter((h) => h.source === "kunde")
    .map((h) => customerAnswerNote(h.question, h.action === "answer" ? h.answer : null));
  const { error } = await service
    .from("dt_content_pages")
    .update({
      html,
      markdown: htmlToMarkdown(html),
      questions: [],
      notes: answerNotes.length > 0 ? [...page.notes, answerNotes.join("\n")].slice(-20) : page.notes,
      cost_eur: roundEur(num(page.cost_eur) + costEur),
      question_stop: {
        ...questionStopKeep(stop, { keepKept: true }),
        status: "done",
        at,
        asked: stop.asked ?? 0,
        handled,
        pass: {
          at,
          cost_eur: roundEur(costEur),
          model: model || null,
          input_tokens: usage.inputTokens,
          output_tokens: usage.outputTokens,
          changed: result.changed,
          fallback: result.fallback,
          rejected: result.rejected,
        },
      },
    })
    .eq("id", page.id);
  if (error) throw new Error(contentDbErrorMessage(error, "Seite konnte nicht gespeichert werden"));
  return { action: "pass", halted: false, model, costEur };
}
