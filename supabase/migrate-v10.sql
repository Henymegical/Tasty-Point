-- МЗС v10: private profile avatars and a lightweight database activity endpoint.
-- Run once after migrate-v9.sql. Existing visits, ratings and group data are not changed.

BEGIN;

CREATE TABLE IF NOT EXISTS public.user_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  avatar_path text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.can_view_user_avatar(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT p_user_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.members AS own_membership
      JOIN public.members AS shared_membership
        ON shared_membership.collection_id = own_membership.collection_id
      WHERE own_membership.user_id = auth.uid()
        AND shared_membership.user_id = p_user_id
    );
$function$;

REVOKE ALL ON FUNCTION public.can_view_user_avatar(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.can_view_user_avatar(uuid) TO authenticated;

DROP POLICY IF EXISTS "users can read own and group profiles" ON public.user_profiles;
CREATE POLICY "users can read own and group profiles"
  ON public.user_profiles
  FOR SELECT
  TO authenticated
  USING (public.can_view_user_avatar(user_id));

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

DROP POLICY IF EXISTS "users can delete own profile" ON public.user_profiles;
CREATE POLICY "users can delete own profile"
  ON public.user_profiles
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_profiles TO authenticated;

-- Private bucket: signed URLs are created only after group membership is checked.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', false, 1048576, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 1048576,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS "group members can read profile avatars" ON storage.objects;
CREATE POLICY "group members can read profile avatars"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND EXISTS (
      SELECT 1
      FROM public.user_profiles AS profile
      WHERE profile.avatar_path = storage.objects.name
        AND public.can_view_user_avatar(profile.user_id)
    )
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

-- This function returns no personal data. A daily Vercel schedule uses it
-- to make a small, real database request and reduce the risk of Free auto-pause.
CREATE OR REPLACE FUNCTION public.mzs_keepalive()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  PERFORM 1 FROM public.collections LIMIT 1;
  RETURN 'ok';
END;
$function$;

REVOKE ALL ON FUNCTION public.mzs_keepalive() FROM public;
GRANT EXECUTE ON FUNCTION public.mzs_keepalive() TO anon, authenticated;

DO $publication$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.user_profiles;
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
END;
$publication$;

NOTIFY pgrst, 'reload schema';

COMMIT;
