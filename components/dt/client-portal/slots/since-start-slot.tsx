import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";

/**
 * Übersicht slot "Seit Start der Zusammenarbeit".
 *
 * TODO(Kundenbereich): what has happened since the order, e.g. figures since the start (later PR: KPIs).
 * Fill this file only; the Übersicht already renders it in its place. May become an async
 * server component. Add a `<SourceBadge ctx={ctx}>…</SourceBadge>` for admins.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function SinceStartSlot({ ctx }: ClientPortalBlockProps) {
  return null;
}
