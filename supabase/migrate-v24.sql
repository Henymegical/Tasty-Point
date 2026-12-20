-- МЗС v24: кастомный статус профиля и единое более качественное фото профиля.
-- Выполнить один раз после migrate-v23.sql в Supabase SQL Editor.
-- Данные маков, посещений, оценок и старые аватары не затрагиваются.

BEGIN;

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS status_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS status_emoji text NOT NULL DEFAULT '💬';

-- Profile photo is shared by the avatar and the profile cover, so keep one
-- moderately high-resolution image per account instead of tiny thumbnails.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', false, 2097152, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 2097152,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

NOTIFY pgrst, 'reload schema';
COMMIT;
