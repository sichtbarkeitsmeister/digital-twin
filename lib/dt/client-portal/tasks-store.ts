import "server-only";

/**
 * Kundenbereich "Von Ihnen benötigt": loading tasks and templates, reporting a task as done
 * and the e-mail to the project lead. Used by the slot, the admin section, the server actions
 * and the onboarding upload route.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ClientPortalLoadError } from "@/lib/dt/client-portal/access";
import { CLIENT_PORTAL_TABLE } from "@/lib/dt/client-portal/settings";
import {
  CLIENT_TASK_REPORT_RPC,
  CLIENT_TASK_REPORTED_EMAIL_KIND,
  CLIENT_TASK_SELECT,
  CLIENT_TASK_SELECT_BASE,
  CLIENT_TASK_TEMPLATE_SELECT,
  CLIENT_TASK_TEMPLATES_TABLE,
  CLIENT_TASKS_TABLE,
  clientTaskErrorMessage,
  clientTaskFromRow,
  clientTaskPortalUrl,
  clientTaskReportedSubject,
  clientTaskReportedText,
  clientTaskReportRecipients,
  clientTaskTemplateFromRow,
  isClientTaskStatus,
  isMissingClientTasksSchema,
  isMissingReopenedAtColumn,
  sortClientTasks,
  type ClientTask,
  type ClientTaskCtaKind,
  type ClientTaskReportVia,
  type ClientTaskStatus,
  type ClientTaskTemplate,
} from "@/lib/dt/client-portal/tasks";
import { isPlatformAdmin } from "@/lib/dt/org-access";
import { getAppBaseUrl, parseEmailList, sendEmail } from "@/lib/email/mailer";
import { renderBrandedEmail } from "@/lib/email/templates";
import { organisationOptionLabel } from "@/lib/shared/organisation-option";
import { createServiceClient } from "@/lib/supabase/service";

function loadError(error: { code?: string; message: string }): ClientPortalLoadError {
  return { message: clientTaskErrorMessage(error), missingTable: isMissingClientTasksSchema(error) };
}

/**
 * All tasks of an organisation (RLS: members and platform admins), in client order.
 * Until `20261212_dt_client_tasks_reopened_at.sql` has run, it reads without `reopened_at`
 * ("seit X Tagen offen" then counts from creation, as before).
 */
export async function loadClientTasks(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<{ tasks: ClientTask[]; error: ClientPortalLoadError | null }> {
  const query = (columns: string) =>
    supabase
      .from(CLIENT_TASKS_TABLE)
      .select(columns)
      .eq("organisation_id", organisationId)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true });
  let { data, error } = await query(CLIENT_TASK_SELECT);
  if (error && isMissingReopenedAtColumn(error)) ({ data, error } = await query(CLIENT_TASK_SELECT_BASE));
  if (error) return { tasks: [], error: loadError(error) };
  return {
    // The column list is a variable, so supabase-js cannot type the rows.
    tasks: sortClientTasks(((data ?? []) as unknown as Record<string, unknown>[]).map(clientTaskFromRow)),
    error: null,
  };
}

/** The standard list (RLS: platform admins only). */
export async function loadClientTaskTemplates(
  supabase: SupabaseClient,
  options?: { activeOnly?: boolean },
): Promise<{ templates: ClientTaskTemplate[]; error: ClientPortalLoadError | null }> {
  let query = supabase
    .from(CLIENT_TASK_TEMPLATES_TABLE)
    .select(CLIENT_TASK_TEMPLATE_SELECT)
    .order("position", { ascending: true })
    .order("title", { ascending: true });
  if (options?.activeOnly) query = query.eq("active", true);
  const { data, error } = await query;
  if (error) return { templates: [], error: loadError(error) };
  return {
    templates: (data ?? []).map((row) => clientTaskTemplateFromRow(row as Record<string, unknown>)),
    error: null,
  };
}

