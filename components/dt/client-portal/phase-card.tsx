import { cn } from "@/components/dt/cn";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpCard, cpCardPadding, cpMuted, cpPill } from "@/components/dt/client-portal/styles";
import {
  CLIENT_PORTAL_PHASE_COUNT,
  CLIENT_PORTAL_PHASES,
  CLIENT_PORTAL_STAGE_SENTENCES,
  firstThreeMonths,
  formatGermanDateLong,
  formatGermanDateShort,
  formatGermanMonthYear,
  isIsoDate,
  nextPerformanceWorkshop,
  phaseProgress,
  type FirstMonthSegment,
  type PhaseProgressStatus,
} from "@/lib/dt/client-portal/phases";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

const STATUS_TEXT: Record<PhaseProgressStatus, string> = {
  done: "erledigt",
  current: "aktuell",
  upcoming: "folgt",
  skipped: "nicht nötig",
};

function PhaseBar({ status }: { status: PhaseProgressStatus }) {
  if (status === "skipped") {
    return <div className="h-2 rounded-full border border-dashed border-sbkm-ink-300" aria-hidden />;
  }
  return (
    <div className="h-2 overflow-hidden rounded-full bg-sbkm-ink-200" aria-hidden>
      {status === "done" ? <div className="h-full w-full rounded-full bg-sbkm-mint-700" /> : null}
      {status === "current" ? <div className="h-full w-1/2 rounded-full bg-sbkm-navy" /> : null}
    </div>
  );
}

function segmentText(segment: FirstMonthSegment): string {
  if (segment.status === "done") return "erledigt";
  if (segment.status === "current") return "läuft gerade";
  return `ab ${formatGermanDateShort(segment.start)}`;
}

function FirstMonths({ ctx }: { ctx: ClientPortalViewContext }) {
  const goLive = ctx.portal.goLiveDate && isIsoDate(ctx.portal.goLiveDate) ? ctx.portal.goLiveDate : null;
  const next = goLive ? nextPerformanceWorkshop(goLive, ctx.today) : null;

  return (
    <div className="mt-5 rounded-[14px] bg-sbkm-ink-100 p-4">
      {goLive ? (
        <>
          <p className="text-sm font-semibold">
            Ihre ersten 3 Monate seit dem Onlinegang am {formatGermanDateLong(goLive)}
          </p>
          <ol className="mt-3 grid gap-2 sm:grid-cols-3">
            {firstThreeMonths(goLive, ctx.today).map((segment) => (
              <li
                key={segment.month}
                className={cn(
                  "rounded-[12px] border bg-white p-3",
                  segment.status === "current" ? "border-sbkm-navy" : "border-sbkm-ink-200",
                )}
              >
                <p className="text-xs font-semibold uppercase tracking-wide text-sbkm-ink-600">
                  Monat {segment.month}
                </p>
                <p className="mt-0.5 text-sm font-semibold">{segmentText(segment)}</p>
                <div className="mt-2">
                  <PhaseBar status={segment.status} />
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="text-sm font-semibold">
          Ihre ersten 3 Monate seit dem Onlinegang. Das genaue Datum tragen wir in Kürze ein.
        </p>
      )}
      <p className={cn("mt-3 text-sm", cpMuted)}>
        Danach alle 3 Monate ein Performance-Workshop.
        {next ? ` Der nächste ist für ${formatGermanMonthYear(next)} vorgesehen.` : null}
      </p>
    </div>
  );
}

export function PhaseCard({ ctx }: { ctx: ClientPortalViewContext }) {
  const current = CLIENT_PORTAL_PHASES[ctx.currentPhaseIndex] ?? CLIENT_PORTAL_PHASES[0]!;
  const progress = phaseProgress(ctx.currentPhaseIndex, ctx.portal.skippedPhases);

  return (
    <section className={cn(cpCard, cpCardPadding)} aria-labelledby="client-portal-phase-title">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 id="client-portal-phase-title" className="text-lg font-bold leading-snug">
          Aktuelle Phase: {current.title}
        </h2>
        <span className={cn(cpPill, "shrink-0 bg-sbkm-ink-100 text-sbkm-navy")}>
          Phase {current.index + 1} von {CLIENT_PORTAL_PHASE_COUNT}
        </span>
      </div>
      <p className={cn("mt-1 text-sm", cpMuted)}>{CLIENT_PORTAL_STAGE_SENTENCES[ctx.portal.stage]}</p>

      <ol className="mt-5 grid grid-cols-4 gap-x-2 gap-y-4 sm:grid-cols-8">
        {progress.map((phase) => (
          <li key={phase.index} className="min-w-0">
            <PhaseBar status={phase.status} />
            <p
              className={cn(
                "mt-1.5 hyphens-auto break-words text-[11px] leading-tight",
                phase.status === "current" ? "font-bold text-sbkm-navy" : "font-medium text-sbkm-ink-600",
              )}
              title={phase.title}
            >
              {phase.label}
            </p>
            {phase.status === "skipped" ? (
              <p className="text-[11px] leading-tight text-sbkm-ink-600">nicht nötig</p>
            ) : (
              <span className="sr-only">: {STATUS_TEXT[phase.status]}</span>
            )}
          </li>
        ))}
      </ol>

      {ctx.portal.stage === "live" ? <FirstMonths ctx={ctx} /> : null}

      <SourceBadge ctx={ctx} className="mt-4">
        Phase per Klick im Admin · erste 3 Monate automatisch ab Onlinegang
      </SourceBadge>
    </section>
  );
}
