-- Os itens de cada serviço da Ordem de Serviço.
--
-- Uma OS tem um serviço primário e, opcionalmente, um secundário (tipo,
-- endereço e setor). O que se cobra em cada um são itens: serviços já
-- precificados em "Produtos e Serviços" (quantidade × preço do catálogo) e
-- serviços avulsos, descritos à mão com o seu valor.
--
-- Quando a OS tem itens, `operations.manual_amount` passa a ser a soma deles,
-- gravada pelo servidor na mesma transação. Assim o restante do sistema —
-- financeiro, comissão, valor visível em campo — continua lendo um número só.
--
-- A descrição, a unidade e o preço são copiados do catálogo: a OS é um
-- documento, e renomear ou reprecificar o serviço depois não reescreve o que
-- já foi combinado com o cliente.

CREATE TABLE "operation_service_items" (
  "id"               UUID           NOT NULL,
  "organization_id"  UUID           NOT NULL,
  "business_unit_id" UUID           NOT NULL,
  "operation_id"     UUID           NOT NULL,
  "service_slot"     VARCHAR(20)    NOT NULL,
  "catalog_item_id"  UUID,
  "description"      VARCHAR(255)   NOT NULL,
  "unit"             VARCHAR(20)    NOT NULL DEFAULT 'UN',
  "quantity"         DECIMAL(14, 3) NOT NULL,
  "unit_price"       DECIMAL(14, 2) NOT NULL,
  "position"         INTEGER        NOT NULL DEFAULT 0,
  "created_at"       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"       TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "operation_service_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "operation_service_items_slot_check"
    CHECK ("service_slot" IN ('PRIMARY', 'SECONDARY')),
  CONSTRAINT "operation_service_items_description_check"
    CHECK (btrim("description") <> ''),
  CONSTRAINT "operation_service_items_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "operation_service_items_price_check" CHECK ("unit_price" >= 0)
);

CREATE INDEX "operation_service_items_operation_id_service_slot_position_idx"
  ON "operation_service_items" ("operation_id", "service_slot", "position");
CREATE INDEX "operation_service_items_catalog_item_id_organization_id_idx"
  ON "operation_service_items" ("catalog_item_id", "organization_id");
CREATE INDEX "operation_service_items_operation_scope_lookup"
  ON "operation_service_items" ("operation_id", "organization_id", "business_unit_id");

ALTER TABLE "operation_service_items"
  ADD CONSTRAINT "operation_service_items_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "operation_service_items"
  ADD CONSTRAINT "operation_service_items_operation_id_fkey"
  FOREIGN KEY ("operation_id") REFERENCES "operations"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "operation_service_items"
  ADD CONSTRAINT "operation_service_items_catalog_item_id_fkey"
  FOREIGN KEY ("catalog_item_id") REFERENCES "products"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- O escopo composto: o item é da mesma organização e unidade da OS, e o
-- serviço do catálogo é da mesma organização. Nunca de outra.
ALTER TABLE "operation_service_items"
  ADD CONSTRAINT "operation_service_items_operation_scope_fk"
  FOREIGN KEY ("operation_id", "organization_id", "business_unit_id")
  REFERENCES "operations"("id", "organization_id", "business_unit_id")
  ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "operation_service_items"
  ADD CONSTRAINT "operation_service_items_catalog_scope_fk"
  FOREIGN KEY ("catalog_item_id", "organization_id")
  REFERENCES "products"("id", "organization_id")
  ON DELETE SET NULL ("catalog_item_id") ON UPDATE RESTRICT;

ALTER TABLE "operation_service_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "operation_service_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "operation_service_items_tenant" ON "operation_service_items" FOR ALL
  USING (app_is_platform_admin() OR organization_id = app_current_organization_id())
  WITH CHECK (app_is_platform_admin() OR organization_id = app_current_organization_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON "operation_service_items" TO orbit_app;

COMMENT ON TABLE "operation_service_items" IS
  'Itens de cada serviço da OS (catálogo ou avulso); a soma é o valor da OS.';
