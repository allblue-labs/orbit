BEGIN;
SET LOCAL row_security = off;
SET LOCAL lock_timeout = '10s';

-- Estes roteiros de catálogo são específicos. Corrige apenas a classificação,
-- sem alterar itens, versões ou execuções de OS, PMOC e RVT já existentes.
UPDATE checklist_templates
SET is_general = false,
    operation_kind = COALESCE(operation_kind, 'MAINTENANCE'),
    updated_at = now()
WHERE is_general AND key IN ('MANUTENCAO_PREVENTIVA', 'REFRIGERACAO_COMERCIAL');

ALTER TABLE checklist_templates
  ADD CONSTRAINT checklist_templates_preventive_not_general
  CHECK (NOT is_general OR key NOT IN ('MANUTENCAO_PREVENTIVA', 'REFRIGERACAO_COMERCIAL'));

COMMIT;
