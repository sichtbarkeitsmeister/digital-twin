"use client";

import { useState } from "react";
import { ChevronDown, Lock } from "lucide-react";

import { cn } from "@/components/dt/cn";
import {
  EXISTING_INVENTORY_DECISIONS,
  EXISTING_INVENTORY_DECISION_LABELS,
  type ExistingInventoryDecision,
} from "@/lib/dt/content/pipeline/existing-inventory";
import type { ContentReview } from "@/lib/dt/content/types";

type Inventory = NonNullable<ContentReview["existing_inventory"]>;

/** The switch's colour per decision when chosen. */
const CHOSEN_CLASS: Record<ExistingInventoryDecision, string> = {
  keep: "bg-sbkm-mint text-sbkm-navy shadow-sm",
  rewrite: "bg-yellow-200 text-yellow-950 shadow-sm dark:bg-yellow-300 dark:text-sbkm-navy",
  drop: "bg-sbkm-navy text-white shadow-sm dark:bg-white dark:text-sbkm-navy",
};

const GROUP_HINTS: Record<ExistingInventoryDecision, string> = {
  keep: "Aussagen, Zahlen und Namen bleiben im neuen Text erhalten; der Code prüft das nach jedem Schritt.",
  rewrite: "Das Thema bleibt, der Text wird neu geschrieben.",
  drop: "Kommt nicht in den neuen Text.",
};

function countLine(passages: Inventory["passages"]): string {
  const n = (d: ExistingInventoryDecision) => passages.filter((p) => p.decision === d).length;
  return `${passages.length} ${passages.length === 1 ? "Passage" : "Passagen"}: ${n("keep")} übernehmen · ${n("rewrite")} neu schreiben · ${n("drop")} weglassen`;
}

/**
 * „Bestehender Text“ in the page window: the passages of the page's existing text as the Analyse
 * sorted them, grouped by decision, each with a three-way switch. The switches work until SEO
 * has run (and not while the page runs); `inventory.locked` says why not.
 */
export function DtContentExistingInventory(props: {
  inventory: Inventory;
  /** Decisions on their way to the server. */
  saving: boolean;
  onChange: (id: string, decision: ExistingInventoryDecision) => void;
}) {
  const { inventory, saving, onChange } = props;
  const editable = !inventory.locked;
  const [open, setOpen] = useState(editable);

  return (
    <details
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      className="group rounded-dt border border-sbkm-navy/10 bg-white/70 dark:border-white/10 dark:bg-white/[0.04]"
      data-testid="existing-inventory"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-sbkm-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-mint/45 dark:text-white">
        <span>
          Bestehender Text
          <span className="ml-2 font-normal text-sbkm-ink-600 dark:text-white/60">{countLine(inventory.passages)}</span>
        </span>
        <ChevronDown className="size-4 shrink-0 transition-transform duration-150 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="grid gap-4 border-t border-sbkm-navy/8 px-4 py-3 text-sm dark:border-white/8">
        <p className="text-xs leading-relaxed text-sbkm-ink-600 dark:text-white/60">
          Die Analyse hat den bisherigen Text in Passagen geteilt und je Passage entschieden. Übernommene Passagen gelten als
          belegt: SEO baut sie in die neue Gliederung ein, die späteren Schritte behalten sie.
        </p>
        {inventory.locked ? (
          <p className="flex items-start gap-1.5 text-xs text-sbkm-ink-600 dark:text-white/60">
            <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {inventory.locked}
          </p>
        ) : (
          <p className="text-xs text-sbkm-ink-600 dark:text-white/60">
            Bis SEO läuft, können Sie jede Entscheidung ändern.{saving ? " Speichert …" : ""}
          </p>
        )}
        {inventory.passages.length === 0 ? (
          <p className="text-xs text-sbkm-ink-600 dark:text-white/60">Im bisherigen Text hat die Analyse keine inhaltlichen Passagen gefunden.</p>
        ) : (
          EXISTING_INVENTORY_DECISIONS.map((group) => {
            const passages = inventory.passages.filter((p) => p.decision === group);
            return (
              <div key={group} className="grid gap-2">
                <div className="grid gap-0.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-sbkm-ink-600 dark:text-white/55">
                    {EXISTING_INVENTORY_DECISION_LABELS[group]} ({passages.length})
                  </p>
                  <p className="text-[11px] text-sbkm-ink-500 dark:text-white/45">{GROUP_HINTS[group]}</p>
                </div>
                {passages.length === 0 ? (
                  <p className="text-xs italic text-sbkm-ink-500 dark:text-white/40">Keine.</p>
                ) : (
                  <ul className="grid gap-2">
                    {passages.map((p) => (
                      <li
                        key={p.id}
                        className="grid gap-1.5 rounded-lg border border-sbkm-navy/8 bg-white px-3 py-2.5 dark:border-white/10 dark:bg-white/[0.04]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="min-w-0 text-sbkm-navy dark:text-white">
                            <span className="mr-1.5 text-xs tabular-nums text-sbkm-ink-500 dark:text-white/45">{p.id}</span>
                            <span className="font-semibold">{p.topic || "Ohne Thema"}</span>
                          </span>
                          <div
                            role="radiogroup"
                            aria-label={`Entscheidung für ${p.id}: ${p.topic}`}
                            className="flex shrink-0 rounded-pill bg-sbkm-navy/[0.06] p-0.5 dark:bg-white/10"
                          >
                            {EXISTING_INVENTORY_DECISIONS.map((decision) => (
                              <button
                                key={decision}
                                type="button"
                                role="radio"
                                aria-checked={p.decision === decision}
                                disabled={!editable}
                                title={editable ? undefined : (inventory.locked ?? undefined)}
                                onClick={() => {
                                  if (p.decision !== decision) onChange(p.id, decision);
                                }}
                                className={cn(
                                  "rounded-pill px-2.5 py-1 text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-mint/45 disabled:cursor-not-allowed",
                                  p.decision === decision
                                    ? CHOSEN_CLASS[decision]
                                    : "text-sbkm-navy/60 enabled:hover:text-sbkm-navy disabled:opacity-50 dark:text-white/55 dark:enabled:hover:text-white",
                                )}
                              >
                                {EXISTING_INVENTORY_DECISION_LABELS[decision]}
                              </button>
                            ))}
                          </div>
                        </div>
                        {p.reason ? <p className="text-xs text-sbkm-ink-600 dark:text-white/60">{p.reason}</p> : null}
                        <details className="group/excerpt">
                          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-[11px] font-semibold text-sbkm-ink-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-mint/45 dark:text-white/60">
                            Wortlaut
                            <ChevronDown className="size-3 transition-transform duration-150 group-open/excerpt:rotate-180" aria-hidden />
                          </summary>
                          <p className="mt-1 whitespace-pre-line border-l-2 border-sbkm-navy/10 pl-2.5 text-xs leading-relaxed text-sbkm-ink-600 dark:border-white/15 dark:text-white/65">
                            {p.excerpt}
                          </p>
                        </details>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })
        )}
      </div>
    </details>
  );
}
