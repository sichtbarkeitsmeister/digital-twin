-- Kundenbereich (client portal), first build stage: one settings row per organisation.
-- Our team sets the project stage and phase; the client only reads.
-- Additive only: a new table, its trigger and its policies.

CREATE TABLE IF NOT EXISTS public.dt_client_portal (
  organisation_id uuid PRIMARY KEY REFERENCES public.organisations(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  stage text NOT NULL DEFAULT 'onboarding',
  phase_index smallint NOT NULL DEFAULT 0,
  go_live_date date,
  project_lead_name text,
  project_lead_phone text,
  project_lead_email text,
  dt_booked boolean NOT NULL DEFAULT false,
  skipped_phases smallint[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT dt_client_portal_stage_check
    CHECK (stage IN ('onboarding', 'webdesign', 'live')),
  CONSTRAINT dt_client_portal_phase_index_check
    CHECK (phase_index BETWEEN 0 AND 7),
  CONSTRAINT dt_client_portal_skipped_phases_check
    CHECK (skipped_phases <@ ARRAY[0, 1, 2, 3, 4, 5, 6, 7]::smallint[])
);

COMMENT ON TABLE public.dt_client_portal IS
  'Kundenbereich: Freischaltung, Projektstand (onboarding/webdesign/live), Phase 0-7, Onlinegang, Projektleitung, DT gebucht. Nur Plattform-Admins schreiben.';

COMMENT ON COLUMN public.dt_client_portal.enabled IS
  'Kunden sehen den Kundenbereich nur, wenn true. Plattform-Admins sehen ihn immer.';

COMMENT ON COLUMN public.dt_client_portal.phase_index IS
  'Aktuelle Phase 0-7 (Labels im Code: lib/dt/client-portal/phases.ts). Bei stage = live ergibt sich die Phase aus go_live_date.';

COMMENT ON COLUMN public.dt_client_portal.skipped_phases IS
  'Phasen, die für diesen Kunden nicht nötig sind, z. B. 3 = optionaler Vertiefungsworkshop.';

DO $$ BEGIN
  CREATE TRIGGER set_updated_at_dt_client_portal
    BEFORE UPDATE ON public.dt_client_portal
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.dt_client_portal ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dt_client_portal_select_member" ON public.dt_client_portal;
CREATE POLICY "dt_client_portal_select_member"
ON public.dt_client_portal FOR SELECT
USING (
  public.is_platform_admin(auth.uid())
  OR public.is_org_member(organisation_id, auth.uid())
);

DROP POLICY IF EXISTS "dt_client_portal_insert_admin" ON public.dt_client_portal;
CREATE POLICY "dt_client_portal_insert_admin"
ON public.dt_client_portal FOR INSERT
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_portal_update_admin" ON public.dt_client_portal;
CREATE POLICY "dt_client_portal_update_admin"
ON public.dt_client_portal FOR UPDATE
USING (public.is_platform_admin(auth.uid()))
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_portal_delete_admin" ON public.dt_client_portal;
CREATE POLICY "dt_client_portal_delete_admin"
ON public.dt_client_portal FOR DELETE
USING (public.is_platform_admin(auth.uid()));
