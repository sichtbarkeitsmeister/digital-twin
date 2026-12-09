import type { ClientPortalAdminSectionProps } from "@/components/dt/client-portal/admin/types";
import { ClientEventsAdmin, type ClientEventAdminRow } from "@/components/dt/client-portal/events/client-events-admin";
import {
  CLIENT_EVENTS_MISSING_MESSAGE,
  clientEventMetaText,
  clientEventWhenText,
  formatClientEventDateTime,
  splitClientEventsForAdmin,
  type ClientEvent,
} from "@/lib/dt/client-portal/events";
import { loadClientEventsForAdmin } from "@/lib/dt/client-portal/events-server";
import { createClient } from "@/lib/supabase/server";

function adminRow(event: ClientEvent): ClientEventAdminRow {
  return {
    event,
    whenText: clientEventWhenText(event),
    metaText: clientEventMetaText(event),
    rescheduleRequestedText: event.rescheduleRequestedAt ? formatClientEventDateTime(event.rescheduleRequestedAt) : null,
  };
}

/**
 * Admin: "Termine". Upcoming and approximate appointments (what the client sees, in that order),
 * the client's requests to move one, and past appointments. Texts are formatted here so server
 * and browser render the same. Saving goes through events-actions.ts, which checks the platform
 * admin role again.
 */
export async function EventsSection({ ctx }: ClientPortalAdminSectionProps) {
  const supabase = await createClient();
  const loaded = await loadClientEventsForAdmin(supabase, ctx.organisationId);

  if (loaded.error) {
    return (
      <p className="rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
        {loaded.error.missingTable
          ? CLIENT_EVENTS_MISSING_MESSAGE
          : `Termine konnten nicht geladen werden: ${loaded.error.message}`}
      </p>
    );
  }

  const { upcoming, past } = splitClientEventsForAdmin(loaded.events, new Date());

  return (
    <ClientEventsAdmin
      key={ctx.organisationId}
      organisationId={ctx.organisationId}
      portalEnabled={ctx.hasPortalRow && ctx.portal.enabled}
      projectLeadEmail={ctx.portal.projectLeadEmail}
      upcoming={upcoming.map(adminRow)}
      past={past.map(adminRow)}
    />
  );
}
