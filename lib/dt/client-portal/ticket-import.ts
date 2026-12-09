/**
 * Import of "Was wir zuletzt für Sie gemacht haben" from the export of our ticket system
 * (Excel or CSV, one file per client). Its exact format is not known yet, so the admin maps the
 * columns by their header (date, title, optional text, ticket number and status); the mapping is
 * saved per organisation in `dt_client_portal.ticket_import_mapping` and guessed from the
 * headers when there is none.
 *
 * Flow: readTicketImportFile (server, first sheet, header row) → guessTicketImportMapping →
 * buildTicketImportPreview (one row per ticket, pre-checked only when the status looks done) →
 * the checked rows are imported as source 'ticket_export' with external_ref = ticket number,
 * skipping tickets imported before.
 *
 * Everything but readTicketImportFile is pure and safe in client components; `xlsx` is only
 * loaded inside readTicketImportFile. Covered by scripts/test-client-portal-ticket-import.ts.
 */
import type { WorkBook } from "xlsx";
import { z } from "zod";

import { isIsoDate } from "@/lib/dt/client-portal/phases";
import { CLIENT_UPDATE_TEXT_MAX, CLIENT_UPDATE_TITLE_MAX } from "@/lib/dt/client-portal/updates";

export const TICKET_IMPORT_FIELDS = ["date", "title", "text", "ticketId", "status"] as const;
export type TicketImportField = (typeof TICKET_IMPORT_FIELDS)[number];

export const TICKET_IMPORT_REQUIRED_FIELDS = ["date", "title"] as const satisfies readonly TicketImportField[];

export const TICKET_IMPORT_FIELD_LABELS: Record<TicketImportField, string> = {
  date: "Datum",
  title: "Titel",
  text: "Text",
  ticketId: "Ticket-Nr.",
  status: "Status",
};

export const TICKET_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
/** Rows read from one file; more are cut off with a note. */
export const TICKET_IMPORT_MAX_ROWS = 1000;
/**
 * Sheet rows `xlsx` parses at most: the data rows plus room for the header and a few empty rows.
 * Rows below are not parsed at all, so a long export costs no more than this.
 */
export const TICKET_IMPORT_SHEET_ROWS = TICKET_IMPORT_MAX_ROWS + 50;
/** Rows per import request (keeps each request small). */
export const TICKET_IMPORT_BATCH_SIZE = 100;
/**
 * .xlsx and CSV only, no old .xls: xlsx 0.18.5 has a known flaw with crafted files
 * (CVE-2023-30533), so it gets as few formats as possible. readTicketImportFile also checks the
 * content, since `xlsx` picks its reader by content, not by name.
 */
export const TICKET_IMPORT_EXTENSIONS = [".xlsx", ".csv"] as const;
const MAX_HEADER_LENGTH = 200;
const MAX_REF_LENGTH = 200;

export type TicketCell = string | number | boolean | null;

export type TicketSheet = {
  fileName: string;
  sheetName: string;
  /** Unique, never empty ("Spalte C" for a column without header). */
  headers: string[];
  /** Data rows below the header, each as long as `headers`. */
  rows: TicketCell[][];
  /** Row number of each data row as Excel (or, for CSV, an editor) shows it, empty rows counted. */
  rowNumbers: number[];
  /** The file has more rows than were read (more than TICKET_IMPORT_MAX_ROWS). */
  truncated: boolean;
  /** Excel file in the 1904 date system (old Mac Excel): its date numbers count from 1904. */
  date1904: boolean;
};

/** Header name per field; null when the field is not mapped. */
export type TicketImportMapping = Record<TicketImportField, string | null>;

export function emptyTicketImportMapping(): TicketImportMapping {
  return { date: null, title: null, text: null, ticketId: null, status: null };
}

/** For errors the admin should read as they are (everything else is "Datei nicht lesbar"). */
export class TicketImportFileError extends Error {}

