/**
 * E-mail texts for "Hilfe und Nachrichten" (pure; sent by ./messages-server.ts).
 * - New message → the team (project lead, else SURVEY_NOTIFICATIONS_TO), with the whole text.
 * - New answer → the author, with a short preview and the link only; Reply-To is the admin
 *   who answered (else the project lead).
 */
import {
  CLIENT_MESSAGE_KIND_LABELS,
  clientMessagePreview,
  formatClientMessageDate,
  type ClientMessageKind,
} from "@/lib/dt/client-portal/messages";
import { escapeHtml, renderBrandedEmail } from "@/lib/email/templates";

/**
 * Who hears about a new message: the project lead from the Kundenbereich settings, else the
 * list the other team notifications use (`SURVEY_NOTIFICATIONS_TO`).
 */
export function clientMessageTeamRecipients(projectLeadEmail: string | null | undefined, fallback: string[]): string[] {
  const lead = projectLeadEmail?.trim();
  if (lead) return [lead];
  return Array.from(new Set(fallback.map((address) => address.trim()).filter(Boolean)));
}

const PLAIN_EMAIL = /^[^\s@<>,;:"()]+@[^\s@<>,;:"()]+\.[^\s@<>,;:"()]+$/;

/**
 * Reply-To of the "Sie haben eine Antwort" e-mail, so a client answering the mail reaches a
 * person: the admin who saved the answer, else the project lead. Null when neither is a plain
 * address (the mail then has no Reply-To).
 */
export function clientMessageReplyToAddress(
  adminEmail: string | null | undefined,
  projectLeadEmail: string | null | undefined,
): string | null {
  for (const candidate of [adminEmail, projectLeadEmail]) {
    const address = candidate?.trim();
    if (address && PLAIN_EMAIL.test(address)) return address;
  }
  return null;
}

export type EmailContent = { subject: string; text: string; html: string };

/** To the team: the whole message and a link to answer it. */
export function buildClientMessageTeamEmail(input: {
  organisationName: string;
  kind: ClientMessageKind;
  body: string;
  authorEmail: string | null;
  link: string;
}): EmailContent {
  const org = input.organisationName.trim() || "Organisation";
  const kind = CLIENT_MESSAGE_KIND_LABELS[input.kind];
  const author = input.authorEmail?.trim() || "unbekannt";
  const body = input.body.trim();
  const subject = `Kundenbereich: neue Nachricht von ${org}`;

  const text =
    `${org} hat im Kundenbereich eine neue Nachricht geschrieben.\n\n` +
    `Worum geht es: ${kind}\n` +
    `Von: ${author}\n\n` +
    `${body}\n\n` +
    `Antworten und Status setzen: ${input.link}\n`;

  const html =
    `<div style="font-family:Poppins,Arial,sans-serif;font-size:14px;line-height:1.5;color:#2E2E50;">` +
    `<p><strong>${escapeHtml(org)}</strong> hat im Kundenbereich eine neue Nachricht geschrieben.</p>` +
    `<p>Worum geht es: ${escapeHtml(kind)}<br/>Von: ${escapeHtml(author)}</p>` +
    `<div style="white-space:pre-wrap;border-left:3px solid #ECECF1;padding:4px 0 4px 12px;margin:16px 0;">${escapeHtml(body)}</div>` +
    `<p><a href="${escapeHtml(input.link)}" style="color:#2E2E50;font-weight:700;">Antworten und Status setzen</a></p>` +
    `</div>`;

  return { subject, text, html };
}

/** To the author: that there is an answer, a short preview and the link. No full text. */
export function buildClientMessageReplyEmail(input: {
  kind: ClientMessageKind;
  createdAt: string;
  reply: string;
  link: string;
}): EmailContent {
  const subject = "Sie haben eine Antwort im Kundenbereich";
  const kind = CLIENT_MESSAGE_KIND_LABELS[input.kind];
  const date = formatClientMessageDate(input.createdAt);
  const about = date ? `Ihre Nachricht „${kind}“ vom ${date}` : `Ihre Nachricht „${kind}“`;
  const preview = clientMessagePreview(input.reply, 140);

  const text =
    `Guten Tag,\n\n` +
    `wir haben auf ${about} geantwortet:\n\n` +
    `„${preview}“\n\n` +
    `Die ganze Antwort lesen Sie im Kundenbereich:\n${input.link}\n\n` +
    `Viele Grüße\nIhr Sichtbarkeitsmeister-Team\n`;

  const html = renderBrandedEmail({
    title: subject,
    eyebrow: "Kundenbereich",
    headline: "Sie haben eine Antwort",
    intro: `Wir haben auf ${about} geantwortet.`,
    details: [{ label: "Vorschau", value: `„${preview}“` }],
    actions: [{ label: "Antwort lesen", href: input.link }],
    preheader: preview,
    footerText: "Sie erhalten diese E-Mail, weil Sie uns im Kundenbereich eine Nachricht geschickt haben.",
  });

  return { subject, text, html };
}
