-- МЗС v12: персональные сохранения маков и история активности.
-- Выполнить один раз после migrate-v11.sql в SQL Editor Supabase.
-- Существующие посещения, оценки и адреса сохраняются.

BEGIN;

CREATE TABLE IF NOT EXISTS public.collection_place_saves (
  collection_id uuid NOT NULL REFERENCES public.collections(id) ON DELETE CASCADE,
  restaurant_id uuid NOT NULL REFERENCES public.restaurant_catalog(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, restaurant_id, user_id)
);

CREATE INDEX IF NOT EXISTS collection_place_saves_user_idx
  ON public.collection_place_saves (user_id, restaurant_id);

ALTER TABLE public.collection_place_saves ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "group members can read place saves" ON public.collection_place_saves;
CREATE POLICY "group members can read place saves"
  ON public.collection_place_saves FOR SELECT TO authenticated
  USING (public.is_collection_member(collection_id));

DROP POLICY IF EXISTS "users can save places for themselves" ON public.collection_place_saves;
CREATE POLICY "users can save places for themselves"
  ON public.collection_place_saves FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.is_collection_member(collection_id));

DROP POLICY IF EXISTS "users can remove their own place saves" ON public.collection_place_saves;
CREATE POLICY "users can remove their own place saves"
  ON public.collection_place_saves FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND public.is_collection_member(collection_id));

GRANT SELECT, INSERT, DELETE ON public.collection_place_saves TO authenticated;

CREATE OR REPLACE FUNCTION public.mzs_sync_place_save_to_group()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  INSERT INTO public.collection_places(collection_id, restaurant_id, added_by)
  VALUES (NEW.collection_id, NEW.restaurant_id, NEW.user_id)
  ON CONFLICT (collection_id, restaurant_id) DO NOTHING;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mzs_cleanup_place_link_after_unsave()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.collection_place_saves AS saved
    WHERE saved.collection_id = OLD.collection_id
      AND saved.restaurant_id = OLD.restaurant_id
  ) THEN
    DELETE FROM public.collection_places
    WHERE collection_id = OLD.collection_id
      AND restaurant_id = OLD.restaurant_id;
  END IF;
  RETURN OLD;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mzs_save_legacy_group_place()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NEW.added_by IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.members
    WHERE collection_id = NEW.collection_id AND user_id = NEW.added_by
  ) THEN
    INSERT INTO public.collection_place_saves(collection_id, restaurant_id, user_id)
    VALUES (NEW.collection_id, NEW.restaurant_id, NEW.added_by)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mzs_copy_saved_places_to_new_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  INSERT INTO public.collection_place_saves(collection_id, restaurant_id, user_id)
  SELECT NEW.collection_id, saved.restaurant_id, NEW.user_id
  FROM (
    SELECT DISTINCT restaurant_id
    FROM public.collection_place_saves
    WHERE user_id = NEW.user_id AND collection_id <> NEW.collection_id
  ) AS saved
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mzs_remove_member_place_saves()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  DELETE FROM public.collection_place_saves
  WHERE collection_id = OLD.collection_id AND user_id = OLD.user_id;
  RETURN OLD;
END;
$function$;

DROP TRIGGER IF EXISTS on_collection_place_save_added ON public.collection_place_saves;
CREATE TRIGGER on_collection_place_save_added
  AFTER INSERT ON public.collection_place_saves
  FOR EACH ROW EXECUTE FUNCTION public.mzs_sync_place_save_to_group();

DROP TRIGGER IF EXISTS on_collection_place_save_removed ON public.collection_place_saves;
CREATE TRIGGER on_collection_place_save_removed
  AFTER DELETE ON public.collection_place_saves
  FOR EACH ROW EXECUTE FUNCTION public.mzs_cleanup_place_link_after_unsave();

DROP TRIGGER IF EXISTS on_collection_place_created_save_owner ON public.collection_places;
CREATE TRIGGER on_collection_place_created_save_owner
  AFTER INSERT ON public.collection_places
  FOR EACH ROW EXECUTE FUNCTION public.mzs_save_legacy_group_place();

DROP TRIGGER IF EXISTS on_member_created_copy_saved_places ON public.members;
CREATE TRIGGER on_member_created_copy_saved_places
  AFTER INSERT ON public.members
  FOR EACH ROW EXECUTE FUNCTION public.mzs_copy_saved_places_to_new_member();

