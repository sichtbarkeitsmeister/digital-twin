import { CheckCircle2, Clock3 } from "lucide-react";

import { cn } from "@/components/dt/cn";
import { cpPill } from "@/components/dt/client-portal/styles";
import type { ClientProfileItemState } from "@/lib/dt/client-portal/profile";

/** "Von Ihnen bestätigt" (green) or "Änderungsvorschlag wird von Ihrem Team geprüft" (amber). */
export function ProfileItemStatePill({ state, className }: { state: ClientProfileItemState; className?: string }) {
  if (state === "confirmed") {
    return (
      <p className={cn(cpPill, "w-fit bg-sbkm-mint-50 text-[#0F7A57] ring-1 ring-inset ring-sbkm-mint-100", className)}>
        <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
        Von Ihnen bestätigt
      </p>
    );
  }
  if (state === "proposed") {
    return (
      <p className={cn(cpPill, "w-fit bg-[#FFF8E8] text-[#7A4600] ring-1 ring-inset ring-[#F0DDB5]", className)}>
        <Clock3 className="size-3.5 shrink-0" aria-hidden />
        Änderungsvorschlag wird von Ihrem Team geprüft
      </p>
    );
  }
  return null;
}

/** Amber admin note in place of the client's buttons (the Kundenbereich is a preview for admins). */
export function ProfileAdminNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-[14px] border-2 border-dashed border-[#B36B00] bg-[#FFF8E8] px-4 py-3 text-sm text-[#7A4600]">
      {children}
    </p>
  );
}
