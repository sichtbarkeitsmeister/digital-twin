import { z } from "zod";

import { contentError, contentOk, gateContentRoute, readJsonBody } from "@/lib/dt/content/route-helpers";
import { TRUST_ELEMENTS_MAX, TRUST_ELEMENTS_TEXT_MAX, countTrustElements, parseTrustElements } from "@/lib/dt/content/trust-elements";
import { loadContentTrustElements, saveContentTrustElements } from "@/lib/dt/content/trust-elements-store";
import type { ContentTrustElementsResult } from "@/lib/dt/content/types";

const putSchema = z.object({
  organisationId: z.string().uuid(),
  /** One bullet per line, as typed in the card. */
  trust_elements: z.string().max(TRUST_ELEMENTS_TEXT_MAX),
});

/** „Vertrauenselemente“ in Texte: the organisation's bullets for the bar after the hero. */
export async function GET(req: Request) {
  const gated = await gateContentRoute(new URL(req.url).searchParams.get("org"));
  if (!gated.ok) return gated.response;
  try {
    return contentOk(await loadContentTrustElements(gated.gate.service, gated.gate.organisationId));
  } catch {
    return contentError("Vertrauenselemente konnten nicht geladen werden.", 500);
  }
}

/** „Speichern“: at most 12 bullets; empty lines, bullets and repeats are dropped. */
export async function PUT(req: Request) {
  const parsed = putSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) return contentError(`Die Vertrauenselemente dürfen höchstens ${TRUST_ELEMENTS_TEXT_MAX} Zeichen lang sein.`, 400);
  const gated = await gateContentRoute(parsed.data.organisationId);
  if (!gated.ok) return gated.response;
  if (countTrustElements(parsed.data.trust_elements) > TRUST_ELEMENTS_MAX) {
    return contentError(`Höchstens ${TRUST_ELEMENTS_MAX} Vertrauenselemente, eins pro Zeile.`, 400);
  }
  const items = parseTrustElements(parsed.data.trust_elements);
  const saved = await saveContentTrustElements(gated.gate.service, gated.gate.organisationId, items);
  if (!saved.ok) return contentError(saved.error, saved.status);
  const data: ContentTrustElementsResult = { available: true, items, message: null };
  return contentOk(data);
}
