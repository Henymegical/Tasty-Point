-- МЗС v23: одна персональная WebP-фотография на пользователя и мак.
-- Выполнить один раз после migrate-v22.sql в Supabase SQL Editor.
-- Storage отклоняет оригиналы и любые файлы больше 12 КБ.

BEGIN;

CREATE TABLE IF NOT EXISTS public.place_card_images (
  restaurant_id uuid NOT NULL REFERENCES public.restaurant_catalog(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  storage_path text NOT NULL UNIQUE,
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 12288),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (restaurant_id, user_id),
  CONSTRAINT place_card_images_fixed_path
    CHECK (storage_path = restaurant_id::text || '/' || user_id::text || '.webp')
);

CREATE INDEX IF NOT EXISTS place_card_images_user_idx ON public.place_card_images (user_id, restaurant_id);
ALTER TABLE public.place_card_images ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.can_view_place_card_image(p_restaurant_id uuid, p_owner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT p_owner_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.members AS viewer
      JOIN public.members AS image_owner
        ON image_owner.collection_id = viewer.collection_id
      JOIN public.collection_places AS shared_place
        ON shared_place.collection_id = viewer.collection_id
       AND shared_place.restaurant_id = p_restaurant_id
      WHERE viewer.user_id = auth.uid()
        AND image_owner.user_id = p_owner_id
    );
$function$;

REVOKE ALL ON FUNCTION public.can_view_place_card_image(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_place_card_image(uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS "group members can read place card images" ON public.place_card_images;
CREATE POLICY "group members can read place card images"
  ON public.place_card_images FOR SELECT TO authenticated
  USING (public.can_view_place_card_image(restaurant_id, user_id));

DROP POLICY IF EXISTS "users can add own place card image" ON public.place_card_images;
CREATE POLICY "users can add own place card image"
  ON public.place_card_images FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.is_restaurant_in_my_groups(restaurant_id));

DROP POLICY IF EXISTS "users can update own place card image" ON public.place_card_images;
CREATE POLICY "users can update own place card image"
  ON public.place_card_images FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND public.is_restaurant_in_my_groups(restaurant_id))
  WITH CHECK (user_id = auth.uid() AND public.is_restaurant_in_my_groups(restaurant_id));

DROP POLICY IF EXISTS "users can delete own place card image" ON public.place_card_images;
CREATE POLICY "users can delete own place card image"
  ON public.place_card_images FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND public.is_restaurant_in_my_groups(restaurant_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.place_card_images TO authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('place-card-images', 'place-card-images', false, 12288, ARRAY['image/webp'])
ON CONFLICT (id) DO UPDATE SET public=false, file_size_limit=12288, allowed_mime_types=ARRAY['image/webp'];

DROP POLICY IF EXISTS "group members can read place card image files" ON storage.objects;
CREATE POLICY "group members can read place card image files"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'place-card-images'
    AND EXISTS (
      SELECT 1 FROM public.place_card_images AS image
      WHERE image.storage_path = storage.objects.name
        AND public.can_view_place_card_image(image.restaurant_id, image.user_id)
    )
  );

DROP POLICY IF EXISTS "users can upload own place card image files" ON storage.objects;
CREATE POLICY "users can upload own place card image files"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'place-card-images'
    AND EXISTS (
      SELECT 1 FROM public.place_card_images AS image
      WHERE image.storage_path = storage.objects.name
        AND image.user_id = auth.uid()
        AND image.storage_path = image.restaurant_id::text || '/' || auth.uid()::text || '.webp'
        AND public.is_restaurant_in_my_groups(image.restaurant_id)
    )
  );

DROP POLICY IF EXISTS "users can replace own place card image files" ON storage.objects;
CREATE POLICY "users can replace own place card image files"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'place-card-images'
    AND EXISTS (
      SELECT 1 FROM public.place_card_images AS image
      WHERE image.storage_path = storage.objects.name
        AND image.user_id = auth.uid()
        AND public.is_restaurant_in_my_groups(image.restaurant_id)
    )
  )
  WITH CHECK (
    bucket_id = 'place-card-images'
    AND EXISTS (
      SELECT 1 FROM public.place_card_images AS image
      WHERE image.storage_path = storage.objects.name
        AND image.user_id = auth.uid()
        AND public.is_restaurant_in_my_groups(image.restaurant_id)
    )
  );

DROP POLICY IF EXISTS "users can delete own place card image files" ON storage.objects;
CREATE POLICY "users can delete own place card image files"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'place-card-images'
    AND EXISTS (
      SELECT 1 FROM public.place_card_images AS image
      WHERE image.storage_path = storage.objects.name
        AND image.user_id = auth.uid()
        AND public.is_restaurant_in_my_groups(image.restaurant_id)
    )
  );

NOTIFY pgrst, 'reload schema';
COMMIT;