/** Labels of users for the admin lists (e-mail address from `profiles`). */
export async function loadUserLabels(userIds: readonly (string | null)[]): Promise<Record<string, string>> {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return {};
  try {
    const service = createServiceClient();
    const { data } = await service.from("profiles").select("id,email").in("id", ids);
    const out: Record<string, string> = {};
    for (const row of data ?? []) {
      const { id, email } = row as { id?: unknown; email?: unknown };
      if (typeof id === "string" && typeof email === "string" && email.trim()) out[id] = email.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export const CLIENT_TASK_ADMIN_REPORT_MESSAGE =
  "Nur der Kunde kann Aufgaben als erledigt melden. Als Admin bitte oben im Admin-Kasten bestätigen.";

export type ReportClientTaskResult =
  | { ok: true; changed: boolean; status: ClientTaskStatus; title: string }
  | { ok: false; message: string; reason: "admin" | "not_found" | "wrong_kind" | "error" };

/**
 * Reports a task as done for the signed-in user: `client_report_task` (open → reported; checks
 * membership and that the Kundenbereich is enabled), then the e-mail to the project lead.
 * A task that is already reported or done stays as it is and sends no second e-mail.
 *
 * `requireKind` limits it to one kind of task (the upload route only reports upload tasks).
 *
 * Platform admins are refused: they see the Kundenbereich as a preview, and a click (or an
 * upload on the onboarding page) must not mark the task reported or mail the project lead.
 * They confirm in the admin panel instead.
 */
export async function reportClientTask(
  supabase: SupabaseClient,
  input: {
    userId: string;
    organisationId: string;
    taskId: string;
    via: ClientTaskReportVia;
    requireKind?: ClientTaskCtaKind;
  },
): Promise<ReportClientTaskResult> {
  if (await isPlatformAdmin(supabase, input.userId)) {
    return { ok: false, message: CLIENT_TASK_ADMIN_REPORT_MESSAGE, reason: "admin" };
  }

  // Read first (RLS), so a task id from another organisation or of the wrong kind never
  // reaches the function.
  const { data: row, error: readError } = await supabase
    .from(CLIENT_TASKS_TABLE)
    .select("id,organisation_id,title,cta_kind,status")
    .eq("id", input.taskId)
    .maybeSingle();
  if (readError) return { ok: false, message: clientTaskErrorMessage(readError), reason: "error" };
  const task = row as { organisation_id?: unknown; cta_kind?: unknown } | null;
  if (!task || task.organisation_id !== input.organisationId) {
    return { ok: false, message: "Diese Aufgabe gibt es nicht mehr. Bitte die Seite neu laden.", reason: "not_found" };
  }
  if (input.requireKind && task.cta_kind !== input.requireKind) {
    return { ok: false, message: "Diese Aufgabe wird nicht durch ein Hochladen erledigt.", reason: "wrong_kind" };
  }

  const { data, error } = await supabase.rpc(CLIENT_TASK_REPORT_RPC, { p_task_id: input.taskId });
  if (error) {
    const reason = (error.message ?? "").includes("task_not_found") ? "not_found" : "error";
    return { ok: false, message: clientTaskErrorMessage(error), reason };
  }
  const result = (Array.isArray(data) ? data[0] : data) as
    | { title?: unknown; status?: unknown; changed?: unknown }
    | null
    | undefined;
  if (!result) return { ok: false, message: "Die Aufgabe konnte nicht gemeldet werden.", reason: "error" };

  const title = typeof result.title === "string" ? result.title : "";
  const status: ClientTaskStatus = isClientTaskStatus(result.status) ? result.status : "reported";
  const changed = result.changed === true;

  if (changed) {
    await notifyClientTaskReported({
      organisationId: input.organisationId,
      taskId: input.taskId,
      taskTitle: title,
      reportedByUserId: input.userId,
      via: input.via,
    });
  }

  return { ok: true, changed, status, title };
}

/**
 * E-mail to the project lead (`dt_client_portal.project_lead_email`), else to
 * SURVEY_NOTIFICATIONS_TO. Never throws: the report itself already succeeded, and every
 * attempt is logged in `email_send_logs`.
 */
export async function notifyClientTaskReported(input: {
  organisationId: string;
  taskId: string;
  taskTitle: string;
  reportedByUserId: string;
  via: ClientTaskReportVia;
}): Promise<void> {
  try {
    const service = createServiceClient();
    const [portal, org, config, reporterRow] = await Promise.all([
      service.from(CLIENT_PORTAL_TABLE).select("project_lead_email").eq("organisation_id", input.organisationId).maybeSingle(),
      service.from("organisations").select("id,name").eq("id", input.organisationId).maybeSingle(),
      service.from("dt_org_config").select("display_name").eq("organisation_id", input.organisationId).maybeSingle(),
      service.from("profiles").select("email").eq("id", input.reportedByUserId).maybeSingle(),
    ]);

    const organisationName = organisationOptionLabel({
      id: input.organisationId,
      name: (org.data as { name?: string } | null)?.name ?? "Ein Kunde",
      displayName: (config.data as { display_name?: string | null } | null)?.display_name ?? null,
    });
    const leadEmail = (portal.data as { project_lead_email?: string | null } | null)?.project_lead_email ?? null;
    const to = clientTaskReportRecipients(leadEmail, parseEmailList(process.env.SURVEY_NOTIFICATIONS_TO));
    const reporter = (reporterRow.data as { email?: string } | null)?.email?.trim() || null;
    const portalUrl = clientTaskPortalUrl(getAppBaseUrl(), input.organisationId);
    const subject = clientTaskReportedSubject(organisationName, input.taskTitle);

    await sendEmail({
      to,
      subject,
      text: clientTaskReportedText({
        organisationName,
        taskTitle: input.taskTitle,
        reporter,
        via: input.via,
        portalUrl,
      }),
      html: renderBrandedEmail({
        title: subject,
        eyebrow: "Kundenbereich",
        headline: "Aufgabe als erledigt gemeldet",
        intro: `${organisationName} hat im Kundenbereich eine Aufgabe als erledigt gemeldet. Bitte prüfen und im Admin-Kasten bestätigen oder mit einem Hinweis wieder öffnen.`,
        details: [
          { label: "Kunde", value: organisationName },
          { label: "Aufgabe", value: input.taskTitle },
          {
            label: "Weg",
            value:
              input.via === "upload"
                ? "automatisch beim Hochladen einer Datei"
                : input.via === "access"
                  ? "automatisch beim Speichern unter „Unterlagen und Zugänge“"
                  : "Klick auf „Als erledigt melden“",
          },
          ...(reporter ? [{ label: "Gemeldet von", value: reporter }] : []),
        ],
        actions: [{ label: "Kundenbereich öffnen", href: portalUrl }],
        preheader: `${organisationName}: „${input.taskTitle}“ erledigt gemeldet`,
        footerText: "Du erhältst diese Nachricht als Projektleitung im Kundenbereich oder als Empfänger für Benachrichtigungen.",
      }),
      context: {
        kind: CLIENT_TASK_REPORTED_EMAIL_KIND,
        organisationId: input.organisationId,
        triggeredByUserId: input.reportedByUserId,
        metadata: { taskId: input.taskId, via: input.via, recipient: leadEmail ? "project_lead" : "fallback" },
      },
    });
  } catch (err) {
    console.error("[client-portal] task reported e-mail failed", err instanceof Error ? err.message : err);
  }
}
