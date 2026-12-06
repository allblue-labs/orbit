-- Serviço secundário na mesma Ordem de Serviço.
--
-- Uma OS pode carregar dois serviços — "Desinstalação" num endereço e
-- "Instalação" em outro, por exemplo. O primário continua nas colunas de sempre
-- (`kind`, `customer_address_id`, `sector`); o secundário é opcional e mora em
-- colunas próprias. `secondary_kind` nulo significa que a OS tem um serviço só.

ALTER TABLE "operations"
  ADD COLUMN "secondary_kind" VARCHAR(60),
  ADD COLUMN "secondary_customer_address_id" UUID,
  ADD COLUMN "secondary_sector" VARCHAR(120);

-- "Endereço ou setor sem tipo de serviço" é recusado pelo serviço, não por
-- CHECK: o Prisma grava a troca do vínculo do endereço num comando separado, e
-- um CHECK de linha veria o estado intermediário de uma remoção legítima.

ALTER TABLE "operations"
  ADD CONSTRAINT "operations_secondary_customer_address_id_fkey"
  FOREIGN KEY ("secondary_customer_address_id")
  REFERENCES "customer_addresses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- O mesmo escopo composto do endereço primário: o endereço é da organização
-- da OS, nunca de outra.
ALTER TABLE "operations"
  ADD CONSTRAINT "operations_secondary_address_scope_fk"
  FOREIGN KEY ("secondary_customer_address_id", "organization_id")
  REFERENCES "customer_addresses"("id", "organization_id")
  ON DELETE SET NULL ("secondary_customer_address_id") ON UPDATE RESTRICT;

CREATE INDEX "operations_organization_id_secondary_customer_address_id_idx"
  ON "operations"("organization_id", "secondary_customer_address_id");
CREATE INDEX "operations_secondary_address_scope_lookup"
  ON "operations"("secondary_customer_address_id", "organization_id");

-- O aceite do cliente vale para o que ele viu. Acrescentar, trocar ou tirar o
-- serviço secundário muda o conteúdo da OS tanto quanto mudar o endereço do
-- primário — e invalida o aceite do mesmo jeito.
CREATE OR REPLACE FUNCTION invalidate_operation_customer_acknowledgement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF ROW(
    OLD.customer_id, OLD.customer_address_id, OLD.sector, OLD.title,
    OLD.description, OLD.scheduled_start, OLD.scheduled_end, OLD.location,
    OLD.secondary_kind, OLD.secondary_customer_address_id, OLD.secondary_sector
  ) IS DISTINCT FROM ROW(
    NEW.customer_id, NEW.customer_address_id, NEW.sector, NEW.title,
    NEW.description, NEW.scheduled_start, NEW.scheduled_end, NEW.location,
    NEW.secondary_kind, NEW.secondary_customer_address_id, NEW.secondary_sector
  ) THEN
    UPDATE customer_acknowledgements
       SET invalidated_at = CURRENT_TIMESTAMP,
           invalidation_reason = 'EXECUTION_CONTENT_CHANGED'
     WHERE organization_id = OLD.organization_id
       AND execution_type = 'OPERATION'
       AND execution_id = OLD.id
       AND invalidated_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS operations_invalidate_customer_acknowledgement ON operations;
CREATE TRIGGER operations_invalidate_customer_acknowledgement
AFTER UPDATE OF customer_id, customer_address_id, sector, title, description,
  scheduled_start, scheduled_end, location,
  secondary_kind, secondary_customer_address_id, secondary_sector
ON operations
FOR EACH ROW
EXECUTE FUNCTION invalidate_operation_customer_acknowledgement();
