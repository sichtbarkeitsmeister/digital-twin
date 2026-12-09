"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Save } from "lucide-react";
import { toast } from "sonner";

import { createClientPortalAction, saveClientPortalAction } from "@/app/dashboard/kundenbereich/actions";
import { cn } from "@/components/dt/cn";
import type { ClientPortalAdminSectionProps } from "@/components/dt/client-portal/admin/types";
import { cpButtonPrimary, cpButtonSecondary } from "@/components/dt/client-portal/styles";
import {
  CLIENT_PORTAL_PHASES,
  CLIENT_PORTAL_STAGE_LABELS,
  CLIENT_PORTAL_STAGES,
  currentPhaseIndex,
  normalizeSkippedPhases,
} from "@/lib/dt/client-portal/phases";
import {
  CLIENT_PORTAL_MIGRATION_FILE,
  CLIENT_PORTAL_TABLE,
  clientPortalInputFromSettings,
  type ClientPortalSettingsInput,
} from "@/lib/dt/client-portal/settings";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

const labelClass = "text-xs font-semibold text-sbkm-navy";
const hintClass = "text-xs text-sbkm-ink-600";
const inputClass =
  "h-11 w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 text-sm text-sbkm-navy focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20";
const checkboxClass = "size-5 shrink-0 accent-sbkm-navy";

