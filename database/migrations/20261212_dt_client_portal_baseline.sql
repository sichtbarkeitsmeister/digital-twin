-- Kundenbereich › Ergebnisse: start values at project start ("Ausgangswert").
-- The client always sees "today vs. start", never vs. the previous month.
-- Additive only: two new columns on dt_client_portal and two checks. Existing policies stay
-- as they are (members read their row, only platform admins write).

ALTER TABLE public.dt_client_portal
  ADD COLUMN IF NOT EXISTS baseline_month date,
  ADD COLUMN IF NOT EXISTS baseline jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.dt_client_portal.baseline_month IS
  'Monat des Ausgangswerts (immer der 1. des Monats), z. B. 2026-03-01. NULL = noch nicht hinterlegt.';

COMMENT ON COLUMN public.dt_client_portal.baseline IS
  'Ausgangswerte zum Projektstart: {"visitors", "keywords_page1", "keywords_top3", "indexed_pages"}, je Zahl oder null. Fehlender Schlüssel = im Kundenbereich „–“ ohne Veränderung.';

DO $$ BEGIN
  ALTER TABLE public.dt_client_portal
    ADD CONSTRAINT dt_client_portal_baseline_month_check
    CHECK (baseline_month IS NULL OR EXTRACT(DAY FROM baseline_month) = 1);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE public.dt_client_portal
    ADD CONSTRAINT dt_client_portal_baseline_object_check
    CHECK (jsonb_typeof(baseline) = 'object');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
