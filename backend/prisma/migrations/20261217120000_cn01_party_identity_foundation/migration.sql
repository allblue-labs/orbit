-- ORBIT CN-01 — Party: identidade pública do Orbit Connect.
--
-- Party é independente de users/credentials (profissionais) e de
-- customer_portal_* (clientes de um tenant). Nenhuma tabela aqui tem
-- organization_id: o Party não pertence a inquilino algum, e nenhum usuário
-- profissional enxerga estas linhas (não existe política para INTERNAL_USER).
--
-- Escritas de sessão, conversão e eliminação passam por funções SECURITY
-- DEFINER estreitas, com search_path fixo, porque acontecem antes de existir
-- contexto (refresh) ou cruzam dois Partys (conversão visitante → conta).
-- Leituras e preferências do próprio Party usam RLS com app.party_id.

CREATE OR REPLACE FUNCTION app_current_party_id()
RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT NULLIF(current_setting('app.party_id', true), '')::uuid
$$;

CREATE TABLE "parties" (
  "id" UUID NOT NULL,
  "kind" VARCHAR(16) NOT NULL DEFAULT 'GUEST',
  "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  "display_name" VARCHAR(80),
  "merged_into_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deleted_at" TIMESTAMPTZ(3),
  CONSTRAINT "parties_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "parties_kind_check" CHECK ("kind" IN ('GUEST', 'ACCOUNT')),
  CONSTRAINT "parties_status_check" CHECK ("status" IN ('ACTIVE', 'MERGED', 'DELETED')),
  CONSTRAINT "parties_merge_shape_check" CHECK (("status" = 'MERGED') = ("merged_into_id" IS NOT NULL)),
  CONSTRAINT "parties_deleted_shape_check" CHECK (("status" = 'DELETED') = ("deleted_at" IS NOT NULL))
);
CREATE INDEX "parties_merged_into_id_idx" ON "parties"("merged_into_id");
ALTER TABLE "parties" ADD CONSTRAINT "parties_merged_into_id_fkey"
  FOREIGN KEY ("merged_into_id") REFERENCES "parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "party_accounts" (
  "party_id" UUID NOT NULL,
  "normalized_email" VARCHAR(320) NOT NULL,
  "email_verified_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "party_accounts_pkey" PRIMARY KEY ("party_id")
);
CREATE UNIQUE INDEX "party_accounts_normalized_email_key" ON "party_accounts"("normalized_email");
ALTER TABLE "party_accounts" ADD CONSTRAINT "party_accounts_party_id_fkey"
  FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "party_sessions" (
  "id" UUID NOT NULL,
  "party_id" UUID NOT NULL,
  "family_id" UUID NOT NULL,
  "refresh_token_hash" CHAR(64) NOT NULL,
  "previous_refresh_hash" CHAR(64),
  "previous_valid_until" TIMESTAMPTZ(3),
  "platform" VARCHAR(16) NOT NULL,
  "assurance" VARCHAR(16) NOT NULL,
  "attestation_provider" VARCHAR(24),
  "idle_expires_at" TIMESTAMPTZ(3) NOT NULL,
  "absolute_expires_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_used_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "upgraded_at" TIMESTAMPTZ(3),
  "revoked_at" TIMESTAMPTZ(3),
  "revoke_reason" VARCHAR(32),
  CONSTRAINT "party_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "party_sessions_platform_check" CHECK ("platform" IN ('ANDROID', 'IOS')),
  CONSTRAINT "party_sessions_assurance_check" CHECK ("assurance" IN ('LOW', 'ATTESTED')),
  CONSTRAINT "party_sessions_attestation_check" CHECK (
    ("assurance" = 'ATTESTED') = ("attestation_provider" IS NOT NULL)
    AND ("attestation_provider" IS NULL OR "attestation_provider" IN ('PLAY_INTEGRITY', 'APP_ATTEST'))
  ),
  CONSTRAINT "party_sessions_hash_check" CHECK ("refresh_token_hash" ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX "party_sessions_refresh_token_hash_key" ON "party_sessions"("refresh_token_hash");
CREATE INDEX "party_sessions_previous_refresh_hash_idx" ON "party_sessions"("previous_refresh_hash");
CREATE INDEX "party_sessions_party_id_idx" ON "party_sessions"("party_id");
CREATE INDEX "party_sessions_family_id_idx" ON "party_sessions"("family_id");
ALTER TABLE "party_sessions" ADD CONSTRAINT "party_sessions_party_id_fkey"
  FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Desafios de uso único: nonce de atestação (sem Party) e código de e-mail.
CREATE TABLE "party_challenges" (
  "id" UUID NOT NULL,
  "purpose" VARCHAR(24) NOT NULL,
  "party_id" UUID,
  "secret_hash" CHAR(64) NOT NULL,
  "normalized_email" VARCHAR(320),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "consumed_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "party_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "party_challenges_purpose_check" CHECK ("purpose" IN ('ATTESTATION', 'ACCOUNT_EMAIL')),
  CONSTRAINT "party_challenges_shape_check" CHECK (
    ("purpose" = 'ATTESTATION' AND "party_id" IS NULL AND "normalized_email" IS NULL)
    OR ("purpose" = 'ACCOUNT_EMAIL' AND "party_id" IS NOT NULL AND "normalized_email" IS NOT NULL)
  ),
  CONSTRAINT "party_challenges_hash_check" CHECK ("secret_hash" ~ '^[0-9a-f]{64}$')
);
CREATE INDEX "party_challenges_party_id_idx" ON "party_challenges"("party_id");
CREATE INDEX "party_challenges_expires_at_idx" ON "party_challenges"("expires_at");
ALTER TABLE "party_challenges" ADD CONSTRAINT "party_challenges_party_id_fkey"
  FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Resultado de cada conversão, por desafio: é a chave de idempotência.
CREATE TABLE "party_account_conversions" (
  "challenge_id" UUID NOT NULL,
  "source_party_id" UUID NOT NULL,
  "target_party_id" UUID NOT NULL,
  "outcome" VARCHAR(16) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "party_account_conversions_pkey" PRIMARY KEY ("challenge_id"),
  CONSTRAINT "party_account_conversions_outcome_check" CHECK ("outcome" IN ('ATTACHED', 'MERGED', 'SIGNED_IN'))
);
CREATE INDEX "party_account_conversions_source_party_id_idx" ON "party_account_conversions"("source_party_id");
CREATE INDEX "party_account_conversions_target_party_id_idx" ON "party_account_conversions"("target_party_id");
ALTER TABLE "party_account_conversions" ADD CONSTRAINT "party_account_conversions_challenge_id_fkey"
  FOREIGN KEY ("challenge_id") REFERENCES "party_challenges"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "party_consents" (
  "id" UUID NOT NULL,
  "party_id" UUID NOT NULL,
  "document" VARCHAR(16) NOT NULL,
  "version" VARCHAR(32) NOT NULL,
  "accepted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "party_consents_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "party_consents_document_check" CHECK ("document" IN ('TERMS', 'PRIVACY'))
);
CREATE UNIQUE INDEX "party_consents_party_id_document_version_key" ON "party_consents"("party_id", "document", "version");
ALTER TABLE "party_consents" ADD CONSTRAINT "party_consents_party_id_fkey"
  FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Trilha pseudônima: só o id do Party, a ação e metadados sem PII.
CREATE TABLE "party_audit_events" (
  "id" UUID NOT NULL,
  "party_id" UUID NOT NULL,
  "action" VARCHAR(48) NOT NULL,
  "details" JSONB NOT NULL DEFAULT '{}',
  "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "party_audit_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "party_audit_events_party_id_occurred_at_idx" ON "party_audit_events"("party_id", "occurred_at");

CREATE TABLE "connect_party_preferences" (
  "party_id" UUID NOT NULL,
  "map_theme" VARCHAR(8) NOT NULL DEFAULT 'SYSTEM',
  "home_area_code" VARCHAR(32),
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "connect_party_preferences_pkey" PRIMARY KEY ("party_id"),
  CONSTRAINT "connect_party_preferences_theme_check" CHECK ("map_theme" IN ('SYSTEM', 'LIGHT', 'DARK')),
  CONSTRAINT "connect_party_preferences_area_check" CHECK ("home_area_code" IS NULL OR "home_area_code" ~ '^[a-z0-9-]{2,32}$')
);
ALTER TABLE "connect_party_preferences" ADD CONSTRAINT "connect_party_preferences_party_id_fkey"
  FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "parties" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "parties" FORCE ROW LEVEL SECURITY;
ALTER TABLE "party_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "party_accounts" FORCE ROW LEVEL SECURITY;
ALTER TABLE "party_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "party_sessions" FORCE ROW LEVEL SECURITY;
ALTER TABLE "party_challenges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "party_challenges" FORCE ROW LEVEL SECURITY;
ALTER TABLE "party_account_conversions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "party_account_conversions" FORCE ROW LEVEL SECURITY;
ALTER TABLE "party_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "party_consents" FORCE ROW LEVEL SECURITY;
ALTER TABLE "party_audit_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "party_audit_events" FORCE ROW LEVEL SECURITY;
ALTER TABLE "connect_party_preferences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "connect_party_preferences" FORCE ROW LEVEL SECURITY;

-- O próprio Party, e só ele. Nenhuma política para INTERNAL_USER,
-- CUSTOMER_PORTAL ou ANONYMOUS: sem contexto de Party, zero linhas.
CREATE POLICY "parties_self_read" ON "parties" FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND "id" = app_current_party_id()
);
CREATE POLICY "party_accounts_self_read" ON "party_accounts" FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND "party_id" = app_current_party_id()
);
CREATE POLICY "party_sessions_self_read" ON "party_sessions" FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND "party_id" = app_current_party_id()
);
CREATE POLICY "party_consents_self_read" ON "party_consents" FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND "party_id" = app_current_party_id()
);
CREATE POLICY "connect_party_preferences_self" ON "connect_party_preferences" FOR ALL USING (
  app_current_actor_type() = 'PARTY' AND "party_id" = app_current_party_id()
) WITH CHECK (
  app_current_actor_type() = 'PARTY' AND "party_id" = app_current_party_id()
);
-- party_challenges, party_account_conversions e party_audit_events: nenhuma
-- política. Só as funções abaixo leem ou escrevem; o runtime falha fechado.

