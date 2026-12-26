-- МЗС v32: глобальный выбор одной из десяти форм новогодней гирлянды.
-- Выполнить один раз в Supabase SQL Editor. Выбор хранится в общей строке настроек
-- и автоматически синхронизируется со всеми открытыми приложениями через Realtime.

BEGIN;

ALTER TABLE public.global_app_settings
  ADD COLUMN IF NOT EXISTS garland_variant smallint NOT NULL DEFAULT 1;

UPDATE public.global_app_settings
SET garland_variant = 1
WHERE garland_variant IS NULL OR garland_variant < 1 OR garland_variant > 10;

ALTER TABLE public.global_app_settings
  ALTER COLUMN garland_variant SET DEFAULT 1,
  ALTER COLUMN garland_variant SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.global_app_settings'::regclass
      AND conname = 'global_app_settings_garland_variant_range'
  ) THEN
    ALTER TABLE public.global_app_settings
      ADD CONSTRAINT global_app_settings_garland_variant_range
      CHECK (garland_variant BETWEEN 1 AND 10);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
