/**
 * Kundenbereich, "Was wir zuletzt für Sie gemacht haben" and "Meilenstein erreicht": reading the
 * ticket export (CSV and Excel fixtures), column mapping, dates, status, preview and the rows the
 * import writes; plus milestone and feed selection.
 * Fixtures: scripts/fixtures/client-portal-ticket-export.{csv,xlsx} (the .xlsx has real date
 * cells, which Excel stores as serial numbers).
 * Run: npx tsx scripts/test-client-portal-ticket-import.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  buildTicketImportPreview,
  chunkTicketImportRows,
  decodeCsvBytes,
  guessTicketImportMapping,
  isTicketImportFileName,
  isTicketImportMappingComplete,
  normalizeTicketImportMapping,
  parseTicketDate,
  readTicketImportFile,
  TICKET_IMPORT_MAX_ROWS,
  ticketCellText,
  ticketImportInsertRows,
  ticketImportMappingMissingColumns,
  ticketImportMappingSchema,
  ticketImportResultMessage,
  ticketImportRowFromPreview,
  ticketImportRowsSchema,
  ticketSheetFromRows,
  ticketStatusLooksDone,
  TicketImportFileError,
  type TicketImportMapping,
} from "../lib/dt/client-portal/ticket-import";
import {
  addDaysIso,
  clientFeedUpdates,
  clientMilestoneEyebrow,
  clientUpdateFromRow,
  clientUpdateInputSchema,
  clientUpdateRowFromInput,
  clientUpdatesFromRows,
  formatClientUpdateDate,
  isMissingClientUpdatesSchema,
  latestClientMilestone,
  milestoneWindowStart,
  type ClientUpdate,
} from "../lib/dt/client-portal/updates";

const fixtures = path.join(__dirname, "fixtures");
const csvBytes = new Uint8Array(readFileSync(path.join(fixtures, "client-portal-ticket-export.csv")));
const xlsxBytes = new Uint8Array(readFileSync(path.join(fixtures, "client-portal-ticket-export.xlsx")));

async function main() {
  // --- File names and decoding -----------------------------------------------------

  assert.ok(isTicketImportFileName("Export Dezember.XLSX"));
  assert.ok(isTicketImportFileName("tickets.csv"));
  assert.ok(isTicketImportFileName("alt.xls"));
  assert.equal(isTicketImportFileName("tickets.pdf"), false);

  const umlauts = "Betreff;Status\nGröße ändern;erledigt\n";
  const latin1 = new Uint8Array(Buffer.from(umlauts, "latin1"));
  assert.equal(decodeCsvBytes(latin1), umlauts, "Windows-1252 (German Excel) is read correctly");
  assert.equal(decodeCsvBytes(new Uint8Array(Buffer.from(umlauts, "utf8"))), umlauts);
  assert.equal(decodeCsvBytes(new Uint8Array(Buffer.from(`﻿${umlauts}`, "utf8"))), umlauts, "BOM is dropped");

  // --- CSV fixture -----------------------------------------------------------------

  const csv = await readTicketImportFile(csvBytes, "client-portal-ticket-export.csv");
  assert.deepEqual(csv.headers, [
    "Ticket-Nr.",
    "Betreff",
    "Beschreibung",
    "Status",
    "Erstellt am",
    "Erledigt am",
    "Bearbeiter",
  ]);
  assert.equal(csv.rows.length, 8, "the empty line is dropped");
  assert.equal(csv.totalRows, 8);
  assert.equal(csv.truncated, false);
  assert.equal(csv.rows[0]![0], "4711", "CSV cells stay text");
  assert.equal(csv.rows[0]![2], "Anfragen aus dem Kontaktformular kommen wieder an; die Testmail an Sie ist raus.");
  assert.equal(csv.rows[1]![1], "Seite „Leistungen“ überarbeitet");
  assert.equal(csv.rows[2]![5], null, "empty cells are null");
  // The CSV reader skips the empty line 9 itself, so the last row counts as 9 (Excel files keep
  // their row numbers, see below).
  assert.deepEqual(csv.rowNumbers, [2, 3, 4, 5, 6, 7, 8, 9]);

  // The same file as German Excel saves it (Windows-1252) reads the same.
  const csvCp1252 = await readTicketImportFile(
    new Uint8Array(Buffer.from(readFileSync(path.join(fixtures, "client-portal-ticket-export.csv"), "utf8"), "latin1")),
    "export.csv",
  );
  assert.equal(csvCp1252.rows[6]![2], "Öffnungszeiten über die Feiertage");

  // --- Mapping ---------------------------------------------------------------------

  const guessed = guessTicketImportMapping(csv.headers);
  assert.deepEqual(guessed, {
    date: "Erledigt am",
    title: "Betreff",
    text: "Beschreibung",
    ticketId: "Ticket-Nr.",
    status: "Status",
  } satisfies TicketImportMapping);
  assert.ok(isTicketImportMappingComplete(guessed, csv.headers));

  // A saved mapping wins where its columns exist; the rest is guessed; no column twice.
  const saved = guessTicketImportMapping(csv.headers, {
    date: "Erstellt am",
    title: "Betreff",
    text: "Gibt es nicht mehr",
    ticketId: null,
    status: null,
  });
  assert.equal(saved.date, "Erstellt am");
  assert.equal(saved.text, "Beschreibung");
  assert.equal(saved.ticketId, "Ticket-Nr.");

  assert.deepEqual(
    guessTicketImportMapping(["ID", "Summary", "Description", "State", "Created", "Resolved"]),
    { date: "Resolved", title: "Summary", text: "Description", ticketId: "ID", status: "State" },
  );
  const sparse = guessTicketImportMapping(["Spalte A", "Notiz"]);
  assert.equal(sparse.date, null);
  assert.equal(sparse.text, "Notiz");
  assert.equal(isTicketImportMappingComplete(sparse, ["Spalte A", "Notiz"]), false);

  assert.deepEqual(ticketImportMappingMissingColumns({ ...guessed, text: "Weg" }, csv.headers), ["text"]);
  assert.deepEqual(normalizeTicketImportMapping({ date: " Datum ", title: "", foo: "x", status: 3 }), {
    date: "Datum",
    title: null,
    text: null,
    ticketId: null,
    status: null,
  });
  assert.deepEqual(normalizeTicketImportMapping(null), normalizeTicketImportMapping({}));
  assert.equal(ticketImportMappingSchema.safeParse(guessed).success, true);
  assert.equal(ticketImportMappingSchema.safeParse({ ...guessed, title: "" }).success, false);

  // --- Dates -----------------------------------------------------------------------

  assert.equal(parseTicketDate("09.12.2026"), "2026-12-09");
  assert.equal(parseTicketDate("9.12.26"), "2026-12-09");
  assert.equal(parseTicketDate("07.12.2026 16:40"), "2026-12-07");
  assert.equal(parseTicketDate("07.12.2026, 16:40 Uhr"), "2026-12-07");
  assert.equal(parseTicketDate("2026-12-08"), "2026-12-08");
  assert.equal(parseTicketDate("2026-12-08T10:00:00Z"), "2026-12-08");
  assert.equal(parseTicketDate(46365), "2026-12-09", "Excel serial");
  assert.equal(parseTicketDate(46365.75), "2026-12-09", "the time part of a serial is ignored");
  assert.equal(parseTicketDate("46365"), "2026-12-09", "serial stored as text");
  assert.equal(parseTicketDate("31.02.2026"), null);
  assert.equal(parseTicketDate("12/09/2026"), null, "US dates are ambiguous");
  assert.equal(parseTicketDate(4711), null, "a small number is no date");
  assert.equal(parseTicketDate(""), null);
  assert.equal(parseTicketDate(null), null);
  assert.equal(parseTicketDate(true), null);

  // --- Status --------------------------------------------------------------------------

  for (const done of ["Erledigt", "done", "Geschlossen", "CLOSED", "Resolved", "Gelöst", "Geschlossen (gelöst)"]) {
    assert.equal(ticketStatusLooksDone(done), true, done);
  }
  for (const open of ["In Arbeit", "Offen", "Nicht erledigt", "Not done", "Unresolved", "Wieder geöffnet", "Closed – rejected", "Geschlossen (Duplikat)", "", null]) {
    assert.equal(ticketStatusLooksDone(open), false, String(open));
  }

  assert.equal(ticketCellText(4711), "4711");
  assert.equal(ticketCellText(12.5), "12,5");
  assert.equal(ticketCellText(true), "ja");
  assert.equal(ticketCellText(null), "");

  // --- Preview ---------------------------------------------------------------------------

  const preview = buildTicketImportPreview(csv, guessed, ["4712"]);
  const byRow = new Map(preview.rows.map((row) => [row.rowNumber, row]));
  assert.equal(preview.rows.length, 8);

  const r4711 = byRow.get(2)!;
  assert.equal(r4711.happenedOn, "2026-12-03");
  assert.equal(r4711.externalRef, "4711");
  assert.equal(r4711.done, true);
  assert.equal(r4711.preselected, true);

  assert.equal(byRow.get(3)!.duplicate, "existing", "4712 was imported before");
  assert.equal(byRow.get(3)!.preselected, false);

  const inProgress = byRow.get(4)!;
  assert.equal(inProgress.error, "Kein Datum", "4713 has no done date");
  assert.equal(inProgress.selectable, false);

  assert.equal(byRow.get(5)!.happenedOn, "2026-12-08");
  assert.equal(byRow.get(5)!.preselected, true);

  assert.equal(byRow.get(6)!.done, false, "Nicht erledigt");
  assert.equal(byRow.get(7)!.duplicate, "file", "4711 a second time in the file");
  assert.equal(byRow.get(8)!.happenedOn, "2026-12-09");
  assert.equal(byRow.get(9)!.error, "Kein Datum");

  assert.deepEqual(preview.counts, { total: 8, selectable: 3, preselected: 3, duplicates: 2, errors: 3 });

  // Without a status column nothing is pre-checked.
  const noStatus = buildTicketImportPreview(csv, { ...guessed, status: null }, []);
  assert.equal(noStatus.counts.preselected, 0);
  assert.equal(noStatus.counts.selectable, 4);

  // Date column with a value that is no date.
  const badDate = buildTicketImportPreview(
    ticketSheetFromRows([["Datum", "Titel"], ["bald", "Etwas"]], "x.csv", "x"),
    { date: "Datum", title: "Titel", text: null, ticketId: null, status: null },
    [],
  );
  assert.equal(badDate.rows[0]!.error, "Datum nicht erkannt („bald“)");

  // Rows → import.
  const picked = preview.rows.filter((row) => row.preselected).map(ticketImportRowFromPreview);
  assert.equal(picked.length, 3);
  assert.ok(picked.every(Boolean));
  assert.equal(ticketImportRowFromPreview(byRow.get(3)!), null, "duplicates are never imported");
  const importRows = picked.filter((row): row is NonNullable<typeof row> => row !== null);
  assert.equal(ticketImportRowsSchema.safeParse(importRows).success, true);
  assert.equal(ticketImportRowsSchema.safeParse([]).success, false);
  const inserts = ticketImportInsertRows(importRows, {
    organisationId: "22222222-2222-4222-8222-222222222222",
    createdBy: "33333333-3333-4333-8333-333333333333",
  });
  assert.deepEqual(inserts[0], {
    organisation_id: "22222222-2222-4222-8222-222222222222",
    happened_on: "2026-12-03",
    title: "Kontaktformular repariert",
    text: "Anfragen aus dem Kontaktformular kommen wieder an; die Testmail an Sie ist raus.",
    external_ref: "4711",
    source: "ticket_export",
    is_milestone: false,
    visible: true,
    created_by: "33333333-3333-4333-8333-333333333333",
  });

  assert.deepEqual(
    chunkTicketImportRows([1, 2, 3, 4, 5], 2),
    [[1, 2], [3, 4], [5]],
  );
  assert.equal(ticketImportResultMessage(3, 0), "3 Einträge importiert.");
  assert.equal(ticketImportResultMessage(1, 2), "1 Eintrag importiert, 2 übersprungen (gab es schon).");
  assert.equal(ticketImportResultMessage(0, 2), "Nichts importiert: 2 Einträge gab es schon.");

  // --- Excel fixture: first sheet, dates as serial numbers ---------------------------------

  const xlsx = await readTicketImportFile(xlsxBytes, "client-portal-ticket-export.xlsx");
  assert.equal(xlsx.sheetName, "Tickets", "only the first sheet");
  assert.deepEqual(xlsx.headers, ["Ticket-Nr.", "Betreff", "Beschreibung", "Status", "Erstellt am", "Erledigt am"]);
  assert.equal(xlsx.rows.length, 5);
  assert.equal(typeof xlsx.rows[0]![5], "number", "date cells come as Excel serials");
  const xlsxPreview = buildTicketImportPreview(xlsx, guessTicketImportMapping(xlsx.headers), []);
  assert.deepEqual(
    xlsxPreview.rows.map((row) => [row.externalRef, row.happenedOn, row.preselected]),
    [
      ["4711", "2026-12-03", true],
      ["4712", "2026-12-07", true],
      ["4713", null, false],
      ["4714", "2026-12-08", true],
      ["4716", "2026-12-09", true],
    ],
  );

  // --- Sheet edge cases ----------------------------------------------------------------------

  const odd = ticketSheetFromRows(
    [[], [null, "  "], ["Titel", null, "Titel", null], ["A", "x", "B", null], [null, null, null, null]],
    "odd.csv",
    "odd",
  );
  assert.deepEqual(odd.headers, ["Titel", "Spalte B", "Titel (2)"], "empty and duplicate headers get names");
  assert.deepEqual(odd.rows, [["A", "x", "B"]]);
  assert.deepEqual(odd.rowNumbers, [4]);

  const many = ticketSheetFromRows(
    [["Titel"], ...Array.from({ length: TICKET_IMPORT_MAX_ROWS + 5 }, (_, i) => [`Ticket ${i}`])],
    "many.csv",
    "many",
  );
  assert.equal(many.rows.length, TICKET_IMPORT_MAX_ROWS);
  assert.equal(many.totalRows, TICKET_IMPORT_MAX_ROWS + 5);
  assert.equal(many.truncated, true);

  await assert.rejects(readTicketImportFile(new Uint8Array(), "leer.csv"), TicketImportFileError);
  await assert.rejects(readTicketImportFile(csvBytes, "export.pdf"), TicketImportFileError);
  await assert.rejects(readTicketImportFile(new Uint8Array(Buffer.from("\n\n")), "leer.csv"), /leer/);

  // --- Updates: rows, milestone, feed --------------------------------------------------------

  const base = {
    organisation_id: "22222222-2222-4222-8222-222222222222",
    text: "",
    is_milestone: false,
    source: "manual",
    external_ref: null,
    visible: true,
    created_at: "2026-12-01T10:00:00+00:00",
    updated_at: "2026-12-01T10:00:00+00:00",
  };
  const rows = [
    { ...base, id: "a", happened_on: "2026-12-08", title: "Ladezeit verbessert" },
    { ...base, id: "b", happened_on: "2026-12-05", title: "Website ist online", is_milestone: true },
    { ...base, id: "c", happened_on: "2026-12-09", title: "Versteckt", visible: false, is_milestone: true },
    { ...base, id: "d", happened_on: "2026-12-24", title: "Zukunft", is_milestone: true },
    { ...base, id: "e", happened_on: "2026-09-01", title: "Alter Meilenstein", is_milestone: true },
    { ...base, id: "f", happened_on: "2026-12-08", title: "Später eingetragen", created_at: "2026-12-08T09:00:00+00:00" },
    { ...base, id: "g", happened_on: "2026-12-01", title: "Kick-off", source: "ticket_export", external_ref: "4700" },
    { ...base, id: "h", happened_on: "2026-11-20", title: "Fragebogen ausgewertet" },
    { ...base, id: "", happened_on: "2026-11-20", title: "ohne id" },
    { ...base, id: "i", happened_on: "kein Datum", title: "ohne Datum" },
  ];
  const updates = clientUpdatesFromRows(rows);
  assert.equal(updates.length, 8, "rows without id or date are dropped");
  const ticket = updates.find((update) => update.id === "g")!;
  assert.equal(ticket.source, "ticket_export");
  assert.equal(ticket.externalRef, "4700");
  assert.equal(clientUpdateFromRow({ ...rows[0]!, source: "x" })!.source, "manual");

  const today = "2026-12-09";
  assert.equal(addDaysIso(today, -60), "2026-10-10");
  assert.equal(addDaysIso("2027-03-01", -1), "2027-02-28");
  assert.equal(milestoneWindowStart(today), "2026-10-10");

  const milestone = latestClientMilestone(updates, today);
  assert.equal(milestone?.id, "b", "hidden, future and older than 60 days do not count");
  assert.equal(latestClientMilestone(updates, "2026-12-24")?.id, "d", "a milestone counts from its day on");
  const withoutFuture = updates.filter((update) => update.id !== "d");
  assert.equal(latestClientMilestone(withoutFuture, "2027-02-03")?.id, "b", "day 60 still counts");
  assert.equal(latestClientMilestone(withoutFuture, "2027-02-04"), null, "after 60 days it is gone");
  assert.equal(clientMilestoneEyebrow(milestone!), "Meilenstein erreicht · 5. Dezember 2026");

  const feed = clientFeedUpdates(updates, today);
  assert.deepEqual(
    feed.map((update: ClientUpdate) => update.id),
    ["f", "a", "b", "g", "h"],
    "newest first; same day: later entered first; hidden and future left out; at most 5",
  );
  assert.equal(formatClientUpdateDate("2026-12-08"), "08.12.2026");

  const input = clientUpdateInputSchema.parse({
    happenedOn: "2026-12-09",
    title: "  Neue Seite  ",
    text: "",
    isMilestone: true,
    visible: true,
  });
  assert.deepEqual(clientUpdateRowFromInput(input), {
    happened_on: "2026-12-09",
    title: "Neue Seite",
    text: "",
    is_milestone: true,
    visible: true,
  });
  assert.equal(clientUpdateInputSchema.safeParse({ ...input, happenedOn: "09.12.2026" }).success, false);
  assert.equal(clientUpdateInputSchema.safeParse({ ...input, title: " " }).success, false);

  assert.equal(isMissingClientUpdatesSchema({ code: "42P01", message: 'relation "dt_client_updates" does not exist' }), true);
  assert.equal(
    isMissingClientUpdatesSchema({ code: "42703", message: "column dt_client_portal.ticket_import_mapping does not exist" }),
    true,
  );
  assert.equal(isMissingClientUpdatesSchema({ code: "23505", message: "duplicate key" }), false);
  assert.equal(isMissingClientUpdatesSchema(null), false);

  console.log("test-client-portal-ticket-import: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
