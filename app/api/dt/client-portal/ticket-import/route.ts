import { NextResponse } from "next/server";
import { z } from "zod";

import { CLIENT_EVENTS_UPDATES_MIGRATION_FILE } from "@/lib/dt/client-portal/events";
import {
  readRequestBodyUpTo,
  readTicketImportFile,
  TICKET_IMPORT_MAX_BYTES,
  TicketImportFileError,
  type TicketImportParseResponse,
  type TicketSheet,
} from "@/lib/dt/client-portal/ticket-import";
import { loadImportedTicketRefs, loadTicketImportMapping } from "@/lib/dt/client-portal/updates-server";
import { requireAuthUser } from "@/lib/dt/db";
import { isPlatformAdmin } from "@/lib/dt/org-access";

function fail(message: string, status: number) {
  return NextResponse.json({ ok: false, message } satisfies TicketImportParseResponse, { status });
}

/** The file plus room for the multipart wrapping (boundaries, part headers, organisation id). */
const MAX_BODY_BYTES = TICKET_IMPORT_MAX_BYTES + 64 * 1024;

function tooLarge() {
  return fail(`Die Datei ist zu groß (höchstens ${Math.round(TICKET_IMPORT_MAX_BYTES / 1024 / 1024)} MB).`, 413);
}

/**
 * Admin section "Was wir gemacht haben" → "Ticket-Export importieren": reads the uploaded .xlsx or
 * .csv (first sheet, header row) and returns it with the saved column mapping and the ticket
 * numbers imported before. Nothing is saved here. A route rather than a server action, so files
 * above the 1 MB body limit of server actions work. Platform admins only.
 */
export async function POST(req: Request) {
  // Too large by its own account: refused before anything is read.
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return tooLarge();

  const auth = await requireAuthUser();
  if (!auth.ok || !auth.userId) return fail("Bitte erneut anmelden.", 401);
  if (!(await isPlatformAdmin(auth.supabase, auth.userId))) {
    return fail("Nur Plattform-Admins dürfen Ticket-Exporte importieren.", 403);
  }

  // Content-Length can be missing (chunked) or wrong, so the body is read with a cap rather
  // than handed to req.formData(), which would buffer all of it.
  const body = await readRequestBodyUpTo(req, MAX_BODY_BYTES);
  if (!body) return tooLarge();
  let form: FormData;
  try {
    form = await new Response(body, {
      headers: { "content-type": req.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    return fail("Bitte eine Datei auswählen.", 400);
  }
  const organisationId = z.string().uuid().safeParse(form.get("organisationId"));
  if (!organisationId.success) return fail("Ungültige Organisation.", 400);
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Bitte eine Datei auswählen.", 400);
  if (file.size > TICKET_IMPORT_MAX_BYTES) return tooLarge();

  let sheet: TicketSheet;
  try {
    sheet = await readTicketImportFile(new Uint8Array(await file.arrayBuffer()), file.name);
  } catch (err) {
    if (err instanceof TicketImportFileError) return fail(err.message, 400);
    console.error("[client-portal] ticket import: read failed", err instanceof Error ? err.message : err);
    return fail("Die Datei konnte nicht gelesen werden. Ist es eine Excel- oder CSV-Datei?", 400);
  }

  const [mapping, refs] = await Promise.all([
    loadTicketImportMapping(auth.supabase, organisationId.data),
    loadImportedTicketRefs(auth.supabase, organisationId.data),
  ]);
  const error = mapping.error ?? refs.error;
  if (error) {
    return fail(
      error.missingTable
        ? `Tabelle oder Spalte fehlt noch. Bitte ${CLIENT_EVENTS_UPDATES_MIGRATION_FILE} im Supabase SQL Editor ausführen.`
        : error.message,
      500,
    );
  }

  return NextResponse.json({
    ok: true,
    sheet,
    savedMapping: mapping.mapping,
    existingRefs: refs.refs,
  } satisfies TicketImportParseResponse);
}
