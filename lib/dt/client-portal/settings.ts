/**
 * Kundenbereich settings: one `dt_client_portal` row per organisation.
 * Row mapping and input validation are pure so the test script covers them.
 */
import { z } from "zod";

import {
  CLIENT_PORTAL_STAGES,
  clampPhaseIndex,
  isClientPortalStage,
  isIsoDate,
  MAX_PHASE_INDEX,
  normalizeIsoDate,
  normalizeSkippedPhases,
  type ClientPortalStage,
} from "@/lib/dt/client-portal/phases";

export const CLIENT_PORTAL_TABLE = "dt_client_portal";

export const CLIENT_PORTAL_SELECT =
  "organisation_id,enabled,stage,phase_index,go_live_date,project_lead_name,project_lead_phone,project_lead_email,dt_booked,skipped_phases,updated_at";

export const CLIENT_PORTAL_MIGRATION_FILE = "database/migrations/20261210_dt_client_portal.sql";

export type ClientPortalSettings = {
  organisationId: string;
  enabled: boolean;
  stage: ClientPortalStage;
  phaseIndex: number;
  goLiveDate: string | null;
  projectLeadName: string;
  projectLeadPhone: string;
  projectLeadEmail: string;
  dtBooked: boolean;
  skippedPhases: number[];
  /** Null when no row exists yet. */
  updatedAt: string | null;
};

/** What a new row starts with (the DB defaults). */
export function defaultClientPortalSettings(organisationId: string): ClientPortalSettings {
  return {
    organisationId,
    enabled: false,
    stage: "onboarding",
    phaseIndex: 0,
    goLiveDate: null,
    projectLeadName: "",
    projectLeadPhone: "",
    projectLeadEmail: "",
    dtBooked: false,
    skippedPhases: [],
    updatedAt: null,
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function clientPortalSettingsFromRow(row: Record<string, unknown>): ClientPortalSettings {
  const organisationId = text(row.organisation_id);
  return {
    organisationId,
    enabled: row.enabled === true,
    stage: isClientPortalStage(row.stage) ? row.stage : "onboarding",
    phaseIndex: clampPhaseIndex(row.phase_index),
    goLiveDate: normalizeIsoDate(row.go_live_date),
    projectLeadName: text(row.project_lead_name),
    projectLeadPhone: text(row.project_lead_phone),
    projectLeadEmail: text(row.project_lead_email),
    dtBooked: row.dt_booked === true,
    skippedPhases: normalizeSkippedPhases(row.skipped_phases),
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What the admin form sends. */
export const clientPortalSettingsInputSchema = z.object({
  enabled: z.boolean(),
  stage: z.enum(CLIENT_PORTAL_STAGES),
  phaseIndex: z.number().int().min(0).max(MAX_PHASE_INDEX),
  goLiveDate: z
    .string()
    .trim()
    .refine((v) => v === "" || isIsoDate(v), "Bitte ein gültiges Datum für den Onlinegang wählen.")
    .nullable(),
  projectLeadName: z.string().trim().max(120, "Name: höchstens 120 Zeichen."),
  projectLeadPhone: z.string().trim().max(80, "Telefon: höchstens 80 Zeichen."),
  projectLeadEmail: z
    .string()
    .trim()
    .max(200, "E-Mail: höchstens 200 Zeichen.")
    .refine((v) => v === "" || EMAIL.test(v), "Bitte eine gültige E-Mail-Adresse eingeben."),
  dtBooked: z.boolean(),
  skippedPhases: z.array(z.number().int().min(0).max(MAX_PHASE_INDEX)).max(MAX_PHASE_INDEX + 1),
});

export type ClientPortalSettingsInput = z.infer<typeof clientPortalSettingsInputSchema>;

export function clientPortalInputFromSettings(settings: ClientPortalSettings): ClientPortalSettingsInput {
  return {
    enabled: settings.enabled,
    stage: settings.stage,
    phaseIndex: settings.phaseIndex,
    goLiveDate: settings.goLiveDate,
    projectLeadName: settings.projectLeadName,
    projectLeadPhone: settings.projectLeadPhone,
    projectLeadEmail: settings.projectLeadEmail,
    dtBooked: settings.dtBooked,
    skippedPhases: settings.skippedPhases,
  };
}

/** Columns to write; empty text becomes NULL. */
export function clientPortalRowFromInput(input: ClientPortalSettingsInput): Record<string, unknown> {
  const orNull = (value: string) => (value.trim() ? value.trim() : null);
  return {
    enabled: input.enabled,
    stage: input.stage,
    phase_index: clampPhaseIndex(input.phaseIndex),
    go_live_date: input.goLiveDate && isIsoDate(input.goLiveDate.trim()) ? input.goLiveDate.trim() : null,
    project_lead_name: orNull(input.projectLeadName),
    project_lead_phone: orNull(input.projectLeadPhone),
    project_lead_email: orNull(input.projectLeadEmail),
    dt_booked: input.dtBooked,
    skipped_phases: normalizeSkippedPhases(input.skippedPhases),
  };
}

/**
 * True when the error means the table is not there yet (migration not run): Postgres 42P01
 * or PostgREST's schema-cache miss.
 */
export function isMissingClientPortalTable(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const message = error.message ?? "";
  return message.includes(CLIENT_PORTAL_TABLE) && /does not exist|could not find/i.test(message);
}
