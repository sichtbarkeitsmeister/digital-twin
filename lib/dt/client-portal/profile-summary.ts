import "server-only";

/**
 * Kundenbereich "Ihr Unternehmen": the AI summary for the Anbieterprofil and the Zielkunden.
 *
 * Sources, all through the existing loaders:
 * - Firmenprofil (`loadCompanyProfile`): name, website, place, and the Anbieter points of
 *   `dt_workshop_corpus.anbieter` (workshop evaluation)
 * - the newest completed Anbieter-Fragebogen (`loadContentFragebogenAnbieter`, as Texte uses it)
 * - `dt_meeting_transcripts.anbieter_markdown` and `personas_json`
 *   (`loadTranscriptKnowledgeForPrompt`)
 * - the organisation's persona agents in `dt_agents` (`loadContentZielgruppenAvatars`)
 *
 * The model is called like the workshop evaluation (`callWorkshopTool`: ANTHROPIC_API_KEY,
 * the survey action models, a forced tool for JSON) and the usage is logged to
 * `dt_llm_usage_events`. One call with a short answer fits the route's 300 s; see the route.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { loadCompanyProfile } from "@/lib/dt/company-profile";
import type { ClientProfileKind, ClientProfileSources } from "@/lib/dt/client-portal/profile";
import {
  generateProfileSummaryWith,
  missingProfileSourcesMessage,
  profileSourcesSummary,
  type ProfileSourceBundle,
  type ProfileSummaryResult,
} from "@/lib/dt/client-portal/profile-summary-prompt";
import { avatarFromAgent } from "@/lib/dt/content/mapping";
import { loadContentFragebogenAnbieter, loadContentZielgruppenAvatars } from "@/lib/dt/content/load-sources";
import { recordLlmUsageEvent } from "@/lib/dt/record-llm-usage";
import { loadTranscriptKnowledgeForPrompt } from "@/lib/dt/transcripts/load-for-prompt";
import { callWorkshopTool, workshopFailureMessage } from "@/lib/dt/transcripts/workshop-llm";

export const CLIENT_PROFILE_USAGE_MODE = "client_portal_profile";

function warn(source: string) {
  return (error: unknown) => {
    console.warn(`[client-portal] profile source ${source} not readable:`, error instanceof Error ? error.message : error);
    return null;
  };
}

/** Everything the model may read; a source that fails to load counts as empty. */
export async function loadProfileSourceBundle(
  supabase: SupabaseClient,
  organisationId: string,
  kind: ClientProfileKind,
): Promise<ProfileSourceBundle | null> {
  const [profile, fragebogen, transcripts, agents] = await Promise.all([
    loadCompanyProfile(supabase, organisationId, false),
    loadContentFragebogenAnbieter(supabase, organisationId).catch(warn("fragebogen")),
    loadTranscriptKnowledgeForPrompt(supabase, organisationId).catch(warn("transcripts")),
    kind === "zielkunden"
      ? loadContentZielgruppenAvatars(supabase, organisationId).catch(warn("agents"))
      : Promise.resolve([]),
  ]);
  if (!profile) return null;

  const field = (key: "plz" | "ort") => profile.contactData?.fields[key]?.value?.trim() ?? "";
  return {
    organisationName: profile.displayName || profile.organisationName,
    websiteUrl: profile.websiteUrl,
    place: [field("plz"), field("ort")].filter(Boolean).join(" "),
    workshop: {
      status: profile.anbieterStatus,
      points: profile.points.map((point) => ({ label: point.label, current: point.current })),
    },
    fragebogen: fragebogen ? { title: fragebogen.title, facts: fragebogen.facts } : null,
    transcripts: transcripts ?? "",
    agents: (agents ?? []).map((row) => ({
      id: row.id,
      name: row.name.trim(),
      role: (row.role ?? "").trim(),
      description: avatarFromAgent(row).beschreibung,
    })),
  };
}

export type GenerateClientProfileResult =
  | ({ ok: true; sources: ClientProfileSources } & ProfileSummaryResult)
  | { ok: false; message: string; status: number };

/** Loads the sources, calls the model once and logs the usage. Saves nothing. */
export async function generateClientProfileSummary(input: {
  supabase: SupabaseClient;
  organisationId: string;
  userId: string;
  kind: ClientProfileKind;
}): Promise<GenerateClientProfileResult> {
  const bundle = await loadProfileSourceBundle(input.supabase, input.organisationId, input.kind);
  if (!bundle) return { ok: false, status: 404, message: "Organisation nicht gefunden." };

  const missing = missingProfileSourcesMessage(input.kind, bundle);
  if (missing) return { ok: false, status: 400, message: missing };

  try {
    const result = await generateProfileSummaryWith({
      kind: input.kind,
      bundle,
      call: callWorkshopTool,
      onUsage: (usage, model) =>
        recordLlmUsageEvent(input.supabase, {
          organisationId: input.organisationId,
          userId: input.userId,
          via: "direct",
          mode: CLIENT_PROFILE_USAGE_MODE,
          model,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        }),
    });
    return { ok: true, sources: profileSourcesSummary(bundle), ...result };
  } catch (err) {
    return { ok: false, status: 500, message: workshopFailureMessage(err, "KI-Zusammenfassung fehlgeschlagen.") };
  }
}
