-- CN-03 — Solicitações de serviço do Orbit Connect.
--
-- Uma solicitação é um pedido de um consumidor (Party) a empresas HVAC-R.
-- Não é orçamento, contratação nem ordem de serviço: nenhuma tabela do ERP
-- é tocada aqui, e nenhum estado de proposta, aceite ou execução existe.
--
-- Zonas, nunca misturadas:
--   * do consumidor (RLS por app.party_id): connect_requests,
--     connect_request_sites (ponto marcado, NUNCA lido por empresa) e
--     connect_request_attachments;
--   * compartilhada com a empresa destinatária (RLS por organização +
--     unidade): connect_request_recipients, a linha da solicitação e os
--     anexos enquanto o destinatário está ativo, e os eventos que levam a
--     organização dela;
--   * só funções: connect_request_outbox (avisos às empresas) e
--     connect_storage_tombstones (objetos a remover do storage).
--
-- Escritas que cruzam o consumidor e a empresa (enviar, cancelar, encerrar,
-- expirar) passam por funções SECURITY DEFINER do papel orbit_connect_definer
-- (NOBYPASSRLS), que revalidam tudo ao vivo e gravam histórico e aviso na
-- mesma transação.

CREATE SEQUENCE connect_request_code_seq AS bigint MINVALUE 1 START 1;

-- Protocolo estável e legível: CN-AAAA-NNNNNN.
CREATE OR REPLACE FUNCTION app_connect_request_code() RETURNS varchar
LANGUAGE sql VOLATILE SET search_path = pg_catalog, public AS $$
  SELECT 'CN-' || to_char(statement_timestamp() AT TIME ZONE 'America/Sao_Paulo', 'YYYY') || '-' ||
         lpad(nextval('public.connect_request_code_seq')::text, 6, '0')
$$;

CREATE TABLE connect_requests (
  id uuid PRIMARY KEY,
  party_id uuid NOT NULL REFERENCES parties(id) ON DELETE RESTRICT,
  code varchar(20) NOT NULL DEFAULT app_connect_request_code(),
  mode varchar(16) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'DRAFT',
  close_reason varchar(40),
  -- Direta: o perfil escolhido. Referência por valor (o perfil pertence ao
  -- tenant e pode ser expurgado com ele); nome e slug são só exibição.
  target_profile_id uuid,
  target_slug varchar(80),
  target_name varchar(120),
  service_code varchar(60) NOT NULL,
  taxonomy_version varchar(20) NOT NULL,
  equipment_type varchar(60),
  equipment_count smallint,
  description varchar(2000) NOT NULL DEFAULT '',
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  form_version smallint NOT NULL DEFAULT 1,
  -- O que a empresa pode ver da localização: o texto que o consumidor
  -- digitou (bairro, cidade) e o centro de uma célula de ~1 km.
  locality_label varchar(120),
  approx_location postgis.geography(Point, 4326),
  submitted_at timestamptz(3),
  expires_at timestamptz(3),
  cancelled_at timestamptz(3),
  closed_at timestamptz(3),
  create_idempotency_key varchar(160) NOT NULL,
  create_payload_hash char(64) NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT connect_requests_code_key UNIQUE (code),
  CONSTRAINT connect_requests_create_key UNIQUE (party_id, create_idempotency_key),
  CONSTRAINT connect_requests_mode_check CHECK (mode IN ('DIRECT', 'REGIONAL')),
  CONSTRAINT connect_requests_status_check CHECK (status IN ('DRAFT', 'SUBMITTED', 'CANCELLED', 'EXPIRED', 'CLOSED')),
  CONSTRAINT connect_requests_target_check CHECK ((mode = 'DIRECT') = (target_profile_id IS NOT NULL)),
  CONSTRAINT connect_requests_reason_check CHECK (close_reason IS NULL OR close_reason IN
    ('CONSUMER_CANCELLED', 'RECIPIENT_DECLINED', 'NO_RESPONSE', 'REQUEST_EXPIRED', 'DRAFT_ABANDONED', 'PARTY_ERASED')),
  CONSTRAINT connect_requests_closed_shape_check CHECK ((status IN ('DRAFT', 'SUBMITTED')) = (close_reason IS NULL)),
  CONSTRAINT connect_requests_submitted_shape_check CHECK (status NOT IN ('SUBMITTED', 'CLOSED') OR submitted_at IS NOT NULL),
  CONSTRAINT connect_requests_count_check CHECK (equipment_count IS NULL OR equipment_count BETWEEN 1 AND 500),
  CONSTRAINT connect_requests_details_check CHECK (jsonb_typeof(details) = 'object'),
  CONSTRAINT connect_requests_version_check CHECK (version >= 1)
);
CREATE INDEX connect_requests_party_idx ON connect_requests (party_id, created_at DESC);
CREATE INDEX connect_requests_due_idx ON connect_requests (expires_at) WHERE status = 'SUBMITTED';
CREATE INDEX connect_requests_draft_idx ON connect_requests (updated_at) WHERE status = 'DRAFT';
CREATE INDEX connect_requests_target_idx ON connect_requests (party_id, target_profile_id) WHERE status IN ('DRAFT', 'SUBMITTED');
CREATE INDEX connect_requests_approx_gix ON connect_requests USING gist (approx_location);

