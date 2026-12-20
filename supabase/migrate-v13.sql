-- МЗС v13: общий чат группы.
-- Выполнить один раз после migrate-v12.sql в SQL Editor Supabase.
-- История сообщений доступна только участникам соответствующей группы.

BEGIN;

CREATE TABLE IF NOT EXISTS public.group_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id uuid NOT NULL REFERENCES public.collections(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS group_messages_group_created_idx
  ON public.group_messages (collection_id, created_at);

ALTER TABLE public.group_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "group members can read chat messages" ON public.group_messages;
CREATE POLICY "group members can read chat messages"
  ON public.group_messages
  FOR SELECT
  TO authenticated
  USING (public.is_collection_member(collection_id));

DROP POLICY IF EXISTS "group members can send chat messages" ON public.group_messages;
CREATE POLICY "group members can send chat messages"
  ON public.group_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND public.is_collection_member(collection_id)
    AND char_length(btrim(body)) BETWEEN 1 AND 2000
  );

GRANT SELECT, INSERT ON public.group_messages TO authenticated;

DO $publication$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.group_messages;
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
END;
$publication$;

NOTIFY pgrst, 'reload schema';
COMMIT;
