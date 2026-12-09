/**
 * Kundenbereich, "Ihre nächsten Termine": the .ics builder (escaping, folding, CRLF, UTC times),
 * German time conversion, which appointments the Übersicht lists, display texts, admin input,
 * "Verschieben" (confirmation and e-mail) and error texts.
 * Run: npx tsx scripts/test-client-portal-events.ts
 */
import assert from "node:assert/strict";

import {
  buildClientEventRescheduleEmail,
  clientEventRescheduleRecipientKind,
  clientEventRescheduleRecipients,
} from "../lib/dt/client-portal/event-emails";
import {
  approxLabelVisibilityText,
  berlinLocalToUtcIso,
  CLIENT_EVENT_GENERIC_CLIENT_ERROR,
  CLIENT_EVENTS_MISSING_MESSAGE,
  CLIENT_EVENTS_STAGE_NOTES,
  clientEventClientErrorMessage,
  clientEventDurationText,
  clientEventErrorMessage,
  clientEventFromRow,
  clientEventInputFromEvent,
  clientEventInputSchema,
  clientEventListItems,
  clientEventMetaText,
  clientEventRescheduleConfirmation,
  clientEventRescheduleNoteSchema,
  clientEventRowFromInput,
  clientEventsFromRows,
  clientEventUpdateRow,
  clientEventWhenText,
  emptyClientEventInput,
  isMissingClientEventsSchema,
  normalizeApproxLabel,
  parseApproxLabel,
  splitClientEventsForAdmin,
  upcomingClientEvents,
  utcIsoToBerlinLocal,
  type ClientEvent,
} from "../lib/dt/client-portal/events";
import {
  buildIcsCalendar,
  escapeIcsText,
  foldIcsLine,
  formatIcsUtc,
  icsFileName,
  unfoldIcs,
} from "../lib/dt/client-portal/ics";

// --- ICS: escaping -------------------------------------------------------------------

assert.equal(escapeIcsText("a,b;c\\d"), "a\\,b\\;c\\\\d");
assert.equal(escapeIcsText("Zeile 1\nZeile 2\r\nZeile 3\rZeile 4"), "Zeile 1\\nZeile 2\\nZeile 3\\nZeile 4");
assert.equal(escapeIcsText("C:\\Pfad\\n"), "C:\\\\Pfad\\\\n", "a literal backslash-n stays two characters");

assert.equal(formatIcsUtc(new Date("2026-12-17T09:00:00.000Z")), "20261217T090000Z");
assert.throws(() => formatIcsUtc(new Date("nope")));

// --- ICS: folding -----------------------------------------------------------------------

const octets = (s: string) => new TextEncoder().encode(s).length;

assert.equal(foldIcsLine("SUMMARY:kurz"), "SUMMARY:kurz");
const ascii = `DESCRIPTION:${"x".repeat(200)}`;
const foldedAscii = foldIcsLine(ascii);
const asciiLines = foldedAscii.split("\r\n");
assert.equal(asciiLines[0]!.length, 75);
assert.ok(asciiLines.slice(1).every((line) => line.startsWith(" ") && octets(line) <= 75));
assert.equal(unfoldIcs(foldedAscii), ascii);

// Multi-byte characters (ä = 2 octets, „ = 3, 🎉 = 4) are never cut in half.
const wide = `SUMMARY:${"ä".repeat(40)}„Größe“🎉${"ü".repeat(40)}🎉`;
const foldedWide = foldIcsLine(wide);
for (const line of foldedWide.split("\r\n")) {
  assert.ok(octets(line) <= 75, `line too long: ${octets(line)}`);
  assert.ok(!line.includes("\uFFFD"));
}
assert.equal(unfoldIcs(foldedWide), wide);

// --- ICS: whole file ----------------------------------------------------------------------

