import Link from "next/link";

import { cn } from "@/components/dt/cn";
import type { ClientPortalAdminSectionProps } from "@/components/dt/client-portal/admin/types";
import { ClientMessageReplyEditor } from "@/components/dt/client-portal/messages/message-reply-editor";
import { cpMuted } from "@/components/dt/client-portal/styles";
import {
  CLIENT_MESSAGES_ADMIN_PATH,
  CLIENT_MESSAGES_MIGRATION_FILE,
  CLIENT_MESSAGES_TABLE,
} from "@/lib/dt/client-portal/messages";
import { loadClientMessagesForAdmin } from "@/lib/dt/client-portal/messages-server";
import { createClient } from "@/lib/supabase/server";

/**
 * "Nachrichten des Kunden" in the admin panel: every message of this organisation, newest
 * first, each with a reply field and the status. The panel is rendered for platform admins
 * only; the save action checks it again.
 */
export async function MessagesSection({ ctx }: ClientPortalAdminSectionProps) {
  const supabase = await createClient();
  const loaded = await loadClientMessagesForAdmin(supabase, ctx.organisationId);

  if (loaded.error) {
    return (
      <p className="rounded-[12px] bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
        {loaded.error.missingTable
          ? `Die Tabelle ${CLIENT_MESSAGES_TABLE} fehlt noch. Bitte ${CLIENT_MESSAGES_MIGRATION_FILE} im Supabase SQL Editor ausführen.`
          : `Nachrichten konnten nicht geladen werden: ${loaded.error.message}`}
      </p>
    );
  }

  const open = loaded.items.filter((message) => message.status !== "erledigt").length;

  return (
    <div className="grid gap-3">
      <p className={cn("text-xs", cpMuted)}>
        {loaded.items.length === 0
          ? "Noch keine Nachrichten von diesem Kunden."
          : `${loaded.items.length} ${loaded.items.length === 1 ? "Nachricht" : "Nachrichten"}, davon ${open} offen.`}{" "}
        Alle offenen Nachrichten aller Kunden:{" "}
        <Link href={CLIENT_MESSAGES_ADMIN_PATH} className="font-semibold underline underline-offset-2">
          Kundenbereich-Nachrichten
        </Link>
      </p>
      {loaded.items.map((message) => (
        <ClientMessageReplyEditor key={`${message.id}:${message.updatedAt}`} message={message} />
      ))}
    </div>
  );
}
