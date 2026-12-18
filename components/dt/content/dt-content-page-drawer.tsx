"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { cn } from "@/components/dt/cn";
import { DtAgentStatusToggle } from "@/components/dt/agents/dt-agent-status-toggle";
import { DtPillButton } from "@/components/dt/dt-pill-button";
import { DtSelect } from "@/components/dt/dt-select";
import { contentApi, contentQuery } from "@/components/dt/content/content-api";
import { downloadContentExport } from "@/components/dt/content/download";
import { DtContentDictationField } from "@/components/dt/content/dt-content-dictation-field";
import { DtContentQuestionsPanel, contentQuestionsCount, contentSubTitleClass } from "@/components/dt/content/dt-content-questions-panel";
import { DtContentStatusBadge } from "@/components/dt/content/dt-content-status-badge";
import { DtContentMetaFields } from "@/components/dt/content/dt-content-meta-fields";
import { DtContentPageFactsDialog } from "@/components/dt/content/dt-content-page-facts-dialog";
import { DtContentExistingInventory } from "@/components/dt/content/dt-content-existing-inventory";
import { DtContentTextFrame, type TextFrameEdit } from "@/components/dt/content/dt-content-text-frame";
import { DtContentZielgruppenPanel, type ContentZielgruppeOption } from "@/components/dt/content/dt-content-zielgruppen-panel";
import { CLIENT_WISHES_TEXT_MAX } from "@/lib/dt/content/client-wishes";
import { createLatestWinsQueue } from "@/lib/dt/content/latest-wins-queue";
import { findingKey, findingTargetBlock, findingTargetBlocks, markNewSentences } from "@/lib/dt/content/finding-target";
import { freshnessSendBackLine, freshnessSourceLabel, isWebUrl } from "@/lib/dt/content/freshness";
import { liveTextSourceLabel } from "@/lib/dt/content/pipeline/research-model";
import { countContentWords, htmlToPlainText, parseBlocksFromHtml } from "@/lib/dt/content/render";
import {
  CONTENT_PAGE_TYPE_LABELS,
  CONTENT_PAGE_TYPE_OPTIONS,
  type ContentPageType,
} from "@/lib/dt/content/page-types";
import { PAGE_FACTS_BLOCKED_CODE, pageFactsMissingReason } from "@/lib/dt/content/pipeline/page-facts-model";
import type { ExistingInventoryDecision } from "@/lib/dt/content/pipeline/existing-inventory";
import { CONTENT_STEP_AKTUALITAET, CONTENT_STEP_COUNT } from "@/lib/dt/content/pipeline/steps";
import { CONTENT_STEP_PROMPT_FIXED_HINT, contentStepPromptLinks } from "@/lib/dt/content/step-prompt-links";
import {
  CONTENT_APPROVE_OPEN_ITEMS_CONFIRM,
  approveNeedsConfirm,
  contentActionLabel,
  contentSkipWarnings,
  contentStepLogLine,
  contentStepStatusLabel,
  extractContentBlocks,
  formatEur,
} from "@/lib/dt/content/presentation";
import type {
  ContentAction,
  ContentFinding,
  ContentJob,
  ContentPagePatchResult,
  ContentPageRunThroughResult,
  ContentReview,
  ContentStep,
  ContentTrustElementsResult,
} from "@/lib/dt/content/types";
import type { ContentStepText } from "@/lib/dt/content/step-text";
import { contentKeywordOriginLabel } from "@/lib/dt/content/types";
import { isTrustElementsBlock } from "@/lib/dt/content/trust-elements";

const textareaClass =
  "min-h-[120px] w-full resize-y rounded-dt border border-sbkm-navy/15 bg-white/80 px-3 py-2.5 text-sm leading-relaxed text-sbkm-navy shadow-[0_1px_2px_rgba(0,0,0,0.04)] outline-none transition duration-150 placeholder:text-sbkm-ink-500 focus-visible:border-sbkm-mint/40 focus-visible:ring-2 focus-visible:ring-sbkm-mint/30 disabled:opacity-50 dark:border-white/15 dark:bg-white/10 dark:text-white dark:placeholder:text-white/40";

const sectionTitleClass =
  "flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-sbkm-ink-600 dark:text-white/55";

const JOB_POLL_MS = 4_000;

const FULLSCREEN_KEY = "dt-content-drawer-fullscreen";

/** The word count in the header is red below this many words and green from it on. */
const CONTENT_WORDS_TARGET = 1500;

/** The two arrows in the header that page through the texts. */
const pagerButtonClass =
  "flex size-9 items-center justify-center rounded-full bg-sbkm-navy text-white shadow-sm transition-colors hover:bg-sbkm-mint hover:text-sbkm-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-mint/60 disabled:cursor-not-allowed disabled:bg-sbkm-navy/10 disabled:text-sbkm-navy/30 disabled:shadow-none dark:bg-white dark:text-sbkm-navy dark:hover:bg-sbkm-mint dark:disabled:bg-white/10 dark:disabled:text-white/30";

const findingButtonClass =
  "rounded-pill border border-sbkm-navy/15 bg-white px-2.5 py-1 text-[11px] font-semibold text-sbkm-navy transition-colors hover:border-sbkm-navy/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-mint/45 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/15 dark:bg-white/[0.06] dark:text-white";

/**
 * Under each step of „Details“: where its prompt is edited („Prompt öffnen“ → Globale Prompts,
 * at SEO also the Textvorlage of the page type and the Text-Prompt), or that it has none.
 * Opens in a new tab so the page window stays open; the URL carries the card as hash.
 */
function StepPromptLinks(props: { stepKey: string; pageType: ContentPageType | null; organisationId: string }) {
  const { links, fixedInCode } = contentStepPromptLinks(props.stepKey, {
    pageType: props.pageType,
    organisationId: props.organisationId,
  });
  if (fixedInCode) {
    return <span className="text-[11px] text-sbkm-ink-500 dark:text-white/45">{CONTENT_STEP_PROMPT_FIXED_HINT}</span>;
  }
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
      {links.map((link) => (
        <a
          key={link.kind}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          title={link.title}
          className="inline-flex items-center gap-1 rounded font-semibold text-sbkm-navy underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-mint/45 dark:text-sbkm-mint"
        >
          {link.label}
          <ExternalLink className="size-3 shrink-0" aria-hidden />
          <span className="sr-only">(öffnet in neuem Tab)</span>
        </a>
      ))}
    </span>
  );
}

function severityClass(severity: string): string {
  switch (severity) {
    case "high":
    case "critical":
      return "bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-200";
    case "medium":
      return "bg-yellow-100 text-yellow-900 dark:bg-yellow-400/15 dark:text-yellow-100";
    default:
      return "bg-sbkm-navy/[0.06] text-sbkm-ink-600 dark:bg-white/10 dark:text-white/70";
  }
}