-- Ponto marcado pelo consumidor (pino no mapa ou GPS). Só o próprio
-- consumidor lê; a validação de cobertura usa-o dentro da função de envio.
CREATE TABLE connect_request_sites (
  request_id uuid PRIMARY KEY REFERENCES connect_requests(id) ON DELETE CASCADE,
  party_id uuid NOT NULL REFERENCES parties(id) ON DELETE RESTRICT,
  point postgis.geography(Point, 4326) NOT NULL,
  source varchar(16) NOT NULL,
  accuracy_m integer,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT connect_request_sites_source_check CHECK (source IN ('MAP_PIN', 'DEVICE_GPS')),
  CONSTRAINT connect_request_sites_accuracy_check CHECK (
    (source = 'MAP_PIN' AND accuracy_m IS NULL) OR (source = 'DEVICE_GPS' AND accuracy_m BETWEEN 1 AND 100)),
  -- Brasil (caixa ampla): o Connect não atende fora do país.
  CONSTRAINT connect_request_sites_brazil_check CHECK (
    postgis.ST_X(point::postgis.geometry) BETWEEN -74.5 AND -28.5
    AND postgis.ST_Y(point::postgis.geometry) BETWEEN -34.5 AND 5.5)
);
CREATE INDEX connect_request_sites_party_idx ON connect_request_sites (party_id);

-- Empresa que recebeu a solicitação (direta: exatamente uma).
CREATE TABLE connect_request_recipients (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES connect_requests(id) ON DELETE CASCADE,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  publication_id uuid REFERENCES connect_profile_publications(id) ON DELETE SET NULL,
  status varchar(20) NOT NULL DEFAULT 'DELIVERED',
  respond_by timestamptz(3) NOT NULL,
  viewed_at timestamptz(3),
  acknowledged_at timestamptz(3),
  acknowledged_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  declined_at timestamptz(3),
  declined_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  decline_reason varchar(40),
  decline_note varchar(500),
  closed_at timestamptz(3),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT connect_request_recipients_org_key UNIQUE (request_id, organization_id),
  CONSTRAINT connect_request_recipients_profile_fk FOREIGN KEY (profile_id, organization_id, business_unit_id)
    REFERENCES connect_business_profiles(id, organization_id, business_unit_id) ON DELETE CASCADE,
  CONSTRAINT connect_request_recipients_unit_fk FOREIGN KEY (business_unit_id, organization_id)
    REFERENCES business_units(id, organization_id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT connect_request_recipients_status_check CHECK (status IN
    ('DELIVERED', 'ACKNOWLEDGED', 'DECLINED', 'EXPIRED', 'CANCELLED')),
  CONSTRAINT connect_request_recipients_decline_check CHECK (
    (status = 'DECLINED') = (decline_reason IS NOT NULL)
    AND (decline_reason IS NULL OR decline_reason IN
      ('OUTSIDE_AREA', 'NO_CAPACITY', 'SERVICE_NOT_PROVIDED', 'INSUFFICIENT_INFORMATION', 'OTHER'))),
  CONSTRAINT connect_request_recipients_version_check CHECK (version >= 1)
);
CREATE INDEX connect_request_recipients_inbox_idx
  ON connect_request_recipients (organization_id, business_unit_id, status, created_at DESC);
CREATE INDEX connect_request_recipients_party_idx ON connect_request_recipients (party_id);
CREATE INDEX connect_request_recipients_due_idx ON connect_request_recipients (respond_by) WHERE status = 'DELIVERED';

-- Histórico auditável (append-only: só SELECT e INSERT têm política).
-- Eventos com organization_id são visíveis à empresa; os demais, só ao
-- consumidor. Nada de dado pessoal: o ator profissional é só o id.
CREATE TABLE connect_request_events (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES connect_requests(id) ON DELETE CASCADE,
  recipient_id uuid REFERENCES connect_request_recipients(id) ON DELETE CASCADE,
  party_id uuid NOT NULL,
  organization_id uuid,
  business_unit_id uuid,
  actor_kind varchar(10) NOT NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action varchar(30) NOT NULL,
  from_status varchar(20),
  to_status varchar(20),
  reason varchar(40),
  idempotency_key varchar(160),
  -- Ordem total do histórico: vários eventos nascem na mesma transação.
  seq bigserial NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_request_events_actor_check CHECK (actor_kind IN ('PARTY', 'USER', 'SYSTEM')),
  CONSTRAINT connect_request_events_action_check CHECK (action IN
    ('CREATED', 'UPDATED', 'SUBMITTED', 'DELIVERED', 'VIEWED', 'ACKNOWLEDGED', 'DECLINED',
     'CANCELLED', 'EXPIRED', 'CLOSED', 'OWNERSHIP_MERGED', 'ERASED')),
  CONSTRAINT connect_request_events_scope_check CHECK ((organization_id IS NULL) = (business_unit_id IS NULL))
);
CREATE INDEX connect_request_events_request_idx ON connect_request_events (request_id, seq);
CREATE INDEX connect_request_events_org_idx ON connect_request_events (organization_id, business_unit_id)
  WHERE organization_id IS NOT NULL;
CREATE UNIQUE INDEX connect_request_events_idempotency_key ON connect_request_events (request_id, action, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Fotos opcionais, sempre reprocessadas (sem EXIF/GPS) e guardadas no
-- bucket privado. Nenhuma URL pública: o conteúdo passa pela API.
CREATE TABLE connect_request_attachments (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES connect_requests(id) ON DELETE CASCADE,
  party_id uuid NOT NULL,
  bucket varchar(120) NOT NULL,
  object_key varchar(400) NOT NULL,
  mime_type varchar(40) NOT NULL,
  byte_size integer NOT NULL,
  sha256 char(64) NOT NULL,
  position smallint NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT connect_request_attachments_object_key UNIQUE (bucket, object_key),
  CONSTRAINT connect_request_attachments_position_key UNIQUE (request_id, position),
  CONSTRAINT connect_request_attachments_mime_check CHECK (mime_type IN ('image/webp')),
  CONSTRAINT connect_request_attachments_size_check CHECK (byte_size BETWEEN 1 AND 5000000),
  CONSTRAINT connect_request_attachments_position_check CHECK (position BETWEEN 0 AND 3)
);

-- Avisos às empresas, gravados na mesma transação do fato e entregues pelo
-- worker (NotificationService, no contexto da organização destinatária).
CREATE TABLE connect_request_outbox (
  id uuid PRIMARY KEY,
  kind varchar(30) NOT NULL,
  request_id uuid NOT NULL REFERENCES connect_requests(id) ON DELETE CASCADE,
  recipient_id uuid REFERENCES connect_request_recipients(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  attempts smallint NOT NULL DEFAULT 0,
  available_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at timestamptz(3),
  last_error varchar(120),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT connect_request_outbox_kind_check CHECK (kind IN ('REQUEST_DELIVERED', 'REQUEST_CANCELLED'))
);
CREATE INDEX connect_request_outbox_due_idx ON connect_request_outbox (available_at) WHERE processed_at IS NULL;

-- Objetos de storage a remover depois do commit (anexo excluído ou
-- titular eliminado). O banco não fala com o storage; o worker sim.
CREATE TABLE connect_storage_tombstones (
  id uuid PRIMARY KEY,
  bucket varchar(120) NOT NULL,
  object_key varchar(400) NOT NULL,
  attempts smallint NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT connect_storage_tombstones_object_key UNIQUE (bucket, object_key)
);

-- ---------------------------------------------------------------------------
-- RLS — FORCE em todas.
-- ---------------------------------------------------------------------------
ALTER TABLE connect_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_request_sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_request_sites FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_request_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_request_recipients FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_request_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_request_events FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_request_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_request_attachments FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_request_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_request_outbox FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_storage_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_storage_tombstones FORCE ROW LEVEL SECURITY;

-- Destinatário ativo da organização/unidade corrente para esta solicitação.
-- SECURITY DEFINER para não reavaliar RLS dentro de política (sem recursão);
-- responde só sim/não e usa apenas o contexto de quem pergunta.
CREATE OR REPLACE FUNCTION app_connect_request_visible_to_tenant(p_request_id uuid, p_active_only boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM connect_request_recipients r
     WHERE r.request_id = p_request_id
       AND r.organization_id = app_current_organization_id()
       AND r.business_unit_id = ANY(app_current_business_unit_ids())
       AND (NOT p_active_only OR r.status IN ('DELIVERED', 'ACKNOWLEDGED')))
$$;

-- Consumidor: lê tudo o que é seu; cria e edita só rascunho. Enviar,
-- cancelar e encerrar são das funções (nenhum UPDATE fora de DRAFT).
CREATE POLICY connect_requests_party_read ON connect_requests FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_requests_party_create ON connect_requests FOR INSERT WITH CHECK (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id() AND status = 'DRAFT'
);
CREATE POLICY connect_requests_party_edit ON connect_requests FOR UPDATE USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id() AND status = 'DRAFT'
) WITH CHECK (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id() AND status = 'DRAFT'
);
-- Empresa: só leitura, e só da solicitação que recebeu.
CREATE POLICY connect_requests_recipient_read ON connect_requests FOR SELECT USING (
  app_current_actor_type() <> 'PARTY' AND app_connect_request_visible_to_tenant(id, false)
);

-- Ponto e anexos só mudam enquanto a solicitação é rascunho.
CREATE POLICY connect_request_sites_party_read ON connect_request_sites FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_request_sites_party_write ON connect_request_sites FOR ALL USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
  AND EXISTS (SELECT 1 FROM connect_requests r WHERE r.id = request_id AND r.status = 'DRAFT')
) WITH CHECK (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
  AND EXISTS (SELECT 1 FROM connect_requests r WHERE r.id = request_id AND r.status = 'DRAFT')
);

CREATE POLICY connect_request_recipients_party_read ON connect_request_recipients FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_request_recipients_tenant_read ON connect_request_recipients FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);
-- A empresa registra ciência, recusa e visualização. Inserir destinatário é
-- só da função de envio (nenhuma política de INSERT para o runtime).
CREATE POLICY connect_request_recipients_tenant_update ON connect_request_recipients FOR UPDATE USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
) WITH CHECK (
  organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);

