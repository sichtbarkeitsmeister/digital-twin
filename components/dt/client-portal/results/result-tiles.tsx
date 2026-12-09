import { cn } from "@/components/dt/cn";
import type { ResultDelta, ResultMetric } from "@/lib/dt/client-portal/results";

/** Text colours for the change since start. Green only for "up"; at least 4.5:1 on white. */
const DELTA_TONE: Record<ResultDelta["tone"], string> = {
  up: "text-[#0E7A55]",
  down: "text-sbkm-ink-600",
  flat: "text-sbkm-ink-600",
};

/**
 * The four key numbers: label, today's value, "zum Start: X · Δ".
 * `compact` on the Übersicht, `large` on the Ergebnisse tab. `showStart` false hides the start
 * line (clients without a saved start value, see `showStartValues`). A value from an older
 * month than the overall "Stand" says so ("Stand Oktober 2026").
 */
export function ResultTiles({
  metrics,
  size,
  showStart,
}: {
  metrics: ResultMetric[];
  size: "compact" | "large";
  showStart: boolean;
}) {
  const large = size === "large";
  return (
    <ul className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
      {metrics.map((metric) => (
        <li
          key={metric.key}
          className={cn(
            "flex min-w-0 flex-col rounded-[12px] border border-sbkm-ink-200",
            // Large tiles sit on the grey page, compact ones inside a white card.
            large ? "gap-2 bg-white p-3 sm:p-5" : "gap-1 bg-sbkm-ink-50 p-3 sm:p-4",
          )}
        >
          {/* Two lines reserved, so the numbers line up when one label wraps. */}
          <span className={cn("min-h-[2lh] font-semibold text-sbkm-ink-600", large ? "text-sm" : "text-xs")}>
            {metric.label}
          </span>
          <span
            className={cn(
              "font-bold leading-none tracking-tight text-sbkm-navy [overflow-wrap:anywhere]",
              large ? "text-[28px] sm:text-4xl lg:text-[44px]" : "text-2xl sm:text-[28px]",
            )}
          >
            {metric.currentText}
          </span>
          {metric.monthNote ? (
            <span className={cn("text-sbkm-ink-600", large ? "text-xs" : "text-[11px]")}>{metric.monthNote}</span>
          ) : null}
          {showStart ? (
            <span className={cn("text-sbkm-ink-600", large ? "text-sm" : "text-xs")}>
              zum Start: {metric.startText}
              {metric.delta ? (
                <>
                  {" · "}
                  <span className={cn("whitespace-nowrap font-semibold", DELTA_TONE[metric.delta.tone])}>
                    {metric.delta.text}
                  </span>
                </>
              ) : null}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
