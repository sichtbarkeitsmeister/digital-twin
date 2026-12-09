"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { loadClientPortalSettings, requireClientPortalAccess } from "@/lib/dt/client-portal/access";
import { clientMessageReplyToAddress } from "@/lib/dt/client-portal/message-emails";
import {
  CLIENT_MESSAGE_ADMIN_COMPOSE_NOTE,
  CLIENT_MESSAGE_CONFLICT_MESSAGE,
  CLIENT_MESSAGE_RATE_LIMIT,
  CLIENT_MESSAGES_ADMIN_PATH,
  CLIENT_MESSAGES_MIGRATION_FILE,
  CLIENT_MESSAGES_SELECT,
  CLIENT_MESSAGES_TABLE,
  clientMessageFromRow,
  clientMessageInputSchema,
  clientMessageReplyInputSchema,
  clientMessageReplyUpdate,
  clientMessageSentConfirmation,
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

export type ClientMessageActionResult =
  | { ok: true; message: string }
  /** `conflict`: the form is stale (someone else saved in between); reload before saving. */
  | { ok: false; message: string; conflict?: boolean };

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

/** The client writes a new message. Platform admins answer instead (see the note in the tab). */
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
  // The tab hides the form for admins; this keeps them from writing as themselves via the action.
  if (access.isPlatformAdmin) return { ok: false, message: CLIENT_MESSAGE_ADMIN_COMPOSE_NOTE };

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
  const notified = await notifyTeamAboutClientMessage({
    message: saved,
    organisationName,
    projectLeadEmail: access.portal?.projectLeadEmail ?? null,
    authorEmail: auth.email,
    userId: auth.userId,
  });
  if (!notified.sent) {
    // Saved and listed in the admin inbox, but nobody got a mail: worth a look in the logs.
    console.warn("[client-portal] message saved, team not notified:", {
      organisationId: organisationId.data,
      messageId: saved.id,
      reason: notified.reason ?? "unbekannt",
    });
  }

  revalidatePath(CLIENT_PORTAL_PATH);
  revalidatePath(CLIENT_MESSAGES_ADMIN_PATH);
  return { ok: true, message: clientMessageSentConfirmation(notified.sent) };
}

/**
 * Platform admins: answer and/or set the status. Applies only to the row version the form was
 * loaded with, so a stale form cannot overwrite another admin's answer. A new answer e-mails
 * the author, with the answering admin (else the project lead) as Reply-To.
 */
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

  // Optimistic lock: no row matches when someone saved this message after the form loaded.
  const { data, error } = await auth.supabase
    .from(CLIENT_MESSAGES_TABLE)
    .update(update.row)
    .eq("id", messageId.data)
    .eq("updated_at", parsed.data.loadedUpdatedAt)
    .select(CLIENT_MESSAGES_SELECT)
    .maybeSingle();
  if (error) return { ok: false, message: dbErrorMessage(error) };
  const saved = data ? clientMessageFromRow(data as Record<string, unknown>) : null;
  if (!saved) return { ok: false, message: CLIENT_MESSAGE_CONFLICT_MESSAGE, conflict: true };

  revalidatePath(CLIENT_PORTAL_PATH);
  revalidatePath(CLIENT_MESSAGES_ADMIN_PATH);

  if (!update.notifyAuthor) return { ok: true, message: "Gespeichert." };

  let replyTo = clientMessageReplyToAddress(auth.email, null);
  if (!replyTo) {
    const portal = await loadClientPortalSettings(auth.supabase, saved.organisationId);
    replyTo = clientMessageReplyToAddress(null, portal.portal?.projectLeadEmail);
  }

  const notified = await notifyAuthorAboutReply({
    supabase: auth.supabase,
    message: saved,
    adminUserId: auth.userId,
    replyTo,
  });
  if (notified.sent) return { ok: true, message: `Gespeichert. ${notified.to} wurde per E-Mail informiert.` };
  return {
    ok: true,
    message: `Gespeichert. Die E-Mail an den Kunden ging nicht raus: ${notified.reason ?? "unbekannter Grund"}`,
  };
}
