-- Evidências por serviço da OS.
--
-- Numa OS com serviço secundário, o roteiro do técnico tem uma etapa de fotos
-- para cada serviço, e o relatório separa o registro fotográfico do mesmo
-- jeito. A coluna diz de qual serviço é a foto; nula nas anteriores (e nas de
-- PMOC e RVT), que valem para o serviço primário.
ALTER TABLE "field_evidence_uploads"
  ADD COLUMN "service_slot" VARCHAR(20);

ALTER TABLE "field_evidence_uploads"
  ADD CONSTRAINT "field_evidence_uploads_service_slot_check"
  CHECK ("service_slot" IS NULL OR "service_slot" IN ('PRIMARY', 'SECONDARY'));

ALTER TABLE "field_evidence"
  ADD COLUMN "service_slot" VARCHAR(20);

ALTER TABLE "field_evidence"
  ADD CONSTRAINT "field_evidence_service_slot_check"
  CHECK ("service_slot" IS NULL OR "service_slot" IN ('PRIMARY', 'SECONDARY'));
