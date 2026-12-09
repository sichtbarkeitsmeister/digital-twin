-- Kundenbereich, Übersicht: "Ihre nächsten Termine", "Meilenstein erreicht" and "Was wir zuletzt
-- für Sie gemacht haben".
--
-- Termine (dt_client_events): our team enters them by hand for now (calendar sync and extraction
-- from transcripts come later). The client reads them, adds one to their calendar (.ics) and may
-- ask to move one through client_request_event_reschedule(); the request is stored on the event
-- and mailed to the project lead.
--
-- Updates (dt_client_updates): what we did for the client, entered by hand or imported from the
-- export of our ticket system (Excel/CSV). The column mapping of that export is saved per
-- organisation in dt_client_portal.ticket_import_mapping.
--
-- Additive only: two new tables with indexes, triggers and policies, one function, one column.
-- Needs 20261210_dt_client_portal.sql.

-- ---------------------------------------------------------------------------
-- Termine
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.dt_client_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  starts_at timestamptz,
  approx_label text,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  duration_minutes integer,
  format text,
  contact_name text,
  reschedule_note text,
  reschedule_requested_at timestamptz,
  reschedule_requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  -- Either an exact start or an approximate label ("März 2027"), never both, never neither.
  CONSTRAINT dt_client_events_when_check CHECK ((starts_at IS NULL) <> (approx_label IS NULL)),
  CONSTRAINT dt_client_events_approx_label_check
    CHECK (approx_label IS NULL OR char_length(btrim(approx_label)) BETWEEN 1 AND 60),
  CONSTRAINT dt_client_events_title_check
    CHECK (char_length(btrim(title)) > 0 AND char_length(title) <= 200),
  CONSTRAINT dt_client_events_description_check CHECK (char_length(description) <= 2000),
  CONSTRAINT dt_client_events_duration_check
    CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 1 AND 1440),
  CONSTRAINT dt_client_events_format_check CHECK (format IS NULL OR char_length(format) <= 80),
  CONSTRAINT dt_client_events_contact_name_check CHECK (contact_name IS NULL OR char_length(contact_name) <= 120),
  CONSTRAINT dt_client_events_reschedule_note_check
    CHECK (reschedule_note IS NULL OR char_length(reschedule_note) <= 1000)
);

COMMENT ON TABLE public.dt_client_events IS
  'Kundenbereich „Ihre nächsten Termine“: Termine von Hand (später aus Kalender/Transkripten). Kunden lesen nur und fragen über client_request_event_reschedule eine Verschiebung an; schreiben dürfen nur Plattform-Admins.';

COMMENT ON COLUMN public.dt_client_events.approx_label IS
  'Ungefährer Zeitpunkt, z. B. „März 2027“. Der Kunde sieht „ca. März 2027“ ohne Uhrzeit. Gesetzt genau dann, wenn starts_at leer ist.';

COMMENT ON COLUMN public.dt_client_events.reschedule_note IS
  'Verschiebungswunsch des Kunden („Wann passt es Ihnen besser?“). Wird geleert, wenn das Team den Termin verlegt oder die Anfrage erledigt.';

CREATE INDEX IF NOT EXISTS dt_client_events_org_starts_idx
  ON public.dt_client_events (organisation_id, starts_at);

DO $$ BEGIN
  CREATE TRIGGER set_updated_at_dt_client_events
    BEFORE UPDATE ON public.dt_client_events
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.dt_client_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dt_client_events_select_member" ON public.dt_client_events;
CREATE POLICY "dt_client_events_select_member"
ON public.dt_client_events FOR SELECT
USING (
  public.is_platform_admin(auth.uid())
  OR public.is_org_member(organisation_id, auth.uid())
);

DROP POLICY IF EXISTS "dt_client_events_insert_admin" ON public.dt_client_events;
CREATE POLICY "dt_client_events_insert_admin"
ON public.dt_client_events FOR INSERT
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_events_update_admin" ON public.dt_client_events;
CREATE POLICY "dt_client_events_update_admin"
ON public.dt_client_events FOR UPDATE
USING (public.is_platform_admin(auth.uid()))
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_events_delete_admin" ON public.dt_client_events;
CREATE POLICY "dt_client_events_delete_admin"
ON public.dt_client_events FOR DELETE
USING (public.is_platform_admin(auth.uid()));

-- ---------------------------------------------------------------------------
-- The client's only write: ask to move an upcoming appointment
-- ---------------------------------------------------------------------------

