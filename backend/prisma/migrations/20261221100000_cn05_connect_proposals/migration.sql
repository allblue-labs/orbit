-- CN-05 — Propostas comerciais, negociação e contratação no Orbit Connect.
--
-- Uma linha de propostas por destinatário (empresa): cada versão é uma linha
-- de connect_proposals. Rascunho é editável pela empresa sob RLS; a partir do
-- envio a versão é imutável (gatilho) e toda transição passa por funções
-- SECURITY DEFINER. Aceite cria a contratação (uma ativa por solicitação) e só
-- então os dados exatos do consumidor ficam visíveis à empresa contratada.
--
-- Estados da versão:
--   DRAFT ─send─▶ SENT ─view─▶ VIEWED
--   SENT|VIEWED ─▶ SUPERSEDED (nova versão enviada) | WITHDRAWN (empresa)
--               | DECLINED (consumidor, ou outra proposta aceita)
--               | EXPIRED (validade) | ACCEPTED (consumidor, conta verificada)
--
-- Os estados do CN-03 não mudam: contratada, a solicitação segue SUBMITTED e o
-- destinatário ACKNOWLEDGED (a conversa continua aberta). Uma guarda no
-- destinatário impede recusa, expiração e cancelamento enquanto houver
-- contratação ativa; a eliminação do Party é a única exceção (e cancela a
-- contratação, anonimizando o contato).

