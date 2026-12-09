"use client";

import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { DtTextarea } from "@/components/dt/dt-field";
import { DtPillButton } from "@/components/dt/dt-pill-button";
import { contentApi, contentQuery } from "@/components/dt/content/content-api";
import { TRUST_ELEMENTS_MAX, TRUST_ELEMENTS_TEXT_MAX, countTrustElements } from "@/lib/dt/content/trust-elements";
import type { ContentTrustElementsResult } from "@/lib/dt/content/types";

const cardClass =
  "relative overflow-hidden rounded-dt-lg border border-sbkm-navy/10 bg-white/55 shadow-dt backdrop-blur-sm dark:border-white/10 dark:bg-white/[0.05]";

const PLACEHOLDER = "Festpreis vor Auftragsbeginn\nSeit 1998 in Köln\n4,9 Sterne aus 230 Google-Bewertungen\nMeisterbetrieb";

/**
 * „Vertrauenselemente“ next to „Kontaktdaten“: the bullets of the trust bar right after the hero
 * (`[VERTRAUENSELEMENTE]` in every text). The Startseite shows them as a list in place of the
 * marker, in the page window and the export; every other page keeps the marker for the web team.
 * Without the migration the card says which file to run; the texts keep running.
 */
export function DtContentTrustElementsCard(props: { organisationId: string; settingsConfirmed: boolean }) {
  const { organisationId } = props;
  const [state, setState] = useState<ContentTrustElementsResult | null>(null);
  const [saved, setSaved] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await contentApi<ContentTrustElementsResult>(`/api/dt/content/trust-elements?${contentQuery(organisationId)}`);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setError(null);
    setState(res.data);
    setSaved(res.data.items.join("\n"));
    setText(res.data.items.join("\n"));
  }, [organisationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const count = countTrustElements(text);
  const tooMany = count > TRUST_ELEMENTS_MAX;
  const dirty = text.trim() !== saved.trim();
  const available = state?.available === true;
  const disabled = busy || !available || !props.settingsConfirmed;

  async function save() {
    setBusy(true);
    const res = await contentApi<ContentTrustElementsResult>("/api/dt/content/trust-elements", {
      method: "PUT",
      body: { organisationId, trust_elements: text },
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    setState(res.data);
    setSaved(res.data.items.join("\n"));
    setText(res.data.items.join("\n"));
    toast.success(
      res.data.items.length > 0
        ? `${res.data.items.length} ${res.data.items.length === 1 ? "Vertrauenselement" : "Vertrauenselemente"} gespeichert.`
        : "Vertrauenselemente geleert.",
    );
  }

  return (
    <section aria-label="Vertrauenselemente" className={cardClass}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-sbkm-navy/8 px-4 py-3.5 dark:border-white/8 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <BadgeCheck className="size-4 shrink-0 text-sbkm-mint" aria-hidden />
          <h2 className="text-sm font-semibold tracking-tight text-sbkm-navy dark:text-white">Vertrauenselemente</h2>
          <span className="text-xs text-sbkm-ink-600 dark:text-white/60">
            {count === 0 ? "keine" : `${count} von höchstens ${TRUST_ELEMENTS_MAX}`}
          </span>
        </div>
      </header>
      <div className="grid gap-3 px-4 py-4 sm:px-5">
        <p className="text-xs leading-relaxed text-sbkm-ink-600 dark:text-white/60">
          Die Leiste direkt nach dem Hero, ein Stichpunkt pro Zeile (Festpreis, Jahre am Markt, Bewertungen, Zertifikate). Jeder Text bekommt dort den
          Platzhalter [VERTRAUENSELEMENTE] und keinen eigenen Abschnitt dafür. Auf der Startseite stehen diese Stichpunkte an seiner Stelle, in der
          Vorschau und im Export; auf allen anderen Seiten bleibt der Platzhalter für das Web-Team.
        </p>
        {error ? (
          <p role="alert" className="rounded-dt border border-red-300/70 bg-red-50 px-3 py-2 text-xs text-red-900 dark:border-red-400/30 dark:bg-red-500/10 dark:text-red-100">
            {error}
          </p>
        ) : null}
        {state && !state.available && state.message ? (
          <p role="status" className="rounded-dt border border-orange-300/70 bg-orange-50 px-3 py-2 text-xs text-orange-900 dark:border-orange-400/30 dark:bg-orange-500/10 dark:text-orange-100">
            {state.message}
          </p>
        ) : null}
        <DtTextarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={PLACEHOLDER}
          maxLength={TRUST_ELEMENTS_TEXT_MAX}
          disabled={disabled}
          className="min-h-[96px]"
          aria-label="Vertrauenselemente, ein Stichpunkt pro Zeile"
        />
        <div className="flex flex-wrap items-center gap-2">
          <DtPillButton type="button" size="sm" disabled={!dirty || tooMany || disabled} onClick={() => void save()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Save className="size-3.5" aria-hidden />}
            Speichern
          </DtPillButton>
          {tooMany ? (
            <span className="text-xs text-orange-800 dark:text-orange-200">Höchstens {TRUST_ELEMENTS_MAX} Stichpunkte.</span>
          ) : !props.settingsConfirmed ? (
            <span className="text-xs text-sbkm-ink-600 dark:text-white/55">Erst die Einstellungen für Texte bestätigen.</span>
          ) : null}
        </div>
      </div>
    </section>
  );
}
