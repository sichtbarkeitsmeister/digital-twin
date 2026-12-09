/**
 * Kundenbereich "Ihre nächsten Termine": appointments our team enters by hand (calendar sync
 * and extraction from transcripts come later). Table `dt_client_events`.
 *
 * Pure helpers only (no DB, no React, no e-mail), covered by scripts/test-client-portal-events.ts
 * and safe to import in client components. Loading and the e-mail: ./events-server.ts. The .ics
 * file: ./ics.ts. Server actions: app/dashboard/kundenbereich/events-actions.ts.
 *
 * Times are stored in UTC (`timestamptz`) and always shown in German time, whatever the
 * browser's or server's time zone.
 */
import { z } from "zod";

import type { ClientPortalStage } from "@/lib/dt/client-portal/phases";

export const CLIENT_EVENTS_TABLE = "dt_client_events";
export const CLIENT_EVENT_RESCHEDULE_RPC = "client_request_event_reschedule";
export const CLIENT_EVENTS_UPDATES_MIGRATION_FILE = "database/migrations/20261214_dt_client_events_updates.sql";

export const CLIENT_EVENTS_SELECT =
  "id,organisation_id,starts_at,approx_label,title,description,duration_minutes,format,contact_name,reschedule_note,reschedule_requested_at,created_at,updated_at";

export const CLIENT_EVENT_TIME_ZONE = "Europe/Berlin";

/** How many upcoming appointments the Übersicht shows. */
export const CLIENT_EVENTS_SHOWN = 3;

/** Length of the calendar entry when no duration is set. */
export const CLIENT_EVENT_DEFAULT_MINUTES = 60;

export const CLIENT_EVENT_MAX_MINUTES = 1440;
export const CLIENT_EVENT_RESCHEDULE_MAX_LENGTH = 1000;

/** Under the list, per project stage. */
export const CLIENT_EVENTS_STAGE_NOTES: Record<ClientPortalStage, string> = {
  onboarding:
    "Zugang zum Kundenbereich haben Sie ab Auftrag, damit Sie Unterlagen schon vor dem ersten Workshop hochladen können.",
  webdesign: "Den Termin für den Performance-Workshop vereinbaren wir beim Relaunch.",
  live: "Weitere Termine stimmen wir im Performance-Workshop ab.",
};

export const CLIENT_EVENTS_SOURCE_TEXT = "von Hand eingetragen · später aus Transkripten / Kalender";

export type ClientEvent = {
  id: string;
  organisationId: string;
  /** ISO timestamp (UTC); null for an approximate appointment. */
  startsAt: string | null;
  /** "März 2027"; set exactly when `startsAt` is null. */
  approxLabel: string | null;
  title: string;
  description: string;
  durationMinutes: number | null;
  format: string | null;
  contactName: string | null;
  /** The client's "Wann passt es Ihnen besser?", until our team handles it. */
  rescheduleNote: string | null;
  rescheduleRequestedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function strOrNull(value: unknown): string | null {
  const t = str(value);
  return t ? t : null;
}

function isoTimestampOrNull(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return Number.isNaN(Date.parse(value)) ? null : value;
}

export function clampEventMinutes(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < 1) return null;
  return Math.min(CLIENT_EVENT_MAX_MINUTES, rounded);
}

/** Null for rows without id or organisation (never expected from the table). */
export function clientEventFromRow(row: Record<string, unknown>): ClientEvent | null {
  const id = str(row.id);
  const organisationId = str(row.organisation_id);
  if (!id || !organisationId) return null;
  const approxLabel = strOrNull(row.approx_label);
  const createdAt = str(row.created_at);
  return {
    id,
    organisationId,
    // The table allows only one of both; an approximate label wins if a row ever has both.
    startsAt: approxLabel ? null : isoTimestampOrNull(row.starts_at),
    approxLabel,
    title: str(row.title),
    description: str(row.description),
    durationMinutes: clampEventMinutes(row.duration_minutes),
    format: strOrNull(row.format),
    contactName: strOrNull(row.contact_name),
    rescheduleNote: strOrNull(row.reschedule_note),
    rescheduleRequestedAt: isoTimestampOrNull(row.reschedule_requested_at),
    createdAt,
    updatedAt: str(row.updated_at) || createdAt,
  };
}

