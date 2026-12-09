import { cn } from "@/components/dt/cn";
import { ResultsAdminHint } from "@/components/dt/client-portal/results/admin-hint";
import { ResultTiles } from "@/components/dt/client-portal/results/result-tiles";
import { VisitorsChart } from "@/components/dt/client-portal/results/visitors-chart";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpCard, cpCardPadding, cpMuted } from "@/components/dt/client-portal/styles";
import { loadClientPortalResults } from "@/lib/dt/client-portal/load-results";
import {
  RESULTS_EMPTY_TEXT,
  RESULTS_LATER_SOURCES_TEXT,
  RESULTS_LOCKED_TEXT,
  RESULTS_SOURCE_TEXT,
  resultsAdminHint,
  resultsComparisonText,
  resultsPeriodText,
  showStartValues,
} from "@/lib/dt/client-portal/results";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";

const TITLE_ID = "client-portal-results-title";

/**
 * Ergebnisse (`?tab=results`). Only reachable from go-live (stage "live"); before that the
 * nav item is greyed out and the page shows the Übersicht. Every number is today vs. the start
 * value at project start, never vs. the previous month.
 */
export async function ResultsTab({ ctx }: ClientPortalBlockProps) {
  if (!ctx.resultsUnlocked) {
    return (
      <section aria-labelledby={TITLE_ID} className="grid gap-3">
        <h1 id={TITLE_ID} className="text-2xl font-bold tracking-tight sm:text-[28px]">
          Ergebnisse
        </h1>
        <p className={cn("max-w-3xl text-sm leading-relaxed sm:text-base", cpMuted)}>{RESULTS_LOCKED_TEXT}</p>
      </section>
    );
  }

  const results = await loadClientPortalResults(ctx.organisationId, ctx.portal.goLiveDate);
  if (!results) return null;
  const adminHint = ctx.isPlatformAdmin ? resultsAdminHint(results) : null;

  return (
    <section aria-labelledby={TITLE_ID} className="grid grid-cols-1 gap-4">
      <header className="grid gap-2">
        <h1 id={TITLE_ID} className="text-2xl font-bold tracking-tight sm:text-[28px]">
          Was sich seit Start der Zusammenarbeit verändert hat
        </h1>
        <p className={cn("max-w-3xl text-sm leading-relaxed sm:text-base", cpMuted)}>
          {resultsComparisonText(results.baselineMonth)} Nach einem Relaunch schwanken Werte in den ersten
          Wochen oft. Entscheidend ist die Entwicklung über mehrere Monate.
        </p>
      </header>

      {results.hasStats ? (
        <>
          <div className="grid gap-2">
            <p className={cn("text-xs", cpMuted)}>{resultsPeriodText(results)}</p>
            {adminHint ? <ResultsAdminHint>{adminHint}</ResultsAdminHint> : null}
            <ResultTiles
              metrics={results.metrics}
              size="large"
              showStart={showStartValues(results, ctx.isPlatformAdmin)}
            />
            <SourceBadge ctx={ctx}>{RESULTS_SOURCE_TEXT}</SourceBadge>
          </div>

          <section
            aria-labelledby="client-portal-results-visitors"
            className={cn(cpCard, cpCardPadding, "grid min-w-0 gap-4")}
          >
            <h2 id="client-portal-results-visitors" className="text-lg font-bold">
              Besucher über Google pro Monat
            </h2>
            <VisitorsChart series={results.series} goLiveDate={results.goLiveDate} />
            <SourceBadge ctx={ctx}>{RESULTS_LATER_SOURCES_TEXT}</SourceBadge>
          </section>
        </>
      ) : (
        <div className={cn(cpCard, cpCardPadding, "grid gap-2")}>
          <p className="text-sm font-semibold">{RESULTS_EMPTY_TEXT}</p>
          <SourceBadge ctx={ctx}>{RESULTS_SOURCE_TEXT}</SourceBadge>
        </div>
      )}
    </section>
  );
}
