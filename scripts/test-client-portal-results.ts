/**
 * Kundenbereich › Ergebnisse: start values, deltas, indexed count, monthly series, admin helpers.
 * Run: npx tsx scripts/test-client-portal-results.ts
 */
import assert from "node:assert/strict";

import {
  NO_VALUE,
  RESULTS_STATS_SELECT,
  baselineFromStatsMonth,
  baselineMonthOptions,
  baselineRowFromInput,
  buildClientPortalResults,
  clientPortalBaselineInputSchema,
  countIndexedUrls,
  defaultBaselineMonth,
  emptyBaseline,
  formatCount,
  formatResultDelta,
  isIndexedInspection,
  isMissingBaselineColumns,
  monthRange,
  monthStart,
  parseBaseline,
  parseBaselineField,
  resultsComparisonText,
  resultsPeriodText,
  statsMonthFromRow,
  visitorsChartLabel,
  type ResultStatsMonth,
} from "../lib/dt/client-portal/results";

const MINUS = "−";
const NBSP = " ";

// --- Start values (jsonb) ----------------------------------------------------

assert.deepEqual(parseBaseline(null), emptyBaseline());
assert.deepEqual(parseBaseline([]), emptyBaseline());
assert.deepEqual(parseBaseline({}), emptyBaseline(), "missing keys are null");
assert.deepEqual(
  parseBaseline({ visitors: 180, keywords_page1: 12, keywords_top3: null, indexed_pages: "40", extra: 1 }),
  { visitors: 180, keywords_page1: 12, keywords_top3: null, indexed_pages: null },
  "only numbers count",
);
assert.deepEqual(parseBaseline({ visitors: -3, keywords_page1: 4.6, keywords_top3: Number.NaN }), {
  visitors: null,
  keywords_page1: 5,
  keywords_top3: null,
  indexed_pages: null,
});

// --- Months --------------------------------------------------------------------

