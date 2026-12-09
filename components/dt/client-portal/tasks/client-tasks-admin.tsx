"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Check, Loader2, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  addClientTasksFromTemplatesAction,
  confirmClientTaskAction,
  createClientTaskAction,
  deleteClientTaskAction,
  moveClientTaskAction,
  reopenClientTaskAction,
  updateClientTaskAction,
  type ClientTaskActionResult,
} from "@/app/dashboard/kundenbereich/task-actions";
import { cn } from "@/components/dt/cn";
import { cpButtonPrimary, cpButtonSecondary, cpPill } from "@/components/dt/client-portal/styles";
import {
  CLIENT_TASK_CTA_KIND_LABELS,
  CLIENT_TASK_CTA_KINDS,
  CLIENT_TASK_DEFAULT_CTA_LABELS,
  CLIENT_TASK_MAX_MINUTES,
  clientTaskCtaLabel,
  clientTaskInputFromTask,
  emptyClientTaskInput,
  taskMinutesText,
  type ClientTask,
  type ClientTaskCtaKind,
  type ClientTaskInput,
  type ClientTaskTemplate,
} from "@/lib/dt/client-portal/tasks";

export type ClientTaskAdminRow = {
  task: ClientTask;
  /** "bis Fr., 18.12." or "seit 3 Tagen offen" (computed on the server). */
  timingText: string;
  overdue: boolean;
  /** "09.12.2026, 16:00 · kunde@example.de" */
  reportedText: string | null;
  closedText: string | null;
};

const labelClass = "text-xs font-semibold text-sbkm-navy";
const hintClass = "text-xs text-sbkm-ink-600";
const inputClass =
  "h-11 w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 text-sm text-sbkm-navy focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20";
const textareaClass =
  "min-h-20 w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 py-2 text-sm text-sbkm-navy focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20";
const iconButton =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-[12px] border border-sbkm-ink-200 bg-white text-sbkm-navy hover:bg-sbkm-ink-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B36B00] disabled:opacity-40";
const smallButton =
  "inline-flex min-h-11 items-center gap-1.5 rounded-[12px] px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B36B00] disabled:opacity-50";
const subheading = "text-xs font-bold uppercase tracking-[0.12em] text-[#7A4600]";

const KIND_SHORT: Record<ClientTaskCtaKind, string> = {
  upload: "Hochladen",
  access: "Eintragen",
  link: "Link",
  none: "Bestätigen",
};

