-- L5 — dossiê do PMOC por instalação e período (exportação assíncrona, ZIP).
-- Só amplia o domínio de `kind`; nenhuma linha existente muda.
ALTER TABLE "document_exports" DROP CONSTRAINT "document_exports_kind_check";
ALTER TABLE "document_exports" ADD CONSTRAINT "document_exports_kind_check"
  CHECK ("kind" IN ('QUOTE','QUOTE_ACCEPTED','PMOC_PLAN','EQUIPMENT_QR','PMOC_DOSSIER'));
