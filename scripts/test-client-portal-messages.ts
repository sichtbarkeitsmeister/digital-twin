/**
 * Kundenbereich, Hilfe und Nachrichten: row mapping, titles, input checks, reply updates and
 * the two e-mails.
 * Run: npx tsx scripts/test-client-portal-messages.ts
 */
import assert from "node:assert/strict";

import {
  buildClientMessageReplyEmail,
  buildClientMessageTeamEmail,
  clientMessageReplyToAddress,
  clientMessageTeamRecipients,
} from "../lib/dt/client-portal/message-emails";
import {
  CLIENT_MESSAGE_KIND_LABELS,
  CLIENT_MESSAGE_MAX_LENGTH,
  CLIENT_MESSAGE_STATUS_LABELS,
  clientMessageFromRow,
  clientMessageInputSchema,
  clientMessagePreview,
  clientMessageReplyInputSchema,
  clientMessageReplyUpdate,
  clientMessageRest,
  clientMessagesFromRows,
  clientMessageSentConfirmation,
  clientMessageTitle,
  formatClientMessageDate,
  formatClientMessageDateTime,
  isMissingClientMessagesTable,
} from "../lib/dt/client-portal/messages";

// --- Labels -------------------------------------------------------------------

assert.deepEqual(Object.values(CLIENT_MESSAGE_KIND_LABELS), ["Frage", "Änderungswunsch", "Problem mit der Website"]);
assert.deepEqual(Object.values(CLIENT_MESSAGE_STATUS_LABELS), ["Eingegangen", "In Arbeit", "Erledigt"]);

// --- Row mapping ------------------------------------------------------------------

const row = {
  id: "11111111-1111-4111-8111-111111111111",
  organisation_id: "22222222-2222-4222-8222-222222222222",
  author_user_id: "33333333-3333-4333-8333-333333333333",
  kind: "aenderung",
  body: "Telefonnummer ändern\nBitte die neue Nummer 0123 456 eintragen.",
  status: "in_arbeit",
  reply: null,
  replied_by: null,
  replied_at: null,
  created_at: "2026-12-09T13:05:00+00:00",
  updated_at: "2026-12-09T14:00:00+00:00",
};
const message = clientMessageFromRow(row);
assert.ok(message);
assert.equal(message.kind, "aenderung");
assert.equal(message.status, "in_arbeit");
assert.equal(message.reply, null);
assert.equal(message.authorUserId, row.author_user_id);
assert.equal(message.updatedAt, row.updated_at);

// Unknown values fall back; empty reply counts as no reply; missing id drops the row.
const odd = clientMessageFromRow({ ...row, kind: "x", status: "y", reply: "  ", updated_at: null });
assert.ok(odd);
assert.equal(odd.kind, "frage");
assert.equal(odd.status, "eingegangen");
assert.equal(odd.reply, null);
assert.equal(odd.updatedAt, row.created_at);
assert.equal(clientMessageFromRow({ ...row, id: null }), null);
assert.equal(clientMessagesFromRows([row, { ...row, organisation_id: "" }, null]).length, 1);
assert.equal(clientMessagesFromRows(null).length, 0);

// --- Title, rest, preview ---------------------------------------------------------

assert.equal(clientMessageTitle(row.body), "Telefonnummer ändern");
assert.equal(clientMessageRest(row.body), "Bitte die neue Nummer 0123 456 eintragen.");
assert.equal(clientMessageTitle("\n\n   Hallo    Team  \nzweite Zeile"), "Hallo Team");
assert.equal(clientMessageRest("\n\n   Hallo    Team  \nzweite Zeile\n\n"), "zweite Zeile");
assert.equal(clientMessageRest("Nur eine Zeile"), "");
assert.equal(clientMessageTitle("   "), "(ohne Text)");
const long = clientMessageTitle("a".repeat(300), 50);
assert.equal(long.length, 50);
assert.ok(long.endsWith("…"));
assert.equal(clientMessagePreview("Erste Zeile\n\nzweite   Zeile"), "Erste Zeile zweite Zeile");
assert.ok(clientMessagePreview("x".repeat(500), 140).length <= 140);

// --- Dates (German time) ------------------------------------------------------------

