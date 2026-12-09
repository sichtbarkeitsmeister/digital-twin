/**
 * Kundenbereich: phases, go-live dates, settings mapping and tabs.
 * Run: npx tsx scripts/test-client-portal-phases.ts
 */
import assert from "node:assert/strict";

import {
  addMonthsIso,
  CLIENT_PORTAL_PHASES,
  currentPhaseIndex,
  firstThreeMonths,
  formatGermanDateLong,
  formatGermanDateShort,
  formatGermanMonthYear,
  monthsSinceGoLive,
  nextPerformanceWorkshop,
  normalizeIsoDate,
  normalizeSkippedPhases,
  phaseProgress,
  stagePills,
  todayInGermany,
} from "../lib/dt/client-portal/phases";
import {
  clientPortalInputFromSettings,
  clientPortalRowFromInput,
  clientPortalSettingsFromRow,
  clientPortalSettingsInputSchema,
  defaultClientPortalSettings,
  isMissingClientPortalTable,
} from "../lib/dt/client-portal/settings";
import {
  clientPortalHref,
  organisationInitials,
  parseClientPortalTab,
} from "../lib/dt/client-portal/tabs";

// --- The 8 phases -----------------------------------------------------------

assert.equal(CLIENT_PORTAL_PHASES.length, 8);
assert.deepEqual(
  CLIENT_PORTAL_PHASES.map((p) => p.label),
  ["Onboarding", "Struktur", "Zielkunden", "Vertiefung", "Webdesign", "Relaunch", "Erste 3 Monate", "Performance"],
);
assert.deepEqual(
  CLIENT_PORTAL_PHASES.map((p) => p.index),
  [0, 1, 2, 3, 4, 5, 6, 7],
);
assert.equal(CLIENT_PORTAL_PHASES[3]!.optional, true);
assert.equal(CLIENT_PORTAL_PHASES.filter((p) => p.optional).length, 1);
assert.equal(CLIENT_PORTAL_PHASES[0]!.title, "Onboarding und Anbietergrundlagen");
assert.equal(CLIENT_PORTAL_PHASES[5]!.title, "Relaunch-Workshop und Onlinegang");

// --- Calendar months --------------------------------------------------------

assert.equal(addMonthsIso("2027-01-15", 1), "2027-02-15");
assert.equal(addMonthsIso("2027-01-31", 1), "2027-02-28");
assert.equal(addMonthsIso("2028-01-31", 1), "2028-02-29");
assert.equal(addMonthsIso("2027-11-30", 3), "2028-02-29");
assert.equal(addMonthsIso("2027-12-15", 1), "2028-01-15");
assert.equal(addMonthsIso("2027-03-31", -1), "2027-02-28");
assert.equal(addMonthsIso("2027-01-15", 0), "2027-01-15");
assert.throws(() => addMonthsIso("2027-02-30", 1));

assert.equal(normalizeIsoDate("2027-01-15"), "2027-01-15");
assert.equal(normalizeIsoDate("2027-01-15T00:00:00+00:00"), "2027-01-15");
assert.equal(normalizeIsoDate("15.01.2027"), null);
assert.equal(normalizeIsoDate(null), null);

// Germany is UTC+1 in winter: 23:30 UTC on 9 Dec is already 10 Dec in Berlin.
assert.equal(todayInGermany(new Date("2026-12-09T23:30:00Z")), "2026-12-10");
assert.equal(todayInGermany(new Date("2026-12-09T10:00:00Z")), "2026-12-09");
// Summer time (UTC+2).
assert.equal(todayInGermany(new Date("2027-06-30T22:30:00Z")), "2027-07-01");

assert.equal(formatGermanDateLong("2027-01-15"), "15. Januar 2027");
assert.equal(formatGermanDateShort("2027-01-15"), "15.01.2027");
assert.equal(formatGermanMonthYear("2027-04-15"), "April 2027");

