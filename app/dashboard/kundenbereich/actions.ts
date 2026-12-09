"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { CLIENT_PORTAL_PATH } from "@/lib/dt/client-portal/tabs";
import {
  CLIENT_PORTAL_MIGRATION_FILE,
  CLIENT_PORTAL_SELECT,
  CLIENT_PORTAL_TABLE,
  clientPortalRowFromInput,
  clientPortalSettingsFromRow,
  clientPortalSettingsInputSchema,
  isMissingClientPortalTable,
  type ClientPortalSettings,
  type ClientPortalSettingsInput,
} from "@/lib/dt/client-portal/settings";
import { requireAuthUser } from "@/lib/dt/db";
import { isPlatformAdmin } from "@/lib/dt/org-access";

export type ClientPortalActionResult =
  | { ok: true; message: string; settings: ClientPortalSettings }
  | { ok: false; message: string };

const organisationIdSchema = z.string().uuid();

async function requirePlatformAdmin() {
  const auth = await requireAuthUser();
  if (!auth.ok) return { ok: false as const, message: "Bitte erneut anmelden." };
  if (!(await isPlatformAdmin(auth.supabase, auth.userId))) {
    return { ok: false as const, message: "Nur Plattform-Admins dürfen den Kundenbereich einstellen." };
  }
  return { ok: true as const, supabase: auth.supabase };
}

function dbErrorMessage(error: { code?: string; message: string }): string {
  if (isMissingClientPortalTable(error)) {
    return `Die Tabelle fehlt noch. Bitte ${CLIENT_PORTAL_MIGRATION_FILE} im Supabase SQL Editor ausführen.`;
  }
  return error.message;
}

/** "Kundenbereich anlegen": inserts the row with the DB defaults (not yet visible to the client). */
export async function createClientPortalAction(input: {
  organisationId: string;
}): Promise<ClientPortalActionResult> {
  const organisationId = organisationIdSchema.safeParse(input.organisationId);
  if (!organisationId.success) return { ok: false, message: "Ungültige Organisation." };

  const gate = await requirePlatformAdmin();
  if (!gate.ok) return gate;

  const { data, error } = await gate.supabase
    .from(CLIENT_PORTAL_TABLE)
    .upsert(
      { organisation_id: organisationId.data },
      { onConflict: "organisation_id", ignoreDuplicates: true },
    )
    .select(CLIENT_PORTAL_SELECT)
    .maybeSingle();
  if (error) return { ok: false, message: dbErrorMessage(error) };

  let row = data as Record<string, unknown> | null;
  if (!row) {
    // The row already existed (ignoreDuplicates returns nothing): read it.
    const existing = await gate.supabase
      .from(CLIENT_PORTAL_TABLE)
      .select(CLIENT_PORTAL_SELECT)
      .eq("organisation_id", organisationId.data)
      .maybeSingle();
    if (existing.error) return { ok: false, message: dbErrorMessage(existing.error) };
    row = existing.data as Record<string, unknown> | null;
  }
  if (!row) return { ok: false, message: "Kundenbereich konnte nicht angelegt werden." };

  revalidatePath(CLIENT_PORTAL_PATH);
  return {
    ok: true,
    message: "Kundenbereich angelegt. Für den Kunden ist er noch ausgeblendet.",
    settings: clientPortalSettingsFromRow(row),
  };
}

export async function saveClientPortalAction(input: {
  organisationId: string;
  settings: ClientPortalSettingsInput;
}): Promise<ClientPortalActionResult> {
  const organisationId = organisationIdSchema.safeParse(input.organisationId);
  if (!organisationId.success) return { ok: false, message: "Ungültige Organisation." };

  const parsed = clientPortalSettingsInputSchema.safeParse(input.settings);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }

  const gate = await requirePlatformAdmin();
  if (!gate.ok) return gate;

  const { data, error } = await gate.supabase
    .from(CLIENT_PORTAL_TABLE)
    .update(clientPortalRowFromInput(parsed.data))
    .eq("organisation_id", organisationId.data)
    .select(CLIENT_PORTAL_SELECT)
    .maybeSingle();
  if (error) return { ok: false, message: dbErrorMessage(error) };
  if (!data) {
    return { ok: false, message: "Für diese Organisation gibt es noch keinen Kundenbereich. Bitte zuerst anlegen." };
  }

  revalidatePath(CLIENT_PORTAL_PATH);
  return {
    ok: true,
    message: "Gespeichert.",
    settings: clientPortalSettingsFromRow(data as Record<string, unknown>),
  };
}
