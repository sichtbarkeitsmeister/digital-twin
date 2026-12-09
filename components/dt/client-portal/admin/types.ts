import type { ComponentType } from "react";

import type { ClientPortalLoadError } from "@/lib/dt/client-portal/access";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

export type ClientPortalAdminSectionProps = {
  ctx: ClientPortalViewContext;
  /** Set when `dt_client_portal` could not be read (e.g. migration missing). */
  portalError: ClientPortalLoadError | null;
};

export type ClientPortalAdminSection = {
  id: string;
  title: string;
  description?: string;
  Component: ComponentType<ClientPortalAdminSectionProps>;
};
