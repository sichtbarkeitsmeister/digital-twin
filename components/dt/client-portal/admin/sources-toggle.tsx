"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

import { cn } from "@/components/dt/cn";

/** "Datenquellen anzeigen": flips `?sources=1`, which the server only honours for admins. */
export function SourcesToggle({ checked, href }: { checked: boolean; href: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={pending}
      onClick={() => startTransition(() => router.replace(href, { scroll: false }))}
      className="inline-flex min-h-11 items-center gap-3 rounded-[14px] px-1 text-sm font-semibold text-sbkm-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B36B00] disabled:opacity-60"
    >
      <span
        aria-hidden
        className={cn(
          "relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors",
          checked ? "bg-sbkm-navy" : "bg-sbkm-ink-300",
        )}
      >
        <span
          className={cn(
            "absolute size-5 rounded-full bg-white shadow transition-transform",
            checked ? "translate-x-[18px]" : "translate-x-0.5",
          )}
        />
      </span>
      Datenquellen anzeigen
    </button>
  );
}
