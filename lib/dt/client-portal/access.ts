/**
 * Who may open the Kundenbereich, and for which organisation.
 *
 * - Platform admins: always, for every organisation (picked via `?org=`), with or without a
 *   `dt_client_portal` row.
 * - Org members: only organisations whose `dt_client_portal.enabled` is true. Without any,
 *   the page redirects to /dashboard and the sidebar hides the entry.
 *
 * Later Kundenbereich PRs reuse `resolveClientPortalAccess` (pages) and
 * `requireClientPortalAccess` (routes and server actions).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  CLIENT_PORTAL_SELECT,
  CLIENT_PORTAL_TABLE,
  clientPortalSettingsFromRow,
  isMissingClientPortalTable,
  type ClientPortalSettings,
} from "@/lib/dt/client-portal/settings";
import { loadDtFragebogenOrganisations, type DtManageOrganisation } from "@/lib/dt/load-manage-organisations";
import { isPlatformAdmin } from "@/lib/dt/org-access";

export type ClientPortalOrganisation = DtManageOrganisation;

export type ClientPortalLoadError = { message: string; missingTable: boolean };

export type ClientPortalAccess =
  | { ok: false; redirectTo: string }
  | {
      ok: true;
      isPlatformAdmin: boolean;
      /** Organisations the `?org=` picker offers. */
      organisations: ClientPortalOrganisation[];
      organisation: ClientPortalOrganisation;
      /** Null when the organisation has no row yet (only admins get this far then). */
      portal: ClientPortalSettings | null;
      /** Set for admins when the table cannot be read, e.g. the migration has not run. */
      portalError: ClientPortalLoadError | null;
    };

type PortalLoad = { portal: ClientPortalSettings | null; error: string | null; missingTable: boolean };

export async function loadClientPortalSettings(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<PortalLoad> {
  const { data, error } = await supabase
    .from(CLIENT_PORTAL_TABLE)
    .select(CLIENT_PORTAL_SELECT)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) {
    return { portal: null, error: error.message, missingTable: isMissingClientPortalTable(error) };
  }
  return {
    portal: data ? clientPortalSettingsFromRow(data as Record<string, unknown>) : null,
    error: null,
    missingTable: false,
  };
}

/**
 * Organisation ids with an enabled Kundenbereich that this user can read (RLS: members only).
 * Empty when the table is missing.
 */
async function loadEnabledClientPortalOrgIds(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await supabase
    .from(CLIENT_PORTAL_TABLE)
    .select("organisation_id")
    .eq("enabled", true);
  if (error || !data) return [];
  return data
    .map((row) => (row as { organisation_id?: unknown }).organisation_id)
    .filter((id): id is string => typeof id === "string");
}

/** For the page: picks the organisation from `?org=` and loads its settings. */
export async function resolveClientPortalAccess(
  supabase: SupabaseClient,
  userId: string,
  requestedOrgId: string | null | undefined,
): Promise<ClientPortalAccess> {
  const { organisations: all, isPlatformAdmin: admin } = await loadDtFragebogenOrganisations(userId);

  let organisations = all;
  if (!admin) {
    const enabled = new Set(await loadEnabledClientPortalOrgIds(supabase));
    organisations = all.filter((org) => enabled.has(org.id));
  }
  if (organisations.length === 0) return { ok: false, redirectTo: "/dashboard" };

  const organisation =
    (requestedOrgId && organisations.find((org) => org.id === requestedOrgId)) || organisations[0]!;

  const loaded = await loadClientPortalSettings(supabase, organisation.id);

  if (!admin) {
    // Re-check on the loaded row: enabled may have changed in between.
    if (!loaded.portal?.enabled) return { ok: false, redirectTo: "/dashboard" };
    return { ok: true, isPlatformAdmin: false, organisations, organisation, portal: loaded.portal, portalError: null };
  }

  return {
    ok: true,
    isPlatformAdmin: true,
    organisations,
    organisation,
    portal: loaded.portal,
    portalError: loaded.error ? { message: loaded.error, missingTable: loaded.missingTable } : null,
  };
}

/**
 * For routes and server actions of later PRs: may this user read the Kundenbereich of this
 * organisation? Admins always; members only when it is enabled.
 */
export async function requireClientPortalAccess(
  supabase: SupabaseClient,
  userId: string,
  organisationId: string,
): Promise<
  | { ok: true; isPlatformAdmin: boolean; portal: ClientPortalSettings | null }
  | { ok: false; status: number; message: string }
> {
  const admin = await isPlatformAdmin(supabase, userId);
  const loaded = await loadClientPortalSettings(supabase, organisationId);
  if (admin) return { ok: true, isPlatformAdmin: true, portal: loaded.portal };
  // RLS only returns the row to members of this organisation.
  if (loaded.portal?.enabled) return { ok: true, isPlatformAdmin: false, portal: loaded.portal };
  return { ok: false, status: 403, message: "Kein Zugriff auf den Kundenbereich dieser Organisation." };
}

/** For the sidebar entry: same rule as the page. */
export async function userCanSeeClientPortal(
  supabase: SupabaseClient,
  userId: string,
  options?: { isPlatformAdmin?: boolean },
): Promise<boolean> {
  const admin = options?.isPlatformAdmin ?? (await isPlatformAdmin(supabase, userId));
  if (admin) return true;
  const ids = await loadEnabledClientPortalOrgIds(supabase);
  if (ids.length === 0) return false;
  // Archived organisations do not count (the page skips them too).
  const { count } = await supabase
    .from("organisations")
    .select("id", { count: "exact", head: true })
    .in("id", ids)
    .is("archived_at", null);
  return (count ?? 0) > 0;
}