const ics = buildIcsCalendar({
  uid: "6f1c1e1e-1111-4111-8111-111111111111@kundenbereich.example.com",
  dtstamp: new Date("2026-12-09T08:15:30.000Z"),
  start: new Date("2026-12-17T09:00:00.000Z"),
  end: new Date("2026-12-17T10:30:00.000Z"),
  summary: "Workshop Websitestruktur; Teil 1, mit Lena",
  description: `Wir gehen gemeinsam durch Ihre Seiten.\nBitte Zugang zu WordPress bereithalten.\n\n${"Lange Zeile mit Umlauten äöü ".repeat(5)}`,
  url: "https://example.com/dashboard/kundenbereich?org=1",
});
assert.ok(ics.endsWith("\r\n"));
assert.ok(!/[^\r]\n/.test(ics), "every line ends with CRLF");
const physical = ics.slice(0, -2).split("\r\n");
assert.ok(physical.every((line) => octets(line) <= 75), "no line over 75 octets");
const logical = unfoldIcs(ics).slice(0, -2).split("\r\n");
assert.deepEqual(logical.slice(0, 7), [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Sichtbarkeitsmeister//Kundenbereich//DE",
  "CALSCALE:GREGORIAN",
  "METHOD:PUBLISH",
  "BEGIN:VEVENT",
  "UID:6f1c1e1e-1111-4111-8111-111111111111@kundenbereich.example.com",
]);
assert.ok(logical.includes("DTSTAMP:20261209T081530Z"));
assert.ok(logical.includes("DTSTART:20261217T090000Z"));
assert.ok(logical.includes("DTEND:20261217T103000Z"));
assert.ok(logical.includes("SUMMARY:Workshop Websitestruktur\\; Teil 1\\, mit Lena"));
const description = logical.find((line) => line.startsWith("DESCRIPTION:"))!;
assert.ok(description.startsWith("DESCRIPTION:Wir gehen gemeinsam durch Ihre Seiten.\\nBitte Zugang zu WordPress bereithalten.\\n\\nLange"));
assert.ok(logical.includes("URL:https://example.com/dashboard/kundenbereich?org=1"));
assert.deepEqual(logical.slice(-2), ["END:VEVENT", "END:VCALENDAR"]);
assert.equal(logical.filter((line) => line.startsWith("LOCATION:")).length, 0, "no empty properties");

assert.throws(() =>
  buildIcsCalendar({
    uid: "x",
    dtstamp: new Date(),
    start: new Date("2026-12-17T09:00:00Z"),
    end: new Date("2026-12-17T09:00:00Z"),
    summary: "x",
  }),
);
assert.equal(icsFileName("2026-12-17"), "termin-2026-12-17.ics");
assert.equal(icsFileName(null), "termin.ics");

// --- German time ------------------------------------------------------------------------------

assert.equal(berlinLocalToUtcIso("2026-12-17T10:00"), "2026-12-17T09:00:00.000Z", "winter: UTC+1");
assert.equal(berlinLocalToUtcIso("2027-07-01T10:00"), "2027-07-01T08:00:00.000Z", "summer: UTC+2");
assert.equal(berlinLocalToUtcIso("2027-03-28T01:30"), "2027-03-28T00:30:00.000Z", "just before summer time");
assert.equal(berlinLocalToUtcIso("2027-03-28T03:30"), "2027-03-28T01:30:00.000Z", "just after summer time");
assert.equal(berlinLocalToUtcIso("2027-10-31T12:00"), "2027-10-31T11:00:00.000Z", "after summer time ends");
assert.equal(berlinLocalToUtcIso("2026-02-30T10:00"), null);
assert.equal(berlinLocalToUtcIso("2026-12-17T24:00"), null);
assert.equal(berlinLocalToUtcIso("17.12.2026 10:00"), null);
assert.equal(berlinLocalToUtcIso(""), null);

assert.equal(utcIsoToBerlinLocal("2026-12-17T09:00:00.000Z"), "2026-12-17T10:00");
assert.equal(utcIsoToBerlinLocal("2027-07-01T08:00:00+00:00"), "2027-07-01T10:00");
assert.equal(utcIsoToBerlinLocal("2026-12-31T23:30:00Z"), "2027-01-01T00:30", "midnight is 00, not 24");
assert.equal(utcIsoToBerlinLocal(null), "");
assert.equal(utcIsoToBerlinLocal("kaputt"), "");
for (const local of ["2026-12-17T10:00", "2027-07-01T23:45", "2027-01-01T00:00"]) {
  assert.equal(utcIsoToBerlinLocal(berlinLocalToUtcIso(local)), local, `round trip ${local}`);
}

// --- Rows and the list ---------------------------------------------------------------------

const org = "22222222-2222-4222-8222-222222222222";
const row = (over: Record<string, unknown>) => ({
  id: "e0",
  organisation_id: org,
  starts_at: null,
  approx_label: null,
  title: "Termin",
  description: "",
  duration_minutes: null,
  format: null,
  contact_name: null,
  reschedule_note: null,
  reschedule_requested_at: null,
  created_at: "2026-12-01T10:00:00+00:00",
  updated_at: "2026-12-01T10:00:00+00:00",
  ...over,
});

