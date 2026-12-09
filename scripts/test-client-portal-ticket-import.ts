/**
 * Kundenbereich, "Was wir zuletzt für Sie gemacht haben" and "Meilenstein erreicht": reading the
 * ticket export (CSV and Excel fixtures), column mapping, dates, status, preview and the rows the
 * import writes; plus milestone and feed selection.
 * Fixtures: scripts/fixtures/client-portal-ticket-export.{csv,xlsx} (the .xlsx has real date
 * cells, which Excel stores as serial numbers) and client-portal-ticket-export-commas.csv (";" as
 * separator, texts full of unquoted commas, as German Excel writes them).
 * Run: npx tsx scripts/test-client-portal-ticket-import.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import * as XLSX from "xlsx";

import {
  buildTicketImportPreview,
  chunkTicketImportRows,
  decodeCsvBytes,
  detectCsvSeparator,
  guessTicketImportMapping,
  isTicketImportFileName,
  isTicketImportMappingComplete,
  normalizeTicketImportMapping,
  parseTicketDate,
  readRequestBodyUpTo,
  readTicketImportFile,
  TICKET_IMPORT_MAX_ROWS,
  TICKET_IMPORT_SHEET_ROWS,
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
const commasText = readFileSync(path.join(fixtures, "client-portal-ticket-export-commas.csv"), "utf8");

/** An .xlsx in memory: one sheet "Tickets", optionally in the 1904 date system. */
function xlsxFile(rows: XLSX.CellObject[][] | unknown[][], options: { date1904?: boolean } = {}): Uint8Array {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows as unknown[][]), "Tickets");
  if (options.date1904) workbook.Workbook = { WBProps: { date1904: true } };
  return new Uint8Array(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer);
}

