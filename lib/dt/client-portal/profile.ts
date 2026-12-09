/**
 * Kundenbereich "Ihr Unternehmen" › Anbieterprofil and Zielkunden: shapes, the normaliser for
 * model output, stored JSON and admin edits, and the per-item states. Pure (no DB, no React,
 * no e-mail), so client components may import it and scripts/test-client-portal-profile.ts
 * covers it.
 *
 * Stored in `dt_client_profile_summary` (draft and published, see
 * database/migrations/20261215_dt_client_profile.sql):
 * - anbieter:   [{ key, title, text }]
 * - zielkunden: [{ key, initials, name, who, trigger, fears, proof, question, agent_id? }]
 */
import { z } from "zod";

import { organisationInitials } from "@/lib/dt/client-portal/tabs";

export const CLIENT_PROFILE_SUMMARY_TABLE = "dt_client_profile_summary";
export const CLIENT_CONFIRMATIONS_TABLE = "dt_client_confirmations";
export const CLIENT_PROFILE_PUBLISHED_RPC = "client_profile_published";
export const CLIENT_PROFILE_MIGRATION_FILE = "database/migrations/20261215_dt_client_profile.sql";

export const CLIENT_PROFILE_SUMMARY_SELECT =
  "organisation_id,kind,draft,published,sources,generated_at,generated_by,model,published_at,published_by,updated_at";

export const CLIENT_PROFILE_KINDS = ["anbieter", "zielkunden"] as const;
export type ClientProfileKind = (typeof CLIENT_PROFILE_KINDS)[number];

export const CLIENT_PROFILE_KIND_LABELS: Record<ClientProfileKind, string> = {
  anbieter: "Anbieterprofil",
  zielkunden: "Zielkunden",
};

