-- МЗС v6: add group-scoped names (if v5 wasn't run) and per-user restaurant ratings.
-- Each user's rating is shared with the other member of groups containing that place.
-- Run the entire file once in Supabase SQL Editor.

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
  USING (public.is_collection_member(collection_id))
  WITH CHECK (public.is_collection_member(collection_id));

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

NOTIFY pgrst, 'reload schema';

COMMIT;
