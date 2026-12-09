import { NextResponse } from "next/server";
import { z } from "zod";

import { requireClientPortalAccess } from "@/lib/dt/client-portal/access";
import {
  CLIENT_EVENT_DEFAULT_MINUTES,
  clientEventMetaText,
  utcIsoToBerlinLocal,
} from "@/lib/dt/client-portal/events";
import { clientEventsPortalUrl, clientEventUidDomain, loadClientEvent } from "@/lib/dt/client-portal/events-server";
import { buildIcsCalendar, icsFileName } from "@/lib/dt/client-portal/ics";
import { requireAuthUser } from "@/lib/dt/db";

const NOT_FOUND = "Diesen Termin gibt es nicht (mehr).";

/**
 * "In Kalender eintragen": one appointment as an .ics file (text/calendar). Same access as the
 * Kundenbereich: platform admins, and members while it is enabled for their organisation.
 * Approximate appointments ("ca. März 2027") have no time yet and get no file.
 */
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthUser();
  if (!auth.ok || !auth.userId) {
    return NextResponse.json({ ok: false, message: "Bitte melden Sie sich an." }, { status: 401 });
  }

  const { id } = await context.params;
  const eventId = z.string().uuid().safeParse(id);
  if (!eventId.success) return NextResponse.json({ ok: false, message: NOT_FOUND }, { status: 404 });

  // RLS: only members of the organisation and platform admins read the row.
  const loaded = await loadClientEvent(auth.supabase, eventId.data);
  if (loaded.error) {
    console.error("[client-portal] ics: load failed", loaded.error.message);
    return NextResponse.json({ ok: false, message: NOT_FOUND }, { status: 404 });
  }
  const event = loaded.event;
  if (!event) return NextResponse.json({ ok: false, message: NOT_FOUND }, { status: 404 });

  const access = await requireClientPortalAccess(auth.supabase, auth.userId, event.organisationId);
  if (!access.ok) return NextResponse.json({ ok: false, message: access.message }, { status: access.status });

  if (!event.startsAt) {
    return NextResponse.json(
      { ok: false, message: "Für diesen Termin gibt es noch keine genaue Uhrzeit." },
      { status: 409 },
    );
  }

  const start = new Date(event.startsAt);
  const end = new Date(start.getTime() + (event.durationMinutes ?? CLIENT_EVENT_DEFAULT_MINUTES) * 60_000);
  const description = [event.description, clientEventMetaText(event)].filter(Boolean).join("\n\n");
  const body = buildIcsCalendar({
    uid: `${event.id}@${clientEventUidDomain()}`,
    dtstamp: new Date(),
    start,
    end,
    summary: event.title,
    description,
    url: clientEventsPortalUrl(event.organisationId),
  });

  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${icsFileName(utcIsoToBerlinLocal(event.startsAt).slice(0, 10))}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
