/**
 * Server-only loader for Kundenbereich › Ergebnisse and the admin section "Ausgangswert".
 *
 * Access: `requireClientPortalAccess` (PR 1) runs first. Platform admins always get the data;
 * clients only for an enabled Kundenbereich in stage "live".
 *
 * Why the service-role client: dt_seo_monthly_stats and dt_seo_url_index_status are readable
 * via RLS only through `dt_user_can_access_seo`, which allows platform admins only
 * (20260630c_dt_seo_platform_admin_only.sql). Client members do not pass it, and the policies
 * stay as they are. So both tables are read here, after the access check, with exactly the
 * columns the Kundenbereich shows. The start values come from the user's own client
 * (dt_client_portal is readable for members).
 */
import "server-only";

import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { requireClientPortalAccess } from "@/lib/dt/client-portal/access";
import {
  INDEXED_CANDIDATE_FILTER,
  RESULTS_STATS_SELECT,
  buildClientPortalResults,
  completeStatsMonths,
  countIndexedUrls,
  emptyBaseline,
  isMissingBaselineColumns,
  monthStart,
  parseBaseline,
  sortStatsMonths,
  statsMonthFromRow,
  type ClientPortalBaseline,
  type ClientPortalResults,
  type IndexInspectionRow,
  type ResultStatsMonth,
} from "@/lib/dt/client-portal/results";
import { CLIENT_PORTAL_TABLE } from "@/lib/dt/client-portal/settings";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

/** Enough for 10 years of months. */
const MAX_STATS_MONTHS = 120;
const INSPECTION_PAGE_SIZE = 1000;
const MAX_INSPECTION_PAGES = 20;

export type ClientPortalResultsData =
  | { ok: false; reason: "unauthenticated" | "forbidden" | "locked" }
  | {
      ok: true;
      isPlatformAdmin: boolean;
      baselineMonth: string | null;
      baseline: ClientPortalBaseline;
      /** dt_client_portal has no baseline columns yet (migration not run). */
      baselineColumnsMissing: boolean;
      /** Complete months only (before the current month in Germany), oldest first. */
      months: ResultStatsMonth[];
      /** Null when no URL inspection exists for this organisation yet. */
      indexedPages: number | null;
      /** For admins: why the SEO tables could not be read. */
      loadError: string | null;
    };

async function loadBaseline(supabase: SupabaseClient, organisationId: string) {
  const { data, error } = await supabase
    .from(CLIENT_PORTAL_TABLE)
    .select("baseline_month,baseline")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) {
    if (!isMissingBaselineColumns(error)) console.warn("[dt] client portal baseline:", error.message);
    return { baselineMonth: null, baseline: emptyBaseline(), missingColumns: isMissingBaselineColumns(error) };
  }
  const row = (data ?? {}) as { baseline_month?: unknown; baseline?: unknown };
  return { baselineMonth: monthStart(row.baseline_month), baseline: parseBaseline(row.baseline), missingColumns: false };
}

async function loadStatsMonths(service: SupabaseClient, organisationId: string) {
  const { data, error } = await service
    .from("dt_seo_monthly_stats")
    .select(RESULTS_STATS_SELECT)
    .eq("organisation_id", organisationId)
    .order("period_month", { ascending: false })
    .limit(MAX_STATS_MONTHS);
  if (error) return { months: [] as ResultStatsMonth[], error: `dt_seo_monthly_stats: ${error.message}` };
  // statsMonthFromRow drops impressions: it only decides "no data" and never leaves this file.
  const months = ((data ?? []) as Record<string, unknown>[])
    .map(statsMonthFromRow)
    .filter((item): item is ResultStatsMonth => item !== null);
  // The current month (Europe/Berlin) is still running: never the "Stand".
  return { months: sortStatsMonths(completeStatsMonths(months)), error: null };
}

async function loadIndexedPages(service: SupabaseClient, organisationId: string) {
  const total = await service
    .from("dt_seo_url_index_status")
    .select("id", { count: "exact", head: true })
    .eq("organisation_id", organisationId);
  if (total.error) return { indexedPages: null, error: `dt_seo_url_index_status: ${total.error.message}` };
  if (!total.count) return { indexedPages: null, error: null };

  const rows: IndexInspectionRow[] = [];
  for (let page = 0; page < MAX_INSPECTION_PAGES; page += 1) {
    const from = page * INSPECTION_PAGE_SIZE;
    const { data, error } = await service
      .from("dt_seo_url_index_status")
      .select("url,verdict,coverage_state")
      .eq("organisation_id", organisationId)
      .or(INDEXED_CANDIDATE_FILTER)
      .order("url", { ascending: true })
      .range(from, from + INSPECTION_PAGE_SIZE - 1);
    if (error) return { indexedPages: null, error: `dt_seo_url_index_status: ${error.message}` };
    rows.push(...((data ?? []) as IndexInspectionRow[]));
    if (!data || data.length < INSPECTION_PAGE_SIZE) break;
  }
  return { indexedPages: countIndexedUrls(rows), error: null };
}

/**
 * Everything Ergebnisse needs for one organisation. Cached per request, so the Übersicht slot
 * and the admin section share one load.
 */
export const loadClientPortalResultsData = cache(
  async (organisationId: string): Promise<ClientPortalResultsData> => {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, reason: "unauthenticated" };

    const access = await requireClientPortalAccess(supabase, user.id, organisationId);
    if (!access.ok) return { ok: false, reason: "forbidden" };
    if (!access.isPlatformAdmin && access.portal?.stage !== "live") return { ok: false, reason: "locked" };

    const baseline = await loadBaseline(supabase, organisationId);

    let service: SupabaseClient;
    try {
      service = createServiceClient();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn("[dt] client portal results:", message);
      return {
        ok: true,
        isPlatformAdmin: access.isPlatformAdmin,
        baselineMonth: baseline.baselineMonth,
        baseline: baseline.baseline,
        baselineColumnsMissing: baseline.missingColumns,
        months: [],
        indexedPages: null,
        loadError: message,
      };
    }

    const [stats, indexed] = await Promise.all([
      loadStatsMonths(service, organisationId),
      loadIndexedPages(service, organisationId),
    ]);
    const loadError = [stats.error, indexed.error].filter(Boolean).join(" · ") || null;
    if (loadError) console.warn("[dt] client portal results:", loadError);

    return {
      ok: true,
      isPlatformAdmin: access.isPlatformAdmin,
      baselineMonth: baseline.baselineMonth,
      baseline: baseline.baseline,
      baselineColumnsMissing: baseline.missingColumns,
      months: stats.months,
      indexedPages: indexed.indexedPages,
      loadError,
    };
  },
);

/** The view model for the Übersicht slot and the Ergebnisse tab; null without access. */
export async function loadClientPortalResults(
  organisationId: string,
  goLiveDate: string | null,
): Promise<ClientPortalResults | null> {
  const data = await loadClientPortalResultsData(organisationId);
  if (!data.ok) return null;
  return buildClientPortalResults({
    months: data.months,
    baselineMonth: data.baselineMonth,
    baseline: data.baseline,
    indexedPages: data.indexedPages,
    goLiveDate,
  });
}
