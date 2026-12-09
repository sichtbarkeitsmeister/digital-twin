import { MessagesSection } from "@/components/dt/client-portal/admin/messages-section";
import { PortalSettingsSection } from "@/components/dt/client-portal/admin/portal-settings-section";
import type { ClientPortalAdminSection } from "@/components/dt/client-portal/admin/types";

/**
 * Sections of the admin panel, top to bottom. A later PR adds its section as one file in this
 * folder (a component taking `ClientPortalAdminSectionProps`) and one entry here.
 */
export const CLIENT_PORTAL_ADMIN_SECTIONS: readonly ClientPortalAdminSection[] = [
  {
    id: "portal-settings",
    title: "Kundenbereich und Projektstand",
    description:
      "Freischaltung, Projektstand, Phase, Onlinegang, Projektleitung und digitaler Zwilling. Der Kunde kann hier nichts ändern.",
    Component: PortalSettingsSection,
  },
  { id: "messages", title: "Nachrichten des Kunden", description: "Fragen, Änderungswünsche und Probleme aus „Hilfe und Nachrichten“. Antwort und Status sieht der Kunde; eine neue Antwort schickt ihm eine E-Mail.", Component: MessagesSection },
];
