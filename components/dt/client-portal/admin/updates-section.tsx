import type { ClientPortalAdminSectionProps } from "@/components/dt/client-portal/admin/types";
import { ClientUpdatesAdmin, type ClientUpdateAdminRow } from "@/components/dt/client-portal/updates/client-updates-admin";
import { TicketImportPanel } from "@/components/dt/client-portal/updates/ticket-import-panel";
import { CLIENT_EVENTS_UPDATES_MIGRATION_FILE } from "@/lib/dt/client-portal/events";
import { clientFeedUpdates, formatClientUpdateDate, latestClientMilestone } from "@/lib/dt/client-portal/updates";
import { loadClientUpdatesForAdmin, loadTicketImportMapping } from "@/lib/dt/client-portal/updates-server";
import { createClient } from "@/lib/supabase/server";

/**
 * Admin: "Was wir gemacht haben und Meilensteine". Entries by hand (add, edit, hide, delete,
 * milestone) and the import of the ticket system's export with a column mapping. Which entries
 * the client currently sees is marked. Saving goes through updates-actions.ts and the import
 * route, which check the platform admin role again.
 */
export async function UpdatesSection({ ctx, portalError }: ClientPortalAdminSectionProps) {
  const supabase = await createClient();
  const [loaded, mapping] = await Promise.all([
    loadClientUpdatesForAdmin(supabase, ctx.organisationId),
    loadTicketImportMapping(supabase, ctx.organisationId),
  ]);

  const error = loaded.error ?? mapping.error;
  if (error) {
    return (
      <p className="rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
        {error.missingTable
          ? `Tabelle dt_client_updates oder Spalte ticket_import_mapping fehlt noch. Bitte ${CLIENT_EVENTS_UPDATES_MIGRATION_FILE} im Supabase SQL Editor ausführen.`
          : `Einträge konnten nicht geladen werden: ${error.message}`}
      </p>
    );
  }

  const feedIds = new Set(clientFeedUpdates(loaded.updates, ctx.today).map((update) => update.id));
  const milestoneId = latestClientMilestone(loaded.updates, ctx.today)?.id ?? null;
  const rows: ClientUpdateAdminRow[] = loaded.updates.map((update) => ({
    update,
    dateText: formatClientUpdateDate(update.happenedOn),
    inFeed: feedIds.has(update.id),
    shownAsMilestone: update.id === milestoneId,
  }));

  return (
    <div className="grid gap-6">
      <ClientUpdatesAdmin
        key={ctx.organisationId}
        organisationId={ctx.organisationId}
        today={ctx.today}
        rows={rows}
        total={loaded.total}
      />
      <TicketImportPanel
        key={`import-${ctx.organisationId}`}
        organisationId={ctx.organisationId}
        canSaveMapping={ctx.hasPortalRow && !portalError}
        savedMappingLabel={
          [mapping.mapping.date, mapping.mapping.title].every(Boolean)
            ? `Gespeicherte Zuordnung: Datum = „${mapping.mapping.date}“, Titel = „${mapping.mapping.title}“`
            : null
        }
      />
    </div>
  );
}
