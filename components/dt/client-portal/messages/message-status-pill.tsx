import { cn } from "@/components/dt/cn";
import { cpPill } from "@/components/dt/client-portal/styles";
import { CLIENT_MESSAGE_STATUS_LABELS, type ClientMessageStatus } from "@/lib/dt/client-portal/messages";

/** Eingegangen amber, In Arbeit blue, Erledigt green (same green as the done pills). */
const TONE: Record<ClientMessageStatus, string> = {
  eingegangen: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200",
  in_arbeit: "bg-blue-50 text-blue-800 ring-1 ring-inset ring-blue-200",
  erledigt: "bg-sbkm-mint-50 text-[#0F7A57] ring-1 ring-inset ring-sbkm-mint-100",
};

const DOT: Record<ClientMessageStatus, string> = {
  eingegangen: "bg-amber-500",
  in_arbeit: "bg-blue-600",
  erledigt: "bg-sbkm-mint-700",
};

export function ClientMessageStatusPill({ status, className }: { status: ClientMessageStatus; className?: string }) {
  return (
    <span className={cn(cpPill, "shrink-0", TONE[status], className)}>
      <span className={cn("size-1.5 rounded-full", DOT[status])} aria-hidden />
      {CLIENT_MESSAGE_STATUS_LABELS[status]}
    </span>
  );
}
