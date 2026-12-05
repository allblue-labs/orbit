-- Devolução do relatório de PMOC para correção, com histórico de revisões.
--
-- O RT, ao revisar um relatório em UNDER_REVIEW, pode devolvê-lo com motivo em
-- vez de aprovar. O artefato devolvido fica como está (status RETURNED, com o
-- snapshot que o RT leu): é a revisão anterior. A execução do equipamento
-- continua COMPLETED — o ciclo e o vencimento já foram decididos e não mudam;
-- o que se corrige são os resultados do roteiro e a observação, e cada
-- correção fica registrada aqui com o valor anterior e o novo. O reenvio gera
-- um novo artefato (nova revisão), de novo sob revisão técnica.
--
-- Nada é apagado: a tabela está na lista de histórico de
-- provision-database-roles.ts (sem DELETE para o runtime), e uma devolução
-- encerrada pelo reenvio não muda mais.

CREATE TABLE pmoc_report_returns (
  id UUID NOT NULL,
  organization_id UUID NOT NULL,
  business_unit_id UUID NOT NULL,
  plan_id UUID NOT NULL,
  equipment_execution_id UUID NOT NULL,
  -- A revisão devolvida (1 = o primeiro relatório emitido).
  revision_number INTEGER NOT NULL,
  artifact_execution_id UUID NOT NULL,
  reason VARCHAR(1000) NOT NULL,
  returned_by_id UUID,
  returned_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- [{at, byId, byName, changes:[{field, item?, before, after}]}]
  corrections JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- O que quem corrigiu responde ao RT ao reenviar.
  response VARCHAR(1000),
  resubmitted_at TIMESTAMPTZ(3),
  resubmitted_by_id UUID,
  next_artifact_execution_id UUID,
  CONSTRAINT pmoc_report_returns_pkey PRIMARY KEY (id),
  CONSTRAINT pmoc_report_returns_revision_check CHECK (revision_number >= 1),
  CONSTRAINT pmoc_report_returns_reason_check CHECK (length(btrim(reason)) >= 10),
  CONSTRAINT pmoc_report_returns_corrections_check CHECK (jsonb_typeof(corrections) = 'array'),
  CONSTRAINT pmoc_report_returns_resubmitted_check CHECK (
    (resubmitted_at IS NULL AND next_artifact_execution_id IS NULL AND response IS NULL)
    OR (resubmitted_at IS NOT NULL AND next_artifact_execution_id IS NOT NULL
        AND length(btrim(response)) >= 3)
  ),
  CONSTRAINT pmoc_report_returns_artifact_key UNIQUE (artifact_execution_id),
  CONSTRAINT pmoc_report_returns_next_artifact_key UNIQUE (next_artifact_execution_id),
  CONSTRAINT pmoc_report_returns_revision_key UNIQUE (equipment_execution_id, revision_number)
);
ALTER TABLE pmoc_report_returns ADD CONSTRAINT pmoc_report_returns_organization_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE pmoc_report_returns ADD CONSTRAINT pmoc_report_returns_business_unit_fkey FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_report_returns ADD CONSTRAINT pmoc_report_returns_plan_scope_fk FOREIGN KEY (plan_id, organization_id, business_unit_id) REFERENCES pmoc_plans(id, organization_id, business_unit_id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_report_returns ADD CONSTRAINT pmoc_report_returns_equipment_execution_fkey FOREIGN KEY (equipment_execution_id) REFERENCES pmoc_equipment_executions(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_report_returns ADD CONSTRAINT pmoc_report_returns_artifact_execution_fkey FOREIGN KEY (artifact_execution_id) REFERENCES artifact_executions(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_report_returns ADD CONSTRAINT pmoc_report_returns_next_artifact_execution_fkey FOREIGN KEY (next_artifact_execution_id) REFERENCES artifact_executions(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_report_returns ADD CONSTRAINT pmoc_report_returns_returned_by_fkey FOREIGN KEY (returned_by_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE pmoc_report_returns ADD CONSTRAINT pmoc_report_returns_resubmitted_by_fkey FOREIGN KEY (resubmitted_by_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- No máximo uma devolução aberta por execução.
CREATE UNIQUE INDEX pmoc_report_returns_open_key
  ON pmoc_report_returns (equipment_execution_id)
  WHERE resubmitted_at IS NULL;
CREATE INDEX pmoc_report_returns_plan_idx ON pmoc_report_returns(organization_id, plan_id, returned_at);

-- A devolução não muda; enquanto aberta, recebe correções e o reenvio. Depois
-- do reenvio, só as referências a pessoas podem cair para NULL.
CREATE FUNCTION pmoc_report_return_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.business_unit_id IS DISTINCT FROM OLD.business_unit_id
     OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
     OR NEW.equipment_execution_id IS DISTINCT FROM OLD.equipment_execution_id
     OR NEW.revision_number IS DISTINCT FROM OLD.revision_number
     OR NEW.artifact_execution_id IS DISTINCT FROM OLD.artifact_execution_id
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.returned_at IS DISTINCT FROM OLD.returned_at
     OR (NEW.returned_by_id IS DISTINCT FROM OLD.returned_by_id AND NEW.returned_by_id IS NOT NULL)
     OR (OLD.resubmitted_at IS NOT NULL AND (
          NEW.corrections IS DISTINCT FROM OLD.corrections
          OR NEW.response IS DISTINCT FROM OLD.response
          OR NEW.resubmitted_at IS DISTINCT FROM OLD.resubmitted_at
          OR NEW.next_artifact_execution_id IS DISTINCT FROM OLD.next_artifact_execution_id
          OR (NEW.resubmitted_by_id IS DISTINCT FROM OLD.resubmitted_by_id AND NEW.resubmitted_by_id IS NOT NULL)))
     OR jsonb_array_length(NEW.corrections) < jsonb_array_length(OLD.corrections)
  THEN
    RAISE EXCEPTION 'pmoc_report_returns: devolução registrada não muda; as correções só se acumulam enquanto ela está aberta'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pmoc_report_return_immutable BEFORE UPDATE ON pmoc_report_returns
FOR EACH ROW EXECUTE FUNCTION pmoc_report_return_immutable();

ALTER TABLE pmoc_report_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE pmoc_report_returns FORCE ROW LEVEL SECURITY;
CREATE POLICY pmoc_report_returns_isolation ON pmoc_report_returns FOR ALL
USING (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND business_unit_id = ANY(app_current_business_unit_ids())))
WITH CHECK (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND business_unit_id = ANY(app_current_business_unit_ids())));

GRANT SELECT, INSERT, UPDATE ON TABLE pmoc_report_returns TO orbit_app;

-- O relatório devolvido ganha estado próprio, terminal: nunca emite documento.
ALTER TABLE artifact_executions DROP CONSTRAINT artifact_executions_status_check;
ALTER TABLE artifact_executions ADD CONSTRAINT artifact_executions_status_check
  CHECK (status IN ('DRAFT','IN_PROGRESS','PAUSED','UNDER_REVIEW','APPROVED','COMPLETED','ARCHIVED','RETURNED'));
