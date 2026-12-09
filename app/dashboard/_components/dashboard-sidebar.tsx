"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Building2,
  Bot,
  ClipboardList,
  FileSearch,
  FileSignature,
  FileText,
  FolderUp,
  Inbox,
  Landmark,
  LayoutDashboard,
  PenLine,
  Target,
  Shield,
  Sparkles,
  Users,
  Mail,
  MessageSquare,
  Phone,
  ScanSearch,
  ScrollText,
  Eraser,
} from "lucide-react";

import { ZumChatButton } from "@/components/zum-chat-button";
import { cn } from "@/lib/utils";

type NavItem = {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  match?: (pathname: string) => boolean;
  showDot?: boolean;
};

function isActivePath(pathname: string, href: string) {
  if (href === "/dashboard") return pathname === "/dashboard";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavLink({ item }: { item: NavItem }) {
  const pathname = usePathname();
  const active = item.match ? item.match(pathname) : isActivePath(pathname, item.href);
  const Icon = item.icon;

  return (
    <Link
      href={item.href}
      prefetch
      aria-current={active ? "page" : undefined}
      className={cn(
        // min-h-11: 44px tap target in the mobile drawer; the desktop aside (lg) keeps its height.
        "group flex min-h-11 min-w-0 items-center gap-3 rounded-[14px] px-3 py-2.5 text-sm font-medium transition-colors lg:min-h-0",
        active
          ? "bg-sbkm-navy text-white shadow-dt dark:bg-sbkm-mint dark:text-sbkm-navy"
          : "text-sbkm-ink-700 hover:bg-sbkm-navy/[0.06] dark:text-white/75 dark:hover:bg-white/10",
      )}
    >
      <Icon
        className={cn(
          "h-4 w-4 shrink-0",
          active ? "text-sbkm-mint dark:text-sbkm-navy" : "text-sbkm-ink-500 dark:text-white/60",
        )}
      />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.showDot ? (
        <span
          aria-label="Neue Aktivität"
          className={cn(
            "ml-auto h-2 w-2 rounded-full",
            active ? "bg-sbkm-mint dark:bg-sbkm-navy" : "bg-red-500",
          )}
        />
      ) : null}
    </Link>
  );
}

