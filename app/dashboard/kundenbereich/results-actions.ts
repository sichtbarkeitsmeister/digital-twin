"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  CLIENT_PORTAL_BASELINE_MIGRATION_FILE,
  baselineRowFromInput,
  clientPortalBaselineInputSchema,
  isMissingBaselineColumns,
  type ClientPortalBaselineInput,
} from "@/lib/dt/client-portal/results";
import { CLIENT_PORTAL_TABLE, isMissingClientPortalTable } from "@/lib/dt/client-portal/settings";
import { CLIENT_PORTAL_PATH } from "@/lib/dt/client-portal/tabs";
import { requireAuthUser } from "@/lib/dt/db";
import { isPlatformAdmin } from "@/lib/dt/org-access";

export type ClientPortalBaselineActionResult = { ok: true; message: string } | { ok: false; message: string };

const organisationIdSchema = z.string().uuid();

/** Admin section "Ausgangswert": saves month and start values. Platform admins only. */
export async function saveClientPortalBaselineAction(
  input: { organisationId: string } & ClientPortalBaselineInput,
): Promise<ClientPortalBaselineActionResult> {
  const organisationId = organisationIdSchema.safeParse(input.organisationId);
  if (!organisationId.success) return { ok: false, message: "Ungültige Organisation." };

  const parsed = clientPortalBaselineInputSchema.safeParse({
    baselineMonth: input.baselineMonth,
    baseline: input.baseline,
  });
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }

  const auth = await requireAuthUser();
  if (!auth.ok) return { ok: false, message: "Bitte erneut anmelden." };
  if (!(await isPlatformAdmin(auth.supabase, auth.userId))) {
    return { ok: false, message: "Nur Plattform-Admins dürfen den Ausgangswert ändern." };
  }

  const { data, error } = await auth.supabase
    .from(CLIENT_PORTAL_TABLE)
    .update(baselineRowFromInput(parsed.data))
    .eq("organisation_id", organisationId.data)
    .select("organisation_id")
    .maybeSingle();
  if (error) {
    if (isMissingBaselineColumns(error) || isMissingClientPortalTable(error)) {
      return {
        ok: false,
        message: `Die Spalten für den Ausgangswert fehlen noch. Bitte ${CLIENT_PORTAL_BASELINE_MIGRATION_FILE} im Supabase SQL Editor ausführen.`,
      };
    }
    return { ok: false, message: error.message };
  }
  if (!data) {
    return { ok: false, message: "Für diese Organisation gibt es noch keinen Kundenbereich. Bitte zuerst anlegen." };
  }

  revalidatePath(CLIENT_PORTAL_PATH);
  return { ok: true, message: "Ausgangswert gespeichert." };
}
