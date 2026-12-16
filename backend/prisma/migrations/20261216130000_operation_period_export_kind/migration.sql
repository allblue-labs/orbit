ALTER TABLE document_exports DROP CONSTRAINT document_exports_kind_check;
ALTER TABLE document_exports ADD CONSTRAINT document_exports_kind_check
  CHECK (kind IN ('QUOTE', 'QUOTE_ACCEPTED', 'PMOC_PLAN', 'EQUIPMENT_QR', 'PMOC_DOSSIER', 'OPERATION_PERIOD'));