const events = clientEventsFromRows([
  row({ id: "past", starts_at: "2026-12-01T09:00:00+00:00", title: "Kick-off" }),
  row({ id: "approx-late", approx_label: "Juni 2027", title: "Performance-Workshop", created_at: "2026-12-05T10:00:00+00:00" }),
  row({
    id: "next",
    starts_at: "2026-12-17T09:00:00+00:00",
    title: "Workshop Websitestruktur",
    description: "Wir gehen gemeinsam durch Ihre Seiten.",
    duration_minutes: 90,
    format: "Videocall",
    contact_name: "Lena Berger",
  }),
  row({ id: "approx-early", approx_label: "März 2027", title: "Relaunch-Workshop", created_at: "2026-12-02T10:00:00+00:00" }),
  row({ id: "later", starts_at: "2027-01-12T13:30:00+00:00", title: "Workshop Zielkunden", format: "vor Ort bei Ihnen" }),
  row({ id: "", starts_at: "2027-01-12T13:30:00+00:00" }),
  row({ id: "neither" }),
]);
assert.equal(events.length, 5, "rows without id or without any time are dropped");

const now = new Date("2026-12-09T12:00:00Z");
assert.deepEqual(
  upcomingClientEvents(events, now).map((event) => event.id),
  ["next", "later", "approx-early"],
  "exact ones soonest first, then approximate ones in the order entered, at most 3",
);
assert.deepEqual(
  upcomingClientEvents(events, new Date("2026-12-17T09:00:00Z"), 10).map((event) => event.id)[0],
  "next",
  "an appointment starting right now still counts",
);
assert.deepEqual(
  upcomingClientEvents(events, new Date("2026-12-17T09:00:01Z"), 10).map((event) => event.id),
  ["later", "approx-early", "approx-late"],
);
const split = splitClientEventsForAdmin(events, now);
assert.deepEqual(split.upcoming.map((event) => event.id), ["next", "later", "approx-early", "approx-late"]);
assert.deepEqual(split.past.map((event) => event.id), ["past"]);

// A row with both (never written by the app) counts as approximate.
const both = clientEventFromRow(row({ starts_at: "2027-01-12T13:30:00+00:00", approx_label: "Januar 2027" }))!;
assert.equal(both.startsAt, null);

const items = clientEventListItems(events, now);
assert.equal(items.length, 3);
const [first, second, third] = items as [
  (typeof items)[number],
  (typeof items)[number],
  (typeof items)[number],
];
assert.equal(first.highlighted, true);
assert.equal(first.whenText, "Donnerstag, 17. Dezember 2026 · 10:00 Uhr");
assert.equal(first.metaText, "1,5 Stunden · Videocall · mit Lena Berger");
assert.equal(first.icsHref, "/api/dt/client-portal/events/next/ics");
assert.equal(first.reschedule, null);
assert.equal(second.highlighted, false, "only the first exact appointment");
assert.equal(second.whenText, "Dienstag, 12. Januar 2027 · 14:30 Uhr");
assert.equal(second.metaText, "vor Ort bei Ihnen");
assert.equal(third.approx, true);
assert.equal(third.whenText, "ca. März 2027");
assert.equal(third.icsHref, null);

// Only approximate ones: nothing is highlighted.
assert.ok(clientEventListItems(events, new Date("2027-02-01T00:00:00Z")).every((item) => !item.highlighted));

// --- Approximate dates: parsed, sorted, gone once their period is over ------------------------

