BEGIN;

-- A comparison key only: never rewrite contact addresses or login names.
CREATE FUNCTION public.app_registration_email_key(p_email text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, pg_temp AS $$
  WITH address AS (
    SELECT split_part(split_part(lower(btrim(p_email)), '@', 1), '+', 1) AS mailbox,
           split_part(lower(btrim(p_email)), '@', 2) AS domain
  )
  SELECT CASE WHEN domain IN ('gmail.com', 'googlemail.com')
    THEN replace(mailbox, '.', '') || '@gmail.com'
    ELSE mailbox || '@' || domain END
  FROM address;
$$;

-- Non-unique deliberately: existing aliases are grandfathered, not merged.
CREATE INDEX users_registration_email_key_idx
  ON public.users (public.app_registration_email_key(normalized_email));

CREATE FUNCTION public.app_registration_email_available(p_email text)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE canonical text := public.app_registration_email_key(p_email);
BEGIN
  -- Under READ COMMITTED, the lookup sees a competing signup after its lock is released.
  PERFORM pg_advisory_xact_lock(hashtextextended('orbit:signup-email:' || canonical, 0));
  RETURN NOT EXISTS (
    SELECT 1 FROM public.users AS u
    WHERE public.app_registration_email_key(u.normalized_email) = canonical
  );
END;
$$;

ALTER FUNCTION public.app_registration_email_available(text) OWNER TO orbit_identity_definer;
-- The pure key function is also used by index maintenance for existing writers.
REVOKE ALL ON FUNCTION public.app_registration_email_available(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_registration_email_available(text) TO orbit_app;

COMMIT;
