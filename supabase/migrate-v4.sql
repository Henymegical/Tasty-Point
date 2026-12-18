-- v4: every group is a pair (the current user + at most one other person).
-- Personal visits remain in place_visits and are shared across all groups
-- each account belongs to; this migration only limits membership per group.
DO $migration$
BEGIN
  EXECUTE $function$
    CREATE OR REPLACE FUNCTION public.enforce_two_person_group()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public
    AS $body$
    DECLARE
      v_member_count integer;
    BEGIN
      -- Serialize joins for the same group to prevent two simultaneous invites
      -- from both occupying the final slot.
      PERFORM 1 FROM public.collections WHERE id = NEW.collection_id FOR UPDATE;

      -- Rejoining or updating an existing membership must remain allowed.
      IF EXISTS (
        SELECT 1 FROM public.members
        WHERE collection_id = NEW.collection_id
          AND user_id = NEW.user_id
      ) THEN
        RETURN NEW;
      END IF;

      SELECT count(*) INTO v_member_count
      FROM public.members
      WHERE collection_id = NEW.collection_id;

      IF v_member_count >= 2 THEN
        RAISE EXCEPTION 'В этой группе уже два участника. Создай другую группу или используй другую ссылку.'
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $body$
  $function$;

  EXECUTE 'REVOKE ALL ON FUNCTION public.enforce_two_person_group() FROM public';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.enforce_two_person_group() TO authenticated';

  EXECUTE 'DROP TRIGGER IF EXISTS members_two_person_limit ON public.members';
  EXECUTE 'CREATE TRIGGER members_two_person_limit BEFORE INSERT ON public.members FOR EACH ROW EXECUTE FUNCTION public.enforce_two_person_group()';

  -- Keep the RPC's error clear even when called from the invite form.
  EXECUTE $function$
    CREATE OR REPLACE FUNCTION public.join_collection(p_invite_code text, p_display_name text)
    RETURNS uuid
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public
    AS $body$
    DECLARE
      v_collection_id uuid;
      v_display_name text := coalesce(nullif(trim(p_display_name), ''), 'Участник');
      v_member_count integer;
    BEGIN
      IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Нужно войти в аккаунт';
      END IF;

      SELECT c.id INTO v_collection_id
      FROM public.collections c
      WHERE upper(c.invite_code) = upper(trim(p_invite_code))
      FOR UPDATE;

      IF v_collection_id IS NULL THEN
        RAISE EXCEPTION 'Код приглашения не найден';
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.members
        WHERE collection_id = v_collection_id AND user_id = auth.uid()
      ) THEN
        UPDATE public.members
        SET display_name = v_display_name
        WHERE collection_id = v_collection_id AND user_id = auth.uid();
        RETURN v_collection_id;
      END IF;

      SELECT count(*) INTO v_member_count
      FROM public.members
      WHERE collection_id = v_collection_id;

      IF v_member_count >= 2 THEN
        RAISE EXCEPTION 'В этой группе уже два участника. Создай другую группу или используй другую ссылку.';
      END IF;

      INSERT INTO public.members(collection_id, user_id, display_name, role)
      VALUES (v_collection_id, auth.uid(), v_display_name, 'member');

      -- Import the joining user's personal map into this pair.
      INSERT INTO public.collection_places(collection_id, restaurant_id, added_by)
      SELECT v_collection_id, cp.restaurant_id, auth.uid()
      FROM public.collection_places cp
      JOIN public.members m ON m.collection_id = cp.collection_id
      WHERE m.user_id = auth.uid()
        AND cp.collection_id <> v_collection_id
      GROUP BY cp.restaurant_id
      ON CONFLICT (collection_id, restaurant_id) DO NOTHING;

      RETURN v_collection_id;
    END;
    $body$
  $function$;

  EXECUTE 'REVOKE ALL ON FUNCTION public.join_collection(text, text) FROM public';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.join_collection(text, text) TO authenticated';

  PERFORM pg_notify('pgrst', 'reload schema');
END
$migration$;