const month = (year: number, m: number) => year * 12 + m - 1;
const approxCases: [string | null, [number, number] | null][] = [
  ["März 2027", [month(2027, 3), month(2027, 3)]],
  ["ca. Mär. 2027", [month(2027, 3), month(2027, 3)]],
  ["Mrz 2027", [month(2027, 3), month(2027, 3)]],
  ["Anfang März 2027", [month(2027, 3), month(2027, 3)]],
  ["Ende  märz 2027", [month(2027, 3), month(2027, 3)]],
  ["03/2027", [month(2027, 3), month(2027, 3)]],
  ["3.2027", [month(2027, 3), month(2027, 3)]],
  ["Dez 2026", [month(2026, 12), month(2026, 12)]],
  ["Q2 2027", [month(2027, 4), month(2027, 6)]],
  ["q2/2027", [month(2027, 4), month(2027, 6)]],
  ["2. Quartal 2027", [month(2027, 4), month(2027, 6)]],
  ["H2 2027", [month(2027, 7), month(2027, 12)]],
  ["1. Halbjahr 2027", [month(2027, 1), month(2027, 6)]],
  ["Frühjahr 2027", [month(2027, 3), month(2027, 5)]],
  ["Herbst 2027", [month(2027, 9), month(2027, 11)]],
  ["2027", [month(2027, 1), month(2027, 12)]],
  ["Ende 2027", [month(2027, 1), month(2027, 12)]],
  ["nach dem Relaunch", null],
  ["Winter 2027", null],
  ["März", null],
  ["13/2027", null],
  ["Q5 2027", null],
  ["März 1999", null],
  ["", null],
  [null, null],
];
for (const [label, expected] of approxCases) {
  const period = parseApproxLabel(label);
  assert.deepEqual(period ? [period.from, period.to] : null, expected, String(label));
}

const approxEvents = clientEventsFromRows([
  row({ id: "march", approx_label: "März 2027", created_at: "2026-12-01T10:00:00+00:00" }),
  row({ id: "q1", approx_label: "Q1 2027", created_at: "2026-12-03T10:00:00+00:00" }),
  row({ id: "year", approx_label: "2027", created_at: "2026-12-02T10:00:00+00:00" }),
  row({ id: "vague", approx_label: "nach dem Relaunch", created_at: "2026-11-01T10:00:00+00:00" }),
  row({ id: "jan", approx_label: "Januar 2027", created_at: "2026-12-04T10:00:00+00:00" }),
]);
const approxIds = (at: string) => upcomingClientEvents(approxEvents, new Date(at), 10).map((event) => event.id);
assert.deepEqual(
  approxIds("2026-12-09T12:00:00Z"),
  ["jan", "q1", "year", "march", "vague"],
  "by the period's first month, then its last; labels without a period last",
);
assert.deepEqual(
  approxIds("2027-03-31T21:59:59Z"),
  ["q1", "year", "march", "vague"],
  "31 March 23:59 German time: January is over, March and Q1 still count",
);
assert.deepEqual(approxIds("2027-03-31T22:00:00Z"), ["year", "vague"], "1 April 00:00 German time");
assert.deepEqual(approxIds("2028-01-01T00:00:00Z"), ["vague"], "only labels without a period stay");
assert.equal(
  clientEventListItems(events, new Date("2028-01-15T09:00:00Z")).some((item) => item.whenText === "ca. März 2027"),
  false,
  "„ca. März 2027“ is not shown in 2028",
);
const approxSplit = splitClientEventsForAdmin(approxEvents, new Date("2027-04-01T09:00:00Z"));
assert.deepEqual(approxSplit.upcoming.map((event) => event.id), ["year", "vague"]);
assert.deepEqual(
  approxSplit.past.map((event) => event.id).sort(),
  ["jan", "march", "q1"],
  "the admin finds the expired ones under „Vergangene“",
);

assert.equal(approxLabelVisibilityText("März 2027"), "Beim Kunden sichtbar bis Ende März 2027.");
assert.equal(approxLabelVisibilityText("Q2 2027"), "Beim Kunden sichtbar bis Ende Juni 2027.");
assert.equal(approxLabelVisibilityText("2027"), "Beim Kunden sichtbar bis Ende Dezember 2027.");
assert.match(approxLabelVisibilityText("nach dem Relaunch") ?? "", /^Kein Monat, Quartal oder Jahr erkannt/);
assert.equal(approxLabelVisibilityText("ca. "), null);

const requested = clientEventListItems(
  [{ ...events.find((event) => event.id === "next")!, rescheduleNote: "Lieber am 18.", rescheduleRequestedAt: "2026-12-09T13:05:00Z" }],
  now,
)[0]!;
assert.deepEqual(requested.reschedule, { note: "Lieber am 18.", requestedText: "09.12.2026, 14:05" });