CREATE POLICY connect_request_events_party_read ON connect_request_events FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_request_events_party_append ON connect_request_events FOR INSERT WITH CHECK (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
  AND organization_id IS NULL AND actor_kind = 'PARTY' AND action IN ('CREATED', 'UPDATED')
);
CREATE POLICY connect_request_events_tenant_read ON connect_request_events FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);
CREATE POLICY connect_request_events_tenant_append ON connect_request_events FOR INSERT WITH CHECK (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
  AND actor_kind = 'USER' AND action IN ('VIEWED', 'ACKNOWLEDGED', 'DECLINED')
);

CREATE POLICY connect_request_attachments_party_read ON connect_request_attachments FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_request_attachments_party_write ON connect_request_attachments FOR ALL USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
  AND EXISTS (SELECT 1 FROM connect_requests r WHERE r.id = request_id AND r.status = 'DRAFT')
) WITH CHECK (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
  AND EXISTS (SELECT 1 FROM connect_requests r WHERE r.id = request_id AND r.status = 'DRAFT')
);
-- Anexos: só enquanto a empresa está no conjunto ativo da solicitação.
CREATE POLICY connect_request_attachments_recipient_read ON connect_request_attachments FOR SELECT USING (
  app_current_actor_type() <> 'PARTY' AND app_connect_request_visible_to_tenant(request_id, true)
);
-- connect_request_outbox e connect_storage_tombstones: nenhuma política para
-- o runtime — falham fechadas; só as funções abaixo as leem e escrevem.

