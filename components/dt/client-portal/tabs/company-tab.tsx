import Link from "next/link";

import { cn } from "@/components/dt/cn";
import { CompanyAudiencesTab } from "@/components/dt/client-portal/tabs/company-audiences-tab";
import { CompanyDocsTab } from "@/components/dt/client-portal/tabs/company-docs-tab";
import { CompanyProviderTab } from "@/components/dt/client-portal/tabs/company-provider-tab";
import { CLIENT_PORTAL_COMPANY_TABS, CLIENT_PORTAL_TAB_LABELS } from "@/lib/dt/client-portal/tabs";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";

/** Ihr Unternehmen with its sub-tabs; each sub-tab is its own file. */
export function CompanyTab({ ctx }: ClientPortalBlockProps) {
  return (
    <section className="grid grid-cols-1 gap-4">
      <h1 className="text-2xl font-bold tracking-tight">Ihr Unternehmen</h1>

      <nav aria-label="Ihr Unternehmen" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 scrollbar-subtle">
        {CLIENT_PORTAL_COMPANY_TABS.map((tab) => {
          const active = ctx.tab === tab;
          return (
            <Link
              key={tab}
              href={ctx.hrefs[tab]}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 text-sm font-semibold",
                active
                  ? "bg-sbkm-navy text-white"
                  : "bg-white text-sbkm-navy ring-1 ring-inset ring-sbkm-ink-200 hover:bg-sbkm-ink-50",
              )}
            >
              {CLIENT_PORTAL_TAB_LABELS[tab]}
            </Link>
          );
        })}
      </nav>

      {ctx.tab === "audiences" ? (
        <CompanyAudiencesTab ctx={ctx} />
      ) : ctx.tab === "docs" ? (
        <CompanyDocsTab ctx={ctx} />
      ) : (
        <CompanyProviderTab ctx={ctx} />
      )}
    </section>
  );
}
