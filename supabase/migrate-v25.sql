-- МЗС v25: отдельная обложка профиля и устойчивые настройки Web Push.
-- Выполнить один раз после migrate-v24.sql в Supabase SQL Editor.
-- Посещения, оценки, личные заметки и уже загруженные аватары не изменяются.

BEGIN;

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS cover_path text;

-- Аватары и обложки хранятся в одном приватном bucket разными версиями файлов.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', false, 4194304, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 4194304,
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
      WHERE (profile.avatar_path = storage.objects.name OR profile.cover_path = storage.objects.name)
        AND public.can_view_user_avatar(profile.user_id)
    )
  );

-- Совместимость с проектами, где таблица осталась на структуре migrate-v18.
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  subscription jsonb NOT NULL,
  messages_enabled boolean NOT NULL DEFAULT true,
  activity_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.push_subscriptions
  ADD COLUMN IF NOT EXISTS messages_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS activity_enabled boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx
  ON public.push_subscriptions(user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_subscriptions FROM anon, authenticated;
GRANT ALL ON public.push_subscriptions TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
