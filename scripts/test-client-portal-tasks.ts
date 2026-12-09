/**
 * Kundenbereich "Von Ihnen benötigt": pure task helpers (texts, dates, minutes, order, input).
 * Run: npx tsx scripts/test-client-portal-tasks.ts
 */
import assert from "node:assert/strict";

import {
  addTemplatesResultMessage,
  clientTaskAgeDays,
  clientTaskOpenSince,
  clientTaskReopenPatch,
  clientTaskCtaLabel,
  clientTaskDocsHref,
  clientTaskErrorMessage,
  clientTaskFromRow,
  clientTaskInputFromTask,
  clientTaskInputSchema,
  clientTaskItems,
  clientTaskPortalUrl,
  clientTaskReportedSubject,
  clientTaskReportedText,
  clientTaskReportRecipients,
  clientTaskRowFromInput,
  clientTaskRowFromTemplate,
  clientTasksHeading,
  clientTaskTarget,
  clientTaskTemplateFromRow,
  clientTaskTimingText,
  daysBetweenIso,
  emptyClientTaskInput,
  formatTaskDueDate,
  isClientTaskOverdue,
  isMissingClientTasksSchema,
  isMissingReopenedAtColumn,
  isSafeTaskUrl,
  moveClientTask,
  nextClientTaskPosition,
  reopenNoteSchema,
  sortClientTasks,
  splitTemplatesToAdd,
  sumTaskMinutes,
  summarizeClientTaskItems,
  taskAgeText,
  taskDeadlineText,
  taskMinutesSummary,
  taskMinutesText,
  type ClientTask,
} from "../lib/dt/client-portal/tasks";

const ORG = "11111111-1111-4111-8111-111111111111";

let seq = 0;
function task(overrides: Partial<ClientTask> = {}): ClientTask {
  seq += 1;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    organisationId: ORG,
    templateKey: null,
    title: `Aufgabe ${seq}`,
    description: "",
    durationMinutes: 5,
    dueDate: null,
    ctaKind: "none",
    ctaLabel: "",
    ctaUrl: "",
    status: "open",
    reportedAt: null,
    reportedBy: null,
    closedAt: null,
    closedBy: null,
    reopenNote: "",
    reopenedAt: null,
    position: seq,
    createdAt: "2026-12-01T10:00:00+00:00",
    updatedAt: null,
    ...overrides,
  };
}

// --- Deadline and age texts -------------------------------------------------

assert.equal(formatTaskDueDate("2026-12-18"), "Fr., 18.12.");
assert.equal(formatTaskDueDate("2027-01-04"), "Mo., 04.01.");
assert.equal(formatTaskDueDate("2026-12-20"), "So., 20.12.");
assert.equal(formatTaskDueDate("2026-02-30"), "2026-02-30", "invalid dates stay as they are");
assert.equal(taskDeadlineText("2026-12-15"), "bis Di., 15.12.");

assert.equal(daysBetweenIso("2026-12-01", "2026-12-09"), 8);
assert.equal(daysBetweenIso("2026-12-09", "2026-12-01"), -8);
assert.equal(daysBetweenIso("2026-03-28", "2026-03-30"), 2, "across the DST switch");
assert.equal(daysBetweenIso("2026-12-31", "2027-01-01"), 1);
assert.equal(daysBetweenIso("kaputt", "2027-01-01"), 0);

assert.equal(taskAgeText(0), "seit heute offen");
assert.equal(taskAgeText(1), "seit gestern offen");
assert.equal(taskAgeText(2), "seit 2 Tagen offen");
assert.equal(taskAgeText(14), "seit 14 Tagen offen");
assert.equal(taskAgeText(-3), "seit heute offen");

// Days count by the calendar date in Germany: 22:30 UTC on 1 Dec is 23:30 there (still the 1st),
// 23:30 UTC is 00:30 on 2 Dec there.
assert.equal(clientTaskAgeDays("2026-12-01T22:30:00+00:00", "2026-12-09"), 8);
assert.equal(clientTaskAgeDays("2026-12-01T23:30:00+00:00", "2026-12-09"), 7);
assert.equal(clientTaskAgeDays("2026-12-01T10:00:00+00:00", "2026-12-09"), 8);
assert.equal(clientTaskAgeDays("2026-12-09T08:00:00+00:00", "2026-12-09"), 0);
assert.equal(clientTaskAgeDays("2026-12-10T08:00:00+00:00", "2026-12-09"), 0, "never negative");
assert.equal(clientTaskAgeDays("", "2026-12-09"), 0);

