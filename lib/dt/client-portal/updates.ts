/**
 * Kundenbereich "Was wir zuletzt für Sie gemacht haben" and "Meilenstein erreicht": entries our
 * team writes by hand or imports from the ticket system's export (./ticket-import.ts). Table
 * `dt_client_updates`.
 *
 * Pure helpers only (no DB, no React), covered by scripts/test-client-portal-ticket-import.ts and
 * safe to import in client components. Loading: ./updates-server.ts. Server actions:
 * app/dashboard/kundenbereich/updates-actions.ts.
 */
import { z } from "zod";

import { formatGermanDateLong, formatGermanDateShort, isIsoDate, normalizeIsoDate } from "@/lib/dt/client-portal/phases";

export const CLIENT_UPDATES_TABLE = "dt_client_updates";

export const CLIENT_UPDATES_SELECT =
  "id,organisation_id,happened_on,title,text,is_milestone,source,external_ref,visible,created_at,updated_at";

/** Entries in "Was wir zuletzt für Sie gemacht haben". */
export const CLIENT_FEED_SIZE = 5;

/** A milestone stays on the Übersicht this many days. */
export const CLIENT_MILESTONE_DAYS = 60;

export const CLIENT_UPDATE_TITLE_MAX = 200;
export const CLIENT_UPDATE_TEXT_MAX = 2000;

export const CLIENT_UPDATE_SOURCES = ["manual", "ticket_export"] as const;
export type ClientUpdateSource = (typeof CLIENT_UPDATE_SOURCES)[number];

export const CLIENT_UPDATE_SOURCE_LABELS: Record<ClientUpdateSource, string> = {
  manual: "von Hand",
  ticket_export: "Ticket-Export",
};

export const CLIENT_FEED_SOURCE_TEXT = "Export aus dem Ticketsystem (Excel) · Einträge von Hand ergänzbar";
export const CLIENT_MILESTONE_SOURCE_TEXT = "von Hand eingetragen";

export function isClientUpdateSource(value: unknown): value is ClientUpdateSource {
  return typeof value === "string" && (CLIENT_UPDATE_SOURCES as readonly string[]).includes(value);
}

export type ClientUpdate = {
  id: string;
  organisationId: string;
  /** "YYYY-MM-DD" */
  happenedOn: string;
  title: string;
  text: string;
  isMilestone: boolean;
  source: ClientUpdateSource;
  /** Ticket number from the export; null for entries by hand. */
  externalRef: string | null;
  visible: boolean;
  createdAt: string;
  updatedAt: string;
};

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Null for rows without id, organisation or a valid date (never expected from the table). */
export function clientUpdateFromRow(row: Record<string, unknown>): ClientUpdate | null {
  const id = str(row.id);
  const organisationId = str(row.organisation_id);
  const happenedOn = normalizeIsoDate(row.happened_on);
  if (!id || !organisationId || !happenedOn) return null;
  const createdAt = str(row.created_at);
  return {
    id,
    organisationId,
    happenedOn,
    title: str(row.title),
    text: str(row.text),
    isMilestone: row.is_milestone === true,
    source: isClientUpdateSource(row.source) ? row.source : "manual",
    externalRef: str(row.external_ref) || null,
    visible: row.visible !== false,
    createdAt,
    updatedAt: str(row.updated_at) || createdAt,
  };
}

export function clientUpdatesFromRows(rows: unknown[] | null | undefined): ClientUpdate[] {
  return (rows ?? [])
    .map((row) => (row && typeof row === "object" ? clientUpdateFromRow(row as Record<string, unknown>) : null))
    .filter((update): update is ClientUpdate => update !== null);
}

