-- МЗС v21: индивидуальные отметки прочтения для групповых и личных диалогов.
-- Выполнить один раз после migrate-v20.sql в Supabase SQL Editor.
-- До даты миграции существующая история считается прочитанной, чтобы не создавать ложный backlog.

BEGIN;

CREATE TABLE IF NOT EXISTS public.chat_read_states (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_key text NOT NULL CHECK (char_length(conversation_key) BETWEEN 1 AND 80),
  last_read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, conversation_key),
  CONSTRAINT chat_read_states_key_format
    CHECK (conversation_key ~ '^(group|direct):[0-9a-f-]{36}$')
);

ALTER TABLE public.chat_read_states ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "users can read own chat read state" ON public.chat_read_states;
CREATE POLICY "users can read own chat read state"
  ON public.chat_read_states FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "users can create own chat read state" ON public.chat_read_states;
CREATE POLICY "users can create own chat read state"
  ON public.chat_read_states FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "users can update own chat read state" ON public.chat_read_states;
CREATE POLICY "users can update own chat read state"
  ON public.chat_read_states FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE ON public.chat_read_states TO authenticated;

-- Existing group histories are not suddenly treated as unread after migration.
INSERT INTO public.chat_read_states (user_id, conversation_key, last_read_at)
SELECT DISTINCT members.user_id, 'group:' || members.collection_id::text, now()
FROM public.members AS members
ON CONFLICT (user_id, conversation_key) DO NOTHING;

-- Existing direct conversations get a separate read cursor in each direction.
WITH direct_pairs AS (
  SELECT sender_id AS user_id, recipient_id AS peer_user_id FROM public.direct_messages
  UNION
  SELECT recipient_id AS user_id, sender_id AS peer_user_id FROM public.direct_messages
)
INSERT INTO public.chat_read_states (user_id, conversation_key, last_read_at)
SELECT DISTINCT direct_pairs.user_id, 'direct:' || direct_pairs.peer_user_id::text, now()
FROM direct_pairs
ON CONFLICT (user_id, conversation_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.mark_chat_read(p_conversation_key text)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_last_read_at timestamptz := now();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_conversation_key IS NULL OR p_conversation_key !~ '^(group|direct):[0-9a-f-]{36}$' THEN
    RAISE EXCEPTION 'Invalid conversation key';
  END IF;

  INSERT INTO public.chat_read_states (user_id, conversation_key, last_read_at)
  VALUES (v_user_id, p_conversation_key, v_last_read_at)
  ON CONFLICT (user_id, conversation_key)
  DO UPDATE SET last_read_at = GREATEST(public.chat_read_states.last_read_at, EXCLUDED.last_read_at)
  RETURNING last_read_at INTO v_last_read_at;

  RETURN v_last_read_at;
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_chat_read(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_chat_read(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