-- ---------------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------------
CREATE TABLE connect_proposals (
  id uuid PRIMARY KEY,
  recipient_id uuid NOT NULL REFERENCES connect_request_recipients(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES connect_requests(id) ON DELETE CASCADE,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  business_unit_id uuid NOT NULL REFERENCES business_units(id) ON DELETE RESTRICT,
  version integer NOT NULL,
  kind varchar(20) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'DRAFT',
  title varchar(160) NOT NULL,
  summary varchar(2000),
  currency char(3) NOT NULL DEFAULT 'BRL',
  subtotal numeric(14, 2) NOT NULL DEFAULT 0,
  fees_total numeric(14, 2) NOT NULL DEFAULT 0,
  discount numeric(14, 2) NOT NULL DEFAULT 0,
  discount_reason varchar(300),
  total numeric(14, 2) NOT NULL DEFAULT 0,
  payment_terms varchar(500),
  payment_methods varchar(20)[] NOT NULL DEFAULT '{}',
  max_installments smallint,
  valid_until timestamptz(3),
  earliest_start_date date,
  availability_note varchar(500),
  estimated_duration varchar(120),
  warranty_days smallint,
  warranty_terms varchar(1000),
  materials_included boolean NOT NULL DEFAULT false,
  materials_note varchar(1000),
  notes varchar(2000),
  limitations varchar(2000),
  -- Proveniência (humana hoje; agente no futuro) e versão das regras usadas.
  provenance jsonb NOT NULL DEFAULT '{"source": "HUMAN"}'::jsonb,
  policy_version varchar(40) NOT NULL DEFAULT 'connect.pricing-policy.v1',
  engine_version varchar(20) NOT NULL DEFAULT '1',
  content_hash char(64),
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  sent_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  sent_at timestamptz(3),
  viewed_at timestamptz(3),
  decided_at timestamptz(3),
  withdrawn_at timestamptz(3),
  withdraw_reason varchar(500),
  expired_at timestamptz(3),
  superseded_at timestamptz(3),
  superseded_by_id uuid REFERENCES connect_proposals(id) ON DELETE SET NULL,
  decline_reason varchar(40),
  decline_note varchar(500),
  adjustment_requested_at timestamptz(3),
  row_version integer NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_proposals_version_key UNIQUE (recipient_id, version),
  CONSTRAINT connect_proposals_kind_check CHECK (kind IN ('SERVICE_QUOTE', 'TECHNICAL_VISIT')),
  CONSTRAINT connect_proposals_status_check CHECK (status IN
    ('DRAFT', 'SENT', 'VIEWED', 'SUPERSEDED', 'WITHDRAWN', 'EXPIRED', 'DECLINED', 'ACCEPTED')),
  CONSTRAINT connect_proposals_currency_check CHECK (currency = 'BRL'),
  CONSTRAINT connect_proposals_money_check CHECK (
    subtotal >= 0 AND fees_total >= 0 AND discount >= 0 AND discount <= subtotal
    AND total = subtotal - discount + fees_total AND total >= 0 AND total <= 9999999.99),
  CONSTRAINT connect_proposals_methods_check CHECK (payment_methods <@
    ARRAY['PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'CASH', 'BANK_SLIP', 'BANK_TRANSFER']::varchar[]),
  CONSTRAINT connect_proposals_installments_check CHECK (max_installments IS NULL OR max_installments BETWEEN 1 AND 24),
  CONSTRAINT connect_proposals_warranty_check CHECK (warranty_days IS NULL OR warranty_days BETWEEN 0 AND 3650),
  CONSTRAINT connect_proposals_version_check CHECK (version >= 1),
  CONSTRAINT connect_proposals_sent_shape_check CHECK (status = 'DRAFT'
    OR (sent_at IS NOT NULL AND valid_until IS NOT NULL AND content_hash IS NOT NULL)),
  CONSTRAINT connect_proposals_decline_shape_check CHECK ((status = 'DECLINED') = (decline_reason IS NOT NULL)),
  CONSTRAINT connect_proposals_provenance_check CHECK (jsonb_typeof(provenance) = 'object'
    AND provenance->>'source' IN ('HUMAN', 'AGENT'))
);
CREATE INDEX connect_proposals_request_idx ON connect_proposals (request_id, status);
CREATE INDEX connect_proposals_tenant_idx ON connect_proposals (organization_id, business_unit_id, updated_at DESC);
CREATE INDEX connect_proposals_party_idx ON connect_proposals (party_id, updated_at DESC) WHERE status <> 'DRAFT';
CREATE INDEX connect_proposals_expiry_idx ON connect_proposals (valid_until) WHERE status IN ('SENT', 'VIEWED');
-- Um rascunho e uma versão vigente por empresa; uma aceita por solicitação.
CREATE UNIQUE INDEX connect_proposals_one_draft ON connect_proposals (recipient_id) WHERE status = 'DRAFT';
CREATE UNIQUE INDEX connect_proposals_one_live ON connect_proposals (recipient_id) WHERE status IN ('SENT', 'VIEWED');
CREATE UNIQUE INDEX connect_proposals_one_accepted ON connect_proposals (request_id) WHERE status = 'ACCEPTED';

CREATE TABLE connect_proposal_items (
  id uuid PRIMARY KEY,
  proposal_id uuid NOT NULL REFERENCES connect_proposals(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  position smallint NOT NULL,
  kind varchar(12) NOT NULL,
  description varchar(240) NOT NULL,
  unit varchar(12) NOT NULL DEFAULT 'UN',
  quantity numeric(14, 3) NOT NULL,
  unit_price numeric(14, 2) NOT NULL,
  discount numeric(14, 2) NOT NULL DEFAULT 0,
  total numeric(14, 2) NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_proposal_items_position_key UNIQUE (proposal_id, position),
  CONSTRAINT connect_proposal_items_kind_check CHECK (kind IN ('SERVICE', 'LABOR', 'MATERIAL', 'VISIT', 'FEE')),
  CONSTRAINT connect_proposal_items_position_check CHECK (position BETWEEN 0 AND 99),
  CONSTRAINT connect_proposal_items_values_check CHECK (
    quantity > 0 AND quantity <= 99999 AND unit_price >= 0 AND discount >= 0
    -- Arredondamento comercial (meio para cima) em centavos, igual ao motor.
    AND total = round(quantity * unit_price, 2) - discount AND total >= 0)
);

CREATE TABLE connect_proposal_events (
  id uuid PRIMARY KEY,
  seq bigserial NOT NULL,
  proposal_id uuid NOT NULL REFERENCES connect_proposals(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL,
  request_id uuid NOT NULL,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  actor_side varchar(12) NOT NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action varchar(30) NOT NULL,
  from_status varchar(20),
  to_status varchar(20),
  reason varchar(60),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_proposal_events_actor_check CHECK (actor_side IN ('PARTY', 'COMPANY', 'SYSTEM')),
  CONSTRAINT connect_proposal_events_action_check CHECK (action IN ('CREATED', 'SENT', 'VIEWED', 'SUPERSEDED',
    'WITHDRAWN', 'EXPIRED', 'DECLINED', 'ACCEPTED', 'ADJUSTMENT_REQUESTED', 'OWNERSHIP_MERGED'))
);
CREATE INDEX connect_proposal_events_proposal_idx ON connect_proposal_events (proposal_id, seq);

CREATE TABLE connect_contracts (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES connect_requests(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES connect_request_recipients(id) ON DELETE CASCADE,
  proposal_id uuid NOT NULL REFERENCES connect_proposals(id) ON DELETE RESTRICT,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  business_unit_id uuid NOT NULL REFERENCES business_units(id) ON DELETE RESTRICT,
  status varchar(20) NOT NULL DEFAULT 'ACTIVE',
  stage varchar(20) NOT NULL DEFAULT 'CONTRACTED',
  total numeric(14, 2) NOT NULL,
  currency char(3) NOT NULL DEFAULT 'BRL',
  proposal_version integer NOT NULL,
  proposal_hash char(64) NOT NULL,
  idempotency_key varchar(160) NOT NULL,
  consent_version varchar(40) NOT NULL,
  accepted_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  scheduled_for timestamptz(3),
  completed_at timestamptz(3),
  cancelled_at timestamptz(3),
  cancel_reason varchar(60),
  cancelled_by_side varchar(12),
  row_version integer NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_contracts_proposal_key UNIQUE (proposal_id),
  CONSTRAINT connect_contracts_key UNIQUE (party_id, idempotency_key),
  CONSTRAINT connect_contracts_status_check CHECK (status IN ('ACTIVE', 'COMPLETED', 'CANCELLED')),
  CONSTRAINT connect_contracts_stage_check CHECK (stage IN ('CONTRACTED', 'SCHEDULED', 'IN_SERVICE', 'COMPLETED', 'CANCELLED')),
  CONSTRAINT connect_contracts_cancel_shape_check CHECK ((status = 'CANCELLED') = (cancel_reason IS NOT NULL)),
  CONSTRAINT connect_contracts_side_check CHECK (cancelled_by_side IS NULL OR cancelled_by_side IN ('PARTY', 'COMPANY', 'SYSTEM'))
);
-- Uma contratação ativa (ou concluída) por solicitação.
CREATE UNIQUE INDEX connect_contracts_one_per_request ON connect_contracts (request_id) WHERE status IN ('ACTIVE', 'COMPLETED');
CREATE INDEX connect_contracts_tenant_idx ON connect_contracts (organization_id, business_unit_id, accepted_at DESC);
CREATE INDEX connect_contracts_party_idx ON connect_contracts (party_id, accepted_at DESC);

-- Dados exatos do consumidor: só a empresa contratada, só com a contratação
-- ativa ou concluída. Eliminação do Party apaga o conteúdo.
CREATE TABLE connect_contract_contacts (
  contract_id uuid PRIMARY KEY REFERENCES connect_contracts(id) ON DELETE CASCADE,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  full_name varchar(120),
  email varchar(320),
  phone varchar(20),
  address jsonb,
  consent_version varchar(40) NOT NULL,
  consented_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  redacted_at timestamptz(3),
  CONSTRAINT connect_contract_contacts_shape_check CHECK (redacted_at IS NOT NULL
    OR (full_name IS NOT NULL AND email IS NOT NULL AND phone IS NOT NULL AND address IS NOT NULL)),
  CONSTRAINT connect_contract_contacts_address_check CHECK (address IS NULL OR jsonb_typeof(address) = 'object')
);

CREATE TABLE connect_contract_events (
  id uuid PRIMARY KEY,
  seq bigserial NOT NULL,
  contract_id uuid NOT NULL REFERENCES connect_contracts(id) ON DELETE CASCADE,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  actor_side varchar(12) NOT NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action varchar(30) NOT NULL,
  reason varchar(60),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_contract_events_actor_check CHECK (actor_side IN ('PARTY', 'COMPANY', 'SYSTEM')),
  CONSTRAINT connect_contract_events_action_check CHECK (action IN ('ACCEPTED', 'ERP_CONVERTED', 'SCHEDULED',
    'COMPLETED', 'CANCELLED', 'CONTACT_REDACTED', 'OWNERSHIP_MERGED'))
);
CREATE INDEX connect_contract_events_contract_idx ON connect_contract_events (contract_id, seq);

-- Vínculo rastreável contratação → ERP. Cada etapa grava o id criado, para a
-- retentativa retomar do ponto em que parou sem duplicar.
CREATE TABLE connect_erp_links (
  contract_id uuid PRIMARY KEY REFERENCES connect_contracts(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  business_unit_id uuid NOT NULL,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  customer_reused boolean NOT NULL DEFAULT false,
  quote_id uuid REFERENCES quotes(id) ON DELETE SET NULL,
  operation_id uuid REFERENCES operations(id) ON DELETE SET NULL,
  status varchar(20) NOT NULL DEFAULT 'IN_PROGRESS',
  -- Reserva curta da conversão: duas abas não convertem em paralelo.
  claimed_until timestamptz(3),
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_erp_links_status_check CHECK (status IN ('IN_PROGRESS', 'DONE'))
);

-- Mensagens ligadas a uma versão (linhas de sistema da proposta e pedidos de
-- ajuste), para a conversa mostrar "sobre a versão N".
ALTER TABLE connect_messages ADD COLUMN proposal_id uuid REFERENCES connect_proposals(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
ALTER TABLE connect_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_proposals FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_proposal_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_proposal_items FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_proposal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_proposal_events FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_contracts FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_contract_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_contract_contacts FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_contract_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_contract_events FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_erp_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_erp_links FORCE ROW LEVEL SECURITY;

-- Rascunho é só da empresa; o consumidor vê toda versão enviada (histórico).
CREATE OR REPLACE FUNCTION app_connect_proposal_is_draft(p_proposal_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM connect_proposals WHERE id = p_proposal_id AND status = 'DRAFT')
$$;
CREATE OR REPLACE FUNCTION app_connect_proposal_party_visible(p_proposal_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM connect_proposals WHERE id = p_proposal_id AND status <> 'DRAFT'
                    AND party_id = app_current_party_id())
$$;
CREATE OR REPLACE FUNCTION app_connect_contract_disclosed(p_contract_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM connect_contracts WHERE id = p_contract_id AND status IN ('ACTIVE', 'COMPLETED'))
$$;

CREATE POLICY connect_proposals_party_read ON connect_proposals FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id() AND status <> 'DRAFT'
);
CREATE POLICY connect_proposals_tenant_read ON connect_proposals FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);
-- A empresa cria e edita só rascunhos; o resto é das funções.
CREATE POLICY connect_proposals_tenant_draft_insert ON connect_proposals FOR INSERT WITH CHECK (
  app_current_actor_type() <> 'PARTY' AND status = 'DRAFT'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);
CREATE POLICY connect_proposals_tenant_draft_update ON connect_proposals FOR UPDATE USING (
  app_current_actor_type() <> 'PARTY' AND status = 'DRAFT'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
) WITH CHECK (
  status = 'DRAFT'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);
CREATE POLICY connect_proposals_tenant_draft_delete ON connect_proposals FOR DELETE USING (
  app_current_actor_type() <> 'PARTY' AND status = 'DRAFT'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);

CREATE POLICY connect_proposal_items_party_read ON connect_proposal_items FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND app_connect_proposal_party_visible(proposal_id)
);
CREATE POLICY connect_proposal_items_tenant_read ON connect_proposal_items FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);
CREATE POLICY connect_proposal_items_tenant_draft_write ON connect_proposal_items FOR ALL USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
  AND app_connect_proposal_is_draft(proposal_id)
) WITH CHECK (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
  AND app_connect_proposal_is_draft(proposal_id)
);

CREATE POLICY connect_proposal_events_party_read ON connect_proposal_events FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id() AND action <> 'CREATED'
);
CREATE POLICY connect_proposal_events_tenant_read ON connect_proposal_events FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);

CREATE POLICY connect_contracts_party_read ON connect_contracts FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_contracts_tenant_read ON connect_contracts FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);