/** Newest first: by date, then by when it was entered. */
export function sortClientUpdates<T extends Pick<ClientUpdate, "happenedOn" | "createdAt">>(updates: readonly T[]): T[] {
  return [...updates].sort((a, b) => {
    if (a.happenedOn !== b.happenedOn) return a.happenedOn < b.happenedOn ? 1 : -1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/** "2026-12-09" minus `days` calendar days. */
export function addDaysIso(iso: string, days: number): string {
  if (!isIsoDate(iso)) throw new Error(`Ungültiges Datum: ${iso}`);
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** First day that still counts for "Meilenstein erreicht" (today minus 60 days). */
export function milestoneWindowStart(today: string): string {
  return addDaysIso(today, -CLIENT_MILESTONE_DAYS);
}

/**
 * The newest visible milestone of the last 60 days (dates in the future do not count yet), or
 * null.
 */
export function latestClientMilestone(updates: readonly ClientUpdate[], today: string): ClientUpdate | null {
  const start = milestoneWindowStart(today);
  return (
    sortClientUpdates(
      updates.filter(
        (update) => update.visible && update.isMilestone && update.happenedOn >= start && update.happenedOn <= today,
      ),
    )[0] ?? null
  );
}

/** "Was wir zuletzt für Sie gemacht haben": the newest visible entries up to today. */
export function clientFeedUpdates(
  updates: readonly ClientUpdate[],
  today: string,
  limit: number = CLIENT_FEED_SIZE,
): ClientUpdate[] {
  return sortClientUpdates(updates.filter((update) => update.visible && update.happenedOn <= today)).slice(
    0,
    Math.max(0, limit),
  );
}

/** "09.12.2026" */
export function formatClientUpdateDate(iso: string): string {
  return isIsoDate(iso) ? formatGermanDateShort(iso) : "";
}

/** "MEILENSTEIN ERREICHT · 9. Dezember 2026" (the card sets the capitals). */
export function clientMilestoneEyebrow(update: Pick<ClientUpdate, "happenedOn">): string {
  return isIsoDate(update.happenedOn)
    ? `Meilenstein erreicht · ${formatGermanDateLong(update.happenedOn)}`
    : "Meilenstein erreicht";
}

// ---------------------------------------------------------------------------
// Admin input
// ---------------------------------------------------------------------------

export const clientUpdateInputSchema = z.object({
  happenedOn: z
    .string()
    .trim()
    .refine((value) => isIsoDate(value), "Bitte ein gültiges Datum wählen."),
  title: z
    .string()
    .trim()
    .min(1, "Bitte einen Titel eingeben.")
    .max(CLIENT_UPDATE_TITLE_MAX, `Titel: höchstens ${CLIENT_UPDATE_TITLE_MAX} Zeichen.`),
  text: z.string().trim().max(CLIENT_UPDATE_TEXT_MAX, `Text: höchstens ${CLIENT_UPDATE_TEXT_MAX} Zeichen.`),
  isMilestone: z.boolean(),
  visible: z.boolean(),
});

export type ClientUpdateInput = z.infer<typeof clientUpdateInputSchema>;

export function emptyClientUpdateInput(today: string): ClientUpdateInput {
  return { happenedOn: today, title: "", text: "", isMilestone: false, visible: true };
}

export function clientUpdateInputFromUpdate(update: ClientUpdate): ClientUpdateInput {
  return {
    happenedOn: update.happenedOn,
    title: update.title,
    text: update.text,
    isMilestone: update.isMilestone,
    visible: update.visible,
  };
}

export function clientUpdateRowFromInput(input: ClientUpdateInput): Record<string, unknown> {
  return {
    happened_on: input.happenedOn.trim(),
    title: input.title.trim(),
    text: input.text.trim(),
    is_milestone: input.isMilestone,
    visible: input.visible,
  };
}

export const CLIENT_UPDATE_CONFLICT_MESSAGE = "Dieser Eintrag wurde inzwischen geändert – bitte neu laden.";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** True when the table or the mapping column of the migration is not there yet. */
export function isMissingClientUpdatesSchema(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const message = error.message ?? "";
  if ((error.code === "42703" || error.code === "PGRST204") && /ticket_import_mapping|is_milestone|external_ref/.test(message)) {
    return true;
  }
  return (
    (message.includes(CLIENT_UPDATES_TABLE) || message.includes("ticket_import_mapping")) &&
    /does not exist|could not find/i.test(message)
  );
}
