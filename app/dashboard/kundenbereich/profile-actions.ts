"use server";

/**
 * Kundenbereich "Ihr Unternehmen" › Anbieterprofil and Zielkunden.
 * Client: "Stimmt so" and "Änderung vorschlagen" (refused for platform admins, who only preview).
 * Admin: save the draft and release it ("Für Kunden freigeben"), both only against the row
 * version the panel loaded.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireClientPortalAccess } from "@/lib/dt/client-portal/access";
import {
  CLIENT_CONFIRMATIONS_TABLE,
  CLIENT_PROFILE_ADMIN_ACTION_MESSAGE,
  CLIENT_PROFILE_CONFLICT_MESSAGE,
  CLIENT_PROFILE_KINDS,
  CLIENT_PROFILE_MIGRATION_FILE,
  CLIENT_PROFILE_SUMMARY_SELECT,
  CLIENT_PROFILE_SUMMARY_TABLE,
  changedProfileItemKeys,
  clientProfileSummaryFromRow,
  isMissingClientProfileSchema,
  isProfileItemKey,
  normalizeProfileItems,
  profileItemKey,
  profileItemsInputSchema,
  profileProposalConfirmation,
  profileProposalSchema,
  type ClientProfileKind,
} from "@/lib/dt/client-portal/profile";
import {
  findPublishedItem,
  loadOrganisationAgentIds,
  loadPendingProfileProposals,
  loadPublishedProfile,
  submitProfileProposal,
} from "@/lib/dt/client-portal/profile-store";
import { CLIENT_PORTAL_PATH } from "@/lib/dt/client-portal/tabs";
import { isPlatformAdmin } from "@/lib/dt/org-access";
import { createClient } from "@/lib/supabase/server";

export type ClientProfileActionResult =
  | { ok: true; message: string }
  /** `conflict`: the panel is stale (someone else saved in between); reload before saving. */
  | { ok: false; message: string; conflict?: boolean };

const uuid = z.string().uuid();

const ITEM_GONE = "Dieser Abschnitt hat sich inzwischen geändert. Bitte laden Sie die Seite neu.";

function dbMessage(error: { code?: string; message: string }): string {
  return isMissingClientProfileSchema(error)
    ? `Die Tabelle fehlt noch. Bitte ${CLIENT_PROFILE_MIGRATION_FILE} im Supabase SQL Editor ausführen.`
    : error.message;
}

async function currentUser() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user?.id) return null;
  return { supabase, userId: user.id, email: user.email ?? null };
}

