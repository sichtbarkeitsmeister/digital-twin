"use client";

import { useRouter } from "next/navigation";

import { cn } from "@/components/dt/cn";
import { clientPortalHref, type ClientPortalTab } from "@/lib/dt/client-portal/tabs";
import { organisationOptionLabel, type OrganisationOption } from "@/lib/shared/organisation-option";
import { writeSelectedOrganisationId } from "@/lib/shared/selected-organisation-storage";

/** `?org=` picker, the same pattern as the Firmenprofil page. */
export function ClientPortalOrgPicker({
  organisations,
  organisationId,
  tab,
  showSources,
  label = "Organisation",
  className,
}: {
  organisations: OrganisationOption[];
  organisationId: string;
  tab: ClientPortalTab;
  showSources: boolean;
  label?: string;
  className?: string;
}) {
  const router = useRouter();
  if (organisations.length < 2) return null;

  return (
    <label className={cn("grid gap-1 text-sm", className)}>
      <span className="text-xs font-medium text-sbkm-ink-600">{label}</span>
      <select
        className="h-11 w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 text-sm text-sbkm-navy sm:min-w-[240px]"
        value={organisationId}
        onChange={(event) => {
          const next = event.target.value;
          writeSelectedOrganisationId(next);
          router.push(clientPortalHref({ organisationId: next, tab, showSources }), { scroll: false });
        }}
      >
        {organisations.map((organisation) => (
          <option key={organisation.id} value={organisation.id}>
            {organisationOptionLabel(organisation)}
          </option>
        ))}
      </select>
    </label>
  );
}