export function isTicketImportFileName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return TICKET_IMPORT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

// ---------------------------------------------------------------------------
// Reading the file
// ---------------------------------------------------------------------------

/**
 * CSV bytes → text. UTF-8 (with or without BOM) and UTF-16 with BOM; anything that is not valid
 * UTF-8 is read as Windows-1252, which German Excel writes by default.
 */
export function decodeCsvBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function columnLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function normalizeCell(value: unknown): TicketCell {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const text = String(value).replace(/\r\n?/g, "\n").trim();
  return text ? text : null;
}

function isEmptyRow(row: readonly TicketCell[]): boolean {
  return row.every((cell) => cell === null);
}

const CSV_SEPARATORS = [";", "\t", ","] as const;
export type CsvSeparator = (typeof CSV_SEPARATORS)[number];

/**
 * The separator of a CSV file, from its header line only: the first line with content, counting
 * ";", tab and "," outside quotes. German Excel writes ";" and leaves commas in texts unquoted,
 * so counting over the data (what `xlsx` does by itself) can pick ",". A leading "sep=;" line
 * (Excel's own hint) wins. On a tie ";" before tab before ",".
 */
export function detectCsvSeparator(text: string): CsvSeparator {
  const hint = /^sep=(.)(?:\r\n|\r|\n)/.exec(text)?.[1];
  const known = CSV_SEPARATORS.find((sep) => sep === hint);
  if (known) return known;

  const counts: Record<CsvSeparator, number> = { ";": 0, "\t": 0, ",": 0 };
  let quoted = false;
  let content = false;
  for (const ch of text) {
    if (ch === '"') {
      quoted = !quoted;
      content = true;
    } else if (quoted) {
      continue;
    } else if (ch === "\n" || ch === "\r") {
      if (content) break;
      // Separators only (";;;") is an empty row, not the header.
      counts[";"] = counts["\t"] = counts[","] = 0;
    } else if (ch === ";" || ch === "\t" || ch === ",") {
      counts[ch] += 1;
    } else if (ch.trim()) {
      content = true;
    }
  }
  return CSV_SEPARATORS.reduce((best, sep) => (counts[sep] > counts[best] ? sep : best), CSV_SEPARATORS[0]);
}

/**
 * Rows as `xlsx` gives them, empty ones included (or as a test writes them) → header row and
 * data rows. The first non-empty row is the header. Empty rows are dropped; at most
 * TICKET_IMPORT_MAX_ROWS are kept. `firstRow`: 0-based sheet row of `rawRows[0]`, so row numbers
 * match the file. `cut`: the reader stopped before the end of the sheet. `date1904`: see
 * TicketSheet.
 */
export function ticketSheetFromRows(
  rawRows: readonly unknown[][],
  fileName: string,
  sheetName: string,
  options: { firstRow?: number; cut?: boolean; date1904?: boolean } = {},
): TicketSheet {
  const firstRow = options.firstRow ?? 0;
  const rows: { cells: TicketCell[]; rowNumber: number }[] = [];
  rawRows.forEach((raw, index) => {
    const cells = (Array.isArray(raw) ? raw : []).map(normalizeCell);
    if (isEmptyRow(cells)) return;
    rows.push({ cells, rowNumber: firstRow + index + 1 });
  });
  const [headerRow, ...dataRows] = rows;
  if (!headerRow) throw new TicketImportFileError("Die Tabelle ist leer.");

  // Trailing columns without header and without data are dropped.
  let width = 0;
  for (const row of rows) {
    for (let i = row.cells.length - 1; i >= 0; i -= 1) {
      if (row.cells[i] !== null) {
        width = Math.max(width, i + 1);
        break;
      }
    }
  }

  const seen = new Map<string, number>();
  const headers = Array.from({ length: width }, (_, i) => {
    const raw = headerRow.cells[i];
    const base = (raw === null ? "" : String(raw)).replace(/\s+/g, " ").trim().slice(0, MAX_HEADER_LENGTH);
    const name = base || `Spalte ${columnLetter(i)}`;
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return count === 1 ? name : `${name} (${count})`;
  });

  const kept = dataRows.slice(0, TICKET_IMPORT_MAX_ROWS);
  return {
    fileName,
    sheetName,
    headers,
    rows: kept.map((row) => Array.from({ length: width }, (_, i) => row.cells[i] ?? null)),
    rowNumbers: kept.map((row) => row.rowNumber),
    truncated: Boolean(options.cut) || dataRows.length > kept.length,
    date1904: Boolean(options.date1904),
  };
}

