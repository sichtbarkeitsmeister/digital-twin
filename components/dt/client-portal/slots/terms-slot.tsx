import { CalendarDays } from "lucide-react";

import { cn } from "@/components/dt/cn";
import { ClientEventActions } from "@/components/dt/client-portal/events/client-event-actions";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import {
  CLIENT_EVENTS_MISSING_MESSAGE,
  CLIENT_EVENTS_SOURCE_TEXT,
  CLIENT_EVENTS_STAGE_NOTES,
  clientEventListItems,
} from "@/lib/dt/client-portal/events";
import { loadUpcomingClientEvents } from "@/lib/dt/client-portal/events-server";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";
import { createClient } from "@/lib/supabase/server";

/**
 * Übersicht slot "Ihre nächsten Termine": up to three upcoming appointments (dt_client_events,
 * entered in the admin panel), exact ones first, then approximate ones ("ca. März 2027"). The
 * first exact one is highlighted with "In Kalender eintragen" and "Verschieben". Without
 * upcoming appointments the card is hidden; clients see nothing when they cannot be loaded,
 * admins see why.
 */
export async function TermsSlot({ ctx }: ClientPortalBlockProps) {
  const supabase = await createClient();
  const now = new Date();
  const { events, error } = await loadUpcomingClientEvents(supabase, ctx.organisationId, now);

  if (error) {
    if (!ctx.isPlatformAdmin) return null;
    return (
      <p className="rounded-[14px] bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
        {error.missingTable ? CLIENT_EVENTS_MISSING_MESSAGE : `Termine konnten nicht geladen werden: ${error.message}`}
      </p>
    );
  }

  const items = clientEventListItems(events, now);
  if (items.length === 0) {
    return (
      <SourceBadge ctx={ctx}>
        Ihre nächsten Termine: keine anstehenden Termine, die Karte ist für den Kunden ausgeblendet ·{" "}
        {CLIENT_EVENTS_SOURCE_TEXT}
      </SourceBadge>
    );
  }

  return (
    <section
      aria-labelledby="client-portal-terms"
      className="grid gap-4 rounded-[16px] bg-sbkm-navy p-4 text-white sm:p-5"
    >
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-sbkm-mint text-sbkm-navy" aria-hidden>
          <CalendarDays className="size-5" />
        </span>
        <h2 id="client-portal-terms" className="text-xs font-bold uppercase tracking-[0.14em] text-sbkm-mint">
          Ihre nächsten Termine
        </h2>
      </div>

      <ol className="grid gap-2">
        {items.map((item) => (
          <li
            key={item.id}
            className={cn(
              "grid gap-1 rounded-[14px] p-3 sm:p-4",
              item.highlighted ? "bg-sbkm-ink-700" : "border border-white/10",
            )}
          >
            <p className={cn("text-sm font-semibold", item.highlighted ? "text-sbkm-mint" : "text-white/80")}>
              {item.whenText}
            </p>
            <p className="text-base font-bold leading-snug">{item.title}</p>
            {item.description ? (
              <p className="whitespace-pre-line text-sm leading-relaxed text-white/80">{item.description}</p>
            ) : null}
            {item.metaText ? <p className="text-xs text-white/70">{item.metaText}</p> : null}
            {item.highlighted && item.icsHref ? (
              <div className="mt-2">
                <ClientEventActions
                  organisationId={ctx.organisationId}
                  eventId={item.id}
                  eventTitle={item.title}
                  icsHref={item.icsHref}
                  isPlatformAdmin={ctx.isPlatformAdmin}
                  reschedule={item.reschedule}
                />
              </div>
            ) : null}
          </li>
        ))}
      </ol>

      <p className="text-xs leading-relaxed text-white/70">{CLIENT_EVENTS_STAGE_NOTES[ctx.portal.stage]}</p>
      <SourceBadge ctx={ctx}>{CLIENT_EVENTS_SOURCE_TEXT}</SourceBadge>
    </section>
  );
}