export function DashboardSidebar({
  isPlatformAdmin,
  canViewClientPortal,
  canManageDtAgents,
  canViewDtUsage,
  pendingSurveyQuestionsCount,
  pendingAgentEditRequestsCount,
  pendingCompanyProfileEditsCount,
  newClientMessagesCount,
}: {
  isPlatformAdmin: boolean;
  /** Same rule as the page: platform admins, or members of an org with an enabled Kundenbereich. */
  canViewClientPortal: boolean;
  canManageDtAgents: boolean;
  canViewDtUsage: boolean;
  pendingSurveyQuestionsCount: number;
  pendingAgentEditRequestsCount: number;
  pendingCompanyProfileEditsCount: number;
  /** Kundenbereich messages still "Eingegangen" (platform admins). */
  newClientMessagesCount: number;
}) {
  const mainItems: NavItem[] = [
    ...(canViewClientPortal
      ? [
          {
            label: "Kundenbereich",
            href: "/dashboard/kundenbereich",
            icon: LayoutDashboard,
            match: (pathname: string) => pathname.startsWith("/dashboard/kundenbereich"),
          },
        ]
      : []),
    { label: "Posteingang", href: "/dashboard/inbox", icon: Inbox },
    {
      label: "Onboarding",
      href: "/dashboard/onboarding",
      icon: FolderUp,
      match: (pathname: string) => pathname.startsWith("/dashboard/onboarding"),
    },
    {
      label: "Ansprechpartner",
      href: "/dashboard/ansprechpartner",
      icon: Phone,
      match: (pathname: string) => pathname.startsWith("/dashboard/ansprechpartner"),
    },
    {
      label: "Firmenprofil",
      href: "/dashboard/firmenprofil",
      icon: Landmark,
      match: (pathname: string) => pathname.startsWith("/dashboard/firmenprofil"),
    },
    { label: "Organisation", href: "/dashboard/organisations", icon: Building2 },
  ];

  const verwaltungItems: NavItem[] = [
    ...(canManageDtAgents
      ? [
          {
            label: "Agenten",
            href: "/dashboard/verwaltung/agents",
            icon: Bot,
            match: (pathname: string) =>
              pathname.startsWith("/dashboard/verwaltung/agents") ||
              pathname.startsWith("/dashboard/digital-twin/agents"),
          },
        ]
      : []),
    ...(isPlatformAdmin
      ? [
          {
            label: "Globale Prompts",
            href: "/dashboard/verwaltung/globale-prompts",
            icon: ScrollText,
            match: (pathname: string) =>
              pathname.startsWith("/dashboard/verwaltung/globale-prompts"),
          },
          {
            label: "Agent-Kontext",
            href: "/dashboard/verwaltung/agent-kontext",
            icon: FileSearch,
            match: (pathname: string) =>
              pathname.startsWith("/dashboard/verwaltung/agent-kontext"),
          },
          {
            label: "SEO Modus",
            href: "/dashboard/verwaltung/seo",
            icon: Sparkles,
            match: (pathname: string) =>
              pathname === "/dashboard/verwaltung/seo" ||
              pathname.startsWith("/dashboard/verwaltung/seo/") ||
              pathname.startsWith("/dashboard/digital-twin/seo"),
          },
          {
            label: "Texte",
            href: "/dashboard/verwaltung/texte",
            icon: PenLine,
            match: (pathname: string) => pathname.startsWith("/dashboard/verwaltung/texte"),
          },
          {
            label: "SEO",
            href: "/dashboard/verwaltung/seo-text",
            icon: FileSignature,
            match: (pathname: string) => pathname.startsWith("/dashboard/verwaltung/seo-text"),
          },
          {
            label: "GEO",
            href: "/dashboard/verwaltung/geo",
            icon: ScanSearch,
            match: (pathname: string) => pathname.startsWith("/dashboard/verwaltung/geo"),
          },
          {
            label: "Hormozi",
            href: "/dashboard/verwaltung/hormozi",
            icon: Target,
            match: (pathname: string) => pathname.startsWith("/dashboard/verwaltung/hormozi"),
          },
          {
            label: "Watermark Entfernung",
            href: "/dashboard/verwaltung/watermark-entfernung",
            icon: Eraser,
            match: (pathname: string) => pathname.startsWith("/dashboard/verwaltung/watermark-entfernung"),
          },
        ]
      : []),
    ...(canViewDtUsage
      ? [
          {
            label: "Token-Nutzung",
            href: "/dashboard/verwaltung/usage",
            icon: BarChart3,
            match: (pathname: string) => pathname.startsWith("/dashboard/verwaltung/usage"),
          },
        ]
      : []),
  ];

  const transkripteItem: NavItem | null = isPlatformAdmin
    ? {
        label: "Transkripte",
        href: "/dashboard/transkripte",
        icon: FileText,
        match: (pathname: string) => pathname.startsWith("/dashboard/transkripte"),
      }
    : null;

  const adminItems: NavItem[] = [
    {
      label: "Agent-Anfragen",
      href: "/dashboard/admin/agent-requests",
      icon: ClipboardList,
      showDot: pendingAgentEditRequestsCount > 0,
      match: (pathname: string) => pathname.startsWith("/dashboard/admin/agent-requests"),
    },
    {
      label: "Firmenprofil-Änderungen",
      href: "/dashboard/admin/company-edits",
      icon: Landmark,
      showDot: pendingCompanyProfileEditsCount > 0,
      match: (pathname: string) => pathname.startsWith("/dashboard/admin/company-edits"),
    },
    { label: "Kundenbereich-Nachrichten", href: "/dashboard/admin/kundenbereich-nachrichten", icon: MessageSquare, showDot: newClientMessagesCount > 0 },
    {
      label: "Plattform-Übersicht",
      href: "/dashboard/admin/organisations",
      icon: Shield,
      match: (pathname: string) =>
        pathname.startsWith("/dashboard/admin/organisations") ||
        pathname.startsWith("/dashboard/admin/digital-twin"),
    },
    {
      label: "Plattform-Team",
      href: "/dashboard/admin/team",
      icon: Users,
      match: (pathname: string) => pathname.startsWith("/dashboard/admin/team"),
    },
    {
      label: "E-Mails",
      href: "/dashboard/admin/mails",
      icon: Mail,
      match: (pathname: string) => pathname.startsWith("/dashboard/admin/mails"),
    },
  ];

  const alleUmfragenItem: NavItem = {
    label: "Alle Umfragen",
    href: "/dashboard/surveys",
    icon: ClipboardList,
    showDot: pendingSurveyQuestionsCount > 0,
    match: (pathname: string) => pathname.startsWith("/dashboard/surveys"),
  };

  return (
    <div className="grid gap-4">
      <ZumChatButton size="full" className="w-full justify-center shadow-dt" />

      <nav className="grid gap-1">
        {mainItems.map((item) => (
          <NavLink key={item.href} item={item} />
        ))}
      </nav>

      {verwaltungItems.length > 0 || transkripteItem || isPlatformAdmin ? (
        <div className="grid gap-2 pt-2">
          <div className="border-t border-sbkm-navy/10 pt-3 dark:border-white/10">
            <p className="px-2 text-[11px] font-bold uppercase tracking-[0.14em] text-sbkm-ink-500">
              Verwaltung
            </p>
          </div>
          <nav className="grid gap-1">
            {verwaltungItems.map((item) => (
              <NavLink key={item.href} item={item} />
            ))}
            {isPlatformAdmin
              ? adminItems.map((item) => <NavLink key={item.href} item={item} />)
              : null}
            {transkripteItem ? (
              <NavLink key={transkripteItem.href} item={transkripteItem} />
            ) : null}
            {isPlatformAdmin ? <NavLink key={alleUmfragenItem.href} item={alleUmfragenItem} /> : null}
          </nav>
        </div>
      ) : null}
    </div>
  );
}