CREATE POLICY connect_contract_contacts_party_read ON connect_contract_contacts FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_contract_contacts_tenant_read ON connect_contract_contacts FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
  AND app_connect_contract_disclosed(contract_id)
);

CREATE POLICY connect_contract_events_party_read ON connect_contract_events FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_contract_events_tenant_read ON connect_contract_events FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);

CREATE POLICY connect_erp_links_tenant_all ON connect_erp_links FOR ALL USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
) WITH CHECK (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);

-- ---------------------------------------------------------------------------
-- Guardas
-- ---------------------------------------------------------------------------
-- Rascunho nasce do destinatário: escopo, solicitação e Party vêm de lá (o
-- cliente não escolhe), e a versão é a próxima da linha.
CREATE OR REPLACE FUNCTION app_connect_proposal_fill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rr connect_request_recipients%ROWTYPE;
BEGIN
  SELECT * INTO rr FROM connect_request_recipients WHERE id = NEW.recipient_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'connect_proposals: destinatário inexistente' USING ERRCODE = '23503'; END IF;
  IF NEW.organization_id IS DISTINCT FROM rr.organization_id OR NEW.business_unit_id IS DISTINCT FROM rr.business_unit_id THEN
    RAISE EXCEPTION 'connect_proposals: escopo diferente do destinatário' USING ERRCODE = '42501';
  END IF;
  NEW.request_id := rr.request_id;
  NEW.party_id := rr.party_id;
  NEW.status := 'DRAFT';
  PERFORM pg_advisory_xact_lock(hashtext('connect_proposal:' || rr.id::text));
  SELECT coalesce(max(version), 0) + 1 INTO NEW.version FROM connect_proposals WHERE recipient_id = rr.id;
  RETURN NEW;
END $$;
CREATE TRIGGER connect_proposals_fill BEFORE INSERT ON connect_proposals
  FOR EACH ROW EXECUTE FUNCTION app_connect_proposal_fill();

-- Versão enviada é imutável: só muda o estado (pelas transições válidas) e as
-- marcas de tempo que acompanham cada transição.
CREATE OR REPLACE FUNCTION app_connect_proposal_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.recipient_id IS DISTINCT FROM OLD.recipient_id OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.business_unit_id IS DISTINCT FROM OLD.business_unit_id
     OR NEW.version IS DISTINCT FROM OLD.version OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'connect_proposals: identidade imutável' USING ERRCODE = '23514';
  END IF;
  IF OLD.status <> 'DRAFT' AND (
       NEW.kind, NEW.title, NEW.summary, NEW.currency, NEW.subtotal, NEW.fees_total, NEW.discount,
       NEW.discount_reason, NEW.total, NEW.payment_terms, NEW.payment_methods, NEW.max_installments,
       NEW.valid_until, NEW.earliest_start_date, NEW.availability_note, NEW.estimated_duration,
       NEW.warranty_days, NEW.warranty_terms, NEW.materials_included, NEW.materials_note, NEW.notes,
       NEW.limitations, NEW.provenance, NEW.policy_version, NEW.engine_version, NEW.content_hash)
     IS DISTINCT FROM (
       OLD.kind, OLD.title, OLD.summary, OLD.currency, OLD.subtotal, OLD.fees_total, OLD.discount,
       OLD.discount_reason, OLD.total, OLD.payment_terms, OLD.payment_methods, OLD.max_installments,
       OLD.valid_until, OLD.earliest_start_date, OLD.availability_note, OLD.estimated_duration,
       OLD.warranty_days, OLD.warranty_terms, OLD.materials_included, OLD.materials_note, OLD.notes,
       OLD.limitations, OLD.provenance, OLD.policy_version, OLD.engine_version, OLD.content_hash) THEN
    RAISE EXCEPTION 'connect_proposals: versão enviada é imutável' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'DRAFT' AND NEW.status = 'SENT')
    OR (OLD.status = 'SENT' AND NEW.status = 'VIEWED')
    OR (OLD.status IN ('SENT', 'VIEWED') AND NEW.status IN ('SUPERSEDED', 'WITHDRAWN', 'EXPIRED', 'DECLINED', 'ACCEPTED'))) THEN
    RAISE EXCEPTION 'connect_proposals: transição % -> % inválida', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := clock_timestamp();
  NEW.row_version := OLD.row_version + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER connect_proposals_guard BEFORE UPDATE ON connect_proposals
  FOR EACH ROW EXECUTE FUNCTION app_connect_proposal_guard();

CREATE OR REPLACE FUNCTION app_connect_proposal_item_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p connect_proposals%ROWTYPE; v_id uuid;
BEGIN
  v_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.proposal_id ELSE NEW.proposal_id END;
  SELECT * INTO p FROM connect_proposals WHERE id = v_id;
  -- Apagar a proposta em cascata (rascunho descartado) é permitido.
  IF NOT FOUND THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF p.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'connect_proposal_items: itens de versão enviada são imutáveis' USING ERRCODE = '23514';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    NEW.organization_id := p.organization_id;
    NEW.business_unit_id := p.business_unit_id;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER connect_proposal_items_guard BEFORE INSERT OR UPDATE OR DELETE ON connect_proposal_items
  FOR EACH ROW EXECUTE FUNCTION app_connect_proposal_item_guard();

