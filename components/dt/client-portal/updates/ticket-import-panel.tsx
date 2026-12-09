"use client";

import { useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2, Save, Upload } from "lucide-react";
import { toast } from "sonner";

import { importTicketUpdatesAction, saveTicketImportMappingAction } from "@/app/dashboard/kundenbereich/updates-actions";
import { cn } from "@/components/dt/cn";
import { cpButtonPrimary, cpButtonSecondary } from "@/components/dt/client-portal/styles";
import { formatClientUpdateDate } from "@/lib/dt/client-portal/updates";
import {
  buildTicketImportPreview,
  chunkTicketImportRows,
  guessTicketImportMapping,
  isTicketImportMappingComplete,
  TICKET_IMPORT_EXTENSIONS,
  TICKET_IMPORT_FIELD_LABELS,
  TICKET_IMPORT_FIELDS,
  TICKET_IMPORT_MAX_BYTES,
  TICKET_IMPORT_MAX_ROWS,
  TICKET_IMPORT_PARSE_PATH,
  TICKET_IMPORT_REQUIRED_FIELDS,
  ticketCellText,
  ticketImportResultMessage,
  ticketImportRowFromPreview,
  type TicketImportField,
  type TicketImportMapping,
  type TicketImportParseResponse,
  type TicketImportPreviewRow,
  type TicketImportRow,
  type TicketSheet,
} from "@/lib/dt/client-portal/ticket-import";

const labelClass = "text-xs font-semibold text-sbkm-navy";
const hintClass = "text-xs text-sbkm-ink-600";
const selectClass =
  "h-11 w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 text-sm text-sbkm-navy focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20";
const subheading = "text-xs font-bold uppercase tracking-[0.12em] text-[#7A4600]";
const linkButton =
  "inline-flex min-h-11 items-center rounded-[12px] px-2 text-sm font-semibold text-sbkm-navy underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B36B00] disabled:opacity-50";

type Loaded = { sheet: TicketSheet; savedMapping: TicketImportMapping };

function isRequired(field: TicketImportField): boolean {
  return (TICKET_IMPORT_REQUIRED_FIELDS as readonly string[]).includes(field);
}

function sameMapping(a: TicketImportMapping, b: TicketImportMapping): boolean {
  return TICKET_IMPORT_FIELDS.every((field) => (a[field] ?? null) === (b[field] ?? null));
}

function preselected(rows: readonly TicketImportPreviewRow[]): Set<number> {
  return new Set(rows.filter((row) => row.preselected).map((row) => row.rowNumber));
}

function rowNote(row: TicketImportPreviewRow): { text: string; tone: "error" | "muted" | "done" } | null {
  if (row.error) return { text: row.error, tone: "error" };
  if (row.duplicate === "existing") return { text: "schon importiert", tone: "muted" };
  if (row.duplicate === "file") return { text: "doppelt in der Datei", tone: "muted" };
  if (row.done) return { text: "erledigt", tone: "done" };
  return null;
}

/**
 * Admin: import "Was wir zuletzt für Sie gemacht haben" from the ticket system's export.
 * Upload (.xlsx/.csv) → map columns (saved per client) → check rows (pre-checked only when the
 * status looks done) → import as 'ticket_export'; tickets imported before are skipped.
 */