/** .xlsx files are zip archives: "PK\x03\x04". */
function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/**
 * Reads the first sheet of an .xlsx or .csv file, at most TICKET_IMPORT_SHEET_ROWS rows of it.
 * Dates in Excel files come as serial numbers (parseTicketDate turns them into dates); CSV cells
 * stay text.
 */
export async function readTicketImportFile(bytes: Uint8Array, fileName: string): Promise<TicketSheet> {
  if (!isTicketImportFileName(fileName)) {
    throw new TicketImportFileError("Bitte eine Excel-Datei (.xlsx) oder eine CSV-Datei wählen.");
  }
  if (bytes.byteLength === 0) throw new TicketImportFileError("Die Datei ist leer.");
  if (bytes.byteLength > TICKET_IMPORT_MAX_BYTES) {
    throw new TicketImportFileError(
      `Die Datei ist zu groß (höchstens ${Math.round(TICKET_IMPORT_MAX_BYTES / 1024 / 1024)} MB).`,
    );
  }
  const isCsv = fileName.trim().toLowerCase().endsWith(".csv");
  // `xlsx` picks its reader by content, not by name: an old .xls renamed to .xlsx would still
  // reach the .xls reader. Only real .xlsx (zip) files go to it.
  if (!isCsv && !isZip(bytes)) {
    throw new TicketImportFileError(
      "Das ist keine .xlsx-Datei. Bitte in Excel „Speichern unter“ → Excel-Arbeitsmappe (.xlsx) oder CSV wählen.",
    );
  }

  const XLSX = await import("xlsx");
  // Only the first sheet, only its first rows; formulas, rich text and formatted texts are
  // not needed (cells are read raw).
  const limits = {
    sheets: 0,
    sheetRows: TICKET_IMPORT_SHEET_ROWS,
    dense: true,
    cellFormula: false,
    cellHTML: false,
  } as const;
  let workbook: WorkBook;
  try {
    if (isCsv) {
      const text = decodeCsvBytes(bytes);
      workbook = XLSX.read(text, { ...limits, type: "string", raw: true, FS: detectCsvSeparator(text) });
    } else {
      workbook = XLSX.read(bytes, { ...limits, type: "array" });
    }
  } catch {
    throw new TicketImportFileError("Die Datei konnte nicht gelesen werden. Ist es eine Excel- oder CSV-Datei?");
  }

  const sheetName = workbook.SheetNames[0];
  const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
  if (!sheetName || !sheet) throw new TicketImportFileError("Die Datei enthält keine Tabelle.");
  // Empty rows are kept here (ticketSheetFromRows drops them) so that each row's position gives
  // its row number; the range may start below row 1.
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null, blankrows: true });
  const range = sheet["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : null;
  // Excel files keep their real size in "!fullref" when sheetRows cut them; the CSV reader just
  // stops, so a CSV whose last read row is the limit counts as cut.
  const cut =
    typeof sheet["!fullref"] === "string" || (isCsv && range !== null && range.e.r >= TICKET_IMPORT_SHEET_ROWS - 1);
  const date1904 = !isCsv && Boolean(workbook.Workbook?.WBProps?.date1904);
  return ticketSheetFromRows(rows, fileName, sheetName, { firstRow: range?.s.r ?? 0, cut, date1904 });
}

