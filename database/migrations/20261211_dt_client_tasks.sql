-- Kundenbereich: "Von Ihnen benötigt" (tasks for the client).
-- Our team picks tasks per client from a standard list (dt_client_task_templates) or writes
-- their own (dt_client_tasks). Clients only read their tasks and report one as done through
-- client_report_task(); only platform admins write the tables.
-- Additive only: two new tables, their triggers and policies, one function, seed rows.

-- ---------------------------------------------------------------------------
-- Standard list
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.dt_client_task_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  duration_minutes integer NOT NULL DEFAULT 0,
  cta_kind text NOT NULL DEFAULT 'none',
  cta_label text,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT dt_client_task_templates_key_check CHECK (key ~ '^[a-z0-9_]{1,60}$'),
  CONSTRAINT dt_client_task_templates_title_check CHECK (length(btrim(title)) > 0),
  CONSTRAINT dt_client_task_templates_duration_check CHECK (duration_minutes BETWEEN 0 AND 999),
  CONSTRAINT dt_client_task_templates_cta_kind_check
    CHECK (cta_kind IN ('upload', 'access', 'link', 'none'))
);

COMMENT ON TABLE public.dt_client_task_templates IS
  'Kundenbereich: Standardliste für „Von Ihnen benötigt“. Das Team klickt daraus Aufgaben pro Kunde zusammen (Kopie nach dt_client_tasks).';

COMMENT ON COLUMN public.dt_client_task_templates.cta_kind IS
  'upload/access: Link zu Unterlagen und Zugänge · link: cta_url der Aufgabe in neuem Tab · none: Knopf meldet die Aufgabe als erledigt.';

DO $$ BEGIN
  CREATE TRIGGER set_updated_at_dt_client_task_templates
    BEFORE UPDATE ON public.dt_client_task_templates
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.dt_client_task_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dt_client_task_templates_select_admin" ON public.dt_client_task_templates;
CREATE POLICY "dt_client_task_templates_select_admin"
ON public.dt_client_task_templates FOR SELECT
USING (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_task_templates_insert_admin" ON public.dt_client_task_templates;
CREATE POLICY "dt_client_task_templates_insert_admin"
ON public.dt_client_task_templates FOR INSERT
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_task_templates_update_admin" ON public.dt_client_task_templates;
CREATE POLICY "dt_client_task_templates_update_admin"
ON public.dt_client_task_templates FOR UPDATE
USING (public.is_platform_admin(auth.uid()))
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_task_templates_delete_admin" ON public.dt_client_task_templates;
CREATE POLICY "dt_client_task_templates_delete_admin"
ON public.dt_client_task_templates FOR DELETE
USING (public.is_platform_admin(auth.uid()));

-- Seed. Existing keys stay as they are, so edits by the team survive a re-run.
INSERT INTO public.dt_client_task_templates
  (key, title, description, duration_minutes, cta_kind, cta_label, position)
VALUES
  ('logo', 'Logo hochladen', 'Am besten als SVG oder in hoher Auflösung.', 2, 'upload', 'Hochladen', 10),
  ('photos', 'Fotos von Team, Projekten und Betrieb hochladen', 'Querformat und Originalgröße, gern auch vom Handy.', 10, 'upload', NULL, 20),
  ('cms', 'Zugang zu WordPress eintragen', 'Benutzer mit Administratorrechten genügt.', 3, 'access', 'Zugang eintragen', 30),
  ('hoster', 'Zugang zum Hoster eintragen', 'Für Webspace und E-Mail-Versand des Kontaktformulars.', 3, 'access', NULL, 40),
  ('competitors', 'Ihre drei wichtigsten Mitbewerber nennen', 'Namen oder Website genügen.', 2, 'access', 'Eintragen', 50),
  ('billing', 'E-Mail für die Buchhaltung angeben', '', 1, 'access', NULL, 60),
  ('testmail', 'Testmail aus dem Kontaktformular bestätigen', 'Ein kurzes „ist angekommen“ genügt.', 1, 'none', 'Jetzt bestätigen', 70),
  ('review_text', 'Text prüfen', 'Kommentare direkt im Dokument.', 10, 'link', 'Zum Dokument', 80)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Tasks per organisation
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.dt_client_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  template_key text REFERENCES public.dt_client_task_templates(key) ON UPDATE CASCADE ON DELETE SET NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  duration_minutes integer NOT NULL DEFAULT 0,
  due_date date,
  cta_kind text NOT NULL DEFAULT 'none',
  cta_label text,
  cta_url text,
  status text NOT NULL DEFAULT 'open',
  reported_at timestamptz,
  reported_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  closed_at timestamptz,
  closed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reopen_note text,
  position integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT dt_client_tasks_title_check CHECK (length(btrim(title)) > 0),
  CONSTRAINT dt_client_tasks_duration_check CHECK (duration_minutes BETWEEN 0 AND 999),
  CONSTRAINT dt_client_tasks_cta_kind_check CHECK (cta_kind IN ('upload', 'access', 'link', 'none')),
  -- Rendered as a link for the client: web addresses only.
  CONSTRAINT dt_client_tasks_cta_url_check CHECK (cta_url IS NULL OR cta_url ~* '^https?://'),
  CONSTRAINT dt_client_tasks_status_check CHECK (status IN ('open', 'reported', 'done'))
);

