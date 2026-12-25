-- МЗС v29: разрешить добавление/удаление избранного в истории активности.
-- Выполнить один раз после migrate-v28.sql в Supabase SQL Editor.
-- Также восстанавливает в истории текущие избранные места из их даты created_at.

BEGIN;

ALTER TABLE public.collection_activity
  DROP CONSTRAINT IF EXISTS collection_activity_event_type_check;

ALTER TABLE public.collection_activity
  ADD CONSTRAINT collection_activity_event_type_check
  CHECK (event_type IN (
    'place_added',
    'place_removed',
    'impression_saved',
    'place_updated',
    'favorite_added',
    'favorite_removed'
  ));

-- Старые попытки записи не проходили CHECK constraint. Для текущих избранных
-- мест можно восстановить событие добавления по точной дате place_favorites.created_at.
INSERT INTO public.collection_activity (
  collection_id,
  actor_id,
  event_type,
  restaurant_id,
  place_name,
  location_snapshot,
  details,
  created_at
)
SELECT
  cp.collection_id,
  pf.user_id,
  'favorite_added',
  pf.restaurant_id,
  COALESCE(NULLIF(BTRIM(cp.custom_name), ''), 'Мак'),
  '',
  jsonb_build_object('favorite', true, 'backfilled', true),
  pf.created_at
FROM public.place_favorites AS pf
JOIN public.collection_places AS cp
  ON cp.restaurant_id = pf.restaurant_id
JOIN public.members AS m
  ON m.collection_id = cp.collection_id
 AND m.user_id = pf.user_id
WHERE NOT EXISTS (
  SELECT 1
  FROM public.collection_activity AS ca
  WHERE ca.collection_id = cp.collection_id
    AND ca.actor_id = pf.user_id
    AND ca.restaurant_id = pf.restaurant_id
    AND ca.event_type = 'favorite_added'
);

NOTIFY pgrst, 'reload schema';
COMMIT;
