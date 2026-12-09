import { Check } from "lucide-react";

import { cn } from "@/components/dt/cn";
import { cpPill } from "@/components/dt/client-portal/styles";
import { stagePills, type StagePill } from "@/lib/dt/client-portal/phases";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

const TONE: Record<StagePill["tone"], string> = {
  done: "bg-sbkm-mint-50 text-[#0F7A57] ring-1 ring-inset ring-sbkm-mint-100",
  current: "bg-sbkm-navy text-white",
  upcoming: "bg-white text-sbkm-ink-600 ring-1 ring-inset ring-sbkm-ink-200",
};

export function StatusPills({ ctx }: { ctx: ClientPortalViewContext }) {
  const pills = stagePills(ctx.portal, ctx.today);
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Projektstand">
      {pills.map((pill) => (
        <li key={pill.label} className={cn(cpPill, TONE[pill.tone])}>
          {pill.tone === "done" ? <Check className="size-3.5" aria-hidden /> : null}
          {/* Mint only on the dark pill. */}
          {pill.tone === "current" ? (
            <span className="size-1.5 rounded-full bg-sbkm-mint" aria-hidden />
          ) : null}
          {pill.label}
        </li>
      ))}
    </ul>
  );
}