function openFindings(review: ContentReview): ContentFinding[] {
  const seen = new Set<string>();
  const out: ContentFinding[] = [];
  for (const f of [...review.findings, ...review.final_findings, ...review.unresolved]) {
    const key = `${f.title}|${f.block_id ?? ""}|${f.problem}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

/** The Aktualitätsprüfung ran on this page (or left something behind): the drawer shows its section. */
function showFreshness(review: ContentReview): boolean {
  const step = review.steps.find((s) => s.step === CONTENT_STEP_AKTUALITAET);
  const { freshness } = review;
  return (
    step?.status === "done" ||
    step?.status === "waiting" ||
    freshness.updates.length > 0 ||
    freshness.sendbacks > 0 ||
    freshness.pending_sections.length > 0
  );
}

type Mode =
  | { kind: "edit"; action: ContentAction }
  | { kind: "rerun"; action: ContentAction }
  /** „Abschnitt überarbeiten lassen“, or an open point's „Vorschlag umsetzen“ / „Eigene Angabe“. */
  | { kind: "revise"; finding: ContentFinding | null; ask: "instruction" | "proposal" | "info" }
  | null;

/** A revised Abschnitt waiting for „Übernehmen“. */
type RevisionPreviewData = {
  before: { id: string; heading: string | null; level: number; html: string };
  after: { id: string; heading: string | null; level: number; html: string };
  watermark: boolean;
  cost_eur: number;
};

/** Actions that sit on the right of the footer: the two exports and the two destructive ones. */
const RIGHT_ACTIONS = new Set<string>(["export", "export_txt", "reset", "delete"]);

export function DtContentPageDrawer(props: {
  organisationId: string;
  page: { slug: string; name: string } | null;
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
  /** The organisation's Zielgruppen avatars (without the Mix), for „Zielgruppen“. */
  zielgruppenOptions?: readonly ContentZielgruppeOption[];
  /**
   * „Blättern“: where this page stands among the texts of the table (1-based) and how to get to
   * the one before and after; a missing handler disables its arrow. Also on the arrow keys.
   */
  pager?: { position: number; total: number; onPrev?: () => void; onNext?: () => void };
}) {
  const { organisationId, page, open, onClose } = props;
  const onChangedRef = useRef(props.onChanged);
  useEffect(() => {
    onChangedRef.current = props.onChanged;
  });
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const [review, setReview] = useState<ContentReview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [blockId, setBlockId] = useState("");
  const [blockText, setBlockText] = useState("");
  const [note, setNote] = useState("");
  /** „Text nach diesem Schritt“: the Zwischenstand shown under the step list, loaded on demand. */
  const [stepText, setStepText] = useState<ContentStepText | null>(null);
  const [stepTextBusy, setStepTextBusy] = useState<number | null>(null);
  const [reviseText, setReviseText] = useState("");
  const [revisePreview, setRevisePreview] = useState<RevisionPreviewData | null>(null);
  /** „Vorschlag übernehmen“: the open points (by key) whose proposals „Jetzt umsetzen“ works in together. */
  const [chosen, setChosen] = useState<string[]>([]);
  /** Open points the person chose to apply to every Abschnitt (they name no Abschnitt and no word to follow). */
  const [wholeTextKeys, setWholeTextKeys] = useState<string[]>([]);
  /** While „Jetzt umsetzen“ runs: Abschnitt n of total. */
  const [applying, setApplying] = useState<{ done: number; total: number } | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  /** „Weiterlaufen lassen“ refused for the Faktenauszug: the reason, waiting for „Trotzdem starten“. */
  const [factsBlocked, setFactsBlocked] = useState<string | null>(null);
  /** „Zusätzliche Hinweise für diese Seite“ as typed; null while it equals the stored text. */
  const [pageWishes, setPageWishes] = useState<string | null>(null);
  /** Hauptkeyword and Nebenkeywords (one per line) as typed; null while they equal the stored ones. */
  const [keywordDraft, setKeywordDraft] = useState<{ main: string; secondary: string } | null>(null);
  /** The organisation's Vertrauenselemente for the trust bar in the text (Startseite: the list); empty until loaded. */
  const [trustItems, setTrustItems] = useState<string[]>([]);
  /** „Vollbild“: the window over the whole screen instead of the wide panel; remembered in this browser. */
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    try {
      setFullscreen(window.localStorage.getItem(FULLSCREEN_KEY) === "1");
    } catch {
      // No storage (private window): the wide panel.
    }
  }, []);
  function toggleFullscreen() {
    setFullscreen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(FULLSCREEN_KEY, next ? "1" : "0");
      } catch {
        // Not remembered, still switched.
      }
      return next;
    });
  }

  const base = page
    ? `/api/dt/content/pages/${encodeURIComponent(page.slug)}`
    : null;
  const baseRef = useRef(base);
  baseRef.current = base;
  /** The „Schritte“ switches save through one queue per page: one request at a time, newest list wins. */
  const skipQueues = useRef(new Map<string, ReturnType<typeof createLatestWinsQueue<string[], Awaited<ReturnType<typeof contentApi<ContentPagePatchResult>>>>>>());
  /** How many switch changes are still on their way to the server (for the small „Speichert …“). */
  const [skipSaving, setSkipSaving] = useState(0);
  /** „Bestehender Text“: the decisions save through one queue per page as well; the newest list wins. */
  const inventoryQueues = useRef(
    new Map<
      string,
      ReturnType<
        typeof createLatestWinsQueue<Array<{ id: string; decision: ExistingInventoryDecision }>, Awaited<ReturnType<typeof contentApi<{ review: ContentReview }>>>>
      >
    >(),
  );
  const [inventorySaving, setInventorySaving] = useState(0);

  const loadReview = useCallback(async () => {
    if (!base) return;
    setLoading(true);
    setError(null);
    const res = await contentApi<ContentReview>(`${base}/review?${contentQuery(organisationId)}`);
    if (res.ok) {
      setReview(res.data);
    } else {
      setError(res.message);
    }
    setLoading(false);
  }, [base, organisationId]);

  useEffect(() => {
    if (!open || !page) return;
    setReview(null);
    setStepText(null);
    setMode(null);
    setNote("");
    setReviseText("");
    setRevisePreview(null);
    setJobId(null);
    setFactsBlocked(null);
    setPageWishes(null);
    setKeywordDraft(null);
    void loadReview();
  }, [open, page, loadReview]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void contentApi<ContentTrustElementsResult>(`/api/dt/content/trust-elements?${contentQuery(organisationId)}`).then((res) => {
      // Not loadable (or no column yet): the bar shows without bullets, the text is unaffected.
      if (!cancelled) setTrustItems(res.ok ? res.data.items : []);
    });
    return () => {
      cancelled = true;
    };
  }, [open, organisationId]);

  useEffect(() => {
    if (!jobId || !open) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      const res = await contentApi<ContentJob>(
        `/api/dt/content/jobs/${encodeURIComponent(jobId)}?${contentQuery(organisationId)}`,
      );
      if (cancelled || !res.ok || res.data.state === "running") return;
      setJobId(null);
      if (res.data.state === "error") {
        toast.error(res.data.error || "Der Durchlauf ist fehlgeschlagen.");
      }
      void loadReview();
      onChangedRef.current();
    }, JOB_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [jobId, open, organisationId, loadReview]);

  // Opened on a page that is already running (no job id known): refresh until it pauses.
  const reviewRunning = review?.public.state === "laeuft";
  useEffect(() => {
    if (!open || jobId || !reviewRunning) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadReview();
    }, JOB_POLL_MS);
    return () => window.clearInterval(timer);
  }, [open, jobId, reviewRunning, loadReview]);

  const handleClose = useCallback(() => {
    if (busy) return;
    // Esc with the Faktenauszug question open closes the question, not the window.
    if (factsBlocked != null) {
      setFactsBlocked(null);
      return;
    }
    onClose();
  }, [busy, factsBlocked, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, handleClose]);

  const { pager } = props;
  const goPrev = !busy && factsBlocked == null ? pager?.onPrev : undefined;
  const goNext = !busy && factsBlocked == null ? pager?.onNext : undefined;
  // Arrow keys page through the texts, unless the person is typing or choosing in a field.
  useEffect(() => {
    if (!open || (!goPrev && !goNext)) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.closest('[role="menu"],[role="listbox"],[role="radiogroup"]'))) return;
      const go = e.key === "ArrowLeft" ? goPrev : goNext;
      if (!go) return;
      e.preventDefault();
      go();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, goPrev, goNext]);

  // The trust bar is the code's: never offered to change or to have revised.
  const blocks = useMemo(() => extractContentBlocks(review?.html ?? "").filter((b) => !isTrustElementsBlock(b)), [review?.html]);
  /** The text can be changed by clicking into it: it exists, no job is writing it, the page is not released. */
  const reviewState = review?.public.state;
  const textEditable =
    Boolean(review?.html) &&
    !jobId &&
    (reviewState === "braucht_sie" || reviewState === "in_arbeit" || (reviewState === "fertig" && !review?.public.released));
  /** The page went on without its Faktenauszug (skipped, failed, nothing on its topic): why, for the warning above the text. */
  const missingFactsReason = pageFactsMissingReason(review?.page_facts);
  /** Shown in the header next to the status, as soon as the page has a text. */
  const wordCount = useMemo(() => (review?.html ? countContentWords(review.html) : 0), [review?.html]);
  /** Tokens and cost of the ten steps (what „Details“ lists; revisions and „Antworten einarbeiten“ are on the page total). */
  const stepTotals = useMemo(
    () =>
      (review?.steps ?? []).reduce(
        (sum, s) => ({ input: sum.input + s.input_tokens, output: sum.output + s.output_tokens, cost: sum.cost + s.cost_eur }),
        { input: 0, output: 0, cost: 0 },
      ),
    [review?.steps],
  );
  const findings = useMemo(() => (review ? openFindings(review) : []), [review]);
  /** The Abschnitt each open point is about, when the text shows it („Vorschlag übernehmen“ needs one). */
  const findingTargets = useMemo(() => {
    const parsed = parseBlocksFromHtml(review?.html ?? "");
    return new Map(
      findings.map((f) => {
        const key = findingKey(f);
        return [key, wholeTextKeys.includes(key) ? parsed.map((b) => b.id) : findingTargetBlocks(f, parsed)] as const;
      }),
    );
  }, [findings, review?.html, wholeTextKeys]);
  // Chosen points that are gone (done, or the page changed) drop out of the choice.
  const chosenNow = chosen.filter((key) => findingTargets.has(key));
  /**
   * The open points that show „Vorschlag übernehmen“ (a proposal and an Abschnitt it is about);
   * „Alle Vorschläge übernehmen“ marks exactly these. Points without a clear Abschnitt keep their
   * own buttons („Vorschlag umsetzen“, „Im ganzen Text umsetzen“) and are never chosen for all.
   */
  const choosableKeys = useMemo(
    () =>
      review?.html && review.public.state !== "laeuft"
        ? findings.filter((f) => f.proposal && (findingTargets.get(findingKey(f))?.length ?? 0) > 0).map(findingKey)
        : [],
    [findings, findingTargets, review?.html, review?.public.state],
  );
  const allChosen = choosableKeys.length > 0 && choosableKeys.every((key) => chosenNow.includes(key));
  const questions = useMemo(() => review?.questions ?? [], [review]);
  // Open points and the Abschnitte a question is about are marked in the text.
  const highlightIds = useMemo(
    () => [
      ...new Set(
        [...questions.map((q) => q.block_id), ...findings.map((f) => f.block_id)].filter((id): id is string => Boolean(id)),
      ),
    ],
    [findings, questions],
  );
  const actions = useMemo(
    () => (review?.actions ?? []).filter((a) => contentActionLabel(a.kind)),
    [review?.actions],
  );

  function startEdit(action: ContentAction) {
    const first = highlightIds[0] ?? blocks[0]?.id ?? "";
    setBlockId(first);
    setBlockText(blocks.find((b) => b.id === first)?.text ?? "");
    setMode({ kind: "edit", action });
  }

  /** Loads the text as it was after a step, or hides it again. */
  async function toggleStepText(step: number) {
    if (!base) return;
    if (stepText?.step === step) {
      setStepText(null);
      return;
    }
    setStepTextBusy(step);
    const res = await contentApi<ContentStepText>(`${base}/steps/${step}/text?${contentQuery(organisationId)}`);
    setStepTextBusy(null);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    setStepText(res.data);
  }

  /** „Abschnitt überarbeiten lassen“; from an open point with its Abschnitt chosen when the point names one. */
  function startRevise(finding: ContentFinding | null, ask: "instruction" | "proposal" | "info", text = "") {
    const parsed = parseBlocksFromHtml(review?.html ?? "");
    const target = finding ? findingTargetBlock(finding, parsed) : null;
    setBlockId(target ?? highlightIds[0] ?? blocks[0]?.id ?? "");
    setReviseText(text);
    setRevisePreview(null);
    setMode({ kind: "revise", finding, ask });
  }

  async function requestRevision() {
    if (!base || mode?.kind !== "revise" || !blockId) return;
    setBusy("revise");
    setRevisePreview(null);
    const text = reviseText.trim();
    const res = await contentApi<RevisionPreviewData>(`${base}/revise`, {
      method: "POST",
      body: {
        organisationId,
        block_id: blockId,
        finding_key: mode.finding ? findingKey(mode.finding) : null,
        info: mode.ask === "info" ? text : null,
        instruction: mode.ask === "info" ? null : text || null,
      },
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    setRevisePreview(res.data);
  }

  async function applyRevisionPreview() {
    if (!base || mode?.kind !== "revise" || !revisePreview) return;
    setBusy("revise_apply");
    const text = reviseText.trim();
    const res = await contentApi<{ review: ContentReview }>(`${base}/revise/apply`, {
      method: "POST",
      body: {
        organisationId,
        block_id: revisePreview.before.id,
        before: { heading: revisePreview.before.heading, html: revisePreview.before.html },
        after: { heading: revisePreview.after.heading, html: revisePreview.after.html },
        finding_key: mode.finding ? findingKey(mode.finding) : null,
        info: mode.ask === "info" ? text : null,
        instruction: mode.ask === "info" ? null : text || null,
      },
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    setReview(res.data.review);
    setMode(null);
    setRevisePreview(null);
    setReviseText("");
    toast.success("Abschnitt übernommen");
    onChangedRef.current();
  }

  function toggleChosen(finding: ContentFinding) {
    const key = findingKey(finding);
    setChosen((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  /** „Alle Vorschläge übernehmen“: every point with „Vorschlag übernehmen“ is marked; nothing runs yet. */
  function chooseAllProposals() {
    setChosen((prev) => [...new Set([...prev, ...choosableKeys])]);
  }

  /** „Auswahl aufheben“: no point marked, „Im ganzen Text umsetzen“ undone as well. */
  function clearChosen() {
    setChosen([]);
    setWholeTextKeys([]);
  }

  /**
   * „Jetzt umsetzen“: the chosen proposals, one call per Abschnitt (several points on one
   * Abschnitt go together), each taken over at once. A point whose result fails the checks stays
   * open and chosen, with the reason in a message.
   */
  async function applyChosen() {
    if (!base || chosenNow.length === 0) return;
    // A point about several Abschnitte goes into each one's call and is removed with the last.
    const groups = new Map<string, string[]>();
    for (const key of chosenNow) {
      for (const target of findingTargets.get(key) ?? []) groups.set(target, [...(groups.get(target) ?? []), key]);
    }
    const parsed = parseBlocksFromHtml(review?.html ?? "");
    const order = parsed.map((b) => b.id).filter((id) => groups.has(id));
    if (
      order.length > 4 &&
      !window.confirm(`Die Vorschläge werden in ${order.length} Abschnitten umgesetzt, einzeln und der Reihe nach (ein KI-Aufruf je Abschnitt, einige Cent). Fortfahren?`)
    ) {
      return;
    }
    const lastOf = new Map<string, string>();
    for (const id of order) for (const key of groups.get(id)!) lastOf.set(key, id);
    // A point whose earlier Abschnitt failed stays open, even when its last one works.
    const failedKeys = new Set<string>();
    setBusy("apply_chosen");
    setApplying({ done: 0, total: order.length });
    const failed: string[] = [];
    let changed = false;
    // Points whose proposal changed at least one Abschnitt; one about several Abschnitte often
    // finds some of them right already (nothing to change there, no failure).
    const touched = new Set<string>();
    const untouched: string[] = [];
    for (const [i, id] of order.entries()) {
      const keys = groups.get(id)!;
      const ending = keys.filter((k) => lastOf.get(k) === id && !failedKeys.has(k));
      const res = await contentApi<{ review: ContentReview; unchanged?: boolean }>(`${base}/revise/auto`, {
        method: "POST",
        body: { organisationId, block_id: id, finding_keys: keys, done_keys: ending, touched_keys: keys.filter((k) => touched.has(k)) },
      });
      if (res.ok) {
        changed = true;
        setReview(res.data.review);
        if (!res.data.unchanged) for (const k of keys) touched.add(k);
        const done = ending.filter((k) => touched.has(k));
        setChosen((prev) => prev.filter((k) => !done.includes(k)));
        for (const k of ending) {
          if (touched.has(k)) continue;
          const title = findings.find((f) => findingKey(f) === k)?.title;
          untouched.push(`„${title ?? "Offener Punkt"}“`);
        }
      } else {
        for (const k of keys) failedKeys.add(k);
        const name = parsed.find((b) => b.id === id)?.heading || id;
        failed.push(`„${name}“: ${res.message}`);
      }
      setApplying({ done: i + 1, total: order.length });
    }
    setBusy(null);
    setApplying(null);
    if (changed) onChangedRef.current();
    if (failed.length === 0 && untouched.length === 0) toast.success(order.length === 1 ? "Vorschläge umgesetzt" : `Vorschläge in ${order.length} Abschnitten umgesetzt`);
    if (untouched.length > 0) {
      toast.warning(`Nichts zu ändern gefunden bei ${untouched.join(", ")}`, {
        description: "Die KI sieht in den betroffenen Abschnitten nichts, was dem Vorschlag widerspricht. Der Punkt bleibt offen: mit „So lassen“ schließen oder über „Eigene Angabe“ genauer sagen, was sich ändern soll.",
        duration: 15_000,
      });
    }
    if (failed.length > 0) toast.error(`Nicht umgesetzt (Punkte bleiben offen): ${failed.join(" · ")}`, { duration: 15_000 });
  }

  /**
   * „KUNDE PRÜFT“: the customer checks the point. One click, no AI, no cost: a placeholder that
   * is already in the text is marked, otherwise one is set at the end of the point's Abschnitt,
   * and the point goes.
   */
  async function markKundePrueft(finding: ContentFinding) {
    if (!base) return;
    setBusy("kunde_prueft");
    const res = await contentApi<{ review: ContentReview; marked: number; inserted_in: string | null }>(`${base}/findings/kunde-prueft`, {
      method: "POST",
      body: { organisationId, finding_key: findingKey(finding) },
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    setReview(res.data.review);
    setMode(null);
    setRevisePreview(null);
    toast.success("Als KUNDE PRÜFT markiert", {
      description: res.data.inserted_in
        ? `Der Hinweis steht jetzt fett und gelb markiert im Text: ${res.data.inserted_in === "Ende des Textes" ? "am Ende des Textes" : `am Ende von „${res.data.inserted_in}“`}.`
        : "Die Stelle steht jetzt fett und gelb markiert im Text und in den Exporten.",
    });
    onChangedRef.current();
  }

  /** „So lassen“: the open point goes, the text stays, and later runs do not report it again. */
  async function dismissOpenPoint(finding: ContentFinding) {
    if (!base) return;
    setBusy("dismiss");
    const res = await contentApi<{ review: ContentReview }>(`${base}/findings/dismiss`, {
      method: "POST",
      body: { organisationId, finding_key: findingKey(finding) },
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    setReview(res.data.review);
    onChangedRef.current();
  }

  /** „Vor der Watermark zur Durchsicht anhalten“ for this page. */
  async function toggleReviewStop(enabled: boolean) {
    if (!base) return;
    setBusy("review_stop");
    const res = await contentApi<ContentPagePatchResult>(`${base}`, { method: "PATCH", body: { organisationId, review_stop: enabled, overview: false } });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    setReview(res.data.review);
    toast.success(enabled ? "Hält vor der Watermark zur Durchsicht an" : "Läuft ohne Durchsicht bis zum Ende");
  }

  async function runStepAction(
    action: ContentAction,
    path: "approve" | "edit" | "run",
    body: Record<string, unknown>,
    done: string,
  ) {
    if (!base || action.step == null) {
      toast.error("Für diese Aktion fehlt der Schritt.");
      return;
    }
    setBusy(action.kind);
    await settleSkipSteps();
    const res = await contentApi<{ job_id?: string | null }>(`${base}/steps/${action.step}/${path}`, {
      method: "POST",
      body: { organisationId, ...body },
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    toast.success(done);
    setMode(null);
    setNote("");
    if (res.data?.job_id) setJobId(res.data.job_id);
    void loadReview();
    onChangedRef.current();
  }

  /** „Stoppen“ pauses after the last finished step; „Zurücksetzen“ wipes the page. */
  async function runReset(modeKind: "stop" | "reset") {
    if (!base) return;
    if (
      modeKind === "reset" &&
      !window.confirm(
        "Seite wirklich zurücksetzen? Text, Schritte, Fragen und Anmerkungen gehen verloren.",
      )
    ) {
      return;
    }
    setBusy(modeKind);
    const res = await contentApi<ContentReview>(`${base}/reset`, {
      method: "POST",
      body: { organisationId, mode: modeKind },
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message);
      void loadReview();
      return;
    }
    toast.success(modeKind === "stop" ? "Gestoppt – die Seite ist pausiert" : "Seite zurückgesetzt");
    setJobId(null);
    setMode(null);
    setReview(res.data);
    onChangedRef.current();
  }

  /** „Löschen“: the page disappears from the table; the drawer closes. */
  async function deletePage() {
    if (!base) return;
    if (
      !window.confirm(
        "Seite wirklich löschen? Text, Schritte und Fragen dieser Seite gehen verloren.",
      )
    ) {
      return;
    }
    setBusy("delete");
    const res = await contentApi<{ deleted: boolean }>(`${base}?${contentQuery(organisationId)}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    toast.success("Seite gelöscht");
    setJobId(null);
    onChangedRef.current();
    onClose();
  }

  /** „Seitentyp“: the editor overrides the Excel briefing and the crawl guess. */
  async function changePageType(next: string) {
    if (!base || !review) return;
    setBusy("page_type");
    const res = await contentApi<ContentPagePatchResult>(`${base}`, {
      method: "PATCH",
      body: { organisationId, page_type: next, overview: false },
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    setReview(res.data.review);
    toast.success(`Seitentyp: ${CONTENT_PAGE_TYPE_LABELS[next as ContentPageType] ?? next}`);
    onChangedRef.current();
  }

  /**
   * „Schritte“: one switch per step, saved at once like the Seitentyp. The whole list goes to
   * the server; it only affects steps the run has not reached yet.
   */
  async function toggleStep(step: ContentStep, run: boolean) {
    if (!base || !review) return;
    const next = run
      ? review.skip_steps.filter((key) => key !== step.key)
      : [...review.skip_steps.filter((key) => key !== step.key), step.key];
    // The switch moves at once; the server catches up in the background (no waiting for a round trip).
    setReview((r) =>
      r ? { ...r, skip_steps: next as ContentReview["skip_steps"], steps: r.steps.map((s) => (s.key === step.key ? { ...s, skipped_by_user: !run } : s)) } : r,
    );
    let queue = skipQueues.current.get(base);
    if (!queue) {
      // `overview: false`: the table is reloaded once afterwards, the answer need not carry it.
      queue = createLatestWinsQueue((skip_steps: string[]) =>
        contentApi<ContentPagePatchResult>(base, { method: "PATCH", body: { organisationId, skip_steps, overview: false } }),
      );
      skipQueues.current.set(base, queue);
    }
    setSkipSaving((n) => n + 1);
    const res = await queue.enqueue(next);
    setSkipSaving((n) => n - 1);
    // Another page is open now, or a newer switch took over: its answer decides.
    if (baseRef.current !== base || res === null) return;
    if (!res.ok) {
      toast.error(res.message);
      void loadReview(); // the server's truth: the switch goes back
      return;
    }
    setReview(res.data.review);
    onChangedRef.current();
  }

  /** Before something starts that reads the switches (a run): wait until every switch change has reached the server. */
  async function settleSkipSteps() {
    if (base) await Promise.all([skipQueues.current.get(base)?.idle(), inventoryQueues.current.get(base)?.idle()]);
  }

  /**
   * „Bestehender Text“: one passage's decision changed (Übernehmen / Neu schreiben / Weglassen).
   * The switch moves at once; all decisions go to the server, the newest list wins. Only offered
   * until SEO has run; a refusal reloads the server's truth.
   */
  async function changeInventoryDecision(id: string, decision: ExistingInventoryDecision) {
    const inventory = review?.existing_inventory;
    if (!base || !inventory || inventory.locked) return;
    const passages = inventory.passages.map((p) => (p.id === id ? { ...p, decision } : p));
    setReview((r) => (r?.existing_inventory ? { ...r, existing_inventory: { ...r.existing_inventory, passages } } : r));
    let queue = inventoryQueues.current.get(base);
    if (!queue) {
      queue = createLatestWinsQueue((decisions: Array<{ id: string; decision: ExistingInventoryDecision }>) =>
        contentApi<{ review: ContentReview }>(`${base}/inventory`, { method: "PATCH", body: { organisationId, decisions } }),
      );
      inventoryQueues.current.set(base, queue);
    }
    setInventorySaving((n) => n + 1);
    const res = await queue.enqueue(passages.map((p) => ({ id: p.id, decision: p.decision })));
    setInventorySaving((n) => n - 1);
    if (baseRef.current !== base || res === null) return;
    if (!res.ok) {
      toast.error(res.message);
      void loadReview();
      return;
    }
    setReview(res.data.review);
  }

  /** „Zusätzliche Hinweise für diese Seite“: saved at once; the next step that runs reads them. */
  async function savePageWishes() {
    if (!base || pageWishes == null) return;
    setBusy("client_wishes");
    const res = await contentApi<ContentPagePatchResult>(`${base}`, {
      method: "PATCH",
      body: { organisationId, client_wishes: pageWishes, overview: false },
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    setReview(res.data.review);
    setPageWishes(null);
    toast.success("Hinweise für diese Seite gespeichert – gilt ab dem nächsten Schritt.");
  }

  /**
   * „Text direkt ändern“: the person clicked into the text and left an Abschnitt. It is saved as it
   * stands; the server cleans it and the answer is the fresh review. A refusal puts the Abschnitt back.
   */
  async function saveTextEdit(edit: TextFrameEdit): Promise<{ ok: boolean }> {
    if (!base) return { ok: false };
    const res = await contentApi<{ review: ContentReview }>(`${base}/text`, {
      method: "PUT",
      body: { organisationId, block_id: edit.blockId, heading: edit.heading, html: edit.html },
    });
    if (!res.ok) {
      toast.error(res.message, { duration: 10_000 });
      return { ok: false };
    }
    if (baseRef.current === base) setReview(res.data.review);
    onChangedRef.current();
    toast.success("Abschnitt gespeichert");
    return { ok: true };
  }

  /** Title-Tag or Meta-Description changed by hand above the text; the answer is the fresh review. */
  async function saveMeta(field: "title" | "meta_description", value: string): Promise<boolean> {
    if (!base) return false;
    const res = await contentApi<{ review: ContentReview }>(`${base}/meta`, {
      method: "PUT",
      body: { organisationId, [field]: value },
    });
    if (!res.ok) {
      toast.error(res.message, { duration: 10_000 });
      return false;
    }
    if (baseRef.current === base) setReview(res.data.review);
    return true;
  }

  /** Hauptkeyword and Nebenkeywords entered by hand: saved at once; the next step that runs reads them. */
  async function saveKeywords() {
    if (!base || !keywordDraft) return;
    setBusy("keywords");
    const res = await contentApi<ContentPagePatchResult>(`${base}`, {
      method: "PATCH",
      body: {
        organisationId,
        keywords: { main: keywordDraft.main, secondary: keywordDraft.secondary.split(/[\n,;]+/).map((k) => k.trim()).filter(Boolean) },
        overview: false,
      },
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message, { duration: 12_000 });
      return;
    }
    setReview(res.data.review);
    setKeywordDraft(null);
    onChangedRef.current();
    toast.success(res.data.review.briefing.main_keyword ? "Keywords gespeichert – gilt ab dem nächsten Schritt." : "Keywords entfernt.");
  }

  /** „Keywords analysieren“: the Zwilling suggests and stores them; `force` replaces an earlier suggestion or entry. */
  async function analyseKeywords(force: boolean) {
    if (!base) return;
    setBusy("keywords_analyse");
    const res = await contentApi<{ review: ContentReview; reason: string; no_keyword?: boolean }>(`${base}/keywords`, {
      method: "POST",
      body: { organisationId, force },
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message, { duration: 12_000 });
      return;
    }
    setReview(res.data.review);
    setKeywordDraft(null);
    onChangedRef.current();
    if (res.data.no_keyword) {
      toast.success(res.data.reason ? `Kein Keyword nötig: ${res.data.reason}` : "Kein Keyword nötig: die Seite hat kein Suchziel.", { duration: 10_000 });
      return;
    }
    toast.success(res.data.reason ? `Keywords eingetragen. ${res.data.reason}` : "Keywords eingetragen.", { duration: 10_000 });
  }

  /**
   * „Weiterlaufen lassen“. A page that would be written without its Faktenauszug does not start:
   * the question opens, and „Trotzdem starten“ sends the start again with `force`.
   */
  async function runThrough(force = false) {
    if (!base) return;
    setBusy("run_through");
    await settleSkipSteps();
    const res = await contentApi<ContentPageRunThroughResult>(`${base}/run-through`, {
      method: "POST",
      body: force ? { organisationId, force: true } : { organisationId },
    });
    setBusy(null);
    if (!res.ok) {
      if (!force && res.code === PAGE_FACTS_BLOCKED_CODE) {
        setFactsBlocked(res.message);
        return;
      }
      setFactsBlocked(null);
      toast.error(res.message);
      return;
    }
    setFactsBlocked(null);
    toast.success("Läuft weiter");
    if (res.data.warning) toast.warning(res.data.warning, { duration: 10_000 });
    if (res.data.id) setJobId(res.data.id);
    onChangedRef.current();
  }

  /** „HTML exportieren“ / „Text exportieren (.txt)“: the final text as a download. */
  async function exportPage(kind: "export" | "export_txt") {
    if (!base || !page) return;
    const format = kind === "export_txt" ? "txt" : "html";
    setBusy(kind);
    const res = await downloadContentExport(
      `${base}/export?${contentQuery(organisationId)}&format=${format}`,
      `${page.slug}.${format}`,
    );
    if (!res.ok) toast.error(res.message);
    setBusy(null);
  }

  function onAction(action: ContentAction) {
    switch (action.kind) {
      case "approve":
        // Questions and open points that were not handled („Abschnitt ändern“ clears the ones
        // of the edited Abschnitt): ask once, then send the same request.
        if (approveNeedsConfirm({ questions, findings }) && !window.confirm(CONTENT_APPROVE_OPEN_ITEMS_CONFIRM)) return;
        void runStepAction(action, "approve", {}, "Freigegeben");
        return;
      case "edit":
        startEdit(action);
        return;
      case "revise":
        startRevise(null, "instruction");
        return;
      case "rerun_with_note":
        setMode({ kind: "rerun", action });
        return;
      case "run_through":
        void runThrough();
        return;
      case "export":
      case "export_txt":
        void exportPage(action.kind);
        return;
      case "stop":
        void runReset("stop");
        return;
      case "reset":
        void runReset("reset");
        return;
      case "delete":
        void deletePage();
        return;
    }
  }

  const blockOptions = useMemo(() => {
    const ids = new Set(blocks.map((b) => b.id));
    const extra = highlightIds.filter((id) => !ids.has(id));
    return [
      ...blocks.map((b) => ({
        value: b.id,
        label: b.text.split("\n")[0]?.slice(0, 70) || b.id,
        description: highlightIds.includes(b.id) ? "Hat offene Punkte" : undefined,
      })),
      ...extra.map((id) => ({ value: id, label: id })),
    ];
  }, [blocks, highlightIds]);

  if (!mounted) return null;

  return createPortal(
    <>
    <DtContentPageFactsDialog
      organisationId={organisationId}
      message={open ? factsBlocked : null}
      pages={1}
      busy={busy === "run_through"}
      onClose={() => setFactsBlocked(null)}
      onForce={() => void runThrough(true)}
    />
    <AnimatePresence>
      {open && page ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] flex justify-end bg-sbkm-navy/50 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="content-page-title"
          onClick={handleClose}
        >
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 28, stiffness: 320 }}
            className={cn(
              "flex h-full w-full flex-col border-l border-sbkm-navy/10 bg-[#F7F7FA] shadow-dt-lg dark:border-white/10 dark:bg-sbkm-navy",
              fullscreen ? "max-w-none" : "max-w-[min(2400px,98vw)]",
            )}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="flex shrink-0 items-start justify-between gap-3 border-b border-sbkm-navy/10 bg-white px-4 py-4 dark:border-white/10 dark:bg-sbkm-navy sm:px-6">
              <div className="grid min-w-0 gap-1.5">
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-sbkm-ink-500 dark:text-white/45">
                    Seite
                  </p>
                  {pager && pager.total > 1 ? (
                    <div className="flex items-center gap-1.5" role="group" aria-label="Durch die Texte blättern">
                      <button
                        type="button"
                        className={pagerButtonClass}
                        disabled={!goPrev}
                        onClick={goPrev}
                        aria-label="Vorheriger Text"
                        title="Vorheriger Text (Pfeiltaste links)"
                      >
                        <ChevronLeft className="size-5" aria-hidden />
                      </button>
                      <span className="min-w-[4.5rem] text-center text-xs font-semibold tabular-nums text-sbkm-navy dark:text-white">
                        {pager.position} von {pager.total}
                      </span>
                      <button
                        type="button"
                        className={pagerButtonClass}
                        disabled={!goNext}
                        onClick={goNext}
                        aria-label="Nächster Text"
                        title="Nächster Text (Pfeiltaste rechts)"
                      >
                        <ChevronRight className="size-5" aria-hidden />
                      </button>
                    </div>
                  ) : null}
                </div>
                <h2
                  id="content-page-title"
                  className="truncate text-lg font-bold tracking-tight text-sbkm-navy dark:text-white"
                >
                  {review?.name ?? page.name}
                </h2>
                {review ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <DtContentStatusBadge
                      state={review.public.state}
                      released={review.public.released}
                    />
                    {review.public.detail ? (
                      <span className="text-xs text-sbkm-ink-600 dark:text-white/60">
                        {review.public.detail}
                      </span>
                    ) : null}
                    {wordCount > 0 ? (
                      <span
                        className={cn(
                          "inline-flex items-baseline gap-1.5 rounded-pill px-3 py-1 text-white shadow-sm",
                          // Red below the target length, a dark green (not the brand mint) from it on.
                          wordCount < CONTENT_WORDS_TARGET ? "bg-red-600" : "bg-green-800",
                        )}
                        title={`${wordCount < CONTENT_WORDS_TARGET ? `Unter ${CONTENT_WORDS_TARGET.toLocaleString("de-DE")} Wörtern` : `Mindestens ${CONTENT_WORDS_TARGET.toLocaleString("de-DE")} Wörter`}. Gezählt werden Überschriften und Fließtext, ohne Platzhalter in eckigen Klammern.`}
                      >
                        <span className="text-sm font-bold tabular-nums">{wordCount.toLocaleString("de-DE")}</span>
                        <span className="text-xs font-semibold">{wordCount === 1 ? "Wort" : "Wörter"}</span>
                      </span>
                    ) : null}
                    {jobId ? (
                      <span className="inline-flex items-center gap-1 text-xs text-sky-700 dark:text-sky-300">
                        <Loader2 className="size-3 animate-spin" aria-hidden />
                        Läuft weiter …
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="hidden size-9 items-center justify-center rounded-lg text-sbkm-ink-500 transition-colors hover:bg-sbkm-navy/8 hover:text-sbkm-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-mint/45 dark:text-white/50 dark:hover:bg-white/10 dark:hover:text-white sm:flex"
                  aria-label={fullscreen ? "Vollbild verlassen" : "Vollbild"}
                  title={fullscreen ? "Vollbild verlassen" : "Vollbild"}
                >
                  {fullscreen ? <Minimize2 className="size-4" aria-hidden /> : <Maximize2 className="size-4" aria-hidden />}
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={Boolean(busy)}
                  className="flex size-9 shrink-0 items-center justify-center rounded-lg text-sbkm-ink-500 transition-colors hover:bg-sbkm-navy/8 hover:text-sbkm-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-mint/45 dark:text-white/50 dark:hover:bg-white/10 dark:hover:text-white"
                  aria-label="Schließen"
                >
                  <X className="size-5" aria-hidden />
                </button>
              </div>
            </header>

            {/* From lg up the text and the right column scroll on their own; below, the whole window scrolls. */}
            <div className={cn("min-h-0 flex-1 overflow-y-auto scrollbar-subtle", review && !error && "lg:overflow-hidden")}>
              {loading && !review ? (
                <div className="flex items-center gap-2 px-6 py-10 text-sm text-sbkm-ink-600 dark:text-white/60">
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Text wird geladen …
                </div>
              ) : error ? (
                <div className="m-6 rounded-dt border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                  {error}
                </div>
              ) : review ? (
                <div className="grid gap-5 p-4 sm:p-6 lg:h-full lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[minmax(0,1fr)] 2xl:grid-cols-[minmax(0,1fr)_420px]">
                  <div className="grid min-w-0 gap-4 scrollbar-subtle lg:min-h-0 lg:content-start lg:overflow-y-auto lg:overflow-x-hidden lg:pr-2">
                    {review.legacy_steps && !review.public.released ? (
                      <div className="flex gap-2 rounded-dt border border-orange-300/70 bg-orange-50 px-4 py-3 text-xs leading-relaxed text-orange-900 dark:border-orange-400/30 dark:bg-orange-500/10 dark:text-orange-100">
                        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                        <p>
                          Diese Seite wurde mit einer älteren Schrittfolge begonnen (Recherche, Gliederung, Rohtext … oder
                          die Endabnahme als Schritt 8). Die aktuellen {CONTENT_STEP_COUNT} Schritte passen nicht dazu: bitte
                          „Zurücksetzen“ und neu starten.
                        </p>
                      </div>
                    ) : null}
                    {missingFactsReason ? (
                      <div
                        role="status"
                        className="flex gap-2 rounded-dt border border-orange-300/70 bg-orange-50 px-4 py-3 text-xs leading-relaxed text-orange-900 dark:border-orange-400/30 dark:bg-orange-500/10 dark:text-orange-100"
                      >
                        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                        <p>Ohne Faktenauszug geschrieben: {missingFactsReason}</p>
                      </div>
                    ) : null}
                    {review.review_stop.status === "waiting" && review.public.state === "braucht_sie" && review.question_stop.status !== "waiting" ? (
                      <div className="grid gap-1 rounded-dt border border-sbkm-mint/50 bg-sbkm-mint/[0.08] px-4 py-3 text-sm text-sbkm-navy dark:border-sbkm-mint/30 dark:text-white">
                        <p className="font-semibold">Zur Durchsicht – vor der Watermark Entfernung</p>
                        <p className="text-xs leading-relaxed text-sbkm-ink-600 dark:text-white/70">
                          Lesen Sie den Text und lassen Sie einzelne Abschnitte überarbeiten („Abschnitt überarbeiten lassen“ oder die Knöpfe
                          an den offenen Punkten). Mit „Freigeben und fertigstellen“ laufen die Watermark Entfernung und die Endabnahme.
                          Die Watermark Entfernung formuliert danach Sätze mit typischen KI-Mustern um; Überschriften, Zahlen, Platzhalter, Namen und Keywords bleiben.
                        </p>
                      </div>
                    ) : null}
                    {review.html ? (
                      <>
                        <DtContentMetaFields
                          key={review.name}
                          title={review.title}
                          metaDescription={review.meta_description}
                          editable={textEditable}
                          onSave={saveMeta}
                        />
                        {textEditable ? (
                          <p className="text-[11px] leading-snug text-sbkm-ink-500 dark:text-white/45">
                            Den Text direkt anklicken und ändern: gespeichert wird, wenn Sie den Abschnitt verlassen (Strg+Enter), Esc nimmt die Änderung zurück.
                          </p>
                        ) : null}
                        <DtContentTextFrame
                          html={review.html}
                          title={`Text: ${review.name}`}
                          highlightBlockIds={highlightIds}
                          showHeadingLevels
                          showBlockRoles
                          trustElements={{ pageType: review.briefing.page_type, items: trustItems }}
                          kundePrueft={review.kunde_prueft}
                          editable={textEditable}
                          onEditBlock={saveTextEdit}
                        />
                      </>
                    ) : (
                      <div className="grid gap-1 rounded-dt border border-dashed border-sbkm-navy/15 bg-white/60 px-4 py-12 text-center dark:border-white/15 dark:bg-white/[0.04]">
                        <p className="text-sm font-semibold text-sbkm-navy dark:text-white">
                          {review.public.state === "laeuft"
                            ? "Der Text wird gerade geschrieben."
                            : "Für diese Seite gibt es noch keinen Text."}
                        </p>
                        <p className="text-xs text-sbkm-ink-600 dark:text-white/60">
                          {review.public.state === "laeuft"
                            ? "Die Übersicht aktualisiert sich von selbst."
                            : "Mit „Weiterlaufen lassen“ startet das Schreiben."}
                        </p>
                      </div>
                    )}

                    {review.page_facts ? (
                      <details className="group rounded-dt border border-sbkm-navy/10 bg-white/70 dark:border-white/10 dark:bg-white/[0.04]">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-sbkm-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-mint/45 dark:text-white">
                          <span>
                            Faktenauszug
                            <span className="ml-2 font-normal text-sbkm-ink-600 dark:text-white/60">{review.page_facts.summary}</span>
                          </span>
                          <ChevronDown className="size-4 shrink-0 transition-transform duration-150 group-open:rotate-180" aria-hidden />
                        </summary>
                        <div className="grid gap-3 border-t border-sbkm-navy/8 px-4 py-3 text-sm dark:border-white/8">
                          <p className="text-xs text-sbkm-ink-600 dark:text-white/60">
                            Was die Kundengespräche zum Thema dieser Seite sagen. Jeder Schritt bekommt diese Fakten zusätzlich zu den
                            Anbieterfakten. „Zurücksetzen“ erstellt den Auszug neu.
                          </p>
                          {review.page_facts.error ? (
                            <p className="text-xs text-red-700 dark:text-red-300">
                              Der Auszug konnte nicht erstellt werden, die Seite lief nur mit den Anbieterfakten: {review.page_facts.error}
                            </p>
                          ) : null}
                          {review.page_facts.skipped ? (
                            <p className="text-xs text-orange-800 dark:text-orange-200">
                              Kein Auszug erstellt, die Seite lief nur mit den Anbieterfakten: {review.page_facts.skipped}
                            </p>
                          ) : null}
                          {review.page_facts.shortened ? (
                            <p className="text-xs text-sbkm-ink-600 dark:text-white/60">
                              Die Gespräche waren zu lang für einen Aufruf: Der Wortlaut wurde gekürzt, die Zusammenfassungen sind vollständig.
                            </p>
                          ) : null}
                          {review.page_facts.facts.length > 0 ? (
                            <ol className="grid list-decimal gap-2 pl-5 text-sbkm-navy dark:text-white">
                              {review.page_facts.facts.map((f, i) => (
                                <li key={i}>
                                  {f.topic ? <span className="font-semibold">{f.topic}: </span> : null}
                                  {f.fact}
                                  {f.source ? <span className="text-xs text-sbkm-ink-600 dark:text-white/60"> ({f.source})</span> : null}
                                  {f.quote ? (
                                    <span className="mt-0.5 block text-xs italic text-sbkm-ink-600 dark:text-white/60">„{f.quote}“</span>
                                  ) : null}
                                </li>
                              ))}
                            </ol>
                          ) : !review.page_facts.error && !review.page_facts.skipped && review.page_facts.conversations > 0 ? (
                            <p className="text-xs text-sbkm-ink-600 dark:text-white/60">
                              In den Gesprächen steht nichts zum Thema dieser Seite.
                            </p>
                          ) : null}
                          {review.page_facts.blocked.length > 0 ? (
                            <div className="grid gap-1">
                              <p className="text-xs font-semibold text-sbkm-navy dark:text-white">
                                Gesperrt (nicht verwenden, auch nicht sinngemäß)
                              </p>
                              <ul className="grid list-disc gap-1 pl-5 text-xs text-sbkm-ink-600 dark:text-white/60">
                                {review.page_facts.blocked.map((b, i) => (
                                  <li key={i}>{b}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {review.page_facts.gaps.length > 0 ? (
                            <div className="grid gap-1">
                              <p className="text-xs font-semibold text-sbkm-navy dark:text-white">Fehlt in den Gesprächen</p>
                              <ul className="grid list-disc gap-1 pl-5 text-xs text-sbkm-ink-600 dark:text-white/60">
                                {review.page_facts.gaps.map((g, i) => (
                                  <li key={i}>{g}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      </details>
                    ) : null}

                    {review.research ? (
                      <details className="group rounded-dt border border-sbkm-navy/10 bg-white/70 dark:border-white/10 dark:bg-white/[0.04]">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-sbkm-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-mint/45 dark:text-white">
                          <span>
                            Recherche
                            <span className="ml-2 font-normal text-sbkm-ink-600 dark:text-white/60">
                              {review.research.questions.length} {review.research.questions.length === 1 ? "Frage" : "Fragen"} ·{" "}
                              {review.research.searches} {review.research.searches === 1 ? "Suche" : "Suchen"}
                            </span>
                          </span>
                          <ChevronDown className="size-4 shrink-0 transition-transform duration-150 group-open:rotate-180" aria-hidden />
                        </summary>
                        <div className="grid gap-3 border-t border-sbkm-navy/8 px-4 py-3 text-sm dark:border-white/8">
                          <p className="text-xs text-sbkm-ink-600 dark:text-white/60">
                            Vor der Analyse: die Live-Seite und eine Websuche zum Thema. Die Ergebnisse fließen nur in Blickwinkel und
                            Fragen der Analyse, nie als Fakten über den Kunden. „Zurücksetzen“ recherchiert neu.
                          </p>
                          {liveTextSourceLabel(review.research.live_text_source) ? (
                            <p className="text-xs text-sbkm-navy dark:text-white">
                              <span className="font-semibold">Quelle bisheriger Text:</span>{" "}
                              {liveTextSourceLabel(review.research.live_text_source)}
                              {review.research.live_text_source === "web_fetch" ? (
                                <span className="text-sbkm-ink-600 dark:text-white/60">
                                  {" "}
                                  ({review.research.live_text_chars.toLocaleString("de-DE")} Zeichen)
                                </span>
                              ) : null}
                            </p>
                          ) : null}
                          {review.research.errors.length > 0 ? (
                            <ul className="grid gap-0.5 text-xs text-orange-800 dark:text-orange-200">
                              {review.research.errors.map((e, i) => (
                                <li key={i}>{e}</li>
                              ))}
                            </ul>
                          ) : null}
                          {review.research.questions.length > 0 ? (
                            <div className="grid gap-1">
                              <p className="text-xs font-semibold text-sbkm-navy dark:text-white">Fragen der Nutzer</p>
                              <ol className="grid list-decimal gap-1.5 pl-5 text-sbkm-navy dark:text-white">
                                {review.research.questions.map((q, i) => (
                                  <li key={i}>
                                    {q.text}
                                    {q.source_url && isWebUrl(q.source_url) ? (
                                      <a
                                        href={q.source_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="ml-1.5 inline-flex min-w-0 max-w-full items-center gap-1 align-baseline text-xs text-sbkm-ink-600 underline-offset-2 hover:underline dark:text-white/60"
                                        title={q.source_url}
                                      >
                                        <span className="truncate">
                                          {freshnessSourceLabel({
                                            url: q.source_url,
                                            title: review.research?.sources.find((s) => s.url === q.source_url)?.title ?? null,
                                          })}
                                        </span>
                                        <ExternalLink className="size-3 shrink-0" aria-hidden />
                                      </a>
                                    ) : null}
                                  </li>
                                ))}
                              </ol>
                            </div>
                          ) : null}
                          {review.research.angles.length > 0 ? (
                            <div className="grid gap-1">
                              <p className="text-xs font-semibold text-sbkm-navy dark:text-white">Blickwinkel der rankenden Seiten</p>
                              <ul className="grid list-disc gap-1 pl-5 text-xs text-sbkm-ink-600 dark:text-white/60">
                                {review.research.angles.map((a, i) => (
                                  <li key={i}>
                                    {a.text}
                                    {a.source_url && isWebUrl(a.source_url) ? (
                                      <a
                                        href={a.source_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="ml-1 inline-flex items-center gap-1 align-baseline underline-offset-2 hover:underline"
                                        title={a.source_url}
                                      >
                                        <ExternalLink className="size-3 shrink-0" aria-label="Quelle" />
                                      </a>
                                    ) : null}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {review.research.queries.length > 0 || review.research.cost_eur > 0 ? (
                            <p className="text-xs text-sbkm-ink-600 dark:text-white/60">
                              {review.research.queries.length > 0 ? `Suchanfragen: ${review.research.queries.join(" · ")}` : ""}
                              {review.research.queries.length > 0 && review.research.cost_eur > 0 ? " · " : ""}
                              {review.research.cost_eur > 0 ? `Kosten: ${formatEur(review.research.cost_eur)}` : ""}
                            </p>
                          ) : null}
                        </div>
                      </details>
                    ) : null}

                    {review.existing_inventory ? (
                      <DtContentExistingInventory
                        key={review.name}
                        inventory={review.existing_inventory}
                        saving={inventorySaving > 0}
                        onChange={(id, decision) => void changeInventoryDecision(id, decision)}
                      />
                    ) : null}

                    <details className="group rounded-dt border border-sbkm-navy/10 bg-white/70 dark:border-white/10 dark:bg-white/[0.04]">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-sbkm-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-mint/45 dark:text-white">
                        Details: {review.steps.length} Schritte
                        <ChevronDown className="size-4 transition-transform duration-150 group-open:rotate-180" aria-hidden />
                      </summary>
                      <ol className="divide-y divide-sbkm-navy/8 border-t border-sbkm-navy/8 dark:divide-white/8 dark:border-white/8">
                        {review.steps.map((s) => (
                          <li key={s.step} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
                            <span className="flex min-w-0 items-start gap-3">
                              <span className="w-5 shrink-0 text-right text-xs leading-5 tabular-nums text-sbkm-ink-500 dark:text-white/40">
                                {s.step}
                              </span>
                              <span className="grid min-w-0 gap-0.5">
                                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                                  <span className="truncate text-sbkm-navy dark:text-white">{s.name}</span>
                                  {s.has_text ? (
                                    <button
                                      type="button"
                                      className="text-xs font-semibold text-sbkm-navy underline-offset-2 hover:underline disabled:opacity-50 dark:text-sbkm-mint"
                                      disabled={stepTextBusy === s.step}
                                      onClick={() => void toggleStepText(s.step)}
                                      aria-expanded={stepText?.step === s.step}
                                    >
                                      {stepTextBusy === s.step ? "Lädt …" : stepText?.step === s.step ? "Text ausblenden" : "Text nach diesem Schritt"}
                                    </button>
                                  ) : null}
                                </span>
                                {contentStepLogLine(s) ? (
                                  <span className="text-xs tabular-nums text-sbkm-ink-600 dark:text-white/60">{contentStepLogLine(s)}</span>
                                ) : null}
                                {s.error ? (
                                  <span
                                    className={cn(
                                      "text-xs",
                                      s.status === "error" ? "text-red-700 dark:text-red-300" : "text-sbkm-ink-600 dark:text-white/60",
                                    )}
                                  >
                                    {s.error}
                                  </span>
                                ) : null}
                                <StepPromptLinks stepKey={s.key} pageType={review.briefing.page_type} organisationId={organisationId} />
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-3 text-xs">
                              <span
                                className={cn(
                                  "rounded-pill px-2 py-0.5 font-semibold",
                                  s.status === "done" &&
                                    "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200",
                                  s.status === "running" &&
                                    "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200",
                                  s.status === "waiting" &&
                                    "bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-200",
                                  s.status === "error" &&
                                    "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-200",
                                  !["done", "running", "waiting", "error"].includes(s.status) &&
                                    "bg-sbkm-navy/[0.06] text-sbkm-ink-600 dark:bg-white/10 dark:text-white/60",
                                )}
                              >
                                {contentStepStatusLabel(s.status, { liveText: s.live_text, uploadText: s.upload_text })}
                              </span>
                              <span className="w-14 text-right tabular-nums text-sbkm-ink-600 dark:text-white/60">
                                {s.cost_eur > 0 ? formatEur(s.cost_eur) : "—"}
                              </span>
                            </span>
                          </li>
                        ))}
                        <li className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs tabular-nums text-sbkm-ink-600 dark:text-white/60">
                          <span className="pl-8">
                            Summe der Schritte: {stepTotals.input.toLocaleString("de-DE")} Eingabe-Tokens ·{" "}
                            {stepTotals.output.toLocaleString("de-DE")} Ausgabe-Tokens
                          </span>
                          <span className="font-semibold text-sbkm-navy dark:text-white">{stepTotals.cost > 0 ? formatEur(stepTotals.cost) : "—"}</span>
                        </li>
                      </ol>
                      {stepText ? (
                        <div className="grid gap-2 border-t border-sbkm-navy/8 px-4 py-3 dark:border-white/8">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <p className="text-xs leading-relaxed text-sbkm-ink-600 dark:text-white/65">
                              <span className="font-semibold text-sbkm-navy dark:text-white">
                                Text nach Schritt {stepText.step} ({stepText.name})
                              </span>
                              {" · "}
                              {stepText.words.toLocaleString("de-DE")} Wörter in {stepText.sections} Abschnitten
                              {stepText.compared_to ? (
                                <>
                                  {" · gegenüber "}
                                  {stepText.compared_to}: {stepText.changed_block_ids.length} von {stepText.sections} Abschnitten geändert (gelb)
                                  {stepText.words_delta ? `, ${stepText.words_delta > 0 ? "+" : "−"}${Math.abs(stepText.words_delta).toLocaleString("de-DE")} Wörter` : ""}
                                  {stepText.removed_sections.length > 0 ? `, entfallen: ${stepText.removed_sections.join(", ")}` : ""}
                                </>
                              ) : null}
                            </p>
                            <DtPillButton size="sm" variant="ghost" onClick={() => setStepText(null)}>
                              Schließen
                            </DtPillButton>
                          </div>
                          {stepText.title || stepText.meta_description ? (
                            <p className="text-xs text-sbkm-ink-600 dark:text-white/60">
                              {stepText.title ? `Title: ${stepText.title}` : ""}
                              {stepText.title && stepText.meta_description ? " · " : ""}
                              {stepText.meta_description ? `Meta: ${stepText.meta_description}` : ""}
                            </p>
                          ) : null}
                          <DtContentTextFrame
                            html={stepText.html}
                            title={`Text nach Schritt ${stepText.step}`}
                            highlightBlockIds={stepText.changed_block_ids}
                            showHeadingLevels
                          />
                        </div>
                      ) : null}
                    </details>
                  </div>

                  <aside className="grid min-w-0 gap-4 scrollbar-subtle lg:min-h-0 lg:content-start lg:overflow-y-auto lg:overflow-x-hidden lg:pr-2">
                    <section className="grid gap-2.5 rounded-dt border border-sbkm-navy/10 bg-white p-4 dark:border-white/10 dark:bg-white/[0.05]">
                      <h3 className={sectionTitleClass}>
                        Briefing
                        <span className="font-semibold normal-case tracking-normal">
                          {review.briefing.source === "crawl"
                            ? review.briefing.from_excel
                              ? "aus Crawl und Excel"
                              : "aus dem Crawl"
                            : review.briefing.source === "upload"
                              ? "aus Word-Datei und Excel"
                              : "aus der Excel"}
                        </span>
                      </h3>
                      <DtSelect
                        label="Seitentyp"
                        value={review.briefing.page_type ?? ""}
                        onValueChange={(next) => void changePageType(next)}
                        options={[...CONTENT_PAGE_TYPE_OPTIONS]}
                        searchable={false}
                        placeholder="Noch nicht bestimmt"
                        disabled={Boolean(busy) || review.public.state === "laeuft"}
                        elevated
                        size="sm"
                        fullWidth
                      />
                      <div className="grid gap-1.5 border-t border-sbkm-navy/8 pt-2.5 dark:border-white/8">
                        <DtContentZielgruppenPanel
                          organisationId={organisationId}
                          pageBase={base ?? ""}
                          review={review}
                          options={props.zielgruppenOptions ?? []}
                          disabled={Boolean(busy)}
                          onReview={(next) => {
                            setReview(next);
                            onChangedRef.current();
                          }}
                        />
                      </div>
                      <div className="grid gap-1.5 border-t border-sbkm-navy/8 pt-2.5 dark:border-white/8">
                        <p className="flex items-center gap-2 text-xs font-semibold text-sbkm-navy dark:text-white">
                          Schritte
                          {skipSaving > 0 ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-normal text-sky-700 dark:text-sky-300" role="status">
                              <Loader2 className="size-3 animate-spin" aria-hidden />
                              Speichert …
                            </span>
                          ) : null}
                        </p>
                        <ul className="grid gap-1">
                          {review.steps.map((s) => {
                            const alwaysRuns = s.key === "analyse" || s.key === "endabnahme";
                            // A step the page can no longer skip (SEO after it lost its live URL) can still be switched back on.
                            const locked = !s.skippable && !s.skipped_by_user;
                            return (
                              <li key={s.key} className="grid gap-0.5">
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="flex min-w-0 items-center gap-2">
                                    <span className="w-4 shrink-0 text-right tabular-nums text-sbkm-ink-500 dark:text-white/40">
                                      {s.step}
                                    </span>
                                    <span
                                      className={cn(
                                        "truncate",
                                        s.skipped_by_user
                                          ? "text-sbkm-ink-500 line-through dark:text-white/40"
                                          : "text-sbkm-navy dark:text-white/85",
                                      )}
                                    >
                                      {s.name}
                                    </span>
                                  </span>
                                  {alwaysRuns ? (
                                    <span
                                      className="inline-flex shrink-0 items-center gap-1 text-[11px] text-sbkm-ink-500 dark:text-white/45"
                                      title={s.reason_locked ?? undefined}
                                    >
                                      <Lock className="size-3" aria-hidden />
                                      läuft immer
                                    </span>
                                  ) : (
                                    <DtAgentStatusToggle
                                      compact
                                      enabled={!s.skipped_by_user}
                                      disabled={Boolean(busy) || Boolean(jobId) || review.public.state === "laeuft" || locked}
                                      onChange={(run) => void toggleStep(s, run)}
                                      label={s.skipped_by_user ? `${s.name} wieder einschalten` : `${s.name} überspringen`}
                                    />
                                  )}
                                </div>
                                {!alwaysRuns && !s.skippable && s.reason_locked ? (
                                  <p className="ml-6 text-[11px] leading-snug text-sbkm-ink-500 dark:text-white/45">
                                    {s.reason_locked}
                                  </p>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                        <div className="flex items-center justify-between gap-2 border-t border-sbkm-navy/8 pt-2 text-xs dark:border-white/8">
                          <span className="text-sbkm-navy dark:text-white/85" title="Die Seite wartet vor der Watermark Entfernung, bis jemand den Text durchgesehen hat.">
                            Vor der Watermark zur Durchsicht anhalten
                          </span>
                          <DtAgentStatusToggle
                            compact
                            enabled={review.review_stop.enabled}
                            disabled={Boolean(busy) || Boolean(jobId)}
                            onChange={(on) => void toggleReviewStop(on)}
                            label={review.review_stop.enabled ? "Ohne Durchsicht durchlaufen" : "Vor der Watermark anhalten"}
                          />
                        </div>
                        {contentSkipWarnings(review.skip_steps, review.briefing.source).map((warning) => (
                          <p
                            key={warning}
                            className="flex gap-1.5 text-[11px] leading-snug text-orange-700 dark:text-orange-300"
                          >
                            <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden />
                            {warning}
                          </p>
                        ))}
                      </div>
                      <div className="grid gap-1.5 border-t border-sbkm-navy/8 pt-2.5 dark:border-white/8">
                        <label htmlFor="content-page-wishes" className="text-xs font-semibold text-sbkm-navy dark:text-white">
                          Zusätzliche Hinweise für diese Seite
                        </label>
                        <textarea
                          id="content-page-wishes"
                          className={cn(textareaClass, "min-h-[64px] text-xs")}
                          value={pageWishes ?? review.briefing.client_wishes}
                          onChange={(e) => setPageWishes(e.target.value)}
                          maxLength={CLIENT_WISHES_TEXT_MAX}
                          disabled={Boolean(busy)}
                          placeholder="Ein Hinweis pro Zeile, z. B. „Notdienst nicht erwähnen“"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <DtPillButton
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-3 text-xs"
                            disabled={Boolean(busy) || pageWishes == null || pageWishes.trim() === review.briefing.client_wishes.trim()}
                            onClick={() => void savePageWishes()}
                          >
                            {busy === "client_wishes" ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                            Speichern
                          </DtPillButton>
                          <span className="text-[11px] leading-snug text-sbkm-ink-500 dark:text-white/45">
                            Zusätzlich zu den Hinweisen zum Texten; gilt ab dem nächsten Schritt.
                          </span>
                        </div>
                      </div>
                      <div className="grid gap-1.5 border-t border-sbkm-navy/8 pt-2.5 dark:border-white/8">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-xs font-semibold text-sbkm-navy dark:text-white">Keywords</span>
                          {review.briefing.keyword_source ? (
                            <span className="rounded-full border border-sbkm-navy/12 px-2 py-0.5 text-[11px] text-sbkm-ink-600 dark:border-white/15 dark:text-white/60">
                              {contentKeywordOriginLabel(review.briefing.keyword_source, review.briefing.keyword_sorted)}
                              {review.briefing.main_keyword_volume != null ? ` · ${review.briefing.main_keyword_volume}/Monat` : ""}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-orange-300/70 bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-orange-800 dark:border-orange-400/40 dark:bg-orange-400/10 dark:text-orange-200">
                              <AlertTriangle className="size-3" aria-hidden />
                              Keine Keywords eingetragen
                            </span>
                          )}
                        </div>
                        {review.briefing.keyword_note ? (
                          <p className="text-[11px] leading-snug text-sbkm-ink-600 dark:text-white/60">{review.briefing.keyword_note}</p>
                        ) : null}
                        <label htmlFor="content-page-keyword-main" className="text-[11px] text-sbkm-ink-600 dark:text-white/60">
                          Hauptkeyword
                        </label>
                        <input
                          id="content-page-keyword-main"
                          type="text"
                          className={cn(textareaClass, "min-h-0 py-1.5 text-xs")}
                          value={keywordDraft?.main ?? review.briefing.main_keyword ?? ""}
                          onChange={(e) =>
                            setKeywordDraft({ main: e.target.value, secondary: keywordDraft?.secondary ?? review.briefing.secondary_keywords.join("\n") })
                          }
                          maxLength={120}
                          disabled={Boolean(busy)}
                          placeholder="z. B. „Heilpraktiker Köln“"
                        />
                        <label htmlFor="content-page-keyword-secondary" className="text-[11px] text-sbkm-ink-600 dark:text-white/60">
                          Nebenkeywords, eines pro Zeile
                        </label>
                        <textarea
                          id="content-page-keyword-secondary"
                          className={cn(textareaClass, "min-h-[64px] text-xs")}
                          value={keywordDraft?.secondary ?? review.briefing.secondary_keywords.join("\n")}
                          onChange={(e) => setKeywordDraft({ main: keywordDraft?.main ?? review.briefing.main_keyword ?? "", secondary: e.target.value })}
                          disabled={Boolean(busy)}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <DtPillButton
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-3 text-xs"
                            disabled={
                              Boolean(busy) ||
                              !keywordDraft ||
                              (keywordDraft.main.trim() === (review.briefing.main_keyword ?? "") &&
                                keywordDraft.secondary.trim() === review.briefing.secondary_keywords.join("\n"))
                            }
                            onClick={() => void saveKeywords()}
                          >
                            {busy === "keywords" ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                            Speichern
                          </DtPillButton>
                          <DtPillButton
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-3 text-xs"
                              disabled={Boolean(busy)}
                              onClick={() => void analyseKeywords(true)}
                              title="Der Zwilling entscheidet, was Hauptkeyword und was Nebenkeyword ist, und prüft, ob die Einträge wirklich Suchbegriffe sind und zur Seite passen: aus der heutigen Ausrichtung der Seite, den Anbieterfakten und der Zielgruppe. Nennt die Seitenstruktur Keywords, teilt er genau diese ein; sonst legt er welche fest. Kein Hauptkeyword einer anderen Seite, auch kein sehr ähnliches. Wenige Cent."
                            >
                              {busy === "keywords_analyse" ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Sparkles className="size-3" aria-hidden />}
                              {review.briefing.keyword_source === "struktur"
                                ? review.briefing.keyword_sorted
                                  ? "Neu einteilen"
                                  : review.briefing.secondary_keywords.length > 0
                                    ? "Keywords einteilen"
                                    : "Keyword prüfen"
                                : review.briefing.keyword_source === "analyse" || review.briefing.keyword_source === "manuell"
                                  ? "Neu vorschlagen"
                                  : review.briefing.keyword_source === "ohne"
                                    ? "Trotzdem ein Keyword vorschlagen"
                                    : "Keywords analysieren"}
                          </DtPillButton>
                          <span className="text-[11px] leading-snug text-sbkm-ink-500 dark:text-white/45">
                            {review.briefing.keyword_source === "struktur"
                              ? "Die Keywords stammen aus der Seitenstruktur; der Zwilling teilt sie in Haupt und Neben ein und prüft, ob sie passen. Von Hand lassen sie sich ändern."
                              : "Jedes Hauptkeyword gibt es nur einmal; gilt ab dem nächsten Schritt."}
                          </span>
                        </div>
                      </div>
                      <dl className="grid gap-1 text-xs text-sbkm-ink-600 dark:text-white/65">
                        <div className="flex gap-2">
                          <dt className="shrink-0 font-semibold text-sbkm-navy dark:text-white">Nutzerfragen</dt>
                          <dd>
                            {review.briefing.user_questions.length > 0
                              ? `${review.briefing.user_questions.length} aus der Excel (Spalte H)`
                              : "keine vorgegeben"}
                          </dd>
                        </div>
                        {review.briefing.pillar_name ? (
                          <div className="flex gap-2">
                            <dt className="shrink-0 font-semibold text-sbkm-navy dark:text-white">Hauptsilo</dt>
                            <dd className="min-w-0 truncate">{review.briefing.pillar_name}</dd>
                          </div>
                        ) : null}
                        {review.briefing.h1_options.length > 0 || review.briefing.ki_prompt ? (
                          <div className="flex gap-2">
                            <dt className="shrink-0 font-semibold text-sbkm-navy dark:text-white">Außerdem</dt>
                            <dd>
                              {[
                                review.briefing.h1_options.length > 0 ? `${review.briefing.h1_options.length} H1-Optionen` : "",
                                review.briefing.ki_prompt ? "KI-Prompt" : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    </section>

                    {/* One card for both kinds of things to settle: the customer's questions first (they hold the run), then the open points. */}
                    <section className="grid gap-3 rounded-dt border border-sbkm-navy/10 bg-white p-4 dark:border-white/10 dark:bg-white/[0.05]">
                      <h3 className={sectionTitleClass}>
                        Offene Punkte und Fragen
                        <span className="tabular-nums">{findings.length + contentQuestionsCount(review)}</span>
                      </h3>

                      <DtContentQuestionsPanel
                        embedded
                        organisationId={organisationId}
                        pageBase={base ?? ""}
                        review={review}
                        disabled={Boolean(busy) || Boolean(jobId)}
                        onReview={(next, nextJob) => {
                          setReview(next);
                          if (nextJob) setJobId(nextJob);
                          onChangedRef.current();
                        }}
                      />

                      {/* Its own box, so the sticky „Jetzt umsetzen“ bar stays with the open points. */}
                      <div className="grid gap-2.5 border-t border-sbkm-navy/10 pt-3 dark:border-white/10">
                        <h4 className={contentSubTitleClass}>
                          Offene Punkte
                          <span className="tabular-nums">{findings.length}</span>
                        </h4>
                        {findings.length === 0 ? (
                          <p className="text-sm text-sbkm-ink-600 dark:text-white/60">Keine offenen Punkte.</p>
                        ) : (
                          <ul className="grid gap-2.5">
                            {findings.map((f, i) => (
                              <li
                                key={`${f.title}-${i}`}
                                className={cn(
                                  "grid gap-1.5 rounded-xl border p-3",
                                  chosenNow.includes(findingKey(f))
                                    ? "border-emerald-400 bg-emerald-50/70 dark:border-emerald-400/50 dark:bg-emerald-500/10"
                                    : "border-sbkm-navy/8 bg-sbkm-navy/[0.02] dark:border-white/8 dark:bg-white/[0.03]",
                                )}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <p className="text-sm font-semibold leading-snug text-sbkm-navy dark:text-white">
                                    {f.title}
                                  </p>
                                  <span
                                    className={cn(
                                      "shrink-0 rounded-pill px-2 py-0.5 text-[10px] font-bold",
                                      severityClass(f.severity),
                                    )}
                                  >
                                    {f.severity_label}
                                  </span>
                                </div>
                                <p className="text-xs leading-relaxed text-sbkm-ink-600 dark:text-white/65">{f.problem}</p>
                                {f.proposal ? (
                                  <p className="text-xs leading-relaxed text-sbkm-navy dark:text-white/85">
                                    <span className="font-semibold">Vorschlag: </span>
                                    {f.proposal}
                                  </p>
                                ) : null}
                                {review.html && review.public.state !== "laeuft" ? (
                                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                                    {f.proposal && (findingTargets.get(findingKey(f))?.length ?? 0) > 0 ? (
                                      <button
                                        type="button"
                                        className={cn(
                                          findingButtonClass,
                                          chosenNow.includes(findingKey(f)) &&
                                            "border-emerald-500 bg-emerald-50 text-emerald-800 hover:border-emerald-600 dark:border-emerald-400/60 dark:bg-emerald-500/15 dark:text-emerald-200",
                                        )}
                                        disabled={Boolean(busy) || Boolean(jobId)}
                                        aria-pressed={chosenNow.includes(findingKey(f))}
                                        onClick={() => toggleChosen(f)}
                                        title="Vormerken. Alle vorgemerkten Vorschläge werden mit „Jetzt umsetzen“ gemeinsam umgesetzt."
                                      >
                                        {chosenNow.includes(findingKey(f)) ? "✓ Vorschlag übernommen" : "Vorschlag übernehmen"}
                                        {wholeTextKeys.includes(findingKey(f)) ? " (ganzer Text)" : ""}
                                      </button>
                                    ) : f.proposal ? (
                                      <>
                                        <button
                                          type="button"
                                          className={findingButtonClass}
                                          disabled={Boolean(busy) || Boolean(jobId)}
                                          onClick={() => startRevise(f, "proposal")}
                                          title="Der Abschnitt ist nicht eindeutig: hier einzeln mit Abschnittswahl umsetzen."
                                        >
                                          Vorschlag umsetzen
                                        </button>
                                        <button
                                          type="button"
                                          className={findingButtonClass}
                                          disabled={Boolean(busy) || Boolean(jobId)}
                                          onClick={() => {
                                            const key = findingKey(f);
                                            setWholeTextKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
                                            setChosen((prev) => (prev.includes(key) ? prev : [...prev, key]));
                                          }}
                                          title="Der Punkt betrifft keinen einzelnen Abschnitt: der Vorschlag wird in allen Abschnitten des Textes umgesetzt, einzeln und der Reihe nach (ein KI-Aufruf je Abschnitt)."
                                        >
                                          Im ganzen Text umsetzen
                                        </button>
                                      </>
                                    ) : null}
                                    <button
                                      type="button"
                                      className={findingButtonClass}
                                      disabled={Boolean(busy) || Boolean(jobId)}
                                      onClick={() => startRevise(f, "info")}
                                    >
                                      Eigene Angabe
                                    </button>
                                    <button
                                      type="button"
                                      className={cn(findingButtonClass, "border-yellow-400 bg-yellow-300 font-bold tracking-wide text-sbkm-navy hover:border-yellow-500 dark:border-yellow-400 dark:bg-yellow-300 dark:text-sbkm-navy")}
                                      disabled={Boolean(busy) || Boolean(jobId)}
                                      onClick={() => void markKundePrueft(f)}
                                      title="Der Kunde prüft diesen Punkt: Die Stelle bleibt im Text und wird fett als „KUNDE PRÜFT“ markiert, auch im Export."
                                    >
                                      KUNDE PRÜFT
                                    </button>
                                    <button
                                      type="button"
                                      className={findingButtonClass}
                                      disabled={Boolean(busy) || Boolean(jobId)}
                                      onClick={() => void dismissOpenPoint(f)}
                                      title="Der Text bleibt, wie er ist. Der Punkt verschwindet und wird bei einem erneuten Lauf nicht wieder gemeldet."
                                    >
                                      So lassen
                                    </button>
                                  </div>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                        {chosenNow.length > 0 || applying || choosableKeys.length > 0 ? (
                          <div className="sticky bottom-0 grid gap-1.5 rounded-xl border border-emerald-400 bg-emerald-50 p-3 dark:border-emerald-400/50 dark:bg-emerald-950">
                            <p className="text-xs text-emerald-900 dark:text-emerald-100">
                              {applying
                                ? `Wird umgesetzt … Abschnitt ${Math.min(applying.done + 1, applying.total)} von ${applying.total}`
                                : chosenNow.length > 0
                                  ? `${chosenNow.length} ${chosenNow.length === 1 ? "Vorschlag" : "Vorschläge"} vorgemerkt. Mehrere Punkte im selben Abschnitt werden zusammen umgesetzt. Was die Prüfung nicht besteht, bleibt offen.`
                                  : `${choosableKeys.length} ${choosableKeys.length === 1 ? "Vorschlag kann" : "Vorschläge können"} übernommen werden. Umgesetzt wird erst mit „Jetzt umsetzen“.`}
                            </p>
                            {!applying && (choosableKeys.length > 0 || chosenNow.length > 0) ? (
                              <div className="flex flex-wrap items-center gap-2">
                                {!allChosen ? (
                                  <button
                                    type="button"
                                    className="rounded-pill border border-emerald-600 bg-white px-4 py-1.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-emerald-400/60 dark:bg-emerald-900 dark:text-emerald-100 dark:hover:bg-emerald-800"
                                    disabled={Boolean(busy) || Boolean(jobId)}
                                    onClick={chooseAllProposals}
                                    title="Merkt bei jedem offenen Punkt mit eindeutigem Abschnitt „Vorschlag übernehmen“ vor. Umgesetzt wird erst mit „Jetzt umsetzen“."
                                  >
                                    Alle Vorschläge übernehmen
                                  </button>
                                ) : null}
                                {chosenNow.length > 0 ? (
                                  <button
                                    type="button"
                                    className="text-xs font-semibold text-emerald-800 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50 dark:text-emerald-200"
                                    disabled={Boolean(busy) || Boolean(jobId)}
                                    onClick={clearChosen}
                                  >
                                    Auswahl aufheben
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                            <button
                              type="button"
                              className="rounded-pill bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                              disabled={Boolean(busy) || Boolean(jobId) || chosenNow.length === 0}
                              onClick={() => void applyChosen()}
                            >
                              {applying ? "Wird umgesetzt …" : "Jetzt umsetzen"}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </section>

                    {showFreshness(review) ? (
                      <section className="grid gap-2.5 rounded-dt border border-sbkm-navy/10 bg-white p-4 dark:border-white/10 dark:bg-white/[0.05]">
                        <h3 className={sectionTitleClass}>
                          Aktualität
                          <span className="tabular-nums">{review.freshness.updates.length}</span>
                        </h3>
                        {review.freshness.updates.length === 0 ? (
                          <p className="text-sm text-sbkm-ink-600 dark:text-white/60">Keine Aussage musste aktualisiert werden.</p>
                        ) : (
                          <ul className="grid gap-2.5">
                            {review.freshness.updates.map((u, i) => (
                              <li
                                key={`${u.block_id}-${i}`}
                                className="grid gap-1.5 rounded-xl border border-sbkm-navy/8 bg-sbkm-navy/[0.02] p-3 dark:border-white/8 dark:bg-white/[0.03]"
                              >
                                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                                  Aktualisiert · Abschnitt „{u.section || u.block_id}“
                                </p>
                                <p className="text-xs leading-relaxed text-sbkm-navy dark:text-white/85">
                                  <span className="text-sbkm-ink-500 line-through dark:text-white/45">{u.old_text}</span>
                                  {" → "}
                                  <span className="font-semibold">{u.new_text}</span>
                                </p>
                                {isWebUrl(u.source_url) ? (
                                  <a
                                    href={u.source_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-w-0 items-center gap-1 text-xs font-medium text-sbkm-navy underline-offset-2 hover:underline dark:text-white"
                                    title={u.source_url}
                                  >
                                    <span className="truncate">{freshnessSourceLabel({ url: u.source_url, title: u.source_title })}</span>
                                    <ExternalLink className="size-3 shrink-0" aria-hidden />
                                  </a>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                        <p className="text-xs leading-relaxed text-sbkm-ink-600 dark:text-white/60">
                          {freshnessSendBackLine(review.freshness)}
                        </p>
                      </section>
                    ) : null}

                    <section className="grid gap-1 rounded-dt border border-sbkm-navy/10 bg-white p-4 dark:border-white/10 dark:bg-white/[0.05]">
                      <h3 className={sectionTitleClass}>Kosten</h3>
                      <p className="text-2xl font-bold tabular-nums tracking-tight text-sbkm-navy dark:text-white">
                        {review.public.cost}
                      </p>
                      <p className="text-xs text-sbkm-ink-600 dark:text-white/60">bisher für diese Seite</p>
                    </section>
                  </aside>
                </div>
              ) : null}
            </div>

            {review && (actions.length > 0 || mode) ? (
              <footer className="shrink-0 border-t border-sbkm-navy/10 bg-white px-4 py-3 dark:border-white/10 dark:bg-sbkm-navy sm:px-6">
                {mode?.kind === "edit" ? (
                  <div className="mb-3 grid gap-2">
                    <DtSelect
                      label="Abschnitt"
                      value={blockId}
                      onValueChange={(id) => {
                        setBlockId(id);
                        setBlockText(blocks.find((b) => b.id === id)?.text ?? "");
                      }}
                      options={blockOptions}
                      elevated
                      side="top"
                      fullWidth
                    />
                    <DtContentDictationField
                      className={textareaClass}
                      value={blockText}
                      onChange={setBlockText}
                      ariaLabel="Neuer Text für den Abschnitt"
                      onSubmit={() => {
                        if (!blockId || !blockText.trim() || busy) return;
                        void runStepAction(mode.action, "edit", { block_id: blockId, text: blockText }, "Abschnitt gespeichert");
                      }}
                    />
                    <div className="flex flex-wrap gap-2">
                      <DtPillButton
                        size="sm"
                        disabled={!blockId || !blockText.trim() || Boolean(busy)}
                        onClick={() =>
                          void runStepAction(
                            mode.action,
                            "edit",
                            { block_id: blockId, text: blockText },
                            "Abschnitt gespeichert",
                          )
                        }
                      >
                        {busy === "edit" ? <Loader2 className="size-3.5 animate-spin" /> : null}
                        Abschnitt speichern
                      </DtPillButton>
                      <DtPillButton size="sm" variant="ghost" onClick={() => setMode(null)}>
                        Abbrechen
                      </DtPillButton>
                    </div>
                  </div>
                ) : null}

                {mode?.kind === "revise" ? (
                  <div className="mb-3 grid gap-2">
                    {mode.finding ? (
                      <p className="text-xs text-sbkm-ink-600 dark:text-white/65">
                        <span className="font-semibold text-sbkm-navy dark:text-white">Offener Punkt: </span>
                        {mode.finding.title}
                        {mode.ask === "proposal" && mode.finding.proposal ? ` – Vorschlag: ${mode.finding.proposal}` : ""}
                      </p>
                    ) : null}
                    <DtSelect
                      label="Abschnitt"
                      value={blockId}
                      onValueChange={(id) => {
                        setBlockId(id);
                        setRevisePreview(null);
                      }}
                      options={blockOptions}
                      elevated
                      side="top"
                      fullWidth
                    />
                    <DtContentDictationField
                      className={textareaClass}
                      value={reviseText}
                      onChange={(next) => {
                        setReviseText(next);
                        setRevisePreview(null);
                      }}
                      placeholder={
                        mode.ask === "info"
                          ? "Ihre Angabe, z. B. „Ja, pro Uhr gibt es eine schriftliche Aufstellung.“ Zahlen, Namen und Fristen werden genau so übernommen. „KUNDE PRÜFT“ setzt einen Platzhalter."
                          : mode.ask === "proposal"
                            ? "Optional: zusätzlicher Hinweis zum Vorschlag"
                            : "Was soll anders werden? z. B. „Hero-Überschrift kürzer und mehr auf Erben zugeschnitten.“"
                      }
                      ariaLabel={mode.ask === "info" ? "Ihre Angabe" : "Auftrag für den Abschnitt"}
                      onSubmit={() => {
                        if (!blockId || busy || (mode.ask !== "proposal" && !reviseText.trim())) return;
                        void requestRevision();
                      }}
                    />
                    {revisePreview ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {(["before", "after"] as const).map((side) => {
                          const b = revisePreview[side];
                          return (
                            <div
                              key={side}
                              className={cn(
                                "grid max-h-56 gap-1 overflow-y-auto rounded-xl border p-3 text-xs leading-relaxed",
                                side === "after"
                                  ? "border-sbkm-mint/60 bg-sbkm-mint/[0.08] dark:border-sbkm-mint/40"
                                  : "border-sbkm-navy/10 bg-sbkm-navy/[0.02] dark:border-white/10 dark:bg-white/[0.03]",
                              )}
                            >
                              <p className="text-[11px] font-bold uppercase tracking-wider text-sbkm-ink-600 dark:text-white/55">
                                {side === "before" ? "Vorher" : revisePreview.watermark ? "Nachher (mit Watermark Entfernung)" : "Nachher"}
                              </p>
                              {b.heading ? (
                                <p className="font-semibold text-sbkm-navy dark:text-white">
                                  [H{b.level}] {b.heading}
                                </p>
                              ) : null}
                              {b.html && side === "before" ? (
                                <p className="whitespace-pre-line text-sbkm-navy dark:text-white/85">{htmlToPlainText(b.html)}</p>
                              ) : null}
                              {b.html && side === "after" ? (
                                <p className="text-sbkm-navy dark:text-white/85">
                                  {markNewSentences(htmlToPlainText(revisePreview.before.html), htmlToPlainText(b.html)).map((part, k) =>
                                    part.isNew ? (
                                      <mark key={k} className="rounded-sm bg-yellow-200/70 px-0.5 text-sbkm-navy dark:bg-yellow-300/30 dark:text-white" title="Neu oder geändert: bitte prüfen">
                                        {part.text}{" "}
                                      </mark>
                                    ) : (
                                      <span key={k}>{part.text} </span>
                                    ),
                                  )}
                                </p>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-2">
                      {revisePreview ? (
                        <DtPillButton size="sm" variant="mint" disabled={Boolean(busy)} onClick={() => void applyRevisionPreview()}>
                          {busy === "revise_apply" ? <Loader2 className="size-3.5 animate-spin" /> : null}
                          Übernehmen
                        </DtPillButton>
                      ) : null}
                      <DtPillButton
                        size="sm"
                        variant={revisePreview ? "outline" : "mint"}
                        disabled={!blockId || Boolean(busy) || (mode.ask !== "proposal" && !reviseText.trim())}
                        onClick={() => void requestRevision()}
                      >
                        {busy === "revise" ? <Loader2 className="size-3.5 animate-spin" /> : null}
                        {revisePreview ? "Neu erstellen" : "Vorschlag erstellen"}
                      </DtPillButton>
                      <DtPillButton
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setMode(null);
                          setRevisePreview(null);
                        }}
                      >
                        {revisePreview ? "Verwerfen" : "Abbrechen"}
                      </DtPillButton>
                      {revisePreview ? (
                        <span className="text-[11px] text-sbkm-ink-600 dark:text-white/55">
                          Gelb markiert: neu oder geändert, bitte gegen die Fakten prüfen · Kosten: {formatEur(revisePreview.cost_eur)}
                        </span>
                      ) : busy === "revise" ? (
                        <span className="text-[11px] text-sbkm-ink-600 dark:text-white/55">Wird überarbeitet, das dauert bis zu einer Minute …</span>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {mode?.kind === "rerun" ? (
                  <div className="mb-3 grid gap-2">
                    <DtContentDictationField
                      className={textareaClass}
                      value={note}
                      onChange={setNote}
                      placeholder="Was soll anders werden? z. B. „Kürzer, ohne Zahlen, mehr auf Senioren eingehen.“"
                      ariaLabel="Anmerkung"
                      onSubmit={() => {
                        if (!note.trim() || busy) return;
                        void runStepAction(mode.action, "run", { note }, "Wird mit Anmerkung wiederholt");
                      }}
                    />
                    <div className="flex flex-wrap gap-2">
                      <DtPillButton
                        size="sm"
                        disabled={!note.trim() || Boolean(busy)}
                        onClick={() =>
                          void runStepAction(mode.action, "run", { note }, "Wird mit Anmerkung wiederholt")
                        }
                      >
                        {busy === "rerun_with_note" ? <Loader2 className="size-3.5 animate-spin" /> : null}
                        Anmerkung senden
                      </DtPillButton>
                      <DtPillButton size="sm" variant="ghost" onClick={() => setMode(null)}>
                        Abbrechen
                      </DtPillButton>
                    </div>
                  </div>
                ) : null}

                {!mode ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {actions.map((action, index) => {
                      const button = (
                        <DtPillButton
                          key={`${action.kind}-${action.step ?? ""}`}
                          size="sm"
                          variant={
                            action.kind === "approve"
                              ? "mint"
                              : RIGHT_ACTIONS.has(action.kind)
                                ? "ghost"
                                : "outline"
                          }
                          disabled={
                            Boolean(busy) ||
                            Boolean(action.disabled_reason) ||
                            (Boolean(jobId) && !["stop", "reset", "delete"].includes(action.kind))
                          }
                          onClick={() => onAction(action)}
                          className={cn(
                            // export / reset / delete sit on the right; the first of them takes the margin
                            RIGHT_ACTIONS.has(action.kind) &&
                              actions.findIndex((a) => RIGHT_ACTIONS.has(a.kind)) === index &&
                              "sm:ml-auto",
                            (action.kind === "reset" || action.kind === "delete") && "text-red-700 dark:text-red-300",
                          )}
                        >
                          {busy === action.kind ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden />
                          ) : action.kind === "export" ? (
                            <Download className="size-3.5" aria-hidden />
                          ) : action.kind === "export_txt" ? (
                            <FileText className="size-3.5" aria-hidden />
                          ) : null}
                          {action.kind === "approve" ? action.label : contentActionLabel(action.kind)}
                        </DtPillButton>
                      );
                      // A disabled button shows no tooltip: the reason sits on a wrapper.
                      return action.disabled_reason ? (
                        <span key={`${action.kind}-${action.step ?? ""}`} title={action.disabled_reason} className="inline-flex">
                          {button}
                        </span>
                      ) : (
                        button
                      );
                    })}
                  </div>
                ) : null}
              </footer>
            ) : null}
          </motion.aside>
        </motion.div>
      ) : null}
    </AnimatePresence>
    </>,
    document.body,
  );
}
