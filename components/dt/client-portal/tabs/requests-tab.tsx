import { cn } from "@/components/dt/cn";
import { ClientMessageComposeCard } from "@/components/dt/client-portal/messages/message-compose-card";
import { ClientMessageHistory } from "@/components/dt/client-portal/messages/message-history";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpMuted } from "@/components/dt/client-portal/styles";
import { CLIENT_MESSAGES_MIGRATION_FILE } from "@/lib/dt/client-portal/messages";
import { loadClientMessages } from "@/lib/dt/client-portal/messages-server";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";
import { createClient } from "@/lib/supabase/server";

/**
 * Hilfe und Nachrichten (`?tab=requests`): write us a message, see every earlier message with
 * its status and our answer. "Nachricht schreiben" on the contact card links to the form
 * (`#nachricht-schreiben`). Answers are written in the admin panel and under
 * /dashboard/admin/kundenbereich-nachrichten.
 */
export async function RequestsTab({ ctx }: ClientPortalBlockProps) {
  const supabase = await createClient();
  const loaded = await loadClientMessages(supabase, ctx.organisationId);

  let loadError: string | null = null;
  if (loaded.error) {
    loadError =
      ctx.isPlatformAdmin && loaded.error.missingTable
        ? `Die Tabelle fehlt noch. Bitte ${CLIENT_MESSAGES_MIGRATION_FILE} im Supabase SQL Editor ausführen.`
        : "Ihre Nachrichten konnten gerade nicht geladen werden. Bitte laden Sie die Seite in ein paar Minuten neu.";
  }

  return (
    <div className="grid grid-cols-1 gap-4">
      <section className="grid gap-2" aria-labelledby="client-portal-requests-title">
        <h1 id="client-portal-requests-title" className="text-2xl font-bold tracking-tight sm:text-[28px]">
          Ihre Fragen, Wünsche und Vorschläge
        </h1>
        <p className={cn("max-w-2xl text-sm", cpMuted)}>
          Schreiben Sie uns hier jederzeit. Darunter sehen Sie alles, was Sie uns geschickt haben, mit dem aktuellen
          Stand und unserer Antwort.
        </p>
        <SourceBadge ctx={ctx}>Nachrichten des Kunden · Antwort im Admin</SourceBadge>
      </section>

      <ClientMessageComposeCard organisationId={ctx.organisationId} />
      <ClientMessageHistory messages={loaded.items} loadError={loadError} />
    </div>
  );
}
