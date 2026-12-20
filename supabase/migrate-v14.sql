-- МЗС v14: личные сообщения между участниками групп пользователя.
-- Выполнить один раз после migrate-v13.sql в SQL Editor Supabase.

BEGIN;

CREATE TABLE IF NOT EXISTS public.direct_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT direct_messages_not_self CHECK (sender_id <> recipient_id)
);

CREATE INDEX IF NOT EXISTS direct_messages_sender_created_idx
  ON public.direct_messages (sender_id, created_at);
CREATE INDEX IF NOT EXISTS direct_messages_recipient_created_idx
  ON public.direct_messages (recipient_id, created_at);

ALTER TABLE public.direct_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "participants can read their direct messages" ON public.direct_messages;
CREATE POLICY "participants can read their direct messages"
  ON public.direct_messages FOR SELECT TO authenticated
  USING (sender_id = auth.uid() OR recipient_id = auth.uid());

DROP POLICY IF EXISTS "group peers can send direct messages" ON public.direct_messages;
CREATE POLICY "group peers can send direct messages"
  ON public.direct_messages FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND recipient_id <> auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.members AS mine
      JOIN public.members AS peer ON peer.collection_id = mine.collection_id
      WHERE mine.user_id = auth.uid()
        AND peer.user_id = direct_messages.recipient_id
        AND public.is_collection_member(mine.collection_id)
    )
  );

GRANT SELECT, INSERT ON public.direct_messages TO authenticated;

DO $publication$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.direct_messages;
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
END;
$publication$;

NOTIFY pgrst, 'reload schema';
COMMIT;