assert.equal(clientEventDurationText(30), "30 Minuten");
assert.equal(clientEventDurationText(60), "1 Stunde");
assert.equal(clientEventDurationText(90), "1,5 Stunden");
assert.equal(clientEventDurationText(120), "2 Stunden");
assert.equal(clientEventDurationText(75), "75 Minuten");
assert.equal(clientEventDurationText(1), "1 Minute");
assert.equal(clientEventDurationText(null), null);
assert.equal(clientEventDurationText(0), null);
assert.equal(clientEventMetaText({ durationMinutes: 60, format: null, contactName: "Tom" }), "1 Stunde · mit Tom");
assert.equal(clientEventMetaText({ durationMinutes: null, format: " ", contactName: null }), null);
assert.equal(clientEventWhenText({ startsAt: "2027-07-01T08:00:00Z", approxLabel: null }), "Donnerstag, 1. Juli 2027 · 10:00 Uhr");

// --- Stage notes ---------------------------------------------------------------------------

assert.equal(
  CLIENT_EVENTS_STAGE_NOTES.onboarding,
  "Zugang zum Kundenbereich haben Sie ab Auftrag, damit Sie Unterlagen schon vor dem ersten Workshop hochladen können.",
);
assert.equal(CLIENT_EVENTS_STAGE_NOTES.webdesign, "Den Termin für den Performance-Workshop vereinbaren wir beim Relaunch.");
assert.equal(CLIENT_EVENTS_STAGE_NOTES.live, "Weitere Termine stimmen wir im Performance-Workshop ab.");

// --- Admin input -----------------------------------------------------------------------------

const exactInput = clientEventInputSchema.parse({
  ...emptyClientEventInput(),
  startsAtLocal: "2026-12-17T10:00",
  title: "  Workshop  ",
  durationMinutes: "90",
  format: "Videocall",
  contactName: "",
});
assert.deepEqual(clientEventRowFromInput(exactInput), {
  starts_at: "2026-12-17T09:00:00.000Z",
  approx_label: null,
  title: "Workshop",
  description: "",
  duration_minutes: 90,
  format: "Videocall",
  contact_name: null,
});
const approxInput = clientEventInputSchema.parse({
  ...emptyClientEventInput(),
  mode: "approx",
  startsAtLocal: "2026-12-17T10:00",
  approxLabel: "März 2027",
  title: "Relaunch",
});
assert.equal(clientEventRowFromInput(approxInput).starts_at, null, "approximate: the time field is ignored");
assert.equal(clientEventRowFromInput(approxInput).approx_label, "März 2027");
assert.equal(
  clientEventRowFromInput({ ...approxInput, approxLabel: "ca. Frühjahr 2027" }).approx_label,
  "Frühjahr 2027",
  "the card adds „ca.“ itself",
);
assert.equal(normalizeApproxLabel("Circa Mitte März"), "Mitte März");
assert.equal(
  clientEventInputSchema.safeParse({ ...approxInput, approxLabel: "ca. " }).success,
  false,
  "„ca.“ alone is no time",
);

assert.equal(clientEventInputSchema.safeParse({ ...emptyClientEventInput(), title: "x" }).success, false, "exact needs a time");
assert.equal(
  clientEventInputSchema.safeParse({ ...emptyClientEventInput(), mode: "approx", title: "x" }).success,
  false,
  "approximate needs a label",
);
assert.equal(clientEventInputSchema.safeParse({ ...exactInput, durationMinutes: "0" }).success, false);
assert.equal(clientEventInputSchema.safeParse({ ...exactInput, durationMinutes: "1,5" }).success, false);
assert.equal(clientEventInputSchema.safeParse({ ...exactInput, durationMinutes: "" }).success, true);

const nextEvent = events.find((event) => event.id === "next")! satisfies ClientEvent;
assert.deepEqual(clientEventInputFromEvent(nextEvent), {
  mode: "exact",
  startsAtLocal: "2026-12-17T10:00",
  approxLabel: "",
  title: "Workshop Websitestruktur",
  description: "Wir gehen gemeinsam durch Ihre Seiten.",
  durationMinutes: "90",
  format: "Videocall",
  contactName: "Lena Berger",
});

// Moving the appointment answers the client's request; other edits keep it.
const sameTime = clientEventUpdateRow(nextEvent, { ...clientEventInputFromEvent(nextEvent), title: "Neuer Titel" });
assert.equal("reschedule_note" in sameTime, false);
const moved = clientEventUpdateRow(nextEvent, { ...clientEventInputFromEvent(nextEvent), startsAtLocal: "2026-12-18T10:00" });
assert.equal(moved.reschedule_note, null);
assert.equal(moved.reschedule_requested_at, null);
const madeApprox = clientEventUpdateRow(nextEvent, { ...clientEventInputFromEvent(nextEvent), mode: "approx", approxLabel: "Januar" });
assert.equal(madeApprox.reschedule_note, null);

