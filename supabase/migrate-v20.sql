-- МЗС v20: ответы, карточки маков, редактирование и мягкое удаление сообщений.
-- Выполнить один раз после migrate-v19.sql в Supabase SQL Editor.
-- Старые сообщения сохраняются; новые поля получают безопасные значения по умолчанию.

BEGIN;

ALTER TABLE public.group_messages
  ADD COLUMN IF NOT EXISTS reply_to_id uuid,
  ADD COLUMN IF NOT EXISTS message_type text NOT NULL DEFAULT 'text',
  ADD COLUMN IF NOT EXISTS shared_place_id uuid,
  ADD COLUMN IF NOT EXISTS shared_place_name text,
  ADD COLUMN IF NOT EXISTS shared_place_location text,
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

ALTER TABLE public.direct_messages
  ADD COLUMN IF NOT EXISTS reply_to_id uuid,
  ADD COLUMN IF NOT EXISTS message_type text NOT NULL DEFAULT 'text',
  ADD COLUMN IF NOT EXISTS shared_place_id uuid,
  ADD COLUMN IF NOT EXISTS shared_place_name text,
  ADD COLUMN IF NOT EXISTS shared_place_location text,
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

DO $constraints$
BEGIN
  BEGIN
    ALTER TABLE public.group_messages
      ADD CONSTRAINT group_messages_reply_fk
      FOREIGN KEY (reply_to_id) REFERENCES public.group_messages(id) ON DELETE SET NULL;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER TABLE public.direct_messages
      ADD CONSTRAINT direct_messages_reply_fk
      FOREIGN KEY (reply_to_id) REFERENCES public.direct_messages(id) ON DELETE SET NULL;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER TABLE public.group_messages
      ADD CONSTRAINT group_messages_message_type_check
      CHECK (message_type IN ('text', 'place'));
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER TABLE public.direct_messages
      ADD CONSTRAINT direct_messages_message_type_check
      CHECK (message_type IN ('text', 'place'));
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER TABLE public.group_messages
      ADD CONSTRAINT group_messages_shared_place_fk
      FOREIGN KEY (shared_place_id) REFERENCES public.restaurant_catalog(id) ON DELETE SET NULL;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER TABLE public.direct_messages
      ADD CONSTRAINT direct_messages_shared_place_fk
      FOREIGN KEY (shared_place_id) REFERENCES public.restaurant_catalog(id) ON DELETE SET NULL;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END;
$constraints$;

CREATE INDEX IF NOT EXISTS group_messages_reply_idx ON public.group_messages(reply_to_id);
CREATE INDEX IF NOT EXISTS direct_messages_reply_idx ON public.direct_messages(reply_to_id);

DROP POLICY IF EXISTS "group members can edit own chat messages" ON public.group_messages;
CREATE POLICY "group members can edit own chat messages"
  ON public.group_messages FOR UPDATE TO authenticated
  USING (sender_id = auth.uid() AND public.is_collection_member(collection_id))
  WITH CHECK (sender_id = auth.uid() AND public.is_collection_member(collection_id));

DROP POLICY IF EXISTS "participants can edit own direct messages" ON public.direct_messages;
CREATE POLICY "participants can edit own direct messages"
  ON public.direct_messages FOR UPDATE TO authenticated
  USING (sender_id = auth.uid())
  WITH CHECK (sender_id = auth.uid());

GRANT UPDATE ON public.group_messages TO authenticated;
GRANT UPDATE ON public.direct_messages TO authenticated;

ALTER TABLE public.group_messages REPLICA IDENTITY FULL;
ALTER TABLE public.direct_messages REPLICA IDENTITY FULL;

NOTIFY pgrst, 'reload schema';
COMMIT;
