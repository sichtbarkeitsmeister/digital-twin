import type { ReactNode } from "react";

import { cn } from "@/components/dt/cn";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

/**
 * Admin hint where a block's data comes from and how to change it, e.g.
 * `<SourceBadge ctx={ctx}>Phase per Klick im Admin</SourceBadge>` renders
 * "Quelle: Phase per Klick im Admin".
 *
 * Renders nothing unless `ctx.showSources` (platform admins with "Datenquellen anzeigen" on),
 * so clients never receive the text.
 */
export function SourceBadge({
  ctx,
  children,
  className,
}: {
  ctx: Pick<ClientPortalViewContext, "showSources">;
  children: ReactNode;
  className?: string;
}) {
  if (!ctx.showSources) return null;
  return (
    <p
      className={cn(
        "inline-flex w-fit max-w-full items-start gap-1 rounded-[8px] border border-dashed border-[#B36B00] bg-[#FFF8E8] px-2 py-1 text-[11px] font-medium leading-snug text-[#7A4600]",
        className,
      )}
    >
      <span className="shrink-0 font-bold">Quelle:</span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}
