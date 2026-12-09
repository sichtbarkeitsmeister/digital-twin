import { redirect } from "next/navigation";
import { Inbox } from "lucide-react";

import { ClientMessageReplyEditor } from "@/components/dt/client-portal/messages/message-reply-editor";
import { CLIENT_MESSAGES_MIGRATION_FILE, CLIENT_MESSAGES_TABLE } from "@/lib/dt/client-portal/messages";
import { loadOpenClientMessages } from "@/lib/dt/client-portal/messages-server";
import { clientPortalHref } from "@/lib/dt/client-portal/tabs";
import { isPlatformAdmin } from "@/lib/dt/org-access";
import { createClient } from "@/lib/supabase/server";

/**
 * Platform admins: every client message that is not "Erledigt", oldest first, across all
 * organisations. Setting a message to "Erledigt" removes it from this list.
 */
export default async function AdminClientPortalMessagesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  if (!(await isPlatformAdmin(supabase, user.id))) redirect("/dashboard");

  const loaded = await loadOpenClientMessages(supabase);

  return (
    <div className="mx-auto grid max-w-4xl gap-6">
      <header className="grid gap-1 border-b border-sbkm-navy/8 pb-6 dark:border-white/8">
        <h1 className="text-2xl font-bold tracking-tight text-sbkm-navy dark:text-white">Kundenbereich-Nachrichten</h1>
        <p className="max-w-2xl text-sm text-sbkm-ink-600 dark:text-white/60">
          Offene Fragen, Änderungswünsche und Probleme aus „Hilfe und Nachrichten“ aller Kunden, die älteste zuerst.
          Mit dem Status „Erledigt“ verschwindet eine Nachricht aus dieser Liste; im Kundenbereich bleibt sie mit Ihrer
          Antwort sichtbar.
        </p>
      </header>

      {loaded.error ? (
        <p className="rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
          {loaded.error.missingTable
            ? `Die Tabelle ${CLIENT_MESSAGES_TABLE} fehlt noch. Bitte ${CLIENT_MESSAGES_MIGRATION_FILE} im Supabase SQL Editor ausführen.`
            : `Nachrichten konnten nicht geladen werden: ${loaded.error.message}`}
        </p>
      ) : loaded.items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-[16px] border border-sbkm-ink-200 bg-white px-4 py-10 text-center text-sm text-sbkm-ink-600">
          <Inbox className="size-6 text-sbkm-ink-500" aria-hidden />
          <p className="font-semibold text-sbkm-navy">Keine offenen Nachrichten.</p>
          <p>Neue Nachrichten kommen auch per E-Mail an die Projektleitung.</p>
        </div>
      ) : (
        <>
          <p className="text-sm text-sbkm-ink-600 dark:text-white/60">
            {loaded.items.length} offene {loaded.items.length === 1 ? "Nachricht" : "Nachrichten"}
          </p>
          <ul className="grid gap-4">
            {loaded.items.map((message) => (
              <li key={`${message.id}:${message.updatedAt}`}>
                <ClientMessageReplyEditor
                  message={message}
                  portalHref={clientPortalHref({ organisationId: message.organisationId, tab: "requests" })}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
