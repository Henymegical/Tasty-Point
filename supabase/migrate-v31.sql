-- МЗС v31: глобальные настройки внешнего оформления.
-- Выполнить один раз в Supabase SQL Editor на существующей базе.
-- Новогодняя тема по умолчанию выключена. Переключать её может только администратор через Worker.

BEGIN;

-- МЗС v31: глобальные настройки внешнего оформления.
-- Новогодняя тема управляется администратором и синхронизируется у всех пользователей.

CREATE TABLE IF NOT EXISTS public.global_app_settings (
  setting_key text PRIMARY KEY CHECK (setting_key = 'global'),
  holiday_theme_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

INSERT INTO public.global_app_settings (setting_key, holiday_theme_enabled)
VALUES ('global', false)
ON CONFLICT (setting_key) DO NOTHING;

ALTER TABLE public.global_app_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.global_app_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.global_app_settings TO authenticated;
GRANT ALL ON public.global_app_settings TO service_role;

DROP POLICY IF EXISTS "authenticated users can read global app settings" ON public.global_app_settings;
CREATE POLICY "authenticated users can read global app settings"
  ON public.global_app_settings
  FOR SELECT TO authenticated
  USING (true);

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.global_app_settings;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
