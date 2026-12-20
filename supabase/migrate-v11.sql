-- МЗС v11: stable identity colors for accounts and average colors for groups.
-- Run once after migrate-v10.sql. Existing data and avatar objects are preserved.

BEGIN;

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS color_hex text;

CREATE OR REPLACE FUNCTION public.mzs_default_member_color(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $function$
DECLARE
  palette text[] := ARRAY[
    '#E59A7A', '#73B5A5', '#8EA3E3', '#B48BCB', '#D6AF62',
    '#69AFC7', '#D786A0', '#9EB96F', '#C18D79', '#8299AA'
  ];
  palette_index integer;
BEGIN
  palette_index := mod(hashtext(p_user_id::text)::bigint + 2147483648, array_length(palette, 1))::integer + 1;
  RETURN palette[palette_index];
END;
$function$;

-- Give every existing account a stable color, without changing colors already set.
INSERT INTO public.user_profiles (user_id, color_hex)
SELECT id, public.mzs_default_member_color(id)
FROM auth.users
ON CONFLICT (user_id) DO UPDATE
SET color_hex = COALESCE(public.user_profiles.color_hex, EXCLUDED.color_hex);

CREATE OR REPLACE FUNCTION public.mzs_create_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  INSERT INTO public.user_profiles (user_id, color_hex)
  VALUES (NEW.id, public.mzs_default_member_color(NEW.id))
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.mzs_create_user_profile() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mzs_default_member_color(uuid) FROM PUBLIC;

DROP TRIGGER IF EXISTS on_auth_user_created_mzs_profile ON auth.users;
CREATE TRIGGER on_auth_user_created_mzs_profile
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.mzs_create_user_profile();

NOTIFY pgrst, 'reload schema';

COMMIT;
