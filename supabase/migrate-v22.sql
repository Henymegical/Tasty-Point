-- МЗС v22: точный курсор прочтения чата.
-- Выполнить один раз после migrate-v21.sql в Supabase SQL Editor.

BEGIN;

ALTER TABLE public.chat_read_states
  ADD COLUMN IF NOT EXISTS read_cursor_version smallint NOT NULL DEFAULT 2;

CREATE OR REPLACE FUNCTION public.mark_chat_read_through(
  p_conversation_key text,
  p_read_through_at timestamptz
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_read_through_at timestamptz;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_conversation_key IS NULL OR p_conversation_key !~ '^(group|direct):[0-9a-f-]{36}$' THEN
    RAISE EXCEPTION 'Invalid conversation key';
  END IF;
  IF p_read_through_at IS NULL THEN
    RAISE EXCEPTION 'Read cursor timestamp is required';
  END IF;

  v_read_through_at := LEAST(p_read_through_at, clock_timestamp());

  INSERT INTO public.chat_read_states (
    user_id, conversation_key, last_read_at, read_cursor_version
  )
  VALUES (v_user_id, p_conversation_key, v_read_through_at, 2)
  ON CONFLICT (user_id, conversation_key)
  DO UPDATE SET
    last_read_at = GREATEST(public.chat_read_states.last_read_at, EXCLUDED.last_read_at),
    read_cursor_version = 2
  RETURNING last_read_at INTO v_read_through_at;

  RETURN v_read_through_at;
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_chat_read_through(text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_chat_read_through(text, timestamptz) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
