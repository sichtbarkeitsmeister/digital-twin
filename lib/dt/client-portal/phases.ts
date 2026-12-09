/**
 * Kundenbereich: project stages, the 8 phases and the date rules after go-live.
 * Pure helpers only (no DB, no React), covered by scripts/test-client-portal-phases.ts.
 *
 * Dates are ISO calendar dates ("YYYY-MM-DD", as Postgres `date` returns them) and are
 * compared as strings. "Today" is the calendar date in Germany, see `todayInGermany`.
 */

export const CLIENT_PORTAL_STAGES = ["onboarding", "webdesign", "live"] as const;
export type ClientPortalStage = (typeof CLIENT_PORTAL_STAGES)[number];

export const CLIENT_PORTAL_STAGE_LABELS: Record<ClientPortalStage, string> = {
  onboarding: "Onboarding",
  webdesign: "Webdesign",
  live: "Live",
};

/** One sentence for the phase card, per stage. */
export const CLIENT_PORTAL_STAGE_SENTENCES: Record<ClientPortalStage, string> = {
  onboarding:
    "Wir lernen Ihr Unternehmen kennen und sammeln alles, was wir für Ihre neue Website brauchen.",
  webdesign:
    "Wir gestalten Ihre neue Website und stimmen die Entwürfe mit Ihnen ab.",
  live:
    "Ihre Website ist online. Jetzt sorgen wir dafür, dass sie gefunden wird und Anfragen bringt.",
};

export function isClientPortalStage(value: unknown): value is ClientPortalStage {
  return typeof value === "string" && (CLIENT_PORTAL_STAGES as readonly string[]).includes(value);
}

export type ClientPortalPhase = {
  index: number;
  /** Short label under the progress bar. */
  label: string;
  /** Full title, e.g. on the phase card. */
  title: string;
  /** May be marked "nicht nötig" for a client. */
  optional?: boolean;
};

export const CLIENT_PORTAL_PHASES: readonly ClientPortalPhase[] = [
  { index: 0, label: "Onboarding", title: "Onboarding und Anbietergrundlagen" },
  { index: 1, label: "Struktur", title: "Workshop Websitestruktur" },
  { index: 2, label: "Zielkunden", title: "Workshop Zielkunden und Kernleistungen" },
  { index: 3, label: "Vertiefung", title: "Optionaler Vertiefungsworkshop", optional: true },
  { index: 4, label: "Webdesign", title: "Webdesign" },
  { index: 5, label: "Relaunch", title: "Relaunch-Workshop und Onlinegang" },
  { index: 6, label: "Erste 3 Monate", title: "Die ersten 3 Monate nach dem Onlinegang" },
  { index: 7, label: "Performance", title: "Performance-Workshop" },
];

export const CLIENT_PORTAL_PHASE_COUNT = CLIENT_PORTAL_PHASES.length;
export const MAX_PHASE_INDEX = CLIENT_PORTAL_PHASE_COUNT - 1;
/** Phase while today < go-live + 3 months. */
export const FIRST_MONTHS_PHASE_INDEX = 6;
/** Phase from go-live + 3 months on; the workshop then repeats every 3 months. */
export const PERFORMANCE_PHASE_INDEX = 7;
export const PERFORMANCE_INTERVAL_MONTHS = 3;

export function clampPhaseIndex(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(MAX_PHASE_INDEX, Math.max(0, Math.trunc(n)));
}

/** Sorted, unique, in range. Anything else is dropped. */
export function normalizeSkippedPhases(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<number>();
  for (const item of value) {
    const n =
      typeof item === "number"
        ? item
        : typeof item === "string" && item.trim() !== ""
          ? Number(item)
          : Number.NaN;
    if (Number.isInteger(n) && n >= 0 && n <= MAX_PHASE_INDEX) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Calendar dates
// ---------------------------------------------------------------------------

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

function parseIsoDate(value: string): { y: number; m: number; d: number } | null {
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && parseIsoDate(value) !== null;
}

/** Postgres may return "2027-01-15" or a timestamp-like string; keep the date part when valid. */
export function normalizeIsoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const head = value.trim().slice(0, 10);
  return isIsoDate(head) ? head : null;
}

/**
 * Adds calendar months; a day that does not exist in the target month becomes that month's
 * last day (31 Jan + 1 month = 28/29 Feb).
 */
export function addMonthsIso(iso: string, months: number): string {
  const parsed = parseIsoDate(iso);
  if (!parsed) throw new Error(`Ungültiges Datum: ${iso}`);
  const zeroBased = parsed.m - 1 + months;
  const y = parsed.y + Math.floor(zeroBased / 12);
  const m = (((zeroBased % 12) + 12) % 12) + 1;
  const d = Math.min(parsed.d, daysInMonth(y, m));
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/** Today's calendar date in Germany as "YYYY-MM-DD". */
export function todayInGermany(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function isoToUtcDate(iso: string): Date {
  const parsed = parseIsoDate(iso);
  if (!parsed) throw new Error(`Ungültiges Datum: ${iso}`);
  return new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d));
}

/** "15. Januar 2027" */
export function formatGermanDateLong(iso: string): string {
  return new Intl.DateTimeFormat("de-DE", { dateStyle: "long", timeZone: "UTC" }).format(
    isoToUtcDate(iso),
  );
}

/** "15.01.2027" */
export function formatGermanDateShort(iso: string): string {
  return new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "UTC" }).format(
    isoToUtcDate(iso),
  );
}

