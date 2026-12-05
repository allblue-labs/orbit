-- Checklist por serviço da OS.
--
-- Uma OS com serviço secundário pode ter um checklist para cada serviço — o
-- da desinstalação e o da instalação, por exemplo. A coluna diz de qual
-- serviço é a execução. Nula nas execuções anteriores (e nas de RVT), que
-- valem para o serviço primário: nada muda para elas.
ALTER TABLE "checklist_executions"
  ADD COLUMN "service_slot" VARCHAR(20);

ALTER TABLE "checklist_executions"
  ADD CONSTRAINT "checklist_executions_service_slot_check"
  CHECK ("service_slot" IS NULL OR "service_slot" IN ('PRIMARY', 'SECONDARY'));
