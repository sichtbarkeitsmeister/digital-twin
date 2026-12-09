import type { ClientPortalAdminSectionProps } from "@/components/dt/client-portal/admin/types";
import { BaselineForm } from "@/components/dt/client-portal/results/baseline-form";
import { loadClientPortalResultsData } from "@/lib/dt/client-portal/load-results";
import { CLIENT_PORTAL_BASELINE_MIGRATION_FILE } from "@/lib/dt/client-portal/results";

/**
 * "Ausgangswert": the start values every Ergebnisse number is compared with. Month picker,
 * "Aus Monatsdaten übernehmen" and the four values by hand. Saving goes through
 * saveClientPortalBaselineAction, which checks the platform admin role again.
 */
export async function BaselineSection({ ctx, portalError }: ClientPortalAdminSectionProps) {
  if (portalError) {
    return <p className="text-sm text-sbkm-ink-600">Erst möglich, wenn der Kundenbereich oben geladen werden kann.</p>;
  }
  if (!ctx.hasPortalRow) {
    return <p className="text-sm text-sbkm-ink-600">Bitte zuerst oben den Kundenbereich anlegen.</p>;
  }

  const data = await loadClientPortalResultsData(ctx.organisationId);
  // Checked server-side from the session, not from the view context.
  if (!data.ok || !data.isPlatformAdmin) return null;

  if (data.baselineColumnsMissing) {
    return (
      <p className="rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
        Die Spalten für den Ausgangswert fehlen noch. Bitte {CLIENT_PORTAL_BASELINE_MIGRATION_FILE} im Supabase SQL
        Editor ausführen.
      </p>
    );
  }

  return (
    <div className="grid gap-3">
      {data.loadError ? (
        <p className="rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
          Monatsdaten konnten nicht vollständig geladen werden: {data.loadError}
        </p>
      ) : null}
      <BaselineForm
        key={`${ctx.organisationId}:${ctx.portal.updatedAt ?? ""}`}
        organisationId={ctx.organisationId}
        today={ctx.today}
        months={data.months}
        indexedPages={data.indexedPages}
        baselineMonth={data.baselineMonth}
        baseline={data.baseline}
      />
    </div>
  );
}