/** "April 2027" */
export function formatGermanMonthYear(iso: string): string {
  return new Intl.DateTimeFormat("de-DE", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(isoToUtcDate(iso));
}

// ---------------------------------------------------------------------------
// After go-live
// ---------------------------------------------------------------------------

/**
 * Month 1, 2 or 3 of the first three months after go-live, or null before go-live and from
 * go-live + 3 months on. Month n runs from go-live + (n-1) months up to the day before
 * go-live + n months.
 */
export function monthsSinceGoLive(goLive: string, today: string): 1 | 2 | 3 | null {
  if (!isIsoDate(goLive) || !isIsoDate(today)) return null;
  if (today < goLive) return null;
  for (const month of [1, 2, 3] as const) {
    if (today < addMonthsIso(goLive, month)) return month;
  }
  return null;
}

/**
 * The next Performance-Workshop: go-live + 3 months, then every 3 months. Counted from the
 * go-live date each time, so month-end dates do not drift. A workshop due today is "next".
 */
export function nextPerformanceWorkshop(goLive: string, today: string): string | null {
  if (!isIsoDate(goLive) || !isIsoDate(today)) return null;
  for (let k = 1; k < 10_000; k += 1) {
    const due = addMonthsIso(goLive, PERFORMANCE_INTERVAL_MONTHS * k);
    if (due >= today) return due;
  }
  return null;
}

export type FirstMonthSegment = {
  month: 1 | 2 | 3;
  /** First day of this month after go-live. */
  start: string;
  /** First day after this month (= start of the next). */
  end: string;
  status: "done" | "current" | "upcoming";
};

/** The three segments "Monat 1 / 2 / 3" for the phase card. */
export function firstThreeMonths(goLive: string, today: string): FirstMonthSegment[] {
  if (!isIsoDate(goLive) || !isIsoDate(today)) return [];
  return ([1, 2, 3] as const).map((month) => {
    const start = addMonthsIso(goLive, month - 1);
    const end = addMonthsIso(goLive, month);
    const status: FirstMonthSegment["status"] =
      today >= end ? "done" : today >= start ? "current" : "upcoming";
    return { month, start, end, status };
  });
}

// ---------------------------------------------------------------------------
// Current phase and progress
// ---------------------------------------------------------------------------

export type PhaseInput = {
  stage: ClientPortalStage;
  phaseIndex: number;
  goLiveDate: string | null;
};

/**
 * Onboarding and Webdesign: the phase our team set in the admin panel.
 * Live: phase 6 until go-live + 3 months, phase 7 from then on. Without a go-live date the
 * admin's phase counts, but never below 6.
 */
export function currentPhaseIndex(input: PhaseInput, today: string): number {
  const set = clampPhaseIndex(input.phaseIndex);
  if (input.stage !== "live") return set;
  if (!input.goLiveDate || !isIsoDate(input.goLiveDate)) {
    return Math.max(set, FIRST_MONTHS_PHASE_INDEX);
  }
  return today < addMonthsIso(input.goLiveDate, 3) ? FIRST_MONTHS_PHASE_INDEX : PERFORMANCE_PHASE_INDEX;
}

export type PhaseProgressStatus = "done" | "current" | "upcoming" | "skipped";

export type PhaseProgressItem = ClientPortalPhase & { status: PhaseProgressStatus };

/** Status of all 8 phases. The current phase wins over a "skipped" mark. */
export function phaseProgress(currentIndex: number, skippedPhases: readonly number[]): PhaseProgressItem[] {
  const current = clampPhaseIndex(currentIndex);
  const skipped = new Set(normalizeSkippedPhases(skippedPhases));
  return CLIENT_PORTAL_PHASES.map((phase) => {
    let status: PhaseProgressStatus;
    if (phase.index === current) status = "current";
    else if (skipped.has(phase.index)) status = "skipped";
    else if (phase.index < current) status = "done";
    else status = "upcoming";
    return { ...phase, status };
  });
}

export type StagePill = {
  label: string;
  tone: "done" | "current" | "upcoming";
};

/** The row of status pills on the Übersicht. */
export function stagePills(input: PhaseInput, today: string): StagePill[] {
  const goLive = input.goLiveDate && isIsoDate(input.goLiveDate) ? input.goLiveDate : null;

  if (input.stage === "onboarding") {
    return [
      { label: "Onboarding läuft", tone: "current" },
      { label: "Webdesign folgt", tone: "upcoming" },
      { label: "Ergebnisse ab dem Onlinegang", tone: "upcoming" },
    ];
  }

  if (input.stage === "webdesign") {
    return [
      { label: "Onboarding abgeschlossen", tone: "done" },
      { label: "Webdesign läuft", tone: "current" },
      goLive && goLive >= today
        ? { label: `Onlinegang geplant am ${formatGermanDateShort(goLive)}`, tone: "upcoming" }
        : { label: "Ergebnisse ab dem Onlinegang", tone: "upcoming" },
    ];
  }

  const pills: StagePill[] = [
    {
      label: goLive ? `Online seit ${formatGermanDateShort(goLive)}` : "Ihre Website ist online",
      tone: "done",
    },
  ];
  if (!goLive) return pills;

  const month = monthsSinceGoLive(goLive, today);
  if (month) {
    pills.push({ label: `Monat ${month} von 3 nach dem Onlinegang`, tone: "current" });
  } else if (today >= goLive) {
    pills.push({ label: "Performance-Phase", tone: "current" });
  }
  const next = nextPerformanceWorkshop(goLive, today);
  if (next) {
    pills.push({
      label: `Nächster Performance-Workshop: ${formatGermanMonthYear(next)}`,
      tone: "upcoming",
    });
  }
  return pills;
}
