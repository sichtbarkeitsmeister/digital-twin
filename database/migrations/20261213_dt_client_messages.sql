-- Kundenbereich: "Hilfe und Nachrichten". The client writes a question, change request or
-- problem; our team answers and sets the status. No chat, no attachments.
-- Additive only: a new table, its indexes, trigger and policies.

CREATE TABLE IF NOT EXISTS public.dt_client_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  author_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  kind text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'eingegangen',
  reply text,
  replied_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  replied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT dt_client_messages_kind_check
    CHECK (kind IN ('frage', 'aenderung', 'problem')),
  CONSTRAINT dt_client_messages_status_check
    CHECK (status IN ('eingegangen', 'in_arbeit', 'erledigt')),
  CONSTRAINT dt_client_messages_body_check
    CHECK (char_length(body) <= 5000 AND char_length(btrim(body, E' \t\r\n')) > 0),
  CONSTRAINT dt_client_messages_reply_check
    CHECK (reply IS NULL OR char_length(reply) <= 5000)
);

COMMENT ON TABLE public.dt_client_messages IS
  'Kundenbereich, Hilfe und Nachrichten: Fragen, Änderungswünsche und Probleme der Kunden, mit Status und Antwort des Teams. Kunden schreiben nur neue Nachrichten; Antwort und Status setzen Plattform-Admins.';

COMMENT ON COLUMN public.dt_client_messages.author_user_id IS
  'Wer die Nachricht geschrieben hat. NULL, wenn das Konto gelöscht wurde.';

COMMENT ON COLUMN public.dt_client_messages.reply IS
  'Antwort des Teams, für den Kunden sichtbar. Beim Speichern einer neuen Antwort bekommt der Verfasser eine E-Mail.';

CREATE INDEX IF NOT EXISTS dt_client_messages_org_created_idx
  ON public.dt_client_messages(organisation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS dt_client_messages_open_idx
  ON public.dt_client_messages(created_at)
  WHERE status <> 'erledigt';

DO $$ BEGIN
  CREATE TRIGGER set_updated_at_dt_client_messages
    BEFORE UPDATE ON public.dt_client_messages
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.dt_client_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dt_client_messages_select_member" ON public.dt_client_messages;
CREATE POLICY "dt_client_messages_select_member"
ON public.dt_client_messages FOR SELECT
USING (
  public.is_platform_admin(auth.uid())
  OR public.is_org_member(organisation_id, auth.uid())
);

-- Members only create new, unanswered messages in their own name.
DROP POLICY IF EXISTS "dt_client_messages_insert_member" ON public.dt_client_messages;
CREATE POLICY "dt_client_messages_insert_member"
ON public.dt_client_messages FOR INSERT
WITH CHECK (
  public.is_platform_admin(auth.uid())
  OR (
    public.is_org_member(organisation_id, auth.uid())
    AND author_user_id = auth.uid()
    AND status = 'eingegangen'
    AND reply IS NULL
    AND replied_by IS NULL
    AND replied_at IS NULL
  )
);

DROP POLICY IF EXISTS "dt_client_messages_update_admin" ON public.dt_client_messages;
CREATE POLICY "dt_client_messages_update_admin"
ON public.dt_client_messages FOR UPDATE
USING (public.is_platform_admin(auth.uid()))
WITH CHECK (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "dt_client_messages_delete_admin" ON public.dt_client_messages;
CREATE POLICY "dt_client_messages_delete_admin"
ON public.dt_client_messages FOR DELETE
USING (public.is_platform_admin(auth.uid()));
