import { Suspense } from "react";
import { redirect } from "next/navigation";

import { ClientPortalAdminPanel } from "@/components/dt/client-portal/admin/admin-panel";
import { ClientPortalView } from "@/components/dt/client-portal/client-portal-view";
import { PersistedOrganisationUrlSync } from "@/components/shared/persisted-organisation-url-sync";
import { resolveClientPortalAccess } from "@/lib/dt/client-portal/access";
import { todayInGermany } from "@/lib/dt/client-portal/phases";
import { defaultClientPortalSettings } from "@/lib/dt/client-portal/settings";
import { parseClientPortalTab } from "@/lib/dt/client-portal/tabs";
import {
  buildClientPortalViewContext,
  loadClientPortalGreetingName,
} from "@/lib/dt/client-portal/view-context";
import { organisationOptionLabel } from "@/lib/shared/organisation-option";
import { createClient } from "@/lib/supabase/server";

type SearchParams = { org?: string; tab?: string; sources?: string };

async function KundenbereichContent({ searchParams }: { searchParams: SearchParams }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const access = await resolveClientPortalAccess(supabase, user.id, searchParams.org);
  if (!access.ok) redirect(access.redirectTo);

  const organisationId = access.organisation.id;
  const portal = access.portal ?? defaultClientPortalSettings(organisationId);
  const greetingName = await loadClientPortalGreetingName(supabase, organisationId);

  const ctx = buildClientPortalViewContext({
    organisationId,
    organisationName: organisationOptionLabel(access.organisation),
    greetingName,
    isPlatformAdmin: access.isPlatformAdmin,
    showSources: searchParams.sources === "1",
    portal,
    hasPortalRow: access.portal !== null,
    today: todayInGermany(),
    tab: parseClientPortalTab(searchParams.tab, { resultsUnlocked: portal.stage === "live" }),
  });

  return (
    <>
      <Suspense fallback={null}>
        <PersistedOrganisationUrlSync allowedOrganisationIds={access.organisations.map((org) => org.id)} />
      </Suspense>
      <ClientPortalView
        ctx={ctx}
        organisations={access.organisations}
        adminPanel={
          access.isPlatformAdmin ? (
            <ClientPortalAdminPanel
              ctx={ctx}
              organisations={access.organisations}
              portalError={access.portalError}
            />
          ) : null
        }
      />
    </>
  );
}

export default async function KundenbereichPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  return (
    <Suspense fallback={<p className="text-sm text-sbkm-ink-600">Kundenbereich wird geladen …</p>}>
      <KundenbereichContent searchParams={sp} />
    </Suspense>
  );
}