// --- monthsSinceGoLive ------------------------------------------------------

const goLive = "2027-01-15";
assert.equal(monthsSinceGoLive(goLive, "2027-01-14"), null, "before go-live");
assert.equal(monthsSinceGoLive(goLive, "2027-01-15"), 1, "go-live day is month 1");
assert.equal(monthsSinceGoLive(goLive, "2027-02-14"), 1);
assert.equal(monthsSinceGoLive(goLive, "2027-02-15"), 2);
assert.equal(monthsSinceGoLive(goLive, "2027-03-14"), 2);
assert.equal(monthsSinceGoLive(goLive, "2027-03-15"), 3);
assert.equal(monthsSinceGoLive(goLive, "2027-04-14"), 3);
assert.equal(monthsSinceGoLive(goLive, "2027-04-15"), null, "after the first 3 months");
assert.equal(monthsSinceGoLive("2027-01-31", "2027-02-28"), 2, "month-end go-live");
assert.equal(monthsSinceGoLive("kaputt", "2027-02-28"), null);

// --- nextPerformanceWorkshop ------------------------------------------------

assert.equal(nextPerformanceWorkshop(goLive, "2027-01-01"), "2027-04-15", "before go-live: first one");
assert.equal(nextPerformanceWorkshop(goLive, "2027-02-01"), "2027-04-15");
assert.equal(nextPerformanceWorkshop(goLive, "2027-04-15"), "2027-04-15", "due today");
assert.equal(nextPerformanceWorkshop(goLive, "2027-04-16"), "2027-07-15");
assert.equal(nextPerformanceWorkshop(goLive, "2027-10-15"), "2027-10-15");
assert.equal(nextPerformanceWorkshop(goLive, "2028-01-16"), "2028-04-15");
// Counted from go-live each time: 30 Nov → 28/29 Feb → 30 May (not 29 May).
assert.equal(nextPerformanceWorkshop("2027-11-30", "2028-03-01"), "2028-05-30");
assert.equal(nextPerformanceWorkshop("kaputt", "2027-01-01"), null);

// --- firstThreeMonths -------------------------------------------------------

assert.deepEqual(firstThreeMonths(goLive, "2027-02-20"), [
  { month: 1, start: "2027-01-15", end: "2027-02-15", status: "done" },
  { month: 2, start: "2027-02-15", end: "2027-03-15", status: "current" },
  { month: 3, start: "2027-03-15", end: "2027-04-15", status: "upcoming" },
]);
assert.deepEqual(
  firstThreeMonths(goLive, "2027-01-10").map((s) => s.status),
  ["upcoming", "upcoming", "upcoming"],
  "go-live still ahead",
);
assert.deepEqual(
  firstThreeMonths(goLive, "2027-06-01").map((s) => s.status),
  ["done", "done", "done"],
);
assert.deepEqual(firstThreeMonths(goLive, "2027-01-15").map((s) => s.status), ["current", "upcoming", "upcoming"]);

// --- currentPhaseIndex ------------------------------------------------------

assert.equal(currentPhaseIndex({ stage: "onboarding", phaseIndex: 2, goLiveDate: null }, "2027-01-01"), 2);
assert.equal(currentPhaseIndex({ stage: "webdesign", phaseIndex: 4, goLiveDate: goLive }, "2027-01-01"), 4);
assert.equal(currentPhaseIndex({ stage: "onboarding", phaseIndex: 99, goLiveDate: null }, "2027-01-01"), 7);
// Live: 6 until go-live + 3 months, then 7 — whatever the admin set.
assert.equal(currentPhaseIndex({ stage: "live", phaseIndex: 0, goLiveDate: goLive }, "2027-01-15"), 6);
assert.equal(currentPhaseIndex({ stage: "live", phaseIndex: 7, goLiveDate: goLive }, "2027-04-14"), 6);
assert.equal(currentPhaseIndex({ stage: "live", phaseIndex: 0, goLiveDate: goLive }, "2027-04-15"), 7);
assert.equal(currentPhaseIndex({ stage: "live", phaseIndex: 0, goLiveDate: goLive }, "2029-01-01"), 7);
// Live with a future go-live date (set early): still the first-months phase.
assert.equal(currentPhaseIndex({ stage: "live", phaseIndex: 5, goLiveDate: goLive }, "2027-01-01"), 6);
// Live without a date: the admin's phase, but at least 6.
assert.equal(currentPhaseIndex({ stage: "live", phaseIndex: 5, goLiveDate: null }, "2027-01-01"), 6);
assert.equal(currentPhaseIndex({ stage: "live", phaseIndex: 7, goLiveDate: null }, "2027-01-01"), 7);

