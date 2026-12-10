"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { LayoutGroup } from "framer-motion";
import { Blend, FileSearch, Plus, Users } from "lucide-react";
import { toast } from "sonner";

import { DtAgentEditRequestModal } from "@/components/dt/agents/dt-agent-edit-request-modal";
import {
  DtAgentEditRequestsPanel,
  DtAgentsReadOnlyBanner,
} from "@/components/dt/agents/dt-agent-edit-requests-panel";
import {
  DtAgentListItem,
  agentFormValuesFromRow,
  type DtAgentListItemRow,
} from "@/components/dt/agents/dt-agent-list-item";
import { DtAgentCreateWizard } from "@/components/dt/agents/dt-agent-create-wizard";
import { DtAgentMixDialog } from "@/components/dt/agents/dt-agent-mix-dialog";
import { DtAgentsSidebar } from "@/components/dt/agents/dt-agents-sidebar";
import { quickActionsFromForm } from "@/components/dt/agents/dt-agent-form-fields";
import { DtPillButton } from "@/components/dt/dt-pill-button";
import { DtGlassCard } from "@/components/dt/dt-glass-card";
import type { DtAgentEditRequestRow } from "@/lib/dt/agent-edit-requests";
import {
  findMixAgent,
  isMixAgent,
  isMixOutdated,
  mixSourceCandidates,
  readMixInfo,
} from "@/lib/dt/agents/mix";
import { filterAgentsHiddenFromOrgMembers, isSeoAdvisorAgent } from "@/lib/dt/agents/seo-advisor";
import { isProtectedSeoAdvisorAgent } from "@/lib/dt/delete-agent-policy";
import { readSelectedOrganisationId } from "@/lib/shared/selected-organisation-storage";
import { organisationOptionLabel, type OrganisationOption } from "@/lib/shared/organisation-option";
import { cn } from "@/components/dt/cn";

type AgentRow = DtAgentListItemRow;

type GlobalPrompts = {
  default: string;
  seo_advisor: string;
};

function isProtectedAlwaysOn(agent: AgentRow): boolean {
  return isProtectedSeoAdvisorAgent(agent);
}

function globalPromptForAgent(agent: AgentRow, prompts: GlobalPrompts): string {
  if (agent.slug === "seo_advisor" || agent.kind === "seo_advisor") {
    return prompts.seo_advisor;
  }
  return prompts.default;
}

const SKELETON_ROW_COUNT = 6;
const SKELETON_ROW_HEIGHT_PX = 72;

function AgentsSkeleton() {
  return (
    <DtGlassCard variant="subtle" padding="none" className="overflow-hidden" aria-hidden>
      {Array.from({ length: SKELETON_ROW_COUNT }).map((_, i) => (
        <div
          key={i}
          className={cn(
            "animate-pulse bg-white/20 dark:bg-white/[0.02]",
            i < SKELETON_ROW_COUNT - 1 && "border-b border-sbkm-navy/5 dark:border-white/5",
          )}
          style={{ height: SKELETON_ROW_HEIGHT_PX }}
        />
      ))}
    </DtGlassCard>
  );
}

function AgentsListSkeleton() {
  return (
    <div
      className="grid gap-4"
      style={{ minHeight: SKELETON_ROW_COUNT * SKELETON_ROW_HEIGHT_PX }}
      aria-hidden
    >
      <AgentsSkeleton />
    </div>
  );
}

function AgentsSidebarSkeleton() {
  return (
    <aside className="grid gap-4" aria-hidden>
      <div className="h-[148px] animate-pulse rounded-dt-lg bg-sbkm-navy/[0.04] dark:bg-white/[0.03]" />
    </aside>
  );
}

function isValidOrgId(
  orgId: string | null | undefined,
  organisations: Array<{ id: string }>,
): orgId is string {
  return Boolean(orgId && organisations.some((organisation) => organisation.id === orgId));
}

