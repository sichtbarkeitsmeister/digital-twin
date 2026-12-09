/**
 * Kundenbereich "Ihr Unternehmen": the summary normaliser (fake model output → stored shape,
 * empty sections dropped), the model request with a fake call, release diffs, item states,
 * proposals into the review flows and the seven areas of "Unterlagen und Zugänge".
 * Run: npx tsx scripts/test-client-portal-profile.ts
 */
import assert from "node:assert/strict";

import {
  docsAreasCounterText,
  docsAreasDoneCount,
  docsAreaStatuses,
} from "../lib/dt/client-portal/docs-areas";
import {
  AGENT_REQUEST_PROPOSAL_FIELD,
  ANBIETER_PROFILE_SECTIONS,
  changedProfileItemKeys,
  cleanProfileText,
  clientProfileSummaryFromRow,
  isMissingClientProfileSchema,
  itemKeyFromCompanyChangeKey,
  normalizeAnbieterSections,
  normalizeZielkundenCards,
  profileItemKey,
  profileItemState,
  profileItemsInputSchema,
  profileProposalCompanyChange,
  profileProposalConfirmation,
  profileProposalSchema,
  sameProfileItems,
  zielkundenConfirmedText,
} from "../lib/dt/client-portal/profile";
import {
  buildProfileSummaryRequest,
  generateProfileSummaryWith,
  missingProfileSourcesMessage,
  profileSourcesSummary,
  type ProfileSourceBundle,
} from "../lib/dt/client-portal/profile-summary-prompt";
import { clientTaskDocsHref } from "../lib/dt/client-portal/tasks";
import { EMPTY_ONBOARDING_RECORD, type DtOnboardingRecord } from "../lib/dt/onboarding/copy";

