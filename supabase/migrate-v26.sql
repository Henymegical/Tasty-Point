-- МЗС v26: счётчик повторных посещений для личных отметок.
-- Выполнить один раз в Supabase SQL Editor после предыдущих миграций.
-- Старые записи сохраняются и получают значение 1 по умолчанию.

BEGIN;
ALTER TABLE public.place_visits
  ADD COLUMN IF NOT EXISTS visit_count integer NOT NULL DEFAULT 1;
ALTER TABLE public.place_visits
  DROP CONSTRAINT IF EXISTS place_visits_visit_count_check;
ALTER TABLE public.place_visits
  ADD CONSTRAINT place_visits_visit_count_check
  CHECK (visit_count BETWEEN 1 AND 999);
COMMENT ON COLUMN public.place_visits.visit_count IS
  'Total number of visits by this user to this place; older rows default to one.';
NOTIFY pgrst, 'reload schema';
COMMIT;
