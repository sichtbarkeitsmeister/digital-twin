/**
 * Kundenbereich, "Hilfe und Nachrichten": the client writes a question, change request or
 * problem; the team answers and sets the status. Table `dt_client_messages`.
 *
 * Everything here is pure (no Supabase, no mail) so scripts/test-client-portal-messages.ts
 * covers it, and client components may import it. E-mail texts: ./message-emails.ts.
 * Loading and sending: ./messages-server.ts. Server actions:
 * app/dashboard/kundenbereich/messages-actions.ts.
 */
import { z } from "zod";

export const CLIENT_MESSAGES_TABLE = "dt_client_messages";

export const CLIENT_MESSAGES_SELECT =
  "id,organisation_id,author_user_id,kind,body,status,reply,replied_by,replied_at,created_at,updated_at";

export const CLIENT_MESSAGES_MIGRATION_FILE = "database/migrations/20261213_dt_client_messages.sql";

/**
 * Id of the "Nachricht schreiben" card. The button on the contact card links to
 * `?tab=requests#nachricht-schreiben`; Next scrolls there and focuses the card, which hands
 * the focus to the text field.
 */
export const CLIENT_MESSAGE_COMPOSE_ANCHOR = "nachricht-schreiben";

export const CLIENT_MESSAGE_MAX_LENGTH = 5000;

/** Same-author limit per window, so a stuck button cannot flood the project lead's inbox. */
export const CLIENT_MESSAGE_RATE_LIMIT = { count: 10, minutes: 10 } as const;

/** Admin page with every open message of every organisation ("Postfach"). */
export const CLIENT_MESSAGES_ADMIN_PATH = "/dashboard/admin/kundenbereich-nachrichten";

/** Confirmation under "Nachricht senden": only promise a mail when one actually went out. */
export const CLIENT_MESSAGE_SENT_NOTIFIED = "Gesendet. Ihr Team wurde informiert.";
export const CLIENT_MESSAGE_SENT_NOT_NOTIFIED = "Ihre Nachricht ist bei uns eingegangen.";

export function clientMessageSentConfirmation(teamNotified: boolean): string {
  return teamNotified ? CLIENT_MESSAGE_SENT_NOTIFIED : CLIENT_MESSAGE_SENT_NOT_NOTIFIED;
}

/**
 * Platform admins viewing a client's tab get this instead of the form: they would write as
 * themselves and mail the project lead.
 */
export const CLIENT_MESSAGE_ADMIN_COMPOSE_NOTE = "Nachrichten schreibt der Kunde. Antworten Sie im Postfach.";

/** A reply form was loaded before someone else saved this message. */
export const CLIENT_MESSAGE_CONFLICT_MESSAGE = "Diese Nachricht wurde inzwischen geändert – bitte neu laden.";

export const CLIENT_MESSAGE_KINDS = ["frage", "aenderung", "problem"] as const;
export type ClientMessageKind = (typeof CLIENT_MESSAGE_KINDS)[number];

export const CLIENT_MESSAGE_KIND_LABELS: Record<ClientMessageKind, string> = {
  frage: "Frage",
  aenderung: "Änderungswunsch",
  problem: "Problem mit der Website",
};

export const CLIENT_MESSAGE_STATUSES = ["eingegangen", "in_arbeit", "erledigt"] as const;
export type ClientMessageStatus = (typeof CLIENT_MESSAGE_STATUSES)[number];

export const CLIENT_MESSAGE_STATUS_LABELS: Record<ClientMessageStatus, string> = {
  eingegangen: "Eingegangen",
  in_arbeit: "In Arbeit",
  erledigt: "Erledigt",
};

export function isClientMessageKind(value: unknown): value is ClientMessageKind {
  return typeof value === "string" && (CLIENT_MESSAGE_KINDS as readonly string[]).includes(value);
}

export function isClientMessageStatus(value: unknown): value is ClientMessageStatus {
  return typeof value === "string" && (CLIENT_MESSAGE_STATUSES as readonly string[]).includes(value);
}

