import { PhaseCard } from "@/components/dt/client-portal/phase-card";
import { FeedSlot } from "@/components/dt/client-portal/slots/feed-slot";
import { MilestoneSlot } from "@/components/dt/client-portal/slots/milestone-slot";
import { SinceStartSlot } from "@/components/dt/client-portal/slots/since-start-slot";
import { TasksSlot } from "@/components/dt/client-portal/slots/tasks-slot";
import { TermsSlot } from "@/components/dt/client-portal/slots/terms-slot";
import { SourceBadge } from "@/components/dt/client-portal/source-badge";
import { StatusPills } from "@/components/dt/client-portal/status-pills";
import type { ClientPortalBlockProps } from "@/lib/dt/client-portal/view-context";

/**
 * Übersicht, top to bottom: greeting and status, Aufgaben, Termine, Phase, Seit Start der
 * Zusammenarbeit, Meilenstein, Was wir zuletzt gemacht haben. Each block except the phase
 * card is its own slot file in ../slots and renders nothing until its PR fills it.
 */
export function OverviewTab({ ctx }: ClientPortalBlockProps) {
  return (
    <div className="grid grid-cols-1 gap-4">
      <section className="grid gap-3" aria-labelledby="client-portal-greeting">
        <h1 id="client-portal-greeting" className="text-2xl font-bold tracking-tight sm:text-[28px]">
          Guten Tag, {ctx.greetingName}.
        </h1>
        <StatusPills ctx={ctx} />
        <SourceBadge ctx={ctx}>
          Name: erster Ansprechpartner im Firmenprofil, sonst Name der Organisation · Status: Projektstand
          und Onlinegang im Admin
        </SourceBadge>
      </section>

      <TasksSlot ctx={ctx} />
      <TermsSlot ctx={ctx} />
      <PhaseCard ctx={ctx} />
      <SinceStartSlot ctx={ctx} />
      <MilestoneSlot ctx={ctx} />
      <FeedSlot ctx={ctx} />
    </div>
  );
}