/**
 * The request body, or null as soon as it grows past `limit` (the rest is not read). For the
 * upload route: Content-Length can be missing or wrong, and req.formData() would buffer it all.
 */
export async function readRequestBodyUpTo(req: Request, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  }
  const body = new Uint8Array(new ArrayBuffer(size));
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** Answer of POST /api/dt/client-portal/ticket-import. */
export type TicketImportParseResponse =
  | { ok: true; sheet: TicketSheet; savedMapping: TicketImportMapping; existingRefs: string[] }
  | { ok: false; message: string };

export const TICKET_IMPORT_PARSE_PATH = "/api/dt/client-portal/ticket-import";

// ---------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------

/** From the jsonb column: unknown keys dropped, empty names become null. */
export function normalizeTicketImportMapping(value: unknown): TicketImportMapping {
  const out = emptyTicketImportMapping();
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const field of TICKET_IMPORT_FIELDS) {
    const raw = (value as Record<string, unknown>)[field];
    if (typeof raw === "string" && raw.trim()) out[field] = raw.trim().slice(0, MAX_HEADER_LENGTH);
  }
  return out;
}

const headerName = z.string().trim().max(MAX_HEADER_LENGTH);

/** What "Zuordnung speichern" and the import send. Date and title are required. */
export const ticketImportMappingSchema = z.object({
  date: headerName.min(1, "Bitte die Spalte für das Datum wählen."),
  title: headerName.min(1, "Bitte die Spalte für den Titel wählen."),
  text: headerName.nullable(),
  ticketId: headerName.nullable(),
  status: headerName.nullable(),
});

