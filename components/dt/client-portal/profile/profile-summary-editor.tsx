"use client";

import { useId, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, RotateCw, Save, Send, Sparkles, Trash2 } from "lucide-react";

import { publishProfileAction, saveProfileDraftAction } from "@/app/dashboard/kundenbereich/profile-actions";
import { cn } from "@/components/dt/cn";
import { cpButtonPrimary, cpButtonSecondary, cpMuted, cpPill } from "@/components/dt/client-portal/styles";
import {
  ANBIETER_PROFILE_SECTIONS,
  ANBIETER_SECTION_TEXT_MAX,
  CLIENT_PROFILE_KIND_LABELS,
  ZIELKUNDEN_FIELD_LABELS,
  ZIELKUNDEN_FIELD_MAX,
  ZIELKUNDEN_MAX_CARDS,
  type AnbieterProfileSection,
  type AnbieterProfileSectionKey,
  type ClientProfileKind,
  type ClientProfileSummaryItems,
  type ZielkundenCard,
} from "@/lib/dt/client-portal/profile";

const fieldClass =
  "w-full min-w-0 rounded-[10px] border border-sbkm-ink-200 bg-white px-3 py-2 text-sm leading-relaxed text-sbkm-navy placeholder:text-sbkm-ink-400 focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20 disabled:bg-sbkm-ink-50";
const labelClass = "text-xs font-semibold text-sbkm-ink-700";

export type ProfileSummaryEditorMeta = {
  generatedText: string | null;
  sourcesText: string | null;
  publishedText: string | null;
  /** The stored draft is not what the client sees (or nothing is released yet). */
  draftDiffers: boolean;
  counts: { total: number; confirmed: number; proposed: number };
};

type SectionDraft = { key: AnbieterProfileSectionKey; title: string; hint: string; text: string };
type CardDraft = Omit<ZielkundenCard, "agent_id"> & { uid: string; agent_id: string };
type Drafts = { sections: SectionDraft[]; cards: CardDraft[] };
type Feedback = { tone: "success" | "error"; text: string; conflict?: boolean } | null;

const CARD_TEXT_FIELDS = ["trigger", "fears", "proof"] as const;

function draftsFrom(kind: ClientProfileKind, items: ClientProfileSummaryItems): Drafts {
  if (kind === "anbieter") {
    const byKey = new Map((items as AnbieterProfileSection[]).map((section) => [section.key, section.text]));
    return {
      sections: ANBIETER_PROFILE_SECTIONS.map((section) => ({
        key: section.key,
        title: section.title,
        hint: section.hint,
        text: byKey.get(section.key) ?? "",
      })),
      cards: [],
    };
  }
  return {
    sections: [],
    cards: (items as ZielkundenCard[]).map((card) => ({ ...card, uid: card.key, agent_id: card.agent_id ?? "" })),
  };
}

/** What the server actions get; they normalise again (empty sections and cards drop out). */
function payloadFrom(kind: ClientProfileKind, drafts: Drafts) {
  if (kind === "anbieter") {
    return drafts.sections
      .filter((section) => section.text.trim())
      .map(({ key, title, text }) => ({ key, title, text }));
  }
  return drafts.cards
    .filter((card) => card.name.trim())
    .map((card) => ({
      key: card.key,
      initials: card.initials,
      name: card.name,
      who: card.who,
      trigger: card.trigger,
      fears: card.fears,
      proof: card.proof,
      question: card.question,
      ...(card.agent_id ? { agent_id: card.agent_id } : {}),
    }));
}

/**
 * Admin editor for one summary (Anbieterprofil or Zielkunden): erstellen (Claude) → Entwurf
 * bearbeiten → „Für Kunden freigeben". Every save names the `updated_at` it was loaded with; on
 * a conflict the admin reloads instead of overwriting a colleague's change.
 */