// --- phaseProgress ----------------------------------------------------------

assert.deepEqual(
  phaseProgress(4, [3]).map((p) => p.status),
  ["done", "done", "done", "skipped", "current", "upcoming", "upcoming", "upcoming"],
);
assert.deepEqual(
  phaseProgress(1, [3]).map((p) => p.status),
  ["done", "current", "upcoming", "skipped", "upcoming", "upcoming", "upcoming", "upcoming"],
  "a skipped phase ahead is marked too",
);
assert.equal(phaseProgress(3, [3])[3]!.status, "current", "current wins over skipped");
assert.equal(phaseProgress(0, []).filter((p) => p.status === "upcoming").length, 7);
assert.equal(phaseProgress(7, []).filter((p) => p.status === "done").length, 7);

assert.deepEqual(normalizeSkippedPhases([3, "5", 3, 9, -1, 2.5, null]), [3, 5]);
assert.deepEqual(normalizeSkippedPhases("3"), []);

// --- stagePills -------------------------------------------------------------

const pillLabels = (stage: "onboarding" | "webdesign" | "live", date: string | null, today: string) =>
  stagePills({ stage, phaseIndex: 0, goLiveDate: date }, today).map((p) => `${p.tone}:${p.label}`);

assert.deepEqual(pillLabels("onboarding", null, "2027-01-01"), [
  "current:Onboarding läuft",
  "upcoming:Webdesign folgt",
  "upcoming:Ergebnisse ab dem Onlinegang",
]);
assert.deepEqual(pillLabels("webdesign", goLive, "2027-01-01"), [
  "done:Onboarding abgeschlossen",
  "current:Webdesign läuft",
  "upcoming:Onlinegang geplant am 15.01.2027",
]);
assert.deepEqual(pillLabels("webdesign", null, "2027-01-01")[2], "upcoming:Ergebnisse ab dem Onlinegang");
assert.deepEqual(pillLabels("live", goLive, "2027-02-20"), [
  "done:Online seit 15.01.2027",
  "current:Monat 2 von 3 nach dem Onlinegang",
  "upcoming:Nächster Performance-Workshop: April 2027",
]);
assert.deepEqual(pillLabels("live", goLive, "2027-05-01"), [
  "done:Online seit 15.01.2027",
  "current:Performance-Phase",
  "upcoming:Nächster Performance-Workshop: Juli 2027",
]);
assert.deepEqual(pillLabels("live", null, "2027-05-01"), ["done:Ihre Website ist online"]);

// --- Settings row mapping and validation -----------------------------------

const orgId = "11111111-1111-4111-8111-111111111111";
const defaults = defaultClientPortalSettings(orgId);
assert.equal(defaults.enabled, false);
assert.equal(defaults.stage, "onboarding");
assert.equal(defaults.phaseIndex, 0);
assert.equal(defaults.updatedAt, null);

