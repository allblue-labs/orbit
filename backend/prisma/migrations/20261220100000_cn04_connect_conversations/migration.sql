-- CN-04 — Conversas contextualizadas do Orbit Connect.
--
-- Uma conversa existe para UM destinatário de UMA solicitação: nasce na
-- entrega (gatilho no destinatário) e segue o estado dele. Não há conversa
-- solta, nem conversa entre empresas, nem conversa sem solicitação.
--
-- Regras de ciclo de vida (fonte de verdade: o destinatário do CN-03):
--   * criada      — na entrega do destinatário (DELIVERED);
--   * aberta      — solicitação SUBMITTED ∧ destinatário DELIVERED/ACKNOWLEDGED;
--   * só leitura  — destinatário recusou, expirou ou foi cancelado (o
--                   consumidor cancelou, a solicitação venceu ou o titular foi
--                   eliminado): ninguém envia; a empresa perde o conteúdo
--                   escrito pelo consumidor (mesma regra de privacidade do
--                   CN-03 para descrição, região e fotos);
--   * encerrada   — retenção vencida ou titular eliminado: corpos e anexos
--                   são apagados; ficam metadados e auditoria.
-- Nenhuma perda de elegibilidade reabre nada: só a entrega abre conversa.
--
-- Escritas que cruzam consumidor e empresa (enviar, denunciar, encerrar)
-- passam por funções SECURITY DEFINER de orbit_connect_definer, que
-- revalidam o contexto da requisição dentro do banco.

-- ---------------------------------------------------------------------------
-- Termos do prestador: aceite versionado, só inclusão (B-06: os textos
-- definitivos ainda não foram publicados; a exigência fica desligada até lá).
-- ---------------------------------------------------------------------------
CREATE TABLE connect_provider_terms_acceptances (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  terms_version varchar(40) NOT NULL,
  terms_sha256 char(64) NOT NULL,
  idempotency_key varchar(160) NOT NULL,
  accepted_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_provider_terms_version_key UNIQUE (organization_id, terms_version),
  CONSTRAINT connect_provider_terms_idempotency_key UNIQUE (organization_id, idempotency_key),
  CONSTRAINT connect_provider_terms_version_check CHECK (terms_version ~ '^[A-Za-z0-9._-]{1,40}$')
);
CREATE INDEX connect_provider_terms_org_idx ON connect_provider_terms_acceptances (organization_id, accepted_at DESC);

