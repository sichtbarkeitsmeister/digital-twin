/**
 * Kundenbereich › Ergebnisse: four key numbers, always "today vs. the start value at project
 * start", never vs. the previous month. Pure helpers (no DB, no React), covered by
 * scripts/test-client-portal-results.ts. The loader is ./load-results.ts.
 *
 * Data (only these):
 * - dt_seo_monthly_stats: total_clicks, rankings_top10, rankings_top3 of the latest month.
 *   Never visibility_index, impressions or ai_clicks.
 * - dt_seo_url_index_status: URLs whose latest URL inspection says indexed.
 * - dt_client_portal.baseline_month / baseline: the start values, saved once in the admin panel.
 */
import { z } from "zod";

import { addMonthsIso, formatGermanMonthYear, isIsoDate } from "@/lib/dt/client-portal/phases";
import { derivePageIndexStatus } from "@/lib/dt/seo/gsc-pages";

export const CLIENT_PORTAL_BASELINE_MIGRATION_FILE =
  "database/migrations/20261212_dt_client_portal_baseline.sql";

/** Shown instead of the numbers while stage is not "live". */
export const RESULTS_LOCKED_TEXT =
  "Ihre Ergebnisse sehen Sie hier ab dem Onlinegang. Dann zeigen wir Ihnen, was sich seit Beginn unserer Zusammenarbeit getan hat. Bis dahin bleibt Ihre bisherige Website wie gewohnt online.";

/** Shown while the organisation has no dt_seo_monthly_stats row yet. */
export const RESULTS_EMPTY_TEXT = "Die ersten Zahlen erscheinen hier nach dem ersten vollen Monat.";

/** Admin "Quelle: …" badges (SourceBadge adds the "Quelle:" prefix). */
export const RESULTS_SOURCE_TEXT =
  "Search Console über n8n (dt_seo_monthly_stats) · Ausgangswert einmal beim Projektstart gespeichert · Seiten bei Google: letzte URL-Prüfung je Seite (dt_seo_url_index_status)";
export const RESULTS_LATER_SOURCES_TEXT =
  "Später, sobald es Datenquellen gibt: Nennungen in KI-Antworten (nur als Anzahl), Anfragen über die Website, Google-Bewertungen";

/** The empty value in tiles and the chart. */
export const NO_VALUE = "–";

// ---------------------------------------------------------------------------
// Metrics and start values
// ---------------------------------------------------------------------------

/** Keys of `dt_client_portal.baseline`, in display order. */
export const RESULT_METRIC_KEYS = ["visitors", "keywords_page1", "keywords_top3", "indexed_pages"] as const;
export type ResultMetricKey = (typeof RESULT_METRIC_KEYS)[number];

export type ResultDeltaKind = "percent" | "absolute";

export const RESULT_METRICS: Record<ResultMetricKey, { label: string; delta: ResultDeltaKind }> = {
  visitors: { label: "Besucher über Google pro Monat", delta: "percent" },
  // Non-breaking space: "Seite 1" and "Top 3" never split across lines in narrow tiles.
  keywords_page1: { label: "Suchbegriffe auf Seite 1", delta: "absolute" },
  keywords_top3: { label: "Suchbegriffe in den Top 3", delta: "absolute" },
  indexed_pages: { label: "Seiten bei Google erfasst", delta: "absolute" },
};

/** Start values; null = not known (shown as "–", no delta). */
export type ClientPortalBaseline = Record<ResultMetricKey, number | null>;

export function emptyBaseline(): ClientPortalBaseline {
  return { visitors: null, keywords_page1: null, keywords_top3: null, indexed_pages: null };
}

/** A whole, non-negative number, else null. */
function toCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

/** The `baseline` jsonb: each key a number or null; anything else counts as missing. */
export function parseBaseline(value: unknown): ClientPortalBaseline {
  const out = emptyBaseline();
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  const record = value as Record<string, unknown>;
  for (const key of RESULT_METRIC_KEYS) out[key] = toCount(record[key]);
  return out;
}

// ---------------------------------------------------------------------------
// Months ("YYYY-MM-01")
// ---------------------------------------------------------------------------

const MONTH_PREFIX = /^(\d{4})-(\d{2})/;

/** "2026-03", "2026-03-15" or a timestamp → "2026-03-01"; anything else → null. */
export function monthStart(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = MONTH_PREFIX.exec(value.trim());
  if (!match) return null;
  const iso = `${match[1]}-${match[2]}-01`;
  return isIsoDate(iso) ? iso : null;
}

