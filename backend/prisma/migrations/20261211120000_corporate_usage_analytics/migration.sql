BEGIN;
SET LOCAL lock_timeout = '5s';

-- Leitura agregada de uso e consumo por organização, para o Nexus.
-- Só vale dentro da transação auditada de CorporateUsageAnalyticsService:
-- principal técnico definido, nenhuma organização no contexto e a operação
-- USAGE. Fora disso nenhuma destas políticas concede linha alguma.
CREATE FUNCTION public.app_corporate_usage_scope()
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(current_setting('app.corporate_analytics_principal', true), '')::uuid IS NOT NULL
    AND public.app_current_organization_id() IS NULL
    AND current_setting('app.corporate_analytics_operation', true) = 'USAGE'
$$;
REVOKE ALL ON FUNCTION public.app_corporate_usage_scope() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_corporate_usage_scope() TO orbit_app;

CREATE POLICY corporate_usage_organizations ON public.organizations FOR SELECT TO orbit_app
  USING (public.app_corporate_usage_scope());
CREATE POLICY corporate_usage_subscriptions ON public.organization_subscriptions FOR SELECT TO orbit_app
  USING (public.app_corporate_usage_scope());
CREATE POLICY corporate_usage_events ON public.plan_usage_events FOR SELECT TO orbit_app
  USING (public.app_corporate_usage_scope());
CREATE POLICY corporate_usage_memberships ON public.organization_memberships FOR SELECT TO orbit_app
  USING (public.app_corporate_usage_scope());
CREATE POLICY corporate_usage_users ON public.users FOR SELECT TO orbit_app
  USING (public.app_corporate_usage_scope());
CREATE POLICY corporate_usage_profiles ON public.professional_profiles FOR SELECT TO orbit_app
  USING (public.app_corporate_usage_scope());
CREATE POLICY corporate_usage_customers ON public.customers FOR SELECT TO orbit_app
  USING (public.app_corporate_usage_scope());
CREATE POLICY corporate_usage_assets ON public.assets FOR SELECT TO orbit_app
  USING (public.app_corporate_usage_scope());
CREATE POLICY corporate_usage_operations ON public.operations FOR SELECT TO orbit_app
  USING (public.app_corporate_usage_scope());
CREATE POLICY corporate_usage_auxiliaries ON public.operation_auxiliary_technicians FOR SELECT TO orbit_app
  USING (public.app_corporate_usage_scope());

CREATE POLICY corporate_usage_audit ON public.audit_logs FOR INSERT TO orbit_app
  WITH CHECK (organization_id IS NULL AND business_unit_id IS NULL AND user_id IS NULL
    AND entity_type = 'SAAS_ANALYTICS' AND action = 'CORPORATE_ANALYTICS_READ'
    AND metadata->>'technicalPrincipalId' = nullif(current_setting('app.corporate_analytics_principal', true), '')::uuid::text
    AND metadata->>'operation' = 'USAGE'
    AND metadata->>'outcome' = 'CONFIRMED'
    AND public.app_corporate_usage_scope());

-- Volume do mês civil: o índice existente é por janela ancorada na assinatura.
CREATE INDEX plan_usage_events_analytics_occurred
  ON public.plan_usage_events (occurred_at, organization_id, resource);

COMMIT;
