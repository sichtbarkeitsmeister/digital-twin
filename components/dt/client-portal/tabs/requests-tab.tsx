import Link from "next/link";

import { cn } from "@/components/dt/cn";
import { ClientMessageComposeCard } from "@/components/dt/client-portal/messages/message-compose-card";
import { ClientMessageHistory } from "@/components/dt/client-portal/messages/message-history";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpMuted } from "@/components/dt/client-portal/styles";
import {
  CLIENT_MESSAGE_ADMIN_COMPOSE_NOTE,
  CLIENT_MESSAGE_COMPOSE_ANCHOR,
  CLIENT_MESSAGES_ADMIN_PATH,
  CLIENT_MESSAGES_MIGRATION_FILE,
} from "@/lib/dt/client-portal/messages";
import { loadClientMessages } from "@/lib/dt/client-portal/messages-server";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";
import { createClient } from "@/lib/supabase/server";

/**
 * Hilfe und Nachrichten (`?tab=requests`): write us a message, see every earlier message with
 * its status and our answer. "Nachricht schreiben" on the contact card links to the form
 * (`#nachricht-schreiben`). Answers are written in the admin panel and under
 * /dashboard/admin/kundenbereich-nachrichten. Platform admins see a note instead of the form:
 * they would write as themselves and mail the project lead.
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

      {ctx.isPlatformAdmin ? (
        <AdminComposeNote />
      ) : (
        <ClientMessageComposeCard organisationId={ctx.organisationId} />
      )}
      <ClientMessageHistory messages={loaded.items} loadError={loadError} />
    </div>
  );
}

/** Admin-only stand-in for the form, in the amber admin look; keeps the anchor for the contact card. */
function AdminComposeNote() {
  const [before, after] = CLIENT_MESSAGE_ADMIN_COMPOSE_NOTE.split("Postfach");
  return (
    <section
      id={CLIENT_MESSAGE_COMPOSE_ANCHOR}
      aria-label="Nachricht schreiben (Admin-Hinweis)"
      className="scroll-mt-4 rounded-[14px] border-2 border-dashed border-[#B36B00] bg-[#FFF8E8] px-4 py-3 text-sm text-[#7A4600]"
    >
      <p>
        {before}
        <Link href={CLIENT_MESSAGES_ADMIN_PATH} className="font-semibold text-sbkm-navy underline underline-offset-2">
          Postfach
        </Link>
        {after}
      </p>
    </section>
  );
}
