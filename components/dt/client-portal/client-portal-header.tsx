import { ClientPortalOrgPicker } from "@/components/dt/client-portal/org-picker";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import type { ClientPortalOrganisation } from "@/lib/dt/client-portal/access";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

export function ClientPortalHeader({
  ctx,
  organisations,
}: {
  ctx: ClientPortalViewContext;
  /** Clients with more than one organisation get a picker; admins pick in the admin panel. */
  organisations: ClientPortalOrganisation[];
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <p className="text-2xl font-bold leading-none tracking-tight">
          sbkm<span className="text-sbkm-mint-700">.</span>
        </p>
        <p className="mt-1 text-xs font-medium text-sbkm-ink-600">Kundenbereich von Sichtbarkeitsmeister</p>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-3">
        {!ctx.isPlatformAdmin ? (
          <ClientPortalOrgPicker
            organisations={organisations}
            organisationId={ctx.organisationId}
            tab={ctx.tab}
            showSources={false}
            label="Unternehmen"
          />
        ) : null}
        <div className="flex min-w-0 items-center gap-3">
          <span className="min-w-0 truncate text-sm font-semibold">{ctx.organisationName}</span>
          {/* Mint only on the dark avatar. */}
          <span
            className="grid size-10 shrink-0 place-items-center rounded-full bg-sbkm-navy text-sm font-bold text-sbkm-mint"
            aria-hidden
          >
            {ctx.organisationInitials}
          </span>
        </div>
        <SourceBadge ctx={ctx} className="basis-full sm:basis-auto">
          Anzeigename im Firmenprofil, sonst Name der Organisation
        </SourceBadge>
      </div>
    </header>
  );
}
