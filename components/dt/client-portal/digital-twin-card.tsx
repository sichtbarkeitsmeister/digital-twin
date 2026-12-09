import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { cn } from "@/components/dt/cn";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpButtonMint } from "@/components/dt/client-portal/styles";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

export function digitalTwinHref(organisationId: string): string {
  return `/dashboard/digital-twin?org=${encodeURIComponent(organisationId)}`;
}

/** Dark card on the Zielkunden tab. Renders nothing unless the client booked the digital twin. */
export function DigitalTwinCard({ ctx, className }: { ctx: ClientPortalViewContext; className?: string }) {
  if (!ctx.portal.dtBooked) {
    return (
      <SourceBadge ctx={ctx}>
        Karte „Digitaler Zwilling“ ist ausgeblendet: Haken „Digitaler Zwilling gebucht“ im Admin ist aus
      </SourceBadge>
    );
  }
  return (
    <div className={cn("grid gap-2", className)}>
      <section className="rounded-[14px] bg-sbkm-navy p-5 text-white sm:p-6">
        <p className="text-lg font-bold leading-snug">Sprechen Sie mit Ihren Zielkunden.</p>
        <p className="mt-1 text-sm text-white/80">Ihr digitaler Zwilling bildet genau diese Zielkunden nach.</p>
        <Link href={digitalTwinHref(ctx.organisationId)} className={cn(cpButtonMint, "mt-4")}>
          Digitalen Zwilling öffnen
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </section>
      <SourceBadge ctx={ctx}>Haken „Digitaler Zwilling gebucht“ im Admin</SourceBadge>
    </div>
  );
}