assert.equal(formatClientMessageDate("2026-12-09T23:30:00Z"), "10.12.2026");
assert.equal(formatClientMessageDateTime("2026-12-09T13:05:00Z"), "09.12.2026, 14:05");
assert.equal(formatClientMessageDate("kein Datum"), "");

// --- Input checks ---------------------------------------------------------------

assert.deepEqual(clientMessageInputSchema.parse({ kind: "problem", body: "  Seite lädt nicht  " }), {
  kind: "problem",
  body: "Seite lädt nicht",
});
assert.equal(clientMessageInputSchema.safeParse({ kind: "problem", body: "   \n " }).success, false);
assert.equal(clientMessageInputSchema.safeParse({ kind: "lob", body: "Danke" }).success, false);
assert.equal(
  clientMessageInputSchema.safeParse({ kind: "frage", body: "x".repeat(CLIENT_MESSAGE_MAX_LENGTH + 1) }).success,
  false,
);
const loadedUpdatedAt = "2026-12-09T14:00:00.123456+00:00";
assert.equal(
  clientMessageReplyInputSchema.safeParse({ status: "erledigt", reply: "", replyEdited: false, loadedUpdatedAt }).success,
  true,
);
assert.equal(
  clientMessageReplyInputSchema.safeParse({ status: "offen", reply: "", replyEdited: false, loadedUpdatedAt }).success,
  false,
);
// The form must say which version it was loaded with.
assert.equal(clientMessageReplyInputSchema.safeParse({ status: "erledigt", reply: "", replyEdited: false }).success, false);
assert.equal(
  clientMessageReplyInputSchema.safeParse({ status: "erledigt", reply: "", replyEdited: false, loadedUpdatedAt: "gestern" })
    .success,
  false,
);
// The exact string goes into the update filter, so it must come back unchanged.
assert.equal(
  clientMessageReplyInputSchema.parse({ status: "erledigt", reply: "", replyEdited: false, loadedUpdatedAt }).loadedUpdatedAt,
  loadedUpdatedAt,
);

// --- Confirmation after sending ---------------------------------------------------------

assert.equal(clientMessageSentConfirmation(true), "Gesendet. Ihr Team wurde informiert.");
assert.equal(clientMessageSentConfirmation(false), "Ihre Nachricht ist bei uns eingegangen.");

// --- Reply updates ------------------------------------------------------------------

const now = "2026-12-10T09:00:00.000Z";
const admin = "44444444-4444-4444-8444-444444444444";

// First answer: sets reply, who and when; notifies.
let update = clientMessageReplyUpdate(
  { reply: null },
  { status: "in_arbeit", reply: "  Machen wir.  ", replyEdited: true },
  admin,
  now,
);
assert.deepEqual(update.row, { status: "in_arbeit", reply: "Machen wir.", replied_by: admin, replied_at: now });
assert.equal(update.notifyAuthor, true);

// Only the status changes: no reply columns, no e-mail.
update = clientMessageReplyUpdate(
  { reply: "Machen wir." },
  { status: "erledigt", reply: "Machen wir. ", replyEdited: false },
  admin,
  now,
);
assert.deepEqual(update.row, { status: "erledigt" });
assert.equal(update.notifyAuthor, false);

// Stale form of another admin (loaded before the answer, field untouched, so it sends ""):
// the stored answer stays. (The version check in the action rejects such a form anyway.)
update = clientMessageReplyUpdate({ reply: "Machen wir." }, { status: "erledigt", reply: "", replyEdited: false }, admin, now);
assert.deepEqual(update.row, { status: "erledigt" });
assert.equal(update.notifyAuthor, false);

// Field edited, but back to the stored text: nothing to change.
update = clientMessageReplyUpdate(
  { reply: "Machen wir." },
  { status: "in_arbeit", reply: "Machen wir.", replyEdited: true },
  admin,
  now,
);
assert.deepEqual(update.row, { status: "in_arbeit" });
assert.equal(update.notifyAuthor, false);

// Changed answer: notifies again.
update = clientMessageReplyUpdate(
  { reply: "Machen wir." },
  { status: "erledigt", reply: "Erledigt, siehe Website.", replyEdited: true },
  admin,
  now,
);
assert.equal(update.row.reply, "Erledigt, siehe Website.");
assert.equal(update.notifyAuthor, true);

