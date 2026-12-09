"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireClientPortalAccess } from "@/lib/dt/client-portal/access";
import {
  CLIENT_MESSAGE_RATE_LIMIT,
  CLIENT_MESSAGES_MIGRATION_FILE,
  CLIENT_MESSAGES_SELECT,
  CLIENT_MESSAGES_TABLE,
  clientMessageFromRow,
  clientMessageInputSchema,
  clientMessageReplyInputSchema,
  clientMessageReplyUpdate,
  isMissingClientMessagesTable,
  type ClientMessageInput,
  type ClientMessageReplyInput,
} from "@/lib/dt/client-portal/messages";
import {
  notifyAuthorAboutReply,
  notifyTeamAboutClientMessage,
  resolveClientMessageOrganisationName,
} from "@/lib/dt/client-portal/messages-server";
import { CLIENT_PORTAL_PATH } from "@/lib/dt/client-portal/tabs";
import { isPlatformAdmin } from "@/lib/dt/org-access";
import { createClient } from "@/lib/supabase/server";

/** Admin overview of open messages across all organisations. */
const ADMIN_MESSAGES_PATH = "/dashboard/admin/kundenbereich-nachrichten";

export type ClientMessageActionResult = { ok: true; message: string } | { ok: false; message: string };

const uuidSchema = z.string().uuid();

function dbErrorMessage(error: { code?: string; message: string }): string {
  if (isMissingClientMessagesTable(error)) {
    return `Die Tabelle fehlt noch. Bitte ${CLIENT_MESSAGES_MIGRATION_FILE} im Supabase SQL Editor ausführen.`;
  }
  return error.message;
}

async function currentUser() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user?.id) return null;
  return { supabase, userId: user.id, email: user.email ?? null };
}

/** Client (or a platform admin on the client's behalf) writes a new message. */
export async function sendClientMessageAction(input: {
  organisationId: string;
  message: ClientMessageInput;
}): Promise<ClientMessageActionResult> {
  const organisationId = uuidSchema.safeParse(input.organisationId);
  if (!organisationId.success) return { ok: false, message: "Ungültige Organisation." };

  const parsed = clientMessageInputSchema.safeParse(input.message);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }

  const auth = await currentUser();
  if (!auth) return { ok: false, message: "Bitte melden Sie sich erneut an." };

  const access = await requireClientPortalAccess(auth.supabase, auth.userId, organisationId.data);
  if (!access.ok) return { ok: false, message: access.message };

  const since = new Date(Date.now() - CLIENT_MESSAGE_RATE_LIMIT.minutes * 60_000).toISOString();
  const recent = await auth.supabase
    .from(CLIENT_MESSAGES_TABLE)
    .select("id", { count: "exact", head: true })
    .eq("organisation_id", organisationId.data)
    .eq("author_user_id", auth.userId)
    .gte("created_at", since);
  if (recent.error) return { ok: false, message: dbErrorMessage(recent.error) };
  if ((recent.count ?? 0) >= CLIENT_MESSAGE_RATE_LIMIT.count) {
    return {
      ok: false,
      message: "Sie haben uns gerade viele Nachrichten geschickt. Bitte versuchen Sie es in ein paar Minuten noch einmal.",
    };
  }

  // RLS: members insert only as themselves, status "eingegangen", without an answer.
  const { data, error } = await auth.supabase
    .from(CLIENT_MESSAGES_TABLE)
    .insert({
      organisation_id: organisationId.data,
      author_user_id: auth.userId,
      kind: parsed.data.kind,
      body: parsed.data.body,
    })
    .select(CLIENT_MESSAGES_SELECT)
    .single();
  if (error) return { ok: false, message: dbErrorMessage(error) };
  const saved = clientMessageFromRow(data as Record<string, unknown>);
  if (!saved) return { ok: false, message: "Die Nachricht konnte nicht gespeichert werden." };

  const organisationName = await resolveClientMessageOrganisationName(auth.supabase, organisationId.data);
  await notifyTeamAboutClientMessage({
    message: saved,
    organisationName,
    projectLeadEmail: access.portal?.projectLeadEmail ?? null,
    authorEmail: auth.email,
    userId: auth.userId,
  });

  revalidatePath(CLIENT_PORTAL_PATH);
  revalidatePath(ADMIN_MESSAGES_PATH);
  return { ok: true, message: "Gesendet. Ihr Team wurde informiert." };
}

/** Platform admins: answer and/or set the status. A new answer e-mails the author. */
export async function saveClientMessageReplyAction(input: {
  messageId: string;
  reply: ClientMessageReplyInput;
}): Promise<ClientMessageActionResult> {
  const messageId = uuidSchema.safeParse(input.messageId);
  if (!messageId.success) return { ok: false, message: "Ungültige Nachricht." };

  const parsed = clientMessageReplyInputSchema.safeParse(input.reply);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }

  const auth = await currentUser();
  if (!auth) return { ok: false, message: "Bitte melden Sie sich erneut an." };
  if (!(await isPlatformAdmin(auth.supabase, auth.userId))) {
    return { ok: false, message: "Nur Plattform-Admins dürfen Nachrichten beantworten." };
  }

  const existing = await auth.supabase
    .from(CLIENT_MESSAGES_TABLE)
    .select(CLIENT_MESSAGES_SELECT)
    .eq("id", messageId.data)
    .maybeSingle();
  if (existing.error) return { ok: false, message: dbErrorMessage(existing.error) };
  const previous = existing.data ? clientMessageFromRow(existing.data as Record<string, unknown>) : null;
  if (!previous) return { ok: false, message: "Diese Nachricht gibt es nicht mehr." };

  const update = clientMessageReplyUpdate(previous, parsed.data, auth.userId, new Date().toISOString());

  const { data, error } = await auth.supabase
    .from(CLIENT_MESSAGES_TABLE)
    .update(update.row)
    .eq("id", messageId.data)
    .select(CLIENT_MESSAGES_SELECT)
    .maybeSingle();
  if (error) return { ok: false, message: dbErrorMessage(error) };
  const saved = data ? clientMessageFromRow(data as Record<string, unknown>) : null;
  if (!saved) return { ok: false, message: "Die Nachricht konnte nicht gespeichert werden." };

  revalidatePath(CLIENT_PORTAL_PATH);
  revalidatePath(ADMIN_MESSAGES_PATH);

  if (!update.notifyAuthor) return { ok: true, message: "Gespeichert." };

  const notified = await notifyAuthorAboutReply({
    supabase: auth.supabase,
    message: saved,
    adminUserId: auth.userId,
  });
  if (notified.sent) return { ok: true, message: `Gespeichert. ${notified.to} wurde per E-Mail informiert.` };
  return {
    ok: true,
    message: `Gespeichert. Die E-Mail an den Kunden ging nicht raus: ${notified.reason ?? "unbekannter Grund"}`,
  };
}
