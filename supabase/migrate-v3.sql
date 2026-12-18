-- НАШИ МАКИ v3: группы любого размера + общие рестораны и личные посещения.
-- Для существующей базы запусти этот файл целиком как один запрос (DO-блок).
-- Старые таблицы restaurants и visits сохраняются; данные копируются в новую модель.

DO $migration$
BEGIN
  EXECUTE 'ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS osm_type text';
  EXECUTE 'ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS osm_id bigint';

  EXECUTE $ddl$
    CREATE TABLE IF NOT EXISTS public.restaurant_catalog (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      source text NOT NULL,
      source_id text NOT NULL,
      name text NOT NULL DEFAULT 'Вкусно — и точка',
      city text NOT NULL DEFAULT '',
      region text NOT NULL DEFAULT '',
      address text NOT NULL DEFAULT '',
      lat double precision,
      lng double precision,
      note text NOT NULL DEFAULT '',
      osm_type text,
      osm_id bigint,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT restaurant_catalog_source_unique UNIQUE (source, source_id),
      CONSTRAINT restaurant_catalog_lat_range CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
      CONSTRAINT restaurant_catalog_lng_range CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
      CONSTRAINT restaurant_catalog_coordinates_pair CHECK ((lat IS NULL AND lng IS NULL) OR (lat IS NOT NULL AND lng IS NOT NULL))
    )
  $ddl$;

  EXECUTE $ddl$
    CREATE TABLE IF NOT EXISTS public.collection_places (
      collection_id uuid NOT NULL REFERENCES public.collections(id) ON DELETE CASCADE,
      restaurant_id uuid NOT NULL REFERENCES public.restaurant_catalog(id) ON DELETE CASCADE,
      added_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (collection_id, restaurant_id)
    )
  $ddl$;

  EXECUTE $ddl$
    CREATE TABLE IF NOT EXISTS public.place_visits (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      restaurant_id uuid NOT NULL REFERENCES public.restaurant_catalog(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      visited_on date NOT NULL DEFAULT current_date,
      note text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT place_visits_user_restaurant_unique UNIQUE (restaurant_id, user_id)
    )
  $ddl$;

  -- Import old restaurant rows. OSM locations with the same OSM ID become one
  -- canonical place across groups; manually entered legacy rows remain distinct.
  EXECUTE $data$
    INSERT INTO public.restaurant_catalog
      (source, source_id, name, city, region, address, lat, lng, note, osm_type, osm_id, created_at)
    SELECT DISTINCT ON (source, source_id)
      source, source_id, name, city, region, address, lat, lng, note, osm_type, osm_id, created_at
    FROM (
      SELECT
        CASE WHEN r.osm_id IS NOT NULL THEN 'osm' ELSE 'legacy' END AS source,
        CASE
          WHEN r.osm_id IS NOT NULL THEN coalesce(nullif(r.osm_type, ''), 'node') || ':' || r.osm_id::text
          ELSE 'legacy:' || r.id::text
        END AS source_id,
        coalesce(r.name, 'Вкусно — и точка') AS name,
        coalesce(r.city, '') AS city,
        coalesce(r.region, '') AS region,
        coalesce(r.address, '') AS address,
        r.lat, r.lng,
        coalesce(r.note, '') AS note,
        r.osm_type, r.osm_id,
        coalesce(r.created_at, now()) AS created_at
      FROM public.restaurants r
    ) old_places
    ORDER BY source, source_id, created_at
    ON CONFLICT (source, source_id) DO NOTHING
  $data$;

  -- Restore which groups contained each old restaurant.
  EXECUTE $links$
    INSERT INTO public.collection_places (collection_id, restaurant_id, added_by, created_at)
    SELECT
      r.collection_id,
      c.id,
      r.added_by,
      coalesce(r.created_at, now())
    FROM public.restaurants r
    JOIN public.restaurant_catalog c
      ON c.source = CASE WHEN r.osm_id IS NOT NULL THEN 'osm' ELSE 'legacy' END
     AND c.source_id = CASE
       WHEN r.osm_id IS NOT NULL THEN coalesce(nullif(r.osm_type, ''), 'node') || ':' || r.osm_id::text
       ELSE 'legacy:' || r.id::text
     END
    ON CONFLICT (collection_id, restaurant_id) DO NOTHING
  $links$;

  -- For every existing account, carry the union of its group's map places into
  -- each other group the account already belongs to.
  EXECUTE $backfill$
    INSERT INTO public.collection_places (collection_id, restaurant_id, added_by)
    SELECT
      target_member.collection_id,
      source_place.restaurant_id,
      target_member.user_id
    FROM public.members target_member
    JOIN public.members source_member
      ON source_member.user_id = target_member.user_id
    JOIN public.collection_places source_place
      ON source_place.collection_id = source_member.collection_id
    WHERE source_member.collection_id <> target_member.collection_id
    GROUP BY target_member.collection_id, source_place.restaurant_id, target_member.user_id
    ON CONFLICT (collection_id, restaurant_id) DO NOTHING
  $backfill$;

  -- Migrate personal check-ins to canonical place IDs. If duplicate legacy
  -- copies existed in different groups, keep the earliest visit date.
  EXECUTE $visits$
    INSERT INTO public.place_visits (restaurant_id, user_id, visited_on, note, created_at)
    SELECT
      c.id,
      v.user_id,
      min(v.visited_on),
      coalesce(max(nullif(v.note, '')), ''),
      min(coalesce(v.created_at, now()))
    FROM public.visits v
    JOIN public.restaurants r ON r.id = v.restaurant_id
    JOIN public.restaurant_catalog c
      ON c.source = CASE WHEN r.osm_id IS NOT NULL THEN 'osm' ELSE 'legacy' END
     AND c.source_id = CASE
       WHEN r.osm_id IS NOT NULL THEN coalesce(nullif(r.osm_type, ''), 'node') || ':' || r.osm_id::text
       ELSE 'legacy:' || r.id::text
     END
    GROUP BY c.id, v.user_id
    ON CONFLICT (restaurant_id, user_id) DO NOTHING
  $visits$;

  EXECUTE 'CREATE INDEX IF NOT EXISTS restaurant_catalog_city_idx ON public.restaurant_catalog (city)';
  EXECUTE 'CREATE INDEX IF NOT EXISTS collection_places_restaurant_idx ON public.collection_places (restaurant_id)';
  EXECUTE 'CREATE INDEX IF NOT EXISTS place_visits_user_idx ON public.place_visits (user_id)';
  EXECUTE 'CREATE INDEX IF NOT EXISTS place_visits_restaurant_idx ON public.place_visits (restaurant_id)';

  -- Safe helper: a user may see a visit when the restaurant belongs to any
  -- group that the user is also in. This is what makes personal visits global.
  EXECUTE $function$
    CREATE OR REPLACE FUNCTION public.is_restaurant_in_my_groups(p_restaurant_id uuid)
    RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = public
    AS $body$
      SELECT EXISTS (
        SELECT 1
        FROM public.collection_places cp
        JOIN public.members m ON m.collection_id = cp.collection_id
        WHERE cp.restaurant_id = p_restaurant_id
          AND m.user_id = auth.uid()
      );
    $body$
  $function$;

  EXECUTE 'REVOKE ALL ON FUNCTION public.is_restaurant_in_my_groups(uuid) FROM public';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.is_restaurant_in_my_groups(uuid) TO authenticated';

  EXECUTE 'ALTER TABLE public.restaurant_catalog ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.collection_places ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.place_visits ENABLE ROW LEVEL SECURITY';

  EXECUTE 'DROP POLICY IF EXISTS "authenticated can read restaurant catalogue" ON public.restaurant_catalog';
  EXECUTE 'CREATE POLICY "authenticated can read restaurant catalogue" ON public.restaurant_catalog FOR SELECT TO authenticated USING (true)';
  EXECUTE 'DROP POLICY IF EXISTS "authenticated can add restaurant catalogue items" ON public.restaurant_catalog';
  EXECUTE 'CREATE POLICY "authenticated can add restaurant catalogue items" ON public.restaurant_catalog FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL)';
  EXECUTE 'DROP POLICY IF EXISTS "authenticated can update restaurant catalogue items" ON public.restaurant_catalog';
  EXECUTE 'CREATE POLICY "authenticated can update restaurant catalogue items" ON public.restaurant_catalog FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL)';

  EXECUTE 'DROP POLICY IF EXISTS "group members can read group places" ON public.collection_places';
  EXECUTE 'CREATE POLICY "group members can read group places" ON public.collection_places FOR SELECT TO authenticated USING (public.is_collection_member(collection_id))';
  EXECUTE 'DROP POLICY IF EXISTS "group members can add group places" ON public.collection_places';
  EXECUTE 'CREATE POLICY "group members can add group places" ON public.collection_places FOR INSERT TO authenticated WITH CHECK (public.is_collection_member(collection_id) AND added_by = auth.uid())';
  EXECUTE 'DROP POLICY IF EXISTS "group members can remove group places" ON public.collection_places';
  EXECUTE 'CREATE POLICY "group members can remove group places" ON public.collection_places FOR DELETE TO authenticated USING (public.is_collection_member(collection_id))';

  EXECUTE 'DROP POLICY IF EXISTS "group members can read shared place visits" ON public.place_visits';
  EXECUTE 'CREATE POLICY "group members can read shared place visits" ON public.place_visits FOR SELECT TO authenticated USING (public.is_restaurant_in_my_groups(restaurant_id))';
  EXECUTE 'DROP POLICY IF EXISTS "users can add their own shared visits" ON public.place_visits';
  EXECUTE 'CREATE POLICY "users can add their own shared visits" ON public.place_visits FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND public.is_restaurant_in_my_groups(restaurant_id))';
  EXECUTE 'DROP POLICY IF EXISTS "users can edit their own shared visits" ON public.place_visits';
  EXECUTE 'CREATE POLICY "users can edit their own shared visits" ON public.place_visits FOR UPDATE TO authenticated USING (user_id = auth.uid() AND public.is_restaurant_in_my_groups(restaurant_id)) WITH CHECK (user_id = auth.uid() AND public.is_restaurant_in_my_groups(restaurant_id))';
  EXECUTE 'DROP POLICY IF EXISTS "users can delete their own shared visits" ON public.place_visits';
  EXECUTE 'CREATE POLICY "users can delete their own shared visits" ON public.place_visits FOR DELETE TO authenticated USING (user_id = auth.uid() AND public.is_restaurant_in_my_groups(restaurant_id))';

  EXECUTE 'GRANT SELECT, INSERT, UPDATE ON public.restaurant_catalog TO authenticated';
  EXECUTE 'GRANT SELECT, INSERT, DELETE ON public.collection_places TO authenticated';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.place_visits TO authenticated';

  -- New groups inherit the current user's shared place set from their other groups.
  EXECUTE $function$
    CREATE OR REPLACE FUNCTION public.create_collection(p_name text, p_display_name text)
    RETURNS TABLE(collection_id uuid, invite_code text)
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, extensions
    AS $body$
    DECLARE
      v_collection_id uuid := gen_random_uuid();
      v_invite_code text;
      v_name text := coalesce(nullif(trim(p_name), ''), 'Наши Маки');
      v_display_name text := coalesce(nullif(trim(p_display_name), ''), 'Я');
    BEGIN
      IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Нужно войти в аккаунт';
      END IF;
      LOOP
        v_invite_code := upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8));
        EXIT WHEN NOT EXISTS (
          SELECT 1 FROM public.collections c WHERE c.invite_code = v_invite_code
        );
      END LOOP;

      INSERT INTO public.collections(id, name, invite_code, created_by)
      VALUES (v_collection_id, v_name, v_invite_code, auth.uid());

      INSERT INTO public.members(collection_id, user_id, display_name, role)
      VALUES (v_collection_id, auth.uid(), v_display_name, 'owner');

      INSERT INTO public.collection_places(collection_id, restaurant_id, added_by)
      SELECT v_collection_id, cp.restaurant_id, auth.uid()
      FROM public.collection_places cp
      JOIN public.members m ON m.collection_id = cp.collection_id
      WHERE m.user_id = auth.uid()
      GROUP BY cp.restaurant_id
      ON CONFLICT (collection_id, restaurant_id) DO NOTHING;

      RETURN QUERY SELECT v_collection_id, v_invite_code;
    END;
    $body$
  $function$;

  EXECUTE 'REVOKE ALL ON FUNCTION public.create_collection(text, text) FROM public';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.create_collection(text, text) TO authenticated';

  -- Remove the old hard limit of two members. Invitation codes still control joining.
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

      INSERT INTO public.members(collection_id, user_id, display_name, role)
      VALUES (v_collection_id, auth.uid(), v_display_name, 'member')
      ON CONFLICT (collection_id, user_id)
      DO UPDATE SET display_name = excluded.display_name;

      -- Bring the user's existing personal map into the group they just joined.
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

  BEGIN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.restaurant_catalog';
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.collection_places';
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.place_visits';
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;

  PERFORM pg_notify('pgrst', 'reload schema');
END
$migration$;