-- ---------------------------------------------------------------------------
-- Máquina de estados no banco: nenhuma escrita (do app, da empresa ou de
-- uma função) reabre um estado final ou troca a identidade da linha.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_connect_request_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code OR NEW.mode IS DISTINCT FROM OLD.mode
     OR NEW.target_profile_id IS DISTINCT FROM OLD.target_profile_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'connect_requests: identidade imutável' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'DRAFT' AND NEW.status IN ('SUBMITTED', 'CANCELLED', 'EXPIRED'))
    OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('CANCELLED', 'EXPIRED', 'CLOSED'))) THEN
    RAISE EXCEPTION 'connect_requests: transição % -> % inválida', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER connect_requests_guard BEFORE UPDATE ON connect_requests
  FOR EACH ROW EXECUTE FUNCTION app_connect_request_guard();

CREATE OR REPLACE FUNCTION app_connect_recipient_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.business_unit_id IS DISTINCT FROM OLD.business_unit_id
     OR NEW.profile_id IS DISTINCT FROM OLD.profile_id
     OR NEW.respond_by IS DISTINCT FROM OLD.respond_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'connect_request_recipients: identidade imutável' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'DELIVERED' AND NEW.status IN ('ACKNOWLEDGED', 'DECLINED', 'EXPIRED', 'CANCELLED'))
    OR (OLD.status = 'ACKNOWLEDGED' AND NEW.status IN ('DECLINED', 'EXPIRED', 'CANCELLED'))) THEN
    RAISE EXCEPTION 'connect_request_recipients: transição % -> % inválida', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER connect_request_recipients_guard BEFORE UPDATE ON connect_request_recipients
  FOR EACH ROW EXECUTE FUNCTION app_connect_recipient_guard();

-- ---------------------------------------------------------------------------
-- Papel definer: só o necessário, por política explícita.
-- ---------------------------------------------------------------------------
GRANT SELECT, UPDATE ON connect_requests TO orbit_connect_definer;
GRANT SELECT ON connect_request_sites TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE ON connect_request_recipients TO orbit_connect_definer;
GRANT SELECT, INSERT ON connect_request_events TO orbit_connect_definer;
GRANT USAGE ON SEQUENCE connect_request_events_seq_seq TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE ON connect_request_outbox TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON connect_storage_tombstones TO orbit_connect_definer;
GRANT USAGE ON SCHEMA public TO orbit_connect_definer;
CREATE POLICY connect_requests_definer ON connect_requests FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_request_sites_definer ON connect_request_sites FOR SELECT TO orbit_connect_definer USING (true);
CREATE POLICY connect_request_recipients_definer ON connect_request_recipients FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_request_events_definer ON connect_request_events FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_request_outbox_definer ON connect_request_outbox FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_storage_tombstones_definer ON connect_storage_tombstones FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- Envio: revalida AO VIVO (perfil publicado e elegível, organização e unidade
-- ativas, aceita solicitações, serviço e equipamento no catálogo publicado,
-- ponto dentro da cobertura exata) e grava solicitação, destinatário,
-- histórico e aviso numa transação. Idempotente pela chave do envio.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_connect_request_submit(
  p_request_id uuid, p_party_id uuid, p_expected_version integer, p_idempotency_key text,
  p_expires_at timestamptz, p_respond_by timestamptz
) RETURNS TABLE ("outcome" text, "replayed" boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r connect_requests%ROWTYPE;
  v_point postgis.geography;
  v_profile record;
  v_pub record;
  v_recipient uuid;
BEGIN
  SELECT * INTO r FROM connect_requests WHERE id = p_request_id AND party_id = p_party_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text, false; RETURN; END IF;
  IF EXISTS (SELECT 1 FROM connect_request_events
              WHERE request_id = p_request_id AND action = 'SUBMITTED' AND idempotency_key = p_idempotency_key) THEN
    RETURN QUERY SELECT 'SUBMITTED'::text, true; RETURN;
  END IF;
  IF r.status <> 'DRAFT' THEN RETURN QUERY SELECT 'INVALID_STATE'::text, false; RETURN; END IF;
  IF r.version <> p_expected_version THEN RETURN QUERY SELECT 'VERSION_CONFLICT'::text, false; RETURN; END IF;
  SELECT point INTO v_point FROM connect_request_sites WHERE request_id = p_request_id;
  IF v_point IS NULL THEN RETURN QUERY SELECT 'SITE_REQUIRED'::text, false; RETURN; END IF;
  IF r.locality_label IS NULL OR length(btrim(r.locality_label)) < 3 THEN
    RETURN QUERY SELECT 'LOCALITY_REQUIRED'::text, false; RETURN;
  END IF;
  IF length(btrim(r.description)) < 20 THEN RETURN QUERY SELECT 'DESCRIPTION_REQUIRED'::text, false; RETURN; END IF;

  IF r.mode = 'DIRECT' THEN
    SELECT p.id, p.organization_id, p.business_unit_id, p.accepting_requests, p.service_mode
      INTO v_profile
      FROM connect_business_profiles p
      JOIN organizations o ON o.id = p.organization_id
      JOIN business_units u ON u.id = p.business_unit_id
     WHERE p.id = r.target_profile_id
       AND p.status = 'PUBLISHED'
       AND p.eligible_until > statement_timestamp()
       AND o.deleted_at IS NULL AND o.status <> 'SUSPENDED' AND o.data_purge_started_at IS NULL
       AND u.deleted_at IS NULL AND u.status = 'ACTIVE';
    IF v_profile.id IS NULL THEN RETURN QUERY SELECT 'PROFILE_UNAVAILABLE'::text, false; RETURN; END IF;
    IF NOT v_profile.accepting_requests THEN RETURN QUERY SELECT 'NOT_ACCEPTING'::text, false; RETURN; END IF;
    SELECT pub.id, pub.service_codes, pub.snapshot, pub.coverage INTO v_pub
      FROM connect_profile_publications pub WHERE pub.profile_id = v_profile.id AND pub.state = 'LIVE';
    IF v_pub.id IS NULL THEN RETURN QUERY SELECT 'PROFILE_UNAVAILABLE'::text, false; RETURN; END IF;
    IF NOT (r.service_code = ANY(v_pub.service_codes)) THEN
      RETURN QUERY SELECT 'SERVICE_NOT_OFFERED'::text, false; RETURN;
    END IF;
    IF r.equipment_type IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(coalesce(v_pub.snapshot->'services', '[]'::jsonb)) s
          WHERE s->>'serviceCode' = r.service_code
            AND (jsonb_array_length(coalesce(s->'equipmentTypes', '[]'::jsonb)) = 0
                 OR (s->'equipmentTypes') ? r.equipment_type)) THEN
      RETURN QUERY SELECT 'EQUIPMENT_NOT_OFFERED'::text, false; RETURN;
    END IF;
    -- Atendimento só no balcão não tem área: o consumidor leva o equipamento.
    IF v_profile.service_mode <> 'STOREFRONT' AND NOT postgis.ST_Covers(v_pub.coverage, v_point) THEN
      RETURN QUERY SELECT 'OUTSIDE_COVERAGE'::text, false; RETURN;
    END IF;
  END IF;

  UPDATE connect_requests
     SET status = 'SUBMITTED', submitted_at = clock_timestamp(), expires_at = p_expires_at,
         approx_location = app_connect_snap(v_point, 0.01),
         version = version + 1, updated_at = clock_timestamp()
   WHERE id = p_request_id;
  INSERT INTO connect_request_events (id, request_id, party_id, actor_kind, action, from_status, to_status, idempotency_key)
  VALUES (app_uuid_v7(), p_request_id, p_party_id, 'PARTY', 'SUBMITTED', 'DRAFT', 'SUBMITTED', p_idempotency_key);

  IF r.mode = 'DIRECT' THEN
    v_recipient := app_uuid_v7();
    INSERT INTO connect_request_recipients (id, request_id, party_id, organization_id, business_unit_id,
      profile_id, publication_id, status, respond_by)
    VALUES (v_recipient, p_request_id, p_party_id, v_profile.organization_id, v_profile.business_unit_id,
      v_profile.id, v_pub.id, 'DELIVERED', p_respond_by);
    INSERT INTO connect_request_events (id, request_id, recipient_id, party_id, organization_id, business_unit_id,
      actor_kind, action, to_status)
    VALUES (app_uuid_v7(), p_request_id, v_recipient, p_party_id, v_profile.organization_id, v_profile.business_unit_id,
      'SYSTEM', 'DELIVERED', 'DELIVERED');
    INSERT INTO connect_request_outbox (id, kind, request_id, recipient_id, organization_id, business_unit_id)
    VALUES (app_uuid_v7(), 'REQUEST_DELIVERED', p_request_id, v_recipient, v_profile.organization_id, v_profile.business_unit_id);
  END IF;
  RETURN QUERY SELECT 'SUBMITTED'::text, false;