export function TicketImportPanel({
  organisationId,
  canSaveMapping,
  savedMappingLabel,
}: {
  organisationId: string;
  /** False while the client has no Kundenbereich row yet (the mapping lives there). */
  canSaveMapping: boolean;
  savedMappingLabel: string | null;
}) {
  const router = useRouter();
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [mapping, setMapping] = useState<TicketImportMapping | null>(null);
  const [existing, setExisting] = useState<ReadonlySet<string>>(() => new Set());
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const [savingMapping, setSavingMapping] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [lastResult, setLastResult] = useState<string | null>(null);

  const preview = useMemo(
    () => (loaded && mapping ? buildTicketImportPreview(loaded.sheet, mapping, existing) : null),
    [loaded, mapping, existing],
  );

  const headers = loaded?.sheet.headers ?? [];
  const complete = mapping ? isTicketImportMappingComplete(mapping, headers) : false;
  const mappingDirty = Boolean(loaded && mapping && !sameMapping(mapping, loaded.savedMapping));
  const importing = progress !== null;
  const selectedRows: TicketImportRow[] = (preview?.rows ?? [])
    .filter((row) => selected.has(row.rowNumber))
    .map(ticketImportRowFromPreview)
    .filter((row): row is TicketImportRow => row !== null);

  async function upload(file: File) {
    setLoadError(null);
    setLastResult(null);
    if (file.size > TICKET_IMPORT_MAX_BYTES) {
      setLoadError(`Die Datei ist zu groß (höchstens ${Math.round(TICKET_IMPORT_MAX_BYTES / 1024 / 1024)} MB).`);
      return;
    }
    setLoading(true);
    try {
      const body = new FormData();
      body.set("organisationId", organisationId);
      body.set("file", file);
      const response = await fetch(TICKET_IMPORT_PARSE_PATH, { method: "POST", body });
      const json = (await response.json().catch(() => null)) as TicketImportParseResponse | null;
      if (!json || !json.ok) {
        setLoadError(json?.message ?? `Die Datei konnte nicht gelesen werden (HTTP ${response.status}).`);
        setLoaded(null);
        setMapping(null);
        return;
      }
      const nextMapping = guessTicketImportMapping(json.sheet.headers, json.savedMapping);
      const nextExisting = new Set(json.existingRefs);
      setLoaded({ sheet: json.sheet, savedMapping: json.savedMapping });
      setMapping(nextMapping);
      setExisting(nextExisting);
      setSelected(preselected(buildTicketImportPreview(json.sheet, nextMapping, nextExisting).rows));
    } catch {
      setLoadError("Die Datei konnte nicht hochgeladen werden. Bitte noch einmal versuchen.");
    } finally {
      setLoading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function changeMapping(field: TicketImportField, header: string) {
    if (!loaded || !mapping) return;
    const next = { ...mapping, [field]: header || null };
    // The same column for two fields makes no sense: the other field lets go of it.
    for (const other of TICKET_IMPORT_FIELDS) {
      if (other !== field && header && next[other] === header) next[other] = null;
    }
    setMapping(next);
    setSelected(preselected(buildTicketImportPreview(loaded.sheet, next, existing).rows));
  }

  async function saveMapping(): Promise<boolean> {
    if (!mapping || !loaded) return false;
    setSavingMapping(true);
    const result = await saveTicketImportMappingAction({ organisationId, mapping });
    setSavingMapping(false);
    if (!result.ok) {
      toast.error(result.message);
      return false;
    }
    setLoaded({ ...loaded, savedMapping: mapping });
    return true;
  }

  async function runImport() {
    if (!loaded || !mapping || importing || selectedRows.length === 0) return;
    setLastResult(null);
    // The mapping that worked is the one to start from next month.
    if (mappingDirty && canSaveMapping) await saveMapping();

    const batches = chunkTicketImportRows(selectedRows);
    let imported = 0;
    let skipped = 0;
    const known = new Set(existing);
    setProgress({ done: 0, total: selectedRows.length });
    for (const batch of batches) {
      const result = await importTicketUpdatesAction({ organisationId, rows: batch });
      if (!result.ok) {
        const soFar = imported > 0 ? ` Bis dahin importiert: ${imported}.` : "";
        toast.error(`${result.message}${soFar}`);
        break;
      }
      imported += result.imported;
      skipped += result.skipped;
      // Imported now or before: either way the ticket is there.
      for (const row of batch) if (row.externalRef) known.add(row.externalRef);
      setProgress((prev) => (prev ? { ...prev, done: prev.done + batch.length } : prev));
    }
    setProgress(null);
    setExisting(known);
    setSelected(new Set());
    if (imported + skipped > 0) {
      const message = ticketImportResultMessage(imported, skipped);
      setLastResult(message);
      toast.success(message);
      router.refresh();
    }
  }

  function sample(header: string | null): string | null {
    if (!loaded || !header) return null;
    const index = loaded.sheet.headers.indexOf(header);
    if (index < 0) return null;
    const cell = loaded.sheet.rows.find((row) => row[index] !== null)?.[index] ?? null;
    const text = ticketCellText(cell);
    return text ? (text.length > 40 ? `${text.slice(0, 39)}…` : text) : null;
  }

  return (
    <div className="grid gap-3 rounded-[12px] border border-dashed border-[#F0DDB5] p-3">
      <div className="grid gap-1">
        <h4 className={subheading}>Ticket-Export importieren</h4>
        <p className={hintClass}>
          Export aus dem Ticketsystem für diesen Kunden als Excel (.xlsx, nicht das alte .xls) oder CSV, bis{" "}
          {Math.round(TICKET_IMPORT_MAX_BYTES / 1024 / 1024)} MB und {TICKET_IMPORT_MAX_ROWS} Zeilen. Gelesen wird das
          erste Blatt, die erste Zeile sind die Spaltennamen. Datum als 09.12.2026, 2026-12-09 oder Excel-Datum.
          {savedMappingLabel ? ` ${savedMappingLabel}.` : ""}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={fileRef}
          id={`${id}-file`}
          type="file"
          accept={[...TICKET_IMPORT_EXTENSIONS, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv"].join(",")}
          className="sr-only"
          disabled={loading || importing}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
          }}
        />
        <label
          htmlFor={`${id}-file`}
          className={cn(
            cpButtonSecondary,
            "cursor-pointer has-[:focus-visible]:ring-2",
            (loading || importing) && "pointer-events-none opacity-60",
          )}
        >
          {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />}
          {loaded ? "Andere Datei wählen" : "Datei wählen"}
        </label>
        {loaded ? (
          <p className={cn(hintClass, "flex items-center gap-1.5")}>
            <FileSpreadsheet className="size-4 shrink-0" aria-hidden />
            {loaded.sheet.fileName} · Blatt „{loaded.sheet.sheetName}“ · {loaded.sheet.rows.length}{" "}
            {loaded.sheet.rows.length === 1 ? "Zeile" : "Zeilen"}
          </p>
        ) : null}
      </div>

      {loadError ? (
        <p className="rounded-[8px] bg-red-50 px-2 py-1 text-sm text-red-800" role="alert">
          {loadError}
        </p>
      ) : null}
      {loaded?.sheet.truncated ? (
        <p className="flex items-start gap-1.5 text-xs font-semibold text-[#7A4600]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          Die Datei hat mehr als {TICKET_IMPORT_MAX_ROWS} Zeilen; gelesen wurden die ersten {loaded.sheet.rows.length}.
          Bitte den Export auf einen kürzeren Zeitraum begrenzen.
        </p>
      ) : null}

      {loaded && mapping ? (
        <>
          <fieldset className="grid gap-2">
            <legend className={labelClass}>Welche Spalte ist was?</legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {TICKET_IMPORT_FIELDS.map((field) => {
                const example = sample(mapping[field]);
                return (
                  <label key={field} className="grid content-start gap-1">
                    <span className={labelClass}>
                      {TICKET_IMPORT_FIELD_LABELS[field]}
                      {isRequired(field) ? " *" : <span className="font-normal text-sbkm-ink-600"> (optional)</span>}
                    </span>
                    <select
                      className={selectClass}
                      value={mapping[field] ?? ""}
                      required={isRequired(field)}
                      disabled={importing}
                      onChange={(event) => changeMapping(field, event.target.value)}
                    >
                      <option value="">– keine –</option>
                      {headers.map((header) => (
                        <option key={header} value={header}>
                          {header}
                        </option>
                      ))}
                    </select>
                    {example ? <span className={cn(hintClass, "truncate")}>z. B. „{example}“</span> : null}
                  </label>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className={cn(cpButtonSecondary, "disabled:opacity-50")}
                disabled={!complete || !mappingDirty || savingMapping || importing || !canSaveMapping}
                onClick={() => {
                  void saveMapping().then((ok) => {
                    if (ok) toast.success("Zuordnung gespeichert.");
                  });
                }}
              >
                {savingMapping ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
                Zuordnung speichern
              </button>
              <span className={hintClass}>
                {!canSaveMapping
                  ? "Speichern geht erst, wenn oben der Kundenbereich angelegt ist."
                  : mappingDirty
                    ? "Wird beim Import auch gespeichert."
                    : "Zuordnung ist gespeichert und gilt beim nächsten Export dieses Kunden."}
              </span>
            </div>
            {!complete ? <p className="text-xs font-semibold text-red-700">Bitte Datum und Titel zuordnen.</p> : null}
          </fieldset>

          {preview && complete ? (
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className={hintClass}>
                  {preview.counts.selectable} von {preview.counts.total} Zeilen importierbar
                  {preview.counts.duplicates ? ` · ${preview.counts.duplicates} schon vorhanden` : ""}
                  {preview.counts.errors ? ` · ${preview.counts.errors} mit Fehler` : ""}.{" "}
                  {mapping.status
                    ? "Vorausgewählt sind Zeilen, deren Status nach erledigt aussieht (erledigt, done, geschlossen, closed …)."
                    : "Ohne Status-Spalte ist nichts vorausgewählt."}
                </p>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    className={linkButton}
                    disabled={importing}
                    onClick={() =>
                      setSelected(new Set(preview.rows.filter((row) => row.selectable).map((row) => row.rowNumber)))
                    }
                  >
                    Alle importierbaren
                  </button>
                  <button type="button" className={linkButton} disabled={importing} onClick={() => setSelected(preselected(preview.rows))}>
                    Nur erledigte
                  </button>
                  <button type="button" className={linkButton} disabled={importing} onClick={() => setSelected(new Set())}>
                    Keine
                  </button>
                </div>
              </div>
              {!mapping.ticketId ? (
                <p className="text-xs font-semibold text-[#7A4600]">
                  Ohne Ticket-Nr. erkennt ein späterer Import bereits importierte Zeilen nicht und legt sie doppelt an.
                </p>
              ) : null}

              <div className="max-h-[28rem] overflow-auto rounded-[12px] border border-sbkm-ink-200 bg-white">
                <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
                  <caption className="sr-only">Vorschau des Imports</caption>
                  <thead className="sticky top-0 bg-sbkm-ink-50 text-xs text-sbkm-ink-600">
                    <tr>
                      <th scope="col" className="w-12 px-3 py-2">
                        <span className="sr-only">Importieren</span>
                      </th>
                      <th scope="col" className="px-2 py-2 font-semibold">Zeile</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Datum</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Titel</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Ticket</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Status</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Hinweis</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((row) => {
                      const note = rowNote(row);
                      const checked = selected.has(row.rowNumber);
                      return (
                        <tr
                          key={row.rowNumber}
                          className={cn("border-t border-sbkm-ink-200 align-top", !row.selectable && "text-sbkm-ink-500")}
                        >
                          <td className="px-3 py-1">
                            <input
                              type="checkbox"
                              className="mt-2.5 size-5 accent-sbkm-navy disabled:opacity-40"
                              checked={checked}
                              disabled={!row.selectable || importing}
                              aria-label={`Zeile ${row.rowNumber} importieren: ${row.title || "ohne Titel"}`}
                              onChange={() =>
                                setSelected((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(row.rowNumber)) next.delete(row.rowNumber);
                                  else next.add(row.rowNumber);
                                  return next;
                                })
                              }
                            />
                          </td>
                          <td className="px-2 py-3 tabular-nums">{row.rowNumber}</td>
                          <td className="whitespace-nowrap px-2 py-3 tabular-nums">
                            {row.happenedOn ? formatClientUpdateDate(row.happenedOn) : row.rawDate || "–"}
                          </td>
                          <td className="px-2 py-3">
                            <span className="font-semibold">{row.title || "–"}</span>
                            {row.text ? <span className={cn("mt-0.5 line-clamp-2 block", hintClass)}>{row.text}</span> : null}
                          </td>
                          <td className="px-2 py-3">{row.externalRef ?? "–"}</td>
                          <td className="px-2 py-3">{row.status || "–"}</td>
                          <td className="px-2 py-3 text-xs">
                            {note ? (
                              <span
                                className={cn(
                                  note.tone === "error" && "font-semibold text-red-700",
                                  note.tone === "done" && "font-semibold text-[#0F7A57]",
                                )}
                              >
                                {note.text}
                              </span>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className={cn(cpButtonPrimary, "disabled:opacity-50")}
                  disabled={importing || selectedRows.length === 0}
                  onClick={() => void runImport()}
                >
                  {importing ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />}
                  {selectedRows.length === 1 ? "1 Eintrag importieren" : `${selectedRows.length} Einträge importieren`}
                </button>
                <span className={hintClass} aria-live="polite">
                  {progress
                    ? `Importiere … ${progress.done} von ${progress.total}`
                    : lastResult ?? "Importierte Einträge sind sofort für den Kunden sichtbar und lassen sich oben ausblenden."}
                </span>
                {lastResult && !progress ? <CheckCircle2 className="size-4 text-[#0F7A57]" aria-hidden /> : null}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
