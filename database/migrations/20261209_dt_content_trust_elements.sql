-- Texte: Vertrauenselemente – the organisation's bullets for the trust bar after the hero.
--
-- Can run before or after deploying the code. Without it Texte keeps working: every page still
-- gets the marker [VERTRAUENSELEMENTE] right after the hero, only the bullets cannot be saved yet.
-- The card „Vertrauenselemente“ in Texte then says „Die Datenbank ist noch nicht auf dem neuesten
-- Stand“ and names this file; the Startseite shows the box „Vertrauenselemente in den
-- Einstellungen eintragen“ instead of a list.
--
-- What it does:
--   dt_content_settings.trust_elements: the bullets of the bar (Festpreis, Jahre am Markt,
--   Bewertungen, Zertifikate …), one per entry, at most 12 (the code checks the same limit).
--   The Startseite export shows them as a list in place of the marker; every other page keeps
--   the marker for the web team.
--
-- RLS: dt_content_settings already has row level security (migration 20261006); this only adds
-- a column. Texte reads and writes it with the service client behind the platform-admin check.
--
-- Idempotent: the column and its check are created only once.

BEGIN;

ALTER TABLE public.dt_content_settings
  ADD COLUMN IF NOT EXISTS trust_elements text[] NOT NULL DEFAULT '{}'::text[];

DO $$ BEGIN
  ALTER TABLE public.dt_content_settings
    ADD CONSTRAINT dt_content_settings_trust_elements_max CHECK (cardinality(trust_elements) <= 12);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMENT ON COLUMN public.dt_content_settings.trust_elements IS
  'Vertrauenselemente der Organisation, ein Stichpunkt pro Eintrag (höchstens 12). Ersetzen auf der Startseite den Marker [VERTRAUENSELEMENTE] direkt nach dem Hero; auf allen anderen Seiten bleibt der Marker für das Web-Team.';

COMMIT;
