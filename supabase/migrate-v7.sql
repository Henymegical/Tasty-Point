-- МЗС v7: fix group creation, carry only visited Macs, and unify personal impressions.
-- Run this whole script once in Supabase SQL Editor after v3/v4.
-- This migration includes the v6 ratings table and v5 group-local names, so it can
-- also be used when v5 or v6 has not yet been applied.

BEGIN;

ALTER TABLE public.collection_places
  ADD COLUMN IF NOT EXISTS custom_name text NOT NULL DEFAULT 'Мак';

UPDATE public.collection_places
SET custom_name = 'Мак'
WHERE custom_name IS NULL OR btrim(custom_name) = '';

DROP POLICY IF EXISTS "group members can rename group places" ON public.collection_places;
CREATE POLICY "group members can rename group places"
  ON public.collection_places
  FOR UPDATE
  TO authenticated
  USING (public.is_collection_member(collection_places.collection_id))
  WITH CHECK (public.is_collection_member(collection_places.collection_id));

GRANT UPDATE (custom_name) ON public.collection_places TO authenticated;

CREATE TABLE IF NOT EXISTS public.place_ratings (
  restaurant_id uuid NOT NULL REFERENCES public.restaurant_catalog(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  room smallint NOT NULL CHECK (room BETWEEN 1 AND 5),
  location smallint NOT NULL CHECK (location BETWEEN 1 AND 5),
  food smallint NOT NULL CHECK (food BETWEEN 1 AND 5),
  vibe smallint NOT NULL CHECK (vibe BETWEEN 1 AND 5),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (restaurant_id, user_id)
);

CREATE INDEX IF NOT EXISTS place_ratings_user_idx
  ON public.place_ratings (user_id);

ALTER TABLE public.place_ratings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "group members can read place ratings" ON public.place_ratings;
CREATE POLICY "group members can read place ratings"
  ON public.place_ratings
  FOR SELECT
  TO authenticated
  USING (public.is_restaurant_in_my_groups(restaurant_id));

DROP POLICY IF EXISTS "users can add own place ratings" ON public.place_ratings;
CREATE POLICY "users can add own place ratings"
  ON public.place_ratings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND public.is_restaurant_in_my_groups(restaurant_id)
  );

DROP POLICY IF EXISTS "users can edit own place ratings" ON public.place_ratings;
CREATE POLICY "users can edit own place ratings"
  ON public.place_ratings
  FOR UPDATE
  TO authenticated
  USING (
    user_id = auth.uid()
    AND public.is_restaurant_in_my_groups(restaurant_id)
  )
  WITH CHECK (
    user_id = auth.uid()
    AND public.is_restaurant_in_my_groups(restaurant_id)
  );

DROP POLICY IF EXISTS "users can delete own place ratings" ON public.place_ratings;
CREATE POLICY "users can delete own place ratings"
  ON public.place_ratings
  FOR DELETE
  TO authenticated
  USING (
    user_id = auth.uid()
    AND public.is_restaurant_in_my_groups(restaurant_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.place_ratings TO authenticated;

-- Existing ratings imply an actual personal impression; preserve the timestamp date.
INSERT INTO public.place_visits (restaurant_id, user_id, visited_on, note, created_at)
SELECT
  rating.restaurant_id,
  rating.user_id,
  COALESCE(rating.updated_at::date, CURRENT_DATE),
  '',
  COALESCE(rating.updated_at, now())
FROM public.place_ratings AS rating
ON CONFLICT (restaurant_id, user_id) DO NOTHING;

-- Put every personally visited restaurant into each group its user belongs to.
INSERT INTO public.collection_places (collection_id, restaurant_id, added_by)
SELECT member.collection_id, visit.restaurant_id, member.user_id
FROM public.members AS member
JOIN public.place_visits AS visit ON visit.user_id = member.user_id
GROUP BY member.collection_id, visit.restaurant_id, member.user_id
ON CONFLICT DO NOTHING;

-- Remove stale links that none of the group's current members has personally visited.
DELETE FROM public.collection_places AS group_place
WHERE NOT EXISTS (
  SELECT 1
  FROM public.members AS member
  JOIN public.place_visits AS visit
    ON visit.user_id = member.user_id
   AND visit.restaurant_id = group_place.restaurant_id
  WHERE member.collection_id = group_place.collection_id
);

-- The old OUT column name collection_id collided with ON CONFLICT (collection_id, ...).
-- Keep the response column expected by the app, but use target-less ON CONFLICT.
CREATE OR REPLACE FUNCTION public.create_collection(p_name text, p_display_name text)
RETURNS TABLE(collection_id uuid, invite_code text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $function$
DECLARE
  v_collection_id uuid := gen_random_uuid();
  v_invite_code text;
  v_name text := COALESCE(NULLIF(trim(p_name), ''), 'Наши Маки');
  v_display_name text := COALESCE(NULLIF(trim(p_display_name), ''), 'Я');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Нужно войти в аккаунт';
  END IF;

  LOOP
    v_invite_code := upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8));
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.collections AS c WHERE c.invite_code = v_invite_code
    );
  END LOOP;

  INSERT INTO public.collections (id, name, invite_code, created_by)
  VALUES (v_collection_id, v_name, v_invite_code, auth.uid());

  INSERT INTO public.members (collection_id, user_id, display_name, role)
  VALUES (v_collection_id, auth.uid(), v_display_name, 'owner');

  INSERT INTO public.collection_places (collection_id, restaurant_id, added_by)
  SELECT v_collection_id, visit.restaurant_id, auth.uid()
  FROM public.place_visits AS visit
  WHERE visit.user_id = auth.uid()
  ON CONFLICT DO NOTHING;

  RETURN QUERY SELECT v_collection_id, v_invite_code;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_collection(text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.create_collection(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.join_collection(p_invite_code text, p_display_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_collection_id uuid;
  v_display_name text := COALESCE(NULLIF(trim(p_display_name), ''), 'Участник');
  v_member_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Нужно войти в аккаунт';
  END IF;

  SELECT c.id INTO v_collection_id
  FROM public.collections AS c
  WHERE upper(c.invite_code) = upper(trim(p_invite_code))
  FOR UPDATE;

  IF v_collection_id IS NULL THEN
    RAISE EXCEPTION 'Код приглашения не найден';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.members AS existing_member
    WHERE existing_member.collection_id = v_collection_id
      AND existing_member.user_id = auth.uid()
  ) THEN
    UPDATE public.members AS existing_member
    SET display_name = v_display_name
    WHERE existing_member.collection_id = v_collection_id
      AND existing_member.user_id = auth.uid();
    RETURN v_collection_id;
  END IF;

  SELECT count(*) INTO v_member_count
  FROM public.members AS existing_member
  WHERE existing_member.collection_id = v_collection_id;

  IF v_member_count >= 2 THEN
    RAISE EXCEPTION 'В этой группе уже два участника. Создай другую группу или используй другую ссылку.';
  END IF;

  INSERT INTO public.members (collection_id, user_id, display_name, role)
  VALUES (v_collection_id, auth.uid(), v_display_name, 'member');

  INSERT INTO public.collection_places (collection_id, restaurant_id, added_by)
  SELECT v_collection_id, visit.restaurant_id, auth.uid()
  FROM public.place_visits AS visit
  WHERE visit.user_id = auth.uid()
  ON CONFLICT DO NOTHING;

  RETURN v_collection_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.join_collection(text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.join_collection(text, text) TO authenticated;

DO $publication$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.place_ratings;
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
END;
$publication$;

NOTIFY pgrst, 'reload schema';

COMMIT;
