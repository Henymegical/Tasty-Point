-- МЗС v17: account-wide display names and reliable profile-avatar map markers.
-- Run once after migrate-v16.sql. No group/place/visit data is deleted.

BEGIN;

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS display_name text;

-- Backfill each account's canonical name from its most recently joined group.
UPDATE public.user_profiles AS profile
SET display_name = COALESCE(
  NULLIF(BTRIM(profile.display_name), ''),
  NULLIF(BTRIM(auth_user.raw_user_meta_data->>'display_name'), ''),
  NULLIF((
    SELECT member.display_name
    FROM public.members AS member
    WHERE member.user_id = profile.user_id
    ORDER BY member.joined_at DESC NULLS LAST
    LIMIT 1
  ), ''),
  NULLIF(split_part(auth_user.email, '@', 1), '')
)
FROM auth.users AS auth_user
WHERE auth_user.id = profile.user_id
  AND NULLIF(BTRIM(profile.display_name), '') IS NULL;

-- New registrations store the account name from auth user metadata exactly once.
CREATE OR REPLACE FUNCTION public.mzs_create_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  INSERT INTO public.user_profiles (user_id, color_hex, display_name)
  VALUES (
    NEW.id,
    public.mzs_default_member_color(NEW.id),
    NULLIF(BTRIM(NEW.raw_user_meta_data->>'display_name'), '')
  )
  ON CONFLICT (user_id) DO UPDATE
  SET display_name = COALESCE(
    NULLIF(public.user_profiles.display_name, ''),
    EXCLUDED.display_name
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_auth_user_created_mzs_profile ON auth.users;
CREATE TRIGGER on_auth_user_created_mzs_profile
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.mzs_create_user_profile();

-- Update both the canonical profile and legacy group copies for old screens/RPCs.
CREATE OR REPLACE FUNCTION public.update_my_display_name(p_display_name text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_name text := btrim(regexp_replace(coalesce(p_display_name, ''), '\s+', ' ', 'g'));
  v_updated integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF v_name = '' THEN
    RAISE EXCEPTION 'Display name cannot be empty';
  END IF;
  IF char_length(v_name) > 24 THEN
    RAISE EXCEPTION 'Display name must be 24 characters or fewer';
  END IF;

  INSERT INTO public.user_profiles (user_id, display_name)
  VALUES (auth.uid(), v_name)
  ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name;

  UPDATE public.members
  SET display_name = v_name
  WHERE user_id = auth.uid();

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$function$;

REVOKE ALL ON FUNCTION public.update_my_display_name(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_my_display_name(text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
