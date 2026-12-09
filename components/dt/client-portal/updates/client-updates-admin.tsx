"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Eye, EyeOff, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  createClientUpdateAction,
  deleteClientUpdateAction,
  setClientUpdateVisibleAction,
  updateClientUpdateAction,
  type ClientUpdateActionResult,
} from "@/app/dashboard/kundenbereich/updates-actions";
import { cn } from "@/components/dt/cn";
import { cpButtonPrimary, cpButtonSecondary, cpPill } from "@/components/dt/client-portal/styles";
import {
  CLIENT_FEED_SIZE,
  CLIENT_MILESTONE_DAYS,
  CLIENT_UPDATE_SOURCE_LABELS,
  CLIENT_UPDATE_TEXT_MAX,
  CLIENT_UPDATE_TITLE_MAX,
  clientUpdateInputFromUpdate,
  clientUpdateInputSchema,
  emptyClientUpdateInput,
  type ClientUpdate,
  type ClientUpdateInput,
} from "@/lib/dt/client-portal/updates";

export type ClientUpdateAdminRow = {
  update: ClientUpdate;
  /** "09.12.2026" (formatted on the server). */
  dateText: string;
  /** One of the entries in "Was wir zuletzt für Sie gemacht haben" right now. */
  inFeed: boolean;
  /** The green "Meilenstein erreicht" card right now. */
  shownAsMilestone: boolean;
};

const labelClass = "text-xs font-semibold text-sbkm-navy";
const hintClass = "text-xs text-sbkm-ink-600";
const inputClass =
  "h-11 w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 text-sm text-sbkm-navy focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20";
const textareaClass =
  "min-h-20 w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 py-2 text-sm text-sbkm-navy focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20";
const smallButton =
  "inline-flex min-h-11 items-center gap-1.5 rounded-[12px] px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B36B00] disabled:opacity-50";
const subheading = "text-xs font-bold uppercase tracking-[0.12em] text-[#7A4600]";
const badge = cn(cpPill, "px-2 py-0.5");

const INITIALLY_SHOWN = 15;

