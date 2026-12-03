import { z } from "zod";

import { pageFactsCheckNeeded, skipReason, startContentRun } from "@/lib/dt/content/pipeline/actions";
import { reconcileContentPages } from "@/lib/dt/content/pipeline/health";
import { loadPageFactsReadiness, type PageFactsReadiness } from "@/lib/dt/content/pipeline/page-facts";
import { PAGE_FACTS_BLOCKED_CODE } from "@/lib/dt/content/pipeline/page-facts-model";
import {
  contentError,
  contentOk,
  gateContentRoute,
  isValidContentSlug,
  readJsonBody,
} from "@/lib/dt/content/route-helpers";
import { loadContentPages, loadContentSettings, syncContentPagesFromStructure } from "@/lib/dt/content/store";
import type { ContentRunThroughResult } from "@/lib/dt/content/types";
import { kickJobsWorker } from "@/lib/jobs/kick-worker";

export const maxDuration = 300;

const bodySchema = z.union([
  z.object({
    organisationId: z.string().uuid(),
    pages: z.array(z.string().refine(isValidContentSlug)).min(1).max(500),
    force: z.boolean().optional(),
  }),
  z.object({
    organisationId: z.string().uuid(),
    all: z.literal(true),
    force: z.boolean().optional(),
  }),
]);

/**
 * "Texte erstellen": one background job per selected page. When pages would be written without
 * their Faktenauszug, nothing starts: 409 with `code: "page_facts_blocked"`, and the window sends
 * the same selection again with `force: true` („Trotzdem starten“).
 */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await readJsonBody(req));
  if (!parsed.success) return contentError("Bitte mindestens eine Seite auswählen.", 400);

  const gated = await gateContentRoute(parsed.data.organisationId);
  if (!gated.ok) return gated.response;
  const { gate } = gated;

  let pages;
  try {
    const settings = await loadContentSettings(gate.service, gate.organisationId);
    if (!settings) return contentError("Bitte erst die Einstellungen für Texte bestätigen.", 400);

    await syncContentPagesFromStructure(gate.service, gate.organisationId).catch(() => null);
    const rows = await loadContentPages(gate.service, gate.organisationId);
    // Pages whose job died must not answer „Läuft bereits“ forever.
    pages = (await reconcileContentPages(gate.service, rows)).pages;
  } catch (error) {
    return contentError(error instanceof Error ? error.message : "Seiten konnten nicht geladen werden.", 500);
  }
  const wanted =
    "all" in parsed.data
      ? pages
      : pages.filter((p) => (parsed.data as { pages: string[] }).pages.includes(p.slug));
  if (wanted.length === 0) return contentError("Keine passende Seite gefunden.", 404);

  const force = parsed.data.force === true;
  // Conversations and evaluation belong to the organisation, not to a page: read once.
  let readinessLoad: Promise<PageFactsReadiness> | null = null;
  const readiness = () => (readinessLoad ??= loadPageFactsReadiness(gate.service, gate.organisationId));

  const startable = wanted.filter((page) => !skipReason(page));
  if (!force && startable.length > 0) {
    // Decided for the whole selection before any page starts: one question, the same selection again.
    const checked = await readiness();
    if (checked.level === "block") {
      try {
        for (const page of startable) {
          if (await pageFactsCheckNeeded(gate.service, page.id)) {
            return contentError(checked.message ?? "Die Seiten würden ohne Faktenauszug geschrieben.", 409, PAGE_FACTS_BLOCKED_CODE);
          }
        }
      } catch (error) {
        return contentError(error instanceof Error ? error.message : "Seiten konnten nicht geprüft werden.", 500);
      }
    }
  }

  const result: ContentRunThroughResult = { jobs: [], skipped: [], warning: null };
  for (const page of wanted) {
    const reason = skipReason(page);
    if (reason) {
      result.skipped.push({ page: page.name, reason });
      continue;
    }
    const started = await startContentRun(gate.service, page, gate.userId, force, { readiness });
    if (!started.ok) {
      result.skipped.push({ page: page.name, reason: started.message });
      continue;
    }
    if (started.warning) result.warning = started.warning;
    result.jobs.push({
      id: started.jobId ?? page.id,
      slug: page.slug,
      page: page.name,
      state: "running",
      status_url: `/api/dt/content/jobs/${started.jobId ?? page.id}`,
    });
  }

  if (result.jobs.length > 0) kickJobsWorker(Math.min(result.jobs.length, 3));
  return contentOk(result, 202);
}
