import { cn } from "@/components/dt/cn";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpCard, cpCardPadding, cpMuted } from "@/components/dt/client-portal/styles";
import { CLIENT_EVENTS_UPDATES_MIGRATION_FILE } from "@/lib/dt/client-portal/events";
import { CLIENT_FEED_SOURCE_TEXT, formatClientUpdateDate } from "@/lib/dt/client-portal/updates";
import { loadClientPortalUpdates } from "@/lib/dt/client-portal/updates-server";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";

/**
 * Übersicht slot "Was wir zuletzt für Sie gemacht haben": the five newest visible entries up to
 * today (dt_client_updates: imported from the ticket export or written by hand in the admin
 * panel). Hidden while there are none; clients see nothing when they cannot be loaded, admins
 * see why.
 */
export async function FeedSlot({ ctx }: ClientPortalBlockProps) {
  const { feed, error } = await loadClientPortalUpdates(ctx.organisationId, ctx.today);

  if (error) {
    if (!ctx.isPlatformAdmin) return null;
    return (
      <p className="rounded-[14px] bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
        {error.missingTable
          ? `Die Tabelle dt_client_updates fehlt noch. Bitte ${CLIENT_EVENTS_UPDATES_MIGRATION_FILE} im Supabase SQL Editor ausführen.`
          : `„Was wir zuletzt für Sie gemacht haben“ konnte nicht geladen werden: ${error.message}`}
      </p>
    );
  }

  if (feed.length === 0) {
    return (
      <SourceBadge ctx={ctx}>
        Was wir zuletzt für Sie gemacht haben: noch keine sichtbaren Einträge, die Karte ist für den Kunden
        ausgeblendet · {CLIENT_FEED_SOURCE_TEXT}
      </SourceBadge>
    );
  }

  return (
    <section aria-labelledby="client-portal-feed" className={cn(cpCard, cpCardPadding, "grid gap-3")}>
      <h2 id="client-portal-feed" className="text-lg font-bold">
        Was wir zuletzt für Sie gemacht haben
      </h2>
      <ol className="grid">
        {feed.map((update) => (
          <li
            key={update.id}
            className="grid gap-1 border-t border-sbkm-ink-200 py-3 first:border-t-0 first:pt-0 last:pb-0 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:gap-4"
          >
            <time dateTime={update.happenedOn} className={cn("text-sm font-semibold tabular-nums", cpMuted)}>
              {formatClientUpdateDate(update.happenedOn)}
            </time>
            <div className="min-w-0">
              <p className="font-semibold leading-snug">{update.title}</p>
              {update.text ? (
                <p className={cn("mt-0.5 whitespace-pre-line text-sm leading-relaxed", cpMuted)}>{update.text}</p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <SourceBadge ctx={ctx}>{CLIENT_FEED_SOURCE_TEXT}</SourceBadge>
    </section>
  );
}