/** Every month start from `from` to `to`, both included; empty when `from` > `to`. */
export function monthRange(from: string, to: string, max = 240): string[] {
  const start = monthStart(from);
  const end = monthStart(to);
  if (!start || !end || start > end) return [];
  const out: string[] = [];
  for (let month = start; month <= end && out.length < max; month = addMonthsIso(month, 1)) {
    out.push(month);
  }
  return out;
}

/** Fixed list: ICU versions disagree ("Mär" vs. "März"), the axis should not. */
const SHORT_MONTHS = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."];

/** "Jan.", "März", "Sept." */
export function formatGermanMonthShort(month: string): string {
  return SHORT_MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
}

// ---------------------------------------------------------------------------
// Rows from the database
// ---------------------------------------------------------------------------

/** One dt_seo_monthly_stats row, only the columns the Kundenbereich may show. */
export type ResultStatsMonth = {
  /** "YYYY-MM-01" */
  month: string;
  visitors: number;
  keywordsPage1: number;
  keywordsTop3: number;
};

/** The select for dt_seo_monthly_stats: no visibility_index, impressions or ai_clicks. */
export const RESULTS_STATS_SELECT = "period_month,total_clicks,rankings_top10,rankings_top3";

export function statsMonthFromRow(row: Record<string, unknown>): ResultStatsMonth | null {
  const month = monthStart(row.period_month);
  if (!month) return null;
  const count = (value: unknown) => toCount(typeof value === "string" ? Number(value) : value) ?? 0;
  return {
    month,
    visitors: count(row.total_clicks),
    keywordsPage1: count(row.rankings_top10),
    keywordsTop3: count(row.rankings_top3),
  };
}

/** Oldest first, one entry per month (the later row wins on duplicates). */
export function sortStatsMonths(months: readonly ResultStatsMonth[]): ResultStatsMonth[] {
  const byMonth = new Map<string, ResultStatsMonth>();
  for (const item of months) byMonth.set(item.month, item);
  return [...byMonth.values()].sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
}

export type IndexInspectionRow = {
  url: string | null;
  verdict: string | null;
  coverage_state: string | null;
};

/**
 * The same rule as SEO › Crawl ("Indexiert"): an inspection whose coverage state says indexed,
 * or whose verdict is PASS. Without inspection data a URL does not count.
 */
export function isIndexedInspection(row: Pick<IndexInspectionRow, "verdict" | "coverage_state">): boolean {
  return (
    derivePageIndexStatus({
      gscSynced: false,
      inGsc: false,
      inspectionCoverage: row.coverage_state,
      inspectionVerdict: row.verdict,
    }) === "indexed"
  );
}

/**
 * "Seiten bei Google erfasst": distinct URLs whose latest inspection says indexed.
 * dt_seo_url_index_status keeps one row per URL (the latest inspection).
 */
export function countIndexedUrls(rows: readonly IndexInspectionRow[]): number {
  const urls = new Set<string>();
  for (const row of rows) {
    const url = row.url?.trim();
    if (url && isIndexedInspection(row)) urls.add(url);
  }
  return urls.size;
}

/**
 * PostgREST pre-filter for the indexed count: every row the rule above can count has "pass" in
 * the verdict or "indexed" in the coverage state. The rule itself then runs in code.
 */
export const INDEXED_CANDIDATE_FILTER = "verdict.ilike.*pass*,coverage_state.ilike.*indexed*";

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const COUNT_FORMAT = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 });
const MINUS = "−";
const NBSP = " ";

/** 12345 → "12.345"; null → "–". */
export function formatCount(value: number | null): string {
  return value === null ? NO_VALUE : COUNT_FORMAT.format(value);
}

export type ResultDelta = { text: string; tone: "up" | "down" | "flat" };

/**
 * Change from the start value to today. Percent (rounded) for visitors, absolute for counts.
 * Negative with "−" (U+2212), no change "±0". A percent change from 0 is not defined, so it falls
 * back to the absolute change. Null when either value is unknown.
 */
export function formatResultDelta(
  kind: ResultDeltaKind,
  start: number | null,
  current: number | null,
): ResultDelta | null {
  if (start === null || current === null) return null;
  const percent = kind === "percent" && start > 0;
  const change = percent ? Math.round(((current - start) / start) * 100) : Math.round(current - start);
  const suffix = percent ? `${NBSP}%` : "";
  if (change === 0) return { text: `±0${suffix}`, tone: "flat" };
  const sign = change > 0 ? "+" : MINUS;
  return { text: `${sign}${COUNT_FORMAT.format(Math.abs(change))}${suffix}`, tone: change > 0 ? "up" : "down" };
}

// ---------------------------------------------------------------------------
// The view model
// ---------------------------------------------------------------------------

