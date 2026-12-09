"use client";

import { useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, CheckCircle2, ExternalLink, KeyRound, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";

import { reportClientTaskAction } from "@/app/dashboard/kundenbereich/task-actions";
import { cn } from "@/components/dt/cn";
import { cpButtonBase, cpButtonPrimary, cpCard, cpCardPadding, cpMuted, cpPill } from "@/components/dt/client-portal/styles";
import {
  clientTasksHeading,
  summarizeClientTaskItems,
  taskMinutesSummary,
  type ClientTaskCtaKind,
  type ClientTaskItem,
  type ClientTaskListEntry,
} from "@/lib/dt/client-portal/tasks";

/** Amber: #FFF8E8 surface, #B36B00 border and strong chips, #7A4600 text on light amber. */
const strongChip = "bg-[#B36B00] text-white";
const lightChip = "bg-[#FFEFD0] text-[#7A4600]";
const amberText = "text-[#7A4600]";
const doneText = "text-[#0F7A57]";

const buttonOutline = `${cpButtonBase} border border-sbkm-navy bg-white text-sbkm-navy hover:bg-sbkm-ink-100`;
const buttonText = `${cpButtonBase} px-2 text-sbkm-navy underline-offset-4 hover:underline`;

const KIND_ICON: Record<ClientTaskCtaKind, typeof Upload> = {
  upload: Upload,
  access: KeyRound,
  link: ExternalLink,
  none: Check,
};

/**
 * "Von Ihnen benötigt" on the Übersicht. Items come from the server with their texts; this
 * component only reports tasks and re-numbers. Reported tasks count as done for the client.
 *
 * Platform admins see it as a preview without the report buttons (the server refuses them too):
 * a report would mail the project lead. They confirm in the admin panel instead.
 */
export function ClientTasksCard({
  organisationId,
  items,
  isPlatformAdmin = false,
  sourceBadge,
}: {
  organisationId: string;
  items: ClientTaskItem[];
  isPlatformAdmin?: boolean;
  /** `<SourceBadge>` from the server; null for clients. */
  sourceBadge?: ReactNode;
}) {
  const router = useRouter();
  const [reportedIds, setReportedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const effective = items.map((item) =>
    item.status === "open" && reportedIds.has(item.id) ? { ...item, status: "reported" as const } : item,
  );
  const { entries, openCount, totalMinutes } = summarizeClientTaskItems(effective);

  function report(taskId: string) {
    if (pendingId || isPlatformAdmin) return;
    setPendingId(taskId);
    startTransition(async () => {
      const result = await reportClientTaskAction({ organisationId, taskId });
      setPendingId(null);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setReportedIds((prev) => new Set(prev).add(taskId));
      router.refresh();
    });
  }

  if (openCount === 0) {
    return (
      <section className={cn(cpCard, cpCardPadding, "grid gap-2")} aria-labelledby="client-tasks-title">
        <h2 id="client-tasks-title" className="flex items-center gap-2 text-lg font-bold">
          <CheckCircle2 className={cn("size-5 shrink-0", doneText)} aria-hidden />
          Alles erledigt.
        </h2>
        <p className={cn("text-sm", cpMuted)}>
          Im Moment brauchen wir nichts von Ihnen. Wir melden uns, sobald es etwas zu tun gibt.
        </p>
        {sourceBadge}
      </section>
    );
  }

  const summary = taskMinutesSummary(totalMinutes);

  return (
    <section
      className="grid gap-4 rounded-[16px] border-2 border-[#B36B00] bg-[#FFF8E8] p-4 sm:p-5"
      aria-labelledby="client-tasks-title"
    >
      <div className="grid gap-1">
        <h2 id="client-tasks-title" className="text-lg font-bold sm:text-xl">
          {clientTasksHeading(openCount)}
        </h2>
        {summary ? <p className={cn("text-sm", amberText)}>{summary}</p> : null}
      </div>

      {isPlatformAdmin ? (
        <p className="w-fit max-w-full rounded-[8px] border border-dashed border-[#B36B00] bg-white px-2 py-1 text-xs font-medium text-[#7A4600]">
          Admin-Vorschau: Nur der Kunde kann melden – bestätigen Sie oben im Admin-Kasten.
        </p>
      ) : null}

      <ol className="grid gap-3">
        {entries.map((entry) => (
          <TaskRow
            key={entry.id}
            entry={entry}
            pending={pendingId === entry.id}
            disabled={pendingId !== null}
            canReport={!isPlatformAdmin}
            onReport={() => report(entry.id)}
          />
        ))}
      </ol>

      <p className={cn("text-xs leading-relaxed", amberText)}>
        Wenn Sie eine Aufgabe als erledigt melden, bekommt Ihre Projektleitung sofort eine E-Mail. Wir prüfen sie
        und haken sie dann endgültig ab.
      </p>
      {sourceBadge}
    </section>
  );
}

function TaskRow({
  entry,
  pending,
  disabled,
  canReport,
  onReport,
}: {
  entry: ClientTaskListEntry;
  pending: boolean;
  disabled: boolean;
  /** False in the admin preview: no "Als erledigt melden", no report-type target button. */
  canReport: boolean;
  onReport: () => void;
}) {
  if (entry.status === "reported") {
    return (
      <li className="flex gap-3 rounded-[14px] bg-white p-3 ring-1 ring-inset ring-[#F0DDB5] sm:p-4">
        <span
          className="grid size-8 shrink-0 place-items-center rounded-full bg-sbkm-mint-50 ring-1 ring-inset ring-sbkm-mint-100"
          aria-hidden
        >
          <Check className={cn("size-4", doneText)} />
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-sbkm-ink-700">{entry.title}</p>
          <p className={cn("mt-0.5 flex items-center gap-1.5 text-sm font-semibold", doneText)}>
            <CheckCircle2 className="size-4 shrink-0" aria-hidden />
            Gemeldet, Ihr Team prüft es
          </p>
        </div>
      </li>
    );
  }

  const Icon = KIND_ICON[entry.ctaKind];
  const target = entry.target;
  const targetClass = cn(entry.first ? cpButtonPrimary : buttonOutline, "disabled:opacity-60");

  return (
    <li className="flex gap-3 rounded-[14px] bg-white p-3 ring-1 ring-inset ring-[#F0DDB5] sm:p-4">
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold",
          entry.first ? strongChip : lightChip,
        )}
        aria-hidden
      >
        {entry.number}
      </span>
      <div className="grid min-w-0 flex-1 gap-2">
        <div className="min-w-0">
          <p className="font-bold">
            <span className="sr-only">Aufgabe {entry.number}: </span>
            {entry.title}
          </p>
          {entry.description ? <p className={cn("mt-0.5 text-sm", cpMuted)}>{entry.description}</p> : null}
        </div>

        <ul className="flex flex-wrap gap-2" aria-label="Frist und Dauer">
          <li className={cn(cpPill, entry.strongTiming ? strongChip : lightChip)}>
            {entry.overdue ? <span className="sr-only">Überfällig: </span> : null}
            {entry.timingText}
          </li>
          {entry.minutesText ? <li className={cn(cpPill, lightChip)}>{entry.minutesText}</li> : null}
        </ul>

        {entry.reopenNote ? (
          <p className={cn("rounded-[12px] bg-[#FFF8E8] px-3 py-2 text-sm ring-1 ring-inset ring-[#F0DDB5]", amberText)}>
            <span className="font-semibold">Hinweis von Ihrem Team: </span>
            {entry.reopenNote}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {target?.type === "href" ? (
            target.external ? (
              <a href={target.href} target="_blank" rel="noopener noreferrer" className={targetClass}>
                <Icon className="size-4" aria-hidden />
                {entry.ctaLabel}
                <span className="sr-only"> (öffnet in neuem Tab)</span>
              </a>
            ) : (
              <Link href={target.href} className={targetClass}>
                <Icon className="size-4" aria-hidden />
                {entry.ctaLabel}
              </Link>
            )
          ) : null}
          {!canReport ? null : target?.type === "report" ? (
            <button type="button" className={targetClass} disabled={disabled} onClick={onReport}>
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Icon className="size-4" aria-hidden />}
              {entry.ctaLabel}
            </button>
          ) : (
            <button
              type="button"
              className={cn(buttonText, "disabled:opacity-60")}
              disabled={disabled}
              onClick={onReport}
            >
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
              Als erledigt melden
            </button>
          )}
        </div>
      </div>
    </li>
  );
}