// --- Verschieben ------------------------------------------------------------------------------

assert.equal(clientEventRescheduleNoteSchema.safeParse("  ").success, false);
assert.equal(clientEventRescheduleNoteSchema.safeParse("Lieber Freitag ab 14 Uhr").success, true);
assert.equal(clientEventRescheduleNoteSchema.safeParse("x".repeat(1001)).success, false);
assert.equal(
  clientEventRescheduleConfirmation("project_lead"),
  "Ihre Anfrage ist bei Ihrer Projektleitung. Sie meldet sich mit einem neuen Termin.",
);
assert.equal(
  clientEventRescheduleConfirmation("team"),
  "Ihre Anfrage ist bei Ihrem Team. Es meldet sich mit einem neuen Termin.",
  "no project lead set: the mail went to the general list",
);
assert.equal(
  clientEventRescheduleConfirmation(null),
  "Ihre Anfrage ist bei uns eingegangen. Wir melden uns mit einem neuen Termin.",
  "no promise without a mail",
);

assert.equal(clientEventRescheduleRecipientKind(" lena@example.com "), "project_lead");
assert.equal(clientEventRescheduleRecipientKind("  "), "team");
assert.equal(clientEventRescheduleRecipientKind(null), "team");
assert.deepEqual(clientEventRescheduleRecipients(" lena@example.com ", ["team@example.com"]), ["lena@example.com"]);
assert.deepEqual(clientEventRescheduleRecipients("", ["a@example.com", " a@example.com", "b@example.com"]), [
  "a@example.com",
  "b@example.com",
]);
assert.deepEqual(clientEventRescheduleRecipients(null, []), []);

const mail = buildClientEventRescheduleEmail({
  organisationName: "Muster <Bau> GmbH",
  eventTitle: "Workshop Websitestruktur",
  whenText: "Donnerstag, 17. Dezember 2026 · 10:00 Uhr",
  note: "Lieber Freitag ab 14 Uhr",
  requesterEmail: "kunde@example.com",
  link: "https://example.com/dashboard/kundenbereich?org=1",
});
assert.equal(mail.subject, "Kundenbereich: Muster <Bau> GmbH möchte „Workshop Websitestruktur“ verschieben");
assert.ok(
  mail.text.startsWith("Muster <Bau> GmbH möchte „Workshop Websitestruktur“ verschieben: Lieber Freitag ab 14 Uhr\n"),
);
assert.ok(mail.text.includes("Bisheriger Termin: Donnerstag, 17. Dezember 2026 · 10:00 Uhr"));
assert.ok(mail.text.includes("Angefragt von: kunde@example.com"));
assert.ok(mail.html.includes("Muster &lt;Bau&gt; GmbH"), "HTML is escaped");
assert.ok(!mail.html.includes("<Bau>"));
assert.ok(mail.html.includes("Lieber Freitag ab 14 Uhr"));

// --- Errors ---------------------------------------------------------------------------------

const missing = { code: "42P01", message: 'relation "public.dt_client_events" does not exist' };
assert.equal(isMissingClientEventsSchema(missing), true);
assert.equal(isMissingClientEventsSchema({ code: "PGRST202", message: "Could not find the function public.client_request_event_reschedule" }), true);
assert.equal(isMissingClientEventsSchema({ code: "23514", message: "check constraint" }), false);
assert.equal(clientEventErrorMessage(missing), CLIENT_EVENTS_MISSING_MESSAGE, "admins see the file");
assert.ok(CLIENT_EVENTS_MISSING_MESSAGE.includes("20261214_dt_client_events_updates.sql"));
assert.equal(clientEventClientErrorMessage(missing), CLIENT_EVENT_GENERIC_CLIENT_ERROR, "clients never see migration names");
assert.equal(
  clientEventClientErrorMessage({ message: "event_not_movable" }),
  "Dieser Termin liegt schon in der Vergangenheit. Bitte schreiben Sie uns eine Nachricht.",
);
assert.equal(clientEventClientErrorMessage({ message: 'permission denied for table "x"' }), CLIENT_EVENT_GENERIC_CLIENT_ERROR);

console.log("test-client-portal-events: ok");
