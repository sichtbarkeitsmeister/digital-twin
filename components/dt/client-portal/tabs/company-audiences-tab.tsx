import { DigitalTwinCard } from "@/components/dt/client-portal/digital-twin-card";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";

/**
 * Ihr Unternehmen › Zielkunden (`?tab=audiences`). The digital twin card shows only when the
 * client booked it.
 *
 * TODO(Kundenbereich): the client's target customers (later PR). Fill this file only.
 */
export function CompanyAudiencesTab({ ctx }: ClientPortalBlockProps) {
  return (
    <div className="grid gap-4">
      <h2 className="text-lg font-bold">Zielkunden</h2>
      <DigitalTwinCard ctx={ctx} />
    </div>
  );
}