assert.equal(clientTaskTimingText(task({ dueDate: "2026-12-18" }), "2026-12-09"), "bis Fr., 18.12.");
assert.equal(
  clientTaskTimingText(task({ createdAt: "2026-11-25T09:00:00+00:00" }), "2026-12-09"),
  "seit 14 Tagen offen",
);

assert.equal(isClientTaskOverdue({ dueDate: "2026-12-08" }, "2026-12-09"), true);
assert.equal(isClientTaskOverdue({ dueDate: "2026-12-09" }, "2026-12-09"), false, "due today is not overdue");
assert.equal(isClientTaskOverdue({ dueDate: null }, "2026-12-09"), false);

// --- Reopened tasks count from the reopen time -------------------------------

{
  const today = "2026-12-09";
  const old = { createdAt: "2026-11-18T09:00:00Z", dueDate: null };
  assert.equal(clientTaskTimingText({ ...old, reopenedAt: null }, today), "seit 21 Tagen offen");
  assert.equal(
    clientTaskTimingText({ ...old, reopenedAt: "2026-12-09T08:15:00Z" }, today),
    "seit heute offen",
    "reopened today: not 21 days",
  );
  assert.equal(clientTaskTimingText({ ...old, reopenedAt: "2026-12-07T16:00:00Z" }, today), "seit 2 Tagen offen");
  // 23:30 UTC on 8 Dec is already 9 Dec in Germany.
  assert.equal(clientTaskTimingText({ ...old, reopenedAt: "2026-12-08T23:30:00Z" }, today), "seit heute offen");
  assert.equal(clientTaskOpenSince({ createdAt: "2026-11-18T09:00:00Z", reopenedAt: "kaputt" }), "2026-11-18T09:00:00Z");
  assert.equal(clientTaskOpenSince({ createdAt: "2026-11-18T09:00:00Z", reopenedAt: null }), "2026-11-18T09:00:00Z");
  // A due date still wins over the age.
  assert.equal(
    clientTaskTimingText({ ...old, dueDate: "2026-12-18", reopenedAt: "2026-12-09T08:15:00Z" }, today),
    "bis Fr., 18.12.",
  );

  // The client card and the admin list use the same text.
  const reopened = task({ createdAt: "2026-11-18T09:00:00Z", reopenedAt: "2026-12-09T08:15:00Z", reopenNote: "Bitte als SVG." });
  const [item] = clientTaskItems([reopened], { today, organisationId: ORG });
  assert.equal(item!.timingText, "seit heute offen");
  assert.equal(item!.reopenNote, "Bitte als SVG.");

  assert.equal(clientTaskFromRow({ reopened_at: "2026-12-09T08:15:00+00:00" }).reopenedAt, "2026-12-09T08:15:00+00:00");
  assert.equal(clientTaskFromRow({}).reopenedAt, null, "column not there yet");

  const now = new Date("2026-12-09T08:15:00Z");
  assert.deepEqual(clientTaskReopenPatch(" Bitte als SVG. ", { now }), {
    status: "open",
    reopen_note: "Bitte als SVG.",
    reopened_at: "2026-12-09T08:15:00.000Z",
    reported_at: null,
    reported_by: null,
    closed_at: null,
    closed_by: null,
  });
  assert.equal("reopened_at" in clientTaskReopenPatch("x", { withReopenedAt: false }), false);

  assert.equal(
    isMissingReopenedAtColumn({ code: "42703", message: "column dt_client_tasks.reopened_at does not exist" }),
    true,
  );
  assert.equal(
    isMissingReopenedAtColumn({
      code: "PGRST204",
      message: "Could not find the 'reopened_at' column of 'dt_client_tasks' in the schema cache",
    }),
    true,
  );
  assert.equal(isMissingReopenedAtColumn({ code: "42703", message: "column dt_client_tasks.other does not exist" }), false);
  assert.equal(isMissingReopenedAtColumn(null), false);
  assert.match(
    clientTaskErrorMessage({ code: "42703", message: "column dt_client_tasks.reopened_at does not exist" }),
    /20261212_dt_client_tasks_reopened_at\.sql/,
  );
}

