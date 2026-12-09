/**
 * Vertrauenselemente: the short trust bar of a page (Festpreis, years in business, ratings,
 * certificates …). The organisation keeps its bullets in the Texte settings
 * (`dt_content_settings.trust_elements`, migration 20261209); the page text only holds the marker
 * `[VERTRAUENSELEMENTE]`, in a block of its own right after the hero (id `vertrauenselemente`,
 * role `vertrauenselemente`, no heading). The code inserts that block after step 2 and puts it
 * back after every later text step, like the hero block (`placeTrustElementsBlock`); no model
 * writes it. Trust elements never get a section of their own in the text: the fixed rule says so,
 * the code check here reports headings that look like one (`trustHeadingFindings`).
 *
 * On output the Startseite shows the stored bullets as a list in place of the marker; every other
 * page keeps the marker in the export (the web team places the bar) and shows a grey box in the
 * page window. Pure, so the browser, the routes and the steps read it alike.
 */

import type { ContentPageType } from "@/lib/dt/content/page-types";
import { CONTENT_MAX_BLOCKS, escapeHtml, htmlToPlainText, type ContentTextBlock } from "@/lib/dt/content/render";
import type { ContentFinding } from "@/lib/dt/content/types";

export const TRUST_ELEMENTS_MARKER = "[VERTRAUENSELEMENTE]";
export const TRUST_ELEMENTS_BLOCK_ID = "vertrauenselemente";
/** Adds `dt_content_settings.trust_elements`. Texte runs without it; only the bullets are missing then. */
export const TRUST_ELEMENTS_MIGRATION_FILE = "database/migrations/20261209_dt_content_trust_elements.sql";
export const TRUST_ELEMENTS_MIGRATION_MESSAGE = `Die Datenbank ist noch nicht auf dem neuesten Stand: Bitte ${TRUST_ELEMENTS_MIGRATION_FILE} einmal im Supabase SQL Editor ausführen. Bis dahin lassen sich keine Vertrauenselemente speichern; die Texte laufen weiter.`;

/** One bullet: short, it is a bar, not a paragraph. */
export const TRUST_ELEMENT_MAX_CHARS = 160;
export const TRUST_ELEMENTS_MAX = 12;
/** What the textarea of the settings accepts in all. */
export const TRUST_ELEMENTS_TEXT_MAX = 4_000;

/** The hero ids of pipeline/prompts.ts, repeated here so this module stays free of the prompts. */
const HERO_ID = "hero";
const SUMMARY_ID = "zusammenfassung";

const MARKER_RE = /\[\s*VERTRAUENSELEMENTE\s*\]/giu;
const MARKER_PARAGRAPH_RE = /<p>\s*\[\s*VERTRAUENSELEMENTE\s*\]\s*<\/p>/giu;

function cleanItem(raw: string): string {
  return raw
    .replace(/^\s*(?:[-–•*·✓✔]|\d{1,3}[.)])\s*/u, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TRUST_ELEMENT_MAX_CHARS);
}

function cleanList(items: readonly string[], max: number = TRUST_ELEMENTS_MAX): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const item = cleanItem(raw);
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

/** One bullet per line; bullets and numbering dropped, empty lines and repeats out, at most 12. */
export function parseTrustElements(text: string | null | undefined): string[] {
  return cleanList((text ?? "").replace(/\r\n?/g, "\n").split("\n"));
}

/** How many different bullets the text has, before the limit: the route refuses more than 12 instead of cutting. */
export function countTrustElements(text: string | null | undefined): number {
  return cleanList((text ?? "").replace(/\r\n?/g, "\n").split("\n"), Number.POSITIVE_INFINITY).length;
}

/** The stored column (`text[]`) as a clean list; anything else is no list. */
export function readTrustElements(raw: unknown): string[] {
  return Array.isArray(raw) ? cleanList(raw.filter((item): item is string => typeof item === "string")) : [];
}

// --- the block in the page text -----------------------------------------------------------------

/** The block as the code writes it: no heading, only the marker. */
export function trustElementsBlock(): ContentTextBlock {
  return { id: TRUST_ELEMENTS_BLOCK_ID, heading: null, level: 2, html: `<p>${TRUST_ELEMENTS_MARKER}</p>`, role: "vertrauenselemente" };
}

/** „Abschnitt überarbeiten lassen“ on the bar: its content comes from the settings, not from a model. */
export const TRUST_ELEMENTS_NOT_REVISABLE =
  "Die Leiste der Vertrauenselemente setzt der Code. Ihren Inhalt ändern Sie unter Einstellungen → Vertrauenselemente.";