export function clientEventsFromRows(rows: unknown[] | null | undefined): ClientEvent[] {
  return (rows ?? [])
    .map((row) => (row && typeof row === "object" ? clientEventFromRow(row as Record<string, unknown>) : null))
    .filter((event): event is ClientEvent => event !== null && (event.startsAt !== null || event.approxLabel !== null));
}

export function isExactClientEvent(event: Pick<ClientEvent, "startsAt">): event is { startsAt: string } {
  return event.startsAt !== null;
}

function byStartThenCreated(a: ClientEvent, b: ClientEvent): number {
  const diff = Date.parse(a.startsAt ?? "") - Date.parse(b.startsAt ?? "");
  if (diff !== 0 && Number.isFinite(diff)) return diff;
  return a.createdAt.localeCompare(b.createdAt);
}

/**
 * What the Übersicht lists: exact appointments that have not started yet (soonest first), then
 * approximate ones by the period their label names ("März 2027" before "Q2 2027"; labels that
 * name no period last, in the order they were entered), at most `limit`. An approximate one
 * whose period is over ("März 2027" from April 2027 on) is left out like a past appointment.
 */
export function upcomingClientEvents(
  events: readonly ClientEvent[],
  now: Date,
  limit: number = CLIENT_EVENTS_SHOWN,
): ClientEvent[] {
  const nowMs = now.getTime();
  const exact = events
    .filter((event) => event.startsAt !== null && Date.parse(event.startsAt) >= nowMs)
    .sort(byStartThenCreated);
  const thisMonth = berlinMonthIndex(nowMs);
  const approx = events
    .filter((event) => event.startsAt === null && event.approxLabel !== null)
    .map((event) => ({ event, period: parseApproxLabel(event.approxLabel) }))
    .filter(({ period }) => period === null || period.to >= thisMonth)
    .sort((a, b) => {
      if (a.period && b.period) {
        const diff = a.period.from - b.period.from || a.period.to - b.period.to;
        if (diff !== 0) return diff;
      } else if (a.period || b.period) {
        return a.period ? -1 : 1;
      }
      return a.event.createdAt.localeCompare(b.event.createdAt);
    })
    .map(({ event }) => event);
  return [...exact, ...approx].slice(0, Math.max(0, limit));
}

/** For the admin list: upcoming and approximate first, then the past ones (newest first). */
export function splitClientEventsForAdmin(
  events: readonly ClientEvent[],
  now: Date,
): { upcoming: ClientEvent[]; past: ClientEvent[] } {
  const upcoming = upcomingClientEvents(events, now, Number.POSITIVE_INFINITY);
  const shown = new Set(upcoming.map((event) => event.id));
  const past = events.filter((event) => !shown.has(event.id)).sort((a, b) => byStartThenCreated(b, a));
  return { upcoming, past };
}

// ---------------------------------------------------------------------------
// German time
// ---------------------------------------------------------------------------

const ZONE_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: CLIENT_EVENT_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function zoneParts(ms: number): { y: number; m: number; d: number; h: number; mi: number; s: number } {
  const parts = ZONE_PARTS.formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour") % 24, mi: get("minute"), s: get("second") };
}

/** Minutes German time is ahead of UTC at this instant (60 in winter, 120 in summer). */
function berlinOffsetMinutes(ms: number): number {
  const p = zoneParts(ms);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000);
}

const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * "2026-12-17T10:00" (what `<input type="datetime-local">` sends), read as German time →
 * UTC ISO timestamp. Null when it is not a valid date and time. A time that does not exist
 * (the hour skipped when summer time starts) moves forward by that hour.
 */
