import { cn } from "@/components/dt/cn";
import { ProfileItemActions } from "@/components/dt/client-portal/profile/profile-item-actions";
import { ProfileAdminNote, ProfileItemStatePill } from "@/components/dt/client-portal/profile/profile-item-state";
import { ProfileTabNotice } from "@/components/dt/client-portal/profile/profile-tab-notice";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpCard, cpCardPadding, cpMuted } from "@/components/dt/client-portal/styles";
import { CLIENT_PROFILE_ADMIN_PREVIEW_NOTE, profileItemKey, profileItemState } from "@/lib/dt/client-portal/profile";
import { loadClientProfileTabData } from "@/lib/dt/client-portal/profile-store";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";
import { createClient } from "@/lib/supabase/server";

/**
 * Ihr Unternehmen › Anbieterprofil (`?tab=company`): what we learned about the business,
 * summarised by AI and released by our team (admin panel). The client confirms each section
 * ("Stimmt so") or proposes a change, which lands in Firmenprofil-Änderungen and mails the
 * project lead. Platform admins see the same cards without the buttons.
 */
export async function CompanyProviderTab({ ctx }: ClientPortalBlockProps) {
  const supabase = await createClient();
  const data = await loadClientProfileTabData(supabase, ctx.organisationId);
  const sections = data.published.anbieter ?? [];

  return (
    <div className="grid grid-cols-1 gap-4">
      <section className="grid gap-2" aria-labelledby="client-portal-provider-title">
        <h2 id="client-portal-provider-title" className="text-2xl font-bold tracking-tight sm:text-[28px]">
          Was wir über Ihren Betrieb wissen
        </h2>
        <p className={cn("max-w-2xl text-sm", cpMuted)}>
          Das ist das Wissen aus unseren Workshops, auf dem alle Texte aufbauen. Stimmt etwas nicht mehr? Schlagen Sie
          eine Änderung vor, wir prüfen und übernehmen sie.
        </p>
        <SourceBadge ctx={ctx}>
          KI-Zusammenfassung aus Anbieter-Workshop und Transkripten · Vorschläge landen in „Firmenprofil-Änderungen“
        </SourceBadge>
      </section>

      {data.error || sections.length === 0 ? (
        <ProfileTabNotice ctx={ctx} error={data.error} kindLabel="Anbieterprofil" />
      ) : (
        <>
          {ctx.isPlatformAdmin ? <ProfileAdminNote>{CLIENT_PROFILE_ADMIN_PREVIEW_NOTE}</ProfileAdminNote> : null}
          <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {sections.map((section) => {
              const itemKey = profileItemKey("anbieter", section.key);
              const state = profileItemState(itemKey, data.confirmed, data.proposed);
              return (
                <li key={section.key} className={cn(cpCard, cpCardPadding, "grid content-between gap-4")}>
                  <div className="grid gap-1.5">
                    <h3 className="text-base font-bold">{section.title}</h3>
                    <p className="text-sm leading-relaxed">{section.text}</p>
                  </div>
                  {ctx.isPlatformAdmin ? (
                    <ProfileItemStatePill state={state} />
                  ) : (
                    <ProfileItemActions
                      organisationId={ctx.organisationId}
                      itemKey={itemKey}
                      state={state}
                      itemTitle={section.title}
                      proposalLabel="Was soll sich ändern?"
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