export function isTrustElementsBlock(block: Pick<ContentTextBlock, "id"> | null | undefined): boolean {
  return block?.id === TRUST_ELEMENTS_BLOCK_ID;
}

export function hasTrustElementsBlock(blocks: readonly Pick<ContentTextBlock, "id">[]): boolean {
  return blocks.some(isTrustElementsBlock);
}

export function hasTrustElementsMarker(text: string): boolean {
  MARKER_RE.lastIndex = 0;
  const found = MARKER_RE.test(text);
  MARKER_RE.lastIndex = 0;
  return found;
}

/** A block of the model with the marker moved into it: the marker goes, the rest stays. */
function withoutMarker(block: ContentTextBlock): ContentTextBlock | null {
  if (!hasTrustElementsMarker(`${block.heading ?? ""} ${block.html}`)) return block;
  const html = block.html.replace(MARKER_PARAGRAPH_RE, "").replace(MARKER_RE, "").replace(/<p>\s*<\/p>/gi, "").replace(/\n{3,}/g, "\n\n").trim();
  const heading = block.heading ? block.heading.replace(MARKER_RE, "").replace(/\s+/g, " ").trim() || null : null;
  // A block that held nothing but the marker is a copy of the bar under another id.
  if (!heading && !htmlToPlainText(html).trim()) return null;
  return { ...block, heading, html };
}

/**
 * Where the bar goes: right after the hero. With the hero as the H1 (current Textvorlagen) the
 * hero is the H1 plus the Hero-Überschrift `zusammenfassung` right under it; with the older recipe
 * it is the slot `hero` under the H1. Without a hero: after the H1, else after the first block.
 */
function anchorIndex(blocks: readonly ContentTextBlock[]): number {
  const hero = blocks.findIndex((b) => b.id === HERO_ID);
  if (hero >= 0) {
    const next = blocks[hero + 1];
    if (blocks[hero]!.level === 1 && next && (next.id === SUMMARY_ID || next.role === "zusammenfassung")) return hero + 1;
    return hero;
  }
  const h1 = blocks.findIndex((b) => b.level === 1);
  return h1 >= 0 ? h1 : 0;
}

/**
 * The text with exactly one bar, as the code writes it, right after the hero: wherever a model
 * moved, changed, copied or dropped it. Markers it wrote into other blocks go. A text already at
 * the block limit gets no bar (the limit is never exceeded).
 */
export function placeTrustElementsBlock(blocks: readonly ContentTextBlock[]): ContentTextBlock[] {
  const rest = blocks
    .filter((b) => !isTrustElementsBlock(b))
    .map(withoutMarker)
    .filter((b): b is ContentTextBlock => b !== null);
  if (rest.length === 0) return [];
  if (rest.length >= CONTENT_MAX_BLOCKS) return rest;
  const at = anchorIndex(rest) + 1;
  return [...rest.slice(0, at), trustElementsBlock(), ...rest.slice(at)];
}

/**
 * A later step's text: the bar comes back where it belongs when the text before the step had it
 * (like `keepHeroBlock`). Texts without one (pages started before the bar existed) stay as they are.
 */
export function keepTrustElementsBlock(blocks: readonly ContentTextBlock[], previous: readonly Pick<ContentTextBlock, "id">[]): ContentTextBlock[] {
  return hasTrustElementsBlock(previous) ? placeTrustElementsBlock(blocks) : [...blocks];
}

// --- the code check: no section of its own ------------------------------------------------------

export const TRUST_HEADING_FINDING_TITLE = "Eigener Abschnitt für Vertrauenselemente";

/**
 * A heading that announces a trust section: „Warum wir“ / „Warum <Firma>?“, „Darum …“,
 * „Ihre Vorteile“, anything with „Vertrauen“. A longer factual question („Warum ist ein
 * Klaviertransport teurer als ein Umzug?“) is a question of the reader, not a trust section.
 */
