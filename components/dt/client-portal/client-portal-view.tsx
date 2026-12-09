import type { ReactNode } from "react";

import { ClientPortalHeader } from "@/components/dt/client-portal/client-portal-header";
import { ClientPortalSideNav, ClientPortalTabRow } from "@/components/dt/client-portal/client-portal-nav";
import { ContactCard } from "@/components/dt/client-portal/contact-card";
import { CompanyTab } from "@/components/dt/client-portal/tabs/company-tab";
import { OverviewTab } from "@/components/dt/client-portal/tabs/overview-tab";
import { RequestsTab } from "@/components/dt/client-portal/tabs/requests-tab";
import { ResultsTab } from "@/components/dt/client-portal/tabs/results-tab";
import type { ClientPortalOrganisation } from "@/lib/dt/client-portal/access";
import { isCompanyTab } from "@/lib/dt/client-portal/tabs";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

function TabContent({ ctx }: { ctx: ClientPortalViewContext }) {
  if (ctx.tab === "results") return <ResultsTab ctx={ctx} />;
  if (ctx.tab === "requests") return <RequestsTab ctx={ctx} />;
  if (isCompanyTab(ctx.tab)) return <CompanyTab ctx={ctx} />;
  return <OverviewTab ctx={ctx} />;
}

/**
 * The Kundenbereich as the client sees it. Desktop (xl): left nav of 260px plus content.
 * Smaller screens: a horizontally scrolling tab row, the contact card below the content.
 * Light surface in both themes; colours are set here, not inherited.
 */
export function ClientPortalView({
  ctx,
  organisations,
  adminPanel,
}: {
  ctx: ClientPortalViewContext;
  organisations: ClientPortalOrganisation[];
  /** Platform admins only. */
  adminPanel?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 gap-5 rounded-[20px] bg-sbkm-ink-100 p-3 font-sans text-sbkm-navy sm:p-6">
      {adminPanel}
      <ClientPortalHeader ctx={ctx} organisations={organisations} />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[260px_minmax(0,1fr)] xl:gap-6">
        <ClientPortalSideNav ctx={ctx} />
        <ClientPortalTabRow ctx={ctx} />
        <div className="min-w-0">
          <TabContent ctx={ctx} />
        </div>
        <ContactCard ctx={ctx} className="xl:hidden" />
      </div>
    </div>
  );
}
