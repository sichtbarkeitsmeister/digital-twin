"use server";

/**
 * Kundenbereich "Ihre nächsten Termine": the client asks to move an appointment; platform admins
 * manage appointments. Every admin action checks `isPlatformAdmin` here on the server (RLS checks
 * it again). The client action refuses platform admins: they only preview the Kundenbereich, and
 * a click would mail the project lead as if the client had asked.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireClientPortalAccess } from "@/lib/dt/client-portal/access";
import {
  CLIENT_EVENT_ADMIN_RESCHEDULE_NOTE,
  CLIENT_EVENT_CLEAR_RESCHEDULE,
  CLIENT_EVENT_CONFLICT_MESSAGE,
  CLIENT_EVENT_GENERIC_CLIENT_ERROR,
  CLIENT_EVENT_RESCHEDULE_RPC,
  CLIENT_EVENTS_SELECT,
  CLIENT_EVENTS_TABLE,
  clientEventClientErrorMessage,
  clientEventErrorMessage,
  clientEventFromRow,
  clientEventInputSchema,
  clientEventRescheduleConfirmation,
  clientEventRescheduleNoteSchema,
  clientEventRowFromInput,
  clientEventUpdateRow,
  loadedUpdatedAtSchema,
  type ClientEventInput,
} from "@/lib/dt/client-portal/events";
import { loadClientEvent, notifyProjectLeadAboutReschedule } from "@/lib/dt/client-portal/events-server";
import { resolveClientMessageOrganisationName } from "@/lib/dt/client-portal/messages-server";
import { CLIENT_PORTAL_PATH } from "@/lib/dt/client-portal/tabs";
import { isPlatformAdmin } from "@/lib/dt/org-access";
import { createClient } from "@/lib/supabase/server";

export type ClientEventActionResult =
  | { ok: true; message: string }
  /** `conflict`: the form is stale (someone saved in between); reload before saving. */
  | { ok: false; message: string; conflict?: boolean };

const uuid = z.string().uuid();

async function currentUser() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user?.id) return null;
  return { supabase, userId: user.id, email: user.email ?? null };
}