-- Allowed for platform admins and for members of the event's organisation while its
-- Kundenbereich is enabled (the server action additionally refuses platform admins, who only
-- preview). Unknown events and events of other organisations both answer 'event_not_found'.
-- Only exact, upcoming events can be moved ('event_not_movable').
-- `changed` is false when the same event was already asked to be moved in the last 10 minutes
-- (double click, second tab): the first request stays and the caller sends no second e-mail.
CREATE OR REPLACE FUNCTION public.client_request_event_reschedule(p_event_id uuid, p_note text)
RETURNS TABLE (
  id uuid,
  organisation_id uuid,
  title text,
  starts_at timestamptz,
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
  v_event public.dt_client_events%ROWTYPE;
  v_note text := btrim(coalesce(p_note, ''), E' \t\r\n');
  v_changed boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'event_not_found';
  END IF;
  IF char_length(v_note) = 0 OR char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'invalid_note';
  END IF;

  SELECT * INTO v_event FROM public.dt_client_events e WHERE e.id = p_event_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'event_not_found';
  END IF;

  IF NOT (
    public.is_platform_admin(v_uid)
    OR (
      public.is_org_member(v_event.organisation_id, v_uid)
      AND EXISTS (
        SELECT 1 FROM public.dt_client_portal p
        WHERE p.organisation_id = v_event.organisation_id AND p.enabled
      )
    )
  ) THEN
    RAISE EXCEPTION 'event_not_found';
  END IF;

  IF v_event.starts_at IS NULL OR v_event.starts_at < now() THEN
    RAISE EXCEPTION 'event_not_movable';
  END IF;

  IF v_event.reschedule_requested_at IS NULL
     OR v_event.reschedule_requested_at < now() - interval '10 minutes' THEN
    UPDATE public.dt_client_events e
    SET reschedule_note = v_note,
        reschedule_requested_at = timezone('utc'::text, now()),
        reschedule_requested_by = v_uid
    WHERE e.id = v_event.id;
    v_changed := FOUND;
  END IF;

  RETURN QUERY
  SELECT e.id, e.organisation_id, e.title, e.starts_at, v_changed
  FROM public.dt_client_events e
  WHERE e.id = v_event.id;
END;
$$;

-- Supabase grants new functions to anon explicitly; signed-in users only.
REVOKE ALL ON FUNCTION public.client_request_event_reschedule(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_request_event_reschedule(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Was wir zuletzt für Sie gemacht haben / Meilensteine
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.dt_client_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  happened_on date NOT NULL,
  title text NOT NULL,
  text text NOT NULL DEFAULT '',
  is_milestone boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'manual',
  external_ref text,
  visible boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  -- Not in the first draft: the admin form saves only against the version it loaded.
  updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT dt_client_updates_source_check CHECK (source IN ('manual', 'ticket_export')),
  CONSTRAINT dt_client_updates_title_check
    CHECK (char_length(btrim(title)) > 0 AND char_length(title) <= 200),
  CONSTRAINT dt_client_updates_text_check CHECK (char_length(text) <= 2000),
  CONSTRAINT dt_client_updates_external_ref_check
    CHECK (external_ref IS NULL OR char_length(btrim(external_ref)) BETWEEN 1 AND 200),
  -- One row per ticket and organisation. NULLs never collide, so this only applies where
  -- external_ref is set (entries by hand have none). A plain constraint rather than a partial
  -- index, so the import can use ON CONFLICT DO NOTHING to skip tickets imported before.
  CONSTRAINT dt_client_updates_external_ref_key UNIQUE (organisation_id, external_ref)
);

COMMENT ON TABLE public.dt_client_updates IS
  'Kundenbereich „Was wir zuletzt für Sie gemacht haben“ und „Meilenstein erreicht“: von Hand oder aus dem Ticket-Export (Excel/CSV). Kunden lesen nur sichtbare Einträge; schreiben dürfen nur Plattform-Admins.';

COMMENT ON COLUMN public.dt_client_updates.is_milestone IS
  'Meilenstein: der neueste sichtbare der letzten 60 Tage steht als grüne Karte auf der Übersicht.';

COMMENT ON COLUMN public.dt_client_updates.external_ref IS
  'Ticket-Nr. aus dem Export. Ein zweiter Import überspringt Tickets, die es schon gibt.';

CREATE INDEX IF NOT EXISTS dt_client_updates_org_happened_idx
  ON public.dt_client_updates (organisation_id, happened_on DESC, created_at DESC);

DO $$ BEGIN
  CREATE TRIGGER set_updated_at_dt_client_updates
    BEFORE UPDATE ON public.dt_client_updates
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.dt_client_updates ENABLE ROW LEVEL SECURITY;

-- Members only see entries our team has not hidden.
DROP POLICY IF EXISTS "dt_client_updates_select_member" ON public.dt_client_updates;
CREATE POLICY "dt_client_updates_select_member"
ON public.dt_client_updates FOR SELECT
USING (
  public.is_platform_admin(auth.uid())
  OR (visible AND public.is_org_member(organisation_id, auth.uid()))
);

DROP POLICY IF EXISTS "dt_client_updates_insert_admin" ON public.dt_client_updates;
CREATE POLICY "dt_client_updates_insert_admin"
ON public.dt_client_updates FOR INSERT
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_updates_update_admin" ON public.dt_client_updates;
CREATE POLICY "dt_client_updates_update_admin"
ON public.dt_client_updates FOR UPDATE
USING (public.is_platform_admin(auth.uid()))
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_updates_delete_admin" ON public.dt_client_updates;
CREATE POLICY "dt_client_updates_delete_admin"
ON public.dt_client_updates FOR DELETE
USING (public.is_platform_admin(auth.uid()));

-- ---------------------------------------------------------------------------
-- Column mapping of the ticket export, per organisation
-- ---------------------------------------------------------------------------

ALTER TABLE public.dt_client_portal
  ADD COLUMN IF NOT EXISTS ticket_import_mapping jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.dt_client_portal.ticket_import_mapping IS
  'Spalten des Ticket-Exports nach Überschrift: {"date", "title", "text", "ticketId", "status"}, je Spaltenname oder null. Leer = beim nächsten Import raten.';

DO $$ BEGIN
  ALTER TABLE public.dt_client_portal
    ADD CONSTRAINT dt_client_portal_ticket_import_mapping_object_check
    CHECK (jsonb_typeof(ticket_import_mapping) = 'object');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
