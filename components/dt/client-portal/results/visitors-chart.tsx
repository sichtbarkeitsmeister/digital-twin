import { cn } from "@/components/dt/cn";
import { formatGermanDateLong } from "@/lib/dt/client-portal/phases";
import {
  NO_VALUE,
  formatCount,
  visitorsChartLabel,
  type ResultSeriesPoint,
} from "@/lib/dt/client-portal/results";

/** Height of the tallest bar; the value label sits above it. */
const BAR_MAX_PX = 160;
/** Narrower screens scroll sideways instead of squeezing the labels. */
const MIN_COLUMN_PX = 52;

const BAR_AFTER_GO_LIVE = "bg-sbkm-navy";
const BAR_BEFORE_GO_LIVE = "bg-sbkm-ink-500";

function Swatch({ className }: { className: string }) {
  return <span aria-hidden className={cn("inline-block size-2.5 shrink-0 rounded-[3px]", className)} />;
}

/**
 * "Besucher über Google pro Monat" as plain CSS columns: one column per month, its value above,
 * months from go-live on in indigo, earlier ones grey. Server-rendered, no chart library.
 * Every value is printed, and the accessible name lists them all.
 */
export function VisitorsChart({
  series,
  goLiveDate,
}: {
  series: ResultSeriesPoint[];
  goLiveDate: string | null;
}) {
  // Fewer than two months with data: no chart, a one-bar chart says nothing.
  if (series.filter((point) => point.value !== null).length < 2) {
    return <p className="text-sm text-sbkm-ink-600">Den Verlauf zeigen wir hier ab dem zweiten Monat.</p>;
  }

  const max = Math.max(0, ...series.map((point) => point.value ?? 0));
  const hasBefore = series.some((point) => !point.afterGoLive);
  const hasAfter = series.some((point) => point.afterGoLive);

  return (
    <figure className="grid gap-3">
      {hasBefore && hasAfter ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-sbkm-ink-600">
          <span className="inline-flex items-center gap-1.5">
            <Swatch className={BAR_BEFORE_GO_LIVE} />
            vor dem Onlinegang
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Swatch className={BAR_AFTER_GO_LIVE} />
            ab dem Onlinegang
          </span>
        </div>
      ) : null}

      {/* row-reverse: on narrow screens the scroll starts at the latest month. */}
      <div className="flex flex-row-reverse overflow-x-auto pb-1 scrollbar-subtle">
        <div
          role="img"
          aria-label={visitorsChartLabel(series)}
          className="w-full shrink-0"
          style={{ minWidth: series.length * MIN_COLUMN_PX }}
        >
          <div
            aria-hidden
            className="flex items-end gap-1 border-b border-sbkm-ink-200"
            style={{ height: BAR_MAX_PX + 24 }}
          >
            {series.map((point) => {
              const height =
                point.value && max > 0 ? Math.max(2, Math.round((point.value / max) * BAR_MAX_PX)) : 0;
              return (
                <div
                  key={point.month}
                  title={`${point.monthLong}: ${point.value === null ? "keine Daten" : formatCount(point.value)}`}
                  className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                >
                  <span
                    className={cn(
                      "whitespace-nowrap text-[11px] font-semibold tabular-nums",
                      point.value === null ? "font-normal text-sbkm-ink-600" : "text-sbkm-navy",
                    )}
                  >
                    {point.value === null ? NO_VALUE : formatCount(point.value)}
                  </span>
                  {height > 0 ? (
                    <span
                      className={cn(
                        "block w-full max-w-6 rounded-t-[4px]",
                        point.afterGoLive ? BAR_AFTER_GO_LIVE : BAR_BEFORE_GO_LIVE,
                      )}
                      style={{ height }}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
          <div aria-hidden className="mt-1.5 flex gap-1">
            {series.map((point) => (
              <div
                key={point.month}
                className="flex min-w-0 flex-1 flex-col items-center text-center text-[11px] leading-tight text-sbkm-ink-600"
              >
                <span>{point.monthShort}</span>
                <span>{point.showYear ? point.year : " "}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <figcaption className="text-xs text-sbkm-ink-600">
        Quelle: Google Search Console
        {goLiveDate ? ` · Onlinegang am ${formatGermanDateLong(goLiveDate)}` : null}
      </figcaption>
    </figure>
  );
}