export function looksLikeTrustHeading(heading: string | null | undefined): boolean {
  const text = (heading ?? "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (/vertrau/iu.test(text)) return true;
  if (/^darum\b/iu.test(text)) return true;
  if (/\b(?:ihre|unsere|deine|eure)\s+vorteile\b/iu.test(text)) return true;
  if (/^warum\b/iu.test(text)) {
    const aboutUs = /\b(?:wir|uns|unser\w*|mit uns)\b/iu.test(text);
    const words = text.replace(/[?!.]+$/u, "").split(" ").length;
    return aboutUs || !text.endsWith("?") || words <= 4;
  }
  return false;
}

export function isTrustHeadingFinding(finding: Pick<ContentFinding, "title">): boolean {
  return finding.title === TRUST_HEADING_FINDING_TITLE;
}

/** One open point per heading that looks like a trust section; the text itself is never rewritten. */
export function trustHeadingFindings(blocks: readonly ContentTextBlock[]): ContentFinding[] {
  return blocks
    .filter((b) => !isTrustElementsBlock(b) && b.level >= 2 && looksLikeTrustHeading(b.heading))
    .map((b) => ({
      title: TRUST_HEADING_FINDING_TITLE,
      problem: `Die Überschrift „${b.heading!.replace(/\s+/g, " ").trim()}“ klingt nach einem eigenen Abschnitt für Vertrauenselemente. Festpreis, Jahre am Markt, Bewertungen, Zertifikate und „Warum wir“ stehen in der Leiste ${TRUST_ELEMENTS_MARKER} direkt nach dem Hero, nicht in einem eigenen Abschnitt.`,
      proposal:
        "Den Abschnitt auflösen: die Angaben unter Einstellungen → Vertrauenselemente eintragen und im Fließtext höchstens einmal kurz erwähnen (Abschnitt überarbeiten lassen) – oder so lassen, wenn der Abschnitt etwas anderes ist.",
      severity: "medium",
      severity_label: "Mittel",
      block_id: b.id,
    }));
}

/** The page's open points with this check's ones replaced by `next` (the latest text counts). */
export function withTrustHeadingFindings(findings: readonly ContentFinding[], next: readonly ContentFinding[]): ContentFinding[] {
  return [...findings.filter((f) => !isTrustHeadingFinding(f)), ...next];
}

// --- output: export and page window -------------------------------------------------------------

/** What the output needs: the page's type and the organisation's bullets (null: column not there yet). */
export type TrustElementsView = { pageType: ContentPageType | null; items: readonly string[] | null };

export const TRUST_ELEMENTS_BOX_LABEL = "Vertrauenselemente (Leiste)";
export const TRUST_ELEMENTS_MISSING_NOTE = "Vertrauenselemente in den Einstellungen eintragen";

function listHtml(items: readonly string[]): string {
  return `<ul>\n${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("\n")}\n</ul>`;
}

function replaceMarker(html: string, replacement: string): string {
  return html.replace(MARKER_PARAGRAPH_RE, replacement).replace(MARKER_RE, replacement);
}

function startseiteItems(view: TrustElementsView): readonly string[] {
  return view.pageType === "startseite" ? (view.items ?? []) : [];
}

/**
 * The exports (HTML, fragment, .txt, .md): on the Startseite the stored bullets as a list in place
 * of the marker; on every other page, and on a Startseite without bullets, the marker stays.
 */
export function exportTrustElementsHtml(html: string, view: TrustElementsView): string {
  const items = startseiteItems(view);
  if (items.length === 0 || !hasTrustElementsMarker(html)) return html;
  return replaceMarker(html, listHtml(items));
}

/**
 * The page window: on the Startseite the bullets as a list; without bullets a grey box asking for
 * them; on every other page a grey box „Vertrauenselemente (Leiste)“. Display only, never saved.
 */
export function previewTrustElementsHtml(html: string, view: TrustElementsView): string {
  if (!hasTrustElementsMarker(html)) return html;
  const items = startseiteItems(view);
  if (items.length > 0) return replaceMarker(html, listHtml(items));
  const note = view.pageType === "startseite" ? `<span class="dt-trust-note">${TRUST_ELEMENTS_MISSING_NOTE}</span>` : "";
  return replaceMarker(html, `<div class="dt-trust-box"><strong>${TRUST_ELEMENTS_BOX_LABEL}</strong>${note}</div>`);
}

/** The grey box in the page window's frame. */
export const TRUST_ELEMENTS_PREVIEW_CSS =
  ".dt-trust-box{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin:0 0 12px;padding:10px 14px;border:1px dashed #B8BCCB;border-radius:8px;background:#EEF0F6;color:#4B4B6B;font-size:13px;line-height:1.5}.dt-trust-box strong{font-weight:600;color:#2E2E50}.dt-trust-note{font-size:12px}";
