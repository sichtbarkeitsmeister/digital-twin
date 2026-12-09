import { cn } from "@/components/dt/cn";
import { CLIENT_PORTAL_ADMIN_SECTIONS } from "@/components/dt/client-portal/admin/sections";
import { SourcesToggle } from "@/components/dt/client-portal/admin/sources-toggle";
import { ClientPortalOrgPicker } from "@/components/dt/client-portal/org-picker";
import { cpPill } from "@/components/dt/client-portal/styles";
import type { ClientPortalLoadError, ClientPortalOrganisation } from "@/lib/dt/client-portal/access";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

function visibility(ctx: ClientPortalViewContext, portalError: ClientPortalLoadError | null) {
  if (portalError) return { label: "Nicht lesbar", className: "bg-red-50 text-red-800" };
  if (!ctx.hasPortalRow) return { label: "Noch nicht angelegt", className: "bg-white text-[#7A4600] ring-1 ring-inset ring-[#F0DDB5]" };
  if (ctx.portal.enabled) return { label: "Für den Kunden sichtbar", className: "bg-sbkm-navy text-white" };
  return { label: "Für den Kunden ausgeblendet", className: "bg-white text-[#7A4600] ring-1 ring-inset ring-[#F0DDB5]" };
}

/**
 * Platform admins only: rendered by the page solely for them. Clients never receive it.
 * Sections come from ./sections.ts, one file each.
 */
export function ClientPortalAdminPanel({
  ctx,
  organisations,
  portalError,
}: {
  ctx: ClientPortalViewContext;
  organisations: ClientPortalOrganisation[];
  portalError: ClientPortalLoadError | null;
}) {
  const state = visibility(ctx, portalError);

  return (
    <section
      aria-labelledby="client-portal-admin-title"
      className="rounded-[14px] border-2 border-dashed border-[#B36B00] bg-[#FFF8E8] p-4 text-sbkm-navy sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="client-portal-admin-title" className="text-base font-bold">
            Admin-Ansicht · {ctx.organisationName}
          </h2>
          <p className="mt-0.5 max-w-2xl text-sm text-[#7A4600]">
            Nur für Plattform-Admins. Darunter sehen Sie den Kundenbereich so, wie der Kunde ihn sieht.
          </p>
        </div>
        <span className={cn(cpPill, state.className)}>{state.label}</span>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
        <ClientPortalOrgPicker
          organisations={organisations}
          organisationId={ctx.organisationId}
          tab={ctx.tab}
          showSources={ctx.showSources}
        />
        <SourcesToggle checked={ctx.showSources} href={ctx.sourcesToggleHref} />
      </div>

      <div className="mt-4 grid gap-3">
        {CLIENT_PORTAL_ADMIN_SECTIONS.map((section) => {
          const Section = section.Component;
          return (
            <section
              key={section.id}
              aria-labelledby={`client-portal-admin-${section.id}`}
              className="rounded-[12px] border border-[#F0DDB5] bg-white p-4"
            >
              <h3 id={`client-portal-admin-${section.id}`} className="text-sm font-bold">
                {section.title}
              </h3>
              {section.description ? (
                <p className="mt-0.5 text-xs text-sbkm-ink-600">{section.description}</p>
              ) : null}
              <div className="mt-3">
                <Section ctx={ctx} portalError={portalError} />
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}
