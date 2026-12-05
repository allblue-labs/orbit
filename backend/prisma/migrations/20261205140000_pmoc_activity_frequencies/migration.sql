-- Periodicidade por atividade e por equipamento no PMOC
-- (Portaria GM/MS nº 3.523/1998, art. 6º, a — "periodicidade das atividades").
--
-- O ciclo do plano continua sendo a menor cadência. Cada atividade do roteiro
-- pode ser exigida "a cada N ciclos", com padrão no plano e, quando o RT
-- precisar, valor próprio para um equipamento coberto. Sem definição, a
-- atividade vale em todo ciclo — o comportamento de sempre.
--
-- Definições não são editadas nem apagadas: mudar é revogar a vigente e criar
-- outra, e a tabela é o histórico. orbit_app não recebe DELETE.

-- A cobertura pertence a um plano; a FK composta abaixo garante que uma
-- periodicidade por equipamento só aponte para cobertura do mesmo plano.
ALTER TABLE pmoc_equipment_coverages
  ADD CONSTRAINT pmoc_equipment_coverages_plan_key UNIQUE (id, plan_id);

CREATE TABLE pmoc_activity_frequencies (
  id UUID NOT NULL,
  organization_id UUID NOT NULL,
  business_unit_id UUID NOT NULL,
  plan_id UUID NOT NULL,
  -- Nulo: padrão do plano. Preenchido: vale só para este equipamento.
  coverage_id UUID,
  group_name VARCHAR(160) NOT NULL,
  activity_label VARCHAR(300) NOT NULL,
  -- Grupo e atividade normalizados: a identidade da atividade no roteiro.
  activity_key VARCHAR(500) NOT NULL,
  every_cycles INTEGER NOT NULL,
  -- Manual do fabricante, norma (edição e item) ou critério do projeto.
  technical_basis VARCHAR(500) NOT NULL,
  defined_by_id UUID,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ(3),
  revoked_by_id UUID,
  CONSTRAINT pmoc_activity_frequencies_pkey PRIMARY KEY (id),
  CONSTRAINT pmoc_activity_frequencies_every_check CHECK (every_cycles BETWEEN 1 AND 60),
  CONSTRAINT pmoc_activity_frequencies_text_check CHECK (
    length(btrim(group_name)) > 0
    AND length(btrim(activity_label)) > 0
    AND length(btrim(activity_key)) > 0
    AND length(btrim(technical_basis)) >= 3
  ),
  CONSTRAINT pmoc_activity_frequencies_revoked_check CHECK (
    revoked_at IS NOT NULL OR revoked_by_id IS NULL
  )
);
ALTER TABLE pmoc_activity_frequencies ADD CONSTRAINT pmoc_activity_frequencies_organization_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE pmoc_activity_frequencies ADD CONSTRAINT pmoc_activity_frequencies_business_unit_fkey FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_activity_frequencies ADD CONSTRAINT pmoc_activity_frequencies_plan_scope_fk FOREIGN KEY (plan_id, organization_id, business_unit_id) REFERENCES pmoc_plans(id, organization_id, business_unit_id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_activity_frequencies ADD CONSTRAINT pmoc_activity_frequencies_coverage_plan_fk FOREIGN KEY (coverage_id, plan_id) REFERENCES pmoc_equipment_coverages(id, plan_id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_activity_frequencies ADD CONSTRAINT pmoc_activity_frequencies_defined_by_fkey FOREIGN KEY (defined_by_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE pmoc_activity_frequencies ADD CONSTRAINT pmoc_activity_frequencies_revoked_by_fkey FOREIGN KEY (revoked_by_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- Uma definição vigente por atividade, no plano e em cada equipamento.
CREATE UNIQUE INDEX pmoc_activity_frequencies_current_key
  ON pmoc_activity_frequencies (
    plan_id,
    COALESCE(coverage_id, '00000000-0000-0000-0000-000000000000'::uuid),
    activity_key
  )
  WHERE revoked_at IS NULL;
CREATE INDEX pmoc_activity_frequencies_plan_idx ON pmoc_activity_frequencies(organization_id, plan_id, revoked_at);

-- Só a revogação muda uma definição; referências a pessoas podem cair para
-- NULL quando o usuário é removido.
CREATE FUNCTION pmoc_activity_frequency_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.business_unit_id IS DISTINCT FROM OLD.business_unit_id
     OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
     OR NEW.coverage_id IS DISTINCT FROM OLD.coverage_id
     OR NEW.group_name IS DISTINCT FROM OLD.group_name
     OR NEW.activity_label IS DISTINCT FROM OLD.activity_label
     OR NEW.activity_key IS DISTINCT FROM OLD.activity_key
     OR NEW.every_cycles IS DISTINCT FROM OLD.every_cycles
     OR NEW.technical_basis IS DISTINCT FROM OLD.technical_basis
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (NEW.defined_by_id IS DISTINCT FROM OLD.defined_by_id AND NEW.defined_by_id IS NOT NULL)
     OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
     OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_by_id IS DISTINCT FROM OLD.revoked_by_id AND NEW.revoked_by_id IS NOT NULL)
  THEN
    RAISE EXCEPTION 'pmoc_activity_frequencies: definição registrada não muda; revogue e crie outra'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pmoc_activity_frequency_immutable BEFORE UPDATE ON pmoc_activity_frequencies
FOR EACH ROW EXECUTE FUNCTION pmoc_activity_frequency_immutable();

ALTER TABLE pmoc_activity_frequencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE pmoc_activity_frequencies FORCE ROW LEVEL SECURITY;
CREATE POLICY pmoc_activity_frequencies_isolation ON pmoc_activity_frequencies FOR ALL
USING (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND business_unit_id = ANY(app_current_business_unit_ids())))
WITH CHECK (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND business_unit_id = ANY(app_current_business_unit_ids())));

GRANT SELECT, INSERT, UPDATE ON TABLE pmoc_activity_frequencies TO orbit_app;

-- O que a periodicidade decidiu em cada atendimento: as atividades exigidas e
-- as adiadas, com o motivo. Nulo nas execuções anteriores — elas seguem o
-- roteiro completo, como foram feitas.
ALTER TABLE pmoc_equipment_executions ADD COLUMN procedure_schedule JSONB;