export type ResultMetric = {
  key: ResultMetricKey;
  label: string;
  current: number | null;
  start: number | null;
  currentText: string;
  startText: string;
  delta: ResultDelta | null;
};

export type ResultSeriesPoint = {
  /** "YYYY-MM-01" */
  month: string;
  /** "Jan." */
  monthShort: string;
  /** "2027" */
  year: string;
  /** True for the first point and every January, so the axis names the year once per year. */
  showYear: boolean;
  /** "Januar 2027" */
  monthLong: string;
  value: number | null;
  /** In or after the month of go-live (indigo); earlier months are grey. */
  afterGoLive: boolean;
};

export type ClientPortalResults = {
  /** False while dt_seo_monthly_stats has no row for this organisation: empty state. */
  hasStats: boolean;
  baselineMonth: string | null;
  latestMonth: string | null;
  goLiveDate: string | null;
  metrics: ResultMetric[];
  /** total_clicks per month, from the start month to the latest month. */
  series: ResultSeriesPoint[];
};

/** Keep the chart readable: at most the last 60 months. */
export const MAX_SERIES_MONTHS = 60;

export function buildClientPortalResults(input: {
  months: readonly ResultStatsMonth[];
  baselineMonth: string | null;
  baseline: ClientPortalBaseline;
  /** Current indexed count; null when no URL inspection exists yet. */
  indexedPages: number | null;
  goLiveDate: string | null;
}): ClientPortalResults {
  const months = sortStatsMonths(input.months);
  const latest = months.at(-1) ?? null;
  const baselineMonth = monthStart(input.baselineMonth);
  const goLiveDate = input.goLiveDate && isIsoDate(input.goLiveDate) ? input.goLiveDate : null;

  const current: ClientPortalBaseline = {
    visitors: latest?.visitors ?? null,
    keywords_page1: latest?.keywordsPage1 ?? null,
    keywords_top3: latest?.keywordsTop3 ?? null,
    indexed_pages: input.indexedPages === null ? null : toCount(input.indexedPages),
  };

  const metrics = RESULT_METRIC_KEYS.map((key): ResultMetric => {
    const start = input.baseline[key];
    return {
      key,
      label: RESULT_METRICS[key].label,
      current: current[key],
      start,
      currentText: formatCount(current[key]),
      startText: formatCount(start),
      delta: formatResultDelta(RESULT_METRICS[key].delta, start, current[key]),
    };
  });

  return {
    hasStats: latest !== null,
    baselineMonth,
    latestMonth: latest?.month ?? null,
    goLiveDate,
    metrics,
    series: latest ? buildVisitorsSeries(months, baselineMonth, input.baseline.visitors, goLiveDate) : [],
  };
}

/**
 * From the start month (else the first month with data) to the latest month. Months without a
 * row stay empty; the start month without a row shows the saved start value instead.
 */
function buildVisitorsSeries(
  months: readonly ResultStatsMonth[],
  baselineMonth: string | null,
  baselineVisitors: number | null,
  goLiveDate: string | null,
): ResultSeriesPoint[] {
  const first = months[0]!.month;
  const last = months.at(-1)!.month;
  const from = baselineMonth && baselineMonth <= last ? baselineMonth : first;
  const range = monthRange(from, last).slice(-MAX_SERIES_MONTHS);
  const byMonth = new Map(months.map((item) => [item.month, item.visitors]));
  const goLiveMonth = goLiveDate ? monthStart(goLiveDate) : null;

  return range.map((month, index) => {
    const value =
      byMonth.get(month) ?? (month === baselineMonth && baselineVisitors !== null ? baselineVisitors : null);
    return {
      month,
      monthShort: formatGermanMonthShort(month),
      year: month.slice(0, 4),
      showYear: index === 0 || month.slice(5, 7) === "01",
      monthLong: formatGermanMonthYear(month),
      value,
      afterGoLive: goLiveMonth ? month >= goLiveMonth : true,
    };
  });
}

/** "Ausgangswert März 2026 · Stand Mai 2027" */
export function resultsPeriodText(results: Pick<ClientPortalResults, "baselineMonth" | "latestMonth">): string {
  const start = results.baselineMonth
    ? `Ausgangswert ${formatGermanMonthYear(results.baselineMonth)}`
    : "Ausgangswert noch nicht hinterlegt";
  return results.latestMonth ? `${start} · Stand ${formatGermanMonthYear(results.latestMonth)}` : start;
}

/** Intro sentence on the Ergebnisse tab. */
export function resultsComparisonText(baselineMonth: string | null): string {
  const start = monthStart(baselineMonth);
  return start
    ? `Wir vergleichen immer mit dem Stand zum Start im ${formatGermanMonthYear(start)}, nicht mit dem Vormonat.`
    : "Wir vergleichen immer mit dem Stand zum Start der Zusammenarbeit, nicht mit dem Vormonat.";
}