function formatSavedAt(iso: string): string {
  try {
    return new Intl.DateTimeFormat("de-DE", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Europe/Berlin",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** Edits every `dt_client_portal` field; "Kundenbereich anlegen" when the row is missing. */
export function PortalSettingsSection({ ctx, portalError }: ClientPortalAdminSectionProps) {
  if (portalError) {
    return (
      <p className="rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
        {portalError.missingTable
          ? `Die Tabelle ${CLIENT_PORTAL_TABLE} fehlt noch. Bitte ${CLIENT_PORTAL_MIGRATION_FILE} im Supabase SQL Editor ausführen.`
          : `Kundenbereich konnte nicht geladen werden: ${portalError.message}`}
      </p>
    );
  }
  if (!ctx.hasPortalRow) return <CreatePortal ctx={ctx} />;
  return <PortalSettingsForm key={`${ctx.organisationId}:${ctx.portal.updatedAt ?? ""}`} ctx={ctx} />;
}

function CreatePortal({ ctx }: { ctx: ClientPortalViewContext }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 max-w-xl text-sm">
        Für {ctx.organisationName} gibt es noch keinen Kundenbereich. Darunter sehen Sie eine Vorschau mit den
        Startwerten. Nach dem Anlegen ist er für den Kunden noch ausgeblendet.
      </p>
      <button
        type="button"
        disabled={pending}
        className={cn(cpButtonPrimary, "disabled:opacity-60")}
        onClick={() =>
          startTransition(async () => {
            const result = await createClientPortalAction({ organisationId: ctx.organisationId });
            if (!result.ok) {
              toast.error(result.message);
              return;
            }
            toast.success(result.message);
            router.refresh();
          })
        }
      >
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}
        Kundenbereich anlegen
      </button>
    </div>
  );
}

function PortalSettingsForm({ ctx }: { ctx: ClientPortalViewContext }) {
  const router = useRouter();
  const initial = useMemo(() => clientPortalInputFromSettings(ctx.portal), [ctx.portal]);
  const [form, setForm] = useState<ClientPortalSettingsInput>(initial);
  const [pending, startTransition] = useTransition();

  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const live = form.stage === "live";
  const shownPhase = currentPhaseIndex(form, ctx.today);
  const idPrefix = `cp-${ctx.organisationId}`;

  function set<K extends keyof ClientPortalSettingsInput>(key: K, value: ClientPortalSettingsInput[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function toggleSkipped(index: number) {
    setForm((prev) => ({
      ...prev,
      skippedPhases: prev.skippedPhases.includes(index)
        ? prev.skippedPhases.filter((i) => i !== index)
        : normalizeSkippedPhases([...prev.skippedPhases, index]),
    }));
  }

  function save() {
    startTransition(async () => {
      const result = await saveClientPortalAction({ organisationId: ctx.organisationId, settings: form });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  return (
    <form
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
          <input
            type="checkbox"
            className={checkboxClass}
            checked={form.enabled}
            onChange={(event) => set("enabled", event.target.checked)}
          />
          Für den Kunden freischalten
        </label>
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
          <input
            type="checkbox"
            className={checkboxClass}
            checked={form.dtBooked}
            onChange={(event) => set("dtBooked", event.target.checked)}
          />
          Digitaler Zwilling gebucht
        </label>
      </div>

      <fieldset className="grid gap-2">
        <legend className={labelClass}>Projektstand</legend>
        <div className="flex flex-wrap gap-2">
          {CLIENT_PORTAL_STAGES.map((stage) => {
            const selected = form.stage === stage;
            return (
              <label
                key={stage}
                className={cn(
                  "inline-flex min-h-11 cursor-pointer items-center rounded-full px-4 text-sm font-semibold ring-1 ring-inset has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#B36B00]",
                  selected ? "bg-sbkm-navy text-white ring-sbkm-navy" : "bg-white text-sbkm-navy ring-sbkm-ink-200",
                )}
              >
                <input
                  type="radio"
                  name={`${idPrefix}-stage`}
                  value={stage}
                  checked={selected}
                  onChange={() => set("stage", stage)}
                  className="sr-only"
                />
                {CLIENT_PORTAL_STAGE_LABELS[stage]}
              </label>
            );
          })}
        </div>
        <p className={hintClass}>Onboarding → Webdesign → Live (nach dem Onlinegang). Ergebnisse öffnen sich bei „Live“.</p>
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className={labelClass}>
          Aktuelle Phase {live ? "(im Projektstand „Live“ automatisch)" : "(per Klick)"}
        </legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {CLIENT_PORTAL_PHASES.map((phase) => {
            const selected = shownPhase === phase.index;
            const skipped = form.skippedPhases.includes(phase.index);
            return (
              <div
                key={phase.index}
                className={cn(
                  "grid gap-1 rounded-[12px] border p-2",
                  selected ? "border-sbkm-navy bg-sbkm-navy text-white" : "border-sbkm-ink-200 bg-white",
                )}
              >
                <button
                  type="button"
                  disabled={live}
                  aria-pressed={selected}
                  onClick={() => set("phaseIndex", phase.index)}
                  title={phase.title}
                  className="min-h-11 rounded-[8px] px-1 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B36B00] disabled:cursor-not-allowed"
                >
                  <span className={cn("block text-[11px] font-medium", selected ? "text-white/75" : "text-sbkm-ink-600")}>
                    Phase {phase.index + 1}
                    {phase.optional ? " · optional" : ""}
                  </span>
                  {phase.label}
                </button>
                <label className="flex items-center gap-2 px-1 text-xs">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-sbkm-navy"
                    checked={skipped}
                    onChange={() => toggleSkipped(phase.index)}
                  />
                  nicht nötig
                </label>
              </div>
            );
          })}
        </div>
        <p className={hintClass}>
          {live
            ? "Bis 3 Monate nach dem Onlinegang zeigt der Kundenbereich Phase 7 (Erste 3 Monate), danach Phase 8 (Performance-Workshop, alle 3 Monate)."
            : "Klicken Sie die Phase an, in der das Projekt gerade steht. „nicht nötig“ markiert Phasen, die für diesen Kunden entfallen, z. B. die Vertiefung."}
        </p>
      </fieldset>

      <div className="grid gap-1 sm:max-w-xs">
        <label htmlFor={`${idPrefix}-golive`} className={labelClass}>
          Onlinegang am
        </label>
        <input
          id={`${idPrefix}-golive`}
          type="date"
          className={inputClass}
          value={form.goLiveDate ?? ""}
          onChange={(event) => set("goLiveDate", event.target.value || null)}
        />
        <p className={hintClass}>Daraus rechnet der Kundenbereich Monat 1 bis 3 und die Performance-Workshops.</p>
      </div>

      <fieldset className="grid gap-2">
        <legend className={labelClass}>Projektleitung („Ihre Ansprechpartnerin“)</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-xs text-sbkm-ink-600">
            Name
            <input
              className={inputClass}
              value={form.projectLeadName}
              maxLength={120}
              autoComplete="off"
              onChange={(event) => set("projectLeadName", event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs text-sbkm-ink-600">
            Telefon
            <input
              type="tel"
              className={inputClass}
              value={form.projectLeadPhone}
              maxLength={80}
              autoComplete="off"
              onChange={(event) => set("projectLeadPhone", event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs text-sbkm-ink-600">
            E-Mail
            <input
              type="email"
              className={inputClass}
              value={form.projectLeadEmail}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => set("projectLeadEmail", event.target.value)}
            />
          </label>
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={!dirty || pending} className={cn(cpButtonPrimary, "disabled:opacity-50")}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
          Speichern
        </button>
        {dirty && !pending ? (
          <button type="button" className={cpButtonSecondary} onClick={() => setForm(initial)}>
            Verwerfen
          </button>
        ) : null}
        {ctx.portal.updatedAt ? (
          <span className={hintClass}>Zuletzt gespeichert: {formatSavedAt(ctx.portal.updatedAt)}</span>
        ) : null}
      </div>
    </form>
  );
}
