"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  clearClientEventRescheduleAction,
  createClientEventAction,
  deleteClientEventAction,
  updateClientEventAction,
  type ClientEventActionResult,
} from "@/app/dashboard/kundenbereich/events-actions";
import { cn } from "@/components/dt/cn";
import { cpButtonPrimary, cpButtonSecondary, cpPill } from "@/components/dt/client-portal/styles";
import {
  approxLabelVisibilityText,
  CLIENT_EVENT_MAX_MINUTES,
  CLIENT_EVENTS_SHOWN,
  clampEventMinutes,
  clientEventInputFromEvent,
  clientEventInputSchema,
  clientEventMetaText,
  emptyClientEventInput,
  type ClientEvent,
  type ClientEventInput,
} from "@/lib/dt/client-portal/events";

export type ClientEventAdminRow = {
  event: ClientEvent;
  /** "Donnerstag, 17. Dezember 2026 · 10:00 Uhr" or "ca. März 2027" (computed on the server). */
  whenText: string;
  metaText: string | null;
  rescheduleRequestedText: string | null;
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

const FORMAT_SUGGESTIONS = ["Videocall", "vor Ort bei Ihnen", "bei uns im Büro", "Telefon"];

/** Admin: appointments for this client (add, edit, delete) and the client's requests to move one. */
export function ClientEventsAdmin({
  organisationId,
  portalEnabled,
  projectLeadEmail,
  upcoming,
  past,
}: {
  organisationId: string;
  portalEnabled: boolean;
  projectLeadEmail: string;
  upcoming: ClientEventAdminRow[];
  past: ClientEventAdminRow[];
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const requests = upcoming.filter((row) => row.event.rescheduleNote);

  function run(key: string, action: () => Promise<ClientEventActionResult>, onSuccess?: () => void) {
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

  function remove(row: ClientEventAdminRow) {
    if (!window.confirm(`„${row.event.title}“ wirklich löschen?`)) return;
    run(`delete:${row.event.id}`, () => deleteClientEventAction({ organisationId, eventId: row.event.id }));
  }

  function editForm(row: ClientEventAdminRow) {
    const { event } = row;
    return (
      <EventForm
        idPrefix={`event-${event.id}`}
        initial={clientEventInputFromEvent(event)}
        submitLabel="Speichern"
        pending={busy === `update:${event.id}`}
        disabled={busy !== null}
        hint={event.rescheduleNote ? "Wenn Sie Datum oder Uhrzeit ändern, ist die Anfrage des Kunden erledigt." : null}
        onCancel={() => setEditingId(null)}
        onSubmit={(input) =>
          run(
            `update:${event.id}`,
            () =>
              updateClientEventAction({
                organisationId,
                eventId: event.id,
                event: input,
                loadedUpdatedAt: event.updatedAt,
              }),
            () => setEditingId(null),
          )
        }
      />
    );
  }

  function rowButtons(row: ClientEventAdminRow) {
    const editing = editingId === row.event.id;
    return (
      <div className="mt-1 flex flex-wrap gap-2">
        <button
          type="button"
          className={cn(smallButton, "border border-sbkm-ink-200 bg-white hover:bg-sbkm-ink-100")}
          disabled={busy !== null}
          aria-expanded={editing}
          onClick={() => setEditingId(editing ? null : row.event.id)}
        >
          <Pencil className="size-4" aria-hidden />
          Bearbeiten
        </button>
        <button
          type="button"
          className={cn(smallButton, "text-red-700 hover:bg-red-50")}
          disabled={busy !== null}
          onClick={() => remove(row)}
        >
          {busy === `delete:${row.event.id}` ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Trash2 className="size-4" aria-hidden />
          )}
          Löschen
        </button>
      </div>
    );
  }

  function eventSummary(row: ClientEventAdminRow) {
    const { event } = row;
    return (
      <div className="grid min-w-0 gap-0.5">
        <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-sbkm-ink-600">
          {row.whenText}
          {event.startsAt ? null : <span className={cn(cpPill, "bg-sbkm-ink-100 px-2 py-0.5 text-sbkm-ink-700")}>ungefähr</span>}
        </p>
        <p className="text-sm font-semibold">{event.title}</p>
        {event.description ? <p className={cn(hintClass, "whitespace-pre-line")}>{event.description}</p> : null}
        {row.metaText ? <p className={hintClass}>{row.metaText}</p> : null}
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      <div className="grid gap-1 text-xs text-sbkm-ink-600">
        {!portalEnabled ? (
          <p className="text-[#7A4600]">
            Der Kundenbereich ist für den Kunden noch ausgeblendet. Termine können Sie trotzdem schon eintragen.
          </p>
        ) : null}
        <p>
          Der Kunde sieht die nächsten {CLIENT_EVENTS_SHOWN} Termine: genaue zuerst, dann ungefähre („ca. März 2027“).
          Beim ersten genauen Termin kann er „In Kalender eintragen“ und „Verschieben“.{" "}
          {projectLeadEmail
            ? `Verschiebungswünsche gehen per E-Mail an ${projectLeadEmail}.`
            : "Keine Projektleitung mit E-Mail eingetragen: Verschiebungswünsche gehen an die allgemeine Benachrichtigungsliste (SURVEY_NOTIFICATIONS_TO)."}
        </p>
      </div>

      {requests.length > 0 ? (
        <div className="grid gap-2 rounded-[12px] bg-[#FFF8E8] p-3 ring-1 ring-inset ring-[#F0DDB5]">
          <h4 className={subheading}>Verschiebung angefragt ({requests.length})</h4>
          <ul className="grid gap-2">
            {requests.map((row) => (
              <li key={row.event.id} className="grid gap-2 rounded-[12px] bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{row.event.title}</p>
                    <p className={hintClass}>Bisher: {row.whenText}</p>
                    <p className="mt-1 whitespace-pre-line text-sm">„{row.event.rescheduleNote}“</p>
                    <p className={hintClass}>Angefragt {row.rescheduleRequestedText ?? ""}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={cn(cpButtonPrimary, "disabled:opacity-50")}
                      disabled={busy !== null}
                      onClick={() => setEditingId(row.event.id)}
                    >
                      <Pencil className="size-4" aria-hidden />
                      Neuen Termin eintragen
                    </button>
                    <button
                      type="button"
                      className={cn(cpButtonSecondary, "disabled:opacity-50")}
                      disabled={busy !== null}
                      title="Zum Beispiel, wenn der Termin am Telefon geklärt wurde und bleibt"
                      onClick={() =>
                        run(`clear:${row.event.id}`, () =>
                          clearClientEventRescheduleAction({
                            organisationId,
                            eventId: row.event.id,
                            loadedUpdatedAt: row.event.updatedAt,
                          }),
                        )
                      }
                    >
                      {busy === `clear:${row.event.id}` ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <Check className="size-4" aria-hidden />
                      )}
                      Anfrage erledigt
                    </button>
                  </div>
                </div>
                {editingId === row.event.id ? editForm(row) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-2">
        <h4 className={subheading}>Anstehend ({upcoming.length})</h4>
        {upcoming.length === 0 ? (
          <p className="text-sm text-sbkm-ink-600">
            Keine anstehenden Termine. Die Karte „Ihre nächsten Termine“ ist für den Kunden ausgeblendet.
          </p>
        ) : (
          <ol className="grid gap-2">
            {upcoming.map((row, index) => (
              <li key={row.event.id} className="rounded-[12px] border border-sbkm-ink-200 bg-white p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {index < CLIENT_EVENTS_SHOWN ? (
                    <span className={cn(cpPill, "bg-sbkm-navy px-2 py-0.5 text-white")}>beim Kunden sichtbar</span>
                  ) : (
                    <span className={cn(cpPill, "bg-sbkm-ink-100 px-2 py-0.5 text-sbkm-ink-700")}>
                      erscheint, wenn ein früherer vorbei ist
                    </span>
                  )}
                  {row.event.rescheduleNote ? (
                    <span className={cn(cpPill, "bg-[#B36B00] px-2 py-0.5 text-white")}>Verschiebung angefragt</span>
                  ) : null}
                </div>
                <div className="mt-2">{eventSummary(row)}</div>
                {rowButtons(row)}
                {/* With an open request the form opens in the request box above. */}
                {editingId === row.event.id && !row.event.rescheduleNote ? editForm(row) : null}
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="grid gap-2">
        <h4 className={subheading}>Neuer Termin</h4>
        {showCreate ? (
          <EventForm
            idPrefix={`event-new-${organisationId}`}
            initial={emptyClientEventInput()}
            submitLabel="Termin anlegen"
            pending={busy === "create"}
            disabled={busy !== null}
            hint={null}
            onCancel={() => setShowCreate(false)}
            onSubmit={(input) =>
              run("create", () => createClientEventAction({ organisationId, event: input }), () => setShowCreate(false))
            }
          />
        ) : (
          <div>
            <button type="button" className={cpButtonSecondary} onClick={() => setShowCreate(true)}>
              <Plus className="size-4" aria-hidden />
              Termin eintragen
            </button>
          </div>
        )}
      </div>

      {past.length > 0 ? (
        <details className="rounded-[12px] border border-sbkm-ink-200 bg-white p-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">
            Vergangene Termine ({past.length})
          </summary>
          <ul className="mt-2 grid gap-2">
            {past.map((row) => (
              <li key={row.event.id} className="rounded-[12px] bg-sbkm-ink-50 p-3">
                {eventSummary(row)}
                {rowButtons(row)}
                {editingId === row.event.id ? editForm(row) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function EventForm({
  idPrefix,
  initial,
  submitLabel,
  pending,
  disabled,
  hint,
  onSubmit,
  onCancel,
}: {
  idPrefix: string;
  initial: ClientEventInput;
  submitLabel: string;
  pending: boolean;
  disabled: boolean;
  hint: string | null;
  onSubmit: (input: ClientEventInput) => void;
  onCancel: () => void;
}) {
  const listId = useId();
  const [form, setForm] = useState<ClientEventInput>(initial);
  const [error, setError] = useState<string | null>(null);

  const preview = clientEventMetaText({
    durationMinutes: clampEventMinutes(form.durationMinutes),
    format: form.format.trim() || null,
    contactName: form.contactName.trim() || null,
  });

  function set<K extends keyof ClientEventInput>(key: K, value: ClientEventInput[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setError(null);
  }

  return (
    <form
      className="mt-3 grid gap-3 rounded-[12px] bg-sbkm-ink-50 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = clientEventInputSchema.safeParse(form);
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? "Bitte die Eingaben prüfen.");
          return;
        }
        onSubmit(parsed.data);
      }}
    >
      <fieldset className="grid gap-2">
        <legend className={labelClass}>Wann</legend>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["exact", "Genauer Termin"],
              ["approx", "Ungefähr (ca.)"],
            ] as const
          ).map(([mode, label]) => {
            const selected = form.mode === mode;
            return (
              <label
                key={mode}
                className={cn(
                  "inline-flex min-h-11 cursor-pointer items-center rounded-full px-4 text-sm font-semibold ring-1 ring-inset has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#B36B00]",
                  selected ? "bg-sbkm-navy text-white ring-sbkm-navy" : "bg-white text-sbkm-navy ring-sbkm-ink-200",
                )}
              >
                <input
                  type="radio"
                  name={`${idPrefix}-mode`}
                  value={mode}
                  checked={selected}
                  onChange={() => set("mode", mode)}
                  className="sr-only"
                />
                {label}
              </label>
            );
          })}
        </div>
        {form.mode === "exact" ? (
          <label className="grid gap-1 sm:max-w-xs">
            <span className={labelClass}>Datum und Uhrzeit (deutsche Zeit)</span>
            <input
              type="datetime-local"
              className={inputClass}
              value={form.startsAtLocal}
              step={300}
              required
              onChange={(event) => set("startsAtLocal", event.target.value)}
            />
          </label>
        ) : (
          <label className="grid gap-1 sm:max-w-xs">
            <span className={labelClass}>Ungefährer Zeitpunkt</span>
            <input
              className={inputClass}
              value={form.approxLabel}
              maxLength={60}
              required
              placeholder="März 2027"
              onChange={(event) => set("approxLabel", event.target.value)}
            />
            <span className={hintClass}>
              Der Kunde sieht „ca. …“ ohne Uhrzeit und ohne Kalender-Knopf.{" "}
              {approxLabelVisibilityText(form.approxLabel) ?? "Zum Beispiel „März 2027“, „Q2 2027“ oder „2027“."}
            </span>
          </label>
        )}
      </fieldset>

      <label className="grid gap-1">
        <span className={labelClass}>Titel</span>
        <input
          className={inputClass}
          value={form.title}
          maxLength={200}
          required
          placeholder="Workshop Websitestruktur"
          onChange={(event) => set("title", event.target.value)}
        />
      </label>

      <label className="grid gap-1">
        <span className={labelClass}>Beschreibung (optional)</span>
        <textarea
          className={textareaClass}
          value={form.description}
          maxLength={2000}
          placeholder="Worum es geht und was der Kunde vorbereiten kann."
          onChange={(event) => set("description", event.target.value)}
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1">
          <span className={labelClass}>Dauer in Minuten</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={CLIENT_EVENT_MAX_MINUTES}
            step={1}
            className={inputClass}
            value={form.durationMinutes}
            placeholder="90"
            onChange={(event) => set("durationMinutes", event.target.value)}
          />
        </label>
        <label className="grid gap-1">
          <span className={labelClass}>Format</span>
          <input
            className={inputClass}
            value={form.format}
            maxLength={80}
            list={listId}
            placeholder="Videocall"
            onChange={(event) => set("format", event.target.value)}
          />
          <datalist id={listId}>
            {FORMAT_SUGGESTIONS.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
        </label>
        <label className="grid gap-1">
          <span className={labelClass}>Mit wem (bei uns)</span>
          <input
            className={inputClass}
            value={form.contactName}
            maxLength={120}
            placeholder="Lena Berger"
            onChange={(event) => set("contactName", event.target.value)}
          />
        </label>
      </div>
      <p className={hintClass}>
        {preview ? `Der Kunde sieht darunter: „${preview}“.` : "Dauer, Format und Kontakt stehen beim Kunden unter dem Titel."}
      </p>

      {hint ? <p className="text-xs font-semibold text-[#7A4600]">{hint}</p> : null}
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
