-- Qualidade do ar interior por instalação PMOC (Lei nº 13.589/2018, art. 3º).
--
-- Avaliação (coleta) → medições por ambiente → ações corretivas; anexos
-- privados por avaliação. Nenhum limite vem do sistema: só existe quando o
-- responsável técnico o define, com a referência que o sustenta.
-- orbit_app não recebe DELETE: avaliação errada é anulada, não apagada.

CREATE TABLE pmoc_air_quality_assessments (
  id UUID NOT NULL,
  organization_id UUID NOT NULL,
  business_unit_id UUID NOT NULL,
  plan_id UUID NOT NULL,
  collected_at TIMESTAMPTZ(3) NOT NULL,
  collector_user_id UUID,
  collector_name VARCHAR(160) NOT NULL,
  laboratory_name VARCHAR(220),
  laboratory_accreditation VARCHAR(220),
  report_number VARCHAR(120),
  reference_standard VARCHAR(300),
  notes VARCHAR(4000),
  status VARCHAR(20) NOT NULL DEFAULT 'RECORDED',
  voided_at TIMESTAMPTZ(3),
  voided_by_id UUID,
  void_reason VARCHAR(1000),
  created_by_id UUID NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pmoc_air_quality_assessments_pkey PRIMARY KEY (id),
  CONSTRAINT pmoc_air_quality_assessments_status_check CHECK (status IN ('RECORDED','VOIDED')),
  CONSTRAINT pmoc_air_quality_assessments_void_check CHECK (
    (status = 'RECORDED' AND voided_at IS NULL AND voided_by_id IS NULL AND void_reason IS NULL)
    OR (status = 'VOIDED' AND voided_at IS NOT NULL AND length(btrim(coalesce(void_reason,''))) > 0)
  ),
  CONSTRAINT pmoc_air_quality_assessments_collector_check CHECK (length(btrim(collector_name)) > 0)
);
ALTER TABLE pmoc_air_quality_assessments ADD CONSTRAINT pmoc_air_quality_assessments_organization_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_assessments ADD CONSTRAINT pmoc_air_quality_assessments_business_unit_fkey FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT ON UPDATE CASCADE;
-- Organização e unidade da avaliação são as do plano, garantidas pelo banco.
ALTER TABLE pmoc_air_quality_assessments ADD CONSTRAINT pmoc_air_quality_assessments_plan_scope_fk FOREIGN KEY (plan_id, organization_id, business_unit_id) REFERENCES pmoc_plans(id, organization_id, business_unit_id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_assessments ADD CONSTRAINT pmoc_air_quality_assessments_collector_fkey FOREIGN KEY (collector_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_assessments ADD CONSTRAINT pmoc_air_quality_assessments_created_by_fkey FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_assessments ADD CONSTRAINT pmoc_air_quality_assessments_voided_by_fkey FOREIGN KEY (voided_by_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_assessments ADD CONSTRAINT pmoc_air_quality_assessments_org_key UNIQUE (id, organization_id);
CREATE INDEX pmoc_air_quality_assessments_plan_idx ON pmoc_air_quality_assessments(organization_id, plan_id, collected_at);
CREATE INDEX pmoc_air_quality_assessments_unit_idx ON pmoc_air_quality_assessments(organization_id, business_unit_id, status);

CREATE TABLE pmoc_air_quality_measurements (
  id UUID NOT NULL,
  organization_id UUID NOT NULL,
  assessment_id UUID NOT NULL,
  environment_id VARCHAR(64) NOT NULL,
  environment_name VARCHAR(160) NOT NULL,
  sampling_point VARCHAR(160),
  parameter VARCHAR(40) NOT NULL,
  parameter_label VARCHAR(120) NOT NULL,
  value DECIMAL(14,4) NOT NULL,
  unit VARCHAR(30) NOT NULL,
  method VARCHAR(300) NOT NULL,
  limit_min DECIMAL(14,4),
  limit_max DECIMAL(14,4),
  limit_reference VARCHAR(300),
  limit_defined_by_id UUID,
  limit_defined_at TIMESTAMPTZ(3),
  outcome VARCHAR(20) GENERATED ALWAYS AS (
    CASE
      WHEN limit_reference IS NULL THEN 'NO_REFERENCE'
      WHEN (limit_min IS NOT NULL AND value < limit_min)
        OR (limit_max IS NOT NULL AND value > limit_max) THEN 'OUTSIDE'
      ELSE 'WITHIN'
    END
  ) STORED NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pmoc_air_quality_measurements_pkey PRIMARY KEY (id),
  CONSTRAINT pmoc_air_quality_measurements_text_check CHECK (
    length(btrim(environment_name)) > 0 AND length(btrim(parameter_label)) > 0
    AND length(btrim(unit)) > 0 AND length(btrim(method)) > 0
  ),
  -- Limite é tudo ou nada: valor(es), referência, autor e data juntos.
  CONSTRAINT pmoc_air_quality_measurements_limit_check CHECK (
    (limit_min IS NULL AND limit_max IS NULL AND limit_reference IS NULL
      AND limit_defined_by_id IS NULL AND limit_defined_at IS NULL)
    OR (
      (limit_min IS NOT NULL OR limit_max IS NOT NULL)
      AND (limit_min IS NULL OR limit_max IS NULL OR limit_min <= limit_max)
      AND length(btrim(coalesce(limit_reference,''))) > 0
      AND limit_defined_by_id IS NOT NULL AND limit_defined_at IS NOT NULL
    )
  )
);
ALTER TABLE pmoc_air_quality_measurements ADD CONSTRAINT pmoc_air_quality_measurements_organization_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_measurements ADD CONSTRAINT pmoc_air_quality_measurements_assessment_scope_fk FOREIGN KEY (assessment_id, organization_id) REFERENCES pmoc_air_quality_assessments(id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_measurements ADD CONSTRAINT pmoc_air_quality_measurements_org_key UNIQUE (id, organization_id);
ALTER TABLE pmoc_air_quality_measurements ADD CONSTRAINT pmoc_air_quality_measurements_limit_defined_by_fkey FOREIGN KEY (limit_defined_by_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX pmoc_air_quality_measurements_assessment_idx ON pmoc_air_quality_measurements(organization_id, assessment_id);
CREATE INDEX pmoc_air_quality_measurements_outcome_idx ON pmoc_air_quality_measurements(organization_id, outcome);

-- O que foi medido não muda depois de registrado; só o limite (pelo RT).
CREATE FUNCTION pmoc_air_quality_measurement_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.assessment_id IS DISTINCT FROM OLD.assessment_id
     OR NEW.environment_id IS DISTINCT FROM OLD.environment_id
     OR NEW.environment_name IS DISTINCT FROM OLD.environment_name
     OR NEW.sampling_point IS DISTINCT FROM OLD.sampling_point
     OR NEW.parameter IS DISTINCT FROM OLD.parameter
     OR NEW.parameter_label IS DISTINCT FROM OLD.parameter_label
     OR NEW.value IS DISTINCT FROM OLD.value
     OR NEW.unit IS DISTINCT FROM OLD.unit
     OR NEW.method IS DISTINCT FROM OLD.method
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'pmoc_air_quality_measurement_immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pmoc_air_quality_measurement_immutable BEFORE UPDATE ON pmoc_air_quality_measurements
FOR EACH ROW EXECUTE FUNCTION pmoc_air_quality_measurement_immutable();

-- A coleta registrada também não muda; só a anulação.
CREATE FUNCTION pmoc_air_quality_assessment_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.business_unit_id IS DISTINCT FROM OLD.business_unit_id
     OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
     OR NEW.collected_at IS DISTINCT FROM OLD.collected_at
     OR NEW.collector_name IS DISTINCT FROM OLD.collector_name
     OR NEW.laboratory_name IS DISTINCT FROM OLD.laboratory_name
     OR NEW.laboratory_accreditation IS DISTINCT FROM OLD.laboratory_accreditation
     OR NEW.report_number IS DISTINCT FROM OLD.report_number
     OR NEW.reference_standard IS DISTINCT FROM OLD.reference_standard
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.created_by_id IS DISTINCT FROM OLD.created_by_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     -- Referência a usuário só pode cair para NULL (remoção do usuário).
     OR (NEW.collector_user_id IS DISTINCT FROM OLD.collector_user_id AND NEW.collector_user_id IS NOT NULL)
     -- Anulada é final: motivo, data e estado não mudam mais.
     OR (OLD.status = 'VOIDED' AND (
          NEW.status IS DISTINCT FROM OLD.status
          OR NEW.voided_at IS DISTINCT FROM OLD.voided_at
          OR NEW.void_reason IS DISTINCT FROM OLD.void_reason
          OR (NEW.voided_by_id IS DISTINCT FROM OLD.voided_by_id AND NEW.voided_by_id IS NOT NULL))) THEN
    RAISE EXCEPTION 'pmoc_air_quality_assessment_immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pmoc_air_quality_assessment_immutable BEFORE UPDATE ON pmoc_air_quality_assessments
FOR EACH ROW EXECUTE FUNCTION pmoc_air_quality_assessment_immutable();

CREATE TABLE pmoc_air_quality_attachments (
  id UUID NOT NULL,
  organization_id UUID NOT NULL,
  assessment_id UUID NOT NULL,
  storage_file_id UUID NOT NULL,
  kind VARCHAR(20) NOT NULL DEFAULT 'REPORT',
  caption VARCHAR(300),
  uploaded_by_id UUID NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pmoc_air_quality_attachments_pkey PRIMARY KEY (id),
  CONSTRAINT pmoc_air_quality_attachments_file_key UNIQUE (assessment_id, storage_file_id),
  CONSTRAINT pmoc_air_quality_attachments_kind_check CHECK (kind IN ('REPORT','PHOTO','OTHER'))
);
ALTER TABLE pmoc_air_quality_attachments ADD CONSTRAINT pmoc_air_quality_attachments_organization_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_attachments ADD CONSTRAINT pmoc_air_quality_attachments_assessment_scope_fk FOREIGN KEY (assessment_id, organization_id) REFERENCES pmoc_air_quality_assessments(id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_attachments ADD CONSTRAINT pmoc_air_quality_attachments_file_scope_fk FOREIGN KEY (storage_file_id, organization_id) REFERENCES storage_files(id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_attachments ADD CONSTRAINT pmoc_air_quality_attachments_uploaded_by_fkey FOREIGN KEY (uploaded_by_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX pmoc_air_quality_attachments_assessment_idx ON pmoc_air_quality_attachments(organization_id, assessment_id, created_at);

CREATE TABLE pmoc_air_quality_corrective_actions (
  id UUID NOT NULL,
  organization_id UUID NOT NULL,
  measurement_id UUID NOT NULL,
  description VARCHAR(2000) NOT NULL,
  responsible_user_id UUID,
  due_on DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'OPEN',
  resolution VARCHAR(2000),
  resolved_at TIMESTAMPTZ(3),
  resolved_by_id UUID,
  verification_assessment_id UUID,
  created_by_id UUID NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pmoc_air_quality_corrective_actions_pkey PRIMARY KEY (id),
  CONSTRAINT pmoc_air_quality_corrective_actions_status_check CHECK (status IN ('OPEN','RESOLVED')),
  CONSTRAINT pmoc_air_quality_corrective_actions_description_check CHECK (length(btrim(description)) > 0),
  CONSTRAINT pmoc_air_quality_corrective_actions_resolution_check CHECK (
    (status = 'OPEN' AND resolution IS NULL AND resolved_at IS NULL AND resolved_by_id IS NULL)
    OR (status = 'RESOLVED' AND length(btrim(coalesce(resolution,''))) > 0 AND resolved_at IS NOT NULL)
  )
);
ALTER TABLE pmoc_air_quality_corrective_actions ADD CONSTRAINT pmoc_air_quality_corrective_actions_organization_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_corrective_actions ADD CONSTRAINT pmoc_air_quality_corrective_actions_measurement_scope_fk FOREIGN KEY (measurement_id, organization_id) REFERENCES pmoc_air_quality_measurements(id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_corrective_actions ADD CONSTRAINT pmoc_air_quality_corrective_actions_responsible_fkey FOREIGN KEY (responsible_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_corrective_actions ADD CONSTRAINT pmoc_air_quality_corrective_actions_created_by_fkey FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_corrective_actions ADD CONSTRAINT pmoc_air_quality_corrective_actions_resolved_by_fkey FOREIGN KEY (resolved_by_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE pmoc_air_quality_corrective_actions ADD CONSTRAINT pmoc_air_quality_corrective_actions_verification_scope_fk FOREIGN KEY (verification_assessment_id, organization_id) REFERENCES pmoc_air_quality_assessments(id, organization_id) ON DELETE SET NULL (verification_assessment_id) ON UPDATE CASCADE;
CREATE INDEX pmoc_air_quality_corrective_actions_measurement_idx ON pmoc_air_quality_corrective_actions(organization_id, measurement_id);
CREATE INDEX pmoc_air_quality_corrective_actions_status_idx ON pmoc_air_quality_corrective_actions(organization_id, status, due_on);

-- Isolamento: organização + unidade da avaliação, como nas evidências PMOC.
ALTER TABLE pmoc_air_quality_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE pmoc_air_quality_assessments FORCE ROW LEVEL SECURITY;
CREATE POLICY pmoc_air_quality_assessments_isolation ON pmoc_air_quality_assessments FOR ALL
USING (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND business_unit_id = ANY(app_current_business_unit_ids())))
WITH CHECK (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND business_unit_id = ANY(app_current_business_unit_ids())));

ALTER TABLE pmoc_air_quality_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE pmoc_air_quality_measurements FORCE ROW LEVEL SECURITY;
CREATE POLICY pmoc_air_quality_measurements_isolation ON pmoc_air_quality_measurements FOR ALL
USING (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND EXISTS (
  SELECT 1 FROM pmoc_air_quality_assessments a WHERE a.id = pmoc_air_quality_measurements.assessment_id
    AND a.organization_id = pmoc_air_quality_measurements.organization_id
    AND a.business_unit_id = ANY(app_current_business_unit_ids()))))
WITH CHECK (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND EXISTS (
  SELECT 1 FROM pmoc_air_quality_assessments a WHERE a.id = pmoc_air_quality_measurements.assessment_id
    AND a.organization_id = pmoc_air_quality_measurements.organization_id
    AND a.business_unit_id = ANY(app_current_business_unit_ids()))));

ALTER TABLE pmoc_air_quality_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE pmoc_air_quality_attachments FORCE ROW LEVEL SECURITY;
CREATE POLICY pmoc_air_quality_attachments_isolation ON pmoc_air_quality_attachments FOR ALL
USING (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND EXISTS (
  SELECT 1 FROM pmoc_air_quality_assessments a WHERE a.id = pmoc_air_quality_attachments.assessment_id
    AND a.organization_id = pmoc_air_quality_attachments.organization_id
    AND a.business_unit_id = ANY(app_current_business_unit_ids()))))
WITH CHECK (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND EXISTS (
  SELECT 1 FROM pmoc_air_quality_assessments a WHERE a.id = pmoc_air_quality_attachments.assessment_id
    AND a.organization_id = pmoc_air_quality_attachments.organization_id
    AND a.business_unit_id = ANY(app_current_business_unit_ids()))));

ALTER TABLE pmoc_air_quality_corrective_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pmoc_air_quality_corrective_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY pmoc_air_quality_corrective_actions_isolation ON pmoc_air_quality_corrective_actions FOR ALL
USING (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND EXISTS (
  SELECT 1 FROM pmoc_air_quality_measurements m
  JOIN pmoc_air_quality_assessments a ON a.id = m.assessment_id
  WHERE m.id = pmoc_air_quality_corrective_actions.measurement_id
    AND m.organization_id = pmoc_air_quality_corrective_actions.organization_id
    AND a.business_unit_id = ANY(app_current_business_unit_ids()))))
WITH CHECK (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND EXISTS (
  SELECT 1 FROM pmoc_air_quality_measurements m
  JOIN pmoc_air_quality_assessments a ON a.id = m.assessment_id
  WHERE m.id = pmoc_air_quality_corrective_actions.measurement_id
    AND m.organization_id = pmoc_air_quality_corrective_actions.organization_id
    AND a.business_unit_id = ANY(app_current_business_unit_ids()))));

GRANT SELECT, INSERT, UPDATE ON TABLE
  pmoc_air_quality_assessments,
  pmoc_air_quality_measurements,
  pmoc_air_quality_attachments,
  pmoc_air_quality_corrective_actions
TO orbit_app;