-- ---------------------------------------------------------------------------
-- Conversa, participantes, mensagens, anexos, eventos, denúncias e avisos.
-- ---------------------------------------------------------------------------
CREATE TABLE connect_conversations (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES connect_requests(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES connect_request_recipients(id) ON DELETE CASCADE,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'OPEN',
  status_reason varchar(40),
  last_seq bigint NOT NULL DEFAULT 0,
  last_message_at timestamptz(3),
  party_message_count integer NOT NULL DEFAULT 0,
  company_message_count integer NOT NULL DEFAULT 0,
  read_only_at timestamptz(3),
  closed_at timestamptz(3),
  contract_version smallint NOT NULL DEFAULT 1,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_conversations_recipient_key UNIQUE (recipient_id),
  CONSTRAINT connect_conversations_unit_fk FOREIGN KEY (business_unit_id, organization_id)
    REFERENCES business_units(id, organization_id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT connect_conversations_status_check CHECK (status IN ('OPEN', 'READ_ONLY', 'CLOSED')),
  CONSTRAINT connect_conversations_reason_check CHECK ((status = 'OPEN') = (status_reason IS NULL)),
  CONSTRAINT connect_conversations_counts_check CHECK (last_seq >= 0 AND party_message_count >= 0 AND company_message_count >= 0)
);
CREATE INDEX connect_conversations_party_idx ON connect_conversations (party_id, last_message_at DESC NULLS LAST, id);
CREATE INDEX connect_conversations_tenant_idx ON connect_conversations (organization_id, business_unit_id, last_message_at DESC NULLS LAST, id);
CREATE INDEX connect_conversations_request_idx ON connect_conversations (request_id);
CREATE INDEX connect_conversations_retention_idx ON connect_conversations (read_only_at) WHERE status = 'READ_ONLY';

-- Um participante por lado: o consumidor (Party) e a empresa (organização +
-- unidade). O ponteiro de leitura só avança e nunca passa da última mensagem.
CREATE TABLE connect_conversation_participants (
  conversation_id uuid NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
  side varchar(12) NOT NULL,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  last_read_seq bigint NOT NULL DEFAULT 0,
  last_read_at timestamptz(3),
  last_read_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  joined_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_conversation_participants_pkey PRIMARY KEY (conversation_id, side),
  CONSTRAINT connect_conversation_participants_side_check CHECK (side IN ('PARTY', 'COMPANY')),
  CONSTRAINT connect_conversation_participants_read_check CHECK (last_read_seq >= 0)
);
CREATE INDEX connect_conversation_participants_party_idx ON connect_conversation_participants (party_id);

CREATE TABLE connect_messages (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
  seq bigint NOT NULL,
  kind varchar(10) NOT NULL,
  sender_side varchar(12) NOT NULL,
  sender_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  body varchar(2000),
  system_code varchar(40),
  -- Lado que causou a linha de sistema (NULL = a plataforma). Não conta como
  -- não lida para quem a causou.
  actor_side varchar(12),
  client_key varchar(100),
  payload_hash char(64),
  attachment_count smallint NOT NULL DEFAULT 0,
  redacted_at timestamptz(3),
  redaction_reason varchar(40),
  contract_version smallint NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_messages_seq_key UNIQUE (conversation_id, seq),
  CONSTRAINT connect_messages_kind_check CHECK (kind IN ('TEXT', 'SYSTEM')),
  CONSTRAINT connect_messages_side_check CHECK (sender_side IN ('PARTY', 'COMPANY', 'SYSTEM')),
  CONSTRAINT connect_messages_system_shape_check CHECK ((kind = 'SYSTEM') = (sender_side = 'SYSTEM')
    AND (kind <> 'SYSTEM' OR system_code IS NOT NULL)),
  CONSTRAINT connect_messages_user_shape_check CHECK (sender_side = 'COMPANY' OR sender_user_id IS NULL),
  CONSTRAINT connect_messages_actor_check CHECK (actor_side IS NULL
    OR (kind = 'SYSTEM' AND actor_side IN ('PARTY', 'COMPANY'))),
  CONSTRAINT connect_messages_content_check CHECK (kind <> 'TEXT' OR redacted_at IS NOT NULL
    OR body IS NOT NULL OR attachment_count > 0),
  CONSTRAINT connect_messages_attachments_check CHECK (attachment_count BETWEEN 0 AND 3),
  CONSTRAINT connect_messages_seq_check CHECK (seq >= 1)
);
CREATE UNIQUE INDEX connect_messages_client_key ON connect_messages (conversation_id, sender_side, client_key)
  WHERE client_key IS NOT NULL;
CREATE INDEX connect_messages_party_idx ON connect_messages (party_id);
CREATE INDEX connect_messages_rate_idx ON connect_messages (conversation_id, sender_side, created_at);

-- Anexos: imagem reprocessada (sem EXIF/GPS, WebP) ou PDF reconstruído (sem
-- scripts, formulários, anexos embutidos nem metadados). Bucket privado;
-- nenhuma URL pública: o conteúdo passa pela API autorizada.
CREATE TABLE connect_message_attachments (
  id uuid PRIMARY KEY,
  message_id uuid NOT NULL REFERENCES connect_messages(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
  sender_side varchar(12) NOT NULL,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  bucket varchar(120) NOT NULL,
  object_key varchar(400) NOT NULL,
  mime_type varchar(40) NOT NULL,
  byte_size integer NOT NULL,
  sha256 char(64) NOT NULL,
  file_name varchar(120) NOT NULL,
  page_count smallint,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_message_attachments_object_key UNIQUE (bucket, object_key),
  CONSTRAINT connect_message_attachments_side_check CHECK (sender_side IN ('PARTY', 'COMPANY')),
  CONSTRAINT connect_message_attachments_mime_check CHECK (mime_type IN ('image/webp', 'application/pdf')),
  CONSTRAINT connect_message_attachments_size_check CHECK (byte_size BETWEEN 1 AND 5000000),
  CONSTRAINT connect_message_attachments_pages_check CHECK (
    (mime_type = 'application/pdf') = (page_count IS NOT NULL) AND (page_count IS NULL OR page_count BETWEEN 1 AND 20))
);
CREATE INDEX connect_message_attachments_message_idx ON connect_message_attachments (message_id);
CREATE INDEX connect_message_attachments_conversation_idx ON connect_message_attachments (conversation_id, created_at);
CREATE INDEX connect_message_attachments_party_idx ON connect_message_attachments (party_id);

-- Auditoria (só inclusão, pelas funções). Sem conteúdo de mensagem.
CREATE TABLE connect_conversation_events (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  actor_side varchar(12) NOT NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action varchar(30) NOT NULL,
  message_id uuid,
  reason varchar(40),
  contract_version smallint NOT NULL DEFAULT 1,
  seq bigserial NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_conversation_events_side_check CHECK (actor_side IN ('PARTY', 'COMPANY', 'SYSTEM')),
  CONSTRAINT connect_conversation_events_action_check CHECK (action IN
    ('CREATED', 'MESSAGE_SENT', 'IMPLICIT_ACKNOWLEDGED', 'REPORTED', 'READ_ONLY', 'CLOSED',
     'CONTENT_PURGED', 'OWNERSHIP_MERGED', 'ERASED'))
);
CREATE INDEX connect_conversation_events_conversation_idx ON connect_conversation_events (conversation_id, seq);
CREATE INDEX connect_conversation_events_party_idx ON connect_conversation_events (party_id);

-- Denúncia de comunicação abusiva. Quem denuncia vê a própria denúncia; a
-- revisão é da plataforma (fora do runtime).
CREATE TABLE connect_conversation_reports (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
  message_id uuid REFERENCES connect_messages(id) ON DELETE SET NULL,
  reporter_side varchar(12) NOT NULL,
  reporter_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  party_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  reason varchar(30) NOT NULL,
  note varchar(500),
  status varchar(12) NOT NULL DEFAULT 'OPEN',
  idempotency_key varchar(160) NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_conversation_reports_key UNIQUE (conversation_id, reporter_side, idempotency_key),
  CONSTRAINT connect_conversation_reports_side_check CHECK (reporter_side IN ('PARTY', 'COMPANY')),
  CONSTRAINT connect_conversation_reports_reason_check CHECK (reason IN
    ('SPAM', 'HARASSMENT', 'FRAUD', 'INAPPROPRIATE', 'PERSONAL_DATA', 'OTHER')),
  CONSTRAINT connect_conversation_reports_status_check CHECK (status IN ('OPEN', 'REVIEWED', 'DISMISSED'))
);
CREATE INDEX connect_conversation_reports_party_idx ON connect_conversation_reports (party_id);
CREATE INDEX connect_conversation_reports_open_idx ON connect_conversation_reports (created_at) WHERE status = 'OPEN';

-- Aviso por lado, agrupado: enquanto houver um pendente para a conversa e o
-- público, novas mensagens só avançam last_seq (sem rajada de pushes).
CREATE TABLE connect_conversation_outbox (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
  audience varchar(10) NOT NULL,
  last_seq bigint NOT NULL,
  attempts smallint NOT NULL DEFAULT 0,
  available_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at timestamptz(3),
  last_error varchar(120),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT connect_conversation_outbox_audience_check CHECK (audience IN ('COMPANY', 'PARTY'))
);
CREATE UNIQUE INDEX connect_conversation_outbox_pending_key ON connect_conversation_outbox (conversation_id, audience)
  WHERE processed_at IS NULL;
CREATE INDEX connect_conversation_outbox_due_idx ON connect_conversation_outbox (available_at) WHERE processed_at IS NULL;

-- Aparelhos do consumidor para push (sinalização apenas). Token privado do
-- servidor: nunca sai em read model.
CREATE TABLE connect_party_devices (
  id uuid PRIMARY KEY,
  party_id uuid NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  device_instance_id varchar(120) NOT NULL,
  platform varchar(20) NOT NULL,
  push_provider varchar(30) NOT NULL,
  push_token text NOT NULL,
  push_token_hash char(64) NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT connect_party_devices_instance_key UNIQUE (device_instance_id),
  CONSTRAINT connect_party_devices_platform_check CHECK (platform IN ('IOS', 'ANDROID')),
  CONSTRAINT connect_party_devices_provider_check CHECK (push_provider IN ('FCM')),
  CONSTRAINT connect_party_devices_token_check CHECK (length(push_token) BETWEEN 20 AND 4096)
);
CREATE INDEX connect_party_devices_party_idx ON connect_party_devices (party_id) WHERE enabled;

-- ---------------------------------------------------------------------------
-- RLS — FORCE em todas.
-- ---------------------------------------------------------------------------
ALTER TABLE connect_provider_terms_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_provider_terms_acceptances FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_conversation_participants FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_message_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_message_attachments FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_conversation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_conversation_events FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_conversation_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_conversation_reports FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_conversation_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_conversation_outbox FORCE ROW LEVEL SECURITY;
ALTER TABLE connect_party_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_party_devices FORCE ROW LEVEL SECURITY;

-- Conversa aberta? Usada nas políticas da empresa: o que o consumidor
-- escreveu só é visível à empresa enquanto o destinatário está ativo.
CREATE OR REPLACE FUNCTION app_connect_conversation_open(p_conversation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM connect_conversations c WHERE c.id = p_conversation_id AND c.status = 'OPEN')
$$;

-- Termos: a organização lê o próprio histórico e registra aceite do usuário
-- corrente. Sem UPDATE/DELETE: o histórico é imutável.
CREATE POLICY connect_provider_terms_tenant_read ON connect_provider_terms_acceptances FOR SELECT USING (
  app_current_actor_type() <> 'PARTY' AND organization_id = app_current_organization_id()
);
CREATE POLICY connect_provider_terms_tenant_accept ON connect_provider_terms_acceptances FOR INSERT WITH CHECK (
  app_current_actor_type() <> 'PARTY' AND organization_id = app_current_organization_id()
  AND user_id = app_current_user_id()
);

CREATE POLICY connect_conversations_party_read ON connect_conversations FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_conversations_tenant_read ON connect_conversations FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);

CREATE POLICY connect_conversation_participants_party_read ON connect_conversation_participants FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_conversation_participants_party_read_mark ON connect_conversation_participants FOR UPDATE USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id() AND side = 'PARTY'
) WITH CHECK (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id() AND side = 'PARTY'
);
CREATE POLICY connect_conversation_participants_tenant_read ON connect_conversation_participants FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);
CREATE POLICY connect_conversation_participants_tenant_read_mark ON connect_conversation_participants FOR UPDATE USING (
  app_current_actor_type() <> 'PARTY' AND side = 'COMPANY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
) WITH CHECK (
  side = 'COMPANY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);

-- Mensagens: só leitura para o runtime; escrever é das funções.
CREATE POLICY connect_messages_party_read ON connect_messages FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_messages_tenant_read ON connect_messages FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
  AND (sender_side <> 'PARTY' OR app_connect_conversation_open(conversation_id))
);

