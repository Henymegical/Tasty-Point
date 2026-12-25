-- МЗС v30: календарные записи отдельных дней посещения.
-- Выполнить один раз после migrate-v29.sql в Supabase SQL Editor.
-- Несколько увеличений счётчика за один день объединяются в одну дневную запись.
-- Для старых данных восстанавливается только известная дата первого посещения;
-- даты прежних повторов не выдумываются.

BEGIN;

CREATE TABLE IF NOT EXISTS public.place_visit_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurant_catalog(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  visited_on date NOT NULL,
  visit_count integer NOT NULL DEFAULT 1 CHECK (visit_count BETWEEN 1 AND 999),
  legacy_seed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT place_visit_days_unique UNIQUE (restaurant_id, user_id, visited_on)
);

CREATE INDEX IF NOT EXISTS place_visit_days_user_date_idx
  ON public.place_visit_days (user_id, visited_on DESC);
CREATE INDEX IF NOT EXISTS place_visit_days_restaurant_date_idx
  ON public.place_visit_days (restaurant_id, visited_on DESC);

ALTER TABLE public.place_visit_days
  ADD COLUMN IF NOT EXISTS legacy_seed boolean NOT NULL DEFAULT false;

ALTER TABLE public.collection_activity
  ADD COLUMN IF NOT EXISTS operation_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS collection_activity_operation_unique
  ON public.collection_activity (operation_id, collection_id, event_type);

ALTER TABLE public.place_visit_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.place_visit_days FROM PUBLIC, anon;
GRANT SELECT, DELETE ON public.place_visit_days TO authenticated;

DROP POLICY IF EXISTS "group members can view visit days" ON public.place_visit_days;
CREATE POLICY "group members can view visit days"
  ON public.place_visit_days FOR SELECT TO authenticated
  USING (public.is_restaurant_in_my_groups(restaurant_id));

DROP POLICY IF EXISTS "users can delete own visit days" ON public.place_visit_days;
CREATE POLICY "users can delete own visit days"
  ON public.place_visit_days FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- Operation IDs make offline retries idempotent: a request that reached Postgres
