"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { saveClientPortalBaselineAction } from "@/app/dashboard/kundenbereich/results-actions";
import { cn } from "@/components/dt/cn";
import { cpButtonPrimary, cpButtonSecondary } from "@/components/dt/client-portal/styles";
import { formatGermanMonthYear } from "@/lib/dt/client-portal/phases";
import {
  RESULT_METRICS,
  RESULT_METRIC_KEYS,
  baselineFromStatsMonth,
  baselineMonthOptions,
  defaultBaselineMonth,
  emptyBaseline,
  formatCount,
  parseBaselineField,
  type ClientPortalBaseline,
  type ResultMetricKey,
  type ResultStatsMonth,
} from "@/lib/dt/client-portal/results";

const labelClass = "text-xs font-semibold text-sbkm-navy";
const hintClass = "text-xs text-sbkm-ink-600";
const inputClass =
  "h-11 w-full min-w-0 rounded-[12px] border border-sbkm-ink-200 bg-white px-3 text-sm text-sbkm-navy focus:border-sbkm-navy focus:outline-none focus:ring-2 focus:ring-sbkm-navy/20";

type FieldValues = Record<ResultMetricKey, string>;

function toFields(baseline: ClientPortalBaseline): FieldValues {
  return Object.fromEntries(
    RESULT_METRIC_KEYS.map((key) => [key, baseline[key] === null ? "" : String(baseline[key])]),
  ) as FieldValues;
}

function statsValue(row: ResultStatsMonth, key: ResultMetricKey): number | null {
  if (key === "visitors") return row.visitors;
  if (key === "keywords_page1") return row.keywordsPage1;
  if (key === "keywords_top3") return row.keywordsTop3;
  return null;
}

/** Admin form of the "Ausgangswert" section. */
export function BaselineForm({
  organisationId,
  today,
  months,
  indexedPages,
  baselineMonth,
  baseline,
}: {
  organisationId: string;
  today: string;
  months: ResultStatsMonth[];
  indexedPages: number | null;
  baselineMonth: string | null;
  baseline: ClientPortalBaseline;
}) {
  const router = useRouter();
  const options = useMemo(
    () => baselineMonthOptions({ months, baselineMonth, today }),
    [months, baselineMonth, today],
  );
  const initialMonth = defaultBaselineMonth({ months, baselineMonth, today }) ?? options[0]?.value ?? "";
  const initialFields = useMemo(() => toFields(baseline), [baseline]);

  const [month, setMonth] = useState(initialMonth);
  const [fields, setFields] = useState<FieldValues>(initialFields);
  const [pending, startTransition] = useTransition();

  const monthStats = months.find((item) => item.month === month) ?? null;
  const changed =
    month !== initialMonth || RESULT_METRIC_KEYS.some((key) => fields[key] !== initialFields[key]);
  // Nothing saved yet: the pre-selected month alone may be saved too.
  const canSave = Boolean(month) && (changed || baselineMonth === null);
  const idPrefix = `cp-baseline-${organisationId}`;

  function takeFromStats() {
    const suggestion = baselineFromStatsMonth(months, month, indexedPages);
    if (suggestion) setFields(toFields(suggestion));
  }

  function save() {
    const values = emptyBaseline();
    for (const key of RESULT_METRIC_KEYS) {
      const parsed = parseBaselineField(fields[key]);
      if (parsed === "invalid") {
        toast.error(`${RESULT_METRICS[key].label}: bitte eine ganze Zahl ab 0 eintragen oder leer lassen.`);
        return;
      }
      values[key] = parsed;
    }
    startTransition(async () => {
      const result = await saveClientPortalBaselineAction({ organisationId, baselineMonth: month, baseline: values });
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
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-0 gap-1 sm:w-72">
          <label htmlFor={`${idPrefix}-month`} className={labelClass}>
            Monat des Ausgangswerts
          </label>
          <select
            id={`${idPrefix}-month`}
            className={inputClass}
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className={cn(cpButtonSecondary, "disabled:opacity-50")}
          disabled={!monthStats || pending}
          onClick={takeFromStats}
        >
          <Download className="size-4" aria-hidden />
          Aus Monatsdaten übernehmen
        </button>
        <p className={cn(hintClass, "min-h-11 max-w-xs content-center")}>
          „Seiten bei Google erfasst“ ist immer die heutige Zahl, nicht die des gewählten Monats.
        </p>
      </div>
      <p className={hintClass} aria-live="polite">
        {monthStats
          ? `Übernimmt Besucher und Suchbegriffe aus ${formatGermanMonthYear(month)}. Werte ohne Daten in diesem Monat bleiben leer.`
          : months.length === 0
            ? "Für diese Organisation gibt es noch keine Monatsdaten. Die Werte lassen sich von Hand eintragen."
            : `Für ${month ? formatGermanMonthYear(month) : "diesen Monat"} gibt es keine Monatsdaten. Bitte die Werte von Hand eintragen.`}
      </p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {RESULT_METRIC_KEYS.map((key) => {
          const fromStats = monthStats ? statsValue(monthStats, key) : null;
          const hint =
            key === "indexed_pages"
              ? indexedPages === null
                ? "Noch keine URL-Prüfung gespeichert"
                : `Heute: ${formatCount(indexedPages)}`
              : !monthStats
                ? "Keine Monatsdaten"
                : fromStats === null
                  ? "Keine Daten in diesem Monat"
                  : `Monatsdaten: ${formatCount(fromStats)}`;
          return (
            <div key={key} className="grid content-start gap-1">
              <label htmlFor={`${idPrefix}-${key}`} className={labelClass}>
                {RESULT_METRICS[key].label}
              </label>
              <input
                id={`${idPrefix}-${key}`}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                placeholder="leer = „–“"
                className={inputClass}
                value={fields[key]}
                onChange={(event) => setFields((prev) => ({ ...prev, [key]: event.target.value }))}
              />
              <span className={hintClass}>{hint}</span>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={!canSave || pending} className={cn(cpButtonPrimary, "disabled:opacity-50")}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
          Speichern
        </button>
        {changed && !pending ? (
          <button
            type="button"
            className={cpButtonSecondary}
            onClick={() => {
              setMonth(initialMonth);
              setFields(initialFields);
            }}
          >
            Verwerfen
          </button>
        ) : null}
        <span className={hintClass}>
          Der Kunde sieht immer „heute im Vergleich zum Ausgangswert“. Leere Felder zeigt der Kundenbereich als „–“.
        </span>
      </div>
    </form>
  );
}