assert.equal(monthStart("2026-03-15"), "2026-03-01");
assert.equal(monthStart("2026-03"), "2026-03-01");
assert.equal(monthStart("2026-03-01T00:00:00+00:00"), "2026-03-01");
assert.equal(monthStart("2026-13-01"), null);
assert.equal(monthStart(null), null);
assert.deepEqual(monthRange("2026-11-01", "2027-02-01"), ["2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
assert.deepEqual(monthRange("2027-02-01", "2026-11-01"), []);

// --- Rows ------------------------------------------------------------------------

assert.equal(RESULTS_STATS_SELECT, "period_month,total_clicks,rankings_top10,rankings_top3");
assert.ok(!/visibility_index|impressions|ai_clicks/.test(RESULTS_STATS_SELECT), "never load the hidden columns");
assert.deepEqual(
  statsMonthFromRow({ period_month: "2026-03-01", total_clicks: 180, rankings_top10: 12, rankings_top3: 3, visibility_index: 1.2 }),
  { month: "2026-03-01", visitors: 180, keywordsPage1: 12, keywordsTop3: 3 },
);
assert.equal(statsMonthFromRow({ period_month: "kaputt", total_clicks: 1 }), null);

// --- Indexed pages: same rule as SEO › Crawl -----------------------------------

assert.equal(isIndexedInspection({ verdict: "PASS", coverage_state: null }), true);
assert.equal(isIndexedInspection({ verdict: " pass ", coverage_state: null }), true);
assert.equal(isIndexedInspection({ verdict: null, coverage_state: "Submitted and indexed" }), true);
assert.equal(isIndexedInspection({ verdict: null, coverage_state: "Indexed, not submitted in sitemap" }), true);
assert.equal(isIndexedInspection({ verdict: "NEUTRAL", coverage_state: "Crawled - currently not indexed" }), false);
assert.equal(isIndexedInspection({ verdict: "FAIL", coverage_state: "Page with redirect" }), false);
assert.equal(isIndexedInspection({ verdict: null, coverage_state: null }), false);
assert.equal(
  countIndexedUrls([
    { url: "https://example.de/", verdict: "PASS", coverage_state: "Submitted and indexed" },
    { url: "https://example.de/leistungen", verdict: "PASS", coverage_state: null },
    { url: "https://example.de/leistungen", verdict: "PASS", coverage_state: null },
    { url: "https://example.de/alt", verdict: "NEUTRAL", coverage_state: "Discovered - currently not indexed" },
    { url: " ", verdict: "PASS", coverage_state: null },
    { url: null, verdict: "PASS", coverage_state: null },
  ]),
  2,
  "distinct URLs, only indexed ones",
);
assert.equal(countIndexedUrls([]), 0);

// --- Formatting and deltas -------------------------------------------------------

assert.equal(formatCount(null), NO_VALUE);
assert.equal(formatCount(12345), "12.345");
assert.deepEqual(formatResultDelta("percent", 180, 310), { text: `+72${NBSP}%`, tone: "up" });
assert.deepEqual(formatResultDelta("percent", 200, 150), { text: `${MINUS}25${NBSP}%`, tone: "down" });
assert.deepEqual(formatResultDelta("percent", 300, 301), { text: `±0${NBSP}%`, tone: "flat" }, "rounds to 0");
assert.deepEqual(formatResultDelta("percent", 100, 99.6), { text: `±0${NBSP}%`, tone: "flat" }, "no −0");
assert.deepEqual(formatResultDelta("percent", 10, 2500), { text: `+24.900${NBSP}%`, tone: "up" });
assert.deepEqual(formatResultDelta("percent", 0, 120), { text: "+120", tone: "up" }, "from 0: absolute");
assert.deepEqual(formatResultDelta("absolute", 12, 18), { text: "+6", tone: "up" });
assert.deepEqual(formatResultDelta("absolute", 18, 12), { text: `${MINUS}6`, tone: "down" });
assert.deepEqual(formatResultDelta("absolute", 5, 5), { text: "±0", tone: "flat" });
assert.equal(formatResultDelta("absolute", null, 5), null, "no start value: no delta");
assert.equal(formatResultDelta("absolute", 5, null), null, "no current value: no delta");

// --- The view model ----------------------------------------------------------------

const months: ResultStatsMonth[] = [
  { month: "2026-05-01", visitors: 250, keywordsPage1: 15, keywordsTop3: 4 },
  { month: "2026-03-01", visitors: 180, keywordsPage1: 12, keywordsTop3: 3 },
  { month: "2026-06-01", visitors: 310, keywordsPage1: 18, keywordsTop3: 6 },
  { month: "2026-04-01", visitors: 170, keywordsPage1: 11, keywordsTop3: 3 },
];
const baseline = { visitors: 180, keywords_page1: 12, keywords_top3: 3, indexed_pages: null };

const results = buildClientPortalResults({
  months,
  baselineMonth: "2026-03-01",
  baseline,
  indexedPages: 41,
  goLiveDate: "2026-05-12",
});
assert.equal(results.hasStats, true);
assert.equal(results.latestMonth, "2026-06-01", "current = latest period_month");
assert.deepEqual(
  results.metrics.map((m) => [m.key, m.currentText, m.startText, m.delta?.text ?? null]),
  [
    ["visitors", "310", "180", `+72${NBSP}%`],
    ["keywords_page1", "18", "12", "+6"],
    ["keywords_top3", "6", "3", "+3"],
    ["indexed_pages", "41", NO_VALUE, null],
  ],
);
assert.deepEqual(
  results.metrics.map((m) => m.label),
  [
    "Besucher über Google pro Monat",
    `Suchbegriffe auf Seite${NBSP}1`,
    `Suchbegriffe in den Top${NBSP}3`,
    "Seiten bei Google erfasst",
  ],
);
assert.deepEqual(
  results.series.map((p) => [p.month, p.value, p.afterGoLive]),
  [
    ["2026-03-01", 180, false],
    ["2026-04-01", 170, false],
    ["2026-05-01", 250, true],
    ["2026-06-01", 310, true],
  ],
  "from the start month, indigo from the go-live month on",
);
assert.deepEqual(
  results.series.map((p) => [p.monthShort, p.showYear, p.monthLong]),
  [
    ["März", true, "März 2026"],
    ["Apr.", false, "April 2026"],
    ["Mai", false, "Mai 2026"],
    ["Juni", false, "Juni 2026"],
  ],
);
assert.equal(resultsPeriodText(results), "Ausgangswert März 2026 · Stand Juni 2026");
assert.equal(
  resultsComparisonText(results.baselineMonth),
  "Wir vergleichen immer mit dem Stand zum Start im März 2026, nicht mit dem Vormonat.",
);
assert.equal(
  visitorsChartLabel(results.series),
  "Besucher über Google pro Monat. März 2026: 180, April 2026: 170, Mai 2026: 250, Juni 2026: 310.",
);

// No start values at all: "–", no delta, series from the first month with data.
const noBaseline = buildClientPortalResults({
  months,
  baselineMonth: null,
  baseline: parseBaseline({}),
  indexedPages: null,
  goLiveDate: null,
});
assert.deepEqual(
  noBaseline.metrics.map((m) => [m.currentText, m.startText, m.delta]),
  [
    ["310", NO_VALUE, null],
    ["18", NO_VALUE, null],
    ["6", NO_VALUE, null],
    [NO_VALUE, NO_VALUE, null],
  ],
);
assert.equal(noBaseline.series[0]?.month, "2026-03-01");
assert.ok(noBaseline.series.every((p) => p.afterGoLive), "no go-live date: all indigo");
assert.equal(resultsPeriodText(noBaseline), "Ausgangswert noch nicht hinterlegt · Stand Juni 2026");
assert.equal(
  resultsComparisonText(null),
  "Wir vergleichen immer mit dem Stand zum Start der Zusammenarbeit, nicht mit dem Vormonat.",
);

// Stats start later than the start month: gap months stay empty, the start month shows the saved value.
const later = buildClientPortalResults({
  months: [
    { month: "2026-12-01", visitors: 90, keywordsPage1: 4, keywordsTop3: 1 },
    { month: "2027-01-01", visitors: 140, keywordsPage1: 7, keywordsTop3: 2 },
  ],
  baselineMonth: "2026-10-01",
  baseline: { visitors: 60, keywords_page1: 2, keywords_top3: 0, indexed_pages: 10 },
  indexedPages: 25,
  goLiveDate: "2026-12-01",
});
assert.deepEqual(
  later.series.map((p) => [p.month, p.value, p.afterGoLive, p.showYear]),
  [
    ["2026-10-01", 60, false, true],
    ["2026-11-01", null, false, false],
    ["2026-12-01", 90, true, false],
    ["2027-01-01", 140, true, true],
  ],
);
assert.deepEqual(
  later.metrics.map((m) => m.delta?.text ?? null),
  [`+133${NBSP}%`, "+5", "+2", "+15"],
);
assert.match(visitorsChartLabel(later.series), /November 2026: keine Daten/);

// Start month after the latest data: series falls back to the first month with data.
const future = buildClientPortalResults({
  months,
  baselineMonth: "2027-01-01",
  baseline,
  indexedPages: 0,
  goLiveDate: "2026-05-12",
});
assert.equal(future.series[0]?.month, "2026-03-01");
assert.equal(future.metrics[3]?.currentText, "0", "inspections exist but none indexed: 0, not –");

// No stats yet: empty state.
const empty = buildClientPortalResults({
  months: [],
  baselineMonth: "2026-03-01",
  baseline,
  indexedPages: 12,
  goLiveDate: "2026-05-12",
});
assert.equal(empty.hasStats, false);
assert.deepEqual(empty.series, []);
assert.equal(empty.latestMonth, null);

// Long collaborations: the chart keeps the last 60 months.
const many: ResultStatsMonth[] = monthRange("2020-01-01", "2026-12-01").map((month, i) => ({
  month,
  visitors: i,
  keywordsPage1: 0,
  keywordsTop3: 0,
}));
const capped = buildClientPortalResults({
  months: many,
  baselineMonth: "2020-01-01",
  baseline,
  indexedPages: null,
  goLiveDate: null,
});
assert.equal(capped.series.length, 60);
assert.equal(capped.series.at(-1)?.month, "2026-12-01");
assert.equal(capped.series[0]?.showYear, true, "first visible month names its year");

// --- Admin: "Ausgangswert" -----------------------------------------------------------

assert.deepEqual(baselineFromStatsMonth(months, "2026-04-01", 33), {
  visitors: 170,
  keywords_page1: 11,
  keywords_top3: 3,
  indexed_pages: 33,
});
assert.deepEqual(baselineFromStatsMonth(months, "2026-04", null)?.indexed_pages, null);
assert.equal(baselineFromStatsMonth(months, "2025-01-01", 33), null, "no stats for that month");

assert.equal(defaultBaselineMonth({ months, baselineMonth: null, today: "2026-12-09" }), "2026-03-01", "earliest stats month");
assert.equal(defaultBaselineMonth({ months, baselineMonth: "2026-01-01", today: "2026-12-09" }), "2026-01-01", "saved month");
assert.equal(defaultBaselineMonth({ months: [], baselineMonth: null, today: "2026-12-09" }), "2026-12-01", "this month");

const options = baselineMonthOptions({ months, baselineMonth: null, today: "2026-12-09" });
assert.equal(options[0]?.value, "2026-12-01", "newest first");
assert.equal(options.at(-1)?.value, "2024-03-01", "24 months before the earliest stats month");
assert.deepEqual(
  options.find((o) => o.value === "2026-03-01"),
  { value: "2026-03-01", label: "März 2026 · Monatsdaten", hasStats: true },
);
assert.equal(options.find((o) => o.value === "2026-02-01")?.hasStats, false);
assert.equal(options.find((o) => o.value === "2026-02-01")?.label, "Februar 2026");

const valid = clientPortalBaselineInputSchema.safeParse({
  baselineMonth: "2026-03-01",
  baseline: { visitors: 180, keywords_page1: 12, keywords_top3: null, indexed_pages: 0 },
});
assert.equal(valid.success, true);
if (valid.success) {
  assert.deepEqual(baselineRowFromInput(valid.data), {
    baseline_month: "2026-03-01",
    baseline: { visitors: 180, keywords_page1: 12, keywords_top3: null, indexed_pages: 0 },
  });
}
for (const bad of [
  { baselineMonth: "2026-03-15", baseline: emptyBaseline() },
  { baselineMonth: "", baseline: emptyBaseline() },
  { baselineMonth: "2026-03-01", baseline: { ...emptyBaseline(), visitors: -1 } },
  { baselineMonth: "2026-03-01", baseline: { ...emptyBaseline(), visitors: 1.5 } },
  { baselineMonth: "2026-03-01", baseline: { visitors: 1 } },
]) {
  assert.equal(clientPortalBaselineInputSchema.safeParse(bad).success, false, JSON.stringify(bad));
}

assert.equal(parseBaselineField(""), null);
assert.equal(parseBaselineField(" 42 "), 42);
assert.equal(parseBaselineField("0"), 0);
assert.equal(parseBaselineField("1.200"), "invalid");
assert.equal(parseBaselineField("-3"), "invalid");
assert.equal(parseBaselineField("zwölf"), "invalid");

assert.equal(
  isMissingBaselineColumns({ code: "42703", message: "column dt_client_portal.baseline_month does not exist" }),
  true,
);
assert.equal(
  isMissingBaselineColumns({ code: "PGRST204", message: "Could not find the 'baseline' column of 'dt_client_portal' in the schema cache" }),
  true,
);
assert.equal(isMissingBaselineColumns({ code: "42501", message: "permission denied for table dt_client_portal" }), false);
assert.equal(isMissingBaselineColumns(null), false);

console.log("client-portal-results: ok");
