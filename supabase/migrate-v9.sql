-- МЗС v9: safe group exit with ownership transfer.
-- Run once after migrate-v8.sql. Personal visits and ratings are not deleted.

BEGIN;

CREATE OR REPLACE FUNCTION public.leave_collection(p_collection_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_created_by uuid;
  v_actor_role text;
  v_next_owner uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Нужно войти в аккаунт';
  END IF;

  SELECT collection.created_by
  INTO v_created_by
  FROM public.collections AS collection
  WHERE collection.id = p_collection_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Группа не найдена';
  END IF;

  SELECT member.role
  INTO v_actor_role
  FROM public.members AS member
  WHERE member.collection_id = p_collection_id
    AND member.user_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ты уже не состоишь в этой группе';
  END IF;

  IF v_actor_role = 'owner' OR v_created_by = auth.uid() THEN
    SELECT member.user_id
    INTO v_next_owner
    FROM public.members AS member
    WHERE member.collection_id = p_collection_id
      AND member.user_id <> auth.uid()
    ORDER BY member.joined_at, member.user_id
    LIMIT 1;

    IF v_next_owner IS NOT NULL THEN
      UPDATE public.members
      SET role = 'owner'
      WHERE collection_id = p_collection_id
        AND user_id = v_next_owner;

      UPDATE public.collections
      SET created_by = v_next_owner
      WHERE id = p_collection_id;
    END IF;
  END IF;

  DELETE FROM public.members
  WHERE collection_id = p_collection_id
    AND user_id = auth.uid();

  IF NOT EXISTS (
    SELECT 1 FROM public.members AS member
    WHERE member.collection_id = p_collection_id
  ) THEN
    DELETE FROM public.collections WHERE id = p_collection_id;
    RETURN 'deleted';
  END IF;

  IF v_next_owner IS NOT NULL THEN
    RETURN 'transferred';
  END IF;

  RETURN 'left';
END;
$function$;

REVOKE ALL ON FUNCTION public.leave_collection(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.leave_collection(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
