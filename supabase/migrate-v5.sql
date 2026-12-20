-- МЗС v5: per-group display names for each saved Mac.
-- Run once in Supabase SQL Editor after deploying the matching application code.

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

NOTIFY pgrst, 'reload schema';

COMMIT;
