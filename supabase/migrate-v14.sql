-- МЗС v14: личные сообщения между участниками групп пользователя.
-- Выполнить один раз после migrate-v13.sql в SQL Editor Supabase.

BEGIN;

CREATE TABLE IF NOT EXISTS public.direct_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT direct_messages_not_self CHECK (sender_id <> recipient_id)
);

CREATE INDEX IF NOT EXISTS direct_messages_sender_created_idx
  ON public.direct_messages (sender_id, created_at);
CREATE INDEX IF NOT EXISTS direct_messages_recipient_created_idx
  ON public.direct_messages (recipient_id, created_at);

ALTER TABLE public.direct_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "participants can read their direct messages" ON public.direct_messages;
CREATE POLICY "participants can read their direct messages"
  ON public.direct_messages FOR SELECT TO authenticated
  USING (sender_id = auth.uid() OR recipient_id = auth.uid());

DROP POLICY IF EXISTS "group peers can send direct messages" ON public.direct_messages;
CREATE POLICY "group peers can send direct messages"
  ON public.direct_messages FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND recipient_id <> auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.members AS mine
      JOIN public.members AS peer ON peer.collection_id = mine.collection_id
      WHERE mine.user_id = auth.uid()
        AND peer.user_id = direct_messages.recipient_id
        AND public.is_collection_member(mine.collection_id)
    )
  );

GRANT SELECT, INSERT ON public.direct_messages TO authenticated;

DO $publication$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.direct_messages;
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
END;
$publication$;

NOTIFY pgrst, 'reload schema';
COMMIT;


-- Collection-local copy on edit: only this collection is relinked, while all
-- members' visits, ratings and personal saves are copied transactionally.
CREATE OR REPLACE FUNCTION public.fork_collection_place(
  p_collection_id uuid,
  p_restaurant_id uuid,
  p_place jsonb,
  p_custom_name text DEFAULT 'Мак'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_new_id uuid := gen_random_uuid();
  v_source text;
  v_source_id text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Нужно войти в аккаунт';
  END IF;

  IF NOT public.is_collection_member(p_collection_id) THEN
    RAISE EXCEPTION 'Нет доступа к этой группе';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.collection_places cp
    WHERE cp.collection_id = p_collection_id
      AND cp.restaurant_id = p_restaurant_id
  ) THEN
    RAISE EXCEPTION 'Мак не найден в выбранной группе';
  END IF;

  IF p_place IS NULL OR jsonb_typeof(p_place) <> 'object' THEN
    RAISE EXCEPTION 'Некорректные данные мака';
  END IF;

  v_source := coalesce(nullif(p_place->>'source', ''), 'manual');
  v_source_id := coalesce(nullif(p_place->>'source_id', ''), 'fork')
    || ':group-copy:' || p_collection_id::text || ':' || gen_random_uuid()::text;

  INSERT INTO public.restaurant_catalog (
    id, source, source_id, name, city, region, address, lat, lng, note,
    osm_type, osm_id, metadata, created_at, updated_at
  ) VALUES (
    v_new_id,
    v_source,
    v_source_id,
    coalesce(nullif(trim(p_place->>'name'), ''), 'Вкусно — и точка'),
    coalesce(p_place->>'city', ''),
    coalesce(p_place->>'region', ''),
    coalesce(p_place->>'address', ''),
    nullif(p_place->>'lat', '')::double precision,
    nullif(p_place->>'lng', '')::double precision,
    coalesce(p_place->>'note', ''),
    nullif(p_place->>'osm_type', ''),
    nullif(p_place->>'osm_id', '')::bigint,
    coalesce(p_place->'metadata', '{}'::jsonb),
    now(), now()
  );

  INSERT INTO public.place_visits (restaurant_id, user_id, visited_on, note, created_at)
  SELECT v_new_id, pv.user_id, pv.visited_on, coalesce(pv.note, ''), pv.created_at
  FROM public.place_visits pv
  JOIN public.members gm
    ON gm.collection_id = p_collection_id
   AND gm.user_id = pv.user_id
  WHERE pv.restaurant_id = p_restaurant_id
  ON CONFLICT (restaurant_id, user_id) DO NOTHING;

  INSERT INTO public.place_ratings (restaurant_id, user_id, room, location, food, vibe, updated_at)
  SELECT v_new_id, pr.user_id, pr.room, pr.location, pr.food, pr.vibe, pr.updated_at
  FROM public.place_ratings pr
  JOIN public.members gm
    ON gm.collection_id = p_collection_id
   AND gm.user_id = pr.user_id
  WHERE pr.restaurant_id = p_restaurant_id
  ON CONFLICT (restaurant_id, user_id) DO NOTHING;

  INSERT INTO public.collection_place_saves (collection_id, restaurant_id, user_id, created_at)
  SELECT cps.collection_id, v_new_id, cps.user_id, cps.created_at
  FROM public.collection_place_saves cps
  WHERE cps.collection_id = p_collection_id
    AND cps.restaurant_id = p_restaurant_id
  ON CONFLICT (collection_id, restaurant_id, user_id) DO NOTHING;

  UPDATE public.collection_places
  SET restaurant_id = v_new_id,
      custom_name = coalesce(nullif(trim(p_custom_name), ''), 'Мак')
  WHERE collection_id = p_collection_id
    AND restaurant_id = p_restaurant_id;

  RETURN v_new_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fork_collection_place(uuid, uuid, jsonb, text) FROM public;
GRANT EXECUTE ON FUNCTION public.fork_collection_place(uuid, uuid, jsonb, text) TO authenticated;
