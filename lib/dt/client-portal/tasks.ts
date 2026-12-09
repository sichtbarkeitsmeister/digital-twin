/**
 * Kundenbereich "Von Ihnen benötigt": tasks our team needs from the client.
 * Pure helpers only (no DB, no React, no e-mail), covered by scripts/test-client-portal-tasks.ts
 * and safe to import in client components.
 *
 * Lifecycle: open → reported (the client clicks "Als erledigt melden" or uploads a file,
 * `client_report_task`) → done (our team confirms). Our team may reopen with a note.
 * For the client, "reported" already counts as done.
 */
import { z } from "zod";

import { isIsoDate, normalizeIsoDate, todayInGermany } from "@/lib/dt/client-portal/phases";
import { clientPortalHref } from "@/lib/dt/client-portal/tabs";

export const CLIENT_TASKS_TABLE = "dt_client_tasks";
export const CLIENT_TASK_TEMPLATES_TABLE = "dt_client_task_templates";
export const CLIENT_TASK_REPORT_RPC = "client_report_task";
export const CLIENT_TASKS_MIGRATION_FILE = "database/migrations/20261211_dt_client_tasks.sql";
export const CLIENT_TASKS_REOPENED_AT_MIGRATION_FILE = "database/migrations/20261212_dt_client_tasks_reopened_at.sql";

/** Columns of the first migration; also the fallback while `reopened_at` is not there yet. */
export const CLIENT_TASK_SELECT_BASE =
  "id,organisation_id,template_key,title,description,duration_minutes,due_date,cta_kind,cta_label,cta_url,status,reported_at,reported_by,closed_at,closed_by,reopen_note,position,created_at,updated_at";

export const CLIENT_TASK_SELECT = `${CLIENT_TASK_SELECT_BASE},reopened_at`;

export const CLIENT_TASK_TEMPLATE_SELECT =
  "id,key,title,description,duration_minutes,cta_kind,cta_label,position,active";

export const CLIENT_TASK_CTA_KINDS = ["upload", "access", "link", "none"] as const;
export type ClientTaskCtaKind = (typeof CLIENT_TASK_CTA_KINDS)[number];

export const CLIENT_TASK_STATUSES = ["open", "reported", "done"] as const;
export type ClientTaskStatus = (typeof CLIENT_TASK_STATUSES)[number];

/** What the target button does, for the admin form. */
export const CLIENT_TASK_CTA_KIND_LABELS: Record<ClientTaskCtaKind, string> = {
  upload: "Hochladen",
  access: "Eintragen",
  link: "Link öffnen",
  none: "Nur bestätigen",
};

/** Button text when a task has no own label. */
export const CLIENT_TASK_DEFAULT_CTA_LABELS: Record<ClientTaskCtaKind, string> = {
  upload: "Hochladen",
  access: "Eintragen",
  link: "Öffnen",
  none: "Als erledigt melden",
};

export const CLIENT_TASK_MAX_MINUTES = 999;

export function isClientTaskCtaKind(value: unknown): value is ClientTaskCtaKind {
  return typeof value === "string" && (CLIENT_TASK_CTA_KINDS as readonly string[]).includes(value);
}

