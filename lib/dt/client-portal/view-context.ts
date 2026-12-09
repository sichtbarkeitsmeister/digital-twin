/**
 * The one object every Kundenbereich block receives (tabs, slots, admin sections).
 * Plain, serialisable data, so client components can take it too.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { normalizeProfileContacts } from "@/lib/dt/company-profile";
import { currentPhaseIndex } from "@/lib/dt/client-portal/phases";
import type { ClientPortalSettings } from "@/lib/dt/client-portal/settings";
import {
  CLIENT_PORTAL_TABS,
  clientPortalHref,
  organisationInitials,
  type ClientPortalTab,
} from "@/lib/dt/client-portal/tabs";

export type ClientPortalViewContext = {
  organisationId: string;
  /** Anzeigename from the Firmenprofil, else the organisation name. */
  organisationName: string;
  organisationInitials: string;
  /** Greeting: first Ansprechpartner in the Firmenprofil, else the organisation name. */
  greetingName: string;
  isPlatformAdmin: boolean;
  /**
   * Show the amber "Quelle: …" badges. Only ever true for platform admins with the toggle on;
   * blocks render nothing for clients, so the text never reaches their browser.
   */
  showSources: boolean;
  /** The organisation's row; for admins without a row, the defaults of a new one. */
  portal: ClientPortalSettings;
  hasPortalRow: boolean;
  /** "YYYY-MM-DD" in Germany. */
  today: string;
  currentPhaseIndex: number;
  /** Ergebnisse open from go-live (stage "live"). */
  resultsUnlocked: boolean;
  tab: ClientPortalTab;
  /** Link per tab, keeping `org` and `sources`. */
  hrefs: Record<ClientPortalTab, string>;
  /** The same page with the sources toggle flipped (admins). */
  sourcesToggleHref: string;
};

/** Props of every slot, tab and sub-tab component. */
export type ClientPortalBlockProps = { ctx: ClientPortalViewContext };

export function buildClientPortalViewContext(input: {
  organisationId: string;
  organisationName: string;
  greetingName: string | null;
  isPlatformAdmin: boolean;
  showSources: boolean;
  portal: ClientPortalSettings;
  hasPortalRow: boolean;
  today: string;
  tab: ClientPortalTab;
}): ClientPortalViewContext {
  const showSources = input.isPlatformAdmin && input.showSources;
  const hrefs = Object.fromEntries(
    CLIENT_PORTAL_TABS.map((tab) => [
      tab,
      clientPortalHref({ organisationId: input.organisationId, tab, showSources }),
    ]),
  ) as Record<ClientPortalTab, string>;

  return {
    organisationId: input.organisationId,
    organisationName: input.organisationName,
    organisationInitials: organisationInitials(input.organisationName),
    greetingName: input.greetingName?.trim() || input.organisationName,
    isPlatformAdmin: input.isPlatformAdmin,
    showSources,
    portal: input.portal,
    hasPortalRow: input.hasPortalRow,
    today: input.today,
    currentPhaseIndex: currentPhaseIndex(input.portal, input.today),
    resultsUnlocked: input.portal.stage === "live",
    tab: input.tab,
    hrefs,
    sourcesToggleHref: input.isPlatformAdmin
      ? clientPortalHref({ organisationId: input.organisationId, tab: input.tab, showSources: !showSources })
      : hrefs[input.tab],
  };
}

/** First named Ansprechpartner from the Firmenprofil (`dt_org_onboarding.customer_contacts`). */
export async function loadClientPortalGreetingName(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("dt_org_onboarding")
    .select("customer_contacts")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error || !data) return null;
  const first = normalizeProfileContacts((data as { customer_contacts?: unknown }).customer_contacts).find(
    (contact) => contact.name.trim(),
  );
  return first?.name.trim() || null;
}
