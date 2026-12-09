import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getAppBaseUrl } from "@/lib/app-url";
import {
  buildClientMessageReplyEmail,
  buildClientMessageTeamEmail,
  clientMessageTeamRecipients,
} from "@/lib/dt/client-portal/message-emails";
import {
  CLIENT_MESSAGES_SELECT,
  CLIENT_MESSAGES_TABLE,
  clientMessagesFromRows,
  isMissingClientMessagesTable,
  type ClientMessage,
  type ClientMessageAdminItem,
} from "@/lib/dt/client-portal/messages";
import { clientPortalHref } from "@/lib/dt/client-portal/tabs";
import { parseEmailList, sendEmail } from "@/lib/email/mailer";
import { organisationOptionLabel } from "@/lib/shared/organisation-option";

export type ClientMessagesLoadError = { message: string; missingTable: boolean };

type Loaded<T> = { items: T[]; error: ClientMessagesLoadError | null };

const MAX_MESSAGES = 200;

function loadError(error: { code?: string; message: string }): ClientMessagesLoadError {
  return { message: error.message, missingTable: isMissingClientMessagesTable(error) };
}

/** One organisation's messages, newest first (RLS: members of the org and platform admins). */
export async function loadClientMessages(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<Loaded<ClientMessage>> {
  const { data, error } = await supabase
    .from(CLIENT_MESSAGES_TABLE)
    .select(CLIENT_MESSAGES_SELECT)
    .eq("organisation_id", organisationId)
    .order("created_at", { ascending: false })
    .limit(MAX_MESSAGES);
  if (error) return { items: [], error: loadError(error) };
  return { items: clientMessagesFromRows(data), error: null };
}

/** E-mail per user id from `profiles` (platform admins may read every profile). */
async function loadAuthorEmails(supabase: SupabaseClient, userIds: string[]): Promise<Map<string, string>> {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  const emails = new Map<string, string>();
  if (ids.length === 0) return emails;
  const { data } = await supabase.from("profiles").select("id,email").in("id", ids);
  for (const row of (data ?? []) as Array<{ id?: unknown; email?: unknown }>) {
    if (typeof row.id === "string" && typeof row.email === "string" && row.email.trim()) {
      emails.set(row.id, row.email.trim());
    }
  }
  return emails;
}

/** Display name per organisation: Anzeigename from `dt_org_config`, else the organisation name. */
async function loadOrganisationNames(
  supabase: SupabaseClient,
  organisationIds: string[],
): Promise<Map<string, string>> {
  const ids = Array.from(new Set(organisationIds.filter(Boolean)));
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  const [orgs, configs] = await Promise.all([
    supabase.from("organisations").select("id,name").in("id", ids),
    supabase.from("dt_org_config").select("organisation_id,display_name").in("organisation_id", ids),
  ]);
  const displayNames = new Map<string, string>();
  for (const row of (configs.data ?? []) as Array<{ organisation_id?: unknown; display_name?: unknown }>) {
    if (typeof row.organisation_id === "string" && typeof row.display_name === "string") {
      displayNames.set(row.organisation_id, row.display_name);
    }
  }
  for (const row of (orgs.data ?? []) as Array<{ id?: unknown; name?: unknown }>) {
    if (typeof row.id !== "string") continue;
    names.set(
      row.id,
      organisationOptionLabel({
        id: row.id,
        name: typeof row.name === "string" ? row.name : "Organisation",
        displayName: displayNames.get(row.id) ?? null,
      }),
    );
  }
  return names;
}

export async function resolveClientMessageOrganisationName(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<string> {
  const names = await loadOrganisationNames(supabase, [organisationId]);
  return names.get(organisationId) ?? "Organisation";
}

/** Admin section of one organisation: its messages newest first, with author e-mails. */
export async function loadClientMessagesForAdmin(
  supabase: SupabaseClient,
  organisationId: string,
): Promise<Loaded<ClientMessageAdminItem>> {
  const loaded = await loadClientMessages(supabase, organisationId);
  if (loaded.error) return { items: [], error: loaded.error };
  const emails = await loadAuthorEmails(
    supabase,
    loaded.items.map((message) => message.authorUserId ?? ""),
  );
  return {
    items: loaded.items.map((message) => ({
      ...message,
      authorEmail: message.authorUserId ? (emails.get(message.authorUserId) ?? null) : null,
      organisationName: null,
    })),
    error: null,
  };
}

/** Admin page: every organisation's messages that are not done, oldest first. */
export async function loadOpenClientMessages(
  supabase: SupabaseClient,
): Promise<Loaded<ClientMessageAdminItem>> {
  const { data, error } = await supabase
    .from(CLIENT_MESSAGES_TABLE)
    .select(CLIENT_MESSAGES_SELECT)
    .neq("status", "erledigt")
    .order("created_at", { ascending: true })
    .limit(500);
  if (error) return { items: [], error: loadError(error) };
  const messages = clientMessagesFromRows(data);
  const [emails, names] = await Promise.all([
    loadAuthorEmails(
      supabase,
      messages.map((message) => message.authorUserId ?? ""),
    ),
    loadOrganisationNames(
      supabase,
      messages.map((message) => message.organisationId),
    ),
  ]);
  return {
    items: messages.map((message) => ({
      ...message,
      authorEmail: message.authorUserId ? (emails.get(message.authorUserId) ?? null) : null,
      organisationName: names.get(message.organisationId) ?? null,
    })),
    error: null,
  };
}

/**
 * Sidebar dot for platform admins: messages still "Eingegangen" across all organisations.
 * 0 when the table is missing or cannot be read, so the dashboard never breaks over it.
 */
export async function countNewClientMessages(supabase: SupabaseClient): Promise<number> {
  const { count, error } = await supabase
    .from(CLIENT_MESSAGES_TABLE)
    .select("id", { count: "exact", head: true })
    .eq("status", "eingegangen");
  if (error) return 0;
  return count ?? 0;
}

/** Absolute link to the organisation's "Hilfe und Nachrichten" tab. */
export function clientMessagesUrl(organisationId: string): string {
  return `${getAppBaseUrl()}${clientPortalHref({ organisationId, tab: "requests" })}`;
}

export type NotifyResult = { sent: boolean; reason?: string };

/** Best-effort: the message is saved either way; a mail problem is only logged. */
export async function notifyTeamAboutClientMessage(input: {
  message: ClientMessage;
  organisationName: string;
  projectLeadEmail: string | null;
  authorEmail: string | null;
  userId: string;
}): Promise<NotifyResult> {
  const to = clientMessageTeamRecipients(
    input.projectLeadEmail,
    parseEmailList(process.env.SURVEY_NOTIFICATIONS_TO),
  );
  const mail = buildClientMessageTeamEmail({
    organisationName: input.organisationName,
    kind: input.message.kind,
    body: input.message.body,
    authorEmail: input.authorEmail,
    link: clientMessagesUrl(input.message.organisationId),
  });
  try {
    const result = await sendEmail({
      to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      context: {
        kind: "client_portal.message",
        organisationId: input.message.organisationId,
        triggeredByUserId: input.userId,
        metadata: {
          messageId: input.message.id,
          messageKind: input.message.kind,
          recipient: input.projectLeadEmail?.trim() ? "project_lead" : "survey_notifications_to",
        },
      },
    });
    return result.skipped ? { sent: false, reason: "Kein Empfänger hinterlegt." } : { sent: true };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "E-Mail-Versand fehlgeschlagen.";
    console.error("[client-portal] message notify:", reason);
    return { sent: false, reason };
  }
}

/**
 * Best-effort: tells the author that there is an answer (with a short preview and the link).
 * `replyTo` (see clientMessageReplyToAddress) makes an answer to the mail reach a person.
 */
export async function notifyAuthorAboutReply(input: {
  supabase: SupabaseClient;
  message: ClientMessage;
  adminUserId: string;
  replyTo: string | null;
}): Promise<NotifyResult & { to: string | null }> {
  const { message } = input;
  if (!message.reply) return { sent: false, to: null, reason: "Keine Antwort." };
  if (!message.authorUserId) return { sent: false, to: null, reason: "Das Konto des Verfassers gibt es nicht mehr." };

  const emails = await loadAuthorEmails(input.supabase, [message.authorUserId]);
  const to = emails.get(message.authorUserId) ?? null;
  if (!to) return { sent: false, to: null, reason: "Keine E-Mail-Adresse des Verfassers gefunden." };

  const mail = buildClientMessageReplyEmail({
    kind: message.kind,
    createdAt: message.createdAt,
    reply: message.reply,
    link: clientMessagesUrl(message.organisationId),
  });
  try {
    const result = await sendEmail({
      to: [to],
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      replyTo: input.replyTo ?? undefined,
      context: {
        kind: "client_portal.message_reply",
        organisationId: message.organisationId,
        triggeredByUserId: input.adminUserId,
        metadata: { messageId: message.id, status: message.status, replyTo: input.replyTo },
      },
    });
    return result.skipped ? { sent: false, to, reason: "Kein Empfänger." } : { sent: true, to };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "E-Mail-Versand fehlgeschlagen.";
    console.error("[client-portal] reply notify:", reason);
    return { sent: false, to, reason };
  }
}
