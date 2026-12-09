/**
 * E-mail for "Verschieben" on the Termine card (pure; sent by ./events-server.ts):
 * "{Org} möchte „{Termin}“ verschieben: {Text}" to the project lead, else to
 * SURVEY_NOTIFICATIONS_TO. Covered by scripts/test-client-portal-events.ts.
 * renderBrandedEmail escapes every value (organisation, title and the client's text).
 */
import type { ClientEventRescheduleRecipient } from "@/lib/dt/client-portal/events";
import { renderBrandedEmail } from "@/lib/email/templates";

/** Whether the e-mail goes to the project lead or, without one, to the general list. */
export function clientEventRescheduleRecipientKind(
  projectLeadEmail: string | null | undefined,
): ClientEventRescheduleRecipient {
  return projectLeadEmail?.trim() ? "project_lead" : "team";
}

/** The project lead from the Kundenbereich settings, else the general notification list. */
export function clientEventRescheduleRecipients(
  projectLeadEmail: string | null | undefined,
  fallback: readonly string[],
): string[] {
  const lead = projectLeadEmail?.trim();
  if (lead) return [lead];
  return Array.from(new Set(fallback.map((address) => address.trim()).filter(Boolean)));
}

export type ClientEventRescheduleEmail = { subject: string; text: string; html: string };

export function buildClientEventRescheduleEmail(input: {
  organisationName: string;
  eventTitle: string;
  /** "Donnerstag, 17. Dezember 2026 · 10:00 Uhr" */
  whenText: string;
  note: string;
  requesterEmail: string | null;
  link: string;
}): ClientEventRescheduleEmail {
  const org = input.organisationName.trim() || "Ein Kunde";
  const title = input.eventTitle.trim() || "Termin";
  const note = input.note.trim();
  const requester = input.requesterEmail?.trim() || null;
  const subject = `Kundenbereich: ${org} möchte „${title}“ verschieben`;
  const sentence = `${org} möchte „${title}“ verschieben: ${note}`;

  const text =
    `${sentence}\n\n` +
    `Bisheriger Termin: ${input.whenText}\n` +
    (requester ? `Angefragt von: ${requester}\n` : "") +
    `\nBitte einen neuen Termin vereinbaren und im Kundenbereich eintragen:\n${input.link}\n`;

  const html = renderBrandedEmail({
    title: subject,
    eyebrow: "Kundenbereich",
    headline: "Termin verschieben",
    intro: `${org} möchte „${title}“ verschieben. Bitte einen neuen Termin vereinbaren und im Admin-Kasten eintragen; die Anfrage verschwindet, sobald der Termin verlegt ist.`,
    details: [
      { label: "Kunde", value: org },
      { label: "Termin", value: title },
      { label: "Bisher", value: input.whenText },
      { label: "Wunsch des Kunden", value: note },
      ...(requester ? [{ label: "Angefragt von", value: requester }] : []),
    ],
    actions: [{ label: "Kundenbereich öffnen", href: input.link }],
    preheader: sentence.slice(0, 140),
    footerText: "Du erhältst diese Nachricht als Projektleitung im Kundenbereich oder als Empfänger für Benachrichtigungen.",
  });

  return { subject, text, html };
}