CREATE POLICY connect_message_attachments_party_read ON connect_message_attachments FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_message_attachments_tenant_read ON connect_message_attachments FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
  AND (sender_side <> 'PARTY' OR app_connect_conversation_open(conversation_id))
);

CREATE POLICY connect_conversation_events_party_read ON connect_conversation_events FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_conversation_events_tenant_read ON connect_conversation_events FOR SELECT USING (
  app_current_actor_type() <> 'PARTY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);

CREATE POLICY connect_conversation_reports_party_read ON connect_conversation_reports FOR SELECT USING (
  app_current_actor_type() = 'PARTY' AND reporter_side = 'PARTY' AND party_id = app_current_party_id()
);
CREATE POLICY connect_conversation_reports_tenant_read ON connect_conversation_reports FOR SELECT USING (
  app_current_actor_type() <> 'PARTY' AND reporter_side = 'COMPANY'
  AND organization_id = app_current_organization_id()
  AND business_unit_id = ANY(app_current_business_unit_ids())
);

CREATE POLICY connect_party_devices_party_all ON connect_party_devices FOR ALL USING (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
) WITH CHECK (
  app_current_actor_type() = 'PARTY' AND party_id = app_current_party_id()
);
-- connect_conversation_outbox: nenhuma política para o runtime.

-- ---------------------------------------------------------------------------
-- Guardas de integridade.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_connect_conversation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.request_id IS DISTINCT FROM OLD.request_id OR NEW.recipient_id IS DISTINCT FROM OLD.recipient_id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.business_unit_id IS DISTINCT FROM OLD.business_unit_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'connect_conversations: identidade imutável' USING ERRCODE = '23514';
  END IF;
  IF NEW.last_seq < OLD.last_seq THEN
    RAISE EXCEPTION 'connect_conversations: sequência não retrocede' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'OPEN' AND NEW.status IN ('READ_ONLY', 'CLOSED'))
    OR (OLD.status = 'READ_ONLY' AND NEW.status = 'CLOSED')) THEN
    RAISE EXCEPTION 'connect_conversations: transição % -> % inválida', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER connect_conversations_guard BEFORE UPDATE ON connect_conversations
  FOR EACH ROW EXECUTE FUNCTION app_connect_conversation_guard();

CREATE OR REPLACE FUNCTION app_connect_participant_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_last bigint;
BEGIN
  IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id OR NEW.side IS DISTINCT FROM OLD.side
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.business_unit_id IS DISTINCT FROM OLD.business_unit_id
     OR NEW.joined_at IS DISTINCT FROM OLD.joined_at THEN
    RAISE EXCEPTION 'connect_conversation_participants: identidade imutável' USING ERRCODE = '23514';
  END IF;
  SELECT last_seq INTO v_last FROM connect_conversations WHERE id = NEW.conversation_id;
  -- Ponteiro só avança e nunca passa da última mensagem.
  NEW.last_read_seq := least(greatest(NEW.last_read_seq, OLD.last_read_seq), coalesce(v_last, OLD.last_read_seq));
  RETURN NEW;
END $$;
CREATE TRIGGER connect_conversation_participants_guard BEFORE UPDATE ON connect_conversation_participants
  FOR EACH ROW EXECUTE FUNCTION app_connect_participant_guard();