END;
$$;

-- Encerra os destinatários ativos de uma solicitação (cancelamento,
-- expiração, eliminação do titular) com histórico e aviso.
CREATE OR REPLACE FUNCTION app_connect_request_close_recipients(
  p_request_id uuid, p_status text, p_reason text, p_notify boolean
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec record; n integer := 0;
BEGIN
  FOR rec IN
    UPDATE connect_request_recipients
       SET status = p_status, closed_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp()
     WHERE request_id = p_request_id AND status IN ('DELIVERED', 'ACKNOWLEDGED')
    RETURNING id, party_id, organization_id, business_unit_id
  LOOP
    INSERT INTO connect_request_events (id, request_id, recipient_id, party_id, organization_id, business_unit_id,
      actor_kind, action, to_status, reason)
    VALUES (app_uuid_v7(), p_request_id, rec.id, rec.party_id, rec.organization_id, rec.business_unit_id,
      'SYSTEM', p_status, p_status, p_reason);
    IF p_notify THEN
      INSERT INTO connect_request_outbox (id, kind, request_id, recipient_id, organization_id, business_unit_id)
      VALUES (app_uuid_v7(), 'REQUEST_CANCELLED', p_request_id, rec.id, rec.organization_id, rec.business_unit_id);
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

-- Cancelamento pelo consumidor: rascunho ou enviada. Repetir com a mesma
-- chave devolve o resultado; cancelar de novo com outra chave é recusado.
CREATE OR REPLACE FUNCTION app_connect_request_cancel(
  p_request_id uuid, p_party_id uuid, p_expected_version integer, p_idempotency_key text
) RETURNS TABLE ("outcome" text, "replayed" boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r connect_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM connect_requests WHERE id = p_request_id AND party_id = p_party_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text, false; RETURN; END IF;
  IF EXISTS (SELECT 1 FROM connect_request_events
              WHERE request_id = p_request_id AND action = 'CANCELLED' AND idempotency_key = p_idempotency_key) THEN
    RETURN QUERY SELECT 'CANCELLED'::text, true; RETURN;
  END IF;
  IF r.status NOT IN ('DRAFT', 'SUBMITTED') THEN RETURN QUERY SELECT 'INVALID_STATE'::text, false; RETURN; END IF;
  IF r.version <> p_expected_version THEN RETURN QUERY SELECT 'VERSION_CONFLICT'::text, false; RETURN; END IF;
  UPDATE connect_requests
     SET status = 'CANCELLED', close_reason = 'CONSUMER_CANCELLED', cancelled_at = clock_timestamp(),
         closed_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp()
   WHERE id = p_request_id;
  INSERT INTO connect_request_events (id, request_id, party_id, actor_kind, action, from_status, to_status, reason, idempotency_key)
  VALUES (app_uuid_v7(), p_request_id, p_party_id, 'PARTY', 'CANCELLED', r.status, 'CANCELLED', 'CONSUMER_CANCELLED', p_idempotency_key);
  PERFORM app_connect_request_close_recipients(p_request_id, 'CANCELLED', 'CONSUMER_CANCELLED', true);
  RETURN QUERY SELECT 'CANCELLED'::text, false;
END;
$$;

-- Depois da resposta da empresa (ciência ou recusa, gravada pela própria
-- empresa sob RLS), o estado da solicitação é derivado do estado dos
-- destinatários — nunca de parâmetros. Direta recusada ⇒ encerrada.
CREATE OR REPLACE FUNCTION app_connect_request_sync(p_request_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r connect_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM connect_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'SUBMITTED' OR r.mode <> 'DIRECT' THEN RETURN coalesce(r.status, 'NOT_FOUND'); END IF;
  IF EXISTS (SELECT 1 FROM connect_request_recipients WHERE request_id = p_request_id AND status IN ('DELIVERED', 'ACKNOWLEDGED')) THEN
    RETURN r.status;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM connect_request_recipients WHERE request_id = p_request_id AND status = 'DECLINED') THEN
    RETURN r.status;
  END IF;
  UPDATE connect_requests
     SET status = 'CLOSED', close_reason = 'RECIPIENT_DECLINED', closed_at = clock_timestamp(),
         version = version + 1, updated_at = clock_timestamp()
   WHERE id = p_request_id;
  INSERT INTO connect_request_events (id, request_id, party_id, actor_kind, action, from_status, to_status, reason)
  VALUES (app_uuid_v7(), p_request_id, r.party_id, 'SYSTEM', 'CLOSED', 'SUBMITTED', 'CLOSED', 'RECIPIENT_DECLINED');
  RETURN 'CLOSED';
END;
$$;

-- Prazos (worker de manutenção): destinatário sem resposta até respond_by,
-- solicitação vencida e rascunho abandonado. Cada linha numa passada curta.
CREATE OR REPLACE FUNCTION app_connect_request_expire(p_limit integer)
RETURNS TABLE ("recipients" integer, "requests" integer, "drafts" integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  rec record; n_rec integer := 0; n_req integer := 0; n_draft integer := 0;
BEGIN
  -- Direta sem resposta da empresa: o destinatário expira e a solicitação
  -- se encerra (NO_RESPONSE) — o consumidor fica sabendo e pode pedir a outra.
  FOR rec IN
    SELECT rr.id, rr.request_id FROM connect_request_recipients rr
     WHERE rr.status = 'DELIVERED' AND rr.respond_by <= statement_timestamp()
     ORDER BY rr.respond_by LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE connect_request_recipients
       SET status = 'EXPIRED', closed_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp()
     WHERE id = rec.id;
    INSERT INTO connect_request_events (id, request_id, recipient_id, party_id, organization_id, business_unit_id,
      actor_kind, action, from_status, to_status, reason)
    SELECT app_uuid_v7(), rr.request_id, rr.id, rr.party_id, rr.organization_id, rr.business_unit_id,
           'SYSTEM', 'EXPIRED', 'DELIVERED', 'EXPIRED', 'NO_RESPONSE'
      FROM connect_request_recipients rr WHERE rr.id = rec.id;
    IF NOT EXISTS (SELECT 1 FROM connect_request_recipients
                    WHERE request_id = rec.request_id AND status IN ('DELIVERED', 'ACKNOWLEDGED')) THEN
      UPDATE connect_requests
         SET status = 'CLOSED', close_reason = 'NO_RESPONSE', closed_at = clock_timestamp(),
             version = version + 1, updated_at = clock_timestamp()
       WHERE id = rec.request_id AND status = 'SUBMITTED';
      IF FOUND THEN
        INSERT INTO connect_request_events (id, request_id, party_id, actor_kind, action, from_status, to_status, reason)
        SELECT app_uuid_v7(), id, party_id, 'SYSTEM', 'CLOSED', 'SUBMITTED', 'CLOSED', 'NO_RESPONSE'
          FROM connect_requests WHERE id = rec.request_id;
      END IF;
    END IF;
    n_rec := n_rec + 1;
  END LOOP;

  FOR rec IN
    SELECT id, party_id FROM connect_requests
     WHERE status = 'SUBMITTED' AND expires_at <= statement_timestamp()
     ORDER BY expires_at LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE connect_requests
       SET status = 'EXPIRED', close_reason = 'REQUEST_EXPIRED', closed_at = clock_timestamp(),
           version = version + 1, updated_at = clock_timestamp()
     WHERE id = rec.id;
    INSERT INTO connect_request_events (id, request_id, party_id, actor_kind, action, from_status, to_status, reason)
    VALUES (app_uuid_v7(), rec.id, rec.party_id, 'SYSTEM', 'EXPIRED', 'SUBMITTED', 'EXPIRED', 'REQUEST_EXPIRED');
    PERFORM app_connect_request_close_recipients(rec.id, 'EXPIRED', 'REQUEST_EXPIRED', false);
    n_req := n_req + 1;
  END LOOP;

  FOR rec IN
    SELECT id, party_id FROM connect_requests
     WHERE status = 'DRAFT' AND updated_at <= statement_timestamp() - interval '30 days'
     ORDER BY updated_at LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE connect_requests
       SET status = 'EXPIRED', close_reason = 'DRAFT_ABANDONED', closed_at = clock_timestamp(),
           version = version + 1, updated_at = clock_timestamp()
     WHERE id = rec.id;
    INSERT INTO connect_request_events (id, request_id, party_id, actor_kind, action, from_status, to_status, reason)
    VALUES (app_uuid_v7(), rec.id, rec.party_id, 'SYSTEM', 'EXPIRED', 'DRAFT', 'EXPIRED', 'DRAFT_ABANDONED');
    n_draft := n_draft + 1;
  END LOOP;
  RETURN QUERY SELECT n_rec, n_req, n_draft;
END;
$$;

-- Fila de avisos: reivindica um lote (tentativas com recuo) e confirma.
CREATE OR REPLACE FUNCTION app_connect_request_outbox_claim(p_limit integer)
RETURNS TABLE ("id" uuid, "kind" text, "requestId" uuid, "recipientId" uuid,
               "organizationId" uuid, "businessUnitId" uuid, "code" text, "serviceCode" text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH due AS (
    SELECT o.id FROM connect_request_outbox o
     WHERE o.processed_at IS NULL AND o.available_at <= statement_timestamp()
     ORDER BY o.available_at, o.id
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE connect_request_outbox o
       SET attempts = o.attempts + 1,
           available_at = statement_timestamp() + make_interval(secs => least(3600, 30 * power(2, o.attempts)::integer))
      FROM due WHERE o.id = due.id
    RETURNING o.id, o.kind, o.request_id, o.recipient_id, o.organization_id, o.business_unit_id
  )
  SELECT c.id, c.kind::text, c.request_id, c.recipient_id, c.organization_id, c.business_unit_id,
         r.code::text, r.service_code::text
    FROM claimed c JOIN connect_requests r ON r.id = c.request_id
$$;

CREATE OR REPLACE FUNCTION app_connect_request_outbox_done(p_id uuid, p_error text)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE connect_request_outbox
     SET processed_at = CASE WHEN p_error IS NULL OR attempts >= 8 THEN clock_timestamp() END,
         last_error = left(p_error, 120)
   WHERE id = p_id
$$;

-- Anexo removido pelo consumidor: o objeto vai para a fila de remoção na
-- mesma transação da exclusão da linha.
CREATE OR REPLACE FUNCTION app_connect_storage_forget(p_bucket text, p_object_key text)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO connect_storage_tombstones (id, bucket, object_key)
  VALUES (app_uuid_v7(), p_bucket, p_object_key)
  ON CONFLICT (bucket, object_key) DO NOTHING
$$;

CREATE OR REPLACE FUNCTION app_connect_storage_tombstones(p_limit integer)
RETURNS TABLE ("id" uuid, "bucket" text, "objectKey" text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE connect_storage_tombstones t SET attempts = t.attempts + 1
   WHERE t.id IN (SELECT id FROM connect_storage_tombstones ORDER BY created_at
                   LIMIT least(greatest(coalesce(p_limit, 50), 1), 200) FOR UPDATE SKIP LOCKED)
  RETURNING t.id, t.bucket::text, t.object_key::text
$$;

CREATE OR REPLACE FUNCTION app_connect_storage_tombstone_done(p_id uuid)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM connect_storage_tombstones WHERE id = p_id
$$;

ALTER FUNCTION app_connect_request_visible_to_tenant(uuid, boolean) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_request_submit(uuid, uuid, integer, text, timestamptz, timestamptz) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_request_close_recipients(uuid, text, text, boolean) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_request_cancel(uuid, uuid, integer, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_request_sync(uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_request_expire(integer) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_request_outbox_claim(integer) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_request_outbox_done(uuid, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_storage_forget(text, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_storage_tombstones(integer) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_storage_tombstone_done(uuid) OWNER TO orbit_connect_definer;
REVOKE ALL ON FUNCTION app_connect_request_visible_to_tenant(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_request_submit(uuid, uuid, integer, text, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_request_close_recipients(uuid, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_request_cancel(uuid, uuid, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_request_sync(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_request_expire(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_request_outbox_claim(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_request_outbox_done(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_storage_forget(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_storage_tombstones(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_storage_tombstone_done(uuid) FROM PUBLIC;
-- O definer chama as funções auxiliares (fechar destinatários) e as do CN-02.
GRANT EXECUTE ON FUNCTION app_connect_request_close_recipients(uuid, text, text, boolean) TO orbit_connect_definer;
GRANT EXECUTE ON FUNCTION app_uuid_v7() TO orbit_connect_definer;
-- A política de leitura do tenant chama a função de visibilidade: o runtime
-- recebe EXECUTE via provision-database-roles (runtimeDefinerFunctions).

-- ---------------------------------------------------------------------------
-- Conversão visitante → conta (CN-01, contrato 09 §6): a fusão leva as
-- solicitações do visitante para a conta, na mesma transação e uma única vez
-- (a reexecução pelo mesmo desafio devolve o registro de conversão sem
-- repetir nada). Chaves de idempotência que colidiriam ganham sufixo.
-- ---------------------------------------------------------------------------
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
  v_moved integer := 0;
  v_requests uuid[];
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

    -- CN-03: solicitações do visitante passam à conta, com o histórico.
    SELECT array_agg(id ORDER BY id) INTO v_requests FROM connect_requests WHERE party_id = p_party_id;
    IF v_requests IS NOT NULL THEN
      UPDATE connect_requests g
         SET create_idempotency_key = left(g.create_idempotency_key, 100) || ':merged:' || g.id::text
       WHERE g.id = ANY(v_requests)
         AND EXISTS (SELECT 1 FROM connect_requests t
                      WHERE t.party_id = v_target AND t.create_idempotency_key = g.create_idempotency_key);
      UPDATE connect_requests SET party_id = v_target, updated_at = clock_timestamp() WHERE id = ANY(v_requests);
      UPDATE connect_request_sites SET party_id = v_target WHERE party_id = p_party_id;
      UPDATE connect_request_recipients SET party_id = v_target WHERE party_id = p_party_id;
      UPDATE connect_request_attachments SET party_id = v_target WHERE party_id = p_party_id;
      UPDATE connect_request_events SET party_id = v_target WHERE party_id = p_party_id;
      INSERT INTO connect_request_events (id, request_id, party_id, actor_kind, action, from_status, to_status)
        SELECT app_uuid_v7(), r.id, v_target, 'SYSTEM', 'OWNERSHIP_MERGED', r.status, r.status
          FROM connect_requests r WHERE r.id = ANY(v_requests);
      v_moved := array_length(v_requests, 1);
    END IF;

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
    jsonb_build_object('sourcePartyId', p_party_id, 'requestsMoved', v_moved));
  RETURN QUERY SELECT v_outcome, v_target, false;
END;
$$;

-- Eliminação a pedido do titular (CN-01) passa a cobrir as solicitações:
-- rascunhos somem; enviadas são canceladas para a empresa e têm descrição,
-- detalhes, localidade, ponto e anexos apagados. Fica, para a empresa, só o
-- protocolo, o serviço e o desfecho — sem nenhum dado pessoal.
CREATE OR REPLACE FUNCTION app_party_erase(p_party_id uuid, p_audit_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_ids uuid[]; rec record;
BEGIN
  PERFORM 1 FROM parties WHERE id = p_party_id AND status = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT array_agg(id) INTO v_ids FROM parties WHERE id = p_party_id OR merged_into_id = p_party_id;

  INSERT INTO connect_storage_tombstones (id, bucket, object_key)
    SELECT app_uuid_v7(), bucket, object_key FROM connect_request_attachments WHERE party_id = ANY(v_ids)
    ON CONFLICT (bucket, object_key) DO NOTHING;
  DELETE FROM connect_request_attachments WHERE party_id = ANY(v_ids);
  DELETE FROM connect_request_sites WHERE party_id = ANY(v_ids);
  DELETE FROM connect_requests WHERE party_id = ANY(v_ids) AND status = 'DRAFT';
  FOR rec IN SELECT id, status FROM connect_requests WHERE party_id = ANY(v_ids) FOR UPDATE LOOP
    IF rec.status = 'SUBMITTED' THEN
      UPDATE connect_requests SET status = 'CANCELLED', close_reason = 'PARTY_ERASED',
        cancelled_at = clock_timestamp(), closed_at = clock_timestamp()
       WHERE id = rec.id;
      PERFORM app_connect_request_close_recipients(rec.id, 'CANCELLED', 'PARTY_ERASED', true);
    END IF;
    UPDATE connect_requests SET description = '', details = '{}'::jsonb, locality_label = NULL,
      approx_location = NULL, version = version + 1, updated_at = clock_timestamp()
     WHERE id = rec.id;
    INSERT INTO connect_request_events (id, request_id, party_id, actor_kind, action, from_status, to_status, reason)
    SELECT app_uuid_v7(), id, party_id, 'SYSTEM', 'ERASED', rec.status, status, 'PARTY_ERASED'
      FROM connect_requests WHERE id = rec.id;
  END LOOP;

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

-- ---------------------------------------------------------------------------
-- Caixa de oportunidades: mesma rota de plano do Connect (CONNECT_MARKETPLACE)
-- e permissões próprias. Administradores recebem as duas; o proprietário já
-- tem '*'. Sobrescritas explícitas de membros não são reescritas.
-- ---------------------------------------------------------------------------
UPDATE plans
   SET capabilities = (SELECT ARRAY(SELECT DISTINCT x FROM unnest(capabilities ||
         ARRAY['connect.request.read', 'connect.request.respond']::varchar[]) x ORDER BY 1))
 WHERE 'connect.profile.read' = ANY (capabilities);

UPDATE organization_subscriptions
   SET entitlements_snapshot = jsonb_set(entitlements_snapshot, '{routeCapabilities}',
         (SELECT to_jsonb(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(entitlements_snapshot->'routeCapabilities'
           || '["connect.request.read","connect.request.respond"]'::jsonb) x ORDER BY 1))))
 WHERE jsonb_typeof(entitlements_snapshot->'routeCapabilities') = 'array'
   AND (entitlements_snapshot->'routeCapabilities') ? 'connect.profile.read'
   AND NOT (entitlements_snapshot->'routeCapabilities') ? 'connect.request.read';

UPDATE organization_subscriptions
   SET pending_entitlements_snapshot = jsonb_set(pending_entitlements_snapshot, '{routeCapabilities}',
         (SELECT to_jsonb(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(pending_entitlements_snapshot->'routeCapabilities'
           || '["connect.request.read","connect.request.respond"]'::jsonb) x ORDER BY 1))))
 WHERE jsonb_typeof(pending_entitlements_snapshot->'routeCapabilities') = 'array'
   AND (pending_entitlements_snapshot->'routeCapabilities') ? 'connect.profile.read'
   AND NOT (pending_entitlements_snapshot->'routeCapabilities') ? 'connect.request.read';

UPDATE roles
   SET permissions = (SELECT ARRAY(SELECT DISTINCT x FROM unnest(permissions ||
         ARRAY['connect.request.read', 'connect.request.respond']::varchar[]) x ORDER BY 1)),
       updated_at = now()
 WHERE organization_id IS NOT NULL
   AND key = 'ADMINISTRATOR'
   AND NOT ('connect.request.read' = ANY (permissions));
