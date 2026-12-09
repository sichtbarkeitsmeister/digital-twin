-- Kundenbereich: "Ihr Unternehmen" › Anbieterprofil and Zielkunden.
-- Our team lets the AI summarise what we know about the business (workshops, questionnaire,
-- transcripts, persona agents) into a draft, edits it and releases it to the client. The client
-- checks each part: "Stimmt so" (a row in dt_client_confirmations) or "Änderung vorschlagen"
-- (goes to the existing Firmenprofil-Änderungen / Agent-Anfragen, not into these tables).
-- Additive only: two new tables, their trigger and policies, one read function.

-- ---------------------------------------------------------------------------
-- Summaries (one row per organisation and kind)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.dt_client_profile_summary (
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  kind text NOT NULL,
  draft jsonb,
  published jsonb,
  -- Which sources the last generation read (counts only, no content); for the admin panel.
  sources jsonb NOT NULL DEFAULT '{}'::jsonb,
  generated_at timestamptz,
  generated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  model text,
  published_at timestamptz,
  published_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  PRIMARY KEY (organisation_id, kind),
  CONSTRAINT dt_client_profile_summary_kind_check CHECK (kind IN ('anbieter', 'zielkunden')),
  CONSTRAINT dt_client_profile_summary_draft_check CHECK (draft IS NULL OR jsonb_typeof(draft) = 'array'),
  CONSTRAINT dt_client_profile_summary_published_check CHECK (published IS NULL OR jsonb_typeof(published) = 'array')
);

COMMENT ON TABLE public.dt_client_profile_summary IS
  'Kundenbereich „Ihr Unternehmen“: KI-Zusammenfassung pro Organisation. anbieter: [{key,title,text}] · zielkunden: [{key,initials,name,who,trigger,fears,proof,question,agent_id?}]. Kunden lesen nur published (über client_profile_published), nie draft.';

COMMENT ON COLUMN public.dt_client_profile_summary.draft IS
  'Entwurf aus „Anbieterprofil/Zielkunden erstellen“, im Admin-Kasten bearbeitbar. Nur Plattform-Admins.';

COMMENT ON COLUMN public.dt_client_profile_summary.published IS
  'Was der Kunde sieht. „Für Kunden freigeben“ kopiert den Entwurf hierher.';

DO $$ BEGIN
  CREATE TRIGGER set_updated_at_dt_client_profile_summary
    BEFORE UPDATE ON public.dt_client_profile_summary
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.dt_client_profile_summary ENABLE ROW LEVEL SECURITY;

-- The table holds the draft, so only platform admins read it directly. Members read the
-- published part through client_profile_published() below.
DROP POLICY IF EXISTS "dt_client_profile_summary_select_admin" ON public.dt_client_profile_summary;
CREATE POLICY "dt_client_profile_summary_select_admin"
ON public.dt_client_profile_summary FOR SELECT
USING (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_profile_summary_insert_admin" ON public.dt_client_profile_summary;
CREATE POLICY "dt_client_profile_summary_insert_admin"
ON public.dt_client_profile_summary FOR INSERT
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_profile_summary_update_admin" ON public.dt_client_profile_summary;
CREATE POLICY "dt_client_profile_summary_update_admin"
ON public.dt_client_profile_summary FOR UPDATE
USING (public.is_platform_admin(auth.uid()))
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_profile_summary_delete_admin" ON public.dt_client_profile_summary;
CREATE POLICY "dt_client_profile_summary_delete_admin"
ON public.dt_client_profile_summary FOR DELETE
USING (public.is_platform_admin(auth.uid()));

-- Members: the published summaries of their organisation, without the draft. Same rule as
-- the Kundenbereich page: platform admins always, members while it is enabled.
-- Another organisation's id answers with no rows.
CREATE OR REPLACE FUNCTION public.client_profile_published(p_organisation_id uuid)
RETURNS TABLE (
  kind text,
  published jsonb,
  published_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_organisation_id IS NULL THEN
    RETURN;
  END IF;

  IF NOT (
    public.is_platform_admin(v_uid)
    OR (
      public.is_org_member(p_organisation_id, v_uid)
      AND EXISTS (
        SELECT 1 FROM public.dt_client_portal p
        WHERE p.organisation_id = p_organisation_id AND p.enabled
      )
    )
  ) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT s.kind, s.published, s.published_at
  FROM public.dt_client_profile_summary s
  WHERE s.organisation_id = p_organisation_id
    AND s.published IS NOT NULL;
END;
$$;

-- Supabase grants new functions to anon explicitly; signed-in users only.
REVOKE ALL ON FUNCTION public.client_profile_published(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_profile_published(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- "Stimmt so"
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.dt_client_confirmations (
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  -- "anbieter.<section key>" or "zielkunden.<card key>".
  item_key text NOT NULL,
  confirmed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  confirmed_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  PRIMARY KEY (organisation_id, item_key),
  CONSTRAINT dt_client_confirmations_item_key_check
    CHECK (item_key ~ '^(anbieter|zielkunden)\.[a-z0-9_-]{1,80}$')
);

COMMENT ON TABLE public.dt_client_confirmations IS
  'Kundenbereich „Ihr Unternehmen“: der Kunde hat einen Abschnitt (anbieter.<key>) oder eine Zielgruppe (zielkunden.<key>) mit „Stimmt so“ bestätigt. Eine neue Freigabe mit geändertem Text löscht die Bestätigung dieses Teils.';

ALTER TABLE public.dt_client_confirmations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dt_client_confirmations_select_member" ON public.dt_client_confirmations;
CREATE POLICY "dt_client_confirmations_select_member"
ON public.dt_client_confirmations FOR SELECT
USING (
  public.is_platform_admin(auth.uid())
  OR public.is_org_member(organisation_id, auth.uid())
);

-- Members confirm only in their own name and only while the Kundenbereich is enabled.
DROP POLICY IF EXISTS "dt_client_confirmations_insert_member" ON public.dt_client_confirmations;
CREATE POLICY "dt_client_confirmations_insert_member"
ON public.dt_client_confirmations FOR INSERT
WITH CHECK (
  public.is_platform_admin(auth.uid())
  OR (
    public.is_org_member(organisation_id, auth.uid())
    AND confirmed_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.dt_client_portal p
      WHERE p.organisation_id = dt_client_confirmations.organisation_id AND p.enabled
    )
  )
);

DROP POLICY IF EXISTS "dt_client_confirmations_update_admin" ON public.dt_client_confirmations;
CREATE POLICY "dt_client_confirmations_update_admin"
ON public.dt_client_confirmations FOR UPDATE
USING (public.is_platform_admin(auth.uid()))
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_confirmations_delete_admin" ON public.dt_client_confirmations;
CREATE POLICY "dt_client_confirmations_delete_admin"
ON public.dt_client_confirmations FOR DELETE
USING (public.is_platform_admin(auth.uid()));
