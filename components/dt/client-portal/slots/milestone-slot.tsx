import { Flag } from "lucide-react";

import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { CLIENT_MILESTONE_SOURCE_TEXT, clientMilestoneEyebrow } from "@/lib/dt/client-portal/updates";
import { loadClientPortalUpdates } from "@/lib/dt/client-portal/updates-server";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";

/**
 * Übersicht slot "Meilenstein erreicht": the newest visible entry marked as milestone of the last
 * 60 days (dt_client_updates, admin panel). Hidden when there is none. Load errors are shown to
 * admins once, in the feed slot below.
 */
export async function MilestoneSlot({ ctx }: ClientPortalBlockProps) {
  const { milestone, error } = await loadClientPortalUpdates(ctx.organisationId, ctx.today);
  if (error) return null;

  if (!milestone) {
    return (
      <SourceBadge ctx={ctx}>
        Meilenstein erreicht: keiner in den letzten 60 Tagen, die Karte ist für den Kunden ausgeblendet ·{" "}
        {CLIENT_MILESTONE_SOURCE_TEXT}
      </SourceBadge>
    );
  }

  return (
    <section
      aria-labelledby="client-portal-milestone"
      className="flex gap-3 rounded-[16px] bg-sbkm-mint-100 p-4 text-sbkm-navy sm:gap-4 sm:p-5"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-sbkm-navy text-sbkm-mint" aria-hidden>
        <Flag className="size-5" />
      </span>
      <div className="grid min-w-0 gap-1">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#0F7A57]">
          <time dateTime={milestone.happenedOn}>{clientMilestoneEyebrow(milestone)}</time>
        </p>
        <h2 id="client-portal-milestone" className="text-lg font-bold leading-snug">
          {milestone.title}
        </h2>
        {milestone.text ? (
          <p className="whitespace-pre-line text-sm leading-relaxed text-sbkm-ink-700">{milestone.text}</p>
        ) : null}
        <SourceBadge ctx={ctx} className="mt-1">
          {CLIENT_MILESTONE_SOURCE_TEXT}
        </SourceBadge>
      </div>
    </section>
  );
}