// --- Minutes ---------------------------------------------------------------

assert.equal(taskMinutesText(2), "ca. 2 Min.");
assert.equal(taskMinutesText(0), null);
assert.equal(taskMinutesText(-5), null);
assert.equal(sumTaskMinutes([{ durationMinutes: 2 }, { durationMinutes: 10 }, { durationMinutes: 3 }]), 15);
assert.equal(sumTaskMinutes([{ durationMinutes: -4 }, { durationMinutes: 2.6 }]), 3, "clamped and rounded");
assert.equal(sumTaskMinutes([]), 0);
assert.equal(taskMinutesSummary(15), "Zusammen ca. 15 Minuten.");
assert.equal(taskMinutesSummary(1), "Zusammen ca. 1 Minute.");
assert.equal(taskMinutesSummary(0), null);

assert.equal(clientTasksHeading(3), "Von Ihnen benötigt: 3 Aufgaben");
assert.equal(clientTasksHeading(1), "Von Ihnen benötigt: 1 Aufgabe");

// --- Labels and targets -----------------------------------------------------

assert.equal(clientTaskCtaLabel({ ctaKind: "upload", ctaLabel: "" }), "Hochladen");
assert.equal(clientTaskCtaLabel({ ctaKind: "access", ctaLabel: "" }), "Eintragen");
assert.equal(clientTaskCtaLabel({ ctaKind: "access", ctaLabel: "Zugang eintragen" }), "Zugang eintragen");
assert.equal(clientTaskCtaLabel({ ctaKind: "none", ctaLabel: "  " }), "Als erledigt melden");

const docsHref = clientTaskDocsHref(ORG, "abc");
assert.ok(docsHref.includes(`org=${ORG}`) && docsHref.includes("task=abc"), docsHref);

assert.deepEqual(clientTaskTarget({ id: "t1", ctaKind: "upload", ctaUrl: "" }, ORG), {
  type: "href",
  href: clientTaskDocsHref(ORG, "t1"),
  external: false,
});
assert.equal(clientTaskTarget({ id: "t1", ctaKind: "access", ctaUrl: "" }, ORG)?.type, "href");
assert.deepEqual(clientTaskTarget({ id: "t1", ctaKind: "link", ctaUrl: "https://docs.google.com/x" }, ORG), {
  type: "href",
  href: "https://docs.google.com/x",
  external: true,
});
assert.equal(clientTaskTarget({ id: "t1", ctaKind: "link", ctaUrl: "" }, ORG), null, "link without address");
assert.equal(clientTaskTarget({ id: "t1", ctaKind: "link", ctaUrl: "javascript:alert(1)" }, ORG), null);
assert.deepEqual(clientTaskTarget({ id: "t1", ctaKind: "none", ctaUrl: "" }, ORG), { type: "report" });

assert.equal(isSafeTaskUrl("https://example.de/doc?id=1"), true);
assert.equal(isSafeTaskUrl("http://example.de"), true);
assert.equal(isSafeTaskUrl("javascript:alert(1)"), false);
assert.equal(isSafeTaskUrl("https://"), false);
assert.equal(isSafeTaskUrl("https://exa mple.de"), false);
assert.equal(isSafeTaskUrl("ftp://example.de"), false);

// --- Rows -------------------------------------------------------------------

const fromRow = clientTaskFromRow({
  id: "t-1",
  organisation_id: ORG,
  template_key: "logo",
  title: " Logo hochladen ",
  description: null,
  duration_minutes: "2",
  due_date: "2026-12-18",
  cta_kind: "upload",
  cta_label: "Hochladen",
  cta_url: "javascript:alert(1)",
  status: "weird",
  reopen_note: null,
  position: 3,
  created_at: "2026-12-01T10:00:00+00:00",
});
assert.equal(fromRow.title, "Logo hochladen");
assert.equal(fromRow.description, "");
assert.equal(fromRow.durationMinutes, 2);
assert.equal(fromRow.dueDate, "2026-12-18");
assert.equal(fromRow.ctaUrl, "", "unsafe address dropped");
assert.equal(fromRow.status, "open", "unknown status falls back to open");
assert.equal(fromRow.templateKey, "logo");
assert.equal(clientTaskFromRow({ cta_kind: "other" }).ctaKind, "none");

