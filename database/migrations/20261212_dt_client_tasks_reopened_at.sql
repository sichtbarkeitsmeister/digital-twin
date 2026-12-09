-- Kundenbereich "Von Ihnen benötigt": when our team last reopened a task.
-- "seit X Tagen offen" counts from here instead of created_at, so a task reopened today does
-- not show "seit 21 Tagen offen".
-- Additive only: one nullable column, no backfill (tasks reopened before this keep counting
-- from created_at). Needs 20261211_dt_client_tasks.sql. The app works without this column
-- (it reads and reopens without it) until it is run.

ALTER TABLE public.dt_client_tasks
  ADD COLUMN IF NOT EXISTS reopened_at timestamptz;

COMMENT ON COLUMN public.dt_client_tasks.reopened_at IS
  'Letztes Wiederöffnen durch das Team. „seit X Tagen offen“ zählt ab hier, sonst ab created_at.';