export type ClientMessage = {
  id: string;
  organisationId: string;
  authorUserId: string | null;
  kind: ClientMessageKind;
  body: string;
  status: ClientMessageStatus;
  /** Null until the team answers. */
  reply: string | null;
  repliedBy: string | null;
  repliedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** For the admin views: the author's e-mail and, on the cross-organisation page, the org. */
export type ClientMessageAdminItem = ClientMessage & {
  authorEmail: string | null;
  organisationName: string | null;
};

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function strOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** Null for rows without id or organisation (never expected from the table). */
export function clientMessageFromRow(row: Record<string, unknown>): ClientMessage | null {
  const id = str(row.id);
  const organisationId = str(row.organisation_id);
  if (!id || !organisationId) return null;
  const createdAt = str(row.created_at);
  return {
    id,
    organisationId,
    authorUserId: strOrNull(row.author_user_id),
    kind: isClientMessageKind(row.kind) ? row.kind : "frage",
    body: str(row.body),
    status: isClientMessageStatus(row.status) ? row.status : "eingegangen",
    reply: strOrNull(row.reply),
    repliedBy: strOrNull(row.replied_by),
    repliedAt: strOrNull(row.replied_at),
    createdAt,
    updatedAt: str(row.updated_at) || createdAt,
  };
}

export function clientMessagesFromRows(rows: unknown[] | null | undefined): ClientMessage[] {
  return (rows ?? [])
    .map((row) => (row && typeof row === "object" ? clientMessageFromRow(row as Record<string, unknown>) : null))
    .filter((message): message is ClientMessage => message !== null);
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

/** First non-empty line, whitespace collapsed, at most `max` characters. */
export function clientMessageTitle(body: string, max = 120): string {
  const firstLine = body
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .find(Boolean);
  return firstLine ? truncate(firstLine, max) : "(ohne Text)";
}

/** Everything after the title line, trimmed; empty when the message is one line. */
export function clientMessageRest(body: string): string {
  const lines = body.split(/\r?\n/);
  const titleIndex = lines.findIndex((line) => line.trim());
  if (titleIndex < 0) return "";
  return lines
    .slice(titleIndex + 1)
    .join("\n")
    .trim();
}

/** One line, at most `max` characters: for e-mail previews. */
export function clientMessagePreview(text: string, max = 160): string {
  return truncate(text.replace(/\s+/g, " ").trim(), max);
}

/** "09.12.2026" (German time). */
export function formatClientMessageDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "Europe/Berlin" }).format(date);
}

/** "09.12.2026, 14:05" (German time). */
export function formatClientMessageDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("de-DE", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Berlin",
  }).format(date);
}

// --- Input ------------------------------------------------------------------

/** What the client form sends. */
export const clientMessageInputSchema = z.object({
  kind: z.enum(CLIENT_MESSAGE_KINDS, { message: "Bitte wählen Sie, worum es geht." }),
  body: z
    .string()
    .trim()
    .min(1, "Bitte schreiben Sie Ihre Nachricht.")
    .max(CLIENT_MESSAGE_MAX_LENGTH, `Ihre Nachricht ist zu lang (höchstens ${CLIENT_MESSAGE_MAX_LENGTH} Zeichen).`),
});

export type ClientMessageInput = z.infer<typeof clientMessageInputSchema>;

/** What the admin reply form sends. An empty reply removes the answer. */
export const clientMessageReplyInputSchema = z.object({
  status: z.enum(CLIENT_MESSAGE_STATUSES, { message: "Ungültiger Status." }),
  reply: z
    .string()
    .trim()
    .max(CLIENT_MESSAGE_MAX_LENGTH, `Antwort: höchstens ${CLIENT_MESSAGE_MAX_LENGTH} Zeichen.`),
  /** Did the admin change the reply field? If not, the stored reply is left alone. */
  replyEdited: z.boolean(),
  /** `updated_at` of the row the form was loaded with; the save only applies to that version. */
  loadedUpdatedAt: z
    .string()
    .trim()
    .refine((value) => !Number.isNaN(Date.parse(value)), "Ungültiger Stand der Nachricht. Bitte neu laden."),
});

export type ClientMessageReplyInput = z.infer<typeof clientMessageReplyInputSchema>;

/**
 * Columns to update for a saved reply. The reply columns are only touched when the admin
 * edited the field and the text differs from the stored one; `replied_by`/`replied_at` follow
 * the text. `notifyAuthor` is true when there is a new or changed answer: then the author gets
 * the "Sie haben eine Antwort" e-mail. A status change alone sends nothing.
 *
 * Stale forms are caught separately: the update only applies to the row version
 * `input.loadedUpdatedAt` (see saveClientMessageReplyAction).
 */
export function clientMessageReplyUpdate(
  previous: Pick<ClientMessage, "reply">,
  input: Pick<ClientMessageReplyInput, "status" | "reply" | "replyEdited">,
  adminUserId: string,
  nowIso: string,
): { row: Record<string, unknown>; replyChanged: boolean; notifyAuthor: boolean } {
  const reply = input.reply.trim() || null;
  const replyChanged = input.replyEdited && (previous.reply?.trim() || null) !== reply;
  const row: Record<string, unknown> = { status: input.status };
  if (replyChanged) {
    row.reply = reply;
    row.replied_by = reply ? adminUserId : null;
    row.replied_at = reply ? nowIso : null;
  }
  return { row, replyChanged, notifyAuthor: replyChanged && reply !== null };
}

/** True when the table is not there yet (migration not run). */
export function isMissingClientMessagesTable(
  error: { code?: string | null; message?: string | null } | null,
): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const message = error.message ?? "";
  return message.includes(CLIENT_MESSAGES_TABLE) && /does not exist|could not find/i.test(message);
}