DROP TRIGGER IF EXISTS on_member_deleted_remove_place_saves ON public.members;
CREATE TRIGGER on_member_deleted_remove_place_saves
  AFTER DELETE ON public.members
  FOR EACH ROW EXECUTE FUNCTION public.mzs_remove_member_place_saves();

REVOKE ALL ON FUNCTION public.mzs_sync_place_save_to_group() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mzs_cleanup_place_link_after_unsave() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mzs_save_legacy_group_place() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mzs_copy_saved_places_to_new_member() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mzs_remove_member_place_saves() FROM PUBLIC;

-- Backfill existing owners but do not restore places they had explicitly hidden.
INSERT INTO public.collection_place_saves(collection_id, restaurant_id, user_id)
SELECT place.collection_id, place.restaurant_id, place.added_by
FROM public.collection_places AS place
JOIN public.members AS member
  ON member.collection_id = place.collection_id AND member.user_id = place.added_by
WHERE NOT EXISTS (
  SELECT 1 FROM public.place_exclusions AS exclusion
  WHERE exclusion.user_id = place.added_by AND exclusion.restaurant_id = place.restaurant_id
)
ON CONFLICT DO NOTHING;

-- A participant who has a personal visit/rating had also kept that Mac.
INSERT INTO public.collection_place_saves(collection_id, restaurant_id, user_id)
SELECT DISTINCT place.collection_id, place.restaurant_id, member.user_id
FROM public.collection_places AS place
JOIN public.members AS member ON member.collection_id = place.collection_id
JOIN public.place_visits AS visit
  ON visit.restaurant_id = place.restaurant_id AND visit.user_id = member.user_id
WHERE NOT EXISTS (
  SELECT 1 FROM public.place_exclusions AS exclusion
  WHERE exclusion.user_id = member.user_id AND exclusion.restaurant_id = place.restaurant_id
)
ON CONFLICT DO NOTHING;

INSERT INTO public.collection_place_saves(collection_id, restaurant_id, user_id)
SELECT DISTINCT place.collection_id, place.restaurant_id, member.user_id
FROM public.collection_places AS place
JOIN public.members AS member ON member.collection_id = place.collection_id
JOIN public.place_ratings AS rating
  ON rating.restaurant_id = place.restaurant_id AND rating.user_id = member.user_id
WHERE NOT EXISTS (
  SELECT 1 FROM public.place_exclusions AS exclusion
  WHERE exclusion.user_id = member.user_id AND exclusion.restaurant_id = place.restaurant_id
)
ON CONFLICT DO NOTHING;

-- Do not keep a group link that has no participant save after the migration.
DELETE FROM public.collection_places AS place
WHERE NOT EXISTS (
  SELECT 1 FROM public.collection_place_saves AS saved
  WHERE saved.collection_id = place.collection_id
    AND saved.restaurant_id = place.restaurant_id
);

CREATE TABLE IF NOT EXISTS public.collection_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id uuid NOT NULL REFERENCES public.collections(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('place_added','place_removed','impression_saved','place_updated')),
  restaurant_id uuid REFERENCES public.restaurant_catalog(id) ON DELETE SET NULL,
  place_name text NOT NULL DEFAULT 'Мак',
  location_snapshot text NOT NULL DEFAULT '',
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS collection_activity_group_created_idx
  ON public.collection_activity (collection_id, created_at DESC);

ALTER TABLE public.collection_activity ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "group members can read activity" ON public.collection_activity;
CREATE POLICY "group members can read activity"
  ON public.collection_activity FOR SELECT TO authenticated
  USING (public.is_collection_member(collection_id));

DROP POLICY IF EXISTS "users can add their own group activity" ON public.collection_activity;
CREATE POLICY "users can add their own group activity"
  ON public.collection_activity FOR INSERT TO authenticated
  WITH CHECK (actor_id = auth.uid() AND public.is_collection_member(collection_id));

GRANT SELECT, INSERT ON public.collection_activity TO authenticated;

DO $publication$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.collection_place_saves;
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.collection_activity;
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
END;
$publication$;

NOTIFY pgrst, 'reload schema';
COMMIT;
