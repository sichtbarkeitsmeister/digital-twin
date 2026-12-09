"use client";

import { useEffect, useRef, useState } from "react";

import { anchorFromHash } from "@/lib/dt/content/step-prompt-links";

/** How long a card opened by a link stays highlighted. */
const HIGHLIGHT_MS = 4_000;

/**
 * A card opened by a link with its id as hash („…/globale-prompts#schritt-prompt-geo“):
 * scrolls it into view and returns the id while it is highlighted. `onMatch` runs first, so a
 * collapsed card can open before the scroll (the scroll waits two frames for that render).
 * Reacts to the hash on load and to later hash changes on the same page. `ready` repeats the
 * scroll once the card has loaded, since text loading above it may have moved it.
 */
export function useAnchorHighlight(
  ids: readonly string[],
  options: { ready?: boolean; onMatch?: (id: string) => void } = {},
): string | null {
  const { ready = true, onMatch } = options;
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const onMatchRef = useRef(onMatch);
  const idsKey = ids.join("|");

  useEffect(() => {
    onMatchRef.current = onMatch;
  }, [onMatch]);

  useEffect(() => {
    const known = new Set(idsKey.split("|").filter(Boolean));
    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    let frame = 0;

    function scrollTo(id: string) {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });
    }

    function check() {
      const id = anchorFromHash(window.location.hash);
      if (!id || !known.has(id)) return;
      onMatchRef.current?.(id);
      setHighlighted(id);
      scrollTo(id);
      if (clearTimer) clearTimeout(clearTimer);
      clearTimer = setTimeout(() => setHighlighted(null), HIGHLIGHT_MS);
    }

    if (ready) check();
    window.addEventListener("hashchange", check);
    return () => {
      window.removeEventListener("hashchange", check);
      cancelAnimationFrame(frame);
      if (clearTimer) clearTimeout(clearTimer);
    };
  }, [idsKey, ready]);

  return highlighted;
}

/** Classes for a highlighted card: a ring in navy on light surfaces, mint on dark ones (DESIGN_GUIDE). */
export const ANCHOR_HIGHLIGHT_CLASS = "ring-2 ring-sbkm-navy/45 dark:ring-sbkm-mint/80";