/** Admin: entries of "Was wir zuletzt für Sie gemacht haben" and milestones, by hand. */
export function ClientUpdatesAdmin({
  organisationId,
  today,
  rows,
  total,
}: {
  organisationId: string;
  today: string;
  rows: ClientUpdateAdminRow[];
  /** All entries of the organisation (the list holds at most the newest 500). */
  total: number;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const shown = showAll ? rows : rows.slice(0, INITIALLY_SHOWN);

  function run(key: string, action: () => Promise<ClientUpdateActionResult>, onSuccess?: () => void) {
    if (busy) return;
    setBusy(key);
    startTransition(async () => {
      const result = await action();
      setBusy(null);
      if (!result.ok) {
        toast.error(
          result.message,
          result.conflict ? { action: { label: "Neu laden", onClick: () => router.refresh() } } : undefined,
        );
        return;
      }
      toast.success(result.message);
      onSuccess?.();
      router.refresh();
    });
  }

  return (
    <div className="grid gap-4">
      <p className={hintClass}>
        Der Kunde sieht die {CLIENT_FEED_SIZE} neuesten sichtbaren Einträge bis heute. Der neueste Meilenstein der letzten{" "}
        {CLIENT_MILESTONE_DAYS} Tage steht zusätzlich als grüne Karte „Meilenstein erreicht“ auf der Übersicht.
      </p>

      <div className="grid gap-2">
        <h4 className={subheading}>Neuer Eintrag</h4>
        {showCreate ? (
          <UpdateForm
            idPrefix={`update-new-${organisationId}`}
            initial={emptyClientUpdateInput(today)}
            submitLabel="Eintrag anlegen"
            pending={busy === "create"}
            disabled={busy !== null}
            onCancel={() => setShowCreate(false)}
            onSubmit={(input) =>
              run("create", () => createClientUpdateAction({ organisationId, update: input }), () => setShowCreate(false))
            }
          />
        ) : (
          <div>
            <button type="button" className={cpButtonSecondary} onClick={() => setShowCreate(true)}>
              <Plus className="size-4" aria-hidden />
              Eintrag von Hand
            </button>
          </div>
        )}
      </div>

      <div className="grid gap-2">
        <h4 className={subheading}>Alle Einträge ({total})</h4>
        {rows.length === 0 ? (
          <p className="text-sm text-sbkm-ink-600">
            Noch keine Einträge. Legen Sie einen von Hand an oder importieren Sie unten den Ticket-Export.
          </p>
        ) : (
          <ul className="grid gap-2">
            {shown.map((row) => {
              const { update } = row;
              const editing = editingId === update.id;
              return (
                <li
                  key={update.id}
                  className={cn(
                    "rounded-[12px] border border-sbkm-ink-200 p-3",
                    update.visible ? "bg-white" : "bg-sbkm-ink-50",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold tabular-nums text-sbkm-ink-600">{row.dateText}</span>
                    {row.shownAsMilestone ? (
                      <span className={cn(badge, "bg-sbkm-mint-100 text-[#0F7A57]")}>Meilenstein · auf der Übersicht</span>
                    ) : update.isMilestone ? (
                      <span className={cn(badge, "bg-sbkm-mint-50 text-[#0F7A57]")}>Meilenstein</span>
                    ) : null}
                    {row.inFeed ? <span className={cn(badge, "bg-sbkm-navy text-white")}>im Feed sichtbar</span> : null}
                    {!update.visible ? (
                      <span className={cn(badge, "bg-[#FFEFD0] text-[#7A4600]")}>ausgeblendet</span>
                    ) : null}
                    {update.happenedOn > today ? (
                      <span className={cn(badge, "bg-sbkm-ink-100 text-sbkm-ink-700")}>erscheint am {row.dateText}</span>
                    ) : null}
                    <span className={hintClass}>
                      {update.externalRef
                        ? `${CLIENT_UPDATE_SOURCE_LABELS[update.source]} · Ticket ${update.externalRef}`
                        : CLIENT_UPDATE_SOURCE_LABELS[update.source]}
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-semibold">{update.title}</p>
                  {update.text ? <p className={cn(hintClass, "line-clamp-3 whitespace-pre-line")}>{update.text}</p> : null}
                  <div className="mt-1 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={cn(smallButton, "border border-sbkm-ink-200 bg-white hover:bg-sbkm-ink-100")}
                      disabled={busy !== null}
                      aria-expanded={editing}
                      onClick={() => setEditingId(editing ? null : update.id)}
                    >
                      <Pencil className="size-4" aria-hidden />
                      Bearbeiten
                    </button>
                    <button
                      type="button"
                      className={cn(smallButton, "border border-sbkm-ink-200 bg-white hover:bg-sbkm-ink-100")}
                      disabled={busy !== null}
                      onClick={() =>
                        run(`visible:${update.id}`, () =>
                          setClientUpdateVisibleAction({ organisationId, updateId: update.id, visible: !update.visible }),
                        )
                      }
                    >
                      {busy === `visible:${update.id}` ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : update.visible ? (
                        <EyeOff className="size-4" aria-hidden />
                      ) : (
                        <Eye className="size-4" aria-hidden />
                      )}
                      {update.visible ? "Ausblenden" : "Einblenden"}
                    </button>
                    <button
                      type="button"
                      className={cn(smallButton, "text-red-700 hover:bg-red-50")}
                      disabled={busy !== null}
                      onClick={() => {
                        const extra = update.externalRef
                          ? "\n\nEin späterer Import legt das Ticket dann wieder an. Zum Verbergen lieber „Ausblenden“."
                          : "";
                        if (!window.confirm(`„${update.title}“ wirklich löschen?${extra}`)) return;
                        run(`delete:${update.id}`, () => deleteClientUpdateAction({ organisationId, updateId: update.id }));
                      }}
                    >
                      {busy === `delete:${update.id}` ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <Trash2 className="size-4" aria-hidden />
                      )}
                      Löschen
                    </button>
                  </div>
                  {editing ? (
                    <UpdateForm
                      idPrefix={`update-${update.id}`}
                      initial={clientUpdateInputFromUpdate(update)}
                      submitLabel="Speichern"
                      pending={busy === `update:${update.id}`}
                      disabled={busy !== null}
                      onCancel={() => setEditingId(null)}
                      onSubmit={(input) =>
                        run(
                          `update:${update.id}`,
                          () =>
                            updateClientUpdateAction({
                              organisationId,
                              updateId: update.id,
                              update: input,
                              loadedUpdatedAt: update.updatedAt,
                            }),
                          () => setEditingId(null),
                        )
                      }
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {rows.length > INITIALLY_SHOWN ? (
          <div>
            <button type="button" className={cpButtonSecondary} onClick={() => setShowAll((value) => !value)}>
              {showAll ? "Weniger zeigen" : `Alle ${rows.length} zeigen`}
            </button>
          </div>
        ) : null}
        {total > rows.length ? (
          <p className={hintClass}>Angezeigt werden die neuesten {rows.length} von {total} Einträgen.</p>
        ) : null}
      </div>
    </div>
  );
}

function UpdateForm({
  idPrefix,
  initial,
  submitLabel,
  pending,
  disabled,
  onSubmit,
  onCancel,
}: {
  idPrefix: string;
  initial: ClientUpdateInput;
  submitLabel: string;
  pending: boolean;
  disabled: boolean;
  onSubmit: (input: ClientUpdateInput) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<ClientUpdateInput>(initial);
  const [error, setError] = useState<string | null>(null);

  function set<K extends keyof ClientUpdateInput>(key: K, value: ClientUpdateInput[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setError(null);
  }

  return (
    <form
      className="mt-3 grid gap-3 rounded-[12px] bg-sbkm-ink-50 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = clientUpdateInputSchema.safeParse(form);
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? "Bitte die Eingaben prüfen.");
          return;
        }
        onSubmit(parsed.data);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <label className="grid gap-1">
          <span className={labelClass}>Datum</span>
          <input
            id={`${idPrefix}-date`}
            type="date"
            className={inputClass}
            value={form.happenedOn}
            required
            onChange={(event) => set("happenedOn", event.target.value)}
          />
        </label>
        <label className="grid gap-1">
          <span className={labelClass}>Titel</span>
          <input
            className={inputClass}
            value={form.title}
            maxLength={CLIENT_UPDATE_TITLE_MAX}
            required
            placeholder="Kontaktformular repariert"
            onChange={(event) => set("title", event.target.value)}
          />
        </label>
      </div>
      <label className="grid gap-1">
        <span className={labelClass}>Text (optional)</span>
        <textarea
          className={textareaClass}
          value={form.text}
          maxLength={CLIENT_UPDATE_TEXT_MAX}
          placeholder="Ein, zwei Sätze, was das für den Kunden bedeutet."
          onChange={(event) => set("text", event.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
          <input
            type="checkbox"
            className="size-5 shrink-0 accent-sbkm-navy"
            checked={form.isMilestone}
            onChange={(event) => set("isMilestone", event.target.checked)}
          />
          Meilenstein
          <span className="font-normal text-sbkm-ink-600">({CLIENT_MILESTONE_DAYS} Tage als grüne Karte)</span>
        </label>
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
          <input
            type="checkbox"
            className="size-5 shrink-0 accent-sbkm-navy"
            checked={form.visible}
            onChange={(event) => set("visible", event.target.checked)}
          />
          Für den Kunden sichtbar
        </label>
      </div>
      {error ? (
        <p className="rounded-[8px] bg-red-50 px-2 py-1 text-sm text-red-800" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={cn(cpButtonPrimary, "disabled:opacity-50")} disabled={disabled}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
          {submitLabel}
        </button>
        <button type="button" className={cpButtonSecondary} onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}