function taskMeta(row: ClientTaskAdminRow): string {
  const { task } = row;
  return [
    `Knopf: ${KIND_SHORT[task.ctaKind]} („${clientTaskCtaLabel(task)}“)`,
    taskMinutesText(task.durationMinutes),
    row.timingText,
    task.templateKey ? `Standard: ${task.templateKey}` : "eigene Aufgabe",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Admin: tasks for this client (pick from the standard list, own tasks, review reports). */
export function ClientTasksAdmin({
  organisationId,
  portalEnabled,
  projectLeadEmail,
  rows,
  templates,
}: {
  organisationId: string;
  portalEnabled: boolean;
  projectLeadEmail: string;
  rows: ClientTaskAdminRow[];
  templates: ClientTaskTemplate[];
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [reopeningId, setReopeningId] = useState<string | null>(null);
  const [reopenNote, setReopenNote] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [showCreate, setShowCreate] = useState(false);

  const visible = rows.filter((row) => row.task.status !== "done");
  const reported = rows.filter((row) => row.task.status === "reported");
  const done = rows.filter((row) => row.task.status === "done");
  const openCount = visible.length - reported.length;
  const activeTemplateKeys = new Set(visible.map((row) => row.task.templateKey).filter(Boolean));

  function run(key: string, action: () => Promise<ClientTaskActionResult>, onSuccess?: () => void) {
    if (busy) return;
    setBusy(key);
    startTransition(async () => {
      const result = await action();
      setBusy(null);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      onSuccess?.();
      router.refresh();
    });
  }

  function startReopen(taskId: string) {
    setReopeningId(taskId);
    setReopenNote("");
    setEditingId(null);
  }

  function reopenForm(taskId: string) {
    return (
      <form
        className="mt-2 grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          run(`reopen:${taskId}`, () => reopenClientTaskAction({ organisationId, taskId, note: reopenNote }), () =>
            setReopeningId(null),
          );
        }}
      >
        <label className="grid gap-1">
          <span className={labelClass}>Hinweis für den Kunden (steht unter der Aufgabe)</span>
          <textarea
            className={textareaClass}
            value={reopenNote}
            maxLength={1000}
            required
            autoFocus
            placeholder="z. B. Das Logo ist leider nur 200 Pixel breit. Haben Sie es größer oder als SVG?"
            onChange={(event) => setReopenNote(event.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={cn(cpButtonPrimary, "disabled:opacity-50")} disabled={busy !== null || !reopenNote.trim()}>
            {busy === `reopen:${taskId}` ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RotateCcw className="size-4" aria-hidden />}
            Wieder öffnen
          </button>
          <button type="button" className={cpButtonSecondary} onClick={() => setReopeningId(null)}>
            Abbrechen
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="grid gap-5">
      <div className="grid gap-1 text-xs text-sbkm-ink-600">
        {!portalEnabled ? (
          <p className="text-[#7A4600]">
            Der Kundenbereich ist für den Kunden noch ausgeblendet. Aufgaben können Sie trotzdem schon vorbereiten.
          </p>
        ) : null}
        <p>
          {projectLeadEmail
            ? `Meldet der Kunde eine Aufgabe als erledigt, geht eine E-Mail an ${projectLeadEmail}.`
            : "Keine Projektleitung mit E-Mail eingetragen: Meldungen gehen an die allgemeine Benachrichtigungsliste (SURVEY_NOTIFICATIONS_TO)."}
        </p>
      </div>

      {/* Gemeldet: review first. */}
      {reported.length > 0 ? (
        <div className="grid gap-2 rounded-[12px] bg-[#FFF8E8] p-3 ring-1 ring-inset ring-[#F0DDB5]">
          <h4 className={subheading}>Gemeldet, bitte prüfen ({reported.length})</h4>
          <ul className="grid gap-2">
            {reported.map((row) => (
              <li key={row.task.id} className="rounded-[12px] bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{row.task.title}</p>
                    <p className={hintClass}>Gemeldet {row.reportedText ?? ""}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={cn(cpButtonPrimary, "disabled:opacity-50")}
                      disabled={busy !== null}
                      onClick={() =>
                        run(`confirm:${row.task.id}`, () => confirmClientTaskAction({ organisationId, taskId: row.task.id }))
                      }
                    >
                      {busy === `confirm:${row.task.id}` ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <Check className="size-4" aria-hidden />
                      )}
                      Bestätigen
                    </button>
                    <button
                      type="button"
                      className={cn(cpButtonSecondary, "disabled:opacity-50")}
                      disabled={busy !== null}
                      onClick={() => startReopen(row.task.id)}
                    >
                      <RotateCcw className="size-4" aria-hidden />
                      Wieder öffnen
                    </button>
                  </div>
                </div>
                {reopeningId === row.task.id ? reopenForm(row.task.id) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* What the client sees, in this order. */}
      <div className="grid gap-2">
        <h4 className={subheading}>
          Beim Kunden sichtbar ({openCount} offen{reported.length ? `, ${reported.length} gemeldet` : ""})
        </h4>
        {visible.length === 0 ? (
          <p className="text-sm text-sbkm-ink-600">
            Keine offenen Aufgaben. Der Kunde sieht „Alles erledigt“. Fügen Sie unten Aufgaben hinzu.
          </p>
        ) : (
          <ol className="grid gap-2">
            {visible.map((row, index) => {
              const { task } = row;
              const editing = editingId === task.id;
              return (
                <li key={task.id} className="rounded-[12px] border border-sbkm-ink-200 bg-white p-3">
                  <div className="flex items-start gap-2">
                    <div className="flex shrink-0 flex-col gap-1">
                      <button
                        type="button"
                        className={iconButton}
                        aria-label={`„${task.title}“ nach oben`}
                        disabled={busy !== null || index === 0}
                        onClick={() =>
                          run(`move:${task.id}`, () =>
                            moveClientTaskAction({ organisationId, taskId: task.id, direction: "up" }),
                          )
                        }
                      >
                        <ArrowUp className="size-4" aria-hidden />
                      </button>
                      <button
                        type="button"
                        className={iconButton}
                        aria-label={`„${task.title}“ nach unten`}
                        disabled={busy !== null || index === visible.length - 1}
                        onClick={() =>
                          run(`move:${task.id}`, () =>
                            moveClientTaskAction({ organisationId, taskId: task.id, direction: "down" }),
                          )
                        }
                      >
                        <ArrowDown className="size-4" aria-hidden />
                      </button>
                    </div>
                    <div className="grid min-w-0 flex-1 gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold">{task.title}</p>
                        {task.status === "reported" ? (
                          <span className={cn(cpPill, "bg-sbkm-mint-50 text-[#0F7A57] ring-1 ring-inset ring-sbkm-mint-100")}>
                            Gemeldet
                          </span>
                        ) : null}
                        {row.overdue && task.status === "open" ? (
                          <span className={cn(cpPill, "bg-[#B36B00] text-white")}>überfällig</span>
                        ) : null}
                      </div>
                      {task.description ? <p className={hintClass}>{task.description}</p> : null}
                      <p className={hintClass}>{taskMeta(row)}</p>
                      {task.ctaKind === "link" && !task.ctaUrl ? (
                        <p className="text-xs font-semibold text-red-700">
                          Link fehlt: Der Kunde sieht nur „Als erledigt melden“. Bitte über „Bearbeiten“ eintragen.
                        </p>
                      ) : null}
                      {task.reopenNote && task.status === "open" ? (
                        <p className="text-xs text-[#7A4600]">Hinweis beim Wiederöffnen: {task.reopenNote}</p>
                      ) : null}
                      <div className="mt-1 flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={cn(smallButton, "border border-sbkm-ink-200 bg-white hover:bg-sbkm-ink-100")}
                          disabled={busy !== null}
                          aria-expanded={editing}
                          onClick={() => {
                            setEditingId(editing ? null : task.id);
                            setReopeningId(null);
                          }}
                        >
                          <Pencil className="size-4" aria-hidden />
                          Bearbeiten
                        </button>
                        {task.status === "open" ? (
                          <button
                            type="button"
                            className={cn(smallButton, "border border-sbkm-ink-200 bg-white hover:bg-sbkm-ink-100")}
                            disabled={busy !== null}
                            title="Wenn wir es schon anders bekommen haben, z. B. per E-Mail"
                            onClick={() =>
                              run(`confirm:${task.id}`, () => confirmClientTaskAction({ organisationId, taskId: task.id }))
                            }
                          >
                            {busy === `confirm:${task.id}` ? (
                              <Loader2 className="size-4 animate-spin" aria-hidden />
                            ) : (
                              <Check className="size-4" aria-hidden />
                            )}
                            Abhaken
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className={cn(smallButton, "text-red-700 hover:bg-red-50")}
                          disabled={busy !== null}
                          onClick={() => {
                            if (!window.confirm(`„${task.title}“ wirklich löschen?`)) return;
                            run(`delete:${task.id}`, () => deleteClientTaskAction({ organisationId, taskId: task.id }));
                          }}
                        >
                          {busy === `delete:${task.id}` ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden />
                          ) : (
                            <Trash2 className="size-4" aria-hidden />
                          )}
                          Löschen
                        </button>
                      </div>
                      {editing ? (
                        <TaskForm
                          idPrefix={`task-${task.id}`}
                          initial={clientTaskInputFromTask(task)}
                          submitLabel="Speichern"
                          pending={busy === `update:${task.id}`}
                          disabled={busy !== null}
                          onCancel={() => setEditingId(null)}
                          onSubmit={(input) =>
                            run(
                              `update:${task.id}`,
                              () => updateClientTaskAction({ organisationId, taskId: task.id, task: input }),
                              () => setEditingId(null),
                            )
                          }
                        />
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {/* Standard list. */}
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const keys = [...selectedKeys];
          run(`templates`, () => addClientTasksFromTemplatesAction({ organisationId, templateKeys: keys }), () =>
            setSelectedKeys(new Set()),
          );
        }}
      >
        <h4 className={subheading}>Aus der Standardliste</h4>
        {templates.length === 0 ? (
          <p className={hintClass}>Keine aktiven Standardaufgaben (Tabelle dt_client_task_templates).</p>
        ) : (
          <ul className="grid gap-1 sm:grid-cols-2">
            {templates.map((template) => {
              const checked = selectedKeys.has(template.key);
              const already = activeTemplateKeys.has(template.key);
              return (
                <li key={template.key}>
                  <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[12px] px-2 py-2 hover:bg-sbkm-ink-50">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-5 shrink-0 accent-sbkm-navy"
                      checked={checked}
                      onChange={() =>
                        setSelectedKeys((prev) => {
                          const next = new Set(prev);
                          if (next.has(template.key)) next.delete(template.key);
                          else next.add(template.key);
                          return next;
                        })
                      }
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{template.title}</span>
                      <span className={cn("block", hintClass)}>
                        {[taskMinutesText(template.durationMinutes), KIND_SHORT[template.ctaKind]].filter(Boolean).join(" · ")}
                        {already ? " · schon beim Kunden" : ""}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        <div>
          <button
            type="submit"
            className={cn(cpButtonPrimary, "disabled:opacity-50")}
            disabled={busy !== null || selectedKeys.size === 0}
          >
            {busy === "templates" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}
            Ausgewählte hinzufügen{selectedKeys.size > 0 ? ` (${selectedKeys.size})` : ""}
          </button>
        </div>
      </form>

      {/* Own task. */}
      <div className="grid gap-2">
        <h4 className={subheading}>Eigene Aufgabe</h4>
        {showCreate ? (
          <TaskForm
            idPrefix={`task-new-${organisationId}`}
            initial={emptyClientTaskInput()}
            submitLabel="Aufgabe anlegen"
            pending={busy === "create"}
            disabled={busy !== null}
            onCancel={() => setShowCreate(false)}
            onSubmit={(input) =>
              run("create", () => createClientTaskAction({ organisationId, task: input }), () => setShowCreate(false))
            }
          />
        ) : (
          <div>
            <button type="button" className={cpButtonSecondary} onClick={() => setShowCreate(true)}>
              <Plus className="size-4" aria-hidden />
              Eigene Aufgabe anlegen
            </button>
          </div>
        )}
      </div>

      {/* Done. */}
      {done.length > 0 ? (
        <details className="group rounded-[12px] border border-sbkm-ink-200 bg-white p-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">
            Erledigt ({done.length})
          </summary>
          <ul className="mt-2 grid gap-2">
            {done.map((row) => (
              <li key={row.task.id} className="rounded-[12px] bg-sbkm-ink-50 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{row.task.title}</p>
                    <p className={hintClass}>
                      {row.reportedText ? `Gemeldet ${row.reportedText} · ` : ""}
                      Abgehakt {row.closedText ?? ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={cn(smallButton, "border border-sbkm-ink-200 bg-white hover:bg-sbkm-ink-100")}
                      disabled={busy !== null}
                      onClick={() => startReopen(row.task.id)}
                    >
                      <RotateCcw className="size-4" aria-hidden />
                      Wieder öffnen
                    </button>
                    <button
                      type="button"
                      className={cn(smallButton, "text-red-700 hover:bg-red-50")}
                      disabled={busy !== null}
                      onClick={() => {
                        if (!window.confirm(`„${row.task.title}“ wirklich löschen?`)) return;
                        run(`delete:${row.task.id}`, () => deleteClientTaskAction({ organisationId, taskId: row.task.id }));
                      }}
                    >
                      <Trash2 className="size-4" aria-hidden />
                      Löschen
                    </button>
                  </div>
                </div>
                {reopeningId === row.task.id ? reopenForm(row.task.id) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function TaskForm({
  idPrefix,
  initial,
  submitLabel,
  pending,
  disabled,
  onSubmit,
  onCancel,
}: {
  idPrefix: string;
  initial: ClientTaskInput;
  submitLabel: string;
  pending: boolean;
  disabled: boolean;
  onSubmit: (input: ClientTaskInput) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<ClientTaskInput>(initial);

  function set<K extends keyof ClientTaskInput>(key: K, value: ClientTaskInput[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  return (
    <form
      className="mt-2 grid gap-3 rounded-[12px] bg-sbkm-ink-50 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(form);
      }}
    >
      <label className="grid gap-1">
        <span className={labelClass}>Titel</span>
        <input
          id={`${idPrefix}-title`}
          className={inputClass}
          value={form.title}
          maxLength={200}
          required
          autoComplete="off"
          onChange={(event) => set("title", event.target.value)}
        />
      </label>
      <label className="grid gap-1">
        <span className={labelClass}>Beschreibung (optional)</span>
        <textarea
          className={textareaClass}
          value={form.description}
          maxLength={1000}
          onChange={(event) => set("description", event.target.value)}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1">
          <span className={labelClass}>Dauer in Minuten (ca.)</span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={CLIENT_TASK_MAX_MINUTES}
            step={1}
            className={inputClass}
            value={Number.isFinite(form.durationMinutes) ? form.durationMinutes : 0}
            onChange={(event) => set("durationMinutes", Math.max(0, Math.trunc(Number(event.target.value) || 0)))}
          />
        </label>
        <label className="grid gap-1">
          <span className={labelClass}>Fällig bis (optional)</span>
          <input
            type="date"
            className={inputClass}
            value={form.dueDate}
            onChange={(event) => set("dueDate", event.target.value)}
          />
        </label>
        <label className="grid gap-1">
          <span className={labelClass}>Knopf</span>
          <select
            className={inputClass}
            value={form.ctaKind}
            onChange={(event) => set("ctaKind", event.target.value as ClientTaskCtaKind)}
          >
            {CLIENT_TASK_CTA_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {CLIENT_TASK_CTA_KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          <span className={labelClass}>Knopftext (optional)</span>
          <input
            className={inputClass}
            value={form.ctaLabel}
            maxLength={60}
            placeholder={CLIENT_TASK_DEFAULT_CTA_LABELS[form.ctaKind]}
            autoComplete="off"
            onChange={(event) => set("ctaLabel", event.target.value)}
          />
        </label>
        {form.ctaKind === "link" ? (
          <label className="grid gap-1">
            <span className={labelClass}>Link (öffnet in neuem Tab)</span>
            <input
              type="url"
              className={inputClass}
              value={form.ctaUrl}
              maxLength={2000}
              placeholder="https://docs.google.com/…"
              autoComplete="off"
              onChange={(event) => set("ctaUrl", event.target.value)}
            />
          </label>
        ) : null}
      </div>
      <p className={hintClass}>
        Hochladen und Eintragen führen zu „Unterlagen und Zugänge“ (bis dahin zur Onboarding-Seite). Wer dort eine
        Datei hochlädt, meldet eine Hochladen-Aufgabe automatisch als erledigt.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={cn(cpButtonPrimary, "disabled:opacity-50")} disabled={disabled || !form.title.trim()}>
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
