import { z } from "zod";

import { loadOrgQuestions } from "@/lib/dt/content/org-questions";
import { setExistingInventoryDecisions } from "@/lib/dt/content/pipeline/actions";
import { EXISTING_INVENTORY_DECISIONS, EXISTING_INVENTORY_MAX } from "@/lib/dt/content/pipeline/existing-inventory";
import { contentError, contentOk, gateContentRoute, isValidContentSlug, readJsonBody } from "@/lib/dt/content/route-helpers";
import { buildReview, loadContentPage, loadContentSteps } from "@/lib/dt/content/store";

const bodySchema = z.object({
  organisationId: z.string().uuid(),
  /** The decisions to set, by passage id; the window sends all of them, the newest list wins. */
  decisions: z
    .array(z.object({ id: z.string().trim().min(1).max(20), decision: z.enum(EXISTING_INVENTORY_DECISIONS) }))
    .min(1)
    .max(EXISTING_INVENTORY_MAX),
});

/**
 * „Bestehender Text“: change what the Analyse decided for passages of the page's existing text
 * (Übernehmen / Neu schreiben / Weglassen). Stored in the Analyse's step output; only until SEO has
 * run and not while the page runs (409 with the reason). The answer is the fresh review.
 */
export async function PATCH(req: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  if (!isValidContentSlug(slug)) return contentError("Ungültige Seite.", 400);
  const parsed = bodySchema.safeParse(await readJsonBody(req));
  if (!parsed.success) return contentError("Ungültige Anfrage.", 400);
  const gated = await gateContentRoute(parsed.data.organisationId);
  if (!gated.ok) return gated.response;
  const { gate } = gated;

  try {
    const page = await loadContentPage(gate.service, gate.organisationId, slug);
    if (!page) return contentError("Seite nicht gefunden.", 404);
    const result = await setExistingInventoryDecisions(gate.service, page, parsed.data.decisions);
    if (!result.ok) return contentError(result.message, result.status);
    const [fresh, steps, orgQuestions] = await Promise.all([
      loadContentPage(gate.service, gate.organisationId, slug),
      loadContentSteps(gate.service, page.id),
      loadOrgQuestions(gate.service, gate.organisationId),
    ]);
    return contentOk({ review: buildReview(fresh ?? page, steps, null, { orgQuestions }) });
  } catch (error) {
    return contentError(error instanceof Error ? error.message : "Entscheidungen konnten nicht gespeichert werden.", 500);
  }
}