async function main() {
  // --- Anbieter: tool shape (object keyed by section) -----------------------------------------

  const anbieterToolOutput = {
    ziele: "  Der Betrieb will mehr\nSanierungsaufträge im Umland gewinnen.  ",
    positionierung: "Meisterbetrieb für Dachsanierung.",
    kernleistungen: "Steildach, Flachdach und Dachfenster.",
    alleinstellung: "",
    wettbewerb: "Keine Angaben.",
    werte: "-",
    sprache: "Die Quellen enthalten dazu nichts.",
    einsatzgebiet: "Düsseldorf und 30 km Umkreis.",
    unbekannt: "Wird verworfen.",
  };
  const sections = normalizeAnbieterSections(anbieterToolOutput);
  assert.deepEqual(
    sections.map((section) => section.key),
    ["ziele", "positionierung", "kernleistungen", "einsatzgebiet"],
    "empty, placeholder and unknown sections are dropped; order is the display order",
  );
  assert.equal(sections[0]!.text, "Der Betrieb will mehr Sanierungsaufträge im Umland gewinnen.");
  assert.equal(sections[0]!.title, "Ziele");
  assert.equal(sections[3]!.title, "Einsatzgebiet");

  // --- Anbieter: list shape with titles and aliases ---------------------------------------------

  const fromList = normalizeAnbieterSections({
    sections: [
      { title: "Wettbewerb & Abgrenzung", text: "Grenzt sich über feste Ansprechpartner ab." },
      { key: "leistungen", content: "Dachsanierung." },
      { title: "Kernleistungen", text: "Zweiter Eintrag, wird ignoriert." },
      { title: "Sprache und Ton", text: { text: "Duzt seine Kunden nicht." } },
      "kein Objekt",
    ],
  });
  assert.deepEqual(
    fromList.map((section) => [section.key, section.text]),
    [
      ["kernleistungen", "Dachsanierung."],
      ["wettbewerb", "Grenzt sich über feste Ansprechpartner ab."],
      ["sprache", "Duzt seine Kunden nicht."],
    ],
  );
  assert.deepEqual(normalizeAnbieterSections(null), []);
  assert.deepEqual(normalizeAnbieterSections("Text"), []);
  // Stored JSON reads back unchanged.
  assert.deepEqual(normalizeAnbieterSections(sections), sections);

  // Long text is clipped on a word boundary.
  const long = cleanProfileText("Wort ".repeat(400), 100);
  assert.ok(long.length <= 100 && long.endsWith("…"), "clipped with an ellipsis");

  // --- Zielkunden ---------------------------------------------------------------------------

  const agentA = "11111111-1111-4111-8111-111111111111";
  const agentB = "22222222-2222-4222-8222-222222222222";
  const foreign = "33333333-3333-4333-8333-333333333333";
  const zielkundenToolOutput = {
    zielkunden: [
      {
        name: "Bauherren mit Altbau",
        who: "Eigentümer älterer Häuser.",
        trigger: "Undichtes Dach nach dem Winter.",
        fears: "Kostenexplosion.",
        proof: "Festpreis und Fotos ähnlicher Projekte.",
        question: "„Was kostet ein neues Dach ungefähr?“",
        agent_id: agentA,
      },
      {
        name: "Bauherren mit Altbau",
        who: "Zweite Karte mit gleichem Namen.",
        trigger: "",
        fears: "",
        proof: "",
        question: "",
        agent_id: agentA,
      },
      { name: "Hausverwaltungen", who: "", trigger: "", fears: "", proof: "", question: "Leer bis auf die Frage", agent_id: agentB },
      { name: "", who: "Ohne Namen", trigger: "x", fears: "x", proof: "x", question: "x" },
      { name: "Gewerbe", who: "Hallenbesitzer.", trigger: "Sturmschaden.", fears: "Ausfallzeit.", proof: "Schnelle Termine.", question: "Wann können Sie kommen?", agent_id: foreign },
      { name: "Gruppe 4", who: "a", trigger: "", fears: "", proof: "", question: "" },
      { name: "Gruppe 5", who: "b", trigger: "", fears: "", proof: "", question: "" },
      { name: "Gruppe 6", who: "c", trigger: "", fears: "", proof: "", question: "" },
      { name: "Gruppe 7", who: "d", trigger: "", fears: "", proof: "", question: "" },
    ],
  };
  const cards = normalizeZielkundenCards(zielkundenToolOutput, { agentIds: new Set([agentA, agentB]) });
  assert.equal(cards.length, 5, "at most five cards");
  assert.deepEqual(
    cards.map((card) => card.key),
    ["bauherren-mit-altbau", "bauherren-mit-altbau-2", "gewerbe", "gruppe-4", "gruppe-5"],
    "cards without name or content are dropped; keys from the name, unique",
  );
  assert.equal(cards[0]!.initials, "BM");
  assert.equal(cards[0]!.question, "Was kostet ein neues Dach ungefähr?", "quotes are stripped");
  assert.equal(cards[0]!.agent_id, agentA);
  assert.equal(cards[1]!.agent_id, undefined, "one agent per card");
  assert.equal(cards[2]!.agent_id, undefined, "agents of other organisations are dropped");
  assert.deepEqual(normalizeZielkundenCards(cards), cards, "stored JSON reads back unchanged");
  assert.deepEqual(normalizeZielkundenCards({ zielgruppen: [{ titel: "Alias", wer: "Felder mit deutschen Namen" }] })[0]!.who, "Felder mit deutschen Namen");
  assert.deepEqual(normalizeZielkundenCards(undefined), []);

  // --- Model request with a fake call ---------------------------------------------------------

  const bundle: ProfileSourceBundle = {
    organisationName: "Dach Müller GmbH",
    websiteUrl: "https://dach-mueller.example",
    place: "40210 Düsseldorf",
    workshop: { status: "approved", points: [{ label: "Leistungen & Schwerpunkte", current: "Steildach." }, { label: "Team", current: "" }] },
    fragebogen: { title: "Anbieter", facts: [{ label: "Region", stepTitle: "Betrieb", value: "Düsseldorf" }] },
    transcripts: "## Meeting-Transkripte\nWunschkunden …",
    agents: [{ id: agentA, name: "Bauherr Bernd", role: "Altbau", description: "Hat ein altes Haus." }],
  };
  assert.deepEqual(profileSourcesSummary(bundle), {
    workshopPoints: 1,
    workshopStatus: "approved",
    fragebogenTitle: "Anbieter",
    fragebogenFacts: 1,
    transcripts: true,
    agents: 1,
  });
  const anbieterRequest = buildProfileSummaryRequest("anbieter", bundle);
  assert.equal(anbieterRequest.tool.name, "submit_anbieterprofil");
  assert.deepEqual(
    (anbieterRequest.tool.input_schema as { required: string[] }).required,
    ANBIETER_PROFILE_SECTIONS.map((section) => section.key),
  );
  assert.ok(anbieterRequest.user.includes("Steildach."), "workshop points go in");
  assert.ok(!anbieterRequest.user.includes("agent_id:"), "agents only for Zielkunden");
  const zielkundenRequest = buildProfileSummaryRequest("zielkunden", bundle);
  assert.ok(zielkundenRequest.user.includes(`agent_id: ${agentA}`));

  const calls: string[] = [];
  const fake = (json: unknown) => async (input: { tool: { name: string } }) => {
    calls.push(input.tool.name);
    return { json, usage: { inputTokens: 1200, outputTokens: 300 }, model: "fake-model" };
  };
  const generated = await generateProfileSummaryWith({ kind: "anbieter", bundle, call: fake(anbieterToolOutput) });
  assert.equal(generated.items.length, 4);
  assert.equal(generated.model, "fake-model");
  assert.deepEqual(generated.usage, { inputTokens: 1200, outputTokens: 300 });

  const generatedCards = await generateProfileSummaryWith({ kind: "zielkunden", bundle, call: fake(zielkundenToolOutput) });
  assert.equal((generatedCards.items[0] as { agent_id?: string }).agent_id, agentA);
  assert.equal(
    generatedCards.items.some((card) => (card as { agent_id?: string }).agent_id === agentB),
    false,
    "only agents from the bundle",
  );
  const logged: number[] = [];
  await assert.rejects(
    generateProfileSummaryWith({
      kind: "anbieter",
      bundle,
      call: fake({ ziele: "", werte: "keine Angaben" }),
      onUsage: (usage) => {
        logged.push(usage.outputTokens);
      },
    }),
    /nichts für das Anbieterprofil/,
  );
  assert.deepEqual(logged, [300], "usage is logged even when the answer is empty");
  assert.deepEqual(calls, ["submit_anbieterprofil", "submit_zielkunden", "submit_anbieterprofil"]);

  const empty: ProfileSourceBundle = { ...bundle, workshop: { status: "empty", points: [] }, fragebogen: null, transcripts: "", agents: [] };
  assert.match(missingProfileSourcesMessage("anbieter", empty) ?? "", /Keine Quellen/);
  assert.match(missingProfileSourcesMessage("zielkunden", empty) ?? "", /Keine Quellen/);
  assert.equal(missingProfileSourcesMessage("anbieter", bundle), null);

  // --- Releases, states and proposals --------------------------------------------------------

  const edited = sections.map((section) => (section.key === "ziele" ? { ...section, text: "Neu." } : section));
  const withoutPlace = edited.filter((section) => section.key !== "einsatzgebiet");
  assert.deepEqual(changedProfileItemKeys("anbieter", sections, withoutPlace), ["anbieter.ziele", "anbieter.einsatzgebiet"]);
  assert.deepEqual(changedProfileItemKeys("anbieter", sections, sections), []);
  assert.equal(sameProfileItems(sections, normalizeAnbieterSections(anbieterToolOutput)), true);
  assert.equal(sameProfileItems(sections, edited), false);
  assert.equal(sameProfileItems(null, null), true);

  const confirmed = new Set(["anbieter.ziele", "anbieter.positionierung"]);
  const proposed = new Set(["anbieter.positionierung"]);
  assert.equal(profileItemState("anbieter.ziele", confirmed, proposed), "confirmed");
  assert.equal(profileItemState("anbieter.positionierung", confirmed, proposed), "proposed", "a proposal wins");
  assert.equal(profileItemState("anbieter.werte", confirmed, proposed), "open");
  assert.equal(zielkundenConfirmedText(2, 4), "2 von 4 Zielgruppen bestätigt");
  assert.equal(zielkundenConfirmedText(0, 1), "0 von 1 Zielgruppe bestätigt");

  const change = profileProposalCompanyChange({ kind: "zielkunden", item: cards[0]!, proposal: "  Eher Erben als Bauherren. " });
  assert.equal(change.key, "kundenbereich.zielkunden.bauherren-mit-altbau");
  assert.equal(change.label, "Kundenbereich · Zielkunden · Bauherren mit Altbau");
  assert.equal(change.after, "Eher Erben als Bauherren.");
  assert.ok(change.before.includes("Auslöser: Undichtes Dach"));
  assert.equal(itemKeyFromCompanyChangeKey(change.key), profileItemKey("zielkunden", "bauherren-mit-altbau"));
  assert.equal(itemKeyFromCompanyChangeKey("displayName"), null);
  assert.equal(AGENT_REQUEST_PROPOSAL_FIELD.length > 0, true);

  assert.equal(profileProposalSchema.safeParse("ok").success, false, "too short");
  assert.equal(profileProposalSchema.safeParse("Bitte ergänzen: Dachfenster.").success, true);
  assert.equal(profileProposalConfirmation(true), "Danke! Ihr Vorschlag ist bei uns. Ihr Team wurde informiert.");
  assert.equal(profileProposalConfirmation(false).includes("informiert"), false, "no mail, no promise");
  assert.equal(profileItemsInputSchema.safeParse(sections).success, true);
  assert.equal(profileItemsInputSchema.safeParse(cards).success, true);

  // --- Rows and missing migration ------------------------------------------------------------

  const row = clientProfileSummaryFromRow({
    organisation_id: "44444444-4444-4444-8444-444444444444",
    kind: "anbieter",
    draft: anbieterToolOutput,
    published: null,
    sources: {},
    updated_at: "2026-12-09T10:00:00Z",
  });
  assert.equal(row?.draft?.length, 4, "stored draft goes through the normaliser");
  assert.equal(row?.published, null);
  assert.equal(row?.sources, null);
  assert.equal(clientProfileSummaryFromRow({ organisation_id: "x", kind: "andere" }), null);
  assert.equal(isMissingClientProfileSchema({ code: "PGRST202", message: "Could not find the function" }), true);
  assert.equal(isMissingClientProfileSchema({ code: "42P01", message: "relation does not exist" }), true);
  assert.equal(isMissingClientProfileSchema({ code: "42501", message: "permission denied" }), false);

  // --- Unterlagen und Zugänge -----------------------------------------------------------------

  const blank = docsAreaStatuses(EMPTY_ONBOARDING_RECORD, 0);
  assert.deepEqual(
    blank.map((area) => [area.number, area.status]),
    [
      [1, "missing"],
      [2, "missing"],
      [3, "missing"],
      [4, "missing"],
      [5, "missing"],
      [6, "missing"],
      [7, "optional"],
    ],
  );
  assert.equal(docsAreasCounterText(blank), "1 von 7 Bereichen vollständig", "an empty optional area counts as done");

  const partial: DtOnboardingRecord = {
    ...EMPTY_ONBOARDING_RECORD,
    hosterUser: "admin",
    cmsLoginUrl: "https://beispiel.de/wp-admin",
    competitors: ["A", "", "", "", ""],
    billingEmail: "buchhaltung@",
    customerContacts: [{ name: "Eva", role: "", email: "", phone: "" }, ...EMPTY_ONBOARDING_RECORD.customerContacts.slice(1)],
  };
  assert.deepEqual(
    docsAreaStatuses(partial, 0).map((area) => area.status),
    ["missing", "partial", "partial", "partial", "partial", "partial", "optional"],
  );

  const full: DtOnboardingRecord = {
    ...EMPTY_ONBOARDING_RECORD,
    accessViaIt: true,
    itContact: { name: "IT Meier", company: "", email: "it@beispiel.de", phone: "" },
    passflowUrl: "https://passflow.de/abc",
    competitors: ["A", "B", "C", "", ""],
    billingEmail: "buchhaltung@beispiel.de",
    customerContacts: [{ name: "Eva", role: "GF", email: "", phone: "0211 1" }, ...EMPTY_ONBOARDING_RECORD.customerContacts.slice(1)],
    additionalInfo: "Bitte vormittags anrufen.",
  };
  const fullAreas = docsAreaStatuses(full, 2);
  assert.deepEqual(fullAreas.map((area) => area.status), Array(7).fill("complete"), "IT contact and Passflow are the alternatives");
  assert.deepEqual(docsAreasDoneCount(fullAreas), { done: 7, total: 7 });

  // Upload and access tasks now open the Kundenbereich tab; /dashboard/onboarding keeps working on its own.
  const org = "11111111-2222-4333-8444-555555555555";
  const href = clientTaskDocsHref(org, "66666666-7777-4888-9999-000000000000");
  assert.ok(href.startsWith("/dashboard/kundenbereich?"), href);
  const params = new URL(href, "https://example.test").searchParams;
  assert.equal(params.get("org"), org);
  assert.equal(params.get("tab"), "docs");
  assert.equal(params.get("task"), "66666666-7777-4888-9999-000000000000");

  console.log("client-portal profile: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
