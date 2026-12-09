import "server-only";

/**
 * Kundenbereich "Ihr Unternehmen": reading the released summaries, "Stimmt so", open
 * proposals and sending a proposal to the review flows our team already uses:
 * - Anbieterprofil, and Zielgruppen without an agent → `dt_company_profile_edits`
 *   (/dashboard/admin/company-edits)
 * - Zielgruppen with an agent → `dt_agent_edit_requests` (/dashboard/admin/agent-requests);
 *   when that agent already has an open request, the proposal goes to the first flow instead.
 * Both tables only let org owners/admins insert, while any member may use the Kundenbereich, so
 * proposals are written with the service client after `requireClientPortalAccess`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { getAppBaseUrl } from "@/lib/app-url";
import { createDtAgentEditRequest, type DtAgentProposedChanges } from "@/lib/dt/agent-edit-requests";
import type { ClientPortalLoadError } from "@/lib/dt/client-portal/access";
import {
  AGENT_REQUEST_PROPOSAL_FIELD,
  CLIENT_CONFIRMATIONS_TABLE,
  CLIENT_PROFILE_KIND_LABELS,
  CLIENT_PROFILE_PUBLISHED_RPC,
  CLIENT_PROFILE_SUMMARY_SELECT,
  CLIENT_PROFILE_SUMMARY_TABLE,
  clientProfileSummaryFromRow,
  isClientProfileKind,
  isMissingClientProfileSchema,
  itemKeyFromCompanyChangeKey,
  normalizeAnbieterSections,
  normalizeZielkundenCards,
  profileItemKey,
  profileItemText,
  profileItemTitle,
  profileProposalCompanyChange,
  profileProposalNote,
  type AnbieterProfileSection,
  type ClientProfileItemKey,
  type ClientProfileKind,
  type ClientProfileSummaryRow,
  type ZielkundenCard,
} from "@/lib/dt/client-portal/profile";
import {
  buildClientProfileProposalEmail,
  PROFILE_PROPOSAL_TARGET_PATHS,
  type ProfileProposalTarget,
} from "@/lib/dt/client-portal/profile-emails";
import { clientTaskReportRecipients } from "@/lib/dt/client-portal/tasks";
import { clientPortalHref } from "@/lib/dt/client-portal/tabs";
import { parseEmailList, sendEmail } from "@/lib/email/mailer";
import { organisationOptionLabel } from "@/lib/shared/organisation-option";
import { createServiceClient } from "@/lib/supabase/service";

function loadError(error: { code?: string; message: string }): ClientPortalLoadError {
  return { message: error.message, missingTable: isMissingClientProfileSchema(error) };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export type PublishedProfile = {
  anbieter: AnbieterProfileSection[] | null;
  zielkunden: ZielkundenCard[] | null;
  error: ClientPortalLoadError | null;
};

/** The released summaries (`client_profile_published`: admins, and members while enabled). */
export async function loadPublishedProfile(supabase: SupabaseClient, organisationId: string): Promise<PublishedProfile> {
  const { data, error } = await supabase.rpc(CLIENT_PROFILE_PUBLISHED_RPC, { p_organisation_id: organisationId });
  if (error) return { anbieter: null, zielkunden: null, error: loadError(error) };
  const out: PublishedProfile = { anbieter: null, zielkunden: null, error: null };
  for (const row of (Array.isArray(data) ? data : []) as Array<{ kind?: unknown; published?: unknown }>) {
    if (row.kind === "anbieter") out.anbieter = normalizeAnbieterSections(row.published);
    if (row.kind === "zielkunden") out.zielkunden = normalizeZielkundenCards(row.published);
  }
  return out;
}