function normalizeHeader(header: string): string {
  return header
    .toLowerCase()
    .replace(/[^\p{L}\p{N}#]+/gu, " ")
    .trim();
}

/** Per field, from most to least specific. Matched against the normalized header. */
const GUESS_PATTERNS: Record<TicketImportField, RegExp[]> = {
  ticketId: [
    /^(#|id|ticket|ticket ?(nr|no|id|nummer)|ticketnummer|vorgang|vorgangs ?(nr|nummer)|issue( key)?|key|schlüssel|nr|nummer)$/,
    /ticket ?(nr|no|id|nummer)|vorgangs ?(nr|nummer)|issue key|nummer$/,
  ],
  status: [/^(status|state|zustand|ticketstatus|ticket status)$/, /status|zustand/],
  date: [
    /(erledigt|geschlossen|abgeschlossen|gelöst|beendet|fertig) am|(closed|resolved|done|completed) (at|on|date)|^(closed|resolved)$/,
    /^(datum|date|tag)$/,
    /datum|date/,
    /(erstellt|angelegt|created)/,
  ],
  title: [
    /^(titel|title|betreff|subject|zusammenfassung|summary|überschrift|aufgabe|task)$/,
    /titel|title|betreff|subject|zusammenfassung|summary|aufgabe|task|name/,
  ],
  text: [
    /^(beschreibung|description|text|details|inhalt|notiz|notizen|kommentar|lösung|loesung|ergebnis)$/,
    /beschreib|description|details|inhalt|notiz|kommentar|lösung|loesung|ergebnis|text/,
  ],
};

const GUESS_ORDER: readonly TicketImportField[] = ["ticketId", "status", "date", "title", "text"];

/**
 * The saved mapping where its columns still exist in this file; the other fields are guessed
 * from the headers (each column used at most once).
 */
export function guessTicketImportMapping(
  headers: readonly string[],
  saved?: Partial<TicketImportMapping> | null,
): TicketImportMapping {
  const out = emptyTicketImportMapping();
  const used = new Set<string>();
  const available = new Set(headers);

  for (const field of TICKET_IMPORT_FIELDS) {
    const name = saved?.[field];
    if (name && available.has(name) && !used.has(name)) {
      out[field] = name;
      used.add(name);
    }
  }

  const normalized = headers.map((header) => ({ header, key: normalizeHeader(header) }));
  const maxTiers = Math.max(...GUESS_ORDER.map((field) => GUESS_PATTERNS[field].length));
  for (let tier = 0; tier < maxTiers; tier += 1) {
    for (const field of GUESS_ORDER) {
      if (out[field]) continue;
      const pattern = GUESS_PATTERNS[field][tier];
      if (!pattern) continue;
      const match = normalized.find(({ header, key }) => !used.has(header) && pattern.test(key));
      if (match) {
        out[field] = match.header;
        used.add(match.header);
      }
    }
  }
  return out;
}

/** Fields whose column is set but missing from these headers. */
export function ticketImportMappingMissingColumns(
  mapping: TicketImportMapping,
  headers: readonly string[],
): TicketImportField[] {
  const available = new Set(headers);
  return TICKET_IMPORT_FIELDS.filter((field) => mapping[field] !== null && !available.has(mapping[field]!));
}

/** Date and title mapped to columns of this file. */
export function isTicketImportMappingComplete(mapping: TicketImportMapping, headers: readonly string[]): boolean {
  const available = new Set(headers);
  return TICKET_IMPORT_REQUIRED_FIELDS.every((field) => mapping[field] !== null && available.has(mapping[field]!));
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

/** Excel serials between 1970-01-01 and 2100-12-31; anything else is not taken as a date. */
const EXCEL_SERIAL_MIN = 25569;
const EXCEL_SERIAL_MAX = 73415;
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
/** Days between the two Excel date systems: 1904-01-01 is 1462 in the 1900 system. */
const EXCEL_1904_OFFSET_DAYS = 1462;

function excelSerialToIso(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial)) return null;
  const days = Math.floor(serial) + (date1904 ? EXCEL_1904_OFFSET_DAYS : 0);
  if (days < EXCEL_SERIAL_MIN || days > EXCEL_SERIAL_MAX) return null;
  return new Date(EXCEL_EPOCH_MS + days * 86_400_000).toISOString().slice(0, 10);
}

function isoFromParts(y: number, m: number, d: number): string | null {
  const iso = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isIsoDate(iso) ? iso : null;
}

const GERMAN_DATE = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})(?:[\s,T]+\d{1,2}:\d{2}(?::\d{2})?(?:\s?Uhr)?)?$/i;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/;
const SERIAL = /^\d{5}(?:[.,]\d+)?$/;

/**
 * A cell → "YYYY-MM-DD", or null when it is not a date. Accepts German dates ("09.12.2026",
 * "9.12.26", with or without time), ISO dates ("2026-12-09", "2026-12-09T14:00:00Z") and Excel
 * serial numbers (46365 = 2026-12-09), also as text. `date1904`: number cells of a workbook in
 * the 1904 date system (44903 = 2026-12-09 there).
 */
