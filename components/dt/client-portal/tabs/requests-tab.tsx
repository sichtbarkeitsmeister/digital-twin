import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";

/**
 * Hilfe und Nachrichten (`?tab=requests`). "Nachricht schreiben" on the contact card links here.
 *
 * TODO(Kundenbereich): messages to the project team (later PR). Fill this file only.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function RequestsTab({ ctx }: ClientPortalBlockProps) {
  return (
    <section>
      <h1 className="text-2xl font-bold tracking-tight">Hilfe und Nachrichten</h1>
    </section>
  );
}
