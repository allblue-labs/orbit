BEGIN;
SET LOCAL lock_timeout = '5s';

-- ADM-11 phase 1: the Nexus manages the public commercial catalog through the
-- corporate API. Archived offers leave the catalog but stay resolvable for the
-- subscriptions that already reference them.
ALTER TABLE public.plans ADD COLUMN archived_at timestamptz(3);
ALTER TABLE public.plans ADD CONSTRAINT plans_archived_inactive CHECK (archived_at IS NULL OR is_active = false) NOT VALID;

CREATE TABLE public.corporate_plan_commands (
  id uuid PRIMARY KEY,
  technical_principal_id uuid NOT NULL,
  plan_code varchar(40) NOT NULL,
  operation varchar(12) NOT NULL CHECK (operation IN ('CREATE','UPDATE','ACTIVATE','DEACTIVATE','ARCHIVE','DELETE')),
  key_hash char(64) NOT NULL,
  request_hash char(64) NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT corporate_plan_command_key UNIQUE (technical_principal_id, operation, key_hash)
);
CREATE INDEX corporate_plan_commands_plan ON public.corporate_plan_commands(plan_code, created_at, id);

ALTER TABLE public.corporate_plan_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.corporate_plan_commands FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.corporate_plan_commands TO orbit_app;

CREATE FUNCTION public.app_plan_principal() RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(current_setting('app.corporate_plan_principal', true), '')::uuid
$$;
GRANT EXECUTE ON FUNCTION public.app_plan_principal() TO orbit_app;

CREATE POLICY corporate_plan_receipt_scope ON public.corporate_plan_commands FOR ALL
  USING (technical_principal_id = public.app_plan_principal())
  WITH CHECK (technical_principal_id = public.app_plan_principal());
-- Only the public catalog: private (tenant) offers stay with the platform administration.
CREATE POLICY corporate_plans_manage ON public.plans FOR ALL
  USING (public.app_plan_principal() IS NOT NULL AND catalog_tenant_id IS NULL)
  WITH CHECK (public.app_plan_principal() IS NOT NULL AND catalog_tenant_id IS NULL);
CREATE POLICY corporate_plan_prices_manage ON public.plan_stripe_prices FOR ALL
  USING (public.app_plan_principal() IS NOT NULL)
  WITH CHECK (public.app_plan_principal() IS NOT NULL);
CREATE POLICY corporate_plan_audit ON public.audit_logs FOR INSERT
  WITH CHECK (organization_id IS NULL AND business_unit_id IS NULL AND user_id IS NULL
    AND entity_type = 'PLAN'
    AND action IN ('CORPORATE_PLAN_READ','CORPORATE_PLAN_ATTEMPT','CORPORATE_PLAN_RESULT')
    AND metadata->>'technicalPrincipalId' = public.app_plan_principal()::text);

-- Deletion is allowed only for an offer nothing references. The definer reads
-- the referencing tables under a narrow transaction setting and returns only
-- a count; the application role cannot read those rows through it.
CREATE POLICY plan_reference_count_subscriptions ON public.organization_subscriptions FOR SELECT
  USING (current_user <> session_user AND current_setting('app.plan_reference_count', true) = 'true');
CREATE POLICY plan_reference_count_checkouts ON public.billing_checkout_attempts FOR SELECT
  USING (current_user <> session_user AND current_setting('app.plan_reference_count', true) = 'true');
CREATE POLICY plan_reference_count_invoices ON public.billing_invoices FOR SELECT
  USING (current_user <> session_user AND current_setting('app.plan_reference_count', true) = 'true');
CREATE POLICY plan_reference_count_promotions ON public.billing_promotions FOR SELECT
  USING (current_user <> session_user AND current_setting('app.plan_reference_count', true) = 'true');
CREATE POLICY plan_reference_count_tickets ON public.billing_support_tickets FOR SELECT
  USING (current_user <> session_user AND current_setting('app.plan_reference_count', true) = 'true');
CREATE POLICY plan_reference_count_organizations ON public.organizations FOR SELECT
  USING (current_user <> session_user AND current_setting('app.plan_reference_count', true) = 'true');
CREATE POLICY plan_reference_count_provisionings ON public.platform_tenant_provisionings FOR SELECT
  USING (current_user <> session_user AND current_setting('app.plan_reference_count', true) = 'true');
CREATE POLICY plan_reference_count_trials ON public.subscription_trial_grants FOR SELECT
  USING (current_user <> session_user AND current_setting('app.plan_reference_count', true) = 'true');
CREATE POLICY plan_reference_count_plans ON public.plans FOR SELECT
  USING (current_user <> session_user AND current_setting('app.plan_reference_count', true) = 'true');

CREATE FUNCTION public.app_plan_reference_count(p_code text) RETURNS bigint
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
  END
$$;
REVOKE ALL ON FUNCTION public.app_plan_reference_count(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_plan_reference_count(text) TO orbit_app;

COMMIT;