export function parseTicketDate(cell: TicketCell | undefined, options: { date1904?: boolean } = {}): string | null {
  if (cell === null || cell === undefined || typeof cell === "boolean") return null;
  if (typeof cell === "number") return excelSerialToIso(cell, options.date1904);
  const text = cell.trim();
  const german = GERMAN_DATE.exec(text);
  if (german) {
    const year = german[3]!.length === 2 ? 2000 + Number(german[3]) : Number(german[3]);
    return isoFromParts(year, Number(german[2]), Number(german[1]));
  }
  const iso = ISO_DATE.exec(text);
  if (iso) return isoFromParts(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  if (SERIAL.test(text)) return excelSerialToIso(Number(text.replace(",", ".")));
  return null;
}

/**
 * Words that each mean "done". A status counts as done only when it consists of them alone
 * ("Erledigt", "Closed", "Geschlossen (gelöst)", "05 Erledigt"); "Fertig" is Jira's German "Done".
 */
const DONE_WORDS = new Set([
  "erledigt",
  "done",
  "geschlossen",
  "closed",
  "abgeschlossen",
  "resolved",
  "gelöst",
  "geloest",
  "fertig",
  "fertiggestellt",
  "completed",
  "complete",
  "behoben",
  "fixed",
]);

/**
 * Never done, whatever else the status says: negations, "ready for acceptance", and tickets
 * closed without the work ("Closed – Won't fix", "Abgelehnt", "Duplikat").
 */
const NOT_DONE =
  /won'?t|zur abnahme|(?:^|[^\p{L}])(?:nicht|not|kein|keine|noch|offen|open|reopened|wieder|wiedereröffnet|unresolved|pending|abgelehnt|rejected|verworfen|storniert|cancell?ed|duplikat|duplicate|wontfix)(?:$|[^\p{L}])/u;

/**
 * Does the status mean the work is done? Only whole values made of done words: "Erledigt",
 * "CLOSED", "Geschlossen (gelöst)" yes; "Fertig zur Abnahme", "Closed – Won't fix",
 * "Nicht erledigt", "Zu erledigen", "Erledigt, Kunde informiert" no (the admin can still tick them).
 */
export function ticketStatusLooksDone(status: string | null | undefined): boolean {
  const value = (status ?? "").toLowerCase().replace(/[’‘`´]/g, "'").replace(/\s+/g, " ").trim();
  if (!value || NOT_DONE.test(value)) return false;
  const words = value.split(/[^\p{L}]+/u).filter(Boolean);
  return words.length > 0 && words.every((word) => DONE_WORDS.has(word));
}

/** A cell as text: numbers without trailing ".0", booleans as ja/nein. */
export function ticketCellText(cell: TicketCell | undefined): string {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "boolean") return cell ? "ja" : "nein";
  if (typeof cell === "number") return Number.isInteger(cell) ? String(cell) : String(cell).replace(".", ",");
  return cell.trim();
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

export type TicketImportPreviewRow = {
  /** Row in the file, for the admin ("Zeile 7"). */
  rowNumber: number;
  happenedOn: string | null;
  /** What the date cell said, for "Datum nicht erkannt". */
  rawDate: string;
  title: string;
  text: string;
  externalRef: string | null;
  status: string;
  /** Status column mapped and its value looks done. */
  done: boolean;
  /** "existing": imported before; "file": the same ticket number earlier in this file. */
  duplicate: "existing" | "file" | null;
  error: string | null;
  /** Can be imported (no error, not a duplicate). */
  selectable: boolean;
  /** Pre-checked: selectable and the status looks done. */
  preselected: boolean;
};

export type TicketImportPreview = {
  rows: TicketImportPreviewRow[];
  counts: { total: number; selectable: number; preselected: number; duplicates: number; errors: number };
};

export function buildTicketImportPreview(
  sheet: Pick<TicketSheet, "headers" | "rows" | "rowNumbers"> & Partial<Pick<TicketSheet, "date1904">>,
  mapping: TicketImportMapping,
  existingRefs: Iterable<string>,
): TicketImportPreview {
  const column = (field: TicketImportField) => (mapping[field] ? sheet.headers.indexOf(mapping[field]!) : -1);
  const dateCol = column("date");
  const titleCol = column("title");
  const textCol = column("text");
  const refCol = column("ticketId");
  const statusCol = column("status");

  const existing = new Set([...existingRefs].map((ref) => ref.trim()).filter(Boolean));
  const seen = new Set<string>();

  const rows = sheet.rows.map((cells, index): TicketImportPreviewRow => {
    const cell = (col: number) => (col >= 0 ? cells[col] : null);
    const rawDate = ticketCellText(cell(dateCol));
    const happenedOn = parseTicketDate(cell(dateCol), { date1904: sheet.date1904 });
    const title = truncate(ticketCellText(cell(titleCol)).replace(/\s+/g, " "), CLIENT_UPDATE_TITLE_MAX);
    const text = truncate(ticketCellText(cell(textCol)), CLIENT_UPDATE_TEXT_MAX);
    const externalRef = ticketCellText(cell(refCol)).slice(0, MAX_REF_LENGTH) || null;
    const status = ticketCellText(cell(statusCol));
    const done = statusCol >= 0 && ticketStatusLooksDone(status);

    let error: string | null = null;
    if (dateCol < 0 || titleCol < 0) error = "Datum und Titel zuordnen";
    else if (!title) error = "Kein Titel";
    else if (!happenedOn) error = rawDate ? `Datum nicht erkannt („${truncate(rawDate, 30)}“)` : "Kein Datum";

    let duplicate: TicketImportPreviewRow["duplicate"] = null;
    if (externalRef) {
      if (existing.has(externalRef)) duplicate = "existing";
      else if (seen.has(externalRef)) duplicate = "file";
      seen.add(externalRef);
    }

    const selectable = error === null && duplicate === null;
    return {
      rowNumber: sheet.rowNumbers[index] ?? index + 2,
      happenedOn,
      rawDate,
      title,
      text,
      externalRef,
      status,
      done,
      duplicate,
      error,
      selectable,
      preselected: selectable && done,
    };
  });

  return {
    rows,
    counts: {
      total: rows.length,
      selectable: rows.filter((row) => row.selectable).length,
      preselected: rows.filter((row) => row.preselected).length,
      duplicates: rows.filter((row) => row.duplicate !== null).length,
      errors: rows.filter((row) => row.error !== null).length,
    },
  };
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export const ticketImportRowSchema = z.object({
  happenedOn: z
    .string()
    .trim()
    .refine((value) => isIsoDate(value), "Ungültiges Datum."),
  title: z.string().trim().min(1, "Kein Titel.").max(CLIENT_UPDATE_TITLE_MAX),
  text: z.string().trim().max(CLIENT_UPDATE_TEXT_MAX),
  externalRef: z.string().trim().min(1).max(MAX_REF_LENGTH).nullable(),
});

export type TicketImportRow = z.infer<typeof ticketImportRowSchema>;

export const ticketImportRowsSchema = z
  .array(ticketImportRowSchema)
  .min(1, "Bitte mindestens eine Zeile auswählen.")
  .max(TICKET_IMPORT_BATCH_SIZE, `Höchstens ${TICKET_IMPORT_BATCH_SIZE} Zeilen auf einmal.`);

/** A checked preview row → what the import action takes. Null for rows that cannot be imported. */
export function ticketImportRowFromPreview(row: TicketImportPreviewRow): TicketImportRow | null {
  if (!row.selectable || !row.happenedOn) return null;
  return { happenedOn: row.happenedOn, title: row.title, text: row.text, externalRef: row.externalRef };
}

/** Rows for `dt_client_updates`: source 'ticket_export', visible, no milestone. */
export function ticketImportInsertRows(
  rows: readonly TicketImportRow[],
  options: { organisationId: string; createdBy: string },
): Record<string, unknown>[] {
  return rows.map((row) => ({
    organisation_id: options.organisationId,
    happened_on: row.happenedOn,
    title: row.title.trim(),
    text: row.text.trim(),
    external_ref: row.externalRef?.trim() || null,
    source: "ticket_export",
    is_milestone: false,
    visible: true,
    created_by: options.createdBy,
  }));
}

export function chunkTicketImportRows<T>(rows: readonly T[], size: number = TICKET_IMPORT_BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

function entries(n: number): string {
  return n === 1 ? "1 Eintrag" : `${n} Einträge`;
}

/** "3 Einträge importiert, 2 übersprungen (gab es schon)." */
export function ticketImportResultMessage(imported: number, skipped: number): string {
  if (imported === 0 && skipped > 0) return `Nichts importiert: ${entries(skipped)} gab es schon.`;
  const base = `${entries(imported)} importiert`;
  return skipped > 0 ? `${base}, ${skipped} übersprungen (gab es schon).` : `${base}.`;
}