CREATE OR REPLACE FUNCTION app_connect_contract_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.request_id IS DISTINCT FROM OLD.request_id OR NEW.proposal_id IS DISTINCT FROM OLD.proposal_id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.proposal_hash IS DISTINCT FROM OLD.proposal_hash OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at THEN
    RAISE EXCEPTION 'connect_contracts: termos aceitos são imutáveis' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       OLD.status = 'ACTIVE' AND NEW.status IN ('COMPLETED', 'CANCELLED')) THEN
    RAISE EXCEPTION 'connect_contracts: transição % -> % inválida', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := clock_timestamp();
  NEW.row_version := OLD.row_version + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER connect_contracts_guard BEFORE UPDATE ON connect_contracts
  FOR EACH ROW EXECUTE FUNCTION app_connect_contract_guard();

-- Contratada, a oportunidade não é recusada, não expira e não é cancelada.
-- Única exceção: a eliminação do Party, que cancela a contratação e apaga o
-- contato (a solicitação já chega aqui CANCELLED/PARTY_ERASED).
CREATE OR REPLACE FUNCTION app_connect_recipient_contract_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k connect_contracts%ROWTYPE; v_reason varchar;
BEGIN
  IF NEW.status IN ('DELIVERED', 'ACKNOWLEDGED') THEN RETURN NEW; END IF;
  SELECT * INTO k FROM connect_contracts WHERE recipient_id = NEW.id AND status = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT close_reason INTO v_reason FROM connect_requests WHERE id = NEW.request_id;
  IF v_reason IS DISTINCT FROM 'PARTY_ERASED' THEN
    RAISE EXCEPTION 'CONNECT_OPPORTUNITY_CONTRACTED' USING ERRCODE = 'P0001';
  END IF;
  UPDATE connect_contracts
     SET status = 'CANCELLED', stage = 'CANCELLED', cancel_reason = 'PARTY_ERASED',
         cancelled_by_side = 'SYSTEM', cancelled_at = clock_timestamp()
   WHERE id = k.id;
  INSERT INTO connect_contract_events (id, contract_id, party_id, organization_id, business_unit_id, actor_side, action, reason)
  VALUES (app_uuid_v7(), k.id, k.party_id, k.organization_id, k.business_unit_id, 'SYSTEM', 'CANCELLED', 'PARTY_ERASED');
  RETURN NEW;
END $$;
CREATE TRIGGER connect_request_recipients_contract_guard BEFORE UPDATE OF status ON connect_request_recipients
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION app_connect_recipient_contract_guard();

