/**
 * E-mail to the team when a client proposes a change to the Anbieterprofil or a Zielgruppe
 * (pure; sent by ./profile-store.ts). Recipients: the project lead, else SURVEY_NOTIFICATIONS_TO
 * (same rule as tasks and messages).
 */
import { renderBrandedEmail } from "@/lib/email/templates";

export type ProfileProposalTarget = "company_edits" | "agent_requests";

export const PROFILE_PROPOSAL_TARGET_LABELS: Record<ProfileProposalTarget, string> = {
  company_edits: "Firmenprofil-Änderungen",
  agent_requests: "Agent-Anfragen",
};

export const PROFILE_PROPOSAL_TARGET_PATHS: Record<ProfileProposalTarget, string> = {
  company_edits: "/dashboard/admin/company-edits",
  agent_requests: "/dashboard/admin/agent-requests",
};

export function buildClientProfileProposalEmail(input: {
  organisationName: string;
  /** "Anbieterprofil › Ziele" or "Zielkunden › Bauherren mit Altbau". */
  where: string;
  proposal: string;
  current: string;
  authorEmail: string | null;
  target: ProfileProposalTarget;
  reviewUrl: string;
  portalUrl: string;
}): { subject: string; text: string; html: string } {
  const org = input.organisationName.trim() || "Ein Kunde";
  const author = input.authorEmail?.trim() || "unbekannt";
  const targetLabel = PROFILE_PROPOSAL_TARGET_LABELS[input.target];
  const subject = `Kundenbereich: ${org} schlägt eine Änderung vor (${input.where})`;

  const text =
    `${org} hat im Kundenbereich unter „Ihr Unternehmen“ eine Änderung vorgeschlagen.\n\n` +
    `Wo: ${input.where}\n` +
    `Von: ${author}\n\n` +
    `Vorschlag:\n${input.proposal.trim()}\n\n` +
    `Bisher im Kundenbereich:\n${input.current.trim() || "—"}\n\n` +
    `Prüfen unter ${targetLabel}: ${input.reviewUrl}\n` +
    `Danach den Entwurf im Admin-Kasten anpassen und neu freigeben: ${input.portalUrl}\n`;

  const html = renderBrandedEmail({
    title: subject,
    eyebrow: "Kundenbereich",
    headline: "Änderungsvorschlag zu „Ihr Unternehmen“",
    intro: `${org} hat eine Änderung vorgeschlagen. Bitte prüfen und den Entwurf im Admin-Kasten anpassen und neu freigeben.`,
    details: [
      { label: "Kunde", value: org },
      { label: "Wo", value: input.where },
      { label: "Vorschlag", value: input.proposal.trim() },
      { label: "Bisher", value: input.current.trim() || "—" },
      { label: "Von", value: author },
    ],
    actions: [
      { label: `${targetLabel} öffnen`, href: input.reviewUrl },
      { label: "Kundenbereich öffnen", href: input.portalUrl },
    ],
    preheader: `${org}: ${input.where}`,
    footerText: "Du erhältst diese Nachricht als Projektleitung im Kundenbereich oder als Empfänger für Benachrichtigungen.",
  });

  return { subject, text, html };
}
