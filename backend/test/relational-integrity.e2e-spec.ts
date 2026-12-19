import { Pool, type PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  manifest,
  scopeRules,
  violationSql,
} from '../src/database/relational-integrity/contract';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';
import { OPERATIONAL_PURGE_TABLES } from '../src/modules/billing/retention/purge-tables';

jest.setTimeout(120000);
interface Scope {
  org: string;
  unit: string;
  customer: string;
  asset: string;
  config: string;
}
describe('PR-12 — real PostgreSQL relational boundaries and safe upgrade', () => {
  const admin = adminPrisma();
  const db = new Pool({ connectionString: process.env.DATABASE_URL });
  const runtime = new Pool({ connectionString: process.env.APP_DATABASE_URL });
  let userId: string,
    a: Scope,
    b: Scope,
    otherUnit: string,
    otherCustomer: string;
  async function fixture(): Promise<Scope> {
    const plan = await admin.plan.findFirstOrThrow({
      where: { isActive: true },
    });
    const org = await admin.organization.create({
      data: {
        ownerUserId: userId,
        planId: plan.id,
        slug: `pr12-${randomUUID()}`,
        displayName: 'Integrity fixture',
        primarySegment: 'HVAC',
        status: 'ACTIVE',
        subscriptionStatus: 'ACTIVE',
      },
    });
    const unit = await admin.businessUnit.create({
      data: {
        organizationId: org.id,
        slug: 'matriz',
        type: 'HEADQUARTERS',
        isPrimary: true,
        legalName: 'Fixture LTDA',
        documentType: 'CNPJ',
        documentNumber: randomUUID().replace(/-/g, '').slice(0, 14),
        city: 'Recife',
        street: 'Rua Teste',
        status: 'ACTIVE',
      },
    });
    const customer = await admin.customer.create({
      data: { organizationId: org.id, legalName: 'Fixture customer' },
    });
    const asset = await admin.asset.create({
      data: {
        organizationId: org.id,
        businessUnitId: unit.id,
        customerId: customer.id,
        name: 'Fixture equipment',
        category: 'HVAC',
      },
    });
    const config = await admin.rvtConfiguration.create({
      data: {
        organizationId: org.id,
        businessUnitId: unit.id,
        customerId: customer.id,
        code: `RVT-${randomUUID()}`,
        name: 'Fixture RVT',
        scheduleMode: 'ONE_TIME',
        coverageStart: new Date(),
        timezone: 'America/Recife',
        serviceLocation: {},
        createdById: userId,
      },
    });
    return {
      org: org.id,
      unit: unit.id,
      customer: customer.id,
      asset: asset.id,
      config: config.id,
    };
  }
  async function inScope<T>(
    scope: Scope,
    work: (tx: PoolClient) => Promise<T>,
  ): Promise<T> {
    const tx = await runtime.connect();
    try {
      await tx.query('BEGIN');
      await tx.query(
        "SELECT set_config('app.user_id',$1,true),set_config('app.organization_id',$2,true),set_config('app.business_unit_ids',$3,true),set_config('app.is_platform_admin','false',true)",
        [userId, scope.org, scope.unit],
      );
      const result = await work(tx);
      await tx.query('COMMIT');
      return result;
    } catch (error) {
      await tx.query('ROLLBACK');
      throw error;
    } finally {
      tx.release();
    }
  }
  const configuration = (
    scope: Scope,
    customer = scope.customer,
    unit = scope.unit,
  ) =>
    inScope(scope, (tx) =>
      tx.query(
        `INSERT INTO rvt_configurations(id,organization_id,business_unit_id,customer_id,code,name,schedule_mode,coverage_start,timezone,service_location,created_by_id,updated_at) VALUES($1,$2,$3,$4,$5,'RVT','ONE_TIME',CURRENT_DATE,'America/Recife','{}',$6,now()) RETURNING id`,
        [randomUUID(), scope.org, unit, customer, randomUUID(), userId],
      ),
    );
  const link = (scope: Scope, asset: string) =>
    inScope(scope, (tx) =>
      tx.query(
        'INSERT INTO rvt_configuration_equipment(id,organization_id,configuration_id,asset_id) VALUES($1,$2,$3,$4)',
        [randomUUID(), scope.org, scope.config, asset],
      ),
    );
  beforeAll(async () => {
    if (!process.env.ORBIT_E2E_DATABASE?.startsWith('orbit_e2e_'))
      throw new Error('Disposable DB only');
    const email = `pr12.${randomUUID()}@example.test`;
    userId = (
      await admin.user.create({
        data: {
          email,
          normalizedEmail: email,
          firstName: 'Fixture',
          lastName: 'Integrity',
          displayName: 'Fixture',
          status: 'ACTIVE',
        },
      })
    ).id;
    a = await fixture();
    b = await fixture();
    otherUnit = (
      await admin.businessUnit.create({
        data: {
          organizationId: a.org,
          slug: 'filial',
          type: 'BRANCH',
          legalName: 'Filial',
          documentType: 'CNPJ',
          documentNumber: randomUUID().replace(/-/g, '').slice(0, 14),
          city: 'Recife',
          street: 'Rua',
          status: 'ACTIVE',
        },
      })
    ).id;
    otherCustomer = (
      await admin.customer.create({
        data: { organizationId: a.org, legalName: 'Other customer' },
      })
    ).id;
  });
  afterAll(async () => {
    await runtime.end();
    await db.end();
    await disconnectAdminPrisma();
  });
  it('uses the restricted runtime role and retains the reviewed FK inventory', async () => {
    const role = await runtime.query<{
      rolsuper: boolean;
      rolbypassrls: boolean;
    }>('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user');
    expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
    const rows = await db.query<{ name: string }>(
      "SELECT conname AS name FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public' AND contype='f' AND conname NOT LIKE 'pr12_%' AND conname NOT LIKE 'pr13_%' AND conname NOT LIKE 'ses_owner_%'",
    );
    expect(rows.rows.map((r) => r.name).sort()).toEqual(
      [
        ...manifest.baselineForeignKeys.map((r) => r.conname),
        // Reviewed additions after the PR-12 baseline.
        'background_job_failures_job_scope_fk',
        'billing_plan_upgrades_subscription_id_organization_id_fkey',
        'billing_refund_requests_subscription_id_organization_id_fkey',
        'billing_support_tickets_subscription_id_organization_id_fkey',
        'customer_portal_biometric_identity_fkey',
        'document_exports_acceptance_scope_fk',
        'document_exports_file_scope_fk',
        'document_exports_job_scope_fk',
        'document_exports_organization_id_fkey',
        'document_exports_unit_scope_fk',
        'email_outbound_contact_fk',
        'equipment_service_history_asset_id_fkey',
        'equipment_service_history_operation_id_fkey',
        'http_idempotency_records_actor_id_fkey',
        'http_idempotency_records_organization_id_fkey',
        'identity_biometric_credentials_user_fkey',
        'plan_stripe_prices_plan_code_fkey',
        'plans_catalog_tenant_id_fkey',
        'product_sales_business_unit_id_fkey',
        'product_sales_customer_id_fkey',
        'product_sales_customer_scope',
        'product_sales_organization_id_fkey',
        'product_sales_receipt_id_fkey',
        'product_sales_receipt_scope',
        'product_sales_unit_scope',
        // ADM-08 corporate administration (reviewed in ADM-10.A): tenant rows cascade from
        // organizations; support interactions use composite (ticket, organization) keys; the
        // promotion links point to global campaigns and keep usage history from being deleted.
        'billing_checkout_attempts_promotion_id_fkey',
        'corporate_commercial_commands_organization_id_fkey',
        'corporate_subscription_access_commands_organization_id_fkey',
        'organization_subscriptions_access_grant_fkey',
        'subscription_access_grants_organization_id_fkey',
        'subscription_access_grants_subscription_fkey',
        'corporate_promotion_commands_promotion_id_fkey',
        'corporate_support_interaction_administrative_ticket_id_org_fkey',
        'corporate_support_interaction_billing_ticket_id_organizati_fkey',
        'corporate_support_tickets_organization_id_fkey',
        // Feedback de produto: some com a organização; o autor removido vira NULL.
        'product_feedback_organization_id_fkey',
        'product_feedback_user_id_fkey',
        // Qualidade do ar do PMOC: escopo composto (organização, unidade) até o plano
        // e o arquivo; referências a pessoas caem para NULL e preservam o registro.
        'pmoc_air_quality_assessments_organization_fkey',
        'pmoc_air_quality_assessments_business_unit_fkey',
        'pmoc_air_quality_assessments_plan_scope_fk',
        'pmoc_air_quality_assessments_collector_fkey',
        'pmoc_air_quality_assessments_created_by_fkey',
        'pmoc_air_quality_assessments_voided_by_fkey',
        'pmoc_air_quality_measurements_organization_fkey',
        'pmoc_air_quality_measurements_assessment_scope_fk',
        'pmoc_air_quality_measurements_limit_defined_by_fkey',
        'pmoc_air_quality_attachments_organization_fkey',
        'pmoc_air_quality_attachments_assessment_scope_fk',
        'pmoc_air_quality_attachments_file_scope_fk',
        'pmoc_air_quality_attachments_uploaded_by_fkey',
        'pmoc_air_quality_corrective_actions_organization_fkey',
        'pmoc_air_quality_corrective_actions_measurement_scope_fk',
        'pmoc_air_quality_corrective_actions_responsible_fkey',
        'pmoc_air_quality_corrective_actions_created_by_fkey',
        'pmoc_air_quality_corrective_actions_resolved_by_fkey',
        'pmoc_air_quality_corrective_actions_verification_scope_fk',
        // Periodicidade por atividade: escopo do plano; o equipamento só pode ser
        // cobertura do mesmo plano (coverage_id, plan_id).
        'pmoc_activity_frequencies_organization_fkey',
        'pmoc_activity_frequencies_business_unit_fkey',
        'pmoc_activity_frequencies_plan_scope_fk',
        'pmoc_activity_frequencies_coverage_plan_fk',
        'pmoc_activity_frequencies_defined_by_fkey',
        'pmoc_activity_frequencies_revoked_by_fkey',
        'pmoc_report_returns_organization_fkey',
        'pmoc_report_returns_business_unit_fkey',
        'pmoc_report_returns_plan_scope_fk',
        'pmoc_report_returns_equipment_execution_fkey',
        'pmoc_report_returns_artifact_execution_fkey',
        'pmoc_report_returns_next_artifact_execution_fkey',
        'pmoc_report_returns_returned_by_fkey',
        'pmoc_report_returns_resubmitted_by_fkey',
        // Laudo de qualidade do ar: a execução do documento emitido; apagada,
        // a avaliação continua e só perde o vínculo.
        'pmoc_air_quality_assessments_report_fkey',
        // Serviço secundário da OS: endereço do mesmo escopo do primário.
        'operations_secondary_customer_address_id_fkey',
        'operations_secondary_address_scope_fk',
        // Itens de cada serviço da OS: escopo da OS e serviço do catálogo da
        // mesma organização.
        'operation_service_items_organization_id_fkey',
        'operation_service_items_operation_id_fkey',
        'operation_service_items_catalog_item_id_fkey',
        'operation_service_items_operation_scope_fk',
        'operation_service_items_catalog_scope_fk',
        // CN-01 — identidade Party (sem organização: Party é global).
        'connect_party_preferences_party_id_fkey',
        'parties_merged_into_id_fkey',
        'party_account_conversions_challenge_id_fkey',
        'party_accounts_party_id_fkey',
        'party_challenges_party_id_fkey',
        'party_consents_party_id_fkey',
        'party_sessions_party_id_fkey',
        // CN-02 — presença comercial: filhos presos ao perfil pela chave
        // composta (id, organização, unidade); o perfil, à unidade.
        'connect_business_profiles_created_by_user_id_fkey',
        'connect_business_profiles_organization_id_fkey',
        'connect_business_profiles_unit_fk',
        'connect_business_profiles_updated_by_user_id_fkey',
        'connect_coverage_areas_profile_fk',
        'connect_coverage_areas_region_code_fkey',
        'connect_profile_certifications_evidence_file_id_fkey',
        'connect_profile_certifications_profile_fk',
        'connect_profile_locations_profile_fk',
        'connect_profile_locations_set_by_user_id_fkey',
        'connect_profile_publications_profile_fk',
        'connect_profile_publications_published_by_user_id_fkey',
        'connect_profile_services_profile_fk',
        'connect_profile_transitions_actor_user_id_fkey',
        'connect_profile_transitions_profile_fk',
        'connect_profile_transitions_publication_id_fkey',
        'connect_publication_points_profile_fk',
        'connect_publication_points_publication_id_fkey',
        // CN-03 — solicitações e oportunidades do Connect.
        'connect_request_attachments_request_id_fkey',
        'connect_request_events_actor_user_id_fkey',
        'connect_request_events_recipient_id_fkey',
        'connect_request_events_request_id_fkey',
        'connect_request_outbox_recipient_id_fkey',
        'connect_request_outbox_request_id_fkey',
        'connect_request_recipients_acknowledged_by_user_id_fkey',
        'connect_request_recipients_declined_by_user_id_fkey',
        'connect_request_recipients_profile_fk',
        'connect_request_recipients_publication_id_fkey',
        'connect_request_recipients_request_id_fkey',
        'connect_request_recipients_unit_fk',
        'connect_request_sites_party_id_fkey',
        'connect_request_sites_request_id_fkey',
        'connect_requests_party_id_fkey',
        // CN-04 — conversas do Connect e aceite dos termos do prestador.
        'connect_conversation_events_actor_user_id_fkey',
        'connect_conversation_events_conversation_id_fkey',
        'connect_conversation_outbox_conversation_id_fkey',
        'connect_conversation_participants_conversation_id_fkey',
        'connect_conversation_participants_last_read_by_user_id_fkey',
        'connect_conversation_reports_conversation_id_fkey',
        'connect_conversation_reports_message_id_fkey',
        'connect_conversation_reports_reporter_user_id_fkey',
        'connect_conversations_recipient_id_fkey',
        'connect_conversations_request_id_fkey',
        'connect_conversations_unit_fk',
        'connect_message_attachments_conversation_id_fkey',
        'connect_message_attachments_message_id_fkey',
        'connect_messages_conversation_id_fkey',
        'connect_messages_sender_user_id_fkey',
        'connect_party_devices_party_id_fkey',
        'connect_provider_terms_acceptances_organization_id_fkey',
        'connect_provider_terms_acceptances_user_id_fkey',
        // CN-05 — propostas, contratações e vínculo com o ERP.
        'connect_contract_contacts_contract_id_fkey',
        'connect_contract_events_actor_user_id_fkey',
        'connect_contract_events_contract_id_fkey',
        'connect_contracts_business_unit_id_fkey',
        'connect_contracts_organization_id_fkey',
        'connect_contracts_proposal_id_fkey',
        'connect_contracts_recipient_id_fkey',
        'connect_contracts_request_id_fkey',
        'connect_erp_links_contract_id_fkey',
        'connect_erp_links_created_by_user_id_fkey',
        'connect_erp_links_customer_id_fkey',
        'connect_erp_links_operation_id_fkey',
        'connect_erp_links_organization_id_fkey',
        'connect_erp_links_quote_id_fkey',
        'connect_messages_proposal_id_fkey',
        'connect_proposal_events_actor_user_id_fkey',
        'connect_proposal_events_proposal_id_fkey',
        'connect_proposal_items_proposal_id_fkey',
        'connect_proposals_business_unit_id_fkey',
        'connect_proposals_created_by_user_id_fkey',
        'connect_proposals_organization_id_fkey',
        'connect_proposals_recipient_id_fkey',
        'connect_proposals_request_id_fkey',
        'connect_proposals_sent_by_user_id_fkey',
        'connect_proposals_superseded_by_id_fkey',
        'connect_proposals_updated_by_user_id_fkey',
        // TK-01…TK-05 — Toolkit (tabelas tk_*). Só existem depois que a imagem
        // compartilhada permite aplicar toolkit_retrieval; antes o CI parava ali.
        'tk_assertions_evidenceId_fkey',
        'tk_assertions_revisionId_fkey',
        'tk_attempts_runId_fkey',
        'tk_batches_manifestId_fkey',
        'tk_candidates_batchId_fkey',
        'tk_candidates_revisionId_fkey',
        'tk_decisions_revisionId_fkey',
        'tk_documents_sourceId_fkey',
        'tk_editions_documentId_fkey',
        'tk_evidence_editionId_fkey',
        'tk_grants_sourceId_fkey',
        'tk_manifests_runId_fkey',
        'tk_members_releaseId_fkey',
        'tk_members_revisionId_entityId_fkey',
        'tk_policies_sourceId_fkey',
        'tk_revisions_entityId_fkey',
        'tk_revisions_parentId_fkey',
        'tk_revisions_targetId_fkey',
        'tk_runs_sourceId_fkey',
        'tk_runs_sourceId_organizationId_fkey',
        'tk_search_documents_release_id_revision_id_fkey',
        'tk_search_ready_release_id_fkey',
        'tk_search_revoked_id_fkey',
      ].sort(),
    );
    const contactLink = await db.query<{
      definition: string;
      validated: boolean;
    }>(
      `SELECT pg_get_constraintdef(oid) AS definition, convalidated AS validated
       FROM pg_constraint
       WHERE conrelid = 'public.email_outbound_messages'::regclass
         AND conname = 'email_outbound_contact_fk'`,
    );
    expect(contactLink.rows).toEqual([
      {
        definition:
          'FOREIGN KEY (contact_submission_id) REFERENCES public_contact_submissions(id) ON DELETE SET NULL',
        validated: true,
      },
    ]);
    const invalid = await db.query(
      "SELECT conname FROM pg_constraint WHERE conname LIKE 'pr12_%' AND NOT convalidated",
    );
    expect(invalid.rows).toHaveLength(0);
    const constraints = await db.query<{ name: string }>(
      "SELECT conname AS name FROM pg_constraint WHERE conname LIKE 'pr12_%'",
    );
    expect(constraints.rows.map((r) => r.name).sort()).toEqual(
      scopeRules
        .filter((r) => r.kind === 'composite')
        .map((r) => r.name)
        .sort(),
    );
    const execute = await runtime.query<{ allowed: boolean }>(
      "SELECT has_function_privilege(current_user,'public.pr12_check_scope()','EXECUTE') AS allowed",
    );
    expect(execute.rows[0]?.allowed).toBe(false);
  });
  it('rejects the exact audited A → customer B write even when RLS permits the child', async () => {
    await expect(configuration(a, b.customer)).rejects.toMatchObject({
      code: '23503',
    });
    await expect(
      configuration(
        { ...a, unit: [a.unit, b.unit].join(',') },
        a.customer,
        b.unit,
      ),
    ).rejects.toMatchObject({
      code: '23503',
    });
    await expect(configuration(a)).resolves.toMatchObject({ rowCount: 1 });
    await expect(configuration(b)).resolves.toMatchObject({ rowCount: 1 });
  });
  it('rejects cross-tenant customers in assets and cross-tenant RVT equipment', async () => {
    await expect(
      inScope(a, (tx) =>
        tx.query('UPDATE assets SET customer_id=$1 WHERE id=$2', [
          b.customer,
          a.asset,
        ]),
      ),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(link(a, b.asset)).rejects.toMatchObject({ code: '23503' });
    await expect(link(a, a.asset)).resolves.toMatchObject({ rowCount: 1 });
  });
  it('rejects same-tenant RVT equipment belonging to another customer or unit', async () => {
    const wrong = await admin.asset.create({
      data: {
        organizationId: a.org,
        businessUnitId: a.unit,
        customerId: otherCustomer,
        name: 'Wrong customer',
        category: 'HVAC',
      },
    });
    await expect(link(a, wrong.id)).rejects.toMatchObject({ code: '23503' });
    const wrongUnit = await admin.asset.create({
      data: {
        organizationId: a.org,
        businessUnitId: otherUnit,
        customerId: a.customer,
        name: 'Wrong unit',
        category: 'HVAC',
      },
    });
    await expect(link(a, wrongUnit.id)).rejects.toMatchObject({
      code: '23503',
    });
  });
  it('enforces hierarchy unit equality independently of RLS unit grants', async () => {
    await expect(
      inScope({ ...a, unit: [a.unit, otherUnit].join(',') }, (tx) =>
        tx.query(
          `INSERT INTO rvt_occurrences(id,organization_id,business_unit_id,configuration_id,sequence_number,updated_at) VALUES($1,$2,$3,$4,100,now())`,
          [randomUUID(), a.org, otherUnit, a.config],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });
  it('rejects a foreign UUID embedded in the occurrence equipment array', async () => {
    await expect(
      inScope(a, (tx) =>
        tx.query(
          `INSERT INTO rvt_occurrences(id,organization_id,business_unit_id,configuration_id,sequence_number,equipment_ids,updated_at) VALUES($1,$2,$3,$4,101,$5,now())`,
          [randomUUID(), a.org, a.unit, a.config, [b.asset]],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });
  it('retains global checklist/template use but denies a tenant template from another tenant', async () => {
    const global = await admin.artifactTemplate.findFirstOrThrow({
      where: { organizationId: null },
    });
    const foreign = await admin.artifactTemplate.create({
      data: {
        organizationId: b.org,
        key: `PR12_${randomUUID()}`,
        name: 'Foreign template',
        artifactType: global.artifactType,
      },
    });
    const make = (id: string) =>
      inScope(a, (tx) =>
        tx.query(
          `INSERT INTO checklist_templates(id,organization_id,key,name,items,artifact_template_id,updated_at) VALUES($1,$2,$3,'Fixture','[]',$4,now())`,
          [randomUUID(), a.org, randomUUID(), id],
        ),
      );
    await expect(make(global.id)).resolves.toMatchObject({ rowCount: 1 });
    // Missing must not be mistaken for an existing global (NULL-tenant) row;
    // otherwise a concurrent parent INSERT could beat the original simple FK.
    const guard = scopeRules.find(
      (r) =>
        r.table === 'checklist_templates' &&
        r.column === 'artifact_template_id',
    )!;
    await expect(make(randomUUID())).rejects.toMatchObject({
      code: '23503',
      constraint: guard.name,
    });
    await expect(make(foreign.id)).rejects.toMatchObject({ code: '23503' });
    await expect(
      admin.artifactTemplate.update({
        where: { id: foreign.id },
        data: { organizationId: a.org },
      }),
    ).rejects.toThrow();
  });
  it('preserves optional FK SET NULL without nulling the child tenant', async () => {
    const customer = await admin.customer.create({
      data: { organizationId: a.org, legalName: 'Disposable' },
    });
    const address = await admin.contact.create({
      data: {
        organizationId: a.org,
        customerId: customer.id,
        name: 'Optional',
      },
    });
    // Contact uses ON DELETE CASCADE. The existing optional asset relation uses SET NULL.
    const asset = await admin.asset.create({
      data: {
        organizationId: a.org,
        businessUnitId: a.unit,
        customerId: customer.id,
        name: 'Optional customer',
        category: 'HVAC',
      },
    });
    await admin.customer.delete({ where: { id: customer.id } });
    expect(
      await admin.asset.findUniqueOrThrow({ where: { id: asset.id } }),
    ).toMatchObject({ organizationId: a.org, customerId: null });
    expect(
      await admin.contact.findUnique({ where: { id: address.id } }),
    ).toBeNull();
  });
  it('checks all rules with administrative visibility and no tenant payload', async () => {
    for (const rule of scopeRules)
      expect(
        (await db.query<{ violations: string }>(violationSql(rule))).rows[0]
          ?.violations,
      ).toBe('0');
  });
  it('refuses a dirty legacy upgrade atomically, then upgrades repaired data without deleting it', async () => {
    // Disposable fixture only: restore old constraints, reproducing the pre-PR schema.
    const client = await db.connect();
    const sql = readFileSync(
      resolve(
        __dirname,
        '../prisma/migrations/20261117100000_relational_tenant_integrity/migration.sql',
      ),
      'utf8',
    );
    try {
      const triggers = await client.query<{ table: string; name: string }>(
        "SELECT c.relname AS table,t.tgname AS name FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE NOT t.tgisinternal AND t.tgname LIKE 'pr12_%'",
      );
      for (const row of triggers.rows)
        await client.query(`DROP TRIGGER "${row.name}" ON "${row.table}"`);
      const constraints = await client.query<{ table: string; name: string }>(
        "SELECT c.relname AS table,k.conname AS name FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid WHERE k.conname LIKE 'pr12_%'",
      );
      for (const row of constraints.rows)
        await client.query(
          `ALTER TABLE "${row.table}" DROP CONSTRAINT "${row.name}"`,
        );
      // Later migrations reuse some of these unique keys. The original
      // migration is idempotent around parent keys, so retain those still used.
      const indexes = await client.query<{ name: string }>(
        `SELECT i.relname AS name FROM pg_class i
         WHERE i.relnamespace='public'::regnamespace AND i.relkind='i'
           AND i.relname LIKE 'pr12_%'
           AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid=i.oid)`,
      );
      for (const index of indexes.rows)
        await client.query(`DROP INDEX public."${index.name}"`);
      for (const fn of [
        'pr12_check_scope',
        'pr12_immutable_tenant',
        'pr12_rvt_asset_scope',
        'pr12_rvt_occurrence_assets',
      ])
        await client.query(`DROP FUNCTION public.${fn}()`);
      const dirty = await configuration(a, b.customer);
      const dirtyId = (dirty.rows[0] as { id: string }).id;
      await expect(client.query(sql)).rejects.toMatchObject({ code: '23503' });
      await client.query('ROLLBACK');
      expect(
        await admin.rvtConfiguration.findUniqueOrThrow({
          where: { id: dirtyId },
        }),
      ).toMatchObject({ customerId: b.customer });
      expect(
        (
          await client.query(
            "SELECT conname FROM pg_constraint WHERE conname LIKE 'pr12_%'",
          )
        ).rows,
      ).toHaveLength(0);
      await admin.rvtConfiguration.update({
        where: { id: dirtyId },
        data: { customerId: a.customer },
      });
      await client.query(sql);
      expect(
        await admin.rvtConfiguration.findUniqueOrThrow({
          where: { id: dirtyId },
        }),
      ).toMatchObject({ customerId: a.customer });
      await expect(configuration(a, b.customer)).rejects.toMatchObject({
        code: '23503',
      });
    } finally {
      client.release();
    }
  });

  it('a exclusão por retenção cobre toda tabela da organização que prende uma tabela apagada', async () => {
    /* A lista do serviço e a da função SQL são a mesma. */
    const [definicao] = await admin.$queryRaw<{ def: string }[]>`
      SELECT pg_get_functiondef('app_purge_expired_tenant_table(uuid,text)'::regprocedure) AS def
    `;
    const sql = /ARRAY\[([^\]]*)\]::text\[\]/.exec(definicao!.def)![1]!;
    const permitidas = [...sql.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);
    expect([...permitidas].sort()).toEqual(
      [...OPERATIONAL_PURGE_TABLES].sort(),
    );

    /* Uma tabela com `organization_id` cuja FK bloqueia (RESTRICT/NO ACTION)
       o DELETE de uma tabela da lista precisa estar na lista: senão a
       exclusão da organização inteira falha na FK. */
    const bloqueios = await admin.$queryRaw<
      { child: string; parent: string }[]
    >`
      SELECT DISTINCT c.conrelid::regclass::text AS child,
                      c.confrelid::regclass::text AS parent
        FROM pg_constraint c
       WHERE c.contype = 'f' AND c.confdeltype IN ('r', 'a')
         AND c.conrelid <> c.confrelid
         AND EXISTS (SELECT 1 FROM information_schema.columns col
                      WHERE col.table_schema = 'public'
                        AND col.table_name = c.conrelid::regclass::text
                        AND col.column_name = 'organization_id')
    `;
    const lista = new Set<string>(OPERATIONAL_PURGE_TABLES);
    const faltando = bloqueios
      .filter(({ child, parent }) => lista.has(parent) && !lista.has(child))
      .map(({ child, parent }) => `${child} -> ${parent}`);
    expect(faltando).toEqual([]);
  });
});