const template = clientTaskTemplateFromRow({
  id: "x",
  key: "photos",
  title: "Fotos von Team, Projekten und Betrieb hochladen",
  description: "Querformat und Originalgröße, gern auch vom Handy.",
  duration_minutes: 10,
  cta_kind: "upload",
  cta_label: null,
  position: 20,
  active: true,
});
assert.equal(template.ctaLabel, "");
assert.deepEqual(clientTaskRowFromTemplate(template, { organisationId: ORG, position: 7, createdBy: "u1" }), {
  organisation_id: ORG,
  template_key: "photos",
  title: "Fotos von Team, Projekten und Betrieb hochladen",
  description: "Querformat und Originalgröße, gern auch vom Handy.",
  duration_minutes: 10,
  cta_kind: "upload",
  cta_label: null,
  position: 7,
  created_by: "u1",
});

// --- The client's list ----------------------------------------------------

{
  const today = "2026-12-09";
  const a = task({ title: "A", position: 0, durationMinutes: 2, dueDate: "2026-12-18" });
  const b = task({ title: "B", position: 1, durationMinutes: 10, status: "reported" });
  const c = task({ title: "C", position: 2, durationMinutes: 3, dueDate: "2026-12-07", reopenNote: "Bitte größer." });
  const d = task({ title: "D", position: 3, durationMinutes: 1, status: "done" });
  const e = task({ title: "E", position: 4, durationMinutes: 0 });
  const items = clientTaskItems([e, d, c, b, a], { today, organisationId: ORG });
  assert.deepEqual(
    items.map((item) => item.title),
    ["A", "B", "C", "E"],
    "client order, done left out",
  );
  assert.equal(items[2]!.overdue, true);
  assert.equal(items[2]!.reopenNote, "Bitte größer.");
  assert.equal(items[1]!.reopenNote, "", "no reopen note on reported tasks");

  const summary = summarizeClientTaskItems(items);
  assert.equal(summary.openCount, 3);
  assert.equal(summary.totalMinutes, 5, "only open tasks: 2 + 3 + 0");
  assert.deepEqual(
    summary.entries.map((entry) => [entry.title, entry.number, entry.first, entry.strongTiming]),
    [
      ["A", 1, true, true],
      ["B", null, false, false],
      ["C", 2, false, true],
      ["E", 3, false, false],
    ],
  );

  // After reporting A, C becomes the first task.
  const after = summarizeClientTaskItems(
    items.map((item) => (item.title === "A" ? { ...item, status: "reported" as const } : item)),
  );
  assert.equal(after.openCount, 2);
  assert.equal(after.totalMinutes, 3);
  assert.deepEqual(
    after.entries.filter((entry) => entry.status === "open").map((entry) => [entry.title, entry.number, entry.first]),
    [
      ["C", 1, true],
      ["E", 2, false],
    ],
  );

  // Everything reported: nothing open, the card shows "Alles erledigt".
  const allReported = summarizeClientTaskItems(items.map((item) => ({ ...item, status: "reported" as const })));
  assert.equal(allReported.openCount, 0);
  assert.equal(allReported.totalMinutes, 0);
}

assert.deepEqual(
  sortClientTasks([
    task({ id: "b", position: 1, createdAt: "2026-12-02T00:00:00Z" }),
    task({ id: "a", position: 1, createdAt: "2026-12-01T00:00:00Z" }),
    task({ id: "c", position: 0, createdAt: "2026-12-03T00:00:00Z" }),
  ]).map((t) => t.id),
  ["c", "a", "b"],
);

// --- Order ------------------------------------------------------------------

