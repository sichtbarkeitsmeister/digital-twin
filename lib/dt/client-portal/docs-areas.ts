/**
 * Kundenbereich › Unterlagen und Zugänge: the onboarding record (`dt_org_onboarding`) shown as
 * seven numbered areas, each with a status. Pure; covered by scripts/test-client-portal-profile.ts.
 * The fields, their storage and the encryption of secrets are those of the Onboarding page.
 */
import type { DtOnboardingRecord } from "@/lib/dt/onboarding/copy";
import { itContactCoversHosterAndSmtp, onboardingChecklist } from "@/lib/dt/onboarding/normalize";

export const DOCS_AREA_KEYS = ["media", "hoster", "cms", "competitors", "billing", "contacts", "info"] as const;
export type DocsAreaKey = (typeof DOCS_AREA_KEYS)[number];

export const DOCS_AREA_TITLES: Record<DocsAreaKey, string> = {
  media: "Logo, Bilder und Videos",
  hoster: "Hoster und SMTP",
  cms: "Zugang zum CMS",
  competitors: "Mitbewerber",
  billing: "E-Mail für die Buchhaltung",
  contacts: "Ansprechpartner",
  info: "Weitere Informationen",
};

export type DocsAreaStatus = "complete" | "partial" | "missing" | "optional";

export const DOCS_AREA_STATUS_LABELS: Record<DocsAreaStatus, string> = {
  complete: "Vollständig",
  partial: "Teilweise",
  missing: "Fehlt",
  optional: "Optional",
};

/** The template keys of `dt_client_task_templates` and the area their task leads to. */
export const DOCS_AREA_BY_TASK_TEMPLATE: Record<string, DocsAreaKey> = {
  logo: "media",
  photos: "media",
  hoster: "hoster",
  cms: "cms",
  competitors: "competitors",
  billing: "billing",
};

/** Three named competitors count as complete (the standard task asks for "die drei wichtigsten"). */
export const DOCS_COMPETITORS_COMPLETE = 3;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function filled(...values: string[]): boolean {
  return values.some((value) => value.trim().length > 0);
}

export type DocsArea = { key: DocsAreaKey; number: number; title: string; status: DocsAreaStatus };

export function docsAreaStatuses(record: DtOnboardingRecord, fileCount: number): DocsArea[] {
  const checklist = onboardingChecklist(record, fileCount);

  const hoster: DocsAreaStatus =
    itContactCoversHosterAndSmtp(record) || (checklist.hoster && checklist.smtp)
      ? "complete"
      : filled(
            record.hosterUser,
            record.hosterPassword,
            record.smtpHost,
            record.smtpUsername,
            record.smtpPassword,
            ...(record.accessViaIt ? [record.itContact.name, record.itContact.email, record.itContact.phone] : []),
          )
        ? "partial"
        : "missing";

  // A Passflow link replaces the fields (the team fetches the access data there).
  const cms: DocsAreaStatus =
    checklist.cms || filled(record.passflowUrl)
      ? "complete"
      : filled(record.cmsLoginUrl, record.cmsUser, record.cmsPassword)
        ? "partial"
        : "missing";

  const competitorCount = record.competitors.filter((name) => name.trim()).length;
  const competitors: DocsAreaStatus =
    competitorCount >= DOCS_COMPETITORS_COMPLETE ? "complete" : competitorCount > 0 ? "partial" : "missing";

  const billing: DocsAreaStatus = EMAIL.test(record.billingEmail.trim())
    ? "complete"
    : filled(record.billingEmail)
      ? "partial"
      : "missing";

  const contacts: DocsAreaStatus = record.customerContacts.some(
    (contact) => contact.name.trim() && (EMAIL.test(contact.email.trim()) || contact.phone.trim()),
  )
    ? "complete"
    : record.customerContacts.some((contact) => filled(contact.name, contact.role, contact.email, contact.phone))
      ? "partial"
      : "missing";

  const statuses: Record<DocsAreaKey, DocsAreaStatus> = {
    media: fileCount > 0 ? "complete" : "missing",
    hoster,
    cms,
    competitors,
    billing,
    contacts,
    info: filled(record.additionalInfo) ? "complete" : "optional",
  };

  return DOCS_AREA_KEYS.map((key, index) => ({
    key,
    number: index + 1,
    title: DOCS_AREA_TITLES[key],
    status: statuses[key],
  }));
}

/**
 * "X von 7 Bereichen vollständig". An optional area with nothing in it counts as done: nothing
 * is missing there.
 */
export function docsAreasDoneCount(areas: readonly DocsArea[]): { done: number; total: number } {
  return {
    done: areas.filter((area) => area.status === "complete" || area.status === "optional").length,
    total: areas.length,
  };
}

export function docsAreasCounterText(areas: readonly DocsArea[]): string {
  const { done, total } = docsAreasDoneCount(areas);
  return `${done} von ${total} Bereichen vollständig`;
}

export function docsAreaAnchor(key: DocsAreaKey): string {
  return `bereich-${key}`;
}
