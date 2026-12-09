import Link from "next/link";

import { cn } from "@/components/dt/cn";
import type { ClientPortalAdminSectionProps } from "@/components/dt/client-portal/admin/types";
import {
  ProfileSummaryEditor,
  type ProfileSummaryEditorMeta,
} from "@/components/dt/client-portal/profile/profile-summary-editor";
import { cpMuted } from "@/components/dt/client-portal/styles";
import {
  CLIENT_PROFILE_KINDS,
  CLIENT_PROFILE_MIGRATION_FILE,
  profileItemKey,
  sameProfileItems,
  type ClientProfileKind,
  type ClientProfileSources,
  type ClientProfileSummaryRow,
  type ZielkundenCard,
} from "@/lib/dt/client-portal/profile";
import { PROFILE_PROPOSAL_TARGET_LABELS, PROFILE_PROPOSAL_TARGET_PATHS } from "@/lib/dt/client-portal/profile-emails";
import {
  loadPendingProfileProposals,
  loadProfileConfirmations,
  loadProfileSummaryRows,
} from "@/lib/dt/client-portal/profile-store";
import { loadUserLabels } from "@/lib/dt/client-portal/tasks-store";
import { createClient } from "@/lib/supabase/server";

function formatDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" }).format(date);
}

function sourcesText(sources: ClientProfileSources | null): string | null {
  if (!sources) return null;
  return [
    `Workshop: ${sources.workshopPoints} ${sources.workshopPoints === 1 ? "Punkt" : "Punkte"}${sources.workshopStatus ? ` (${sources.workshopStatus})` : ""}`,
    `Fragebogen: ${sources.fragebogenFacts} ${sources.fragebogenFacts === 1 ? "Angabe" : "Angaben"}`,
    `Transkripte: ${sources.transcripts ? "ja" : "nein"}`,
    `Agenten: ${sources.agents}`,
  ].join(" · ");
}

function meta(
  row: ClientProfileSummaryRow | undefined,
  labels: Record<string, string>,
  counts: ProfileSummaryEditorMeta["counts"],
): ProfileSummaryEditorMeta {
  const generated = row?.generatedAt
    ? [
        `Erstellt am ${formatDateTime(row.generatedAt)}`,
        row.generatedBy ? labels[row.generatedBy] : null,
        row.model ? `Modell ${row.model}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  const published = row?.publishedAt
    ? [`Freigegeben am ${formatDateTime(row.publishedAt)}`, row.publishedBy ? labels[row.publishedBy] : null]
        .filter(Boolean)
        .join(" · ")
    : null;
  return {
    generatedText: generated,
    sourcesText: sourcesText(row?.sources ?? null),
    publishedText: published,
    draftDiffers: Boolean(row?.draft?.length) && !sameProfileItems(row?.draft ?? null, row?.published ?? null),
    counts,
  };
}

/**
 * Admin: "Was wir über Ihren Betrieb wissen" und "Ihre Zielkunden". Erstellen (Claude, aus
 * Workshop, Fragebogen, Transkripten und Agenten) schreibt nur den Entwurf; der Kunde sieht
 * erst, was „Für Kunden freigeben" kopiert. Gespeichert wird nur gegen den geladenen Stand.
 */
export async function ProfileSummarySection({ ctx }: ClientPortalAdminSectionProps) {
  const supabase = await createClient();
  const [summary, confirmations] = await Promise.all([
    loadProfileSummaryRows(supabase, ctx.organisationId),
    loadProfileConfirmations(supabase, ctx.organisationId),
  ]);

  const error = summary.error ?? confirmations.error;
  if (error) {
    return (
      <p className="rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
        {error.missingTable
          ? `Die Tabellen für die Zusammenfassung fehlen noch. Bitte ${CLIENT_PROFILE_MIGRATION_FILE} im Supabase SQL Editor ausführen.`
          : `Zusammenfassung konnte nicht geladen werden: ${error.message}`}
      </p>
    );
  }

  const { rows } = summary;
  const publishedCards = (rows.zielkunden?.published ?? null) as ZielkundenCard[] | null;
  const [pending, labels, agents] = await Promise.all([
    loadPendingProfileProposals(ctx.organisationId, publishedCards),
    loadUserLabels(CLIENT_PROFILE_KINDS.flatMap((kind) => [rows[kind]?.generatedBy ?? null, rows[kind]?.publishedBy ?? null])),
    supabase.from("dt_agents").select("id,name").eq("organisation_id", ctx.organisationId).order("name"),
  ]);
  const agentOptions = ((agents.data ?? []) as Array<{ id: unknown; name: unknown }>).map((agent) => ({
    id: String(agent.id),
    name: typeof agent.name === "string" && agent.name.trim() ? agent.name : "Agent ohne Namen",
  }));

  function counts(kind: ClientProfileKind): ProfileSummaryEditorMeta["counts"] {
    const keys = (rows[kind]?.published ?? []).map((item) => profileItemKey(kind, item.key));
    return {
      total: keys.length,
      confirmed: keys.filter((key) => confirmations.keys.has(key)).length,
      proposed: keys.filter((key) => pending.has(key)).length,
    };
  }

  return (
    <div className="grid gap-4">
      <p className={cn("text-xs", cpMuted)}>
        Vorschläge des Kunden landen in{" "}
        <Link href={PROFILE_PROPOSAL_TARGET_PATHS.company_edits} className="font-semibold underline underline-offset-2">
          {PROFILE_PROPOSAL_TARGET_LABELS.company_edits}
        </Link>{" "}
        (Anbieterprofil, Zielgruppen ohne Agent) und{" "}
        <Link href={PROFILE_PROPOSAL_TARGET_PATHS.agent_requests} className="font-semibold underline underline-offset-2">
          {PROFILE_PROPOSAL_TARGET_LABELS.agent_requests}
        </Link>{" "}
        (Zielgruppen mit Agent). „Gesehen“ bzw. „Übernehmen“ dort ändert hier nichts: Text unten anpassen und neu
        freigeben. Solange ein Vorschlag offen ist, sieht der Kunde „wird geprüft“.
      </p>
      {CLIENT_PROFILE_KINDS.map((kind) => {
        const row = rows[kind];
        return (
          <ProfileSummaryEditor
            key={`${ctx.organisationId}:${kind}`}
            organisationId={ctx.organisationId}
            kind={kind}
            items={row?.draft ?? row?.published ?? []}
            updatedAt={row?.updatedAt ?? null}
            meta={meta(row, labels, counts(kind))}
            agents={kind === "zielkunden" ? agentOptions : []}
          />
        );
      })}
    </div>
  );
}
