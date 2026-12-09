"use server";

/**
 * Kundenbereich "Was wir zuletzt für Sie gemacht haben" / "Meilenstein erreicht": entries by hand
 * and the ticket import. Platform admins only; every action checks `isPlatformAdmin` here on the
 * server (RLS checks it again). Reading the export file happens in
 * app/api/dt/client-portal/ticket-import/route.ts (a route, so files above the 1 MB limit of
 * server actions work); this file saves the mapping and imports the checked rows in batches.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { CLIENT_EVENTS_UPDATES_MIGRATION_FILE, loadedUpdatedAtSchema } from "@/lib/dt/client-portal/events";
import { CLIENT_PORTAL_TABLE, isMissingClientPortalTable } from "@/lib/dt/client-portal/settings";
import { CLIENT_PORTAL_PATH } from "@/lib/dt/client-portal/tabs";
import {
  ticketImportInsertRows,
  ticketImportMappingSchema,
  ticketImportResultMessage,
  ticketImportRowsSchema,
  type TicketImportMapping,
  type TicketImportRow,
} from "@/lib/dt/client-portal/ticket-import";
import {
  CLIENT_UPDATE_CONFLICT_MESSAGE,
  CLIENT_UPDATES_TABLE,
  clientUpdateInputSchema,
  clientUpdateRowFromInput,
  isMissingClientUpdatesSchema,
  type ClientUpdateInput,
} from "@/lib/dt/client-portal/updates";
import { requireAuthUser } from "@/lib/dt/db";
import { isPlatformAdmin } from "@/lib/dt/org-access";

export type ClientUpdateActionResult =
  | { ok: true; message: string }
  | { ok: false; message: string; conflict?: boolean };

export type TicketImportActionResult =
  | { ok: true; message: string; imported: number; skipped: number; importedRefs: string[] }
  | { ok: false; message: string };

const uuid = z.string().uuid();

function dbErrorMessage(error: { code?: string; message: string }): string {
  if (isMissingClientUpdatesSchema(error) || isMissingClientPortalTable(error)) {
    return `Tabelle oder Spalte fehlt noch. Bitte ${CLIENT_EVENTS_UPDATES_MIGRATION_FILE} im Supabase SQL Editor ausführen.`;
  }
  return error.message;
}

async function requireAdmin(organisationIdRaw: string) {
  const organisationId = uuid.safeParse(organisationIdRaw);
  if (!organisationId.success) return { ok: false as const, message: "Ungültige Organisation." };
  const auth = await requireAuthUser();
  if (!auth.ok) return { ok: false as const, message: "Bitte erneut anmelden." };
  if (!(await isPlatformAdmin(auth.supabase, auth.userId))) {
    return { ok: false as const, message: "Nur Plattform-Admins dürfen diese Einträge bearbeiten." };
  }
  return { ok: true as const, supabase: auth.supabase, userId: auth.userId, organisationId: organisationId.data };
}

function parseUpdate(input: ClientUpdateInput) {
  const parsed = clientUpdateInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  return { ok: true as const, data: parsed.data };
}

function done(message: string): ClientUpdateActionResult {
  revalidatePath(CLIENT_PORTAL_PATH);
  return { ok: true, message };
}

// ---------------------------------------------------------------------------
// Entries by hand
// ---------------------------------------------------------------------------

export async function createClientUpdateAction(input: {
  organisationId: string;
  update: ClientUpdateInput;
}): Promise<ClientUpdateActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const parsed = parseUpdate(input.update);
  if (!parsed.ok) return parsed;

  const { error } = await gate.supabase.from(CLIENT_UPDATES_TABLE).insert({
    ...clientUpdateRowFromInput(parsed.data),
    organisation_id: gate.organisationId,
    source: "manual",
    created_by: gate.userId,
  });
  if (error) return { ok: false, message: dbErrorMessage(error) };
  return done("Eintrag angelegt.");
}

/** Saves only against the version the form was loaded with. */
export async function updateClientUpdateAction(input: {
  organisationId: string;
  updateId: string;
  update: ClientUpdateInput;
  loadedUpdatedAt: string;
}): Promise<ClientUpdateActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const updateId = uuid.safeParse(input.updateId);
  if (!updateId.success) return { ok: false, message: "Ungültiger Eintrag." };
  const loadedUpdatedAt = loadedUpdatedAtSchema.safeParse(input.loadedUpdatedAt);
  if (!loadedUpdatedAt.success) return { ok: false, message: CLIENT_UPDATE_CONFLICT_MESSAGE, conflict: true };
  const parsed = parseUpdate(input.update);
  if (!parsed.ok) return parsed;

  const { data, error } = await gate.supabase
    .from(CLIENT_UPDATES_TABLE)
    .update(clientUpdateRowFromInput(parsed.data))
    .eq("id", updateId.data)
    .eq("organisation_id", gate.organisationId)
    .eq("updated_at", loadedUpdatedAt.data)
    .select("id");
  if (error) return { ok: false, message: dbErrorMessage(error) };
  if (!data || data.length === 0) return { ok: false, message: CLIENT_UPDATE_CONFLICT_MESSAGE, conflict: true };
  return done("Eintrag gespeichert.");
}

