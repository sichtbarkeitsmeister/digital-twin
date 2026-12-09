import type { ComponentType } from "react";
import Link from "next/link";
import { BarChart3, Building2, LayoutGrid, Lock, MessageSquare } from "lucide-react";

import { cn } from "@/components/dt/cn";
import { ContactCard } from "@/components/dt/client-portal/contact-card";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpEyebrow } from "@/components/dt/client-portal/styles";
import { isCompanyTab, type ClientPortalTab } from "@/lib/dt/client-portal/tabs";
import type { ClientPortalViewContext } from "@/lib/dt/client-portal/view-context";

type NavEntry = {
  tab: ClientPortalTab;
  label: string;
  icon: ComponentType<{ className?: string }>;
  active: boolean;
  disabled: boolean;
  note?: string;
};

const RESULTS_NOTE = "Ergebnisse ab dem Onlinegang";

function navEntries(ctx: ClientPortalViewContext): { project: NavEntry[]; help: NavEntry } {
  return {
    project: [
      { tab: "overview", label: "Übersicht", icon: LayoutGrid, active: ctx.tab === "overview", disabled: false },
      {
        tab: "results",
        label: "Ergebnisse",
        icon: BarChart3,
        active: ctx.tab === "results",
        disabled: !ctx.resultsUnlocked,
        note: ctx.resultsUnlocked ? undefined : RESULTS_NOTE,
      },
      { tab: "company", label: "Ihr Unternehmen", icon: Building2, active: isCompanyTab(ctx.tab), disabled: false },
    ],
    help: {
      tab: "requests",
      label: "Hilfe und Nachrichten",
      icon: MessageSquare,
      active: ctx.tab === "requests",
      disabled: false,
    },
  };
}

function SideItem({ entry, href }: { entry: NavEntry; href: string }) {
  const Icon = entry.icon;
  const body = (
    <>
      <Icon
        className={cn(
          "size-4 shrink-0",
          entry.active ? "text-sbkm-mint" : entry.disabled ? "text-sbkm-ink-400" : "text-sbkm-ink-600",
        )}
        aria-hidden
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{entry.label}</span>
        {entry.note ? (
          <span className="block text-[11px] font-normal leading-tight text-sbkm-ink-600">{entry.note}</span>
        ) : null}
      </span>
      {entry.disabled ? <Lock className="size-3.5 shrink-0 text-sbkm-ink-400" aria-hidden /> : null}
    </>
  );
  const base = "flex min-h-11 items-center gap-3 rounded-[14px] px-3 py-2 text-sm font-medium";

  if (entry.disabled) {
    return (
      <span aria-disabled="true" className={cn(base, "cursor-not-allowed text-sbkm-ink-400")}>
        {body}
      </span>
    );
  }
  return (
    <Link
      href={href}
      aria-current={entry.active ? "page" : undefined}
      className={cn(
        base,
        "transition-colors",
        entry.active ? "bg-sbkm-navy text-white" : "text-sbkm-navy hover:bg-white",
      )}
    >
      {body}
    </Link>
  );
}

function TabItem({ entry, href }: { entry: NavEntry; href: string }) {
  const Icon = entry.icon;
  const base =
    "inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm font-semibold";

  if (entry.disabled) {
    return (
      <span aria-disabled="true" title={entry.note} className={cn(base, "cursor-not-allowed bg-white/60 text-sbkm-ink-400")}>
        <Lock className="size-3.5" aria-hidden />
        {entry.label}
        <span className="sr-only">({entry.note})</span>
      </span>
    );
  }
  return (
    <Link
      href={href}
      aria-current={entry.active ? "page" : undefined}
      className={cn(
        base,
        entry.active
          ? "bg-sbkm-navy text-white"
          : "bg-white text-sbkm-navy ring-1 ring-inset ring-sbkm-ink-200 hover:bg-sbkm-ink-50",
      )}
    >
      <Icon className={cn("size-4", entry.active ? "text-sbkm-mint" : "text-sbkm-ink-600")} aria-hidden />
      {entry.label}
    </Link>
  );
}

/** Desktop (xl): left column with the nav and the contact card. */
export function ClientPortalSideNav({ ctx }: { ctx: ClientPortalViewContext }) {
  const { project, help } = navEntries(ctx);
  return (
    <aside className="hidden xl:block">
      <div className="sticky top-0 grid gap-4">
        <nav aria-label="Kundenbereich" className="grid gap-1">
          <p className={cn(cpEyebrow, "px-3 pb-1")}>Ihr Projekt</p>
          {project.map((entry) => (
            <SideItem key={entry.tab} entry={entry} href={ctx.hrefs[entry.tab]} />
          ))}
          <div className="my-2 border-t border-sbkm-ink-200" role="separator" />
          <SideItem entry={help} href={ctx.hrefs[help.tab]} />
        </nav>
        <SourceBadge ctx={ctx}>Ergebnisse öffnen sich, sobald im Admin der Projektstand „Live“ gesetzt ist</SourceBadge>
        <ContactCard ctx={ctx} />
      </div>
    </aside>
  );
}

/** Below xl: one horizontally scrolling tab row. */
export function ClientPortalTabRow({ ctx }: { ctx: ClientPortalViewContext }) {
  const { project, help } = navEntries(ctx);
  return (
    <nav aria-label="Kundenbereich" className="xl:hidden">
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 scrollbar-subtle">
        {[...project, help].map((entry) => (
          <TabItem key={entry.tab} entry={entry} href={ctx.hrefs[entry.tab]} />
        ))}
      </div>
    </nav>
  );
}
