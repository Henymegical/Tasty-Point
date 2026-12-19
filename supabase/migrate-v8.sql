-- МЗС v8: remember removed Macs so they never get auto-imported again.
-- Also clean up links that v7 recreated in pre-existing groups from older visit rows.
-- Run once after migrate-v7.sql in Supabase SQL Editor.

BEGIN;

CREATE TABLE IF NOT EXISTS public.place_exclusions (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  restaurant_id uuid NOT NULL REFERENCES public.restaurant_catalog(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, restaurant_id)
);

CREATE INDEX IF NOT EXISTS place_exclusions_restaurant_idx
  ON public.place_exclusions (restaurant_id);

ALTER TABLE public.place_exclusions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "users can read own place exclusions" ON public.place_exclusions;
CREATE POLICY "users can read own place exclusions"
  ON public.place_exclusions
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "users can add own place exclusions" ON public.place_exclusions;
CREATE POLICY "users can add own place exclusions"
  ON public.place_exclusions
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "users can remove own place exclusions" ON public.place_exclusions;
CREATE POLICY "users can remove own place exclusions"
  ON public.place_exclusions
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

GRANT SELECT, INSERT, DELETE ON public.place_exclusions TO authenticated;

-- v7 inserted these links into groups that already existed, after a user's
-- personal visit row had already been created. Normal app additions create the
-- group link first and the visit after it. Newly created groups share the same
-- transaction timestamp, so they are excluded from this cleanup.
INSERT INTO public.place_exclusions (user_id, restaurant_id)
SELECT DISTINCT member.user_id, group_place.restaurant_id
FROM public.collection_places AS group_place
JOIN public.collections AS collection
  ON collection.id = group_place.collection_id
JOIN public.members AS member
  ON member.collection_id = group_place.collection_id
JOIN public.place_visits AS visit
  ON visit.restaurant_id = group_place.restaurant_id
 AND visit.user_id = member.user_id
WHERE group_place.created_at > visit.created_at
  AND collection.created_at < group_place.created_at
ON CONFLICT (user_id, restaurant_id) DO NOTHING;

-- Remove the matching v7-restored links from all groups the excluded user belongs to.
DELETE FROM public.collection_places AS group_place
USING public.members AS member, public.place_exclusions AS exclusion
WHERE member.collection_id = group_place.collection_id
  AND member.user_id = exclusion.user_id
  AND group_place.restaurant_id = exclusion.restaurant_id;

-- New groups only inherit personal visits that have not been explicitly removed.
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
    AND NOT EXISTS (
      SELECT 1 FROM public.place_exclusions AS exclusion
      WHERE exclusion.user_id = auth.uid()
        AND exclusion.restaurant_id = visit.restaurant_id
    )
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
    SELECT 1 FROM public.members AS existing_member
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
    AND NOT EXISTS (
      SELECT 1 FROM public.place_exclusions AS exclusion
      WHERE exclusion.user_id = auth.uid()
        AND exclusion.restaurant_id = visit.restaurant_id
    )
  ON CONFLICT DO NOTHING;

  RETURN v_collection_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.join_collection(text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.join_collection(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