export function isClientProfileKind(value: unknown): value is ClientProfileKind {
  return typeof value === "string" && (CLIENT_PROFILE_KINDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Anbieter sections
// ---------------------------------------------------------------------------

/** The sections in display order. `hint` goes into the model's tool description. */
export const ANBIETER_PROFILE_SECTIONS = [
  { key: "ziele", title: "Ziele", hint: "Was der Betrieb erreichen will (Wachstum, Mitarbeiter, Auftragsart, Region).", aliases: ["ziel", "ziele und weiterentwicklung", "weiterentwicklung"] },
  { key: "positionierung", title: "Positionierung", hint: "Wer der Betrieb ist und wofür er steht, in einem Satz für Außenstehende.", aliases: ["position", "unternehmen", "unternehmen und kern", "kern", "preis und positionierung"] },
  { key: "kernleistungen", title: "Kernleistungen", hint: "Die wichtigsten Leistungen und Schwerpunkte.", aliases: ["leistungen", "leistungen und schwerpunkte", "angebot", "schwerpunkte"] },
  { key: "alleinstellung", title: "Alleinstellung", hint: "Was den Betrieb von anderen unterscheidet, mit den genannten Belegen.", aliases: ["usp", "alleinstellungsmerkmal", "alleinstellungsmerkmale"] },
  { key: "wettbewerb", title: "Wettbewerb und Abgrenzung", hint: "Gegen wen er antritt und worin er sich abgrenzt.", aliases: ["wettbewerb und abgrenzung", "abgrenzung", "mitbewerber", "konkurrenz"] },
  { key: "werte", title: "Werte und Haltung", hint: "Wie der Betrieb arbeitet und was ihm wichtig ist.", aliases: ["werte und haltung", "haltung"] },
  { key: "sprache", title: "Sprache und Ton", hint: "Wie der Betrieb mit Kunden spricht (Du/Sie, Ton, Wörter, die passen oder nicht).", aliases: ["sprache und ton", "ton", "tonalitaet", "tonalitat"] },
  { key: "einsatzgebiet", title: "Einsatzgebiet", hint: "Orte, Regionen oder Umkreis, in denen der Betrieb arbeitet.", aliases: ["region", "gebiet", "einzugsgebiet", "standort"] },
] as const;

export type AnbieterProfileSectionKey = (typeof ANBIETER_PROFILE_SECTIONS)[number]["key"];

export type AnbieterProfileSection = {
  key: AnbieterProfileSectionKey;
  title: string;
  text: string;
};

export const ANBIETER_SECTION_TEXT_MAX = 1_200;

// ---------------------------------------------------------------------------
// Zielkunden cards
// ---------------------------------------------------------------------------

export type ZielkundenCard = {
  key: string;
  initials: string;
  name: string;
  /** One line: who these customers are. */
  who: string;
  /** Auslöser: what makes them look for the business. */
  trigger: string;
  /** Sorgen und Einwände. */
  fears: string;
  /** Was sie überzeugt. */
  proof: string;
  /** One typical question in the customer's own words, without quotes. */
  question: string;
  /** The persona agent in `dt_agents` this card summarises; proposals then go to Agent-Anfragen. */
  agent_id?: string;
};

export const ZIELKUNDEN_MAX_CARDS = 5;

export const ZIELKUNDEN_FIELD_MAX = {
  name: 80,
  who: 240,
  trigger: 600,
  fears: 600,
  proof: 600,
  question: 300,
} as const;

export const ZIELKUNDEN_FIELD_LABELS = {
  name: "Name",
  who: "Wer",
  trigger: "Auslöser",
  fears: "Sorgen und Einwände",
  proof: "Was sie überzeugt",
  question: "Typische Frage",
} as const;

export type ClientProfileItems<K extends ClientProfileKind> = K extends "anbieter"
  ? AnbieterProfileSection[]
  : ZielkundenCard[];

export type ClientProfileSummaryItems = AnbieterProfileSection[] | ZielkundenCard[];

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Lower case, no accents, "&" → "und", letters and digits only. */
function compact(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, "und")
    .replace(/[^a-z0-9]+/g, "");
}

/** Words the model uses for "nothing in the sources"; such a value counts as empty. */
const EMPTY_PHRASES = new Set(
  [
    "",
    "-",
    "n/a",
    "na",
    "ka",
    "keine",
    "keineangabe",
    "keineangaben",
    "keineinformation",
    "keineinformationen",
    "keineinformationenvorhanden",
    "nichtbekannt",
    "unbekannt",
    "leer",
    "nichts",
    "offen",
    "null",
    "none",
    "tbd",
  ].map(compact),
);

const EMPTY_SENTENCE =
  /^(?:(?:dazu|hierzu)\s+)?(?:(?:liegen|gibt es|enthalten die quellen)\s+)?keine?\s+(?:angaben?|informationen?|hinweise?|aussagen?)\b|\bquellen\s+(?:enthalten|nennen|sagen)\s+(?:dazu\s+|hierzu\s+)?nichts\b|^nicht\s+(?:bekannt|genannt|angegeben)\b/i;

function textValue(value: unknown, depth = 0): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (Array.isArray(value) && depth < 2) {
    return value
      .map((part) => textValue(part, depth + 1).trim())
      .filter(Boolean)
      .join(" ");
  }
  if (isRecord(value) && depth < 2) {
    for (const field of ["text", "value", "inhalt", "content"]) {
      if (field in value) return textValue(value[field], depth + 1);
    }
  }
  return "";
}