export function berlinLocalToUtcIso(local: string): string | null {
  const match = LOCAL_DATE_TIME.exec(local.trim());
  if (!match) return null;
  const [y, m, d, h, mi] = match.slice(1).map(Number) as [number, number, number, number, number];
  if (m < 1 || m > 12 || h > 23 || mi > 59) return null;
  const naive = Date.UTC(y, m - 1, d, h, mi);
  const check = new Date(naive);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  const first = naive - berlinOffsetMinutes(naive) * 60_000;
  const utc = naive - berlinOffsetMinutes(first) * 60_000;
  return new Date(utc).toISOString();
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** UTC ISO timestamp → "2026-12-17T10:00" in German time (for the admin form); "" if invalid. */
export function utcIsoToBerlinLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const p = zoneParts(ms);
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}T${pad2(p.h)}:${pad2(p.mi)}`;
}

// ---------------------------------------------------------------------------
// Approximate dates ("März 2027", "Q2 2027", "2027")
// ---------------------------------------------------------------------------

/** A month as one number (year · 12 + month − 1), so periods compare and sort as numbers. */
function monthIndex(year: number, month: number): number {
  return year * 12 + month - 1;
}

/** The current month in German time. */
function berlinMonthIndex(ms: number): number {
  const p = zoneParts(ms);
  return monthIndex(p.y, p.m);
}

/** First and last month a label names, both inclusive (see monthIndex). */
export type ApproxPeriod = { from: number; to: number };

const APPROX_MONTHS: Record<string, number> = {
  januar: 1, jänner: 1, jaenner: 1, jan: 1,
  februar: 2, feb: 2,
  märz: 3, maerz: 3, mär: 3, mrz: 3,
  april: 4, apr: 4,
  mai: 5,
  juni: 6, jun: 6,
  juli: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sept: 9, sep: 9,
  oktober: 10, okt: 10,
  november: 11, nov: 11,
  dezember: 12, dez: 12,
};

/** Seasons that lie within one year. "Winter 2027" does not, so it is not read. */
const APPROX_SEASONS: Record<string, [number, number]> = {
  frühjahr: [3, 5], fruehjahr: [3, 5], frühling: [3, 5], fruehling: [3, 5],
  sommer: [6, 8],
  herbst: [9, 11],
};

function approxYear(text: string): number | null {
  const year = Number(text);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null;
}

/**
 * The months an approximate label names: "März 2027" / "Mär. 2027" / "03/2027" (also with
 * "Anfang", "Mitte", "Ende" before it), "Q2 2027" / "2. Quartal 2027", "H1 2027" /
 * "1. Halbjahr 2027", "Frühjahr 2027", "2027". Null for anything else ("nach dem Relaunch"),
 * which then stays on the card until our team changes it.
 */
export function parseApproxLabel(label: string | null | undefined): ApproxPeriod | null {
  const text = normalizeApproxLabel(label ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^(anfang|mitte|ende) /, "");
  const range = (year: number | null, first: number, last: number): ApproxPeriod | null =>
    year === null ? null : { from: monthIndex(year, first), to: monthIndex(year, last) };

  let match = /^(\p{L}+)\.? ?(\d{4})$/u.exec(text);
  if (match) {
    const year = approxYear(match[2]!);
    const month = APPROX_MONTHS[match[1]!];
    if (month) return range(year, month, month);
    const season = APPROX_SEASONS[match[1]!];
    return season ? range(year, season[0], season[1]) : null;
  }
  match = /^(\d{1,2}) ?[./] ?(\d{4})$/.exec(text);
  if (match) {
    const month = Number(match[1]);
    return month >= 1 && month <= 12 ? range(approxYear(match[2]!), month, month) : null;
  }
  match = /^(?:q([1-4])|([1-4])\. ?quartal) ?\/? ?(\d{4})$/.exec(text);
  if (match) {
    const quarter = Number(match[1] ?? match[2]);
    return range(approxYear(match[3]!), quarter * 3 - 2, quarter * 3);
  }
  match = /^(?:h([12])|([12])\. ?halbjahr) ?\/? ?(\d{4})$/.exec(text);
  if (match) {
    const half = Number(match[1] ?? match[2]);
    return range(approxYear(match[3]!), half * 6 - 5, half * 6);
  }
  match = /^(\d{4})$/.exec(text);
  return match ? range(approxYear(match[1]!), 1, 12) : null;
}

const MONTH_YEAR = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });

/** For the admin form, under "Ungefähr": until when the client sees the appointment. */
export function approxLabelVisibilityText(label: string): string | null {
  if (!normalizeApproxLabel(label)) return null;
  const period = parseApproxLabel(label);
  if (!period) {
    return "Kein Monat, Quartal oder Jahr erkannt: bleibt beim Kunden sichtbar, bis Sie den Termin ändern oder löschen.";
  }
  const last = MONTH_YEAR.format(new Date(Date.UTC(Math.floor(period.to / 12), period.to % 12, 1)));
  return `Beim Kunden sichtbar bis Ende ${last}.`;
}

const DATE_LONG = new Intl.DateTimeFormat("de-DE", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: CLIENT_EVENT_TIME_ZONE,
});

const TIME = new Intl.DateTimeFormat("de-DE", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: CLIENT_EVENT_TIME_ZONE,
});

const DATE_TIME_SHORT = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: CLIENT_EVENT_TIME_ZONE,
});

/** "Donnerstag, 17. Dezember 2026 · 10:00 Uhr" or "ca. März 2027". */
export function clientEventWhenText(event: Pick<ClientEvent, "startsAt" | "approxLabel">): string {
  if (event.startsAt) {
    const date = new Date(event.startsAt);
    if (!Number.isNaN(date.getTime())) return `${DATE_LONG.format(date)} · ${TIME.format(date)} Uhr`;
  }
  return event.approxLabel ? `ca. ${event.approxLabel}` : "";
}

/** "17.12.2026, 10:00" (admin lists, e-mails). */
export function formatClientEventDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : DATE_TIME_SHORT.format(date);
}

/** "30 Minuten", "1 Stunde", "1,5 Stunden", "2 Stunden", "75 Minuten". */
export function clientEventDurationText(minutes: number | null | undefined): string | null {
  const n = clampEventMinutes(minutes);
  if (!n) return null;
  if (n === 60) return "1 Stunde";
  if (n % 60 === 0) return `${n / 60} Stunden`;
  if (n > 60 && n % 30 === 0) return `${String(n / 60).replace(".", ",")} Stunden`;
  return n === 1 ? "1 Minute" : `${n} Minuten`;
}

/** "{Dauer} · {Format} · mit {Kontakt}", leaving out what is not set; null when nothing is. */
export function clientEventMetaText(
  event: Pick<ClientEvent, "durationMinutes" | "format" | "contactName">,
): string | null {
  const parts = [
    clientEventDurationText(event.durationMinutes),
    event.format,
    event.contactName ? `mit ${event.contactName}` : null,
  ].filter((part): part is string => Boolean(part && part.trim()));
  return parts.length ? parts.join(" · ") : null;
}

export function clientEventIcsHref(eventId: string): string {
  return `/api/dt/client-portal/events/${encodeURIComponent(eventId)}/ics`;
}

/** One row of the Termine card, texts ready for display. */
export type ClientEventListItem = {
  id: string;
  title: string;
  description: string;
  whenText: string;
  metaText: string | null;
  approx: boolean;
  /** The first exact appointment: highlighted, with "In Kalender eintragen" and "Verschieben". */
  highlighted: boolean;
  icsHref: string | null;
  /** Set when the client already asked to move it. */
  reschedule: { note: string; requestedText: string } | null;
};

export function clientEventListItems(events: readonly ClientEvent[], now: Date): ClientEventListItem[] {
  const upcoming = upcomingClientEvents(events, now);
  const highlightedId = upcoming.find((event) => event.startsAt !== null)?.id ?? null;
  return upcoming.map((event) => ({
    id: event.id,
    title: event.title,
    description: event.description,
    whenText: clientEventWhenText(event),
    metaText: clientEventMetaText(event),
    approx: event.startsAt === null,
    highlighted: event.id === highlightedId,
    icsHref: event.startsAt ? clientEventIcsHref(event.id) : null,
    reschedule:
      event.rescheduleNote && event.rescheduleRequestedAt
        ? { note: event.rescheduleNote, requestedText: formatClientEventDateTime(event.rescheduleRequestedAt) }
        : null,
  }));
}

// ---------------------------------------------------------------------------
// Admin input
// ---------------------------------------------------------------------------

export const CLIENT_EVENT_MODES = ["exact", "approx"] as const;
export type ClientEventMode = (typeof CLIENT_EVENT_MODES)[number];

/** What the admin form sends. `startsAtLocal` is German time ("2026-12-17T10:00"). */
export const clientEventInputSchema = z
  .object({
    mode: z.enum(CLIENT_EVENT_MODES),
    startsAtLocal: z.string().trim().max(20),
    approxLabel: z.string().trim().max(60, "Ungefährer Zeitpunkt: höchstens 60 Zeichen."),
    title: z.string().trim().min(1, "Bitte einen Titel eingeben.").max(200, "Titel: höchstens 200 Zeichen."),
    description: z.string().trim().max(2000, "Beschreibung: höchstens 2000 Zeichen."),
    durationMinutes: z
      .string()
      .trim()
      .refine(
        (v) => v === "" || (/^\d{1,4}$/.test(v) && Number(v) >= 1 && Number(v) <= CLIENT_EVENT_MAX_MINUTES),
        `Dauer: ganze Minuten von 1 bis ${CLIENT_EVENT_MAX_MINUTES}.`,
      ),
    format: z.string().trim().max(80, "Format: höchstens 80 Zeichen."),
    contactName: z.string().trim().max(120, "Mit wem: höchstens 120 Zeichen."),
  })
  .superRefine((input, ctx) => {
    if (input.mode === "exact" && !berlinLocalToUtcIso(input.startsAtLocal)) {
      ctx.addIssue({ code: "custom", path: ["startsAtLocal"], message: "Bitte Datum und Uhrzeit wählen." });
    }
    if (input.mode === "approx" && !normalizeApproxLabel(input.approxLabel)) {
      ctx.addIssue({
        code: "custom",
        path: ["approxLabel"],
        message: "Bitte den ungefähren Zeitpunkt eintragen, z. B. „März 2027“.",
      });
    }
  });

export type ClientEventInput = z.infer<typeof clientEventInputSchema>;

export function emptyClientEventInput(): ClientEventInput {
  return {
    mode: "exact",
    startsAtLocal: "",
    approxLabel: "",
    title: "",
    description: "",
    durationMinutes: "",
    format: "",
    contactName: "",
  };
}

export function clientEventInputFromEvent(event: ClientEvent): ClientEventInput {
  return {
    mode: event.startsAt ? "exact" : "approx",
    startsAtLocal: utcIsoToBerlinLocal(event.startsAt),
    approxLabel: event.approxLabel ?? "",
    title: event.title,
    description: event.description,
    durationMinutes: event.durationMinutes ? String(event.durationMinutes) : "",
    format: event.format ?? "",
    contactName: event.contactName ?? "",
  };
}

/** "ca. März 2027" → "März 2027": the card adds "ca." itself. */
export function normalizeApproxLabel(label: string): string {
  return label.trim().replace(/^(ca\.?|circa|etwa|ungefähr)(\s+|$)/i, "").trim();
}

/** Columns to write for a parsed input; empty text becomes NULL. */
export function clientEventRowFromInput(input: ClientEventInput): Record<string, unknown> {
  const orNull = (value: string) => (value.trim() ? value.trim() : null);
  const exact = input.mode === "exact";
  return {
    starts_at: exact ? berlinLocalToUtcIso(input.startsAtLocal) : null,
    approx_label: exact ? null : orNull(normalizeApproxLabel(input.approxLabel)),
    title: input.title.trim(),
    description: input.description.trim(),
    duration_minutes: clampEventMinutes(input.durationMinutes),
    format: orNull(input.format),
    contact_name: orNull(input.contactName),
  };
}

/**
 * The client's request is answered by a new time: when the admin moves the appointment (or
 * makes it exact/approximate), the open request is cleared.
 */
export function clientEventUpdateRow(
  previous: Pick<ClientEvent, "startsAt" | "approxLabel">,
  input: ClientEventInput,
): Record<string, unknown> {
  const row = clientEventRowFromInput(input);
  const previousStart = previous.startsAt ? new Date(previous.startsAt).getTime() : null;
  const nextStart = typeof row.starts_at === "string" ? new Date(row.starts_at).getTime() : null;
  const moved = previousStart !== nextStart || (previous.approxLabel ?? null) !== (row.approx_label ?? null);
  return moved ? { ...row, ...CLIENT_EVENT_CLEAR_RESCHEDULE } : row;
}

export const CLIENT_EVENT_CLEAR_RESCHEDULE = {
  reschedule_note: null,
  reschedule_requested_at: null,
  reschedule_requested_by: null,
} as const;

/** Edits apply only to the version the form was loaded with (another admin may have saved). */
export const loadedUpdatedAtSchema = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(Date.parse(value)), "Ungültiger Stand. Bitte neu laden.");

export const CLIENT_EVENT_CONFLICT_MESSAGE = "Dieser Termin wurde inzwischen geändert – bitte neu laden.";

// ---------------------------------------------------------------------------
// "Verschieben"
// ---------------------------------------------------------------------------

export const clientEventRescheduleNoteSchema = z
  .string()
  .trim()
  .min(1, "Bitte schreiben Sie kurz, wann es Ihnen besser passt.")
  .max(
    CLIENT_EVENT_RESCHEDULE_MAX_LENGTH,
    `Bitte fassen Sie sich etwas kürzer (höchstens ${CLIENT_EVENT_RESCHEDULE_MAX_LENGTH} Zeichen).`,
  );

/** Who the reschedule e-mail went to: the project lead, else our general notification list. */
export type ClientEventRescheduleRecipient = "project_lead" | "team";

/** Only promise that someone knows when the e-mail actually went out, and name who it was. */
export const CLIENT_EVENT_RESCHEDULE_NOTIFIED: Record<ClientEventRescheduleRecipient, string> = {
  project_lead: "Ihre Anfrage ist bei Ihrer Projektleitung. Sie meldet sich mit einem neuen Termin.",
  team: "Ihre Anfrage ist bei Ihrem Team. Es meldet sich mit einem neuen Termin.",
};
export const CLIENT_EVENT_RESCHEDULE_NOT_NOTIFIED =
  "Ihre Anfrage ist bei uns eingegangen. Wir melden uns mit einem neuen Termin.";

/** `notified`: who got the e-mail; null when none went out. */
export function clientEventRescheduleConfirmation(notified: ClientEventRescheduleRecipient | null): string {
  return notified ? CLIENT_EVENT_RESCHEDULE_NOTIFIED[notified] : CLIENT_EVENT_RESCHEDULE_NOT_NOTIFIED;
}

/** Platform admins see the card as a preview: "Verschieben" would mail the project lead. */
export const CLIENT_EVENT_ADMIN_RESCHEDULE_NOTE =
  "Admin-Vorschau: „Verschieben“ kann nur der Kunde anfragen – das schickt der Projektleitung eine E-Mail.";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** True when the table, the function or a column of the migration is not there yet. */
export function isMissingClientEventsSchema(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  const ours = message.includes(CLIENT_EVENTS_TABLE) || message.includes(CLIENT_EVENT_RESCHEDULE_RPC);
  if (error.code === "42P01" || error.code === "PGRST205" || error.code === "PGRST202" || error.code === "42883") {
    return true;
  }
  if ((error.code === "42703" || error.code === "PGRST204") && /reschedule_|approx_label|starts_at/.test(message)) {
    return true;
  }
  return ours && /does not exist|could not find/i.test(message);
}

export const CLIENT_EVENTS_MISSING_MESSAGE = `Die Tabelle ${CLIENT_EVENTS_TABLE} fehlt noch. Bitte ${CLIENT_EVENTS_UPDATES_MIGRATION_FILE} im Supabase SQL Editor ausführen.`;

/** User-facing text for an error of the table or of `client_request_event_reschedule`. */
export function clientEventErrorMessage(error: { code?: string | null; message?: string | null }): string {
  if (isMissingClientEventsSchema(error)) return CLIENT_EVENTS_MISSING_MESSAGE;
  const message = error.message ?? "";
  if (message.includes("not_authenticated")) return "Bitte melden Sie sich erneut an.";
  if (message.includes("event_not_found")) return "Diesen Termin gibt es nicht mehr. Bitte laden Sie die Seite neu.";
  if (message.includes("event_not_movable")) {
    return "Dieser Termin liegt schon in der Vergangenheit. Bitte schreiben Sie uns eine Nachricht.";
  }
  if (message.includes("invalid_note")) return "Bitte schreiben Sie kurz, wann es Ihnen besser passt.";
  return message || "Unbekannter Fehler.";
}

export const CLIENT_EVENT_GENERIC_CLIENT_ERROR =
  "Das hat gerade nicht geklappt. Bitte versuchen Sie es später noch einmal oder schreiben Sie uns eine Nachricht.";

/**
 * The same for the client: known cases in plain words, everything else (a missing migration,
 * database texts) as a neutral sentence. Details go to the server log instead.
 */
export function clientEventClientErrorMessage(error: { code?: string | null; message?: string | null }): string {
  if (isMissingClientEventsSchema(error)) return CLIENT_EVENT_GENERIC_CLIENT_ERROR;
  const message = error.message ?? "";
  if (/not_authenticated|event_not_found|event_not_movable|invalid_note/.test(message)) {
    return clientEventErrorMessage(error);
  }
  return CLIENT_EVENT_GENERIC_CLIENT_ERROR;
}
