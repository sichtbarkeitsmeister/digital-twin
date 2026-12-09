/**
 * Kundenbereich tabs via `?tab=`. Later PRs link to these, e.g.
 * `/dashboard/kundenbereich?org=<id>&tab=requests`.
 */

export const CLIENT_PORTAL_PATH = "/dashboard/kundenbereich";

export function isClientPortalPath(pathname: string): boolean {
  return pathname === CLIENT_PORTAL_PATH || pathname.startsWith(`${CLIENT_PORTAL_PATH}/`);
}

export const CLIENT_PORTAL_TABS = [
  "overview",
  "results",
  "company",
  "audiences",
  "docs",
  "requests",
] as const;

export type ClientPortalTab = (typeof CLIENT_PORTAL_TABS)[number];

/** Sub-tabs of "Ihr Unternehmen". */
export const CLIENT_PORTAL_COMPANY_TABS = ["company", "audiences", "docs"] as const satisfies readonly ClientPortalTab[];

export const CLIENT_PORTAL_TAB_LABELS: Record<ClientPortalTab, string> = {
  overview: "Übersicht",
  results: "Ergebnisse",
  company: "Anbieterprofil",
  audiences: "Zielkunden",
  docs: "Unterlagen und Zugänge",
  requests: "Hilfe und Nachrichten",
};

export function isCompanyTab(tab: ClientPortalTab): boolean {
  return (CLIENT_PORTAL_COMPANY_TABS as readonly string[]).includes(tab);
}

/**
 * Unknown values fall back to the Übersicht, and so does "results" while Ergebnisse are still
 * locked (before go-live).
 */
export function parseClientPortalTab(
  value: string | string[] | null | undefined,
  options: { resultsUnlocked: boolean },
): ClientPortalTab {
  const raw = Array.isArray(value) ? value[0] : value;
  const tab = (CLIENT_PORTAL_TABS as readonly string[]).includes(raw ?? "")
    ? (raw as ClientPortalTab)
    : "overview";
  if (tab === "results" && !options.resultsUnlocked) return "overview";
  return tab;
}

export function clientPortalHref(params: {
  organisationId?: string | null;
  tab?: ClientPortalTab;
  showSources?: boolean;
}): string {
  const qs = new URLSearchParams();
  if (params.organisationId) qs.set("org", params.organisationId);
  if (params.tab && params.tab !== "overview") qs.set("tab", params.tab);
  if (params.showSources) qs.set("sources", "1");
  const query = qs.toString();
  return query ? `${CLIENT_PORTAL_PATH}?${query}` : CLIENT_PORTAL_PATH;
}

/** "Muster Bau GmbH" → "MB"; one word → its first two letters. */
export function organisationInitials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/[\s-]+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}
