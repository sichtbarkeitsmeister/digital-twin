import { cn } from "@/components/dt/cn";
import { ProfileAdminNote } from "@/components/dt/client-portal/profile/profile-item-state";
import { cpCard, cpCardPadding, cpMuted } from "@/components/dt/client-portal/styles";
import type { ClientPortalLoadError } from "@/lib/dt/client-portal/access";
import {
  CLIENT_PROFILE_EMPTY_TEXT,
  CLIENT_PROFILE_LOAD_ERROR_TEXT,
  CLIENT_PROFILE_MIGRATION_FILE,
} from "@/lib/dt/client-portal/profile";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

/**
 * Stand-in when the tab has nothing to show. Clients get a neutral line; admins also see why
 * (migration missing, read error, nothing released yet).
 */
export function ProfileTabNotice({
  ctx,
  error,
  kindLabel,
}: {
  ctx: Pick<ClientPortalViewContext, "isPlatformAdmin">;
  error: ClientPortalLoadError | null;
  /** "Anbieterprofil" or "Zielkunden", for the admin hint. */
  kindLabel: string;
}) {
  const clientText = error ? CLIENT_PROFILE_LOAD_ERROR_TEXT : CLIENT_PROFILE_EMPTY_TEXT;
  let adminText: string;
  if (error?.missingTable) {
    adminText = `Die Tabellen fehlen noch. Bitte ${CLIENT_PROFILE_MIGRATION_FILE} im Supabase SQL Editor ausführen.`;
  } else if (error) {
    adminText = `Konnte nicht geladen werden: ${error.message}`;
  } else {
    adminText = `Noch nichts freigegeben. Im Admin-Kasten oben „${kindLabel} erstellen“, prüfen und „Für Kunden freigeben“.`;
  }

  return (
    <div className="grid gap-3">
      <section className={cn(cpCard, cpCardPadding)}>
        <p className={cn("text-sm", cpMuted)}>{clientText}</p>
      </section>
      {ctx.isPlatformAdmin ? <ProfileAdminNote>{adminText}</ProfileAdminNote> : null}
    </div>
  );
}