COMMENT ON TABLE public.dt_client_tasks IS
  'Kundenbereich „Von Ihnen benötigt“: Aufgaben für den Kunden. open → reported (Kunde meldet, client_report_task) → done (Team bestätigt); Team kann mit reopen_note wieder öffnen.';

COMMENT ON COLUMN public.dt_client_tasks.status IS
  'open: offen beim Kunden · reported: Kunde hat erledigt gemeldet, Team prüft · done: vom Team abgehakt.';

COMMENT ON COLUMN public.dt_client_tasks.reopen_note IS
  'Hinweis des Teams beim Wiederöffnen; der Kunde sieht ihn unter der offenen Aufgabe.';

CREATE INDEX IF NOT EXISTS dt_client_tasks_org_status_position_idx
  ON public.dt_client_tasks (organisation_id, status, position);

DO $$ BEGIN
  CREATE TRIGGER set_updated_at_dt_client_tasks
    BEFORE UPDATE ON public.dt_client_tasks
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.dt_client_tasks ENABLE ROW LEVEL SECURITY;

-- Like dt_client_portal: members read their organisation's rows; the page and the server
-- actions additionally require the Kundenbereich to be enabled for non-admins.
DROP POLICY IF EXISTS "dt_client_tasks_select_member" ON public.dt_client_tasks;
CREATE POLICY "dt_client_tasks_select_member"
ON public.dt_client_tasks FOR SELECT
USING (
  public.is_platform_admin(auth.uid())
  OR public.is_org_member(organisation_id, auth.uid())
);

DROP POLICY IF EXISTS "dt_client_tasks_insert_admin" ON public.dt_client_tasks;
CREATE POLICY "dt_client_tasks_insert_admin"
ON public.dt_client_tasks FOR INSERT
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_tasks_update_admin" ON public.dt_client_tasks;
CREATE POLICY "dt_client_tasks_update_admin"
ON public.dt_client_tasks FOR UPDATE
USING (public.is_platform_admin(auth.uid()))
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_tasks_delete_admin" ON public.dt_client_tasks;
CREATE POLICY "dt_client_tasks_delete_admin"
ON public.dt_client_tasks FOR DELETE
USING (public.is_platform_admin(auth.uid()));

-- ---------------------------------------------------------------------------
-- The client's only write: report a task as done (open → reported)
-- ---------------------------------------------------------------------------

-- Allowed for platform admins and for members of the task's organisation while its
-- Kundenbereich is enabled. Unknown tasks and tasks of other organisations both answer
-- 'task_not_found', so the function does not reveal which ids exist.
-- `changed` is false when the task was not open (already reported or done): the caller then
-- sends no second e-mail.
CREATE OR REPLACE FUNCTION public.client_report_task(p_task_id uuid)
RETURNS TABLE (
  id uuid,
  organisation_id uuid,
  title text,
  cta_kind text,
  status text,
  changed boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
  v_task public.dt_client_tasks%ROWTYPE;
  v_changed boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF p_task_id IS NULL THEN
    RAISE EXCEPTION 'task_not_found';
  END IF;

  SELECT * INTO v_task FROM public.dt_client_tasks t WHERE t.id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'task_not_found';
  END IF;

  IF NOT (
    public.is_platform_admin(v_uid)
    OR (
      public.is_org_member(v_task.organisation_id, v_uid)
      AND EXISTS (
        SELECT 1 FROM public.dt_client_portal p
        WHERE p.organisation_id = v_task.organisation_id AND p.enabled
      )
    )
  ) THEN
    RAISE EXCEPTION 'task_not_found';
  END IF;

  IF v_task.status = 'open' THEN
    UPDATE public.dt_client_tasks t
    SET status = 'reported',
        reported_at = timezone('utc'::text, now()),
        reported_by = v_uid
    WHERE t.id = v_task.id AND t.status = 'open';
    v_changed := FOUND;
  END IF;

  RETURN QUERY
  SELECT t.id, t.organisation_id, t.title, t.cta_kind, t.status, v_changed
  FROM public.dt_client_tasks t
  WHERE t.id = v_task.id;
END;
$$;

-- Supabase grants new functions to anon explicitly; signed-in users only.
REVOKE ALL ON FUNCTION public.client_report_task(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_report_task(uuid) TO authenticated;