/** Trims, joins lines and runs of spaces, and clips at `max` (on a word boundary, with "…"). */
export function cleanProfileText(value: unknown, max: number): string {
  const text = textValue(value).replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (EMPTY_PHRASES.has(compact(text)) || EMPTY_SENTENCE.test(text)) return "";
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:–-]+$/, "")}…`;
}

const QUOTES = /^[\s„“”"‚‘’'»«›‹]+|[\s„“”"‚‘’'»«›‹]+$/g;

function cleanQuestion(value: unknown): string {
  return cleanProfileText(textValue(value).replace(QUOTES, ""), ZIELKUNDEN_FIELD_MAX.question).replace(QUOTES, "");
}

function firstText(record: Record<string, unknown>, fields: readonly string[]): unknown {
  for (const field of fields) {
    if (field in record && textValue(record[field]).trim()) return record[field];
  }
  return "";
}

/** The list inside a model answer or stored JSON: an array, or the first array under a known key. */
function listFrom(raw: unknown, keys: readonly string[]): unknown[] | null {
  if (Array.isArray(raw)) return raw;
  if (!isRecord(raw)) return null;
  for (const key of keys) {
    if (Array.isArray(raw[key])) return raw[key] as unknown[];
  }
  return null;
}

// ---------------------------------------------------------------------------
// Normaliser: Anbieter
// ---------------------------------------------------------------------------

const SECTION_BY_NAME = new Map<string, AnbieterProfileSectionKey>();
for (const section of ANBIETER_PROFILE_SECTIONS) {
  for (const name of [section.key, section.title, ...section.aliases]) SECTION_BY_NAME.set(compact(name), section.key);
}

export function anbieterSectionKeyFrom(value: unknown): AnbieterProfileSectionKey | null {
  if (typeof value !== "string") return null;
  return SECTION_BY_NAME.get(compact(value)) ?? null;
}

export function anbieterSectionTitle(key: AnbieterProfileSectionKey): string {
  return ANBIETER_PROFILE_SECTIONS.find((section) => section.key === key)?.title ?? key;
}

/**
 * Model output, stored JSON or an admin edit → the sections in display order. Accepts a list of
 * `{ key | title, text }` or an object keyed by section (the tool's shape). Unknown sections
 * and empty ones ("keine Angaben", "-", …) are dropped; the first non-empty text of a section wins.
 */
export function normalizeAnbieterSections(raw: unknown): AnbieterProfileSection[] {
  const texts = new Map<AnbieterProfileSectionKey, string>();
  const take = (key: AnbieterProfileSectionKey | null, value: unknown) => {
    if (!key || texts.has(key)) return;
    const text = cleanProfileText(value, ANBIETER_SECTION_TEXT_MAX);
    if (text) texts.set(key, text);
  };

  const list = listFrom(raw, ["sections", "abschnitte", "anbieter", "items"]);
  if (list) {
    for (const item of list) {
      if (!isRecord(item)) continue;
      const key =
        anbieterSectionKeyFrom(item.key) ?? anbieterSectionKeyFrom(item.title) ?? anbieterSectionKeyFrom(item.name);
      take(key, firstText(item, ["text", "inhalt", "beschreibung", "content", "value", "summary"]));
    }
  } else if (isRecord(raw)) {
    for (const [field, value] of Object.entries(raw)) take(anbieterSectionKeyFrom(field), value);
  }

  return ANBIETER_PROFILE_SECTIONS.filter((section) => texts.has(section.key)).map((section) => ({
    key: section.key,
    title: section.title,
    text: texts.get(section.key)!,
  }));
}

// ---------------------------------------------------------------------------
// Normaliser: Zielkunden
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CARD_KEY = /^[a-z0-9][a-z0-9_-]{0,59}$/;

export function profileSlug(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "gruppe";
}

function cardInitials(raw: unknown, name: string): string {
  const given = typeof raw === "string" ? raw.replace(/[^\p{L}\p{N}]/gu, "") : "";
  if (given.length >= 1 && given.length <= 3) return given.toUpperCase();
  const initials = organisationInitials(name);
  return initials === "?" ? "ZK" : initials;
}

/**
 * Model output, stored JSON or an admin edit → at most five cards. A card needs a name and at
 * least one of who / Auslöser / Sorgen / Was überzeugt. Keys are kept when valid, else made from
 * the name, and made unique. `agent_id` survives only as a uuid (and, with `agentIds`, only for
 * one of those agents, once).
 */
export function normalizeZielkundenCards(
  raw: unknown,
  options?: { agentIds?: ReadonlySet<string> },
): ZielkundenCard[] {
  const list = listFrom(raw, ["zielkunden", "zielgruppen", "cards", "karten", "groups", "items"]) ?? [];
  const cards: ZielkundenCard[] = [];
  const keys = new Set<string>();
  const agents = new Set<string>();

  for (const item of list) {
    if (cards.length >= ZIELKUNDEN_MAX_CARDS) break;
    if (!isRecord(item)) continue;
    const name = cleanProfileText(firstText(item, ["name", "title", "titel", "zielgruppe", "label"]), ZIELKUNDEN_FIELD_MAX.name);
    const who = cleanProfileText(firstText(item, ["who", "wer", "beschreibung", "description", "summary"]), ZIELKUNDEN_FIELD_MAX.who);
    const trigger = cleanProfileText(firstText(item, ["trigger", "ausloeser", "auslöser", "anlass"]), ZIELKUNDEN_FIELD_MAX.trigger);
    const fears = cleanProfileText(firstText(item, ["fears", "sorgen", "einwaende", "einwände", "sorgen_und_einwaende", "objections"]), ZIELKUNDEN_FIELD_MAX.fears);
    const proof = cleanProfileText(firstText(item, ["proof", "ueberzeugt", "überzeugt", "was_ueberzeugt", "convinces"]), ZIELKUNDEN_FIELD_MAX.proof);
    const question = cleanQuestion(firstText(item, ["question", "frage", "typische_frage", "typical_question"]));
    if (!name || !(who || trigger || fears || proof)) continue;

    const rawKey = typeof item.key === "string" ? item.key.trim() : "";
    const base = CARD_KEY.test(rawKey) ? rawKey : profileSlug(name);
    let key = base;
    for (let n = 2; keys.has(key); n += 1) key = `${base.slice(0, 56)}-${n}`;
    keys.add(key);

    const rawAgent = typeof item.agent_id === "string" ? item.agent_id.trim() : typeof item.agentId === "string" ? item.agentId.trim() : "";
    const agentOk =
      UUID.test(rawAgent) && !agents.has(rawAgent.toLowerCase()) && (!options?.agentIds || options.agentIds.has(rawAgent));

    const card: ZielkundenCard = {
      key,
      initials: cardInitials(item.initials, name),
      name,
      who,
      trigger,
      fears,
      proof,
      question,
    };
    if (agentOk) {
      card.agent_id = rawAgent;
      agents.add(rawAgent.toLowerCase());
    }
    cards.push(card);
  }
  return cards;
}

export function normalizeProfileItems(
  kind: ClientProfileKind,
  raw: unknown,
  options?: { agentIds?: ReadonlySet<string> },
): ClientProfileSummaryItems {
  return kind === "anbieter" ? normalizeAnbieterSections(raw) : normalizeZielkundenCards(raw, options);
}

// ---------------------------------------------------------------------------
// Items, keys and changes
// ---------------------------------------------------------------------------

export type ClientProfileItemKey = `${ClientProfileKind}.${string}`;

export function profileItemKey(kind: ClientProfileKind, key: string): ClientProfileItemKey {
  return `${kind}.${key}`;
}

export function isProfileItemKey(value: unknown): value is ClientProfileItemKey {
  return typeof value === "string" && /^(anbieter|zielkunden)\.[a-z0-9_-]{1,80}$/.test(value);
}

/** One readable block per item (e-mail, Firmenprofil-Änderungen "vorher"). */
export function profileItemText(kind: ClientProfileKind, item: AnbieterProfileSection | ZielkundenCard): string {
  if (kind === "anbieter") return (item as AnbieterProfileSection).text;
  const card = item as ZielkundenCard;
  return [
    card.who,
    card.trigger ? `${ZIELKUNDEN_FIELD_LABELS.trigger}: ${card.trigger}` : "",
    card.fears ? `${ZIELKUNDEN_FIELD_LABELS.fears}: ${card.fears}` : "",
    card.proof ? `${ZIELKUNDEN_FIELD_LABELS.proof}: ${card.proof}` : "",
    card.question ? `${ZIELKUNDEN_FIELD_LABELS.question}: „${card.question}“` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function profileItemTitle(kind: ClientProfileKind, item: AnbieterProfileSection | ZielkundenCard): string {
  return kind === "anbieter" ? (item as AnbieterProfileSection).title : (item as ZielkundenCard).name;
}

function itemSignature(item: Record<string, unknown>): string {
  return JSON.stringify(
    Object.keys(item)
      .filter((field) => field !== "key")
      .sort()
      .map((field) => [field, item[field] ?? null]),
  );
}

/**
 * Item keys whose content a new release changes or removes. Their "Stimmt so" no longer
 * applies, so publishing deletes those confirmations.
 */
export function changedProfileItemKeys(
  kind: ClientProfileKind,
  before: readonly (AnbieterProfileSection | ZielkundenCard)[],
  after: readonly (AnbieterProfileSection | ZielkundenCard)[],
): ClientProfileItemKey[] {
  const next = new Map(after.map((item) => [item.key, itemSignature(item as Record<string, unknown>)]));
  return before
    .filter((item) => next.get(item.key) !== itemSignature(item as Record<string, unknown>))
    .map((item) => profileItemKey(kind, item.key));
}

/** Same items, same content: the draft has nothing new to release. */
export function sameProfileItems(
  a: readonly (AnbieterProfileSection | ZielkundenCard)[] | null,
  b: readonly (AnbieterProfileSection | ZielkundenCard)[] | null,
): boolean {
  if (!a || !b) return a === b;
  if (a.length !== b.length) return false;
  return a.every((item, index) => {
    const other = b[index];
    return Boolean(other) && item.key === other!.key && itemSignature(item as Record<string, unknown>) === itemSignature(other as Record<string, unknown>);
  });
}

// ---------------------------------------------------------------------------
// States the client sees
// ---------------------------------------------------------------------------

export type ClientProfileItemState = "open" | "confirmed" | "proposed";

/** A pending proposal wins over an earlier "Stimmt so". */
export function profileItemState(
  itemKey: string,
  confirmed: ReadonlySet<string>,
  proposed: ReadonlySet<string>,
): ClientProfileItemState {
  if (proposed.has(itemKey)) return "proposed";
  if (confirmed.has(itemKey)) return "confirmed";
  return "open";
}

export function zielkundenConfirmedText(confirmed: number, total: number): string {
  return `${confirmed} von ${total} ${total === 1 ? "Zielgruppe" : "Zielgruppen"} bestätigt`;
}

export const CLIENT_PROFILE_EMPTY_TEXT = "Diese Übersicht stellen wir nach den Workshops für Sie zusammen.";

export const CLIENT_PROFILE_LOAD_ERROR_TEXT =
  "Diese Übersicht konnte gerade nicht geladen werden. Bitte laden Sie die Seite in ein paar Minuten neu.";

export const CLIENT_PROFILE_ADMIN_PREVIEW_NOTE =
  "Vorschau: „Stimmt so“ und „Änderung vorschlagen“ klickt nur der Kunde. Seine Vorschläge landen in „Firmenprofil-Änderungen“ und „Agent-Anfragen“.";

export const CLIENT_PROFILE_ADMIN_ACTION_MESSAGE =
  "Bestätigen und Vorschlagen ist dem Kunden vorbehalten. Als Admin bitte den Entwurf im Admin-Kasten bearbeiten.";

/** Only promise a mail when one actually went out. */
export function profileProposalConfirmation(teamNotified: boolean): string {
  return teamNotified
    ? "Danke! Ihr Vorschlag ist bei uns. Ihr Team wurde informiert."
    : "Danke! Ihr Vorschlag ist bei uns eingegangen.";
}

export const CLIENT_PROFILE_CONFLICT_MESSAGE = "Dieser Entwurf wurde inzwischen geändert – bitte neu laden.";

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export const PROFILE_PROPOSAL_MAX = 2_000;

export const profileProposalSchema = z
  .string()
  .trim()
  .min(3, "Bitte beschreiben Sie kurz, was sich ändern soll.")
  .max(PROFILE_PROPOSAL_MAX, `Bitte höchstens ${PROFILE_PROPOSAL_MAX} Zeichen.`);

const sectionInput = z.object({
  key: z.string().max(40),
  title: z.string().max(80).optional(),
  text: z.string().max(ANBIETER_SECTION_TEXT_MAX + 200),
});

const cardInput = z.object({
  key: z.string().max(80),
  initials: z.string().max(10).optional(),
  name: z.string().max(ZIELKUNDEN_FIELD_MAX.name + 40),
  who: z.string().max(ZIELKUNDEN_FIELD_MAX.who + 100),
  trigger: z.string().max(ZIELKUNDEN_FIELD_MAX.trigger + 200),
  fears: z.string().max(ZIELKUNDEN_FIELD_MAX.fears + 200),
  proof: z.string().max(ZIELKUNDEN_FIELD_MAX.proof + 200),
  question: z.string().max(ZIELKUNDEN_FIELD_MAX.question + 100),
  agent_id: z.string().max(40).optional(),
});

/** What the admin editor sends; normalised again on the server. */
export const profileItemsInputSchema = z.union([
  z.array(sectionInput).max(ANBIETER_PROFILE_SECTIONS.length),
  z.array(cardInput).max(ZIELKUNDEN_MAX_CARDS),
]);

// ---------------------------------------------------------------------------
// Proposals into the existing review flows
// ---------------------------------------------------------------------------

/** Field name in `dt_agent_edit_requests.proposed_changes`; the admin page shows it as the label. */
export const AGENT_REQUEST_PROPOSAL_FIELD = "Vorschlag aus dem Kundenbereich";

/** Prefix of `dt_company_profile_edits.changes[].key` for Kundenbereich proposals. */
export const COMPANY_EDIT_KEY_PREFIX = "kundenbereich.";

/**
 * One entry of `dt_company_profile_edits.changes` (the shape the Firmenprofil-Änderungen page
 * lists: key, label, before, after). The table requires a non-empty array.
 */
export function profileProposalCompanyChange(input: {
  kind: ClientProfileKind;
  item: AnbieterProfileSection | ZielkundenCard;
  proposal: string;
}): { key: string; label: string; before: string; after: string } {
  return {
    key: `${COMPANY_EDIT_KEY_PREFIX}${profileItemKey(input.kind, input.item.key)}`,
    label: `Kundenbereich · ${CLIENT_PROFILE_KIND_LABELS[input.kind]} · ${profileItemTitle(input.kind, input.item)}`,
    before: profileItemText(input.kind, input.item),
    after: input.proposal.trim(),
  };
}

/** Item key of a Firmenprofil-Änderungen entry written by the Kundenbereich, else null. */
export function itemKeyFromCompanyChangeKey(key: unknown): ClientProfileItemKey | null {
  if (typeof key !== "string" || !key.startsWith(COMPANY_EDIT_KEY_PREFIX)) return null;
  const rest = key.slice(COMPANY_EDIT_KEY_PREFIX.length);
  return isProfileItemKey(rest) ? rest : null;
}

export function profileProposalNote(input: {
  kind: ClientProfileKind;
  item: AnbieterProfileSection | ZielkundenCard;
  proposal: string;
}): string {
  const where = `${CLIENT_PROFILE_KIND_LABELS[input.kind]} › ${profileItemTitle(input.kind, input.item)}`;
  return `Änderungsvorschlag aus dem Kundenbereich (${where}): ${input.proposal.trim()}`.slice(0, 2_000);
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/** What the last generation read; counts only. */
export type ClientProfileSources = {
  workshopPoints: number;
  workshopStatus: string | null;
  fragebogenTitle: string | null;
  fragebogenFacts: number;
  transcripts: boolean;
  agents: number;
};

export type ClientProfileSummaryRow = {
  organisationId: string;
  kind: ClientProfileKind;
  draft: ClientProfileSummaryItems | null;
  published: ClientProfileSummaryItems | null;
  sources: ClientProfileSources | null;
  generatedAt: string | null;
  generatedBy: string | null;
  model: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
  updatedAt: string | null;
};

function isoOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function readSources(value: unknown): ClientProfileSources | null {
  if (!isRecord(value) || Object.keys(value).length === 0) return null;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
  return {
    workshopPoints: n(value.workshopPoints),
    workshopStatus: typeof value.workshopStatus === "string" ? value.workshopStatus : null,
    fragebogenTitle: typeof value.fragebogenTitle === "string" ? value.fragebogenTitle : null,
    fragebogenFacts: n(value.fragebogenFacts),
    transcripts: value.transcripts === true,
    agents: n(value.agents),
  };
}

export function clientProfileSummaryFromRow(row: Record<string, unknown>): ClientProfileSummaryRow | null {
  if (!isClientProfileKind(row.kind) || typeof row.organisation_id !== "string") return null;
  const kind = row.kind;
  return {
    organisationId: row.organisation_id,
    kind,
    draft: row.draft == null ? null : normalizeProfileItems(kind, row.draft),
    published: row.published == null ? null : normalizeProfileItems(kind, row.published),
    sources: readSources(row.sources),
    generatedAt: isoOrNull(row.generated_at),
    generatedBy: isoOrNull(row.generated_by),
    model: isoOrNull(row.model),
    publishedAt: isoOrNull(row.published_at),
    publishedBy: isoOrNull(row.published_by),
    updatedAt: isoOrNull(row.updated_at),
  };
}

/**
 * True when the error means this PR's migration has not run: a missing table or function
 * (Postgres 42P01 / 42883, PostgREST PGRST205 / PGRST202).
 */
export function isMissingClientProfileSchema(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  if (["42P01", "42883", "PGRST205", "PGRST202"].includes(error.code ?? "")) return true;
  const message = error.message ?? "";
  return (
    /dt_client_profile_summary|dt_client_confirmations|client_profile_published/.test(message) &&
    /does not exist|could not find/i.test(message)
  );
}