async function main() {
  // --- File names and decoding -----------------------------------------------------

  assert.ok(isTicketImportFileName("Export Dezember.XLSX"));
  assert.ok(isTicketImportFileName("tickets.csv"));
  assert.equal(isTicketImportFileName("alt.xls"), false, "no old .xls");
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
  assert.equal(csv.truncated, false);
  assert.equal(csv.date1904, false);
  assert.equal(csv.rows[0]![0], "4711", "CSV cells stay text");
  assert.equal(csv.rows[0]![2], "Anfragen aus dem Kontaktformular kommen wieder an; die Testmail an Sie ist raus.");
  assert.equal(csv.rows[1]![1], "Seite „Leistungen“ überarbeitet");
  assert.equal(csv.rows[2]![5], null, "empty cells are null");
  // Row numbers as in the file: line 9 is empty, the last ticket is on line 10.
  assert.deepEqual(csv.rowNumbers, [2, 3, 4, 5, 6, 7, 8, 10]);

  // The same file as German Excel saves it (Windows-1252) reads the same.
  const csvCp1252 = await readTicketImportFile(
    new Uint8Array(Buffer.from(readFileSync(path.join(fixtures, "client-portal-ticket-export.csv"), "utf8"), "latin1")),
    "export.csv",
  );
  assert.equal(csvCp1252.rows[6]![2], "Öffnungszeiten über die Feiertage");

  // --- CSV separator: from the header line only ------------------------------------------

  assert.equal(detectCsvSeparator("a;b;c\n1,2,3,4,5,6,7\n"), ";", "commas in the data do not count");
  assert.equal(detectCsvSeparator("a,b,c\n1;2\n"), ",");
  assert.equal(detectCsvSeparator("a\tb\tc\r\n1,2\r\n"), "\t");
  assert.equal(detectCsvSeparator('"x;y;z",b,c\n'), ",", "separators inside quotes do not count");
  assert.equal(detectCsvSeparator('"Titel\nmit; Umbruch",Status\n'), ",", "a quoted line break is no line end");
  assert.equal(detectCsvSeparator("\n\n;;;\nTitel,Status\n"), ",", "empty and separator-only lines are skipped");
  assert.equal(detectCsvSeparator("sep=,\nTitel;Status;Datum\n"), ",", "Excel's sep= line wins");
  assert.equal(detectCsvSeparator("Titel\nA, B, C\n"), ";", "one column: no comma split of the data");
  assert.equal(detectCsvSeparator("a;b,c\n"), ";", "tie: semicolon");

  // The fixture really trips the guess of `xlsx` (most frequent character in the first 1 KB)...
  const unguided = XLSX.read(commasText, { type: "string", raw: true });
  const unguidedHeader = XLSX.utils.sheet_to_json<unknown[]>(unguided.Sheets[unguided.SheetNames[0]!]!, { header: 1 })[0]!;
  assert.notEqual(unguidedHeader.length, 5, "without FS the header is not split into its 5 columns");
  // ...and is read right with the separator from its header line.
  const commas = await readTicketImportFile(new Uint8Array(Buffer.from(commasText, "utf8")), "export-semikolon.csv");
  assert.deepEqual(commas.headers, ["Ticket-Nr.", "Betreff, kurz", "Beschreibung", "Status", "Erledigt am"]);
  assert.equal(commas.rows.length, 4);
  assert.equal(
    commas.rows[0]![2],
    "Meta-Titel, Beschreibungen, Alt-Texte, Überschriften, interne Links, Weiterleitungen, Sitemap geprüft, angepasst und eingereicht",
  );
  assert.equal(commas.rows[2]![2], "Komprimiert; WebP, Lazy Loading, Größen, Zuschnitte, Bildtitel", "quoted ; stays text");
  const commasPreview = buildTicketImportPreview(commas, guessTicketImportMapping(commas.headers), []);
  assert.deepEqual(
    commasPreview.rows.map((row) => [row.externalRef, row.title, row.happenedOn, row.preselected]),
    [
      ["5101", "SEO, Texte, Bilder", "2026-12-02", true],
      ["5102", "Formular, Mail", "2026-12-03", false],
      ["5103", "Bilder, Galerie", "2026-12-04", false],
      ["5104", "Ladezeit, Caching, CDN", "2026-12-05", true],
    ],
    "Won't fix and Fertig zur Abnahme are not pre-checked",
  );

  const withSepLine = await readTicketImportFile(
    new Uint8Array(Buffer.from("sep=;\r\nTitel;Datum\r\nA, B, C, D;01.12.2026\r\n", "utf8")),
    "sep.csv",
  );
  assert.deepEqual(withSepLine.headers, ["Titel", "Datum"]);
  assert.deepEqual(withSepLine.rows, [["A, B, C, D", "01.12.2026"]]);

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
  // 1904 date system (old Mac Excel): the same day is 1462 lower.
  assert.equal(parseTicketDate(44903, { date1904: true }), "2026-12-09");
  assert.equal(parseTicketDate(44903), "2022-12-08", "read as 1900 it is 4 years and a day off");
  assert.equal(parseTicketDate("09.12.2026", { date1904: true }), "2026-12-09", "texts are not shifted");
  assert.equal(parseTicketDate(24106, { date1904: true }), null, "before 1970 is still no date");

  // --- Status --------------------------------------------------------------------------

  const doneStatuses = [
    "Erledigt",
    "done",
    "Geschlossen",
    "CLOSED",
    "Resolved",
    "Abgeschlossen",
    "Gelöst",
    "Geschlossen (gelöst)",
    "Closed (Fixed)",
    "Fertig",
    "05 – Erledigt",
    " erledigt ✓ ",
  ];
  for (const done of doneStatuses) {
    assert.equal(ticketStatusLooksDone(done), true, done);
  }
  const notDoneStatuses = [
    "In Arbeit",
    "Offen",
    "Nicht erledigt",
    "Not done",
    "Unresolved",
    "Wieder geöffnet",
    "Closed – rejected",
    "Closed – Won't fix",
    "Closed - Won’t Fix",
    "Closed (Wontfix)",
    "Fertig zur Abnahme",
    "Bereit zur Abnahme",
    "Zu erledigen",
    "Abgelehnt",
    "Geschlossen (Duplikat)",
    "Erledigt, Kunde informiert",
    "",
    "  ",
    null,
  ];
  for (const open of notDoneStatuses) {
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
  assert.equal(byRow.get(10)!.error, "Kein Datum");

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
  assert.equal(xlsx.date1904, false);
  assert.deepEqual(xlsx.rowNumbers, [2, 3, 4, 5, 6]);

  // Empty rows above and between: row numbers stay those Excel shows.
  const gaps = await readTicketImportFile(
    xlsxFile([[], ["Titel", "Datum"], [], ["A", 46365], ["B", 46366]]),
    "luecken.xlsx",
  );
  assert.deepEqual(gaps.headers, ["Titel", "Datum"]);
  assert.deepEqual(gaps.rowNumbers, [4, 5]);

  // The same dates in a workbook saved in the 1904 date system.
  const dated = (serial: number): XLSX.CellObject => ({ t: "n", v: serial, z: "dd.mm.yyyy" });
  const mac = await readTicketImportFile(
    xlsxFile(
      [
        [{ t: "s", v: "Titel" }, { t: "s", v: "Erledigt am" }],
        [{ t: "s", v: "Kontaktformular" }, dated(46359 - 1462)],
        [{ t: "s", v: "Startseite" }, dated(46365 - 1462)],
      ],
      { date1904: true },
    ),
    "mac.xlsx",
  );
  assert.equal(mac.date1904, true);
  const macPreview = buildTicketImportPreview(mac, guessTicketImportMapping(mac.headers), []);
  assert.deepEqual(
    macPreview.rows.map((row) => row.happenedOn),
    ["2026-12-03", "2026-12-09"],
    "1904 workbook: dates are not 4 years and a day early",
  );

  // --- Limits: only .xlsx (zip) goes to the Excel reader; long sheets are cut while reading ------

  await assert.rejects(readTicketImportFile(csvBytes, "export.xls"), /Excel-Datei \(\.xlsx\)/);
  await assert.rejects(
    readTicketImportFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), "alt-umbenannt.xlsx"),
    /keine \.xlsx-Datei/,
    "an old .xls renamed to .xlsx never reaches the .xls reader",
  );
  await assert.rejects(readTicketImportFile(csvBytes, "export.xlsx"), /keine \.xlsx-Datei/);

  const longRows = [["Titel", "Datum"], ...Array.from({ length: TICKET_IMPORT_SHEET_ROWS + 500 }, (_, i) => [`Ticket ${i}`, 46365])];
  const longXlsx = await readTicketImportFile(xlsxFile(longRows), "lang.xlsx");
  assert.equal(longXlsx.rows.length, TICKET_IMPORT_MAX_ROWS);
  assert.equal(longXlsx.truncated, true);
  assert.equal(longXlsx.rows.at(-1)![0], `Ticket ${TICKET_IMPORT_MAX_ROWS - 1}`);

  const longCsv = await readTicketImportFile(
    new Uint8Array(Buffer.from(longRows.map((r) => r.join(";")).join("\n"), "utf8")),
    "lang.csv",
  );
  assert.equal(longCsv.rows.length, TICKET_IMPORT_MAX_ROWS);
  assert.equal(longCsv.truncated, true);

  // Upload body: read with a cap, then parsed as multipart (what the route does).
  const form = new FormData();
  form.set("organisationId", "22222222-2222-4222-8222-222222222222");
  form.set("file", new File([csvBytes], "export.csv", { type: "text/csv" }));
  const upload = new Request("http://localhost/upload", { method: "POST", body: form });
  const contentType = upload.headers.get("content-type") ?? "";
  const uploaded = await readRequestBodyUpTo(upload, 64 * 1024);
  assert.ok(uploaded, "a small upload is read");
  const parsed = await new Response(uploaded, { headers: { "content-type": contentType } }).formData();
  assert.equal(parsed.get("organisationId"), "22222222-2222-4222-8222-222222222222");
  const parsedFile = parsed.get("file");
  assert.ok(parsedFile instanceof File);
  assert.equal(parsedFile.name, "export.csv");
  assert.deepEqual(new Uint8Array(await parsedFile.arrayBuffer()), csvBytes);

  let pulled = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1;
      controller.enqueue(new Uint8Array(64 * 1024));
    },
  });
  const huge = new Request("http://localhost/upload", {
    method: "POST",
    body: endless,
    headers: { "content-length": "10" },
    duplex: "half",
  } as RequestInit);
  assert.equal(await readRequestBodyUpTo(huge, 256 * 1024), null, "too long, whatever Content-Length says");
  assert.ok(pulled <= 6, `stops reading at the limit (pulled ${pulled} chunks)`);
  assert.equal((await readRequestBodyUpTo(new Request("http://localhost/x", { method: "POST" }), 10))?.byteLength, 0);

  // Exactly the limit is not cut.
  const fullCsv = await readTicketImportFile(
    new Uint8Array(Buffer.from(longRows.slice(0, TICKET_IMPORT_MAX_ROWS + 1).map((r) => r.join(";")).join("\n"), "utf8")),
    "voll.csv",
  );
  assert.equal(fullCsv.rows.length, TICKET_IMPORT_MAX_ROWS);
  assert.equal(fullCsv.truncated, false);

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
  assert.equal(many.truncated, true);
  assert.equal(ticketSheetFromRows([["Titel"], ["A"]], "x.csv", "x", { cut: true }).truncated, true, "the reader stopped early");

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
