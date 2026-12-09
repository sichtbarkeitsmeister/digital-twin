import type { ReactNode } from "react";
import Link from "next/link";

import { cn } from "@/components/dt/cn";
import { ResultsAdminHint } from "@/components/dt/client-portal/results/admin-hint";
import { ResultTiles } from "@/components/dt/client-portal/results/result-tiles";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpCard, cpCardPadding, cpMuted } from "@/components/dt/client-portal/styles";
import { loadClientPortalResults } from "@/lib/dt/client-portal/load-results";
import {
  RESULTS_EMPTY_TEXT,
  RESULTS_LOCKED_TEXT,
  RESULTS_SOURCE_TEXT,
  resultsAdminHint,
  resultsPeriodText,
  showStartValues,
} from "@/lib/dt/client-portal/results";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";

function SinceStartCard({ aside, children }: { aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby="client-portal-since-start" className={cn(cpCard, cpCardPadding, "grid gap-4")}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="client-portal-since-start" className="text-lg font-bold">
          Seit Start der Zusammenarbeit
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/**
 * Übersicht slot "Seit Start der Zusammenarbeit": the four key numbers, today vs. the start
 * value. Before go-live (stage not "live") a short note instead.
 */
export async function SinceStartSlot({ ctx }: ClientPortalBlockProps) {
  if (!ctx.resultsUnlocked) {
    return (
      <SinceStartCard>
        <p className={cn("max-w-2xl text-sm leading-relaxed", cpMuted)}>{RESULTS_LOCKED_TEXT}</p>
        <SourceBadge ctx={ctx}>Zahlen erscheinen, sobald der Projektstand im Admin auf „Live“ steht</SourceBadge>
      </SinceStartCard>
    );
  }

  const results = await loadClientPortalResults(ctx.organisationId, ctx.portal.goLiveDate);
  if (!results) return null;

  if (!results.hasStats) {
    return (
      <SinceStartCard>
        <p className={cn("text-sm", cpMuted)}>{RESULTS_EMPTY_TEXT}</p>
        <SourceBadge ctx={ctx}>{RESULTS_SOURCE_TEXT}</SourceBadge>
      </SinceStartCard>
    );
  }

  const adminHint = ctx.isPlatformAdmin ? resultsAdminHint(results) : null;

  return (
    <SinceStartCard aside={<p className={cn("text-xs", cpMuted)}>{resultsPeriodText(results)}</p>}>
      {adminHint ? <ResultsAdminHint>{adminHint}</ResultsAdminHint> : null}
      <ResultTiles
        metrics={results.metrics}
        size="compact"
        showStart={showStartValues(results, ctx.isPlatformAdmin)}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={ctx.hrefs.results}
          className="inline-flex min-h-11 items-center rounded-[8px] text-sm font-semibold text-sbkm-navy underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-navy focus-visible:ring-offset-2"
        >
          Alle Ergebnisse ansehen →
        </Link>
        <SourceBadge ctx={ctx}>{RESULTS_SOURCE_TEXT}</SourceBadge>
      </div>
    </SinceStartCard>
  );
}