-- but lost its response can be safely replayed without counting the same visits twice.
CREATE TABLE IF NOT EXISTS public.place_visit_day_operations (
  operation_id uuid PRIMARY KEY,
  restaurant_id uuid NOT NULL REFERENCES public.restaurant_catalog(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  visited_on date NOT NULL,
  visit_count_delta integer NOT NULL CHECK (visit_count_delta BETWEEN 1 AND 999),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.place_visit_day_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.place_visit_day_operations FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.mzs_record_place_visit_day(
  p_operation_id uuid,
  p_restaurant_id uuid,
  p_visited_on date,
  p_visit_count_delta integer DEFAULT 1
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_inserted integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_operation_id IS NULL OR p_restaurant_id IS NULL OR p_visited_on IS NULL THEN
    RAISE EXCEPTION 'Visit operation, place and date are required';
  END IF;
  IF p_visit_count_delta IS NULL OR p_visit_count_delta < 1 OR p_visit_count_delta > 999 THEN
    RAISE EXCEPTION 'Visit increment must be between 1 and 999';
  END IF;
  IF NOT public.is_restaurant_in_my_groups(p_restaurant_id) THEN
    RAISE EXCEPTION 'Place is not available in your groups';
  END IF;

  INSERT INTO public.place_visit_day_operations (
    operation_id, restaurant_id, user_id, visited_on, visit_count_delta
  )
  VALUES (p_operation_id, p_restaurant_id, v_user_id, p_visited_on, p_visit_count_delta)
  ON CONFLICT (operation_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN
    RETURN;
  END IF;

  INSERT INTO public.place_visit_days (
    restaurant_id, user_id, visited_on, visit_count
  )
  VALUES (p_restaurant_id, v_user_id, p_visited_on, p_visit_count_delta)
  ON CONFLICT (restaurant_id, user_id, visited_on)
  DO UPDATE SET
    visit_count = LEAST(999, public.place_visit_days.visit_count + EXCLUDED.visit_count),
    legacy_seed = false,
    updated_at = clock_timestamp();
END;
$function$;

REVOKE ALL ON FUNCTION public.mzs_record_place_visit_day(uuid, uuid, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mzs_record_place_visit_day(uuid, uuid, date, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.mzs_move_place_visit_day(
  p_operation_id uuid,
  p_restaurant_id uuid,
  p_from_date date,
  p_to_date date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_inserted integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_operation_id IS NULL OR p_restaurant_id IS NULL OR p_from_date IS NULL OR p_to_date IS NULL THEN
    RAISE EXCEPTION 'Visit date change is incomplete';
  END IF;
  IF p_from_date = p_to_date THEN
    RETURN;
  END IF;
  IF NOT public.is_restaurant_in_my_groups(p_restaurant_id) THEN
    RAISE EXCEPTION 'Place is not available in your groups';
  END IF;

  INSERT INTO public.place_visit_day_operations (
    operation_id, restaurant_id, user_id, visited_on, visit_count_delta
  )
  VALUES (p_operation_id, p_restaurant_id, v_user_id, p_to_date, 1)
  ON CONFLICT (operation_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN
    RETURN;
  END IF;

  DELETE FROM public.place_visit_days
  WHERE restaurant_id = p_restaurant_id
    AND user_id = v_user_id
    AND visited_on = p_from_date
    AND visit_count <= 1;

  UPDATE public.place_visit_days
  SET visit_count = visit_count - 1, updated_at = clock_timestamp()
  WHERE restaurant_id = p_restaurant_id
    AND user_id = v_user_id
    AND visited_on = p_from_date;

  INSERT INTO public.place_visit_days (restaurant_id, user_id, visited_on, visit_count)
  VALUES (p_restaurant_id, v_user_id, p_to_date, 1)
  ON CONFLICT (restaurant_id, user_id, visited_on)
  DO UPDATE SET
    visit_count = LEAST(999, public.place_visit_days.visit_count + 1),
    legacy_seed = false,
    updated_at = clock_timestamp();
END;
$function$;

REVOKE ALL ON FUNCTION public.mzs_move_place_visit_day(uuid, uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mzs_move_place_visit_day(uuid, uuid, date, date) TO authenticated;


CREATE OR REPLACE FUNCTION public.mzs_remove_place_visit_days(
  p_operation_id uuid,
  p_restaurant_id uuid,
  p_count_delta integer DEFAULT 1
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_inserted integer;
  v_remaining integer;
  v_day record;
  v_take integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_operation_id IS NULL OR p_restaurant_id IS NULL THEN
    RAISE EXCEPTION 'Visit operation and place are required';
  END IF;
  IF p_count_delta IS NULL OR p_count_delta < 1 OR p_count_delta > 999 THEN
    RAISE EXCEPTION 'Visit decrement must be between 1 and 999';
  END IF;
  IF NOT public.is_restaurant_in_my_groups(p_restaurant_id) THEN
    RAISE EXCEPTION 'Place is not available in your groups';
  END IF;

  INSERT INTO public.place_visit_day_operations (
    operation_id, restaurant_id, user_id, visited_on, visit_count_delta
  )
  VALUES (p_operation_id, p_restaurant_id, v_user_id, current_date, p_count_delta)
  ON CONFLICT (operation_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN
    RETURN;
  END IF;

  v_remaining := p_count_delta;
  FOR v_day IN
    SELECT id, visit_count
    FROM public.place_visit_days
    WHERE restaurant_id = p_restaurant_id
      AND user_id = v_user_id
      AND legacy_seed = false
    ORDER BY visited_on DESC
    FOR UPDATE
  LOOP
    EXIT WHEN v_remaining <= 0;
    v_take := LEAST(v_remaining, v_day.visit_count);
    IF v_take >= v_day.visit_count THEN
      DELETE FROM public.place_visit_days WHERE id = v_day.id;
    ELSE
      UPDATE public.place_visit_days
      SET visit_count = visit_count - v_take, updated_at = clock_timestamp()
      WHERE id = v_day.id;
    END IF;
    v_remaining := v_remaining - v_take;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.mzs_remove_place_visit_days(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mzs_remove_place_visit_days(uuid, uuid, integer) TO authenticated;

-- Backfill only the first visit date that the old schema actually knows.
INSERT INTO public.place_visit_days (restaurant_id, user_id, visited_on, visit_count, legacy_seed)
SELECT restaurant_id, user_id, visited_on, 1, true
FROM public.place_visits
ON CONFLICT (restaurant_id, user_id, visited_on) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;