/** Signed in, may open this Kundenbereich, and is not a platform admin. */
async function requireClient(organisationIdRaw: string) {
  const organisationId = uuid.safeParse(organisationIdRaw);
  if (!organisationId.success) return { ok: false as const, message: "Ungültige Organisation." };
  const auth = await currentUser();
  if (!auth) return { ok: false as const, message: "Bitte melden Sie sich erneut an." };
  const access = await requireClientPortalAccess(auth.supabase, auth.userId, organisationId.data);
  if (!access.ok) return { ok: false as const, message: access.message };
  // Admins only preview the Kundenbereich: a click would confirm or mail the team as the client.
  if (access.isPlatformAdmin) return { ok: false as const, message: CLIENT_PROFILE_ADMIN_ACTION_MESSAGE };
  return { ok: true as const, ...auth, organisationId: organisationId.data, portal: access.portal };
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/** "Stimmt so". Confirming twice is fine. */
export async function confirmProfileItemAction(input: {
  organisationId: string;
  itemKey: string;
}): Promise<ClientProfileActionResult> {
  if (!isProfileItemKey(input.itemKey)) return { ok: false, message: ITEM_GONE };
  const gate = await requireClient(input.organisationId);
  if (!gate.ok) return gate;

  const published = await loadPublishedProfile(gate.supabase, gate.organisationId);
  if (published.error) return { ok: false, message: "Das ging gerade nicht. Bitte versuchen Sie es gleich noch einmal." };
  if (!findPublishedItem(published, input.itemKey)) return { ok: false, message: ITEM_GONE };

  // RLS: members confirm in their own name while the Kundenbereich is enabled.
  const { error } = await gate.supabase
    .from(CLIENT_CONFIRMATIONS_TABLE)
    .insert({ organisation_id: gate.organisationId, item_key: input.itemKey, confirmed_by: gate.userId });
  if (error && error.code !== "23505") {
    console.error("[client-portal] confirmation not saved:", error.message);
    return { ok: false, message: "Das ging gerade nicht. Bitte versuchen Sie es gleich noch einmal." };
  }

  revalidatePath(CLIENT_PORTAL_PATH);
  return { ok: true, message: "Danke für Ihre Bestätigung." };
}

/** "Änderung vorschlagen" → Firmenprofil-Änderungen or Agent-Anfragen, and a mail to the team. */
export async function proposeProfileChangeAction(input: {
  organisationId: string;
  itemKey: string;
  proposal: string;
}): Promise<ClientProfileActionResult> {
  if (!isProfileItemKey(input.itemKey)) return { ok: false, message: ITEM_GONE };
  const proposal = profileProposalSchema.safeParse(input.proposal);
  if (!proposal.success) return { ok: false, message: proposal.error.issues[0]?.message ?? "Ungültige Eingabe." };
  const gate = await requireClient(input.organisationId);
  if (!gate.ok) return gate;

  const published = await loadPublishedProfile(gate.supabase, gate.organisationId);
  if (published.error) return { ok: false, message: "Das ging gerade nicht. Bitte versuchen Sie es gleich noch einmal." };
  const found = findPublishedItem(published, input.itemKey);
  if (!found) return { ok: false, message: ITEM_GONE };

  // One open proposal per item: the team handles it first (keeps the inbox free of repeats).
  const pending = await loadPendingProfileProposals(gate.organisationId, published.zielkunden);
  if (pending.has(profileItemKey(found.kind, found.item.key))) {
    return { ok: false, message: "Ihr Vorschlag dazu liegt schon bei Ihrem Team. Wir melden uns." };
  }

  const result = await submitProfileProposal({
    organisationId: gate.organisationId,
    userId: gate.userId,
    userEmail: gate.email,
    projectLeadEmail: gate.portal?.projectLeadEmail ?? null,
    kind: found.kind,
    item: found.item,
    proposal: proposal.data,
  });
  if (!result.ok) return result;

  revalidatePath(CLIENT_PORTAL_PATH);
  return { ok: true, message: profileProposalConfirmation(result.saved.notified) };
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

const draftInputSchema = z.object({
  organisationId: z.string().uuid(),
  kind: z.enum(CLIENT_PROFILE_KINDS),
  items: profileItemsInputSchema,
  /** `updated_at` of the row the panel was loaded with. */
  loadedUpdatedAt: z.string().min(1).max(64),
});

type DraftInput = z.infer<typeof draftInputSchema>;

async function requireAdminDraft(input: DraftInput) {
  const parsed = draftInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  const auth = await currentUser();
  if (!auth) return { ok: false as const, message: "Bitte erneut anmelden." };
  if (!(await isPlatformAdmin(auth.supabase, auth.userId))) {
    return { ok: false as const, message: "Nur Plattform-Admins dürfen die Zusammenfassung bearbeiten." };
  }
  const kind: ClientProfileKind = parsed.data.kind;
  const agentIds = kind === "zielkunden" ? await loadOrganisationAgentIds(auth.supabase, parsed.data.organisationId) : undefined;
  const items = normalizeProfileItems(kind, parsed.data.items, { agentIds });
  return { ok: true as const, ...auth, ...parsed.data, kind, items };
}

/** "Entwurf speichern". */
export async function saveProfileDraftAction(input: DraftInput): Promise<ClientProfileActionResult> {
  const gate = await requireAdminDraft(input);
  if (!gate.ok) return gate;

  const { data, error } = await gate.supabase
    .from(CLIENT_PROFILE_SUMMARY_TABLE)
    .update({ draft: gate.items })
    .eq("organisation_id", gate.organisationId)
    .eq("kind", gate.kind)
    .eq("updated_at", gate.loadedUpdatedAt)
    .select("updated_at")
    .maybeSingle();
  if (error) return { ok: false, message: dbMessage(error) };
  if (!data) return { ok: false, message: CLIENT_PROFILE_CONFLICT_MESSAGE, conflict: true };

  revalidatePath(CLIENT_PORTAL_PATH);
  return { ok: true, message: "Entwurf gespeichert. Der Kunde sieht ihn erst nach der Freigabe." };
}

/**
 * "Für Kunden freigeben": the (edited) draft becomes what the client sees. "Stimmt so" of
 * sections or Zielgruppen whose text changed or that are gone is removed.
 */
export async function publishProfileAction(input: DraftInput): Promise<ClientProfileActionResult> {
  const gate = await requireAdminDraft(input);
  if (!gate.ok) return gate;
  if (gate.items.length === 0) {
    return { ok: false, message: "Der Entwurf ist leer. Bitte zuerst erstellen oder ausfüllen." };
  }

  const before = await gate.supabase
    .from(CLIENT_PROFILE_SUMMARY_TABLE)
    .select(CLIENT_PROFILE_SUMMARY_SELECT)
    .eq("organisation_id", gate.organisationId)
    .eq("kind", gate.kind)
    .maybeSingle();
  if (before.error) return { ok: false, message: dbMessage(before.error) };
  const previous = before.data ? clientProfileSummaryFromRow(before.data as Record<string, unknown>) : null;

  const { data, error } = await gate.supabase
    .from(CLIENT_PROFILE_SUMMARY_TABLE)
    .update({
      draft: gate.items,
      published: gate.items,
      published_at: new Date().toISOString(),
      published_by: gate.userId,
    })
    .eq("organisation_id", gate.organisationId)
    .eq("kind", gate.kind)
    .eq("updated_at", gate.loadedUpdatedAt)
    .select("updated_at")
    .maybeSingle();
  if (error) return { ok: false, message: dbMessage(error) };
  if (!data) return { ok: false, message: CLIENT_PROFILE_CONFLICT_MESSAGE, conflict: true };

  const stale = changedProfileItemKeys(gate.kind, previous?.published ?? [], gate.items);
  let note = "";
  if (stale.length > 0) {
    const { error: clearError } = await gate.supabase
      .from(CLIENT_CONFIRMATIONS_TABLE)
      .delete()
      .eq("organisation_id", gate.organisationId)
      .in("item_key", stale);
    note = clearError
      ? ` Alte Bestätigungen konnten nicht zurückgesetzt werden: ${clearError.message}`
      : ` Der Kunde bestätigt ${stale.length === 1 ? "einen geänderten Teil" : `${stale.length} geänderte Teile`} neu.`;
  }

  revalidatePath(CLIENT_PORTAL_PATH);
  return { ok: true, message: `Für den Kunden freigegeben.${note}` };
}
