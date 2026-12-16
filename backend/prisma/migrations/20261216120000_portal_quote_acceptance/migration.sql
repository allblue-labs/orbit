-- The portal can discover its own proposals without assuming a business unit.
-- Acceptance still writes through the existing versioned, locked quote flow.
CREATE POLICY quotes_portal_read ON quotes FOR SELECT
  USING (
    app_current_actor_type() = 'CUSTOMER_PORTAL'
    AND organization_id = app_current_organization_id()
    AND customer_id = app_current_customer_id()
    AND deleted_at IS NULL
  );

CREATE POLICY quote_acceptance_portal_read ON quote_acceptance_links FOR SELECT
  USING (
    app_current_actor_type() = 'CUSTOMER_PORTAL'
    AND organization_id = app_current_organization_id()
    AND EXISTS (
      SELECT 1 FROM quotes q
      WHERE q.id = quote_acceptance_links.quote_id
        AND q.organization_id = quote_acceptance_links.organization_id
        AND q.business_unit_id = quote_acceptance_links.business_unit_id
        AND q.customer_id = app_current_customer_id()
        AND q.deleted_at IS NULL
    )
  );
