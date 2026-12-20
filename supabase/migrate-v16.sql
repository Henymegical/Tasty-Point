-- МЗС v16: fix avatar Storage upsert permissions and allow changing the display name.
-- Run once after migrate-v15.sql (and after v10/v11 if those migrations are still missing).

BEGIN;

-- Storage upsert requires SELECT as well as INSERT and UPDATE.
DROP POLICY IF EXISTS "users can read own profile avatar objects" ON storage.objects;
CREATE POLICY "users can read own profile avatar objects"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "users can upload own profile avatar" ON storage.objects;
CREATE POLICY "users can upload own profile avatar"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "users can replace own profile avatar" ON storage.objects;
CREATE POLICY "users can replace own profile avatar"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "users can delete own profile avatar" ON storage.objects;
CREATE POLICY "users can delete own profile avatar"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Keep the profile row writable by its owner (including accounts created before v11).
DROP POLICY IF EXISTS "users can create own profile" ON public.user_profiles;
CREATE POLICY "users can create own profile"
  ON public.user_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "users can update own profile" ON public.user_profiles;
CREATE POLICY "users can update own profile"
  ON public.user_profiles
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.update_my_display_name(p_display_name text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_name text := btrim(regexp_replace(coalesce(p_display_name, ''), '\s+', ' ', 'g'));
  v_updated integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF v_name = '' THEN
    RAISE EXCEPTION 'Display name cannot be empty';
  END IF;
  IF char_length(v_name) > 24 THEN
    RAISE EXCEPTION 'Display name must be 24 characters or fewer';
  END IF;

  UPDATE public.members
  SET display_name = v_name
  WHERE user_id = auth.uid();

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$function$;

REVOKE ALL ON FUNCTION public.update_my_display_name(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_my_display_name(text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
