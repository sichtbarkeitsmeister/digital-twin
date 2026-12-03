"use client";

import Link from "next/link";
import { ArrowRight, Loader2, Sparkles } from "lucide-react";

import { contentTranscriptsHref } from "@/components/dt/content/dt-content-readiness-card";
import { DtPillButton } from "@/components/dt/dt-pill-button";
import { CenteredModal } from "@/components/ui/centered-modal";

/**
 * A start answered `page_facts_blocked`: there are customer conversations, but the
 * Anbieter-Auswertung is missing, not approved or older than a conversation, so the page would be
 * written without its Faktenauszug. Either fix the evaluation under Transkripte, or start anyway
 * („Trotzdem starten“ sends the same start with `force: true`).
 */
export function DtContentPageFactsDialog(props: {
  organisationId: string;
  /** The refusal's message (why there is no Faktenauszug); null = closed. */
  message: string | null;
  /** How many pages the start covers (for the title). */
  pages: number;
  /** „Trotzdem starten“ is on its way. */
  busy: boolean;
  onClose: () => void;
  onForce: () => void;
}) {
  const many = props.pages > 1;
  return (
    <CenteredModal
      open={props.message != null}
      onClose={() => {
        if (!props.busy) props.onClose();
      }}
      closeDisabled={props.busy}
      titleId="content-page-facts-blocked-title"
      size="md"
      title={many ? `${props.pages} Seiten ohne Faktenauszug starten?` : "Ohne Faktenauszug starten?"}
      description={
        many
          ? "Die Texte würden ohne die Fakten aus den Kundengesprächen geschrieben. Ein Faktenauszug entsteht nur mit einer freigegebenen, aktuellen Anbieter-Auswertung."
          : "Der Text würde ohne die Fakten aus den Kundengesprächen geschrieben. Ein Faktenauszug entsteht nur mit einer freigegebenen, aktuellen Anbieter-Auswertung."
      }
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <DtPillButton asChild size="sm" variant="outline">
            <Link href={contentTranscriptsHref(props.organisationId)}>
              Zur Anbieter-Auswertung
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </DtPillButton>
          <DtPillButton type="button" size="sm" variant="navy" disabled={props.busy} onClick={props.onForce}>
            {props.busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Sparkles className="size-3.5" aria-hidden />}
            Trotzdem starten
          </DtPillButton>
        </div>
      }
    >
      <p className="text-sm leading-relaxed text-sbkm-navy dark:text-white">{props.message}</p>
    </CenteredModal>
  );
}
