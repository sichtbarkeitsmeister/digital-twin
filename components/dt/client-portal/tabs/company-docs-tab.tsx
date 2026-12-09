import { Suspense } from "react";

import { cn } from "@/components/dt/cn";
import { PortalDocsForm, type PortalDocsTask } from "@/components/dt/client-portal/docs/portal-docs-form";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { cpMuted } from "@/components/dt/client-portal/styles";
import { DOCS_AREA_BY_TASK_TEMPLATE } from "@/lib/dt/client-portal/docs-areas";
import { loadClientTasks } from "@/lib/dt/client-portal/tasks-store";
import { countOnboardingFiles, loadOnboarding } from "@/lib/dt/onboarding/store";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";
import { createClient } from "@/lib/supabase/server";

/**
 * Ihr Unternehmen › Unterlagen und Zugänge (`?tab=docs`): the Onboarding record as seven
 * numbered areas with a status each. Same data, actions, upload route and encryption as
 * /dashboard/onboarding (which keeps working). Opened from a task (`&task=`), an upload reports
 * an upload task and a save reports an access task. Platform admins see a read-only preview.
 */
export async function CompanyDocsTab({ ctx }: ClientPortalBlockProps) {
  const supabase = await createClient();
  const [onboarding, fileCount, tasksLoad] = await Promise.all([
    loadOnboarding(ctx.organisationId, supabase),
    countOnboardingFiles(ctx.organisationId, supabase),
    loadClientTasks(supabase, ctx.organisationId),
  ]);

  // Open upload/access tasks; the form picks the one in `?task=`.
  const tasks: PortalDocsTask[] = tasksLoad.tasks
    .filter((task) => task.status === "open" && (task.ctaKind === "upload" || task.ctaKind === "access"))
    .map((task) => ({
      id: task.id,
      title: task.title,
      kind: task.ctaKind as PortalDocsTask["kind"],
      area: (task.templateKey && DOCS_AREA_BY_TASK_TEMPLATE[task.templateKey]) || (task.ctaKind === "upload" ? "media" : null),
    }));

  return (
    <div className="grid grid-cols-1 gap-4">
      <section className="grid gap-2" aria-labelledby="client-portal-docs-title">
        <h2 id="client-portal-docs-title" className="text-2xl font-bold tracking-tight sm:text-[28px]">
          Unterlagen und Zugänge
        </h2>
        <p className={cn("max-w-2xl text-sm", cpMuted)}>
          Alles, was wir für Ihre Website brauchen, an einem Ort. Zugangsdaten speichern wir verschlüsselt.
        </p>
        <SourceBadge ctx={ctx}>Onboarding (dt_org_onboarding) · Zugangsdaten verschlüsselt · Cloud-Ablage später</SourceBadge>
      </section>

      <Suspense fallback={<p className={cn("text-sm", cpMuted)}>Wird geladen …</p>}>
        <PortalDocsForm
          key={ctx.organisationId}
          organisationId={ctx.organisationId}
          isPlatformAdmin={ctx.isPlatformAdmin}
          initialRecord={onboarding.record}
          initialUpdatedAt={onboarding.updatedAt}
          initialFileCount={fileCount}
          tasks={tasks}
        />
      </Suspense>
    </div>
  );
}