const fromRow = clientPortalSettingsFromRow({
  organisation_id: orgId,
  enabled: true,
  stage: "live",
  phase_index: 5,
  go_live_date: "2027-01-15",
  project_lead_name: "  Lena Beispiel ",
  project_lead_phone: null,
  project_lead_email: "lena@example.de",
  dt_booked: true,
  skipped_phases: [3],
  updated_at: "2026-12-10T10:00:00Z",
});
assert.equal(fromRow.stage, "live");
assert.equal(fromRow.projectLeadName, "Lena Beispiel");
assert.equal(fromRow.projectLeadPhone, "");
assert.deepEqual(fromRow.skippedPhases, [3]);
assert.equal(fromRow.goLiveDate, "2027-01-15");
assert.equal(clientPortalSettingsFromRow({ organisation_id: orgId, stage: "kaputt" }).stage, "onboarding");

const input = clientPortalInputFromSettings(fromRow);
assert.equal(clientPortalSettingsInputSchema.safeParse(input).success, true);
assert.deepEqual(clientPortalRowFromInput(input), {
  enabled: true,
  stage: "live",
  phase_index: 5,
  go_live_date: "2027-01-15",
  project_lead_name: "Lena Beispiel",
  project_lead_phone: null,
  project_lead_email: "lena@example.de",
  dt_booked: true,
  skipped_phases: [3],
});
assert.equal(clientPortalRowFromInput({ ...input, goLiveDate: "" }).go_live_date, null);
assert.equal(clientPortalRowFromInput({ ...input, goLiveDate: null }).go_live_date, null);

const bad = (patch: Partial<typeof input>) =>
  clientPortalSettingsInputSchema.safeParse({ ...input, ...patch }).success;
assert.equal(bad({ stage: "kaputt" as never }), false);
assert.equal(bad({ phaseIndex: 8 }), false);
assert.equal(bad({ phaseIndex: -1 }), false);
assert.equal(bad({ goLiveDate: "2027-02-30" }), false);
assert.equal(bad({ goLiveDate: "" }), true);
assert.equal(bad({ projectLeadEmail: "keine-mail" }), false);
assert.equal(bad({ projectLeadEmail: "" }), true);
assert.equal(bad({ skippedPhases: [8] }), false);

assert.equal(isMissingClientPortalTable({ code: "42P01", message: "" }), true);
assert.equal(isMissingClientPortalTable({ code: "PGRST205", message: "" }), true);
assert.equal(
  isMissingClientPortalTable({ message: "Could not find the table 'public.dt_client_portal' in the schema cache" }),
  true,
);
assert.equal(isMissingClientPortalTable({ code: "42501", message: "permission denied" }), false);
assert.equal(isMissingClientPortalTable(null), false);

// --- Tabs and links ---------------------------------------------------------

assert.equal(parseClientPortalTab(undefined, { resultsUnlocked: false }), "overview");
assert.equal(parseClientPortalTab("kaputt", { resultsUnlocked: true }), "overview");
assert.equal(parseClientPortalTab("requests", { resultsUnlocked: false }), "requests");
assert.equal(parseClientPortalTab(["docs", "company"], { resultsUnlocked: false }), "docs");
assert.equal(parseClientPortalTab("results", { resultsUnlocked: false }), "overview", "locked before go-live");
assert.equal(parseClientPortalTab("results", { resultsUnlocked: true }), "results");

assert.equal(clientPortalHref({}), "/dashboard/kundenbereich");
assert.equal(clientPortalHref({ organisationId: orgId }), `/dashboard/kundenbereich?org=${orgId}`);
assert.equal(
  clientPortalHref({ organisationId: orgId, tab: "requests", showSources: true }),
  `/dashboard/kundenbereich?org=${orgId}&tab=requests&sources=1`,
);
assert.equal(clientPortalHref({ tab: "overview" }), "/dashboard/kundenbereich");

assert.equal(organisationInitials("Muster Bau GmbH"), "MB");
assert.equal(organisationInitials("sichtbarkeitsmeister"), "SI");
assert.equal(organisationInitials("Müller & Söhne"), "MS");
assert.equal(organisationInitials("  "), "?");

console.log("client-portal-phases: ok");