// Answer deliberately removed: clears who and when; no e-mail.
update = clientMessageReplyUpdate({ reply: "Machen wir." }, { status: "in_arbeit", reply: "", replyEdited: true }, admin, now);
assert.deepEqual(update.row, { status: "in_arbeit", reply: null, replied_by: null, replied_at: null });
assert.equal(update.notifyAuthor, false);

// --- Missing table ------------------------------------------------------------------

assert.equal(isMissingClientMessagesTable({ code: "42P01" }), true);
assert.equal(isMissingClientMessagesTable({ code: "PGRST205" }), true);
assert.equal(
  isMissingClientMessagesTable({ message: 'relation "public.dt_client_messages" does not exist' }),
  true,
);
assert.equal(isMissingClientMessagesTable({ code: "42501", message: "permission denied" }), false);
assert.equal(isMissingClientMessagesTable(null), false);

// --- Recipients -----------------------------------------------------------------------

assert.deepEqual(clientMessageTeamRecipients(" lead@example.com ", ["team@example.com"]), ["lead@example.com"]);
assert.deepEqual(clientMessageTeamRecipients("", ["a@example.com", " a@example.com", "b@example.com"]), [
  "a@example.com",
  "b@example.com",
]);
assert.deepEqual(clientMessageTeamRecipients(null, []), []);

// --- Reply-To of the answer mail --------------------------------------------------------

assert.equal(clientMessageReplyToAddress(" admin@sbkm.example ", "lead@sbkm.example"), "admin@sbkm.example");
assert.equal(clientMessageReplyToAddress(null, "lead@sbkm.example"), "lead@sbkm.example");
assert.equal(clientMessageReplyToAddress("", " lead@sbkm.example "), "lead@sbkm.example");
assert.equal(clientMessageReplyToAddress("kein-at-zeichen", "lead@sbkm.example"), "lead@sbkm.example");
assert.equal(clientMessageReplyToAddress("a@b.de\r\nBcc: x@y.de", null), null, "no header injection");
assert.equal(clientMessageReplyToAddress("Name <a@b.de>", null), null);
assert.equal(clientMessageReplyToAddress(null, undefined), null);

// --- E-mail to the team -------------------------------------------------------------

const link = "https://app.example.com/dashboard/kundenbereich?org=22222222-2222-4222-8222-222222222222&tab=requests";
const team = buildClientMessageTeamEmail({
  organisationName: "Muster <Bau> GmbH",
  kind: "problem",
  body: "Kontaktformular geht nicht.\nFehler 500.",
  authorEmail: "kunde@example.com",
  link,
});
assert.equal(team.subject, "Kundenbereich: neue Nachricht von Muster <Bau> GmbH");
assert.ok(team.text.includes("Problem mit der Website"));
assert.ok(team.text.includes("Kontaktformular geht nicht.\nFehler 500."));
assert.ok(team.text.includes(link));
assert.ok(team.html.includes("Muster &lt;Bau&gt; GmbH"));
assert.ok(!team.html.includes("<Bau>"));
assert.ok(team.html.includes("kunde@example.com"));

// --- E-mail to the author: preview and link only --------------------------------------

const longReply = `Vielen Dank für Ihre Nachricht. ${"Wir haben das Formular geprüft und repariert. ".repeat(10)}Ende der Antwort.`;
const reply = buildClientMessageReplyEmail({
  kind: "frage",
  createdAt: "2026-12-09T13:05:00Z",
  reply: longReply,
  link,
});
assert.equal(reply.subject, "Sie haben eine Antwort im Kundenbereich");
assert.ok(reply.text.includes(link));
assert.ok(reply.text.includes("vom 09.12.2026"));
assert.ok(reply.text.includes("Vielen Dank für Ihre Nachricht."));
assert.ok(!reply.text.includes("Ende der Antwort."), "only a short preview of the answer");
assert.ok(!reply.html.includes("Ende der Antwort."));
assert.ok(reply.html.includes("Antwort lesen"));

console.log("client-portal messages: all checks passed");