CREATE OR REPLACE FUNCTION app_party_create_attestation_challenge(
  p_id uuid, p_nonce_hash text, p_expires_at timestamptz
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO party_challenges (id, purpose, secret_hash, expires_at)
  VALUES (p_id, 'ATTESTATION', p_nonce_hash, p_expires_at);
END;
$$;

-- Consome o nonce uma única vez. Devolve false se expirado, usado ou diferente.
CREATE OR REPLACE FUNCTION app_party_consume_attestation_challenge(
  p_id uuid, p_nonce_hash text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE party_challenges SET consumed_at = clock_timestamp()
   WHERE id = p_id AND purpose = 'ATTESTATION' AND secret_hash = p_nonce_hash
     AND consumed_at IS NULL AND expires_at > clock_timestamp();
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION app_party_create_guest(
  p_party_id uuid, p_session_id uuid, p_family_id uuid, p_refresh_hash text,
  p_platform text, p_assurance text, p_attestation_provider text,
  p_idle_expires_at timestamptz, p_absolute_expires_at timestamptz, p_audit_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO parties (id) VALUES (p_party_id);
  INSERT INTO party_sessions (id, party_id, family_id, refresh_token_hash, platform,
    assurance, attestation_provider, idle_expires_at, absolute_expires_at)
  VALUES (p_session_id, p_party_id, p_family_id, p_refresh_hash, p_platform,
    p_assurance, p_attestation_provider, p_idle_expires_at, p_absolute_expires_at);
  INSERT INTO party_audit_events (id, party_id, action, details)
  VALUES (p_audit_id, p_party_id, 'GUEST_SESSION_CREATED',
    jsonb_build_object('platform', p_platform, 'assurance', p_assurance));
END;
$$;

-- Acha a sessão pelo refresh atual ou pelo anterior (para a janela de graça e
-- para detectar reuso). Não filtra revogação: quem chama decide.
CREATE OR REPLACE FUNCTION app_party_find_refresh(p_refresh_hash text)
RETURNS TABLE(
  "sessionId" uuid, "partyId" uuid, "familyId" uuid, "matched" text,
  "previousValidUntil" timestamptz, "revokedAt" timestamptz,
  "idleExpiresAt" timestamptz, "absoluteExpiresAt" timestamptz,
  "assurance" text, "partyKind" text, "partyStatus" text
) LANGUAGE sql SECURITY DEFINER STABLE SET search_path = pg_catalog, public AS $$
  SELECT s.id, s.party_id, s.family_id,
    CASE WHEN s.refresh_token_hash = p_refresh_hash THEN 'CURRENT' ELSE 'PREVIOUS' END,
    s.previous_valid_until, s.revoked_at, s.idle_expires_at, s.absolute_expires_at,
    s.assurance::text, p.kind::text, p.status::text
  FROM party_sessions s JOIN parties p ON p.id = s.party_id
  WHERE s.refresh_token_hash = p_refresh_hash OR s.previous_refresh_hash = p_refresh_hash
  ORDER BY (s.refresh_token_hash = p_refresh_hash) DESC
  LIMIT 1
$$;

-- Rotação atômica. Aceita o refresh atual ou, dentro da janela de graça, o
-- anterior (resposta perdida na rede). Fora disso, nada muda e retorna false.
CREATE OR REPLACE FUNCTION app_party_rotate_session(
  p_session_id uuid, p_presented_hash text, p_next_hash text,
  p_idle_expires_at timestamptz, p_grace_seconds integer
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_now timestamptz := clock_timestamp();
BEGIN
  UPDATE party_sessions SET
    previous_refresh_hash = CASE WHEN refresh_token_hash = p_presented_hash
      THEN refresh_token_hash ELSE previous_refresh_hash END,
    previous_valid_until = CASE WHEN refresh_token_hash = p_presented_hash
      THEN v_now + make_interval(secs => p_grace_seconds) ELSE previous_valid_until END,
    refresh_token_hash = p_next_hash,
    idle_expires_at = LEAST(p_idle_expires_at, absolute_expires_at),
    last_used_at = v_now
  WHERE id = p_session_id AND revoked_at IS NULL
    AND idle_expires_at > v_now AND absolute_expires_at > v_now
    AND (refresh_token_hash = p_presented_hash
      OR (previous_refresh_hash = p_presented_hash AND previous_valid_until >= v_now))
    AND EXISTS (SELECT 1 FROM parties p WHERE p.id = party_sessions.party_id AND p.status = 'ACTIVE');
  RETURN FOUND;
END;
$$;

-- Reuso de refresh fora da graça: a família inteira cai.
CREATE OR REPLACE FUNCTION app_party_revoke_family(
  p_family_id uuid, p_reason text, p_audit_id uuid
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_count integer; v_party uuid;
BEGIN
  UPDATE party_sessions SET revoked_at = clock_timestamp(), revoke_reason = p_reason
   WHERE family_id = p_family_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  SELECT party_id INTO v_party FROM party_sessions WHERE family_id = p_family_id LIMIT 1;
  IF v_count > 0 AND v_party IS NOT NULL THEN
    INSERT INTO party_audit_events (id, party_id, action, details)
    VALUES (p_audit_id, v_party, 'SESSION_FAMILY_REVOKED', jsonb_build_object('reason', p_reason));
  END IF;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION app_party_resolve_session(p_session_id uuid, p_party_id uuid)
RETURNS TABLE("sessionId" uuid, "partyId" uuid, "partyKind" text, "assurance" text)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = pg_catalog, public AS $$
  SELECT s.id, p.id, p.kind::text, s.assurance::text
  FROM party_sessions s JOIN parties p ON p.id = s.party_id
  WHERE s.id = p_session_id AND s.party_id = p_party_id AND s.revoked_at IS NULL
    AND s.idle_expires_at > clock_timestamp() AND s.absolute_expires_at > clock_timestamp()
    AND p.status = 'ACTIVE'
$$;

CREATE OR REPLACE FUNCTION app_party_revoke_session(p_session_id uuid, p_party_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE party_sessions SET revoked_at = clock_timestamp(), revoke_reason = 'LOGOUT'
   WHERE id = p_session_id AND party_id = p_party_id AND revoked_at IS NULL;
  RETURN FOUND;
END;
$$;

-- Um desafio de e-mail aberto por Party: o novo substitui o anterior.
CREATE OR REPLACE FUNCTION app_party_create_account_challenge(
  p_id uuid, p_party_id uuid, p_normalized_email text, p_code_hash text,
  p_expires_at timestamptz
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_kind text; v_email text;
BEGIN
  SELECT p.kind, a.normalized_email INTO v_kind, v_email
    FROM parties p LEFT JOIN party_accounts a ON a.party_id = p.id
   WHERE p.id = p_party_id AND p.status = 'ACTIVE';
  IF NOT FOUND THEN RETURN false; END IF;
  -- Uma conta não troca de e-mail nem absorve outra conta por aqui.
  IF v_kind = 'ACCOUNT' AND v_email IS DISTINCT FROM p_normalized_email THEN RETURN false; END IF;
  DELETE FROM party_challenges
   WHERE party_id = p_party_id AND purpose = 'ACCOUNT_EMAIL' AND consumed_at IS NULL;
  INSERT INTO party_challenges (id, purpose, party_id, secret_hash, normalized_email, expires_at)
  VALUES (p_id, 'ACCOUNT_EMAIL', p_party_id, p_code_hash, p_normalized_email, p_expires_at);
  RETURN true;
END;
$$;

-- Conversão visitante → conta. Uma transação; idempotente por desafio.
--   ATTACHED  : e-mail sem conta; o próprio Party vira conta.
--   MERGED    : e-mail já é de outra conta; o visitante é absorvido e as
--               sessões dele passam a apontar para a conta (o refresh do
--               aparelho continua valendo, então repetir a chamada é seguro).
--   SIGNED_IN : o Party já é a conta deste e-mail.
-- Retorno 'INVALID' / 'EXPIRED' não altera nada além do contador de tentativas.
CREATE OR REPLACE FUNCTION app_party_complete_account(
  p_challenge_id uuid, p_party_id uuid, p_code_hash text,
  p_terms_version text, p_privacy_version text, p_max_attempts integer,
  p_account_absolute_expires_at timestamptz, p_audit_id uuid
) RETURNS TABLE("outcome" text, "targetPartyId" uuid, "replayed" boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_challenge party_challenges%ROWTYPE;
  v_conversion party_account_conversions%ROWTYPE;
  v_party parties%ROWTYPE;
  v_target uuid;
  v_outcome text;
BEGIN
  SELECT * INTO v_challenge FROM party_challenges
   WHERE id = p_challenge_id AND purpose = 'ACCOUNT_EMAIL' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, false; RETURN;
  END IF;

  IF v_challenge.consumed_at IS NOT NULL THEN
    SELECT * INTO v_conversion FROM party_account_conversions WHERE challenge_id = p_challenge_id;
    IF FOUND AND v_challenge.secret_hash = p_code_hash
       AND p_party_id IN (v_conversion.source_party_id, v_conversion.target_party_id) THEN
      RETURN QUERY SELECT v_conversion.outcome::text, v_conversion.target_party_id, true; RETURN;
    END IF;
    RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, false; RETURN;
  END IF;

  IF v_challenge.party_id <> p_party_id THEN
    RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, false; RETURN;
  END IF;
  IF v_challenge.expires_at <= clock_timestamp() OR v_challenge.attempts >= p_max_attempts THEN
    RETURN QUERY SELECT 'EXPIRED'::text, NULL::uuid, false; RETURN;
  END IF;
  IF v_challenge.secret_hash <> p_code_hash THEN
    UPDATE party_challenges SET attempts = attempts + 1 WHERE id = p_challenge_id;
    RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, false; RETURN;
  END IF;

  SELECT * INTO v_party FROM parties WHERE id = p_party_id AND status = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, false; RETURN;
  END IF;

  -- Serializa conversões concorrentes para o mesmo e-mail.
  PERFORM pg_advisory_xact_lock(hashtext('party-account:' || v_challenge.normalized_email));
  SELECT a.party_id INTO v_target FROM party_accounts a
    JOIN parties p ON p.id = a.party_id AND p.status = 'ACTIVE'
   WHERE a.normalized_email = v_challenge.normalized_email FOR UPDATE OF a;

  IF v_target IS NULL THEN
    IF v_party.kind <> 'GUEST' THEN
      RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, false; RETURN;
    END IF;
    INSERT INTO party_accounts (party_id, normalized_email, email_verified_at)
    VALUES (p_party_id, v_challenge.normalized_email, clock_timestamp());
    UPDATE parties SET kind = 'ACCOUNT', updated_at = clock_timestamp() WHERE id = p_party_id;
    v_target := p_party_id;
    v_outcome := 'ATTACHED';
  ELSIF v_target = p_party_id THEN
    v_outcome := 'SIGNED_IN';
  ELSE
    IF v_party.kind <> 'GUEST' THEN
      RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, false; RETURN;
    END IF;
    PERFORM 1 FROM parties WHERE id = v_target FOR UPDATE;
    INSERT INTO connect_party_preferences (party_id, map_theme, home_area_code, updated_at)
      SELECT v_target, map_theme, home_area_code, clock_timestamp()
        FROM connect_party_preferences WHERE party_id = p_party_id
      ON CONFLICT (party_id) DO NOTHING;
    DELETE FROM connect_party_preferences WHERE party_id = p_party_id;
    UPDATE party_sessions SET party_id = v_target, upgraded_at = clock_timestamp()
     WHERE party_id = p_party_id AND revoked_at IS NULL;
    UPDATE parties SET status = 'MERGED', merged_into_id = v_target, updated_at = clock_timestamp()
     WHERE id = p_party_id;
    v_outcome := 'MERGED';
  END IF;

  UPDATE party_challenges SET consumed_at = clock_timestamp() WHERE id = p_challenge_id;
  UPDATE party_sessions SET
    absolute_expires_at = GREATEST(absolute_expires_at, p_account_absolute_expires_at),
    upgraded_at = COALESCE(upgraded_at, clock_timestamp())
   WHERE party_id = v_target AND revoked_at IS NULL;
  INSERT INTO party_consents (id, party_id, document, version)
  VALUES (gen_random_uuid(), v_target, 'TERMS', p_terms_version),
         (gen_random_uuid(), v_target, 'PRIVACY', p_privacy_version)
  ON CONFLICT (party_id, document, version) DO NOTHING;
  INSERT INTO party_account_conversions (challenge_id, source_party_id, target_party_id, outcome)
  VALUES (p_challenge_id, p_party_id, v_target, v_outcome);
  INSERT INTO party_audit_events (id, party_id, action, details)
  VALUES (p_audit_id, v_target, 'ACCOUNT_' || v_outcome,
    jsonb_build_object('sourcePartyId', p_party_id));
  RETURN QUERY SELECT v_outcome, v_target, false;
END;
$$;

-- Eliminação a pedido do titular. Remove PII, sessões, desafios, consentimentos
-- e preferências do Party e dos visitantes que ele absorveu. Fica um registro
-- sem dados pessoais (status DELETED) e o evento de auditoria pseudônimo.
CREATE OR REPLACE FUNCTION app_party_erase(p_party_id uuid, p_audit_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_ids uuid[];
BEGIN
  PERFORM 1 FROM parties WHERE id = p_party_id AND status = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT array_agg(id) INTO v_ids FROM parties WHERE id = p_party_id OR merged_into_id = p_party_id;
  DELETE FROM party_account_conversions
   WHERE source_party_id = ANY(v_ids) OR target_party_id = ANY(v_ids);
  DELETE FROM party_challenges WHERE party_id = ANY(v_ids);
  DELETE FROM party_sessions WHERE party_id = ANY(v_ids);
  DELETE FROM party_consents WHERE party_id = ANY(v_ids);
  DELETE FROM connect_party_preferences WHERE party_id = ANY(v_ids);
  DELETE FROM party_accounts WHERE party_id = ANY(v_ids);
  UPDATE parties SET status = 'DELETED', kind = 'GUEST', display_name = NULL,
    merged_into_id = NULL, deleted_at = clock_timestamp(), updated_at = clock_timestamp()
   WHERE id = ANY(v_ids);
  INSERT INTO party_audit_events (id, party_id, action, details)
  VALUES (p_audit_id, p_party_id, 'PARTY_ERASED',
    jsonb_build_object('absorbedParties', COALESCE(array_length(v_ids, 1), 1) - 1));
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION app_party_create_attestation_challenge(uuid,text,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_party_consume_attestation_challenge(uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_party_create_guest(uuid,uuid,uuid,text,text,text,text,timestamptz,timestamptz,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_party_find_refresh(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_party_rotate_session(uuid,text,text,timestamptz,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_party_revoke_family(uuid,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_party_resolve_session(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_party_revoke_session(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_party_create_account_challenge(uuid,uuid,text,text,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_party_complete_account(uuid,uuid,text,text,text,integer,timestamptz,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_party_erase(uuid,uuid) FROM PUBLIC;