export function isClientTaskStatus(value: unknown): value is ClientTaskStatus {
  return typeof value === "string" && (CLIENT_TASK_STATUSES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export type ClientTask = {
  id: string;
  organisationId: string;
  templateKey: string | null;
  title: string;
  description: string;
  durationMinutes: number;
  /** "YYYY-MM-DD" or null. */
  dueDate: string | null;
  ctaKind: ClientTaskCtaKind;
  /** Empty: the default label of the kind. */
  ctaLabel: string;
  /** Only used for kind "link"; empty when unset. */
  ctaUrl: string;
  status: ClientTaskStatus;
  reportedAt: string | null;
  reportedBy: string | null;
  closedAt: string | null;
  closedBy: string | null;
  reopenNote: string;
  /** Last time our team reopened the task; "open since" counts from here. */
  reopenedAt: string | null;
  position: number;
  createdAt: string;
  updatedAt: string | null;
};

export type ClientTaskTemplate = {
  id: string;
  key: string;
  title: string;
  description: string;
  durationMinutes: number;
  ctaKind: ClientTaskCtaKind;
  ctaLabel: string;
  position: number;
  active: boolean;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function textOrNull(value: unknown): string | null {
  const t = text(value);
  return t ? t : null;
}

export function clampTaskMinutes(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(CLIENT_TASK_MAX_MINUTES, Math.max(0, Math.round(n)));
}

function integer(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/** Only http(s) addresses are ever rendered as a link for the client. */
export function isSafeTaskUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return false;
  try {
    const url = new URL(trimmed);
    return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export function clientTaskFromRow(row: Record<string, unknown>): ClientTask {
  const url = text(row.cta_url);
  return {
    id: text(row.id),
    organisationId: text(row.organisation_id),
    templateKey: textOrNull(row.template_key),
    title: text(row.title),
    description: text(row.description),
    durationMinutes: clampTaskMinutes(row.duration_minutes),
    dueDate: normalizeIsoDate(row.due_date),
    ctaKind: isClientTaskCtaKind(row.cta_kind) ? row.cta_kind : "none",
    ctaLabel: text(row.cta_label),
    ctaUrl: isSafeTaskUrl(url) ? url : "",
    status: isClientTaskStatus(row.status) ? row.status : "open",
    reportedAt: textOrNull(row.reported_at),
    reportedBy: textOrNull(row.reported_by),
    closedAt: textOrNull(row.closed_at),
    closedBy: textOrNull(row.closed_by),
    reopenNote: text(row.reopen_note),
    reopenedAt: textOrNull(row.reopened_at),
    position: integer(row.position),
    createdAt: text(row.created_at),
    updatedAt: textOrNull(row.updated_at),
  };
}

export function clientTaskTemplateFromRow(row: Record<string, unknown>): ClientTaskTemplate {
  return {
    id: text(row.id),
    key: text(row.key),
    title: text(row.title),
    description: text(row.description),
    durationMinutes: clampTaskMinutes(row.duration_minutes),
    ctaKind: isClientTaskCtaKind(row.cta_kind) ? row.cta_kind : "none",
    ctaLabel: text(row.cta_label),
    position: integer(row.position),
    active: row.active !== false,
  };
}

/** Client order: position, then oldest first. */
export function sortClientTasks<T extends Pick<ClientTask, "id" | "position" | "createdAt">>(tasks: readonly T[]): T[] {
  return [...tasks].sort(
    (a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

/**
 * True when the error means the tables or the function are not there yet (migration not run).
 */
export function isMissingClientTasksSchema(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205" || error.code === "PGRST202" || error.code === "42883") {
    return true;
  }
  const message = error.message ?? "";
  return (
    (message.includes(CLIENT_TASKS_TABLE) ||
      message.includes(CLIENT_TASK_TEMPLATES_TABLE) ||
      message.includes(CLIENT_TASK_REPORT_RPC)) &&
    /does not exist|could not find/i.test(message)
  );
}

export const CLIENT_TASKS_MISSING_MESSAGE = `Die Aufgaben-Tabellen fehlen noch. Bitte ${CLIENT_TASKS_MIGRATION_FILE} im Supabase SQL Editor ausführen.`;

/**
 * True when `reopened_at` is not there yet (second migration not run): Postgres 42703 on a
 * select, PostgREST PGRST204 on a write.
 */
export function isMissingReopenedAtColumn(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  if (!message.includes("reopened_at")) return false;
  return error.code === "42703" || error.code === "PGRST204" || /does not exist|could not find/i.test(message);
}

/** User-facing text for an error of `client_report_task` or the tables. */
export function clientTaskErrorMessage(error: { code?: string | null; message?: string | null }): string {
  if (isMissingReopenedAtColumn(error)) {
    return `Die Spalte reopened_at fehlt noch. Bitte ${CLIENT_TASKS_REOPENED_AT_MIGRATION_FILE} im Supabase SQL Editor ausführen.`;
  }
  if (isMissingClientTasksSchema(error)) return CLIENT_TASKS_MISSING_MESSAGE;
  const message = error.message ?? "";
  if (message.includes("not_authenticated")) return "Bitte erneut anmelden.";
  if (message.includes("task_not_found")) return "Diese Aufgabe gibt es nicht mehr. Bitte die Seite neu laden.";
  return message || "Unbekannter Fehler.";
}

// ---------------------------------------------------------------------------
// Dates and texts
// ---------------------------------------------------------------------------

const WEEKDAYS = ["So.", "Mo.", "Di.", "Mi.", "Do.", "Fr.", "Sa."] as const;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isoToUtcMs(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/**
 * "Fr., 18.12.": built by hand instead of Intl, so server and browser always agree.
 */
export function formatTaskDueDate(iso: string): string {
  if (!isIsoDate(iso)) return iso;
  const date = new Date(isoToUtcMs(iso));
  return `${WEEKDAYS[date.getUTCDay()]}, ${pad2(date.getUTCDate())}.${pad2(date.getUTCMonth() + 1)}.`;
}

/** Calendar days from `from` to `to` (both "YYYY-MM-DD"); negative when `to` is earlier. */
export function daysBetweenIso(from: string, to: string): number {
  if (!isIsoDate(from) || !isIsoDate(to)) return 0;
  return Math.round((isoToUtcMs(to) - isoToUtcMs(from)) / 86_400_000);
}

/** The calendar date in Germany of a timestamp, or null when it does not parse. */
export function isoDateInGermany(timestamp: string | null | undefined): string | null {
  if (!timestamp) return null;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  return todayInGermany(date);
}

/**
 * Since when a task is open: the last reopen by our team, else its creation. A task reopened
 * today is "seit heute offen", however old it is.
 */
export function clientTaskOpenSince(task: Pick<ClientTask, "createdAt" | "reopenedAt">): string {
  return task.reopenedAt && isoDateInGermany(task.reopenedAt) ? task.reopenedAt : task.createdAt;
}

/** Days from a timestamp (calendar date in Germany) to today; never negative. */
export function clientTaskAgeDays(since: string, today: string): number {
  const start = isoDateInGermany(since);
  if (!start) return 0;
  return Math.max(0, daysBetweenIso(start, today));
}

export function taskAgeText(days: number): string {
  if (days <= 0) return "seit heute offen";
  if (days === 1) return "seit gestern offen";
  return `seit ${days} Tagen offen`;
}

export function taskDeadlineText(dueDate: string): string {
  return `bis ${formatTaskDueDate(dueDate)}`;
}

export function isClientTaskOverdue(task: Pick<ClientTask, "dueDate">, today: string): boolean {
  return Boolean(task.dueDate && isIsoDate(task.dueDate) && task.dueDate < today);
}

/** "bis Fr., 18.12." when a due date is set, else "seit X Tagen offen". */
export function clientTaskTimingText(
  task: Pick<ClientTask, "dueDate" | "createdAt" | "reopenedAt">,
  today: string,
): string {
  if (task.dueDate && isIsoDate(task.dueDate)) return taskDeadlineText(task.dueDate);
  return taskAgeText(clientTaskAgeDays(clientTaskOpenSince(task), today));
}

/** "ca. 3 Min.", or null for 0 minutes. */
export function taskMinutesText(minutes: number): string | null {
  const n = clampTaskMinutes(minutes);
  return n > 0 ? `ca. ${n} Min.` : null;
}

export function sumTaskMinutes(tasks: readonly { durationMinutes: number }[]): number {
  return tasks.reduce((sum, task) => sum + clampTaskMinutes(task.durationMinutes), 0);
}

/** "Zusammen ca. 15 Minuten.", or null when nothing is estimated. */
export function taskMinutesSummary(totalMinutes: number): string | null {
  if (totalMinutes <= 0) return null;
  return totalMinutes === 1 ? "Zusammen ca. 1 Minute." : `Zusammen ca. ${totalMinutes} Minuten.`;
}

export function clientTasksHeading(openCount: number): string {
  return `Von Ihnen benötigt: ${openCount} ${openCount === 1 ? "Aufgabe" : "Aufgaben"}`;
}

export function clientTaskCtaLabel(task: Pick<ClientTask, "ctaKind" | "ctaLabel">): string {
  return task.ctaLabel.trim() || CLIENT_TASK_DEFAULT_CTA_LABELS[task.ctaKind];
}

// ---------------------------------------------------------------------------
// Where the target button leads
// ---------------------------------------------------------------------------

/**
 * Where upload and access tasks lead: "Unterlagen und Zugänge" in the Kundenbereich
 * (`?tab=docs&task=`). An upload there, or saving the form for an access task, reports the task.
 * "onboarding" would send them to /dashboard/onboarding again (still works with `?task=`).
 */
export const CLIENT_TASK_DOCS_TARGET = "portal-docs" as "onboarding" | "portal-docs";

export function clientTaskDocsHref(organisationId: string, taskId: string): string {
  if (CLIENT_TASK_DOCS_TARGET === "portal-docs") {
    return `${clientPortalHref({ organisationId, tab: "docs" })}&task=${encodeURIComponent(taskId)}`;
  }
  const qs = new URLSearchParams({ org: organisationId, task: taskId });
  return `/dashboard/onboarding?${qs.toString()}`;
}

export type ClientTaskTarget =
  | { type: "href"; href: string; external: boolean }
  /** The button reports the task (kind "none"). */
  | { type: "report" };

/** Null for a "link" task without a valid address: then only "Als erledigt melden" is shown. */
export function clientTaskTarget(
  task: Pick<ClientTask, "id" | "ctaKind" | "ctaUrl">,
  organisationId: string,
): ClientTaskTarget | null {
  switch (task.ctaKind) {
    case "upload":
    case "access":
      return { type: "href", href: clientTaskDocsHref(organisationId, task.id), external: false };
    case "link":
      return isSafeTaskUrl(task.ctaUrl) ? { type: "href", href: task.ctaUrl.trim(), external: true } : null;
    case "none":
      return { type: "report" };
  }
}

// ---------------------------------------------------------------------------
// The client's list
// ---------------------------------------------------------------------------

/**
 * One task as the client card shows it. Texts with dates are computed on the server, so the
 * browser only re-numbers after a report.
 */
export type ClientTaskItem = {
  id: string;
  title: string;
  description: string;
  status: "open" | "reported";
  ctaKind: ClientTaskCtaKind;
  ctaLabel: string;
  target: ClientTaskTarget | null;
  timingText: string;
  overdue: boolean;
  durationMinutes: number;
  minutesText: string | null;
  /** Shown under an open task that our team reopened. */
  reopenNote: string;
};

/** Open and reported tasks in client order; done tasks are left out. */
export function clientTaskItems(
  tasks: readonly ClientTask[],
  options: { today: string; organisationId: string },
): ClientTaskItem[] {
  return sortClientTasks(tasks.filter((task) => task.status !== "done")).map((task) => ({
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status === "reported" ? "reported" : "open",
    ctaKind: task.ctaKind,
    ctaLabel: clientTaskCtaLabel(task),
    target: clientTaskTarget(task, options.organisationId),
    timingText: clientTaskTimingText(task, options.today),
    overdue: isClientTaskOverdue(task, options.today),
    durationMinutes: task.durationMinutes,
    minutesText: taskMinutesText(task.durationMinutes),
    reopenNote: task.status === "open" ? task.reopenNote : "",
  }));
}

export type ClientTaskListEntry = ClientTaskItem & {
  /** 1, 2, 3 … over the open tasks; null for reported ones. */
  number: number | null;
  /** The first open task: solid button and strong chip. */
  first: boolean;
  /** Strong amber chip: overdue or first. */
  strongTiming: boolean;
};

export type ClientTaskListSummary = {
  entries: ClientTaskListEntry[];
  openCount: number;
  /** Minutes of the open tasks only. */
  totalMinutes: number;
};

/** Numbers the open tasks and adds up their minutes. Reported tasks count as done. */
export function summarizeClientTaskItems(items: readonly ClientTaskItem[]): ClientTaskListSummary {
  let number = 0;
  const entries = items.map((item): ClientTaskListEntry => {
    if (item.status !== "open") return { ...item, number: null, first: false, strongTiming: false };
    number += 1;
    const first = number === 1;
    return { ...item, number, first, strongTiming: first || item.overdue };
  });
  const open = items.filter((item) => item.status === "open");
  return { entries, openCount: open.length, totalMinutes: sumTaskMinutes(open) };
}

// ---------------------------------------------------------------------------
// Admin: input, templates, order
// ---------------------------------------------------------------------------

const optionalIsoDate = z
  .string()
  .trim()
  .refine((v) => v === "" || isIsoDate(v), "Bitte ein gültiges Datum wählen.");

/** What the admin form sends for a custom or edited task. */
export const clientTaskInputSchema = z
  .object({
    title: z.string().trim().min(1, "Bitte einen Titel eingeben.").max(200, "Titel: höchstens 200 Zeichen."),
    description: z.string().trim().max(1000, "Beschreibung: höchstens 1000 Zeichen."),
    durationMinutes: z
      .number()
      .int("Minuten: bitte eine ganze Zahl.")
      .min(0, "Minuten: nicht negativ.")
      .max(CLIENT_TASK_MAX_MINUTES, `Minuten: höchstens ${CLIENT_TASK_MAX_MINUTES}.`),
    dueDate: optionalIsoDate,
    ctaKind: z.enum(CLIENT_TASK_CTA_KINDS),
    ctaLabel: z.string().trim().max(60, "Knopftext: höchstens 60 Zeichen."),
    ctaUrl: z
      .string()
      .trim()
      .max(2000, "Link: höchstens 2000 Zeichen.")
      .refine((v) => v === "" || isSafeTaskUrl(v), "Link: bitte eine Adresse mit https:// eingeben."),
  });

export type ClientTaskInput = z.infer<typeof clientTaskInputSchema>;

export function emptyClientTaskInput(): ClientTaskInput {
  return {
    title: "",
    description: "",
    durationMinutes: 5,
    dueDate: "",
    ctaKind: "none",
    ctaLabel: "",
    ctaUrl: "",
  };
}

export function clientTaskInputFromTask(task: ClientTask): ClientTaskInput {
  return {
    title: task.title,
    description: task.description,
    durationMinutes: task.durationMinutes,
    dueDate: task.dueDate ?? "",
    ctaKind: task.ctaKind,
    ctaLabel: task.ctaLabel,
    ctaUrl: task.ctaUrl,
  };
}

/** Columns to write; empty text becomes NULL, a link only for kind "link". */
export function clientTaskRowFromInput(input: ClientTaskInput): Record<string, unknown> {
  const orNull = (value: string) => (value.trim() ? value.trim() : null);
  return {
    title: input.title.trim(),
    description: input.description.trim(),
    duration_minutes: clampTaskMinutes(input.durationMinutes),
    due_date: input.dueDate && isIsoDate(input.dueDate.trim()) ? input.dueDate.trim() : null,
    cta_kind: input.ctaKind,
    cta_label: orNull(input.ctaLabel),
    cta_url: input.ctaKind === "link" && isSafeTaskUrl(input.ctaUrl) ? input.ctaUrl.trim() : null,
  };
}

/** A new task copied from the standard list. */
export function clientTaskRowFromTemplate(
  template: ClientTaskTemplate,
  options: { organisationId: string; position: number; createdBy: string },
): Record<string, unknown> {
  return {
    organisation_id: options.organisationId,
    template_key: template.key,
    title: template.title,
    description: template.description,
    duration_minutes: clampTaskMinutes(template.durationMinutes),
    cta_kind: template.ctaKind,
    cta_label: template.ctaLabel || null,
    position: options.position,
    created_by: options.createdBy,
  };
}

/** Position for the next new task: after all others. */
export function nextClientTaskPosition(tasks: readonly Pick<ClientTask, "position">[]): number {
  return tasks.reduce((max, task) => Math.max(max, task.position + 1), 0);
}

/**
 * Splits the chosen standard tasks: those the organisation already has open or reported are
 * skipped (a done one may be added again, e.g. a second "Text prüfen").
 */
export function splitTemplatesToAdd<T extends Pick<ClientTaskTemplate, "key">>(
  chosen: readonly T[],
  existing: readonly Pick<ClientTask, "templateKey" | "status">[],
): { add: T[]; skipped: T[] } {
  const active = new Set(
    existing.filter((task) => task.status !== "done" && task.templateKey).map((task) => task.templateKey),
  );
  const add: T[] = [];
  const skipped: T[] = [];
  for (const template of chosen) (active.has(template.key) ? skipped : add).push(template);
  return { add, skipped };
}

function taskCount(n: number): string {
  return n === 1 ? "1 Aufgabe" : `${n} Aufgaben`;
}

/** Toast after "Ausgewählte hinzufügen". */
export function addTemplatesResultMessage(
  added: number,
  skipped: readonly Pick<ClientTaskTemplate, "title">[],
): string {
  const titles = skipped.map((template) => `„${template.title}“`).join(", ");
  if (added === 0) {
    return skipped.length === 1
      ? `Nichts hinzugefügt: ${titles} ist schon offen oder gemeldet.`
      : `Nichts hinzugefügt: Alle ${skipped.length} sind schon offen oder gemeldet (${titles}).`;
  }
  const addedText = `${taskCount(added)} hinzugefügt.`;
  if (skipped.length === 0) return addedText;
  return `${addedText} ${skipped.length} übersprungen, weil schon offen oder gemeldet: ${titles}.`;
}

/**
 * Columns for "Wieder öffnen". `reopened_at` restarts "seit X Tagen offen"; leave it out with
 * `withReopenedAt: false` while the column does not exist yet.
 */
export function clientTaskReopenPatch(
  note: string,
  options: { now?: Date; withReopenedAt?: boolean } = {},
): Record<string, unknown> {
  return {
    status: "open",
    reopen_note: note.trim(),
    ...(options.withReopenedAt === false ? {} : { reopened_at: (options.now ?? new Date()).toISOString() }),
    reported_at: null,
    reported_by: null,
    closed_at: null,
    closed_by: null,
  };
}

export const reopenNoteSchema = z
  .string()
  .trim()
  .min(1, "Bitte kurz schreiben, was noch fehlt.")
  .max(1000, "Hinweis: höchstens 1000 Zeichen.");

/**
 * Moves a task one place up or down among the tasks the client sees (open and reported) and
 * numbers them 0, 1, 2 … Returns only the rows whose position changes; empty when the task
 * cannot move (first/last, done or unknown).
 */
export function moveClientTask(
  tasks: readonly Pick<ClientTask, "id" | "status" | "position" | "createdAt">[],
  taskId: string,
  direction: "up" | "down",
): { id: string; position: number }[] {
  const ordered = sortClientTasks(tasks.filter((task) => task.status !== "done"));
  const index = ordered.findIndex((task) => task.id === taskId);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= ordered.length) return [];
  const next = [...ordered];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next
    .map((task, position) => ({ id: task.id, position, before: task.position }))
    .filter((row) => row.position !== row.before)
    .map(({ id, position }) => ({ id, position }));
}

// ---------------------------------------------------------------------------
// E-mail when the client reports a task
// ---------------------------------------------------------------------------

export type ClientTaskReportVia = "button" | "upload" | "access";

export const CLIENT_TASK_REPORTED_EMAIL_KIND = "client_portal.task_reported";

/** The project lead from the Kundenbereich, else the general notification list. */
export function clientTaskReportRecipients(projectLeadEmail: string | null | undefined, fallback: readonly string[]): string[] {
  const lead = (projectLeadEmail ?? "").trim();
  if (lead) return [lead];
  return [...new Set(fallback.map((address) => address.trim()).filter(Boolean))];
}

export function clientTaskReportedSubject(organisationName: string, taskTitle: string): string {
  return `Kundenbereich: ${organisationName} hat „${taskTitle}“ als erledigt gemeldet`;
}

export function clientTaskReportedText(input: {
  organisationName: string;
  taskTitle: string;
  reporter: string | null;
  via: ClientTaskReportVia;
  portalUrl: string;
}): string {
  const lines = [
    `${input.organisationName} hat im Kundenbereich die Aufgabe „${input.taskTitle}“ als erledigt gemeldet.`,
    "",
    input.via === "upload"
      ? "Weg: automatisch beim Hochladen einer Datei."
      : input.via === "access"
        ? "Weg: automatisch beim Speichern unter „Unterlagen und Zugänge“."
        : "Weg: Klick auf „Als erledigt melden“.",
  ];
  if (input.reporter) lines.push(`Gemeldet von: ${input.reporter}`);
  lines.push(
    "",
    "Bitte prüfen und im Admin-Kasten des Kundenbereichs bestätigen oder mit einem Hinweis wieder öffnen:",
    input.portalUrl,
    "",
  );
  return lines.join("\n");
}

/** Absolute link to the organisation's Kundenbereich. */
export function clientTaskPortalUrl(baseUrl: string, organisationId: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${clientPortalHref({ organisationId })}`;
}
