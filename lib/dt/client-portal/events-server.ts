import "server-only";

/**
 * Kundenbereich "Ihre nächsten Termine": loading appointments and the e-mail to the project
 * lead when the client asks to move one. Used by the Termine slot, the admin section, the server
 * actions and the .ics route.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { getAppBaseUrl } from "@/lib/app-url";
import {
  buildClientEventRescheduleEmail,
  clientEventRescheduleRecipientKind,
  clientEventRescheduleRecipients,
} from "@/lib/dt/client-portal/event-emails";
import {
  CLIENT_EVENTS_SELECT,
  CLIENT_EVENTS_TABLE,
  clientEventFromRow,
  clientEventsFromRows,
  clientEventWhenText,
  isMissingClientEventsSchema,
  type ClientEvent,
  type ClientEventRescheduleRecipient,
} from "@/lib/dt/client-portal/events";
import { clientPortalHref } from "@/lib/dt/client-portal/tabs";
import { parseEmailList, sendEmail } from "@/lib/email/mailer";

export type ClientEventsLoadError = { message: string; missingTable: boolean };

type Loaded = { events: ClientEvent[]; error: ClientEventsLoadError | null };

function loadError(error: { code?: string; message: string }): ClientEventsLoadError {
  return { message: error.message, missingTable: isMissingClientEventsSchema(error) };
}

/**
 * For the Übersicht: exact appointments from `now` on and all approximate ones (RLS: members of
 * the organisation and platform admins). upcomingClientEvents picks and orders what is shown.
 */
export async function loadUpcomingClientEvents(
  supabase: SupabaseClient,
  organisationId: string,
  now: Date,
): Promise<Loaded> {
  const { data, error } = await supabase
    .from(CLIENT_EVENTS_TABLE)
    .select(CLIENT_EVENTS_SELECT)
    .eq("organisation_id", organisationId)
    .or(`starts_at.gte.${now.toISOString()},starts_at.is.null`)
    .order("starts_at", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) return { events: [], error: loadError(error) };
  return { events: clientEventsFromRows(data), error: null };
}

/** Admin section: every appointment of the organisation, past ones included. */
export async function loadClientEventsForAdmin(supabase: SupabaseClient, organisationId: string): Promise<Loaded> {
  const { data, error } = await supabase
    .from(CLIENT_EVENTS_TABLE)
    .select(CLIENT_EVENTS_SELECT)
    .eq("organisation_id", organisationId)
    .order("starts_at", { ascending: false, nullsFirst: true })
    .limit(300);
  if (error) return { events: [], error: loadError(error) };
  return { events: clientEventsFromRows(data), error: null };
}

/** One appointment by id (RLS decides whether this user may read it). */
export async function loadClientEvent(
  supabase: SupabaseClient,
  eventId: string,
): Promise<{ event: ClientEvent | null; error: ClientEventsLoadError | null }> {
  const { data, error } = await supabase
    .from(CLIENT_EVENTS_TABLE)
    .select(CLIENT_EVENTS_SELECT)
    .eq("id", eventId)
    .maybeSingle();
  if (error) return { event: null, error: loadError(error) };
  return { event: data ? clientEventFromRow(data as Record<string, unknown>) : null, error: null };
}

/** Absolute link to the organisation's Übersicht. */
export function clientEventsPortalUrl(organisationId: string): string {
  return `${getAppBaseUrl()}${clientPortalHref({ organisationId })}`;
}

/** Host of the app for .ics UIDs ("<event id>@<host>"). */
export function clientEventUidDomain(): string {
  try {
    return new URL(getAppBaseUrl()).hostname || "kundenbereich";
  } catch {
    return "kundenbereich";
  }
}

/** `recipient`: who the e-mail was meant for, so the client is told who has the request. */
export type NotifyResult = { sent: boolean; recipient: ClientEventRescheduleRecipient; reason?: string };

/**
 * "{Org} möchte „{Termin}“ verschieben: {Text}" to the project lead, else to
 * SURVEY_NOTIFICATIONS_TO. Best-effort: the request is already saved on the appointment (the
 * admin panel shows it either way); a mail problem is only reported back and logged.
 */
export async function notifyProjectLeadAboutReschedule(input: {
  event: Pick<ClientEvent, "id" | "organisationId" | "title" | "startsAt" | "approxLabel">;
  note: string;
  organisationName: string;
  projectLeadEmail: string | null;
  requesterEmail: string | null;
  userId: string;
}): Promise<NotifyResult> {
  const recipient = clientEventRescheduleRecipientKind(input.projectLeadEmail);
  const to = clientEventRescheduleRecipients(input.projectLeadEmail, parseEmailList(process.env.SURVEY_NOTIFICATIONS_TO));
  const mail = buildClientEventRescheduleEmail({
    organisationName: input.organisationName,
    eventTitle: input.event.title,
    whenText: clientEventWhenText(input.event),
    note: input.note,
    requesterEmail: input.requesterEmail,
    link: clientEventsPortalUrl(input.event.organisationId),
  });
  try {
    const result = await sendEmail({
      to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      replyTo: input.requesterEmail ?? undefined,
      context: {
        kind: "client_portal.event_reschedule",
        organisationId: input.event.organisationId,
        triggeredByUserId: input.userId,
        metadata: {
          eventId: input.event.id,
          recipient: recipient === "project_lead" ? "project_lead" : "survey_notifications_to",
        },
      },
    });
    return result.skipped ? { sent: false, recipient, reason: "Kein Empfänger hinterlegt." } : { sent: true, recipient };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "E-Mail-Versand fehlgeschlagen.";
    console.error("[client-portal] event reschedule notify:", reason);
    return { sent: false, recipient, reason };
  }
}
