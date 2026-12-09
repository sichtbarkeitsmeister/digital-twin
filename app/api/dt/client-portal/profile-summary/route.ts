import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  CLIENT_PROFILE_CONFLICT_MESSAGE,
  CLIENT_PROFILE_KIND_LABELS,
  CLIENT_PROFILE_KINDS,
  CLIENT_PROFILE_MIGRATION_FILE,
  CLIENT_PROFILE_SUMMARY_TABLE,
  isMissingClientProfileSchema,
} from "@/lib/dt/client-portal/profile";
import { generateClientProfileSummary } from "@/lib/dt/client-portal/profile-summary";
import { CLIENT_PORTAL_PATH } from "@/lib/dt/client-portal/tabs";
import { requireAuthUser } from "@/lib/dt/db";
import { isPlatformAdmin } from "@/lib/dt/org-access";

/**
 * Admin panel "Anbieterprofil erstellen" / "Zielkunden erstellen": one model call with a short
 * answer (≤ 6k tokens, cut at 200 s), the same budget as the workshop evaluation, so a request
 * is enough and no job is needed. The result replaces the draft only; the client sees it after
 * "Für Kunden freigeben".
 */
export const maxDuration = 300;

const bodySchema = z.object({
  organisationId: z.string().uuid(),
  kind: z.enum(CLIENT_PROFILE_KINDS),
  /** `updated_at` of the row the panel shows; null when there is none yet. */
  loadedUpdatedAt: z.string().max(64).nullable(),
});

function json(body: { ok: boolean; message: string; conflict?: boolean }, status = 200) {
  return NextResponse.json(body, { status });
}

function dbMessage(error: { code?: string; message: string }): string {
  return isMissingClientProfileSchema(error)
    ? `Die Tabelle fehlt noch. Bitte ${CLIENT_PROFILE_MIGRATION_FILE} im Supabase SQL Editor ausführen.`
    : error.message;
}

export async function POST(req: Request) {
  const auth = await requireAuthUser();
  if (!auth.ok || !auth.userId) return json({ ok: false, message: "Nicht angemeldet." }, 401);
  if (!(await isPlatformAdmin(auth.supabase, auth.userId))) {
    return json({ ok: false, message: "Nur Plattform-Admins dürfen Zusammenfassungen erstellen." }, 403);
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, message: "Ungültige Eingabe." }, 400);
  const { organisationId, kind, loadedUpdatedAt } = parsed.data;
  const { supabase, userId } = auth;

  // Before spending tokens: is the panel still on the current row?
  const current = await supabase
    .from(CLIENT_PROFILE_SUMMARY_TABLE)
    .select("updated_at")
    .eq("organisation_id", organisationId)
    .eq("kind", kind)
    .maybeSingle();
  if (current.error) return json({ ok: false, message: dbMessage(current.error) }, 500);
  const currentUpdatedAt = (current.data as { updated_at?: string } | null)?.updated_at ?? null;
  if (currentUpdatedAt !== loadedUpdatedAt) {
    return json({ ok: false, message: CLIENT_PROFILE_CONFLICT_MESSAGE, conflict: true }, 409);
  }

  const result = await generateClientProfileSummary({ supabase, organisationId, userId, kind });
  if (!result.ok) return json({ ok: false, message: result.message }, result.status);

  const values = {
    draft: result.items,
    sources: result.sources,
    model: result.model,
    generated_at: new Date().toISOString(),
    generated_by: userId,
  };
  // Saved only against the row loaded above; the call took a while.
  const saved = currentUpdatedAt
    ? await supabase
        .from(CLIENT_PROFILE_SUMMARY_TABLE)
        .update(values)
        .eq("organisation_id", organisationId)
        .eq("kind", kind)
        .eq("updated_at", currentUpdatedAt)
        .select("updated_at")
        .maybeSingle()
    : await supabase
        .from(CLIENT_PROFILE_SUMMARY_TABLE)
        .insert({ organisation_id: organisationId, kind, ...values })
        .select("updated_at")
        .maybeSingle();
  if (saved.error) {
    if (saved.error.code === "23505") return json({ ok: false, message: CLIENT_PROFILE_CONFLICT_MESSAGE, conflict: true }, 409);
    return json({ ok: false, message: dbMessage(saved.error) }, 500);
  }
  if (!saved.data) return json({ ok: false, message: CLIENT_PROFILE_CONFLICT_MESSAGE, conflict: true }, 409);

  revalidatePath(CLIENT_PORTAL_PATH);
  const count = result.items.length;
  const what =
    kind === "anbieter"
      ? `${count} ${count === 1 ? "Abschnitt" : "Abschnitte"}`
      : `${count} ${count === 1 ? "Zielgruppe" : "Zielgruppen"}`;
  return json({
    ok: true,
    message: `Entwurf ${CLIENT_PROFILE_KIND_LABELS[kind]} erstellt: ${what}. Bitte prüfen und dann für den Kunden freigeben.`,
  });
}