-- ---------------------------------------------------------------------------
-- Papel definer: só o necessário, por política explícita.
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON connect_conversations TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE ON connect_conversation_participants TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE ON connect_messages TO orbit_connect_definer;
GRANT SELECT, INSERT, DELETE ON connect_message_attachments TO orbit_connect_definer;
GRANT SELECT, INSERT ON connect_conversation_events TO orbit_connect_definer;
GRANT USAGE ON SEQUENCE connect_conversation_events_seq_seq TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE ON connect_conversation_reports TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE ON connect_conversation_outbox TO orbit_connect_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON connect_party_devices TO orbit_connect_definer;
CREATE POLICY connect_conversations_definer ON connect_conversations FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_conversation_participants_definer ON connect_conversation_participants FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_messages_definer ON connect_messages FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_message_attachments_definer ON connect_message_attachments FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_conversation_events_definer ON connect_conversation_events FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_conversation_reports_definer ON connect_conversation_reports FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_conversation_outbox_definer ON connect_conversation_outbox FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_party_devices_definer ON connect_party_devices FOR ALL TO orbit_connect_definer USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- Mensagem de sistema: avança a sequência da conversa na mesma escrita.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_connect_conversation_system(p_conversation_id uuid, p_code text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c connect_conversations%ROWTYPE;
BEGIN
  UPDATE connect_conversations
     SET last_seq = last_seq + 1, last_message_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp()
   WHERE id = p_conversation_id
  RETURNING * INTO c;
  -- Quem causou o fato: a entrega e o cancelamento vêm do consumidor, a
  -- recusa da empresa; expiração e retenção são da plataforma.
  INSERT INTO connect_messages (id, conversation_id, seq, kind, sender_side, party_id, organization_id, business_unit_id, system_code, actor_side)
  VALUES (app_uuid_v7(), c.id, c.last_seq, 'SYSTEM', 'SYSTEM', c.party_id, c.organization_id, c.business_unit_id, p_code,
          CASE p_code
            WHEN 'CONVERSATION_STARTED' THEN 'PARTY'
            WHEN 'READ_ONLY_REQUEST_CANCELLED' THEN 'PARTY'
            WHEN 'CLOSED_PARTY_ERASED' THEN 'PARTY'
            WHEN 'READ_ONLY_RECIPIENT_DECLINED' THEN 'COMPANY'
          END);
  RETURN c.last_seq;
END $$;

-- Entrega ⇒ conversa (uma por destinatário), com os dois participantes.
CREATE OR REPLACE FUNCTION app_connect_conversation_create(p_recipient_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rr connect_request_recipients%ROWTYPE; v_id uuid;
BEGIN
  SELECT * INTO rr FROM connect_request_recipients WHERE id = p_recipient_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT id INTO v_id FROM connect_conversations WHERE recipient_id = p_recipient_id;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  v_id := app_uuid_v7();
  INSERT INTO connect_conversations (id, request_id, recipient_id, party_id, organization_id, business_unit_id)
  VALUES (v_id, rr.request_id, rr.id, rr.party_id, rr.organization_id, rr.business_unit_id);
  INSERT INTO connect_conversation_participants (conversation_id, side, party_id, organization_id, business_unit_id)
  VALUES (v_id, 'PARTY', rr.party_id, rr.organization_id, rr.business_unit_id),
         (v_id, 'COMPANY', rr.party_id, rr.organization_id, rr.business_unit_id);
  INSERT INTO connect_conversation_events (id, conversation_id, party_id, organization_id, business_unit_id, actor_side, action)
  VALUES (app_uuid_v7(), v_id, rr.party_id, rr.organization_id, rr.business_unit_id, 'SYSTEM', 'CREATED');
  PERFORM app_connect_conversation_system(v_id, 'CONVERSATION_STARTED');
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION app_connect_recipient_conversation_created() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM app_connect_conversation_create(NEW.id);
  RETURN NULL;
END $$;
CREATE TRIGGER connect_request_recipients_conversation AFTER INSERT ON connect_request_recipients
  FOR EACH ROW EXECUTE FUNCTION app_connect_recipient_conversation_created();

-- Destinatário saiu do conjunto ativo ⇒ conversa só leitura, com mensagem
-- de sistema e auditoria, na mesma transação da recusa/expiração/cancelamento.
CREATE OR REPLACE FUNCTION app_connect_conversation_read_only(p_conversation_id uuid, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c connect_conversations%ROWTYPE;
BEGIN
  SELECT * INTO c FROM connect_conversations WHERE id = p_conversation_id FOR UPDATE;
  IF NOT FOUND OR c.status <> 'OPEN' THEN RETURN false; END IF;
  UPDATE connect_conversations
     SET status = 'READ_ONLY', status_reason = p_reason, read_only_at = clock_timestamp(),
         version = version + 1, updated_at = clock_timestamp()
   WHERE id = p_conversation_id;
  INSERT INTO connect_conversation_events (id, conversation_id, party_id, organization_id, business_unit_id, actor_side, action, reason)
  VALUES (app_uuid_v7(), c.id, c.party_id, c.organization_id, c.business_unit_id, 'SYSTEM', 'READ_ONLY', p_reason);
  PERFORM app_connect_conversation_system(c.id, 'READ_ONLY_' || p_reason);
  -- O consumidor fica sabendo pelo aviso (sem conteúdo).
  INSERT INTO connect_conversation_outbox (id, conversation_id, audience, last_seq, available_at)
  SELECT app_uuid_v7(), c.id, 'PARTY', cc.last_seq, statement_timestamp()
    FROM connect_conversations cc WHERE cc.id = c.id AND p_reason = 'RECIPIENT_DECLINED'
  ON CONFLICT (conversation_id, audience) WHERE processed_at IS NULL DO UPDATE SET last_seq = EXCLUDED.last_seq;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION app_connect_recipient_conversation_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_conversation uuid;
BEGIN
  IF OLD.status IN ('DELIVERED', 'ACKNOWLEDGED') AND NEW.status NOT IN ('DELIVERED', 'ACKNOWLEDGED') THEN
    SELECT id INTO v_conversation FROM connect_conversations WHERE recipient_id = NEW.id;
    IF v_conversation IS NOT NULL THEN
      PERFORM app_connect_conversation_read_only(v_conversation, CASE NEW.status
        WHEN 'DECLINED' THEN 'RECIPIENT_DECLINED'
        WHEN 'EXPIRED' THEN 'RECIPIENT_EXPIRED'
        ELSE 'REQUEST_CANCELLED' END);
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER connect_request_recipients_conversation_sync AFTER UPDATE OF status ON connect_request_recipients
  FOR EACH ROW EXECUTE FUNCTION app_connect_recipient_conversation_sync();

-- ---------------------------------------------------------------------------
-- Envio de mensagem. Idempotente pela chave do cliente (mesma chave e mesmo
-- conteúdo devolvem a mensagem já gravada; conteúdo diferente é recusado).
-- Limites vêm do servidor (p_limits) e são conferidos sob o lock da conversa.
-- A primeira mensagem da empresa registra ciência implícita, uma vez.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_connect_message_send(
  p_conversation_id uuid, p_side text, p_party_id uuid, p_user_id uuid,
  p_message_id uuid, p_client_key text, p_payload_hash text, p_body text,
  p_attachments jsonb, p_limits jsonb
) RETURNS TABLE ("outcome" text, "messageId" uuid, "seq" bigint, "replayed" boolean, "retryAfterSeconds" integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  c connect_conversations%ROWTYPE;
  rr connect_request_recipients%ROWTYPE;
  v_request_status text;
  v_existing record;
  v_seq bigint;
  v_att jsonb;
  v_count integer;
  v_burst integer := coalesce((p_limits->>'burst')::integer, 10);
  v_burst_window integer := coalesce((p_limits->>'burstWindowSeconds')::integer, 600);
  v_daily integer := coalesce((p_limits->>'daily')::integer, 100);
  v_before_reply integer := coalesce((p_limits->>'partyBeforeReply')::integer, 5);
  v_daily_attachments integer := coalesce((p_limits->>'dailyAttachments')::integer, 10);
  v_n_att integer := coalesce(jsonb_array_length(p_attachments), 0);
BEGIN
  IF p_side NOT IN ('PARTY', 'COMPANY') THEN RETURN QUERY SELECT 'FORBIDDEN'::text, NULL::uuid, NULL::bigint, false, NULL::integer; RETURN; END IF;
  -- Mesma ordem de locks da recusa/expiração (destinatário → conversa).
  SELECT * INTO rr FROM connect_request_recipients
   WHERE id = (SELECT recipient_id FROM connect_conversations WHERE id = p_conversation_id) FOR UPDATE;
  SELECT * INTO c FROM connect_conversations WHERE id = p_conversation_id FOR UPDATE;
  -- Quem pergunta precisa ser o lado que diz ser, no contexto da requisição.
  IF NOT FOUND
     OR (p_side = 'PARTY' AND (c.party_id <> p_party_id OR app_current_actor_type() <> 'PARTY'
         OR app_current_party_id() IS DISTINCT FROM p_party_id))
     OR (p_side = 'COMPANY' AND (app_current_actor_type() = 'PARTY'
         OR c.organization_id IS DISTINCT FROM app_current_organization_id()
         OR NOT (c.business_unit_id = ANY(app_current_business_unit_ids()))
         OR app_current_user_id() IS DISTINCT FROM p_user_id)) THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid, NULL::bigint, false, NULL::integer; RETURN;
  END IF;

  SELECT m.id, m.seq, m.payload_hash INTO v_existing FROM connect_messages m
   WHERE m.conversation_id = p_conversation_id AND m.sender_side = p_side AND m.client_key = p_client_key;
  IF v_existing.id IS NOT NULL THEN
    IF v_existing.payload_hash IS DISTINCT FROM p_payload_hash THEN
      RETURN QUERY SELECT 'IDEMPOTENCY_MISMATCH'::text, NULL::uuid, NULL::bigint, false, NULL::integer; RETURN;
    END IF;
    RETURN QUERY SELECT 'SENT'::text, v_existing.id, v_existing.seq, true, NULL::integer; RETURN;
  END IF;

  SELECT status INTO v_request_status FROM connect_requests WHERE id = c.request_id;
  IF c.status <> 'OPEN' OR rr.status NOT IN ('DELIVERED', 'ACKNOWLEDGED') OR v_request_status <> 'SUBMITTED' THEN
    RETURN QUERY SELECT 'READ_ONLY'::text, NULL::uuid, NULL::bigint, false, NULL::integer; RETURN;
  END IF;

  -- Rajada por lado nesta conversa.
  SELECT count(*) INTO v_count FROM connect_messages
   WHERE conversation_id = c.id AND sender_side = p_side
     AND created_at > statement_timestamp() - make_interval(secs => v_burst_window);
  IF v_count >= v_burst THEN
    RETURN QUERY SELECT 'RATE_LIMITED'::text, NULL::uuid, NULL::bigint, false, v_burst_window; RETURN;
  END IF;
  -- Consumidor: no máximo N mensagens antes da primeira resposta da empresa.
  IF p_side = 'PARTY' AND c.company_message_count = 0 AND c.party_message_count >= v_before_reply THEN
    RETURN QUERY SELECT 'AWAITING_REPLY'::text, NULL::uuid, NULL::bigint, false, NULL::integer; RETURN;
  END IF;
  -- Volume diário do remetente (todas as conversas do lado).
  IF p_side = 'PARTY' THEN
    SELECT count(*) INTO v_count FROM connect_messages
     WHERE party_id = p_party_id AND sender_side = 'PARTY' AND created_at > statement_timestamp() - interval '24 hours';
  ELSE
    SELECT count(*) INTO v_count FROM connect_messages
     WHERE organization_id = c.organization_id AND sender_side = 'COMPANY' AND created_at > statement_timestamp() - interval '24 hours';
  END IF;
  IF v_count >= v_daily THEN
    RETURN QUERY SELECT 'RATE_LIMITED'::text, NULL::uuid, NULL::bigint, false, 3600; RETURN;
  END IF;
  IF v_n_att > 0 THEN
    SELECT count(*) INTO v_count FROM connect_message_attachments
     WHERE conversation_id = c.id AND sender_side = p_side AND created_at > statement_timestamp() - interval '24 hours';
    IF v_count + v_n_att > v_daily_attachments THEN
      RETURN QUERY SELECT 'ATTACHMENT_LIMIT'::text, NULL::uuid, NULL::bigint, false, 3600; RETURN;
    END IF;
  END IF;

  UPDATE connect_conversations
     SET last_seq = last_seq + 1, last_message_at = clock_timestamp(),
         party_message_count = party_message_count + CASE WHEN p_side = 'PARTY' THEN 1 ELSE 0 END,
         company_message_count = company_message_count + CASE WHEN p_side = 'COMPANY' THEN 1 ELSE 0 END,
         version = version + 1, updated_at = clock_timestamp()
   WHERE id = c.id
  RETURNING last_seq INTO v_seq;
  INSERT INTO connect_messages (id, conversation_id, seq, kind, sender_side, sender_user_id, party_id,
    organization_id, business_unit_id, body, client_key, payload_hash, attachment_count)
  VALUES (p_message_id, c.id, v_seq, 'TEXT', p_side, CASE WHEN p_side = 'COMPANY' THEN p_user_id END, c.party_id,
    c.organization_id, c.business_unit_id, nullif(p_body, ''), p_client_key, p_payload_hash, v_n_att);
  FOR v_att IN SELECT * FROM jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) LOOP
    INSERT INTO connect_message_attachments (id, message_id, conversation_id, sender_side, party_id, organization_id,
      business_unit_id, bucket, object_key, mime_type, byte_size, sha256, file_name, page_count)
    VALUES ((v_att->>'id')::uuid, p_message_id, c.id, p_side, c.party_id, c.organization_id, c.business_unit_id,
      v_att->>'bucket', v_att->>'objectKey', v_att->>'mimeType', (v_att->>'byteSize')::integer,
      v_att->>'sha256', v_att->>'fileName', (v_att->>'pageCount')::smallint);
  END LOOP;
  -- A própria mensagem já está lida por quem a enviou.
  UPDATE connect_conversation_participants
     SET last_read_seq = v_seq, last_read_at = clock_timestamp(),
         last_read_by_user_id = CASE WHEN p_side = 'COMPANY' THEN p_user_id ELSE last_read_by_user_id END
   WHERE conversation_id = c.id AND side = p_side;
  INSERT INTO connect_conversation_events (id, conversation_id, party_id, organization_id, business_unit_id,
    actor_side, actor_user_id, action, message_id)
  VALUES (app_uuid_v7(), c.id, c.party_id, c.organization_id, c.business_unit_id, p_side,
    CASE WHEN p_side = 'COMPANY' THEN p_user_id END, 'MESSAGE_SENT', p_message_id);

  -- Ciência implícita: a primeira ação comercial válida da empresa.
  IF p_side = 'COMPANY' AND rr.status = 'DELIVERED' THEN
    UPDATE connect_request_recipients
       SET status = 'ACKNOWLEDGED', acknowledged_at = clock_timestamp(), acknowledged_by_user_id = p_user_id,
           viewed_at = coalesce(viewed_at, clock_timestamp()), version = version + 1, updated_at = clock_timestamp()
     WHERE id = rr.id;
    INSERT INTO connect_request_events (id, request_id, recipient_id, party_id, organization_id, business_unit_id,
      actor_kind, actor_user_id, action, from_status, to_status, reason)
    VALUES (app_uuid_v7(), rr.request_id, rr.id, rr.party_id, rr.organization_id, rr.business_unit_id,
      'USER', p_user_id, 'ACKNOWLEDGED', 'DELIVERED', 'ACKNOWLEDGED', 'IMPLICIT_FIRST_MESSAGE');
    INSERT INTO connect_conversation_events (id, conversation_id, party_id, organization_id, business_unit_id,
      actor_side, actor_user_id, action, message_id)
    VALUES (app_uuid_v7(), c.id, c.party_id, c.organization_id, c.business_unit_id, 'COMPANY', p_user_id,
      'IMPLICIT_ACKNOWLEDGED', p_message_id);
  END IF;

  -- Aviso ao outro lado, agrupado (janela curta para juntar rajadas).
  INSERT INTO connect_conversation_outbox (id, conversation_id, audience, last_seq, available_at)
  VALUES (app_uuid_v7(), c.id, CASE WHEN p_side = 'PARTY' THEN 'COMPANY' ELSE 'PARTY' END, v_seq,
          statement_timestamp() + interval '15 seconds')
  ON CONFLICT (conversation_id, audience) WHERE processed_at IS NULL DO UPDATE SET last_seq = EXCLUDED.last_seq;

  RETURN QUERY SELECT 'SENT'::text, p_message_id, v_seq, false, NULL::integer;
END;
$$;

-- Denúncia: idempotente pela chave; a mensagem citada precisa ser desta
-- conversa e do outro lado.
CREATE OR REPLACE FUNCTION app_connect_conversation_report(
  p_conversation_id uuid, p_side text, p_party_id uuid, p_user_id uuid,
  p_report_id uuid, p_message_id uuid, p_reason text, p_note text, p_idempotency_key text
) RETURNS TABLE ("outcome" text, "reportId" uuid, "replayed" boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c connect_conversations%ROWTYPE; v_existing uuid;
BEGIN
  SELECT * INTO c FROM connect_conversations WHERE id = p_conversation_id FOR UPDATE;
  IF NOT FOUND
     OR (p_side = 'PARTY' AND (c.party_id <> p_party_id OR app_current_party_id() IS DISTINCT FROM p_party_id))
     OR (p_side = 'COMPANY' AND (c.organization_id IS DISTINCT FROM app_current_organization_id()
         OR NOT (c.business_unit_id = ANY(app_current_business_unit_ids()))
         OR app_current_user_id() IS DISTINCT FROM p_user_id))
     OR p_side NOT IN ('PARTY', 'COMPANY') THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid, false; RETURN;
  END IF;
  SELECT id INTO v_existing FROM connect_conversation_reports
   WHERE conversation_id = c.id AND reporter_side = p_side AND idempotency_key = p_idempotency_key;
  IF v_existing IS NOT NULL THEN RETURN QUERY SELECT 'REPORTED'::text, v_existing, true; RETURN; END IF;
  IF p_message_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM connect_messages WHERE id = p_message_id AND conversation_id = c.id
          AND sender_side NOT IN (p_side, 'SYSTEM')) THEN
    RETURN QUERY SELECT 'MESSAGE_INVALID'::text, NULL::uuid, false; RETURN;
  END IF;
  INSERT INTO connect_conversation_reports (id, conversation_id, message_id, reporter_side, reporter_user_id,
    party_id, organization_id, business_unit_id, reason, note, idempotency_key)
  VALUES (p_report_id, c.id, p_message_id, p_side, CASE WHEN p_side = 'COMPANY' THEN p_user_id END,
    c.party_id, c.organization_id, c.business_unit_id, p_reason, nullif(btrim(coalesce(p_note, '')), ''), p_idempotency_key);
  INSERT INTO connect_conversation_events (id, conversation_id, party_id, organization_id, business_unit_id,
    actor_side, actor_user_id, action, message_id, reason)
  VALUES (app_uuid_v7(), c.id, c.party_id, c.organization_id, c.business_unit_id, p_side,
    CASE WHEN p_side = 'COMPANY' THEN p_user_id END, 'REPORTED', p_message_id, p_reason);
  RETURN QUERY SELECT 'REPORTED'::text, p_report_id, false;
END;
$$;

-- Encerramento: corpos e anexos apagados (objetos vão para a fila de
-- remoção), metadados e auditoria ficam.
CREATE OR REPLACE FUNCTION app_connect_conversation_close(p_conversation_id uuid, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c connect_conversations%ROWTYPE;
BEGIN
  SELECT * INTO c FROM connect_conversations WHERE id = p_conversation_id FOR UPDATE;
  IF NOT FOUND OR c.status = 'CLOSED' THEN RETURN false; END IF;
  INSERT INTO connect_storage_tombstones (id, bucket, object_key)
    SELECT app_uuid_v7(), bucket, object_key FROM connect_message_attachments WHERE conversation_id = c.id
    ON CONFLICT (bucket, object_key) DO NOTHING;
  DELETE FROM connect_message_attachments WHERE conversation_id = c.id;
  UPDATE connect_messages
     SET body = NULL, redacted_at = clock_timestamp(), redaction_reason = p_reason
   WHERE conversation_id = c.id AND kind = 'TEXT' AND redacted_at IS NULL;
  UPDATE connect_conversations
     SET status = 'CLOSED', status_reason = p_reason, closed_at = clock_timestamp(),
         read_only_at = coalesce(read_only_at, clock_timestamp()),
         version = version + 1, updated_at = clock_timestamp()
   WHERE id = c.id;
  INSERT INTO connect_conversation_events (id, conversation_id, party_id, organization_id, business_unit_id, actor_side, action, reason)
  VALUES (app_uuid_v7(), c.id, c.party_id, c.organization_id, c.business_unit_id, 'SYSTEM', 'CONTENT_PURGED', p_reason),
         (app_uuid_v7(), c.id, c.party_id, c.organization_id, c.business_unit_id, 'SYSTEM', 'CLOSED', p_reason);
  PERFORM app_connect_conversation_system(c.id, 'CLOSED_' || p_reason);
  RETURN true;
END $$;

-- Retenção (worker): conversas só leitura há mais de p_days dias.
CREATE OR REPLACE FUNCTION app_connect_conversation_retention(p_limit integer, p_days integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec record; n integer := 0;
BEGIN
  FOR rec IN
    SELECT id FROM connect_conversations
     WHERE status = 'READ_ONLY' AND read_only_at <= statement_timestamp() - make_interval(days => greatest(coalesce(p_days, 90), 1))
     ORDER BY read_only_at LIMIT least(greatest(coalesce(p_limit, 100), 1), 500) FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM app_connect_conversation_close(rec.id, 'RETENTION');
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Fila de avisos da conversa.
CREATE OR REPLACE FUNCTION app_connect_conversation_outbox_claim(p_limit integer)
RETURNS TABLE ("id" uuid, "conversationId" uuid, "audience" text, "lastSeq" bigint, "recipientId" uuid,
               "partyId" uuid, "organizationId" uuid, "businessUnitId" uuid, "code" text, "serviceCode" text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH due AS (
    SELECT o.id FROM connect_conversation_outbox o
     WHERE o.processed_at IS NULL AND o.available_at <= statement_timestamp()
     ORDER BY o.available_at, o.id
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE connect_conversation_outbox o
       SET attempts = o.attempts + 1,
           available_at = statement_timestamp() + make_interval(secs => least(3600, 30 * power(2, o.attempts)::integer))
      FROM due WHERE o.id = due.id
    RETURNING o.id, o.conversation_id, o.audience, o.last_seq
  )
  SELECT cl.id, cl.conversation_id, cl.audience::text, cl.last_seq, c.recipient_id, c.party_id,
         c.organization_id, c.business_unit_id, r.code::text, r.service_code::text
    FROM claimed cl
    JOIN connect_conversations c ON c.id = cl.conversation_id
    JOIN connect_requests r ON r.id = c.request_id
$$;

CREATE OR REPLACE FUNCTION app_connect_conversation_outbox_done(p_id uuid, p_error text)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE connect_conversation_outbox
     SET processed_at = CASE WHEN p_error IS NULL OR attempts >= 8 THEN clock_timestamp() END,
         last_error = left(p_error, 120)
   WHERE id = p_id
$$;

-- O lado já leu até a sequência avisada? (o worker não avisa o que foi lido)
CREATE OR REPLACE FUNCTION app_connect_conversation_unread(p_conversation_id uuid, p_side text, p_seq bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT last_read_seq < p_seq FROM connect_conversation_participants
                    WHERE conversation_id = p_conversation_id AND side = p_side), false)
$$;

-- Aparelhos ativos do consumidor (worker de avisos).
CREATE OR REPLACE FUNCTION app_connect_party_push_targets(p_party_id uuid)
RETURNS TABLE ("id" uuid, "platform" text, "provider" text, "token" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT d.id, d.platform::text, d.push_provider::text, d.push_token
    FROM connect_party_devices d
   -- Eliminação apaga os aparelhos e a fusão os move: não há Party inativo aqui.
   WHERE d.party_id = p_party_id AND d.enabled
   ORDER BY d.updated_at DESC LIMIT 10
$$;

CREATE OR REPLACE FUNCTION app_connect_party_device_invalid(p_device_id uuid)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE connect_party_devices SET enabled = false, updated_at = clock_timestamp() WHERE id = p_device_id
$$;

-- Registro de aparelho: o mesmo aparelho pode trocar de titular (outro
-- visitante no mesmo telefone); a linha passa ao Party corrente.
CREATE OR REPLACE FUNCTION app_connect_party_device_register(
  p_party_id uuid, p_device_instance_id text, p_platform text, p_token text, p_token_hash text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_id uuid;
BEGIN
  IF app_current_actor_type() <> 'PARTY' OR app_current_party_id() IS DISTINCT FROM p_party_id THEN
    RETURN NULL;
  END IF;
  INSERT INTO connect_party_devices (id, party_id, device_instance_id, platform, push_provider, push_token, push_token_hash)
  VALUES (app_uuid_v7(), p_party_id, p_device_instance_id, p_platform, 'FCM', p_token, p_token_hash)
  ON CONFLICT (device_instance_id) DO UPDATE
     SET party_id = EXCLUDED.party_id, platform = EXCLUDED.platform, push_token = EXCLUDED.push_token,
         push_token_hash = EXCLUDED.push_token_hash, enabled = true, updated_at = clock_timestamp()
  RETURNING id INTO v_id;
  -- O mesmo token em outro aparelho registrado é desativado.
  UPDATE connect_party_devices SET enabled = false, updated_at = clock_timestamp()
   WHERE push_token_hash = p_token_hash AND id <> v_id AND enabled;
  RETURN v_id;
END $$;

-- Backfill: destinatários anteriores ao CN-04 ganham conversa (ativa ou só
-- leitura, conforme o estado). Função temporária do definer: as tabelas têm
-- RLS forçado, e só o definer enxerga todos os destinatários.
CREATE OR REPLACE FUNCTION app_connect_conversation_backfill_cn04()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec record; v_id uuid; n integer := 0;
BEGIN
  FOR rec IN SELECT id, status FROM connect_request_recipients ORDER BY created_at, id LOOP
    v_id := app_connect_conversation_create(rec.id);
    IF rec.status NOT IN ('DELIVERED', 'ACKNOWLEDGED') THEN
      PERFORM app_connect_conversation_read_only(v_id, CASE rec.status
        WHEN 'DECLINED' THEN 'RECIPIENT_DECLINED'
        WHEN 'EXPIRED' THEN 'RECIPIENT_EXPIRED'
        ELSE 'REQUEST_CANCELLED' END);
      UPDATE connect_conversation_outbox SET processed_at = clock_timestamp()
       WHERE conversation_id = v_id AND processed_at IS NULL;
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

ALTER FUNCTION app_connect_conversation_open(uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_participant_guard() OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_system(uuid, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_create(uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_recipient_conversation_created() OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_read_only(uuid, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_recipient_conversation_sync() OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_message_send(uuid, text, uuid, uuid, uuid, text, text, text, jsonb, jsonb) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_report(uuid, text, uuid, uuid, uuid, uuid, text, text, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_close(uuid, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_retention(integer, integer) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_outbox_claim(integer) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_outbox_done(uuid, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_unread(uuid, text, bigint) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_party_push_targets(uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_party_device_invalid(uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_party_device_register(uuid, text, text, text, text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_conversation_backfill_cn04() OWNER TO orbit_connect_definer;
-- Backfill antes de restringir EXECUTE: roda como o definer (enxerga todos
-- os destinatários) e some em seguida.
SELECT app_connect_conversation_backfill_cn04();
DROP FUNCTION app_connect_conversation_backfill_cn04();
REVOKE ALL ON FUNCTION app_connect_conversation_open(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_participant_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_conversation_system(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_conversation_create(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_recipient_conversation_created() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_conversation_read_only(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_recipient_conversation_sync() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_message_send(uuid, text, uuid, uuid, uuid, text, text, text, jsonb, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_conversation_report(uuid, text, uuid, uuid, uuid, uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_conversation_close(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_conversation_retention(integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_conversation_outbox_claim(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_conversation_outbox_done(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_conversation_unread(uuid, text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_party_push_targets(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_party_device_invalid(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_party_device_register(uuid, text, text, text, text) FROM PUBLIC;
-- Funções internas chamadas por outras funções do definer.
GRANT EXECUTE ON FUNCTION app_connect_conversation_system(uuid, text) TO orbit_connect_definer;
GRANT EXECUTE ON FUNCTION app_connect_conversation_create(uuid) TO orbit_connect_definer;
GRANT EXECUTE ON FUNCTION app_connect_conversation_read_only(uuid, text) TO orbit_connect_definer;
GRANT EXECUTE ON FUNCTION app_connect_conversation_close(uuid, text) TO orbit_connect_definer;
GRANT EXECUTE ON FUNCTION app_connect_conversation_open(uuid) TO orbit_connect_definer;
-- O runtime recebe EXECUTE das funções chamadas pela API e pelo worker via
-- provision-database-roles (runtimeDefinerFunctions).

-- ---------------------------------------------------------------------------
-- Conversão visitante → conta: conversas, mensagens, anexos, denúncias e
-- aparelhos do visitante passam à conta, com o histórico (CN-01 §6, CN-03).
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
  v_conversations uuid[];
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

    -- CN-04: conversas seguem a solicitação; mensagens e leitura ficam.
    SELECT array_agg(id ORDER BY id) INTO v_conversations FROM connect_conversations WHERE party_id = p_party_id;
    IF v_conversations IS NOT NULL THEN
      UPDATE connect_conversations SET party_id = v_target, updated_at = clock_timestamp() WHERE id = ANY(v_conversations);
      UPDATE connect_conversation_participants SET party_id = v_target WHERE party_id = p_party_id;
      UPDATE connect_messages SET party_id = v_target WHERE party_id = p_party_id;
      UPDATE connect_message_attachments SET party_id = v_target WHERE party_id = p_party_id;
      UPDATE connect_conversation_events SET party_id = v_target WHERE party_id = p_party_id;
      UPDATE connect_conversation_reports SET party_id = v_target WHERE party_id = p_party_id;
      INSERT INTO connect_conversation_events (id, conversation_id, party_id, organization_id, business_unit_id, actor_side, action)
        SELECT app_uuid_v7(), c.id, v_target, c.organization_id, c.business_unit_id, 'SYSTEM', 'OWNERSHIP_MERGED'
          FROM connect_conversations c WHERE c.id = ANY(v_conversations);
    END IF;
    UPDATE connect_party_devices SET party_id = v_target, updated_at = clock_timestamp() WHERE party_id = p_party_id;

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
    jsonb_build_object('sourcePartyId', p_party_id, 'requestsMoved', v_moved,
      'conversationsMoved', coalesce(array_length(v_conversations, 1), 0)));
  RETURN QUERY SELECT v_outcome, v_target, false;
END;
$$;

-- Eliminação a pedido do titular: além do CN-03, as conversas encerram com
-- corpos e anexos apagados; aparelhos removidos. A empresa fica só com o
-- protocolo, as datas e o desfecho.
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

  -- CN-04: conversas do titular encerram sem conteúdo.
  FOR rec IN SELECT id FROM connect_conversations WHERE party_id = ANY(v_ids) LOOP
    PERFORM app_connect_conversation_close(rec.id, 'PARTY_ERASED');
    INSERT INTO connect_conversation_events (id, conversation_id, party_id, organization_id, business_unit_id, actor_side, action, reason)
      SELECT app_uuid_v7(), c.id, c.party_id, c.organization_id, c.business_unit_id, 'SYSTEM', 'ERASED', 'PARTY_ERASED'
        FROM connect_conversations c WHERE c.id = rec.id;
  END LOOP;
  UPDATE connect_conversation_reports SET note = NULL WHERE party_id = ANY(v_ids) AND reporter_side = 'PARTY';
  DELETE FROM connect_party_devices WHERE party_id = ANY(v_ids);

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