{
  const list = [
    task({ id: "a", position: 0 }),
    task({ id: "b", position: 1, status: "reported" }),
    task({ id: "x", position: 2, status: "done" }),
    task({ id: "c", position: 5 }),
  ];
  assert.deepEqual(moveClientTask(list, "c", "up"), [
    { id: "c", position: 1 },
    { id: "b", position: 2 },
  ]);
  assert.deepEqual(moveClientTask(list, "a", "down"), [
    { id: "b", position: 0 },
    { id: "a", position: 1 },
    { id: "c", position: 2 },
  ]);
  assert.deepEqual(moveClientTask(list, "a", "up"), [], "first cannot move up");
  assert.deepEqual(moveClientTask(list, "c", "down"), [], "last cannot move down");
  assert.deepEqual(moveClientTask(list, "x", "up"), [], "done tasks are not ordered");
  assert.deepEqual(moveClientTask(list, "nope", "up"), []);
  assert.equal(nextClientTaskPosition(list), 6);
  assert.equal(nextClientTaskPosition([]), 0);
}

// --- Standard list: no second open or reported copy --------------------------

{
  const tpl = (key: string, title: string) => ({ key, title });
  const chosen = [
    tpl("logo", "Logo hochladen"),
    tpl("cms", "Zugang zu WordPress eintragen"),
    tpl("photos", "Fotos hochladen"),
    tpl("testmail", "Testmail bestätigen"),
  ];
  const existing = [
    task({ templateKey: "logo", status: "open" }),
    task({ templateKey: "cms", status: "reported" }),
    task({ templateKey: "photos", status: "done" }),
    task({ templateKey: null, status: "open", title: "Eigene" }),
  ];
  const { add, skipped } = splitTemplatesToAdd(chosen, existing);
  assert.deepEqual(add.map((t) => t.key), ["photos", "testmail"], "done tasks may be added again");
  assert.deepEqual(skipped.map((t) => t.key), ["logo", "cms"]);

  assert.deepEqual(splitTemplatesToAdd(chosen, []).skipped, []);
  assert.deepEqual(
    splitTemplatesToAdd([tpl("logo", "Logo hochladen")], existing),
    { add: [], skipped: [tpl("logo", "Logo hochladen")] },
  );

  assert.equal(addTemplatesResultMessage(2, []), "2 Aufgaben hinzugefügt.");
  assert.equal(addTemplatesResultMessage(1, []), "1 Aufgabe hinzugefügt.");
  assert.equal(
    addTemplatesResultMessage(2, skipped),
    "2 Aufgaben hinzugefügt. 2 übersprungen, weil schon offen oder gemeldet: „Logo hochladen“, „Zugang zu WordPress eintragen“.",
  );
  assert.equal(
    addTemplatesResultMessage(1, [tpl("logo", "Logo hochladen")]),
    "1 Aufgabe hinzugefügt. 1 übersprungen, weil schon offen oder gemeldet: „Logo hochladen“.",
  );
  assert.equal(
    addTemplatesResultMessage(0, [tpl("logo", "Logo hochladen")]),
    "Nichts hinzugefügt: „Logo hochladen“ ist schon offen oder gemeldet.",
  );
  assert.equal(
    addTemplatesResultMessage(0, skipped),
    "Nichts hinzugefügt: Alle 2 sind schon offen oder gemeldet („Logo hochladen“, „Zugang zu WordPress eintragen“).",
  );
}

// --- Admin input ------------------------------------------------------------