export function ProfileSummaryEditor({
  organisationId,
  kind,
  items,
  updatedAt,
  meta,
  agents,
}: {
  organisationId: string;
  kind: ClientProfileKind;
  /** Draft, else the released version, else empty. */
  items: ClientProfileSummaryItems;
  /** `updated_at` of the stored row; null when nothing was created yet. */
  updatedAt: string | null;
  meta: ProfileSummaryEditorMeta;
  agents: { id: string; name: string }[];
}) {
  const router = useRouter();
  const id = useId();
  const [drafts, setDrafts] = useState(() => draftsFrom(kind, items));
  // A refresh after saving, creating or releasing brings a new row: take it over, keep the feedback.
  const [loadedAt, setLoadedAt] = useState(updatedAt);
  if (loadedAt !== updatedAt) {
    setLoadedAt(updatedAt);
    setDrafts(draftsFrom(kind, items));
  }
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [busy, setBusy] = useState<"generate" | "save" | "publish" | null>(null);
  const [, startTransition] = useTransition();
  const newCards = useRef(0);

  const payload = useMemo(() => payloadFrom(kind, drafts), [kind, drafts]);
  const loadedPayload = useMemo(() => JSON.stringify(payloadFrom(kind, draftsFrom(kind, items))), [kind, items]);
  const dirty = JSON.stringify(payload) !== loadedPayload;
  const hasRow = Boolean(updatedAt);
  const label = CLIENT_PROFILE_KIND_LABELS[kind];
  const generateLabel = kind === "anbieter" ? "Anbieterprofil erstellen" : "Zielkunden erstellen";
  const canPublish = hasRow && payload.length > 0 && (dirty || meta.draftDiffers);

  function run(what: NonNullable<typeof busy>, task: () => Promise<{ ok: boolean; message: string; conflict?: boolean }>) {
    setFeedback(null);
    setBusy(what);
    startTransition(async () => {
      try {
        const result = await task();
        setFeedback({ tone: result.ok ? "success" : "error", text: result.message, conflict: result.conflict });
        if (result.ok) router.refresh();
      } catch (err) {
        setFeedback({ tone: "error", text: err instanceof Error ? err.message : "Unbekannter Fehler." });
      } finally {
        setBusy(null);
      }
    });
  }

  function generate() {
    if (busy) return;
    if (hasRow) {
      const warning = dirty
        ? "Der Entwurf wird durch einen neuen ersetzt; Ihre ungespeicherten Änderungen gehen verloren. Fortfahren?"
        : "Der Entwurf wird durch einen neuen ersetzt. Was der Kunde sieht, ändert sich erst mit der Freigabe. Fortfahren?";
      if (!window.confirm(warning)) return;
    }
    run("generate", async () => {
      const res = await fetch("/api/dt/client-portal/profile-summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organisationId, kind, loadedUpdatedAt: updatedAt }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; conflict?: boolean } | null;
      if (!body || typeof body.message !== "string") {
        return { ok: false, message: `Erstellen fehlgeschlagen (HTTP ${res.status}).` };
      }
      return { ok: Boolean(body.ok), message: body.message, conflict: body.conflict };
    });
  }

  function save() {
    if (busy || !updatedAt) return;
    run("save", () => saveProfileDraftAction({ organisationId, kind, items: payload, loadedUpdatedAt: updatedAt }));
  }

  function publish() {
    if (busy || !updatedAt) return;
    if (!window.confirm(`${label} in dieser Fassung für den Kunden freigeben?`)) return;
    run("publish", () => publishProfileAction({ organisationId, kind, items: payload, loadedUpdatedAt: updatedAt }));
  }

  function patchSection(key: AnbieterProfileSectionKey, text: string) {
    setDrafts((prev) => ({ ...prev, sections: prev.sections.map((section) => (section.key === key ? { ...section, text } : section)) }));
  }

  function patchCard(uid: string, field: keyof CardDraft, value: string) {
    setDrafts((prev) => ({
      ...prev,
      cards: prev.cards.map((card) =>
        card.uid === uid
          ? // A new name gets new initials (made on the server).
            { ...card, [field]: value, ...(field === "name" ? { initials: "" } : {}) }
          : card,
      ),
    }));
  }

  function addCard() {
    newCards.current += 1;
    const uid = `neu-${newCards.current}`;
    setDrafts((prev) => ({
      ...prev,
      cards: [
        ...prev.cards,
        { uid, key: "", initials: "", name: "", who: "", trigger: "", fears: "", proof: "", question: "", agent_id: "" },
      ],
    }));
  }

  function removeCard(uid: string) {
    setDrafts((prev) => ({ ...prev, cards: prev.cards.filter((card) => card.uid !== uid) }));
  }

  const { counts } = meta;
  const status = !meta.publishedText
    ? { text: "Noch nicht freigegeben", className: "bg-white text-[#7A4600] ring-1 ring-inset ring-[#F0DDB5]" }
    : dirty || meta.draftDiffers
      ? { text: "Entwurf weicht von der Freigabe ab", className: "bg-[#FFF8E8] text-[#7A4600] ring-1 ring-inset ring-[#F0DDB5]" }
      : { text: "Freigegeben", className: "bg-sbkm-mint-50 text-[#0F7A57] ring-1 ring-inset ring-sbkm-mint-300" };

  return (
    <section aria-labelledby={`${id}-title`} className="grid gap-3 rounded-[12px] border border-sbkm-ink-200 p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 id={`${id}-title`} className="text-sm font-bold">
            {label}
          </h4>
          <p className={cn("mt-0.5 text-xs", cpMuted)}>
            {counts.total > 0
              ? `Bestätigt: ${counts.confirmed} von ${counts.total} · Offene Vorschläge: ${counts.proposed}`
              : "Für den Kunden ist noch nichts freigegeben."}
          </p>
        </div>
        <span className={cn(cpPill, status.className)}>{status.text}</span>
      </div>

      {meta.generatedText || meta.sourcesText || meta.publishedText ? (
        <ul className={cn("grid gap-0.5 text-xs", cpMuted)}>
          {meta.generatedText ? <li>{meta.generatedText}</li> : null}
          {meta.sourcesText ? <li>Quellen der letzten Erstellung: {meta.sourcesText}</li> : null}
          {meta.publishedText ? <li>{meta.publishedText}</li> : null}
        </ul>
      ) : null}

      {!hasRow ? (
        <p className={cn("text-sm", cpMuted)}>
          Noch kein Entwurf. „{generateLabel}“ liest Workshop-Auswertung, Fragebogen, Transkripte und Agenten und schreibt
          einen Entwurf, den Sie hier prüfen und anpassen. Der Kunde sieht ihn erst nach der Freigabe.
        </p>
      ) : kind === "anbieter" ? (
        <div className="grid gap-3 md:grid-cols-2">
          {drafts.sections.map((section) => (
            <div key={section.key} className="grid content-start gap-1">
              <label htmlFor={`${id}-${section.key}`} className={labelClass}>
                {section.title}
              </label>
              <textarea
                id={`${id}-${section.key}`}
                value={section.text}
                onChange={(event) => patchSection(section.key, event.target.value)}
                placeholder={`${section.hint} Leer lassen, wenn die Quellen nichts dazu sagen.`}
                maxLength={ANBIETER_SECTION_TEXT_MAX}
                rows={4}
                disabled={Boolean(busy)}
                className={cn(fieldClass, "resize-y")}
              />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid gap-3">
          {drafts.cards.length === 0 ? (
            <p className={cn("text-sm", cpMuted)}>Keine Zielgruppe im Entwurf.</p>
          ) : null}
          {drafts.cards.map((card, index) => (
            <fieldset key={card.uid} className="grid gap-2 rounded-[10px] border border-sbkm-ink-200 bg-sbkm-ink-50 p-3">
              <legend className="sr-only">Zielgruppe {index + 1}</legend>
              <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                <div className="grid gap-1">
                  <label htmlFor={`${id}-${card.uid}-name`} className={labelClass}>
                    {ZIELKUNDEN_FIELD_LABELS.name}
                  </label>
                  <input
                    id={`${id}-${card.uid}-name`}
                    value={card.name}
                    onChange={(event) => patchCard(card.uid, "name", event.target.value)}
                    maxLength={ZIELKUNDEN_FIELD_MAX.name}
                    disabled={Boolean(busy)}
                    className={fieldClass}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => removeCard(card.uid)}
                  disabled={Boolean(busy)}
                  className={cn(cpButtonSecondary, "disabled:opacity-50")}
                  aria-label={`Zielgruppe ${card.name || index + 1} entfernen`}
                >
                  <Trash2 className="size-4" aria-hidden />
                  Entfernen
                </button>
              </div>
              <div className="grid gap-1">
                <label htmlFor={`${id}-${card.uid}-who`} className={labelClass}>
                  {ZIELKUNDEN_FIELD_LABELS.who}
                </label>
                <input
                  id={`${id}-${card.uid}-who`}
                  value={card.who}
                  onChange={(event) => patchCard(card.uid, "who", event.target.value)}
                  maxLength={ZIELKUNDEN_FIELD_MAX.who}
                  disabled={Boolean(busy)}
                  className={fieldClass}
                />
              </div>
              <div className="grid gap-2 md:grid-cols-3">
                {CARD_TEXT_FIELDS.map((field) => (
                  <div key={field} className="grid content-start gap-1">
                    <label htmlFor={`${id}-${card.uid}-${field}`} className={labelClass}>
                      {ZIELKUNDEN_FIELD_LABELS[field]}
                    </label>
                    <textarea
                      id={`${id}-${card.uid}-${field}`}
                      value={card[field]}
                      onChange={(event) => patchCard(card.uid, field, event.target.value)}
                      maxLength={ZIELKUNDEN_FIELD_MAX[field]}
                      rows={4}
                      disabled={Boolean(busy)}
                      className={cn(fieldClass, "resize-y")}
                    />
                  </div>
                ))}
              </div>
              <div className="grid gap-2 sm:grid-cols-[2fr_1fr]">
                <div className="grid gap-1">
                  <label htmlFor={`${id}-${card.uid}-question`} className={labelClass}>
                    {ZIELKUNDEN_FIELD_LABELS.question} (ohne Anführungszeichen)
                  </label>
                  <input
                    id={`${id}-${card.uid}-question`}
                    value={card.question}
                    onChange={(event) => patchCard(card.uid, "question", event.target.value)}
                    maxLength={ZIELKUNDEN_FIELD_MAX.question}
                    disabled={Boolean(busy)}
                    className={fieldClass}
                  />
                </div>
                <div className="grid gap-1">
                  <label htmlFor={`${id}-${card.uid}-agent`} className={labelClass}>
                    Agent (Vorschläge → Agent-Anfragen)
                  </label>
                  <select
                    id={`${id}-${card.uid}-agent`}
                    value={card.agent_id}
                    onChange={(event) => patchCard(card.uid, "agent_id", event.target.value)}
                    disabled={Boolean(busy)}
                    className={fieldClass}
                  >
                    <option value="">Kein Agent</option>
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name}
                      </option>
                    ))}
                    {card.agent_id && !agents.some((agent) => agent.id === card.agent_id) ? (
                      <option value={card.agent_id}>Unbekannter Agent</option>
                    ) : null}
                  </select>
                </div>
              </div>
            </fieldset>
          ))}
          {drafts.cards.length < ZIELKUNDEN_MAX_CARDS ? (
            <button type="button" onClick={addCard} disabled={Boolean(busy)} className={cn(cpButtonSecondary, "w-fit disabled:opacity-50")}>
              <Plus className="size-4" aria-hidden />
              Zielgruppe hinzufügen
            </button>
          ) : null}
          <p className={cn("text-xs", cpMuted)}>
            Eine Zielgruppe braucht einen Namen und mindestens eines von Wer, Auslöser, Sorgen oder Was sie überzeugt; sonst
            fällt sie beim Speichern weg. Höchstens {ZIELKUNDEN_MAX_CARDS}.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={generate} disabled={Boolean(busy)} className={cn(cpButtonSecondary, "disabled:opacity-50")}>
          {busy === "generate" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
          {generateLabel}
        </button>
        {hasRow ? (
          <>
            <button
              type="button"
              onClick={save}
              disabled={Boolean(busy) || !dirty}
              className={cn(cpButtonSecondary, "disabled:opacity-50")}
            >
              {busy === "save" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
              Entwurf speichern
            </button>
            <button
              type="button"
              onClick={publish}
              disabled={Boolean(busy) || !canPublish}
              className={cn(cpButtonPrimary, "disabled:opacity-50")}
            >
              {busy === "publish" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
              Für Kunden freigeben
            </button>
          </>
        ) : null}
        {dirty && !busy ? <span className={cn("text-xs", cpMuted)}>Ungespeicherte Änderungen</span> : null}
      </div>

      <div aria-live="polite" className="text-sm">
        {busy === "generate" ? (
          <p className={cpMuted}>Claude liest Workshop, Fragebogen, Transkripte und Agenten. Das dauert bis zu drei Minuten.</p>
        ) : feedback ? (
          <div
            role={feedback.tone === "error" ? "alert" : undefined}
            className={cn(
              "flex flex-wrap items-center gap-2 rounded-[10px] px-3 py-2",
              feedback.tone === "success" ? "bg-sbkm-mint-50 text-[#0F7A57]" : "bg-red-50 text-red-800",
            )}
          >
            <span>{feedback.text}</span>
            {feedback.conflict ? (
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  router.refresh();
                }}
                className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
              >
                <RotateCw className="size-3.5" aria-hidden />
                Neu laden
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