/** "Ausblenden" / "Einblenden": sets only `visible`, so it cannot overwrite another admin's text. */
export async function setClientUpdateVisibleAction(input: {
  organisationId: string;
  updateId: string;
  visible: boolean;
}): Promise<ClientUpdateActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const updateId = uuid.safeParse(input.updateId);
  if (!updateId.success || typeof input.visible !== "boolean") return { ok: false, message: "Ungültiger Eintrag." };

  const { data, error } = await gate.supabase
    .from(CLIENT_UPDATES_TABLE)
    .update({ visible: input.visible })
    .eq("id", updateId.data)
    .eq("organisation_id", gate.organisationId)
    .select("id");
  if (error) return { ok: false, message: dbErrorMessage(error) };
  if (!data || data.length === 0) return { ok: false, message: "Diesen Eintrag gibt es nicht mehr. Bitte neu laden." };
  return done(input.visible ? "Eintrag wieder sichtbar." : "Eintrag ausgeblendet. Der Kunde sieht ihn nicht mehr.");
}

export async function deleteClientUpdateAction(input: {
  organisationId: string;
  updateId: string;
}): Promise<ClientUpdateActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const updateId = uuid.safeParse(input.updateId);
  if (!updateId.success) return { ok: false, message: "Ungültiger Eintrag." };

  const { error } = await gate.supabase
    .from(CLIENT_UPDATES_TABLE)
    .delete()
    .eq("id", updateId.data)
    .eq("organisation_id", gate.organisationId);
  if (error) return { ok: false, message: dbErrorMessage(error) };
  return done("Eintrag gelöscht.");
}

// ---------------------------------------------------------------------------
// Ticket import
// ---------------------------------------------------------------------------

/** "Zuordnung speichern": header names per field in `dt_client_portal.ticket_import_mapping`. */
export async function saveTicketImportMappingAction(input: {
  organisationId: string;
  mapping: TicketImportMapping;
}): Promise<ClientUpdateActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const parsed = ticketImportMappingSchema.safeParse(input.mapping);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Ungültige Zuordnung." };

  const mapping: TicketImportMapping = {
    date: parsed.data.date,
    title: parsed.data.title,
    text: parsed.data.text || null,
    ticketId: parsed.data.ticketId || null,
    status: parsed.data.status || null,
  };
  // One column only, so a settings form open elsewhere loses nothing.
  const { data, error } = await gate.supabase
    .from(CLIENT_PORTAL_TABLE)
    .update({ ticket_import_mapping: mapping })
    .eq("organisation_id", gate.organisationId)
    .select("organisation_id");
  if (error) return { ok: false, message: dbErrorMessage(error) };
  if (!data || data.length === 0) {
    return { ok: false, message: "Für diese Organisation gibt es noch keinen Kundenbereich. Bitte zuerst oben anlegen." };
  }
  return done("Zuordnung gespeichert.");
}

/**
 * Imports one batch of checked rows as source 'ticket_export'. Tickets that were imported before
 * (same organisation and ticket number) are skipped by the unique constraint, also when two
 * admins import at the same time. Rows without a ticket number are always inserted.
 */
export async function importTicketUpdatesAction(input: {
  organisationId: string;
  rows: TicketImportRow[];
}): Promise<TicketImportActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const parsed = ticketImportRowsSchema.safeParse(input.rows);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Ungültige Zeilen." };

  const rows = ticketImportInsertRows(parsed.data, { organisationId: gate.organisationId, createdBy: gate.userId });
  const { data, error } = await gate.supabase
    .from(CLIENT_UPDATES_TABLE)
    .upsert(rows, { onConflict: "organisation_id,external_ref", ignoreDuplicates: true })
    .select("external_ref");
  if (error) return { ok: false, message: dbErrorMessage(error) };

  const inserted = (data ?? []) as Array<{ external_ref?: unknown }>;
  const imported = inserted.length;
  const skipped = Math.max(0, rows.length - imported);
  revalidatePath(CLIENT_PORTAL_PATH);
  return {
    ok: true,
    message: ticketImportResultMessage(imported, skipped),
    imported,
    skipped,
    importedRefs: inserted
      .map((row) => row.external_ref)
      .filter((ref): ref is string => typeof ref === "string" && ref.length > 0),
  };
}
