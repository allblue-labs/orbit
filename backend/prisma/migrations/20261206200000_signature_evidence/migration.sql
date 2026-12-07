-- Prova de origem das assinaturas do cliente: IP atestado pelo proxy,
-- navegador/app, aparelho e localização (quando permitida). Colunas novas e
-- opcionais; nenhuma linha existente é alterada.
ALTER TABLE "customer_acknowledgements" ADD COLUMN "signature_evidence" JSONB;
ALTER TABLE "pmoc_plan_signature_links" ADD COLUMN "signature_evidence" JSONB;
ALTER TABLE "quote_acceptance_links" ADD COLUMN "signature_evidence" JSONB;

-- O link público grava a assinatura por função SECURITY DEFINER; a prova de
-- origem entra logo depois, uma vez só, e apenas num link já assinado.
CREATE FUNCTION app_pmoc_signature_link_set_evidence(p_hash text, p_evidence jsonb)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_count integer;
BEGIN
  IF p_hash !~ '^[0-9a-f]{64}$' OR p_evidence IS NULL
     OR jsonb_typeof(p_evidence) <> 'object' OR pg_column_size(p_evidence) > 8192 THEN
    RETURN false;
  END IF;
  UPDATE public.pmoc_plan_signature_links
     SET signature_evidence = p_evidence
   WHERE token_hash = p_hash AND signed_at IS NOT NULL
     AND signature_evidence IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count > 0;
END $$;
REVOKE ALL ON FUNCTION app_pmoc_signature_link_set_evidence(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_pmoc_signature_link_set_evidence(text, jsonb) TO orbit_app;

-- O PDF do contrato assinado imprime a prova sob a assinatura.
CREATE FUNCTION app_pmoc_signature_evidence(p_hash text)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = pg_catalog, public AS $$
  SELECT l.signature_evidence FROM public.pmoc_plan_signature_links l
  WHERE p_hash ~ '^[0-9a-f]{64}$' AND l.token_hash = p_hash
    AND l.signed_at IS NOT NULL
$$;
REVOKE ALL ON FUNCTION app_pmoc_signature_evidence(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_pmoc_signature_evidence(text) TO orbit_app;
