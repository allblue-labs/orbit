-- O escopo de um contrato **já assinado** e ainda vigente, para reemitir o PDF
-- com a assinatura do contratante no próprio contrato. Só o link assinado mais
-- recente e não substituído do plano responde: o contrato que se imprime hoje
-- leva exatamente essa assinatura.
CREATE FUNCTION app_pmoc_signed_contract_scope(p_hash text)
RETURNS TABLE(organization_id uuid, business_unit_id uuid, plan_id uuid)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = pg_catalog, public AS $$
  SELECT l.organization_id, p.business_unit_id, p.id
  FROM public.pmoc_plan_signature_links l
  JOIN public.pmoc_plans p ON p.id = l.plan_id AND p.organization_id = l.organization_id
  WHERE p_hash ~ '^[0-9a-f]{64}$' AND l.token_hash = p_hash
    AND l.signed_at IS NOT NULL AND l.revoked_at IS NULL
    AND p.deleted_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.pmoc_plan_signature_links o
      WHERE o.plan_id = l.plan_id AND o.organization_id = l.organization_id
        AND o.id <> l.id AND o.signed_at IS NOT NULL AND o.revoked_at IS NULL
        AND o.signed_at > l.signed_at
    )
$$;
REVOKE ALL ON FUNCTION app_pmoc_signed_contract_scope(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_pmoc_signed_contract_scope(text) TO orbit_app;
