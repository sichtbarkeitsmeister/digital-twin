import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";

/**
 * Ergebnisse (`?tab=results`). Only reachable from go-live (stage "live"); before that the
 * nav item is greyed out and the page shows the Übersicht.
 *
 * TODO(Kundenbereich): results and KPIs (later PR). Fill this file only.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function ResultsTab({ ctx }: ClientPortalBlockProps) {
  return (
    <section>
      <h1 className="text-2xl font-bold tracking-tight">Ergebnisse</h1>
    </section>
  );
}
