import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { ClientTasksCard } from "@/components/dt/client-portal/tasks/client-tasks-card";
import { clientTaskItems } from "@/lib/dt/client-portal/tasks";
import { loadClientTasks } from "@/lib/dt/client-portal/tasks-store";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";
import { createClient } from "@/lib/supabase/server";

/**
 * Übersicht slot "Von Ihnen benötigt": open tasks for the client (dt_client_tasks), picked by
 * our team in the admin panel. Clients see nothing when the tasks cannot be loaded; admins
 * see why.
 */
export async function TasksSlot({ ctx }: ClientPortalBlockProps) {
  const supabase = await createClient();
  const { tasks, error } = await loadClientTasks(supabase, ctx.organisationId);

  if (error) {
    if (!ctx.isPlatformAdmin) return null;
    return (
      <p className="rounded-[14px] bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
        Aufgaben (Von Ihnen benötigt) konnten nicht geladen werden: {error.message}
      </p>
    );
  }

  return (
    <ClientTasksCard
      organisationId={ctx.organisationId}
      items={clientTaskItems(tasks, { today: ctx.today, organisationId: ctx.organisationId })}
      isPlatformAdmin={ctx.isPlatformAdmin}
      sourceBadge={
        <SourceBadge ctx={ctx}>Standardliste, pro Kunde zusammengeklickt · eigene Aufgaben ergänzbar</SourceBadge>
      }
    />
  );
}
