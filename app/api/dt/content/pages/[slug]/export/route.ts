import { contentExportFile, contentExportResponse, isContentExportFormat } from "@/lib/dt/content/export";
import { contentError, gateContentRoute, isValidContentSlug } from "@/lib/dt/content/route-helpers";
import { kundePrueftQuestionsInNotes, markKundePrueftHtml } from "@/lib/dt/content/pipeline/kunde-prueft";
import { effectiveContentPageType } from "@/lib/dt/content/page-types";
import { loadContentPage } from "@/lib/dt/content/store";
import { exportTrustElementsHtml, hasTrustElementsMarker } from "@/lib/dt/content/trust-elements";
import { loadTrustElementItems } from "@/lib/dt/content/trust-elements-store";

export async function GET(req: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  if (!isValidContentSlug(slug)) return contentError("Ungültige Seite.", 400);

  const url = new URL(req.url);
  const format = url.searchParams.get("format") ?? "html";
  if (!isContentExportFormat(format)) return contentError("Unbekanntes Format.", 400);

  const gated = await gateContentRoute(url.searchParams.get("org"));
  if (!gated.ok) return gated.response;
  const { gate } = gated;

  let page;
  try {
    page = await loadContentPage(gate.service, gate.organisationId, slug);
  } catch (error) {
    return contentError(error instanceof Error ? error.message : "Seite konnte nicht geladen werden.", 500);
  }
  if (!page) return contentError("Seite nicht gefunden.", 404);
  if (!page.html) return contentError("Für diese Seite gibt es noch keinen Text.", 404);

  // Placeholders the customer is checking leave the tool as a bold „[KUNDE PRÜFT: …]“ in every format.
  const pending = kundePrueftQuestionsInNotes(page.notes);
  // The Startseite's trust bar leaves as the organisation's bullets; every other page keeps the marker.
  const pageType = effectiveContentPageType(page);
  const items = pageType === "startseite" && hasTrustElementsMarker(page.html) ? await loadTrustElementItems(gate.service, gate.organisationId) : [];
  const html = markKundePrueftHtml(exportTrustElementsHtml(page.html, { pageType, items }), pending);
  const marked = html !== page.html;

  return contentExportResponse(
    // `levels=1`: the Markdown export with „[H2]“ marks; the text export always has them.
    contentExportFile(
      format,
      { slug, title: page.title || page.name, metaDescription: page.meta_description, html, markdown: marked ? null : page.markdown },
      { levelLabels: format === "txt" || (format === "md" && url.searchParams.get("levels") === "1"), metaHeader: true },
    ),
  );
}
