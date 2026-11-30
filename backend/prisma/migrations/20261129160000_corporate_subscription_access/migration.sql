-- ADM-11 phase 2: subscriptions assigned by a corporate administrator (Nexus).
-- A courtesy/manual access period keeps the subscription ACTIVE without a
-- payment provider until ends_at, then the canonical projection expires it.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.subscription_access_grants (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  subscription_id uuid NOT NULL,
  kind varchar(20) NOT NULL CHECK (kind IN ('COURTESY', 'MANUAL_PAYMENT')),
  plan_code varchar(60) NOT NULL,
  billing_interval varchar(20) NOT NULL CHECK (billing_interval IN ('MONTHLY', 'SEMIANNUAL', 'ANNUAL')),
  catalog_version integer NOT NULL CHECK (catalog_version > 0),
  duration_unit varchar(10) NOT NULL CHECK (duration_unit IN ('DAYS', 'MONTHS')),
  duration integer NOT NULL CHECK (duration > 0),
  starts_at timestamptz(3) NOT NULL,
  ends_at timestamptz(3) NOT NULL,
  reason varchar(40) NOT NULL,
  technical_principal_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT subscription_access_grants_period CHECK (ends_at > starts_at),
  CONSTRAINT subscription_access_grants_subscription_fkey FOREIGN KEY (subscription_id, organization_id)
    REFERENCES public.organization_subscriptions(id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX subscription_access_grants_organization ON public.subscription_access_grants (organization_id, created_at);
CREATE INDEX subscription_access_grants_plan ON public.subscription_access_grants (plan_code);
ALTER TABLE public.subscription_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_access_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY subscription_access_grants_tenant_isolation ON public.subscription_access_grants
  USING (app_is_platform_admin() OR organization_id = app_current_organization_id())
  WITH CHECK (app_is_platform_admin() OR organization_id = app_current_organization_id());
GRANT SELECT, INSERT ON public.subscription_access_grants TO orbit_app;

ALTER TABLE public.organization_subscriptions ADD COLUMN access_grant_id uuid;
ALTER TABLE public.organization_subscriptions
  ADD CONSTRAINT organization_subscriptions_access_grant_fkey FOREIGN KEY (access_grant_id)
  REFERENCES public.subscription_access_grants(id) ON DELETE SET NULL NOT VALID;
-- A granted period is never provider-managed: the provider would otherwise renew it.
ALTER TABLE public.organization_subscriptions
  ADD CONSTRAINT organization_subscriptions_access_grant_local
  CHECK (access_grant_id IS NULL OR provider_subscription_id IS NULL) NOT VALID;

CREATE TABLE public.corporate_subscription_access_commands (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  technical_principal_id uuid NOT NULL,
  operation varchar(32) NOT NULL CHECK (operation IN ('GRANT_ACCESS', 'CHECKOUT_LINK')),
  key_hash char(64) NOT NULL,
  request_hash char(64) NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT corporate_subscription_access_command_key UNIQUE (organization_id, technical_principal_id, operation, key_hash)
);
ALTER TABLE public.corporate_subscription_access_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.corporate_subscription_access_commands FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.corporate_subscription_access_commands TO orbit_app;
-- The same principal setting the corporate commercial commands use.
CREATE POLICY corporate_subscription_access_read ON public.corporate_subscription_access_commands FOR SELECT
  USING (organization_id = public.app_current_organization_id()
    AND technical_principal_id = public.app_current_corporate_commercial_principal());
CREATE POLICY corporate_subscription_access_insert ON public.corporate_subscription_access_commands FOR INSERT
  WITH CHECK (organization_id = public.app_current_organization_id()
    AND technical_principal_id = public.app_current_corporate_commercial_principal());

-- Plan management must see grants when deciding whether a plan was ever used.
CREATE POLICY plan_reference_count_access_grants ON public.subscription_access_grants FOR SELECT
  USING (current_user <> session_user AND current_setting('app.plan_reference_count', true) = 'true');

CREATE OR REPLACE FUNCTION public.app_plan_reference_count(p_code text) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET app.plan_reference_count = 'true'
AS $$
  SELECT CASE WHEN public.app_plan_principal() IS NULL THEN NULL ELSE
    (SELECT count(*) FROM public.organization_subscriptions WHERE plan_code = p_code OR pending_plan_code = p_code)
    + (SELECT count(*) FROM public.billing_checkout_attempts WHERE plan_code = p_code)
    + (SELECT count(*) FROM public.billing_invoices WHERE plan_code_at_issue = p_code)
    + (SELECT count(*) FROM public.billing_promotions WHERE p_code = ANY (plan_codes))
    + (SELECT count(*) FROM public.billing_support_tickets WHERE target_plan_code = p_code)
    + (SELECT count(*) FROM public.organizations o JOIN public.plans p ON p.id = o.plan_id WHERE p.key = p_code)
    + (SELECT count(*) FROM public.platform_tenant_provisionings WHERE plan_code = p_code)
    + (SELECT count(*) FROM public.subscription_trial_grants WHERE plan_code = p_code)
    + (SELECT count(*) FROM public.subscription_access_grants WHERE plan_code = p_code)
  END
$$;
REVOKE ALL ON FUNCTION public.app_plan_reference_count(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_plan_reference_count(text) TO orbit_app;

COMMIT;
