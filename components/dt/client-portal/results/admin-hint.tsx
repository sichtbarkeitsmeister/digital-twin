import type { ReactNode } from "react";

import { cn } from "@/components/dt/cn";

/**
 * A note only platform admins get, in the amber admin look. Callers render it only when
 * `ctx.isPlatformAdmin`, so clients never receive the text.
 */
export function ResultsAdminHint({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={cn(
        "w-fit max-w-full rounded-[8px] border border-dashed border-[#B36B00] bg-[#FFF8E8] px-2 py-1 text-[11px] font-medium leading-snug text-[#7A4600]",
        className,
      )}
    >
      <span className="font-bold">Nur für Admins:</span> {children}
    </p>
  );
}