/** Accessible name of the chart: every month with its value. */
export function visitorsChartLabel(series: readonly ResultSeriesPoint[]): string {
  const values = series.map(
    (point) => `${point.monthLong}: ${point.value === null ? "keine Daten" : formatCount(point.value)}`,
  );
  return `Besucher über Google pro Monat. ${values.join(", ")}.`;
}

// ---------------------------------------------------------------------------
// Admin: "Ausgangswert"
// ---------------------------------------------------------------------------

/** "Aus Monatsdaten übernehmen": the month's stats plus today's indexed count. */
export function baselineFromStatsMonth(
  months: readonly ResultStatsMonth[],
  month: string,
  indexedPages: number | null,
): ClientPortalBaseline | null {
  const key = monthStart(month);
  const row = key ? months.find((item) => item.month === key) : undefined;
  if (!row) return null;
  return {
    visitors: row.visitors,
    keywords_page1: row.keywordsPage1,
    keywords_top3: row.keywordsTop3,
    indexed_pages: indexedPages,
  };
}

export type BaselineMonthOption = { value: string; label: string; hasStats: boolean };

/**
 * Months the admin may pick, newest first: from 24 months before the earliest known month up to
 * the later of this month and the latest stats month. Covers clients whose stats start later.
 */
export function baselineMonthOptions(input: {
  months: readonly ResultStatsMonth[];
  baselineMonth: string | null;
  today: string;
}): BaselineMonthOption[] {
  const sorted = sortStatsMonths(input.months);
  const thisMonth = monthStart(input.today);
  if (!thisMonth) return [];
  const saved = monthStart(input.baselineMonth);
  const known = [thisMonth, saved, sorted[0]?.month, sorted.at(-1)?.month].filter(
    (month): month is string => Boolean(month),
  );
  const earliest = known.reduce((a, b) => (a < b ? a : b));
  const latest = known.reduce((a, b) => (a > b ? a : b));
  const withStats = new Set(sorted.map((item) => item.month));
  return monthRange(addMonthsIso(earliest, -24), latest)
    .reverse()
    .map((value) => ({
      value,
      label: `${formatGermanMonthYear(value)}${withStats.has(value) ? " · Monatsdaten" : ""}`,
      hasStats: withStats.has(value),
    }));
}

/** Pre-selected month: the saved one, else the earliest stats month, else this month. */
export function defaultBaselineMonth(input: {
  months: readonly ResultStatsMonth[];
  baselineMonth: string | null;
  today: string;
}): string | null {
  return monthStart(input.baselineMonth) ?? sortStatsMonths(input.months)[0]?.month ?? monthStart(input.today);
}

const baselineCount = z
  .number({ error: "Bitte ganze Zahlen ab 0 eintragen." })
  .int("Bitte ganze Zahlen ab 0 eintragen.")
  .min(0, "Bitte ganze Zahlen ab 0 eintragen.")
  .max(1_000_000_000, "Die Zahl ist zu groß.")
  .nullable();

/** What the admin form sends. */
export const clientPortalBaselineInputSchema = z.object({
  baselineMonth: z
    .string()
    .refine((value) => monthStart(value) === value, "Bitte einen Monat für den Ausgangswert wählen."),
  baseline: z.object({
    visitors: baselineCount,
    keywords_page1: baselineCount,
    keywords_top3: baselineCount,
    indexed_pages: baselineCount,
  }),
});

export type ClientPortalBaselineInput = z.infer<typeof clientPortalBaselineInputSchema>;

/** Columns to write: every key present, null when empty. */
export function baselineRowFromInput(input: ClientPortalBaselineInput): {
  baseline_month: string;
  baseline: ClientPortalBaseline;
} {
  const baseline = emptyBaseline();
  for (const key of RESULT_METRIC_KEYS) baseline[key] = toCount(input.baseline[key]);
  return { baseline_month: input.baselineMonth, baseline };
}

/** A form field: "" → null, digits → number, anything else → "invalid". */
export function parseBaselineField(text: string): number | null | "invalid" {
  const value = text.trim();
  if (value === "") return null;
  if (!/^\d+$/.test(value)) return "invalid";
  return Number(value);
}

/**
 * True when the columns of 20261212_dt_client_portal_baseline.sql are missing: Postgres 42703
 * (undefined column) or PostgREST's schema-cache miss.
 */
export function isMissingBaselineColumns(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  if (!/baseline/.test(message)) return false;
  return error.code === "42703" || error.code === "PGRST204" || /does not exist|could not find/i.test(message);
}
