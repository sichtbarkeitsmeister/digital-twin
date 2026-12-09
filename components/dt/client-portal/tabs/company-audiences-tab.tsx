import { cn } from "@/components/dt/cn";
import { DigitalTwinCard } from "@/components/dt/client-portal/digital-twin-card";
import { ProfileItemActions } from "@/components/dt/client-portal/profile/profile-item-actions";
import { ProfileAdminNote, ProfileItemStatePill } from "@/components/dt/client-portal/profile/profile-item-state";
import { ProfileTabNotice } from "@/components/dt/client-portal/profile/profile-tab-notice";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpCard, cpCardPadding, cpEyebrow, cpMuted } from "@/components/dt/client-portal/styles";
import {
  CLIENT_PROFILE_ADMIN_PREVIEW_NOTE,
  profileItemKey,
  profileItemState,
  ZIELKUNDEN_FIELD_LABELS,
  zielkundenConfirmedText,
  type ZielkundenCard,
} from "@/lib/dt/client-portal/profile";
import { loadClientProfileTabData } from "@/lib/dt/client-portal/profile-store";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";
import { createClient } from "@/lib/supabase/server";

/**
 * Ihr Unternehmen › Zielkunden (`?tab=audiences`): one card per target group, summarised by AI
 * from the persona agents and released by our team. "Stimmt so" or a proposal, which lands in
 * Agent-Anfragen (card with an agent) or Firmenprofil-Änderungen. The digital twin card shows
 * only when the client booked it.
 */
export async function CompanyAudiencesTab({ ctx }: ClientPortalBlockProps) {
  const supabase = await createClient();
  const data = await loadClientProfileTabData(supabase, ctx.organisationId);
  const cards = data.published.zielkunden ?? [];
  const states = new Map(
    cards.map((card) => {
      const itemKey = profileItemKey("zielkunden", card.key);
      return [card.key, { itemKey, state: profileItemState(itemKey, data.confirmed, data.proposed) }] as const;
    }),
  );
  const confirmedCount = [...states.values()].filter((entry) => entry.state === "confirmed").length;

  return (
    <div className="grid grid-cols-1 gap-4">
      <section className="grid gap-2" aria-labelledby="client-portal-audiences-title">
        <h2 id="client-portal-audiences-title" className="text-2xl font-bold tracking-tight sm:text-[28px]">
          Ihre Zielkunden
        </h2>
        {cards.length > 0 && !data.error ? (
          <p className={cn("text-sm", cpMuted)}>{zielkundenConfirmedText(confirmedCount, cards.length)}</p>
        ) : null}
        <SourceBadge ctx={ctx}>Personas der Agenten per KI zusammengefasst · Vorschläge landen in „Agent-Anfragen“</SourceBadge>
      </section>

      <DigitalTwinCard ctx={ctx} />

      {data.error || cards.length === 0 ? (
        <ProfileTabNotice ctx={ctx} error={data.error} kindLabel="Zielkunden" />
      ) : (
        <>
          {ctx.isPlatformAdmin ? <ProfileAdminNote>{CLIENT_PROFILE_ADMIN_PREVIEW_NOTE}</ProfileAdminNote> : null}
          <ul className="grid grid-cols-1 gap-4">
            {cards.map((card) => {
              const entry = states.get(card.key)!;
              return (
                <li key={card.key} className={cn(cpCard, cpCardPadding, "grid gap-4")}>
                  <ZielkundenCardBody card={card} />
                  {ctx.isPlatformAdmin ? (
                    <ProfileItemStatePill state={entry.state} />
                  ) : (
                    <ProfileItemActions
                      organisationId={ctx.organisationId}
                      itemKey={entry.itemKey}
                      state={entry.state}
                      itemTitle={card.name}
                      proposalLabel="Was hat sich an diesen Zielkunden verändert?"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function ZielkundenCardBody({ card }: { card: ZielkundenCard }) {
  const boxes = [
    { label: ZIELKUNDEN_FIELD_LABELS.trigger, text: card.trigger },
    { label: ZIELKUNDEN_FIELD_LABELS.fears, text: card.fears },
    { label: ZIELKUNDEN_FIELD_LABELS.proof, text: card.proof },
  ].filter((box) => box.text);

  return (
    <div className="grid gap-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="grid size-11 shrink-0 place-items-center rounded-full bg-sbkm-navy text-sm font-bold text-white"
        >
          {card.initials}
        </span>
        <div className="min-w-0">
          <h3 className="text-base font-bold leading-snug">{card.name}</h3>
          {card.who ? <p className={cn("text-sm", cpMuted)}>{card.who}</p> : null}
        </div>
      </div>

      {boxes.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {boxes.map((box) => (
            <div key={box.label} className="grid content-start gap-1 rounded-[12px] bg-sbkm-ink-100 p-3">
              <p className={cpEyebrow}>{box.label}</p>
              <p className="text-sm leading-relaxed">{box.text}</p>
            </div>
          ))}
        </div>
      ) : null}

      {card.question ? (
        <p className="text-sm">
          <span className="font-semibold">Typische Frage:</span> <span className="italic">„{card.question}“</span>
        </p>
      ) : null}
    </div>
  );
}
