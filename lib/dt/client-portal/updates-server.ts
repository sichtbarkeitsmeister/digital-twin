import "server-only";

/**
 * Kundenbereich "Was wir zuletzt für Sie gemacht haben" and "Meilenstein erreicht": loading for
 * the two slots (one cached load per request), for the admin section and for the ticket import.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";

import { CLIENT_PORTAL_TABLE } from "@/lib/dt/client-portal/settings";
import { normalizeTicketImportMapping, type TicketImportMapping } from "@/lib/dt/client-portal/ticket-import";
import {
  CLIENT_FEED_SIZE,
  CLIENT_UPDATES_SELECT,
  CLIENT_UPDATES_TABLE,
  clientFeedUpdates,
  clientUpdatesFromRows,
  isMissingClientUpdatesSchema,
  latestClientMilestone,
  milestoneWindowStart,
  type ClientUpdate,
} from "@/lib/dt/client-portal/updates";
import { createClient } from "@/lib/supabase/server";

export type ClientUpdatesLoadError = { message: string; missingTable: boolean };

function loadError(error: { code?: string; message: string }): ClientUpdatesLoadError {
  return { message: error.message, missingTable: isMissingClientUpdatesSchema(error) };
}

export type ClientPortalUpdates = {
  feed: ClientUpdate[];
  milestone: ClientUpdate | null;
  error: ClientUpdatesLoadError | null;
};

/**
 * The newest visible entries up to today and the newest visible milestone of the last 60 days.
 * Both slots call this; `cache` makes it one load per request. Hidden entries are filtered here
 * too, so the admin preview shows what the client sees (RLS hides them only from members).
 */
export const loadClientPortalUpdates = cache(async (organisationId: string, today: string): Promise<ClientPortalUpdates> => {
  const supabase = await createClient();
  const visible = () =>
    supabase
      .from(CLIENT_UPDATES_TABLE)
      .select(CLIENT_UPDATES_SELECT)
      .eq("organisation_id", organisationId)
      .eq("visible", true)
      .lte("happened_on", today)
      .order("happened_on", { ascending: false })
      .order("created_at", { ascending: false });
  const [feed, milestone] = await Promise.all([
    visible().limit(CLIENT_FEED_SIZE),
    visible().eq("is_milestone", true).gte("happened_on", milestoneWindowStart(today)).limit(1),
  ]);
  const error = feed.error ?? milestone.error;
  if (error) return { feed: [], milestone: null, error: loadError(error) };
  return {
    feed: clientFeedUpdates(clientUpdatesFromRows(feed.data), today),
    milestone: latestClientMilestone(clientUpdatesFromRows(milestone.data), today),
    error: null,
  };
});

const ADMIN_LIMIT = 500;

/** Admin section: every entry, hidden ones included, newest first. */
export async function loadClientUpdatesForAdmin(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<{ updates: ClientUpdate[]; total: number; error: ClientUpdatesLoadError | null }> {
  const { data, error, count } = await supabase
    .from(CLIENT_UPDATES_TABLE)
    .select(CLIENT_UPDATES_SELECT, { count: "exact" })
    .eq("organisation_id", organisationId)
    .order("happened_on", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(ADMIN_LIMIT);
  if (error) return { updates: [], total: 0, error: loadError(error) };
  const updates = clientUpdatesFromRows(data);
  return { updates, total: count ?? updates.length, error: null };
}

/** The saved column mapping of the ticket export (empty when there is none or no row yet). */
export async function loadTicketImportMapping(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<{ mapping: TicketImportMapping; error: ClientUpdatesLoadError | null }> {
  const { data, error } = await supabase
    .from(CLIENT_PORTAL_TABLE)
    .select("ticket_import_mapping")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) return { mapping: normalizeTicketImportMapping(null), error: loadError(error) };
  return {
    mapping: normalizeTicketImportMapping((data as { ticket_import_mapping?: unknown } | null)?.ticket_import_mapping),
    error: null,
  };
}

/** Ticket numbers already imported for this organisation (to mark duplicates in the preview). */
export async function loadImportedTicketRefs(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<{ refs: string[]; error: ClientUpdatesLoadError | null }> {
  const refs: string[] = [];
  const pageSize = 1000;
  for (let from = 0; from < 20_000; from += pageSize) {
    const { data, error } = await supabase
      .from(CLIENT_UPDATES_TABLE)
      .select("external_ref")
      .eq("organisation_id", organisationId)
      .not("external_ref", "is", null)
      .order("external_ref", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) return { refs: [], error: loadError(error) };
    for (const row of (data ?? []) as Array<{ external_ref?: unknown }>) {
      if (typeof row.external_ref === "string" && row.external_ref.trim()) refs.push(row.external_ref.trim());
    }
    if (!data || data.length < pageSize) break;
  }
  return { refs, error: null };
}
