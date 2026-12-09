/**
 * The role of an Abschnitt on its page (Hero, Pain Points, Ablauf …): what the section does for
 * the reader, independent of its heading and level. The text steps set it (`role` in the block
 * schema, fixed rule `BLOCK_ROLE_RULE` in pipeline/prompts.ts), the page HTML stores it next to
 * the id (`<section data-block-id="…" data-block-role="…">`, render.ts), the page window shows it
 * as a small label next to the H1/H2 badge. Exports never carry it.
 *
 * The list is fixed: an unknown value becomes „sonstiges“; a block without one takes the role of
 * the block with the same id in the previous text (`settleBlockRoles`). Steps that must not change
 * roles (Watermark Entfernung, „Abschnitt überarbeiten“, „Antworten einarbeiten“) put the previous
 * ones back (`keepBlockRoles`). Pure.
 */

export const CONTENT_BLOCK_ROLES = [
  "hero",
  "zusammenfassung",
  "einleitung",
  "pain_points",
  "wunschergebnis",
  "ablauf",
  "leistung",
  "beweis",
  "bewertungen",
  "vertrauenselemente",
  "frage",
  "kontakt_cta",
  "sonstiges",
] as const;
export type ContentBlockRole = (typeof CONTENT_BLOCK_ROLES)[number];

/** What a block gets when its role is unknown or cannot be carried over. */
export const CONTENT_BLOCK_ROLE_FALLBACK: ContentBlockRole = "sonstiges";

/** German labels for the page window. */
export const CONTENT_BLOCK_ROLE_LABELS: Record<ContentBlockRole, string> = {
  hero: "Hero",
  zusammenfassung: "Zusammenfassung",
  einleitung: "Einleitung",
  pain_points: "Pain Points",
  wunschergebnis: "Wunschergebnis",
  ablauf: "Ablauf",
  leistung: "Leistung",
  beweis: "Beweis",
  bewertungen: "Bewertungen",
  vertrauenselemente: "Vertrauenselemente",
  frage: "Frage",
  kontakt_cta: "Kontakt / CTA",
  sonstiges: "Sonstiges",
};

/** What each role means, in the words the fixed rule and the tool schema give the model. */
export const CONTENT_BLOCK_ROLE_MEANINGS: Record<ContentBlockRole, string> = {
  hero: "die H1 bzw. der Hero ganz oben",
  zusammenfassung: "die Kernaussage bzw. Hero-Überschrift direkt unter der H1",
  einleitung: "Einstieg ins Thema",
  pain_points: "das Problem, der Schmerz oder die Sorge des Lesers, in seinen Worten",
  wunschergebnis: "das Ergebnis, das der Leser sich wünscht (Traumziel), und wie es sich anfühlt",
  ablauf: "Ablauf, Schritte, Vorgehen",
  leistung: "eine Leistung oder ein Angebot mit seinem Nutzen",
  beweis: "Praxisfall, Referenz, Beispiel aus der Arbeit des Anbieters",
  bewertungen: "Kundenstimmen und Bewertungen",
  vertrauenselemente: "nur die Leiste [VERTRAUENSELEMENTE] direkt nach dem Hero; die setzt der Code, vergib diese Rolle nie selbst",
  frage: "Abschnitt mit einer Frage als Überschrift (FAQ, Frage-Überschrift)",
  kontakt_cta: "Kontakt und Handlungsaufforderung",
  sonstiges: "alles andere",
};

export function isContentBlockRole(value: unknown): value is ContentBlockRole {
  return typeof value === "string" && (CONTENT_BLOCK_ROLES as readonly string[]).includes(value);
}

/**
 * A role as a model or the stored HTML gives it. Case, spaces and hyphens are forgiven
 * („Pain Points“, „kontakt-cta“); any other non-empty value is „sonstiges“; nothing (or an
 * empty value) stays undefined, so the caller can carry the previous role over.
 */
export function readBlockRole(raw: unknown): ContentBlockRole | undefined {
  if (typeof raw !== "string") return undefined;
  const key = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!key) return undefined;
  return isContentBlockRole(key) ? key : CONTENT_BLOCK_ROLE_FALLBACK;
}

export function contentBlockRoleLabel(role: ContentBlockRole | null | undefined): string {
  return role ? CONTENT_BLOCK_ROLE_LABELS[role] : "";
}

type RoleBlock = { id: string; role?: ContentBlockRole };

function rolesById(previous: readonly RoleBlock[]): Map<string, ContentBlockRole> {
  const map = new Map<string, ContentBlockRole>();
  for (const block of previous) if (block.role && !map.has(block.id)) map.set(block.id, block.role);
  return map;
}

/**
 * Every block with a role: its own, else the one of the block with the same id in the previous
 * text, else „sonstiges“. Blocks that have one are returned as they are.
 */
export function settleBlockRoles<T extends RoleBlock>(blocks: readonly T[], previous: readonly RoleBlock[]): T[] {
  const before = rolesById(previous);
  return blocks.map((block) => (block.role ? block : { ...block, role: before.get(block.id) ?? CONTENT_BLOCK_ROLE_FALLBACK }));
}

/**
 * The previous role of every block with the same id, whatever the new answer says: for steps that
 * rewrite wording but are not to change what a section is. A block the previous text did not have
 * (or had without a role) keeps its own.
 */
export function keepBlockRoles<T extends RoleBlock>(blocks: readonly T[], previous: readonly RoleBlock[]): T[] {
  const before = rolesById(previous);
  return blocks.map((block) => {
    const role = before.get(block.id);
    if (!role || role === block.role) return block;
    return { ...block, role };
  });
}

/** One block with the role of `previous` (or without one when it had none): „Abschnitt überarbeiten“. */
export function withRoleOf<T extends RoleBlock>(block: T, previous: RoleBlock): T {
  if (previous.role === block.role) return block;
  const next = { ...block };
  if (previous.role) next.role = previous.role;
  else delete next.role;
  return next;
}

/**
 * The page window's role labels: drawn by CSS from `data-block-role`, so an edited heading never
 * carries the label into the text (like the „[H2]“ badge). A section with a heading shows the
 * label after the heading; one without shows it on a line of its own above its text.
 */
export function blockRoleLabelCss(): string {
  const pill =
    "display:inline-block;margin-left:8px;padding:1px 8px;border-radius:999px;background:#EEF0F6;color:#4B4B6B;font-size:11px;font-weight:600;line-height:1.6;letter-spacing:.01em;vertical-align:middle;white-space:nowrap";
  const line =
    "display:block;width:max-content;margin:0 0 6px;padding:1px 8px;border-radius:999px;background:#EEF0F6;color:#4B4B6B;font-size:11px;font-weight:600;line-height:1.6;letter-spacing:.01em";
  return CONTENT_BLOCK_ROLES.map((role) => {
    const label = CONTENT_BLOCK_ROLE_LABELS[role].replace(/["\\]/g, "");
    const sel = `[data-block-role="${role}"]`;
    return [
      `${sel}>:is(h1,h2,h3,h4)::after{content:"${label}";${pill}}`,
      `${sel}:not(:has(>h1,>h2,>h3,>h4))::before{content:"${label}";${line}}`,
    ].join("");
  }).join("");
}