/** Item keys with "Stimmt so" (RLS: members of the organisation and admins). */
export async function loadProfileConfirmations(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<{ keys: Set<string>; error: ClientPortalLoadError | null }> {
  const { data, error } = await supabase
    .from(CLIENT_CONFIRMATIONS_TABLE)
    .select("item_key")
    .eq("organisation_id", organisationId);
  if (error) return { keys: new Set(), error: loadError(error) };
  return {
    keys: new Set(
      (data ?? []).map((row) => (row as { item_key?: unknown }).item_key).filter((key): key is string => typeof key === "string"),
    ),
    error: null,
  };
}

/**
 * Item keys with a proposal our team has not handled yet: unreviewed Firmenprofil-Änderungen
 * written by the Kundenbereich, and pending Agent-Anfragen of a card's agent that carry the
 * Kundenbereich field. Service client: plain members may not read either table. Empty on error.
 */
export async function loadPendingProfileProposals(
  organisationId: string,
  zielkunden: readonly ZielkundenCard[] | null,
): Promise<Set<ClientProfileItemKey>> {
  const pending = new Set<ClientProfileItemKey>();
  try {
    const service = createServiceClient();
    const [edits, requests] = await Promise.all([
      service
        .from("dt_company_profile_edits")
        .select("changes")
        .eq("organisation_id", organisationId)
        .is("reviewed_at", null)
        .limit(200),
      service
        .from("dt_agent_edit_requests")
        .select("agent_id,proposed_changes")
        .eq("organisation_id", organisationId)
        .eq("status", "pending")
        .limit(200),
    ]);
    for (const row of (edits.data ?? []) as Array<{ changes?: unknown }>) {
      for (const change of Array.isArray(row.changes) ? row.changes : []) {
        const key = itemKeyFromCompanyChangeKey((change as { key?: unknown } | null)?.key);
        if (key) pending.add(key);
      }
    }
    const cardByAgent = new Map((zielkunden ?? []).filter((card) => card.agent_id).map((card) => [card.agent_id!, card.key]));
    for (const row of (requests.data ?? []) as Array<{ agent_id?: unknown; proposed_changes?: unknown }>) {
      const changes = row.proposed_changes as Record<string, unknown> | null;
      if (!changes || typeof changes !== "object" || !(AGENT_REQUEST_PROPOSAL_FIELD in changes)) continue;
      const cardKey = typeof row.agent_id === "string" ? cardByAgent.get(row.agent_id) : undefined;
      if (cardKey) pending.add(profileItemKey("zielkunden", cardKey));
    }
  } catch (err) {
    console.warn("[client-portal] pending proposals not readable:", err instanceof Error ? err.message : err);
  }
  return pending;
}

/** What the Anbieterprofil and Zielkunden tabs need: released items, "Stimmt so" and open proposals. */
export async function loadClientProfileTabData(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<{ published: PublishedProfile; confirmed: Set<string>; proposed: Set<string>; error: ClientPortalLoadError | null }> {
  const [published, confirmations] = await Promise.all([
    loadPublishedProfile(supabase, organisationId),
    loadProfileConfirmations(supabase, organisationId),
  ]);
  const error = published.error ?? confirmations.error;
  if (error) return { published, confirmed: new Set(), proposed: new Set(), error };
  const proposed = await loadPendingProfileProposals(organisationId, published.zielkunden);
  return { published, confirmed: confirmations.keys, proposed, error: null };
}

/** Admin panel: both rows of the organisation (RLS: platform admins only). */
export async function loadProfileSummaryRows(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<{ rows: Partial<Record<ClientProfileKind, ClientProfileSummaryRow>>; error: ClientPortalLoadError | null }> {
  const { data, error } = await supabase
    .from(CLIENT_PROFILE_SUMMARY_TABLE)
    .select(CLIENT_PROFILE_SUMMARY_SELECT)
    .eq("organisation_id", organisationId);
  if (error) return { rows: {}, error: loadError(error) };
  const rows: Partial<Record<ClientProfileKind, ClientProfileSummaryRow>> = {};
  for (const raw of data ?? []) {
    const row = clientProfileSummaryFromRow(raw as Record<string, unknown>);
    if (row) rows[row.kind] = row;
  }
  return { rows, error: null };
}

/** Ids of the organisation's agents, so a card cannot point at another organisation's agent. */
export async function loadOrganisationAgentIds(supabase: SupabaseClient, organisationId: string): Promise<Set<string>> {
  const { data } = await supabase.from("dt_agents").select("id").eq("organisation_id", organisationId);
  return new Set((data ?? []).map((row) => String((row as { id: unknown }).id)));
}

/** One item of the released summary, by its item key ("anbieter.ziele"). */
export function findPublishedItem(
  published: PublishedProfile,
  itemKey: string,
): { kind: ClientProfileKind; item: AnbieterProfileSection | ZielkundenCard } | null {
  const dot = itemKey.indexOf(".");
  const kind = itemKey.slice(0, dot);
  const key = itemKey.slice(dot + 1);
  if (!isClientProfileKind(kind)) return null;
  const items: Array<AnbieterProfileSection | ZielkundenCard> = (kind === "anbieter" ? published.anbieter : published.zielkunden) ?? [];
  const item = items.find((candidate) => candidate.key === key);
  return item ? { kind, item } : null;
}

// ---------------------------------------------------------------------------
// Proposals
// ---------------------------------------------------------------------------

export type ProfileProposalSaved = { target: ProfileProposalTarget; notified: boolean };

/**
 * Writes the proposal into the matching review flow, clears an earlier "Stimmt so" of the item
 * (it no longer applies) and mails the team. The caller has checked access and refused admins.
 * Save first, mail second: a mail problem never fails the save.
 */
export async function submitProfileProposal(input: {
  organisationId: string;
  userId: string;
  userEmail: string | null;
  projectLeadEmail: string | null;
  kind: ClientProfileKind;
  item: AnbieterProfileSection | ZielkundenCard;
  proposal: string;
}): Promise<{ ok: true; saved: ProfileProposalSaved } | { ok: false; message: string }> {
  const service = createServiceClient();
  const itemKey = profileItemKey(input.kind, input.item.key);
  let target: ProfileProposalTarget = "company_edits";

  const agentId = input.kind === "zielkunden" ? (input.item as ZielkundenCard).agent_id : undefined;
  if (agentId) {
    const { data: agent } = await service
      .from("dt_agents")
      .select("id")
      .eq("id", agentId)
      .eq("organisation_id", input.organisationId)
      .maybeSingle();
    if (agent) {
      const created = await createDtAgentEditRequest({
        supabase: service,
        organisationId: input.organisationId,
        agentId,
        userId: input.userId,
        // No agent field: "Übernehmen" changes nothing on the agent; the team edits the persona by hand.
        proposedChanges: { [AGENT_REQUEST_PROPOSAL_FIELD]: input.proposal.trim() } as unknown as DtAgentProposedChanges,
        requestNote: profileProposalNote({ kind: input.kind, item: input.item, proposal: input.proposal }),
      });
      if (created.request) target = "agent_requests";
      // e.g. another open request for this agent: the proposal goes to Firmenprofil-Änderungen.
      else console.warn("[client-portal] agent request not created, using company edits:", created.error);
    }
  }

  if (target === "company_edits") {
    const { error } = await service.from("dt_company_profile_edits").insert({
      organisation_id: input.organisationId,
      edited_by_user_id: input.userId,
      changes: [profileProposalCompanyChange({ kind: input.kind, item: input.item, proposal: input.proposal })],
      note: profileProposalNote({ kind: input.kind, item: input.item, proposal: input.proposal }),
    });
    if (error) {
      console.error("[client-portal] profile proposal not saved:", error.message);
      return { ok: false, message: "Ihr Vorschlag konnte nicht gespeichert werden. Bitte versuchen Sie es noch einmal." };
    }
  }

  const { error: clearError } = await service
    .from(CLIENT_CONFIRMATIONS_TABLE)
    .delete()
    .eq("organisation_id", input.organisationId)
    .eq("item_key", itemKey);
  if (clearError) console.warn("[client-portal] confirmation not cleared:", clearError.message);

  const notified = await notifyTeamAboutProfileProposal({ ...input, target });
  if (!notified.sent) {
    console.warn("[client-portal] profile proposal saved, team not notified:", {
      organisationId: input.organisationId,
      itemKey,
      reason: notified.reason ?? "unbekannt",
    });
  }
  return { ok: true, saved: { target, notified: notified.sent } };
}

async function notifyTeamAboutProfileProposal(input: {
  organisationId: string;
  userId: string;
  userEmail: string | null;
  projectLeadEmail: string | null;
  kind: ClientProfileKind;
  item: AnbieterProfileSection | ZielkundenCard;
  proposal: string;
  target: ProfileProposalTarget;
}): Promise<{ sent: boolean; reason?: string }> {
  try {
    const service = createServiceClient();
    const [org, config] = await Promise.all([
      service.from("organisations").select("id,name").eq("id", input.organisationId).maybeSingle(),
      service.from("dt_org_config").select("display_name").eq("organisation_id", input.organisationId).maybeSingle(),
    ]);
    const organisationName = organisationOptionLabel({
      id: input.organisationId,
      name: (org.data as { name?: string } | null)?.name ?? "Ein Kunde",
      displayName: (config.data as { display_name?: string | null } | null)?.display_name ?? null,
    });
    const base = getAppBaseUrl();
    const mail = buildClientProfileProposalEmail({
      organisationName,
      where: `${CLIENT_PROFILE_KIND_LABELS[input.kind]} › ${profileItemTitle(input.kind, input.item)}`,
      proposal: input.proposal,
      current: profileItemText(input.kind, input.item),
      authorEmail: input.userEmail,
      target: input.target,
      reviewUrl: `${base}${PROFILE_PROPOSAL_TARGET_PATHS[input.target]}`,
      portalUrl: `${base}${clientPortalHref({
        organisationId: input.organisationId,
        tab: input.kind === "anbieter" ? "company" : "audiences",
      })}`,
    });
    const result = await sendEmail({
      to: clientTaskReportRecipients(input.projectLeadEmail, parseEmailList(process.env.SURVEY_NOTIFICATIONS_TO)),
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      context: {
        kind: "client_portal.profile_proposal",
        organisationId: input.organisationId,
        triggeredByUserId: input.userId,
        metadata: {
          itemKey: profileItemKey(input.kind, input.item.key),
          target: input.target,
          recipient: input.projectLeadEmail?.trim() ? "project_lead" : "survey_notifications_to",
        },
      },
    });
    return result.skipped ? { sent: false, reason: "Kein Empfänger hinterlegt." } : { sent: true };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "E-Mail-Versand fehlgeschlagen.";
    console.error("[client-portal] profile proposal notify:", reason);
    return { sent: false, reason };
  }
}