{
  const ok = clientTaskInputSchema.safeParse({
    title: "  Text Startseite prüfen ",
    description: "",
    durationMinutes: 10,
    dueDate: "2026-12-18",
    ctaKind: "link",
    ctaLabel: "",
    ctaUrl: "https://docs.google.com/document/d/1",
  });
  assert.ok(ok.success);
  assert.deepEqual(clientTaskRowFromInput(ok.data), {
    title: "Text Startseite prüfen",
    description: "",
    duration_minutes: 10,
    due_date: "2026-12-18",
    cta_kind: "link",
    cta_label: null,
    cta_url: "https://docs.google.com/document/d/1",
  });

  const base = emptyClientTaskInput();
  assert.equal(clientTaskInputSchema.safeParse({ ...base, title: " " }).success, false, "title required");
  assert.equal(clientTaskInputSchema.safeParse({ ...base, title: "x", dueDate: "2026-13-01" }).success, false);
  assert.equal(clientTaskInputSchema.safeParse({ ...base, title: "x", durationMinutes: -1 }).success, false);
  assert.equal(clientTaskInputSchema.safeParse({ ...base, title: "x", durationMinutes: 1.5 }).success, false);
  assert.equal(clientTaskInputSchema.safeParse({ ...base, title: "x", ctaKind: "other" }).success, false);
  assert.equal(
    clientTaskInputSchema.safeParse({ ...base, title: "x", ctaKind: "link", ctaUrl: "javascript:alert(1)" }).success,
    false,
  );
  assert.ok(clientTaskInputSchema.safeParse({ ...base, title: "x", dueDate: "" }).success, "no due date is fine");

  // A link is only stored for kind "link"; empty label and date become NULL.
  assert.deepEqual(
    clientTaskRowFromInput({ ...base, title: "x", ctaKind: "upload", ctaUrl: "https://example.de", dueDate: "" }),
    {
      title: "x",
      description: "",
      duration_minutes: 5,
      due_date: null,
      cta_kind: "upload",
      cta_label: null,
      cta_url: null,
    },
  );

  const round = task({ title: "Rund", dueDate: "2026-12-18", ctaKind: "link", ctaUrl: "https://e.de", ctaLabel: "Los" });
  assert.deepEqual(clientTaskInputFromTask(round), {
    title: "Rund",
    description: "",
    durationMinutes: 5,
    dueDate: "2026-12-18",
    ctaKind: "link",
    ctaLabel: "Los",
    ctaUrl: "https://e.de",
  });

  assert.equal(reopenNoteSchema.safeParse("  ").success, false, "reopen needs a note");
  assert.equal(reopenNoteSchema.safeParse(" Bitte als SVG. ").data, "Bitte als SVG.");
}

// --- E-mail -----------------------------------------------------------------

assert.deepEqual(clientTaskReportRecipients("lead@agentur.de", ["a@x.de"]), ["lead@agentur.de"]);
assert.deepEqual(clientTaskReportRecipients(" ", ["a@x.de", " b@x.de ", "a@x.de"]), ["a@x.de", "b@x.de"]);
assert.deepEqual(clientTaskReportRecipients(null, []), []);

assert.equal(
  clientTaskReportedSubject("Muster Bau GmbH", "Logo hochladen"),
  "Kundenbereich: Muster Bau GmbH hat „Logo hochladen“ als erledigt gemeldet",
);
assert.equal(clientTaskPortalUrl("https://app.example.de/", ORG), `https://app.example.de/dashboard/kundenbereich?org=${ORG}`);
{
  const text = clientTaskReportedText({
    organisationName: "Muster Bau GmbH",
    taskTitle: "Logo hochladen",
    reporter: "kunde@muster.de",
    via: "upload",
    portalUrl: "https://app.example.de/dashboard/kundenbereich?org=1",
  });
  assert.ok(text.includes("„Logo hochladen“"));
  assert.ok(text.includes("automatisch beim Hochladen"));
  assert.ok(text.includes("Gemeldet von: kunde@muster.de"));
  assert.ok(text.includes("https://app.example.de/dashboard/kundenbereich?org=1"));
  const buttonText = clientTaskReportedText({
    organisationName: "X",
    taskTitle: "Y",
    reporter: null,
    via: "button",
    portalUrl: "u",
  });
  assert.ok(buttonText.includes("„Als erledigt melden“"));
  assert.ok(!buttonText.includes("Gemeldet von"));
}

// --- Errors -----------------------------------------------------------------

assert.equal(isMissingClientTasksSchema({ code: "42P01", message: "" }), true);
assert.equal(isMissingClientTasksSchema({ code: "PGRST202", message: "" }), true);
assert.equal(
  isMissingClientTasksSchema({ message: 'relation "public.dt_client_tasks" does not exist' }),
  true,
);
assert.equal(isMissingClientTasksSchema({ code: "23505", message: "duplicate" }), false);
assert.equal(isMissingClientTasksSchema(null), false);
assert.match(clientTaskErrorMessage({ message: "task_not_found" }), /gibt es nicht mehr/);
assert.match(clientTaskErrorMessage({ code: "42P01", message: "" }), /20261211_dt_client_tasks\.sql/);

console.log("test-client-portal-tasks: ok");