function done(message: string): ClientEventActionResult {
  revalidatePath(CLIENT_PORTAL_PATH);
  return { ok: true, message };
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/**
 * "Verschieben" → "Anfrage senden": saves the wish on the appointment
 * (client_request_event_reschedule), then mails the project lead. The confirmation only says
 * the project lead knows when the mail actually went out.
 */
export async function requestClientEventRescheduleAction(input: {
  organisationId: string;
  eventId: string;
  note: string;
}): Promise<ClientEventActionResult> {
  const organisationId = uuid.safeParse(input.organisationId);
  const eventId = uuid.safeParse(input.eventId);
  if (!organisationId.success || !eventId.success) {
    return { ok: false, message: "Diesen Termin gibt es nicht mehr. Bitte laden Sie die Seite neu." };
  }
  const note = clientEventRescheduleNoteSchema.safeParse(input.note);
  if (!note.success) return { ok: false, message: note.error.issues[0]?.message ?? "Bitte prüfen Sie Ihre Eingabe." };

  const auth = await currentUser();
  if (!auth) return { ok: false, message: "Bitte melden Sie sich erneut an." };

  const access = await requireClientPortalAccess(auth.supabase, auth.userId, organisationId.data);
  if (!access.ok) return { ok: false, message: access.message };
  if (access.isPlatformAdmin) return { ok: false, message: CLIENT_EVENT_ADMIN_RESCHEDULE_NOTE };

  // Read first (RLS), so an id of another organisation never reaches the function.
  const loaded = await loadClientEvent(auth.supabase, eventId.data);
  if (loaded.error) {
    console.error("[client-portal] reschedule: load failed", loaded.error.message);
    return { ok: false, message: CLIENT_EVENT_GENERIC_CLIENT_ERROR };
  }
  if (!loaded.event || loaded.event.organisationId !== organisationId.data) {
    return { ok: false, message: "Diesen Termin gibt es nicht mehr. Bitte laden Sie die Seite neu." };
  }

  const { data, error } = await auth.supabase.rpc(CLIENT_EVENT_RESCHEDULE_RPC, {
    p_event_id: eventId.data,
    p_note: note.data,
  });
  if (error) {
    console.error("[client-portal] reschedule failed", error.message);
    return { ok: false, message: clientEventClientErrorMessage(error) };
  }
  const result = (Array.isArray(data) ? data[0] : data) as { changed?: unknown } | null | undefined;
  if (!result) return { ok: false, message: CLIENT_EVENT_GENERIC_CLIENT_ERROR };

  revalidatePath(CLIENT_PORTAL_PATH);

  // Asked again within a few minutes (double click, second tab): the first request stands.
  if (result.changed !== true) return { ok: true, message: clientEventRescheduleConfirmation(null) };

  const organisationName = await resolveClientMessageOrganisationName(auth.supabase, organisationId.data);
  const notified = await notifyProjectLeadAboutReschedule({
    event: loaded.event,
    note: note.data,
    organisationName,
    projectLeadEmail: access.portal?.projectLeadEmail ?? null,
    requesterEmail: auth.email,
    userId: auth.userId,
  });
  if (!notified.sent) {
    // Saved and shown in the admin panel, but nobody got a mail: worth a look in the logs.
    console.warn("[client-portal] reschedule saved, project lead not notified:", {
      organisationId: organisationId.data,
      eventId: eventId.data,
      reason: notified.reason ?? "unbekannt",
    });
  }
  return { ok: true, message: clientEventRescheduleConfirmation(notified.sent ? notified.recipient : null) };
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

async function requireAdmin(organisationIdRaw: string) {
  const organisationId = uuid.safeParse(organisationIdRaw);
  if (!organisationId.success) return { ok: false as const, message: "Ungültige Organisation." };
  const auth = await currentUser();
  if (!auth) return { ok: false as const, message: "Bitte erneut anmelden." };
  if (!(await isPlatformAdmin(auth.supabase, auth.userId))) {
    return { ok: false as const, message: "Nur Plattform-Admins dürfen Termine bearbeiten." };
  }
  return { ok: true as const, supabase: auth.supabase, userId: auth.userId, organisationId: organisationId.data };
}

function parseEvent(input: ClientEventInput) {
  const parsed = clientEventInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  return { ok: true as const, data: parsed.data };
}

export async function createClientEventAction(input: {
  organisationId: string;
  event: ClientEventInput;
}): Promise<ClientEventActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const parsed = parseEvent(input.event);
  if (!parsed.ok) return parsed;

  const { error } = await gate.supabase.from(CLIENT_EVENTS_TABLE).insert({
    ...clientEventRowFromInput(parsed.data),
    organisation_id: gate.organisationId,
    created_by: gate.userId,
  });
  if (error) return { ok: false, message: clientEventErrorMessage(error) };
  return done("Termin angelegt.");
}

/**
 * Saves only against the version the form was loaded with. Moving the appointment clears the
 * client's request to move it (the new time is the answer).
 */
export async function updateClientEventAction(input: {
  organisationId: string;
  eventId: string;
  event: ClientEventInput;
  loadedUpdatedAt: string;
}): Promise<ClientEventActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const eventId = uuid.safeParse(input.eventId);
  if (!eventId.success) return { ok: false, message: "Ungültiger Termin." };
  const loadedUpdatedAt = loadedUpdatedAtSchema.safeParse(input.loadedUpdatedAt);
  if (!loadedUpdatedAt.success) return { ok: false, message: CLIENT_EVENT_CONFLICT_MESSAGE, conflict: true };
  const parsed = parseEvent(input.event);
  if (!parsed.ok) return parsed;

  const previous = await loadClientEvent(gate.supabase, eventId.data);
  if (previous.error) return { ok: false, message: clientEventErrorMessage(previous.error) };
  if (!previous.event || previous.event.organisationId !== gate.organisationId) {
    return { ok: false, message: "Diesen Termin gibt es nicht mehr. Bitte neu laden.", conflict: true };
  }

  const { data, error } = await gate.supabase
    .from(CLIENT_EVENTS_TABLE)
    .update(clientEventUpdateRow(previous.event, parsed.data))
    .eq("id", eventId.data)
    .eq("organisation_id", gate.organisationId)
    .eq("updated_at", loadedUpdatedAt.data)
    .select(CLIENT_EVENTS_SELECT)
    .maybeSingle();
  if (error) return { ok: false, message: clientEventErrorMessage(error) };
  if (!data || !clientEventFromRow(data as Record<string, unknown>)) {
    return { ok: false, message: CLIENT_EVENT_CONFLICT_MESSAGE, conflict: true };
  }
  return done("Termin gespeichert.");
}

/** "Anfrage erledigt": the client's request to move it was handled another way. */
export async function clearClientEventRescheduleAction(input: {
  organisationId: string;
  eventId: string;
  loadedUpdatedAt: string;
}): Promise<ClientEventActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const eventId = uuid.safeParse(input.eventId);
  if (!eventId.success) return { ok: false, message: "Ungültiger Termin." };
  const loadedUpdatedAt = loadedUpdatedAtSchema.safeParse(input.loadedUpdatedAt);
  if (!loadedUpdatedAt.success) return { ok: false, message: CLIENT_EVENT_CONFLICT_MESSAGE, conflict: true };

  const { data, error } = await gate.supabase
    .from(CLIENT_EVENTS_TABLE)
    .update(CLIENT_EVENT_CLEAR_RESCHEDULE)
    .eq("id", eventId.data)
    .eq("organisation_id", gate.organisationId)
    .eq("updated_at", loadedUpdatedAt.data)
    .select("id");
  if (error) return { ok: false, message: clientEventErrorMessage(error) };
  if (!data || data.length === 0) return { ok: false, message: CLIENT_EVENT_CONFLICT_MESSAGE, conflict: true };
  return done("Anfrage als erledigt markiert.");
}

export async function deleteClientEventAction(input: {
  organisationId: string;
  eventId: string;
}): Promise<ClientEventActionResult> {
  const gate = await requireAdmin(input.organisationId);
  if (!gate.ok) return gate;
  const eventId = uuid.safeParse(input.eventId);
  if (!eventId.success) return { ok: false, message: "Ungültiger Termin." };

  const { error } = await gate.supabase
    .from(CLIENT_EVENTS_TABLE)
    .delete()
    .eq("id", eventId.data)
    .eq("organisation_id", gate.organisationId);
  if (error) return { ok: false, message: clientEventErrorMessage(error) };
  return done("Termin gelöscht.");
}
