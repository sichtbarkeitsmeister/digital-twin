import Link from "next/link";
import { MessageSquare } from "lucide-react";

import { cn } from "@/components/dt/cn";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpButtonPrimary, cpCard, cpEyebrow, cpMuted } from "@/components/dt/client-portal/styles";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/** "Ihre Ansprechpartnerin": the project lead set in the admin panel. */
export function ContactCard({ ctx, className }: { ctx: ClientPortalViewContext; className?: string }) {
  const { projectLeadName: name, projectLeadPhone: phone, projectLeadEmail: email } = ctx.portal;

  return (
    <section className={cn(cpCard, "p-4", className)} aria-label="Ihre Ansprechpartnerin">
      <p className={cpEyebrow}>Ihre Ansprechpartnerin</p>
      {name ? (
        <p className="mt-2 font-semibold">{name}</p>
      ) : (
        <p className={cn("mt-2 text-sm", cpMuted)}>Wir nennen Ihnen Ihre Ansprechpartnerin in Kürze.</p>
      )}
      {phone || email ? (
        <p className="mt-1 break-words text-sm">
          {phone ? (
            <a href={telHref(phone)} className="underline-offset-2 hover:underline">
              {phone}
            </a>
          ) : null}
          {phone && email ? <span className={cpMuted}> · </span> : null}
          {email ? (
            <a href={`mailto:${email}`} className="underline-offset-2 hover:underline">
              {email}
            </a>
          ) : null}
        </p>
      ) : null}
      <Link href={`${ctx.hrefs.requests}#nachricht-schreiben`} className={cn(cpButtonPrimary, "mt-3 w-full")}>
        <MessageSquare className="size-4" aria-hidden />
        Nachricht schreiben
      </Link>
      <SourceBadge ctx={ctx} className="mt-3">
        Projektleitung im Admin-Formular (Name, Telefon, E-Mail)
      </SourceBadge>
    </section>
  );
}