export function DtAgentsManager(props: {
  organisations: OrganisationOption[];
  initialOrgId: string;
  initialCanDirectlyEdit?: boolean;
  /** Server-fetched agents for initialOrgId — skips first-paint skeleton. */
  initialAgents?: AgentRow[];
}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const hasSsrAgents = props.initialAgents !== undefined;
  const [orgId, setOrgId] = useState(props.initialOrgId);
  const [orgReady, setOrgReady] = useState(false);
  const [agents, setAgents] = useState<AgentRow[]>(() => props.initialAgents ?? []);
  const [initialLoading, setInitialLoading] = useState(() => !hasSsrAgents);
  const [refreshing, setRefreshing] = useState(false);
  const [canDirectlyEdit, setCanDirectlyEdit] = useState(
    props.initialCanDirectlyEdit ?? false,
  );
  const [editRequests, setEditRequests] = useState<DtAgentEditRequestRow[]>([]);
  const [requestAgent, setRequestAgent] = useState<AgentRow | null>(null);

  // Resolve preferred org before the first client fetch (URL > localStorage > SSR).
  useLayoutEffect(() => {
    const fromUrl = searchParams.get("org");
    let nextOrgId = props.initialOrgId;
    if (isValidOrgId(fromUrl, props.organisations)) {
      nextOrgId = fromUrl;
    } else {
      const stored = readSelectedOrganisationId();
      if (isValidOrgId(stored, props.organisations)) {
        nextOrgId = stored;
      }
    }
    setOrgId(nextOrgId);
    if (nextOrgId !== props.initialOrgId || !hasSsrAgents) {
      setInitialLoading(true);
      if (nextOrgId !== props.initialOrgId) setAgents([]);
    }
    setOrgReady(true);
    // Only bootstrap once; later URL org changes are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!orgReady) return;
    const fromUrl = searchParams.get("org");
    if (!isValidOrgId(fromUrl, props.organisations) || fromUrl === orgId) return;
    setOrgId(fromUrl);
    setEditingId(null);
    setQuickActionsOnly(false);
    setViewOnly(false);
    setInitialLoading(true);
  }, [searchParams, props.organisations, orgReady, orgId]);

  const [createWizardOpen, setCreateWizardOpen] = useState(false);
  const [mixDialogOpen, setMixDialogOpen] = useState(false);
  /** New key per opening, so the dialog starts with a fresh preselection. */
  const [mixDialogKey, setMixDialogKey] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [quickActionsOnly, setQuickActionsOnly] = useState(false);
  /** Customer: open agent settings as read-only preview. */
  const [viewOnly, setViewOnly] = useState(false);
  const [editValues, setEditValues] = useState(agentFormValuesFromRow({
    name: "",
    role: null,
    prompt_template: "",
    prompt_append: null,
    uses_global_prompt: false,
    quick_actions: [],
    is_enabled: true,
    position: 0,
  }));
  const [busy, setBusy] = useState(false);
  const [globalPrompts, setGlobalPrompts] = useState<GlobalPrompts>({
    default: "",
    seo_advisor: "",
  });

  // `?agent=` value seen on the last run, and one that still has to be opened
  // (its row may not be loaded yet).
  const lastUrlAgentRef = useRef<string | null | undefined>(undefined);
  const pendingUrlAgentRef = useRef<string | null>(null);

  // Keep Survey-KI focus in sync when opening an agent from deep links.
  // Only a change of the URL opens an agent: after Speichern/Abbrechen the URL
  // still holds the old `?agent=` until router.replace lands, and reopening the
  // form from it would refill it with the stale row (the old prompt).
  useEffect(() => {
    const agentFromUrl = searchParams.get("agent");
    if (agentFromUrl !== lastUrlAgentRef.current) {
      lastUrlAgentRef.current = agentFromUrl;
      pendingUrlAgentRef.current = agentFromUrl;
    }
    const pending = pendingUrlAgentRef.current;
    if (!pending) return;
    if (editingId === pending) {
      pendingUrlAgentRef.current = null;
      return;
    }
    const row = agents.find((a) => a.id === pending);
    if (!row) return;
    pendingUrlAgentRef.current = null;
    setEditingId(row.id);
    // Customers land on the read-only settings view; staff on full edit.
    setQuickActionsOnly(false);
    setViewOnly(!canDirectlyEdit);
    setEditValues(agentFormValuesFromRow(row));
  }, [searchParams, agents, editingId, canDirectlyEdit]);

  const orgName =
    organisationOptionLabel(props.organisations.find((o) => o.id === orgId));

  const pendingByAgentId = useMemo(() => {
    const map = new Map<string, DtAgentEditRequestRow>();
    for (const r of editRequests) {
      if (r.status === "pending") map.set(r.agent_id, r);
    }
    return map;
  }, [editRequests]);

  const agentsById = useMemo(
    () => new Map(agents.map((a) => [a.id, { name: a.name }])),
    [agents],
  );

  const editingAgent = useMemo(
    () => agents.find((a) => a.id === editingId) ?? null,
    [agents, editingId],
  );

  const mixAgent = useMemo(() => findMixAgent(agents), [agents]);
  const mixInfo = useMemo(() => (mixAgent ? readMixInfo(mixAgent.avatar_data) : null), [mixAgent]);
  const mixOutdated = Boolean(mixInfo && isMixOutdated(mixInfo, agents));
  const mixCandidates = useMemo(
    () => mixSourceCandidates(agents).map((a) => ({ id: a.id, name: a.name, role: a.role })),
    [agents],
  );

  const applyManageJson = useCallback((manageJson: {
    ok?: boolean;
    agents?: AgentRow[];
    canDirectlyEdit?: boolean;
  }) => {
    if (manageJson.ok && manageJson.agents) {
      const nextAgents = manageJson.canDirectlyEdit
        ? manageJson.agents
        : filterAgentsHiddenFromOrgMembers(manageJson.agents);
      setAgents(nextAgents);
    }
    if (manageJson.ok) setCanDirectlyEdit(Boolean(manageJson.canDirectlyEdit));
  }, []);

  const refreshRequests = useCallback(async () => {
    if (!orgId) return;
    const res = await fetch(`/api/dt/agents/edit-requests?org=${encodeURIComponent(orgId)}`);
    const json = (await res.json()) as { ok?: boolean; requests?: DtAgentEditRequestRow[] };
    if (json.ok && json.requests) setEditRequests(json.requests);
  }, [orgId]);

  const refreshSecondary = useCallback(async () => {
    const [globalRes] = await Promise.all([
      fetch("/api/dt/agents/default-prompt"),
      refreshRequests(),
    ]);

    const globalJson = (await globalRes.json()) as {
      ok?: boolean;
      prompts?: Partial<GlobalPrompts>;
    };
    if (globalJson.ok && globalJson.prompts) {
      setGlobalPrompts({
        default: globalJson.prompts.default ?? "",
        seo_advisor: globalJson.prompts.seo_advisor ?? "",
      });
    }
  }, [refreshRequests]);

  const refreshAgents = useCallback(async (opts: { silent?: boolean; dim?: boolean } = {}) => {
    const silent = Boolean(opts.silent);
    const dim = opts.dim ?? silent;
    if (dim) setRefreshing(true);
    else if (!silent) setInitialLoading(true);

    try {
      const manageRes = await fetch(`/api/dt/agents/manage?org=${encodeURIComponent(orgId)}`);
      const manageJson = (await manageRes.json()) as {
        ok?: boolean;
        agents?: AgentRow[];
        canDirectlyEdit?: boolean;
      };
      applyManageJson(manageJson);
    } finally {
      if (dim) setRefreshing(false);
      else if (!silent) setInitialLoading(false);
    }
  }, [orgId, applyManageJson]);

  const refresh = useCallback(async (silent = false) => {
    await Promise.all([
      refreshAgents({ silent, dim: silent }),
      refreshSecondary(),
    ]);
  }, [refreshAgents, refreshSecondary]);

  // First paint: show SSR agents immediately; only skeleton when org differs or no SSR data.
  useEffect(() => {
    if (!orgReady) return;

    const canUseSsr = hasSsrAgents && orgId === props.initialOrgId;
    let cancelled = false;

    void (async () => {
      if (canUseSsr) {
        setInitialLoading(false);
        // Soft revalidate list + load global prompt previews without blocking or dimming.
        await Promise.all([
          refreshAgents({ silent: true, dim: false }),
          refreshSecondary(),
        ]);
        return;
      }

      if (!cancelled) setInitialLoading(true);
      await refreshAgents({ silent: false });
      if (!cancelled) void refreshSecondary();
    })();

    return () => {
      cancelled = true;
    };
  }, [
    orgReady,
    orgId,
    hasSsrAgents,
    props.initialOrgId,
    refreshAgents,
    refreshSecondary,
  ]);

  function writeAgentQuery(agentId: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    if (agentId) params.set("agent", agentId);
    else params.delete("agent");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function startEdit(agent: AgentRow, mode: "full" | "quickActions" | "view" = "full") {
    setEditingId(agent.id);
    setQuickActionsOnly(mode === "quickActions");
    setViewOnly(mode === "view");
    setEditValues(agentFormValuesFromRow(agent));
    writeAgentQuery(agent.id);
  }

  function cancelEdit() {
    setEditingId(null);
    setQuickActionsOnly(false);
    setViewOnly(false);
    writeAgentQuery(null);
  }

  function openMixDialog() {
    setMixDialogKey((key) => key + 1);
    setMixDialogOpen(true);
  }

  async function deleteAgentChats(
    agent: AgentRow,
    opts?: { quiet?: boolean },
  ): Promise<{ ok: boolean; deletedCount: number }> {
    const res = await fetch("/api/dt/chats/bulk-delete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organisationId: orgId, agentId: agent.id }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      message?: string;
      deletedCount?: number;
    };
    if (!json.ok) {
      toast.error(json.message ?? "Chats des Agenten konnten nicht gelöscht werden.");
      return { ok: false, deletedCount: 0 };
    }
    const deletedCount = json.deletedCount ?? 0;
    if (!opts?.quiet && deletedCount > 0) {
      toast.success(
        `${deletedCount} Chat${deletedCount === 1 ? "" : "s"} von „${agent.name}" gelöscht.`,
      );
    }
    return { ok: true, deletedCount };
  }

  async function clearAgentChats(agent: AgentRow) {
    if (
      !window.confirm(
        `Alle Chats von „${agent.name}" wirklich löschen? Andere Agenten bleiben unberührt.`,
      )
    ) {
      return;
    }
    setBusy(true);
    await deleteAgentChats(agent);
    setBusy(false);
  }

  async function deleteAgent(agent: AgentRow) {
    if (isProtectedAlwaysOn(agent)) {
      toast.error("Der SEO-Berater kann nicht entfernt werden.");
      return;
    }
    const enabledCountLocal = agents.filter((a) => a.is_enabled).length;
    if (agent.is_enabled && enabledCountLocal <= 1) {
      toast.error("Mindestens ein aktiver Agent muss bleiben.");
      return;
    }
    if (
      !window.confirm(
        `Agent „${agent.name}" wirklich entfernen? Zugehörige Chats werden mitgelöscht.`,
      )
    ) {
      return;
    }
    setBusy(true);
    const chatsCleared = await deleteAgentChats(agent, { quiet: true });
    if (!chatsCleared.ok) {
      setBusy(false);
      return;
    }
    const res = await fetch(`/api/dt/agents/${agent.id}`, { method: "DELETE" });
    const json = (await res.json()) as { ok?: boolean; message?: string };
    setBusy(false);
    if (!json.ok) {
      toast.error(json.message ?? "Löschen fehlgeschlagen.");
      return;
    }
    toast.success(
      chatsCleared.deletedCount > 0
        ? `Agent „${agent.name}" und ${chatsCleared.deletedCount} Chat${chatsCleared.deletedCount === 1 ? "" : "s"} entfernt.`
        : `Agent „${agent.name}" entfernt.`,
    );
    if (editingId === agent.id) {
      setEditingId(null);
      setQuickActionsOnly(false);
      setViewOnly(false);
      writeAgentQuery(null);
    }
    await refresh(true);
  }

  async function saveEdit() {
    if (!editingId || viewOnly) return;
    setBusy(true);
    const body: Record<string, unknown> = quickActionsOnly
      ? { quickActions: quickActionsFromForm(editValues.quick) }
      : {
          name: editValues.name,
          role: editValues.role || null,
          promptAppend: editValues.promptAppend.trim() || null,
          quickActions: quickActionsFromForm(editValues.quick),
          isEnabled: editValues.enabled,
          position: editValues.position,
        };
    if (!quickActionsOnly) {
      if (editingAgent?.is_default) {
        body.usesGlobalPrompt = editValues.usesGlobalPrompt;
        if (!editValues.usesGlobalPrompt) {
          body.promptTemplate = editValues.prompt;
        }
      } else if (editingAgent && isSeoAdvisorAgent(editingAgent)) {
        body.usesGlobalPrompt = editingAgent.uses_global_prompt ?? true;
        if (!editingAgent.uses_global_prompt) {
          body.promptTemplate = editValues.prompt;
        }
      } else if (
        editingAgent?.source_survey_id ||
        editingAgent?.uses_global_prompt
      ) {
        // One editable field → prompt_append; shared rules from global DigitalTwin prompt.
        body.usesGlobalPrompt = true;
        body.promptTemplate = `Avatar: ${editValues.name}`;
        body.promptAppend = editValues.promptAppend.trim() || null;
      } else {
        body.promptTemplate = editValues.prompt;
      }
    }
    const res = await fetch(`/api/dt/agents/${editingId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { ok?: boolean; message?: string };
    setBusy(false);
    if (!json.ok) {
      toast.error(json.message ?? "Speichern fehlgeschlagen.");
      return;
    }
    const savedQuickActionsOnly = quickActionsOnly;
    setEditingId(null);
    setQuickActionsOnly(false);
    setViewOnly(false);
    writeAgentQuery(null);
    toast.success(savedQuickActionsOnly ? "Schnelltests gespeichert." : "Agent gespeichert.");
    await refresh(true);
  }

  async function toggleEnabled(agent: AgentRow, next: boolean) {
    setBusy(true);
    const res = await fetch(`/api/dt/agents/${agent.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isEnabled: next }),
    });
    const json = (await res.json()) as { ok?: boolean; message?: string };
    setBusy(false);
    if (!json.ok) {
      toast.error(json.message ?? "Status konnte nicht geändert werden.");
      return;
    }
    await refresh(true);
  }

  async function cancelRequest(requestId: string) {
    setBusy(true);
    const res = await fetch(`/api/dt/agents/edit-requests/${requestId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cancel" }),
    });
    const json = (await res.json()) as { ok?: boolean; message?: string };
    setBusy(false);
    if (!json.ok) {
      toast.error(json.message ?? "Zurückziehen fehlgeschlagen.");
      return;
    }
    await refresh(true);
  }

  const canDisableAgent = (agent: AgentRow) =>
    !agent.is_enabled || agents.filter((a) => a.is_enabled).length > 1;

  // What the SEO-Berater reads as Wunschkunden; the Mix is not one of them.
  const orgWunschkunden = agents
    .filter(
      (a) =>
        (a.kind === "wunschkunde" || a.kind === "persona") &&
        a.slug !== "default" &&
        !a.is_default &&
        !isMixAgent(a),
    )
    .map((a) => ({
      id: a.id,
      name: a.name,
      role: a.role,
      is_enabled: a.is_enabled,
    }));

  const contextHref = `/dashboard/verwaltung/agent-kontext?org=${encodeURIComponent(orgId)}${editingId ? `&agent=${encodeURIComponent(editingId)}` : agents[0] ? `&agent=${encodeURIComponent(agents[0].id)}` : ""}`;

  const showAdminChrome =
    canDirectlyEdit || (initialLoading && (props.initialCanDirectlyEdit ?? false));

  const agentsMainContent = (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start">
      <section className="grid min-w-0 gap-4">
        {/* min-w-0: the row titles are nowrap, so without this the list's
            min-content widens the card and it slides under the sidebar. */}
        <div className="relative min-w-0">
          {initialLoading ? (
            <AgentsListSkeleton />
          ) : agents.length === 0 ? (
            <DtGlassCard
              variant="subtle"
              className="flex min-h-[288px] flex-col items-center justify-center gap-3 py-12 text-center"
            >
              <div className="flex size-12 items-center justify-center rounded-xl bg-sbkm-mint/15 text-sbkm-navy dark:text-sbkm-mint">
                <Users className="size-6" aria-hidden />
              </div>
              <p className="font-semibold tracking-tight text-sbkm-navy dark:text-white">
                Noch keine Agenten
              </p>
              <p className="max-w-sm text-sm text-sbkm-ink-600 dark:text-white/55">
                {canDirectlyEdit
                  ? "Erstelle einen neuen Agenten über „Neuer Agent“."
                  : "Agenten werden bei der Organisation automatisch angelegt."}
              </p>
              {canDirectlyEdit ? (
                <DtPillButton
                  type="button"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setCreateWizardOpen(true)}
                >
                  <Plus className="size-4" aria-hidden />
                  Neuer Agent
                </DtPillButton>
              ) : null}
            </DtGlassCard>
          ) : (
            <DtGlassCard
              variant="subtle"
              padding="none"
              className={cn(
                "relative w-full min-w-0 overflow-hidden transition-opacity duration-150",
                refreshing && "opacity-60",
              )}
            >
              <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent dark:via-white/10" />
              <LayoutGroup id="agents-list">
                {agents.map((agent, i) => (
                <DtAgentListItem
                  key={agent.id}
                  agent={agent}
                  index={i}
                  compact
                  isLast={i === agents.length - 1}
                  busy={busy || refreshing}
                  canDirectlyEdit={canDirectlyEdit}
                  pendingReview={Boolean(pendingByAgentId.get(agent.id))}
                  isEditing={editingId === agent.id}
                  quickActionsOnly={quickActionsOnly && editingId === agent.id}
                  viewOnly={viewOnly && editingId === agent.id}
                  editValues={editValues}
                  onEditValuesChange={(patch) => setEditValues((v) => ({ ...v, ...patch }))}
                  onStartEdit={() => startEdit(agent)}
                  onStartView={canDirectlyEdit ? undefined : () => startEdit(agent, "view")}
                  onStartQuickActionsEdit={
                    canDirectlyEdit ? undefined : () => startEdit(agent, "quickActions")
                  }
                  onSaveEdit={() => void saveEdit()}
                  onCancelEdit={cancelEdit}
                  onToggleEnabled={(next) => void toggleEnabled(agent, next)}
                  onDeleteChats={
                    canDirectlyEdit ? () => void clearAgentChats(agent) : undefined
                  }
                  onDelete={() => void deleteAgent(agent)}
                  onSourceSaved={(source) => {
                    setAgents((prev) =>
                      prev.map((a) =>
                        a.id === agent.id
                          ? {
                              ...a,
                              source_survey_id: source.sourceSurveyId,
                              source_survey_response_id: source.sourceSurveyResponseId,
                            }
                          : a,
                      ),
                    );
                    toast.success("Fragebogen-Herkunft gespeichert.");
                  }}
                  onRequestChange={() => setRequestAgent(agent)}
                  onRebuildMix={
                    canDirectlyEdit && agent.id === mixAgent?.id ? openMixDialog : undefined
                  }
                  mixOutdated={agent.id === mixAgent?.id && mixOutdated}
                  canDisable={canDisableAgent(agent)}
                  alwaysOn={isProtectedAlwaysOn(agent)}
                  organisationId={orgId}
                  orgWunschkunden={orgWunschkunden}
                  globalPromptPreview={
                    agent.is_default
                      ? globalPromptForAgent(agent, globalPrompts)
                      : undefined
                  }
                />
                ))}
              </LayoutGroup>
            </DtGlassCard>
          )}

          {refreshing ? (
            <div
              className="pointer-events-none absolute inset-0 z-10 rounded-dt-lg"
              aria-hidden
            />
          ) : null}
        </div>

        {showAdminChrome ? (
          <div className="grid gap-2 lg:hidden">
            {initialLoading ? (
              <AgentsSidebarSkeleton />
            ) : (
              <DtAgentsSidebar
                busy={busy}
                onCreateAgent={() => setCreateWizardOpen(true)}
              />
            )}
          </div>
        ) : null}
      </section>

      {showAdminChrome ? (
        <div className="hidden min-w-0 lg:block">
          {initialLoading ? (
            <AgentsSidebarSkeleton />
          ) : (
            <DtAgentsSidebar
              busy={busy}
              onCreateAgent={() => setCreateWizardOpen(true)}
            />
          )}
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="mx-auto grid max-w-6xl gap-6">
      <header className="grid gap-4 border-b border-sbkm-navy/8 pb-6 dark:border-white/8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="grid gap-1">
            <p className="text-xs font-medium uppercase tracking-wide text-sbkm-ink-500 dark:text-white/40">
              {orgName}
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-sbkm-navy dark:text-white">
              Agenten
            </h1>
            {!canDirectlyEdit ? (
              <p className="max-w-xl text-sm text-sbkm-ink-600 dark:text-white/60">
                {initialLoading ? (
                  <span className="inline-block h-4 w-full max-w-md animate-pulse rounded bg-sbkm-navy/10 dark:bg-white/10" />
                ) : (
                  "Einstellungen ansehen und im Chat erleben. Schnelltests direkt speichern — andere Änderungen als Anfrage."
                )}
              </p>
            ) : null}
          </div>
          <div className="flex min-h-10 flex-wrap items-center gap-2 self-start">
            {showAdminChrome ? (
              <DtPillButton
                type="button"
                size="sm"
                className="gap-1.5"
                disabled={initialLoading || busy}
                onClick={() => setCreateWizardOpen(true)}
              >
                <Plus className="size-4" aria-hidden />
                Neuer Agent
              </DtPillButton>
            ) : null}
            {canDirectlyEdit && !initialLoading && !mixAgent ? (
              <DtPillButton
                type="button"
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={busy}
                onClick={openMixDialog}
              >
                <Blend className="size-4" aria-hidden />
                Mix-Agent erstellen
              </DtPillButton>
            ) : null}
            {showAdminChrome ? (
              <Link
                href={contextHref}
                className="inline-flex h-10 shrink-0 items-center gap-2 rounded-pill border border-sbkm-navy/15 bg-white/60 px-4 text-sm font-semibold text-sbkm-navy transition hover:bg-sbkm-mint/15 active:scale-[0.98] dark:border-white/15 dark:bg-white/5 dark:text-white"
              >
                <FileSearch className="size-4" aria-hidden />
                Kontext ansehen
              </Link>
            ) : null}
          </div>
        </div>
      </header>

      {!canDirectlyEdit && !initialLoading ? <DtAgentsReadOnlyBanner /> : null}

      {!canDirectlyEdit && !initialLoading ? (
        <DtAgentEditRequestsPanel
          requests={editRequests}
          agentsById={agentsById}
          busy={busy}
          onCancel={cancelRequest}
        />
      ) : null}

      {agentsMainContent}

      <DtAgentCreateWizard
        open={createWizardOpen}
        organisationId={orgId}
        organisationName={orgName}
        onClose={() => setCreateWizardOpen(false)}
        onCreated={() => {
          toast.success("Agent wurde angelegt.");
          void refresh(true);
        }}
      />

      {canDirectlyEdit ? (
        <DtAgentMixDialog
          key={mixDialogKey}
          open={mixDialogOpen}
          organisationId={orgId}
          organisationName={orgName}
          candidates={mixCandidates}
          rebuild={Boolean(mixAgent)}
          preselectedIds={mixInfo?.sourceAgentIds ?? null}
          onClose={() => setMixDialogOpen(false)}
          onSaved={({ created }) => {
            setMixDialogOpen(false);
            toast.success(created ? "Mix wurde erstellt." : "Mix wurde neu erstellt.");
            void refresh(true);
          }}
        />
      ) : null}

      <DtAgentEditRequestModal
        open={Boolean(requestAgent)}
        agent={requestAgent}
        organisationId={orgId}
        onClose={() => setRequestAgent(null)}
        onSubmitted={() => {
          toast.success("Änderungsanfrage gesendet — wir prüfen sie in Kürze.");
          void refresh(true);
        }}
      />
    </div>
  );
}
