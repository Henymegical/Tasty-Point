-- МЗС v27: активные сессии и серверные размеры Supabase для админ-панели.
-- Выполнить один раз в Supabase SQL Editor после migrate-v26.sql.
-- Клиент пишет heartbeat только для собственной сессии.
-- Глобальную статистику читает сервер с service_role.

BEGIN;

CREATE TABLE IF NOT EXISTS public.app_usage_sessions (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_key uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  active_seconds bigint NOT NULL DEFAULT 0 CHECK (active_seconds >= 0),
  PRIMARY KEY (user_id, session_key)
);

CREATE INDEX IF NOT EXISTS app_usage_sessions_last_seen_idx
  ON public.app_usage_sessions (last_seen_at DESC);
CREATE INDEX IF NOT EXISTS app_usage_sessions_user_idx
  ON public.app_usage_sessions (user_id);

ALTER TABLE public.app_usage_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_usage_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_usage_sessions TO service_role;

CREATE OR REPLACE FUNCTION public.mzs_record_usage_heartbeat(p_session_key uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_session_key IS NULL THEN
    RAISE EXCEPTION 'Session key is required';
  END IF;

  INSERT INTO public.app_usage_sessions (
    user_id, session_key, started_at, last_seen_at, active_seconds
  )
  VALUES (v_user_id, p_session_key, v_now, v_now, 0)
  ON CONFLICT (user_id, session_key)
  DO UPDATE SET
    active_seconds = public.app_usage_sessions.active_seconds +
      LEAST(GREATEST(EXTRACT(EPOCH FROM (v_now - public.app_usage_sessions.last_seen_at))::bigint, 0), 90),
    last_seen_at = v_now;
END;
$function$;

REVOKE ALL ON FUNCTION public.mzs_record_usage_heartbeat(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mzs_record_usage_heartbeat(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.mzs_admin_system_metrics()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $function$
  SELECT jsonb_build_object(
    'database_size_bytes', pg_database_size(current_database()),
    'storage_file_count', (SELECT count(*) FROM storage.objects),
    'storage_size_bytes', (
      SELECT COALESCE(SUM(
        CASE
          WHEN COALESCE(metadata->>'size', '') ~ '^[0-9]+$'
            THEN (metadata->>'size')::bigint
          ELSE 0
        END
      ), 0)
      FROM storage.objects
    ),
    'storage_by_bucket', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'bucket_id', bucket_id,
        'file_count', file_count,
        'size_bytes', size_bytes
      ) ORDER BY bucket_id)
      FROM (
        SELECT bucket_id, count(*) AS file_count,
          COALESCE(SUM(
            CASE
              WHEN COALESCE(metadata->>'size', '') ~ '^[0-9]+$'
                THEN (metadata->>'size')::bigint
              ELSE 0
            END
          ), 0) AS size_bytes
        FROM storage.objects
        GROUP BY bucket_id
      ) AS buckets
    ), '[]'::jsonb)
  );
$function$;

REVOKE ALL ON FUNCTION public.mzs_admin_system_metrics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mzs_admin_system_metrics() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