-- ---------------------------------------------------------------------------
-- Linhas de sistema: o ator de cada fato e a versão da proposta.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_connect_conversation_system(p_conversation_id uuid, p_code text, p_proposal_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c connect_conversations%ROWTYPE;
BEGIN
  UPDATE connect_conversations
     SET last_seq = last_seq + 1, last_message_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp()
   WHERE id = p_conversation_id
  RETURNING * INTO c;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO connect_messages (id, conversation_id, seq, kind, sender_side, party_id, organization_id, business_unit_id,
    system_code, actor_side, proposal_id)
  VALUES (app_uuid_v7(), c.id, c.last_seq, 'SYSTEM', 'SYSTEM', c.party_id, c.organization_id, c.business_unit_id, p_code,
          CASE
            WHEN p_code IN ('CONVERSATION_STARTED', 'READ_ONLY_REQUEST_CANCELLED', 'CLOSED_PARTY_ERASED',
                            'PROPOSAL_DECLINED', 'PROPOSAL_ACCEPTED', 'PROPOSAL_ADJUSTMENT_REQUESTED',
                            'PROPOSAL_NOT_SELECTED') THEN 'PARTY'
            WHEN p_code IN ('READ_ONLY_RECIPIENT_DECLINED', 'PROPOSAL_SENT', 'PROPOSAL_REVISED',
                            'PROPOSAL_WITHDRAWN', 'CONTRACT_SCHEDULED', 'CONTRACT_COMPLETED',
                            'CONTRACT_CANCELLED') THEN 'COMPANY'
          END,
          p_proposal_id);
  RETURN c.last_seq;
END $$;

CREATE OR REPLACE FUNCTION app_connect_conversation_system(p_conversation_id uuid, p_code text)
RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT app_connect_conversation_system(p_conversation_id, p_code, NULL::uuid)
$$;

-- Fato da proposta na conversa (linha + aviso para o outro lado).
CREATE OR REPLACE FUNCTION app_connect_proposal_note(p_recipient_id uuid, p_code text, p_proposal_id uuid, p_audience text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_conv uuid; v_seq bigint;
BEGIN
  SELECT id INTO v_conv FROM connect_conversations WHERE recipient_id = p_recipient_id;
  IF v_conv IS NULL THEN RETURN; END IF;
  v_seq := app_connect_conversation_system(v_conv, p_code, p_proposal_id);
  IF p_audience IS NOT NULL THEN
    INSERT INTO connect_conversation_outbox (id, conversation_id, audience, last_seq, available_at)
    VALUES (app_uuid_v7(), v_conv, p_audience, v_seq, statement_timestamp())
    ON CONFLICT (conversation_id, audience) WHERE processed_at IS NULL DO UPDATE SET last_seq = EXCLUDED.last_seq;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app_connect_proposal_event(
  p connect_proposals, p_actor_side text, p_user_id uuid, p_action text,
  p_from text, p_to text, p_reason text, p_details jsonb
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO connect_proposal_events (id, proposal_id, recipient_id, request_id, party_id, organization_id,
    business_unit_id, actor_side, actor_user_id, action, from_status, to_status, reason, details)
  VALUES (app_uuid_v7(), (p).id, (p).recipient_id, (p).request_id, (p).party_id, (p).organization_id,
    (p).business_unit_id, p_actor_side, p_user_id, p_action, p_from, p_to, p_reason, coalesce(p_details, '{}'::jsonb))
$$;

-- ---------------------------------------------------------------------------
-- Envio: rascunho → SENT. Substitui a versão vigente, registra a ciência
-- implícita (primeira proposta válida) e avisa o consumidor. O conteúdo é
-- conferido contra os itens (totais) e congelado pelo hash.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_connect_proposal_send(
  p_proposal_id uuid, p_organization_id uuid, p_user_id uuid, p_content_hash text
) RETURNS TABLE ("outcome" text, "previousId" uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  p connect_proposals%ROWTYPE; prev connect_proposals%ROWTYPE; rr connect_request_recipients%ROWTYPE;
  v_request_status text; v_n integer; v_sub numeric; v_fee numeric; v_conv uuid; v_prev uuid;
BEGIN
  SELECT * INTO p FROM connect_proposals WHERE id = p_proposal_id AND organization_id = p_organization_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid; RETURN; END IF;
  -- Mesma ordem de travas do aceite: solicitação, destinatário, proposta.
  SELECT status INTO v_request_status FROM connect_requests WHERE id = p.request_id FOR UPDATE;
  SELECT * INTO rr FROM connect_request_recipients WHERE id = p.recipient_id FOR UPDATE;
  SELECT * INTO p FROM connect_proposals WHERE id = p_proposal_id FOR UPDATE;
  IF p.status <> 'DRAFT' THEN
    RETURN QUERY SELECT CASE WHEN p.content_hash = p_content_hash THEN 'REPLAYED' ELSE 'NOT_DRAFT' END, NULL::uuid;
    RETURN;
  END IF;
  IF v_request_status <> 'SUBMITTED' OR rr.status NOT IN ('DELIVERED', 'ACKNOWLEDGED') THEN
    RETURN QUERY SELECT 'OPPORTUNITY_CLOSED'::text, NULL::uuid; RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM connect_contracts WHERE request_id = p.request_id AND status IN ('ACTIVE', 'COMPLETED')) THEN
    RETURN QUERY SELECT 'CONTRACTED'::text, NULL::uuid; RETURN;
  END IF;
  SELECT count(*), coalesce(sum(total) FILTER (WHERE kind <> 'FEE'), 0), coalesce(sum(total) FILTER (WHERE kind = 'FEE'), 0)
    INTO v_n, v_sub, v_fee FROM connect_proposal_items WHERE proposal_id = p.id;
  IF v_n = 0 THEN RETURN QUERY SELECT 'EMPTY'::text, NULL::uuid; RETURN; END IF;
  IF v_sub <> p.subtotal OR v_fee <> p.fees_total THEN
    RETURN QUERY SELECT 'TOTALS_MISMATCH'::text, NULL::uuid; RETURN;
  END IF;
  IF p.valid_until IS NULL OR p.valid_until <= clock_timestamp() + interval '1 hour' THEN
    RETURN QUERY SELECT 'VALIDITY_INVALID'::text, NULL::uuid; RETURN;
  END IF;

  SELECT * INTO prev FROM connect_proposals WHERE recipient_id = p.recipient_id AND status IN ('SENT', 'VIEWED') FOR UPDATE;
  IF FOUND THEN
    UPDATE connect_proposals SET status = 'SUPERSEDED', superseded_at = clock_timestamp(), superseded_by_id = p.id
     WHERE id = prev.id;
    PERFORM app_connect_proposal_event(prev, 'COMPANY', p_user_id, 'SUPERSEDED', prev.status, 'SUPERSEDED', NULL,
      jsonb_build_object('supersededBy', p.id, 'version', p.version));
    v_prev := prev.id;
  END IF;
  UPDATE connect_proposals
     SET status = 'SENT', sent_at = clock_timestamp(), sent_by_user_id = p_user_id, content_hash = p_content_hash
   WHERE id = p.id RETURNING * INTO p;
  PERFORM app_connect_proposal_event(p, 'COMPANY', p_user_id, 'SENT', 'DRAFT', 'SENT', NULL,
    jsonb_build_object('total', p.total, 'contentHash', p.content_hash, 'provenance', p.provenance->>'source'));

  -- Ciência implícita: a primeira proposta válida também é ciência.
  IF rr.status = 'DELIVERED' THEN
    UPDATE connect_request_recipients
       SET status = 'ACKNOWLEDGED', acknowledged_at = clock_timestamp(), acknowledged_by_user_id = p_user_id,
           viewed_at = coalesce(viewed_at, clock_timestamp()), version = version + 1, updated_at = clock_timestamp()
     WHERE id = rr.id;
    INSERT INTO connect_request_events (id, request_id, recipient_id, party_id, organization_id, business_unit_id,
      actor_kind, actor_user_id, action, from_status, to_status, reason)
    VALUES (app_uuid_v7(), rr.request_id, rr.id, rr.party_id, rr.organization_id, rr.business_unit_id,
      'USER', p_user_id, 'ACKNOWLEDGED', 'DELIVERED', 'ACKNOWLEDGED', 'IMPLICIT_FIRST_PROPOSAL');
    SELECT id INTO v_conv FROM connect_conversations WHERE recipient_id = rr.id;
    IF v_conv IS NOT NULL THEN
      INSERT INTO connect_conversation_events (id, conversation_id, party_id, organization_id, business_unit_id,
        actor_side, actor_user_id, action, reason)
      VALUES (app_uuid_v7(), v_conv, rr.party_id, rr.organization_id, rr.business_unit_id, 'COMPANY', p_user_id,
        'IMPLICIT_ACKNOWLEDGED', 'FIRST_PROPOSAL');
    END IF;
  END IF;
  PERFORM app_connect_proposal_note(rr.id, CASE WHEN v_prev IS NULL THEN 'PROPOSAL_SENT' ELSE 'PROPOSAL_REVISED' END,
    p.id, 'PARTY');
  RETURN QUERY SELECT 'SENT'::text, v_prev;
END $$;

-- Primeira abertura pelo consumidor.
CREATE OR REPLACE FUNCTION app_connect_proposal_view(p_proposal_id uuid, p_party_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p connect_proposals%ROWTYPE;
BEGIN
  UPDATE connect_proposals SET status = 'VIEWED', viewed_at = clock_timestamp()
   WHERE id = p_proposal_id AND party_id = p_party_id AND status = 'SENT'
  RETURNING * INTO p;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM app_connect_proposal_event(p, 'PARTY', NULL, 'VIEWED', 'SENT', 'VIEWED', NULL, NULL);
  RETURN true;
END $$;

-- Retirada pela empresa (a versão vigente deixa de valer).
CREATE OR REPLACE FUNCTION app_connect_proposal_withdraw(
  p_proposal_id uuid, p_organization_id uuid, p_user_id uuid, p_reason text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p connect_proposals%ROWTYPE; v_from text;
BEGIN
  SELECT * INTO p FROM connect_proposals WHERE id = p_proposal_id AND organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND OR p.status = 'DRAFT' THEN RETURN 'NOT_FOUND'; END IF;
  IF p.status = 'WITHDRAWN' THEN RETURN 'REPLAYED'; END IF;
  IF p.status NOT IN ('SENT', 'VIEWED') THEN RETURN 'NOT_LIVE'; END IF;
  v_from := p.status;
  UPDATE connect_proposals SET status = 'WITHDRAWN', withdrawn_at = clock_timestamp(), withdraw_reason = p_reason
   WHERE id = p.id RETURNING * INTO p;
  PERFORM app_connect_proposal_event(p, 'COMPANY', p_user_id, 'WITHDRAWN', v_from, 'WITHDRAWN', NULL, NULL);
  PERFORM app_connect_proposal_note(p.recipient_id, 'PROPOSAL_WITHDRAWN', p.id, 'PARTY');
  RETURN 'WITHDRAWN';
END $$;

-- Recusa pelo consumidor. A empresa pode mandar outra versão depois.
CREATE OR REPLACE FUNCTION app_connect_proposal_decline(
  p_proposal_id uuid, p_party_id uuid, p_reason text, p_note text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p connect_proposals%ROWTYPE; v_from text;
BEGIN
  SELECT * INTO p FROM connect_proposals WHERE id = p_proposal_id AND party_id = p_party_id FOR UPDATE;
  IF NOT FOUND OR p.status = 'DRAFT' THEN RETURN 'NOT_FOUND'; END IF;
  IF p.status = 'DECLINED' THEN RETURN 'REPLAYED'; END IF;
  IF p.status NOT IN ('SENT', 'VIEWED') THEN RETURN 'NOT_LIVE'; END IF;
  v_from := p.status;
  UPDATE connect_proposals
     SET status = 'DECLINED', decided_at = clock_timestamp(), decline_reason = p_reason, decline_note = p_note
   WHERE id = p.id RETURNING * INTO p;
  PERFORM app_connect_proposal_event(p, 'PARTY', NULL, 'DECLINED', v_from, 'DECLINED', p_reason, NULL);
  PERFORM app_connect_proposal_note(p.recipient_id, 'PROPOSAL_DECLINED', p.id, 'COMPANY');
  RETURN 'DECLINED';
END $$;

-- Pedido de ajuste: a mensagem já foi enviada pela conversa; aqui ela é
-- ligada à versão e o fato fica no histórico da proposta.
CREATE OR REPLACE FUNCTION app_connect_proposal_adjustment(
  p_proposal_id uuid, p_party_id uuid, p_message_id uuid
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p connect_proposals%ROWTYPE;
BEGIN
  SELECT * INTO p FROM connect_proposals WHERE id = p_proposal_id AND party_id = p_party_id FOR UPDATE;
  IF NOT FOUND OR p.status = 'DRAFT' THEN RETURN 'NOT_FOUND'; END IF;
  IF p.status NOT IN ('SENT', 'VIEWED') THEN RETURN 'NOT_LIVE'; END IF;
  -- Repetição (mesma mensagem já ligada a esta versão): nada de novo.
  IF EXISTS (SELECT 1 FROM connect_messages WHERE id = p_message_id AND proposal_id = p.id) THEN
    RETURN 'REQUESTED';
  END IF;
  UPDATE connect_messages SET proposal_id = p.id
   WHERE id = p_message_id AND party_id = p_party_id AND sender_side = 'PARTY' AND proposal_id IS NULL;
  IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
  UPDATE connect_proposals SET adjustment_requested_at = clock_timestamp() WHERE id = p.id RETURNING * INTO p;
  PERFORM app_connect_proposal_event(p, 'PARTY', NULL, 'ADJUSTMENT_REQUESTED', p.status, p.status, NULL,
    jsonb_build_object('messageId', p_message_id));
  RETURN 'REQUESTED';
END $$;

-- ---------------------------------------------------------------------------
-- Aceite: transacional, idempotente pela chave do consumidor e serializado
-- pela trava da solicitação (duas aceitações concorrentes → uma contratação).
-- O consumidor confirma exatamente o conteúdo que viu (hash).
-- Conta verificada é conferida pelo serviço antes desta chamada; a
-- elegibilidade da empresa, aqui, pela marca do perfil (o definer não lê o billing).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_connect_proposal_accept(
  p_proposal_id uuid, p_party_id uuid, p_idempotency_key text, p_content_hash text,
  p_contact jsonb, p_consent_version text, p_contract_id uuid
) RETURNS TABLE ("outcome" text, "contractId" uuid, "replayed" boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  p connect_proposals%ROWTYPE; rr connect_request_recipients%ROWTYPE; k connect_contracts%ROWTYPE;
  v_request_status text; other connect_proposals%ROWTYPE; v_from text;
BEGIN
  SELECT * INTO p FROM connect_proposals WHERE id = p_proposal_id AND party_id = p_party_id AND status <> 'DRAFT';
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid, false; RETURN; END IF;
  SELECT status INTO v_request_status FROM connect_requests WHERE id = p.request_id FOR UPDATE;
  SELECT * INTO rr FROM connect_request_recipients WHERE id = p.recipient_id FOR UPDATE;
  SELECT * INTO p FROM connect_proposals WHERE id = p_proposal_id FOR UPDATE;

  SELECT * INTO k FROM connect_contracts WHERE party_id = p_party_id AND idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN QUERY SELECT CASE WHEN k.proposal_id = p.id THEN 'ACCEPTED' ELSE 'IDEMPOTENCY_MISMATCH' END,
      CASE WHEN k.proposal_id = p.id THEN k.id END, true;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM connect_contracts WHERE request_id = p.request_id AND status IN ('ACTIVE', 'COMPLETED')) THEN
    RETURN QUERY SELECT 'ALREADY_CONTRACTED'::text, NULL::uuid, false; RETURN;
  END IF;
  IF p.status IN ('SENT', 'VIEWED') AND p.valid_until <= clock_timestamp() THEN
    v_from := p.status;
    UPDATE connect_proposals SET status = 'EXPIRED', expired_at = clock_timestamp() WHERE id = p.id RETURNING * INTO p;
    PERFORM app_connect_proposal_event(p, 'SYSTEM', NULL, 'EXPIRED', v_from, 'EXPIRED', 'VALIDITY', NULL);
    PERFORM app_connect_proposal_note(p.recipient_id, 'PROPOSAL_EXPIRED', p.id, NULL);
  END IF;
  IF p.status NOT IN ('SENT', 'VIEWED') THEN
    RETURN QUERY SELECT p.status::text, NULL::uuid, false; RETURN;
  END IF;
  IF p.content_hash IS DISTINCT FROM p_content_hash THEN
    RETURN QUERY SELECT 'STALE'::text, NULL::uuid, false; RETURN;
  END IF;
  IF v_request_status <> 'SUBMITTED' OR rr.status NOT IN ('DELIVERED', 'ACKNOWLEDGED') THEN
    RETURN QUERY SELECT 'OPPORTUNITY_CLOSED'::text, NULL::uuid, false; RETURN;
  END IF;
  -- Elegibilidade comercial da empresa, revalidada aqui: a mesma marca que
  -- a descoberta usa (o worker a renova; mudança de assinatura a invalida na
  -- hora). Despublicar o perfil não cancela propostas já enviadas.
  IF NOT EXISTS (
    SELECT 1 FROM connect_business_profiles bp
      JOIN organizations o ON o.id = bp.organization_id
      JOIN business_units u ON u.id = bp.business_unit_id
     WHERE bp.id = rr.profile_id AND bp.eligible_until > statement_timestamp()
       AND o.deleted_at IS NULL AND o.status <> 'SUSPENDED' AND o.data_purge_started_at IS NULL
       AND u.deleted_at IS NULL AND u.status = 'ACTIVE') THEN
    RETURN QUERY SELECT 'COMPANY_INELIGIBLE'::text, NULL::uuid, false; RETURN;
  END IF;

  v_from := p.status;
  UPDATE connect_proposals SET status = 'ACCEPTED', decided_at = clock_timestamp() WHERE id = p.id RETURNING * INTO p;
  PERFORM app_connect_proposal_event(p, 'PARTY', NULL, 'ACCEPTED', v_from, 'ACCEPTED', NULL,
    jsonb_build_object('contractId', p_contract_id, 'total', p.total));
  INSERT INTO connect_contracts (id, request_id, recipient_id, proposal_id, party_id, organization_id, business_unit_id,
    total, currency, proposal_version, proposal_hash, idempotency_key, consent_version)
  VALUES (p_contract_id, p.request_id, p.recipient_id, p.id, p.party_id, p.organization_id, p.business_unit_id,
    p.total, p.currency, p.version, p.content_hash, p_idempotency_key, p_consent_version);
  INSERT INTO connect_contract_contacts (contract_id, party_id, organization_id, business_unit_id,
    full_name, email, phone, address, consent_version)
  VALUES (p_contract_id, p.party_id, p.organization_id, p.business_unit_id,
    p_contact->>'fullName', p_contact->>'email', p_contact->>'phone', p_contact->'address', p_consent_version);
  INSERT INTO connect_contract_events (id, contract_id, party_id, organization_id, business_unit_id, actor_side, action, details)
  VALUES (app_uuid_v7(), p_contract_id, p.party_id, p.organization_id, p.business_unit_id, 'PARTY', 'ACCEPTED',
    jsonb_build_object('proposalId', p.id, 'version', p.version, 'total', p.total));

  -- Destinatários concorrentes (envio regional, CN-07): a versão vigente de
  -- cada um deixa de valer. Ninguém vê o preço do outro.
  FOR other IN
    SELECT * FROM connect_proposals
     WHERE request_id = p.request_id AND id <> p.id AND status IN ('SENT', 'VIEWED') FOR UPDATE
  LOOP
    UPDATE connect_proposals
       SET status = 'DECLINED', decided_at = clock_timestamp(), decline_reason = 'ANOTHER_PROPOSAL_ACCEPTED'
     WHERE id = other.id;
    PERFORM app_connect_proposal_event(other, 'SYSTEM', NULL, 'DECLINED', other.status, 'DECLINED',
      'ANOTHER_PROPOSAL_ACCEPTED', NULL);
    PERFORM app_connect_proposal_note(other.recipient_id, 'PROPOSAL_NOT_SELECTED', other.id, 'COMPANY');
  END LOOP;
  PERFORM app_connect_proposal_note(p.recipient_id, 'PROPOSAL_ACCEPTED', p.id, 'COMPANY');
  RETURN QUERY SELECT 'ACCEPTED'::text, p_contract_id, false;
END $$;

-- Validade vencida (worker).
CREATE OR REPLACE FUNCTION app_connect_proposal_expire(p_limit integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec connect_proposals%ROWTYPE; n integer := 0;
BEGIN
  FOR rec IN
    SELECT * FROM connect_proposals
     WHERE status IN ('SENT', 'VIEWED') AND valid_until <= statement_timestamp()
     ORDER BY valid_until LIMIT least(greatest(coalesce(p_limit, 100), 1), 500) FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE connect_proposals SET status = 'EXPIRED', expired_at = clock_timestamp() WHERE id = rec.id;
    PERFORM app_connect_proposal_event(rec, 'SYSTEM', NULL, 'EXPIRED', rec.status, 'EXPIRED', 'VALIDITY', NULL);
    PERFORM app_connect_proposal_note(rec.recipient_id, 'PROPOSAL_EXPIRED', rec.id, 'PARTY');
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Acompanhamento pela empresa contratada: agenda, conversão ERP, conclusão e
-- cancelamento (com motivo). O consumidor acompanha pelos eventos.
CREATE OR REPLACE FUNCTION app_connect_contract_update(
  p_contract_id uuid, p_organization_id uuid, p_user_id uuid, p_action text,
  p_scheduled_for timestamptz, p_reason text, p_details jsonb
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k connect_contracts%ROWTYPE;
BEGIN
  SELECT * INTO k FROM connect_contracts WHERE id = p_contract_id AND organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
  IF k.status <> 'ACTIVE' THEN
    RETURN CASE WHEN (p_action = 'COMPLETE' AND k.status = 'COMPLETED') OR (p_action = 'CANCEL' AND k.status = 'CANCELLED')
                THEN 'REPLAYED' ELSE 'NOT_ACTIVE' END;
  END IF;
  IF p_action = 'SCHEDULE' THEN
    UPDATE connect_contracts SET stage = 'SCHEDULED', scheduled_for = p_scheduled_for WHERE id = k.id;
    PERFORM app_connect_proposal_note(k.recipient_id, 'CONTRACT_SCHEDULED', k.proposal_id, 'PARTY');
  ELSIF p_action = 'ERP_CONVERTED' THEN
    UPDATE connect_contracts
       SET stage = CASE WHEN coalesce(p_scheduled_for, k.scheduled_for) IS NOT NULL THEN 'SCHEDULED' ELSE 'IN_SERVICE' END,
           scheduled_for = coalesce(p_scheduled_for, k.scheduled_for)
     WHERE id = k.id;
  ELSIF p_action = 'COMPLETE' THEN
    UPDATE connect_contracts SET status = 'COMPLETED', stage = 'COMPLETED', completed_at = clock_timestamp() WHERE id = k.id;
    PERFORM app_connect_proposal_note(k.recipient_id, 'CONTRACT_COMPLETED', k.proposal_id, 'PARTY');
  ELSIF p_action = 'CANCEL' THEN
    UPDATE connect_contracts
       SET status = 'CANCELLED', stage = 'CANCELLED', cancelled_at = clock_timestamp(),
           cancel_reason = coalesce(p_reason, 'COMPANY_CANCELLED'), cancelled_by_side = 'COMPANY'
     WHERE id = k.id;
    PERFORM app_connect_proposal_note(k.recipient_id, 'CONTRACT_CANCELLED', k.proposal_id, 'PARTY');
  ELSE
    RETURN 'INVALID_ACTION';
  END IF;
  INSERT INTO connect_contract_events (id, contract_id, party_id, organization_id, business_unit_id,
    actor_side, actor_user_id, action, reason, details)
  VALUES (app_uuid_v7(), k.id, k.party_id, k.organization_id, k.business_unit_id, 'COMPANY', p_user_id,
    CASE p_action WHEN 'SCHEDULE' THEN 'SCHEDULED' WHEN 'ERP_CONVERTED' THEN 'ERP_CONVERTED'
                  WHEN 'COMPLETE' THEN 'COMPLETED' ELSE 'CANCELLED' END,
    p_reason, coalesce(p_details, '{}'::jsonb)
      || CASE WHEN p_scheduled_for IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('scheduledFor', p_scheduled_for) END);
  RETURN 'UPDATED';
END $$;

-- ---------------------------------------------------------------------------
-- Party: fusão (visitante → conta) move propostas e contratações; eliminação
-- apaga o contato exato (a contratação ativa já foi cancelada pela guarda).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_connect_party_lifecycle_cn05() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.status = 'MERGED' AND NEW.merged_into_id IS NOT NULL AND OLD.status IS DISTINCT FROM 'MERGED' THEN
    UPDATE connect_proposals SET party_id = NEW.merged_into_id WHERE party_id = OLD.id;
    UPDATE connect_proposal_events SET party_id = NEW.merged_into_id WHERE party_id = OLD.id;
    UPDATE connect_contract_contacts SET party_id = NEW.merged_into_id WHERE party_id = OLD.id;
    UPDATE connect_contract_events SET party_id = NEW.merged_into_id WHERE party_id = OLD.id;
    WITH moved AS (
      UPDATE connect_contracts SET party_id = NEW.merged_into_id WHERE party_id = OLD.id
      RETURNING id, party_id, organization_id, business_unit_id)
    INSERT INTO connect_contract_events (id, contract_id, party_id, organization_id, business_unit_id, actor_side, action)
    SELECT app_uuid_v7(), id, party_id, organization_id, business_unit_id, 'SYSTEM', 'OWNERSHIP_MERGED' FROM moved;
  ELSIF NEW.status = 'DELETED' AND OLD.status IS DISTINCT FROM 'DELETED' THEN
    WITH redacted AS (
      UPDATE connect_contract_contacts
         SET full_name = NULL, email = NULL, phone = NULL, address = NULL, redacted_at = clock_timestamp()
       WHERE party_id = OLD.id AND redacted_at IS NULL
      RETURNING contract_id, party_id, organization_id, business_unit_id)
    INSERT INTO connect_contract_events (id, contract_id, party_id, organization_id, business_unit_id, actor_side, action, reason)
    SELECT app_uuid_v7(), contract_id, party_id, organization_id, business_unit_id, 'SYSTEM', 'CONTACT_REDACTED', 'PARTY_ERASED'
      FROM redacted;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER parties_connect_cn05_lifecycle AFTER UPDATE OF status ON parties
  FOR EACH ROW EXECUTE FUNCTION app_connect_party_lifecycle_cn05();

-- ---------------------------------------------------------------------------
-- CN-03 redefinido: cancelamento e expiração respeitam a contratação ativa
-- (cópia fiel do CN-03 com uma condição a mais em cada uma).
-- ---------------------------------------------------------------------------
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
  -- CN-05: contratada, a solicitação não é cancelada por aqui.
  IF EXISTS (SELECT 1 FROM connect_contracts WHERE request_id = p_request_id AND status = 'ACTIVE') THEN
    RETURN QUERY SELECT 'CONTRACTED'::text, false; RETURN;
  END IF;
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
       -- CN-05: contratação ativa segura a solicitação aberta.
       AND NOT EXISTS (SELECT 1 FROM connect_contracts k WHERE k.request_id = connect_requests.id AND k.status = 'ACTIVE')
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

-- ---------------------------------------------------------------------------
-- Papel definer e privilégios
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON connect_proposals TO orbit_connect_definer;
GRANT SELECT ON connect_proposal_items TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE ON connect_proposal_events TO orbit_connect_definer;
GRANT USAGE ON SEQUENCE connect_proposal_events_seq_seq TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE ON connect_contracts TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE ON connect_contract_contacts TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE ON connect_contract_events TO orbit_connect_definer;
GRANT USAGE ON SEQUENCE connect_contract_events_seq_seq TO orbit_connect_definer;
CREATE POLICY connect_proposals_definer ON connect_proposals FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_proposal_items_definer ON connect_proposal_items FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_proposal_events_definer ON connect_proposal_events FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_contracts_definer ON connect_contracts FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_contract_contacts_definer ON connect_contract_contacts FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_contract_events_definer ON connect_contract_events FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);

ALTER FUNCTION app_connect_proposal_is_draft(uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_party_visible(uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_contract_disclosed(uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_fill() OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_item_guard() OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_recipient_contract_guard() OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_system(uuid, text, uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_system(uuid, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_note(uuid, text, uuid, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_event(connect_proposals, text, uuid, text, text, text, text, jsonb) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_send(uuid, uuid, uuid, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_view(uuid, uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_withdraw(uuid, uuid, uuid, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_decline(uuid, uuid, text, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_adjustment(uuid, uuid, uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_accept(uuid, uuid, text, text, jsonb, text, uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_proposal_expire(integer) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_contract_update(uuid, uuid, uuid, text, timestamptz, text, jsonb) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_party_lifecycle_cn05() OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_request_cancel(uuid, uuid, integer, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_request_expire(integer) OWNER TO orbit_connect_definer;

REVOKE ALL ON FUNCTION app_connect_proposal_fill() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_proposal_item_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_recipient_contract_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_conversation_system(uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_conversation_system(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_proposal_note(uuid, text, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_proposal_event(connect_proposals, text, uuid, text, text, text, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_proposal_send(uuid, uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_proposal_view(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_proposal_withdraw(uuid, uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_proposal_decline(uuid, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_proposal_adjustment(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_proposal_accept(uuid, uuid, text, text, jsonb, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_proposal_expire(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_contract_update(uuid, uuid, uuid, text, timestamptz, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_party_lifecycle_cn05() FROM PUBLIC;
-- Funções internas chamadas por outras funções do definer.
GRANT EXECUTE ON FUNCTION app_connect_conversation_system(uuid, text, uuid) TO orbit_connect_definer;
GRANT EXECUTE ON FUNCTION app_connect_conversation_system(uuid, text) TO orbit_connect_definer;
GRANT EXECUTE ON FUNCTION app_connect_proposal_note(uuid, text, uuid, text) TO orbit_connect_definer;
GRANT EXECUTE ON FUNCTION app_connect_proposal_event(connect_proposals, text, uuid, text, text, text, text, jsonb) TO orbit_connect_definer;
REVOKE ALL ON FUNCTION app_connect_proposal_is_draft(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_proposal_party_visible(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_contract_disclosed(uuid) FROM PUBLIC;
-- O runtime recebe EXECUTE das funções de política e das transições por
-- provision-database-roles (runtimeDefinerFunctions).

-- ---------------------------------------------------------------------------
-- Permissões do CN-05: compor e enviar propostas; converter a contratação
-- no ERP. Mesma rota de plano do Connect (todos os planos com o Connect,
-- inclusive Essencial e trial). Administradores recebem as duas; o
-- proprietário já tem '*'. Sobrescritas explícitas de membros não mudam.
-- ---------------------------------------------------------------------------
UPDATE plans
   SET capabilities = (SELECT ARRAY(SELECT DISTINCT x FROM unnest(capabilities ||
         ARRAY['connect.proposal.manage', 'connect.contract.convert']::varchar[]) x ORDER BY 1))
 WHERE 'connect.request.read' = ANY (capabilities);

UPDATE organization_subscriptions
   SET entitlements_snapshot = jsonb_set(entitlements_snapshot, '{routeCapabilities}',
         (SELECT to_jsonb(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(entitlements_snapshot->'routeCapabilities'
           || '["connect.proposal.manage","connect.contract.convert"]'::jsonb) x ORDER BY 1))))
 WHERE jsonb_typeof(entitlements_snapshot->'routeCapabilities') = 'array'
   AND (entitlements_snapshot->'routeCapabilities') ? 'connect.request.read'
   AND NOT (entitlements_snapshot->'routeCapabilities') ? 'connect.proposal.manage';

UPDATE organization_subscriptions
   SET pending_entitlements_snapshot = jsonb_set(pending_entitlements_snapshot, '{routeCapabilities}',
         (SELECT to_jsonb(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(pending_entitlements_snapshot->'routeCapabilities'
           || '["connect.proposal.manage","connect.contract.convert"]'::jsonb) x ORDER BY 1))))
 WHERE jsonb_typeof(pending_entitlements_snapshot->'routeCapabilities') = 'array'
   AND (pending_entitlements_snapshot->'routeCapabilities') ? 'connect.request.read'
   AND NOT (pending_entitlements_snapshot->'routeCapabilities') ? 'connect.proposal.manage';

UPDATE roles
   SET permissions = (SELECT ARRAY(SELECT DISTINCT x FROM unnest(permissions ||
         ARRAY['connect.proposal.manage', 'connect.contract.convert']::varchar[]) x ORDER BY 1)),
       updated_at = now()
 WHERE organization_id IS NOT NULL
   AND key = 'ADMINISTRATOR'
   AND NOT ('connect.proposal.manage' = ANY (permissions));
