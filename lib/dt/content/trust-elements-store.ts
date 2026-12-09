/**
 * Vertrauenselemente in the database: `dt_content_settings.trust_elements` (migration 20261209,
 * `text[]`, one bullet per entry). Read on its own, never with the other settings: without the
 * migration Texte keeps running and only this list is unavailable (the card says which file to
 * run). Server only (service client behind `gateContentRoute`).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { isMissingContentColumnError, isMissingContentTableError } from "@/lib/dt/content/store";
import { TRUST_ELEMENTS_MIGRATION_MESSAGE, readTrustElements } from "@/lib/dt/content/trust-elements";
import type { ContentTrustElementsResult } from "@/lib/dt/content/types";

type DbError = { code?: string; message?: string } | null | undefined;

/** The column is missing (select: 42703, write: PGRST204): the migration has not run. */
export function isMissingTrustElementsError(error: DbError): boolean {
  return Boolean(error) && (isMissingContentColumnError(error) || isMissingContentTableError(error));
}

export async function loadContentTrustElements(service: SupabaseClient, organisationId: string): Promise<ContentTrustElementsResult> {
  const { data, error } = await service.from("dt_content_settings").select("trust_elements").eq("organisation_id", organisationId).maybeSingle();
  if (error) {
    if (isMissingTrustElementsError(error)) return { available: false, items: [], message: TRUST_ELEMENTS_MIGRATION_MESSAGE };
    console.error("[content] trust elements not readable:", error.message);
    throw new Error("Vertrauenselemente konnten nicht geladen werden.");
  }
  return { available: true, items: readTrustElements((data as { trust_elements?: unknown } | null)?.trust_elements), message: null };
}

/**
 * The organisation's bullets for the output (export, page window); empty when there are none or
 * the column is not there yet. Never throws: the output works without them.
 */
export async function loadTrustElementItems(service: SupabaseClient, organisationId: string): Promise<string[]> {
  try {
    return (await loadContentTrustElements(service, organisationId)).items;
  } catch {
    return [];
  }
}

/** „Speichern“ in the card. Only on confirmed settings, like the Hinweise zum Texten. */
export async function saveContentTrustElements(
  service: SupabaseClient,
  organisationId: string,
  items: readonly string[],
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data, error } = await service
    .from("dt_content_settings")
    .update({ trust_elements: [...items] })
    .eq("organisation_id", organisationId)
    .select("organisation_id");
  if (error) {
    if (isMissingTrustElementsError(error)) return { ok: false, status: 409, error: TRUST_ELEMENTS_MIGRATION_MESSAGE };
    console.error("[content] trust elements not saved:", error.message);
    return { ok: false, status: 500, error: "Vertrauenselemente konnten nicht gespeichert werden." };
  }
  if (!data || data.length === 0) {
    return { ok: false, status: 409, error: "Bitte zuerst die Einstellungen für Texte bestätigen; dann lassen sich Vertrauenselemente speichern." };
  }
  return { ok: true };
}
