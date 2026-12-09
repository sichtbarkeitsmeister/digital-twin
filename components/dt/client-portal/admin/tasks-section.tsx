import type { ClientPortalAdminSectionProps } from "@/components/dt/client-portal/admin/types";
import { ClientTasksAdmin, type ClientTaskAdminRow } from "@/components/dt/client-portal/tasks/client-tasks-admin";
import { clientTaskTimingText, isClientTaskOverdue } from "@/lib/dt/client-portal/tasks";
import { loadClientTasks, loadClientTaskTemplates, loadUserLabels } from "@/lib/dt/client-portal/tasks-store";
import { createClient } from "@/lib/supabase/server";

function formatDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("de-DE", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Berlin",
  }).format(date);
}

/**
 * Admin: "Von Ihnen benötigt". Loads tasks, the standard list and who reported/closed what;
 * dates are formatted here so server and browser render the same text.
 */
export async function ClientTasksSection({ ctx }: ClientPortalAdminSectionProps) {
  const supabase = await createClient();
  const [tasksLoad, templatesLoad] = await Promise.all([
    loadClientTasks(supabase, ctx.organisationId),
    loadClientTaskTemplates(supabase, { activeOnly: true }),
  ]);

  const error = tasksLoad.error ?? templatesLoad.error;
  if (error) {
    return (
      <p className="rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
        {error.message}
      </p>
    );
  }

  const labels = await loadUserLabels(tasksLoad.tasks.flatMap((task) => [task.reportedBy, task.closedBy]));
  const rows: ClientTaskAdminRow[] = tasksLoad.tasks.map((task) => ({
    task,
    timingText: clientTaskTimingText(task, ctx.today),
    overdue: isClientTaskOverdue(task, ctx.today),
    reportedText: task.reportedAt
      ? [formatDateTime(task.reportedAt), task.reportedBy ? labels[task.reportedBy] : null].filter(Boolean).join(" · ")
      : null,
    closedText: task.closedAt
      ? [formatDateTime(task.closedAt), task.closedBy ? labels[task.closedBy] : null].filter(Boolean).join(" · ")
      : null,
  }));

  return (
    <ClientTasksAdmin
      key={ctx.organisationId}
      organisationId={ctx.organisationId}
      portalEnabled={ctx.hasPortalRow && ctx.portal.enabled}
      projectLeadEmail={ctx.portal.projectLeadEmail}
      rows={rows}
      templates={templatesLoad.templates}
    />
  );
}
