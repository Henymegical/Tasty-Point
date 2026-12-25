-- МЗС v28: избранные маки на пользователя.
-- Любой участник группы видит сердечки остальных участников, но управлять
-- может только собственным списком избранного.
-- Выполнить один раз в Supabase SQL Editor после migrate-v27.sql.

BEGIN;

CREATE TABLE IF NOT EXISTS public.place_favorites (
  restaurant_id uuid NOT NULL REFERENCES public.restaurant_catalog(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (restaurant_id, user_id)
);

CREATE INDEX IF NOT EXISTS place_favorites_user_idx
  ON public.place_favorites(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS place_favorites_restaurant_idx
  ON public.place_favorites(restaurant_id);

ALTER TABLE public.place_favorites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.place_favorites FROM PUBLIC, anon;
GRANT SELECT, INSERT, DELETE ON public.place_favorites TO authenticated;

DROP POLICY IF EXISTS "group members can view place favorites" ON public.place_favorites;
CREATE POLICY "group members can view place favorites"
  ON public.place_favorites FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.collection_places AS cp
      WHERE cp.restaurant_id = place_favorites.restaurant_id
        AND public.is_collection_member(cp.collection_id)
    )
  );

DROP POLICY IF EXISTS "users can add own place favorites" ON public.place_favorites;
CREATE POLICY "users can add own place favorites"
  ON public.place_favorites FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.collection_places AS cp
      WHERE cp.restaurant_id = place_favorites.restaurant_id
        AND public.is_collection_member(cp.collection_id)
    )
  );

DROP POLICY IF EXISTS "users can remove own place favorites" ON public.place_favorites;
CREATE POLICY "users can remove own place favorites"
  ON public.place_favorites FOR DELETE TO authenticated
  USING (user_id = auth.uid());

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.place_favorites;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
