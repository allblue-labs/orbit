-- ORBIT V2 — Feedback da operação.
--
-- Quem usa o Orbit relata problemas, sugestões, dúvidas e elogios pela página
-- de feedback (web e app). Cada envio fica guardado na organização e é
-- encaminhado por e-mail à caixa de suporte do Orbit por um worker — o envio
-- não depende do e-mail estar no ar na hora.
--
-- Os nomes de quem enviou e da organização são copiados no envio: o worker
-- lê esta tabela fora do contexto da organização e não precisa (nem deve)
-- enxergar usuários e organizações.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.product_feedback (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  category varchar(20) NOT NULL CHECK (category IN ('PROBLEM','SUGGESTION','QUESTION','PRAISE')),
  area varchar(30) NOT NULL CHECK (area IN ('OPERATIONS','SCHEDULING','CUSTOMERS','QUOTES','FINANCIAL','DOCUMENTS','PMOC','MOBILE_APP','ACCOUNT','OTHER')),
  severity varchar(12) CHECK (severity IN ('LOW','MEDIUM','HIGH','BLOCKING')),
  title varchar(160) NOT NULL CHECK (length(btrim(title)) >= 3),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 10 AND 5000),
  page_path varchar(300),
  client varchar(10) NOT NULL DEFAULT 'WEB' CHECK (client IN ('WEB','MOBILE')),
  app_version varchar(40),
  user_agent varchar(300),
  allow_contact boolean NOT NULL DEFAULT true,
  reporter_name varchar(180),
  reporter_email varchar(320),
  organization_name varchar(255),
  status varchar(20) NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED','IN_REVIEW','RESOLVED','CLOSED')),
  notification_status varchar(12) NOT NULL DEFAULT 'PENDING' CHECK (notification_status IN ('PENDING','SENDING','SENT','FAILED','SKIPPED')),
  notification_attempts integer NOT NULL DEFAULT 0 CHECK (notification_attempts >= 0),
  notification_locked_at timestamptz(3),
  notified_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (severity IS NULL OR category = 'PROBLEM')
);
CREATE INDEX product_feedback_org_user ON public.product_feedback (organization_id, user_id, created_at DESC);
CREATE INDEX product_feedback_notification ON public.product_feedback (notification_status, created_at)
  WHERE notification_status IN ('PENDING','SENDING');

ALTER TABLE public.product_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_feedback FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.product_feedback TO orbit_app;

-- Quem enviou vê os próprios envios; o administrador da plataforma vê todos.
CREATE POLICY product_feedback_read ON public.product_feedback FOR SELECT USING (
  app_is_platform_admin()
  OR current_setting('app.product_feedback_worker', true) = 'true'
  OR (app_current_actor_type() = 'INTERNAL_USER'
      AND organization_id = app_current_organization_id()
      AND user_id = app_current_user_id())
);
CREATE POLICY product_feedback_insert ON public.product_feedback FOR INSERT WITH CHECK (
  app_current_actor_type() = 'INTERNAL_USER'
  AND organization_id = app_current_organization_id()
  AND user_id = app_current_user_id()
  AND status = 'RECEIVED'
  AND notification_status = 'PENDING'
  AND notification_attempts = 0
);
-- Só o worker de encaminhamento altera (estado do e-mail).
CREATE POLICY product_feedback_notify ON public.product_feedback FOR UPDATE
  USING (current_setting('app.product_feedback_worker', true) = 'true')
  WITH CHECK (current_setting('app.product_feedback_worker', true) = 'true');

COMMIT;
