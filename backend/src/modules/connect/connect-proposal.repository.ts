import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService, RlsTransaction } from '../../database';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import type {
  NormalizedProposal,
  ProposalProvenanceV1,
} from './connect-proposal.contracts';

type Tx = PrismaTransactionClient;

export interface ProposalRecipientRow {
  id: string;
  requestId: string;
  partyId: string;
  organizationId: string;
  businessUnitId: string;
  status: string;
  requestStatus: string;
  requestCode: string;
  serviceCode: string;
  equipmentType: string | null;
  equipmentCount: number | null;
  description: string;
  details: Record<string, unknown>;
  localityLabel: string | null;
  companyLabel: string | null;
  companySlug: string | null;
}

export interface ProposalRow {
  id: string;
  recipientId: string;
  requestId: string;
  partyId: string;
  organizationId: string;
  businessUnitId: string;
  version: number;
  kind: 'SERVICE_QUOTE' | 'TECHNICAL_VISIT';
  status: string;
  title: string;
  summary: string | null;
  currency: string;
  subtotal: Prisma.Decimal;
  feesTotal: Prisma.Decimal;
  discount: Prisma.Decimal;
  discountReason: string | null;
  total: Prisma.Decimal;
  paymentTerms: string | null;
  paymentMethods: string[];
  maxInstallments: number | null;
  validUntil: Date | null;
  earliestStartDate: Date | null;
  availabilityNote: string | null;
  estimatedDuration: string | null;
  warrantyDays: number | null;
  warrantyTerms: string | null;
  materialsIncluded: boolean;
  materialsNote: string | null;
  notes: string | null;
  limitations: string | null;
  provenance: Record<string, unknown>;
  policyVersion: string;
  engineVersion: string;
  contentHash: string | null;
  sentAt: Date | null;
  viewedAt: Date | null;
  decidedAt: Date | null;
  withdrawnAt: Date | null;
  withdrawReason: string | null;
  expiredAt: Date | null;
  supersededAt: Date | null;
  supersededById: string | null;
  declineReason: string | null;
  declineNote: string | null;
  adjustmentRequestedAt: Date | null;
  rowVersion: number;
  createdAt: Date;
  updatedAt: Date;
  requestCode: string;
  serviceCode: string;
  companyLabel: string | null;
  companySlug: string | null;
}

export interface ProposalItemRow {
  id: string;
  proposalId: string;
  position: number;
  kind: string;
  description: string;
  unit: string;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  discount: Prisma.Decimal;
  total: Prisma.Decimal;
}

export interface ProposalEventRow {
  id: string;
  proposalId: string;
  actorSide: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  createdAt: Date;
}

export interface ContractRow {
  id: string;
  requestId: string;
  recipientId: string;
  proposalId: string;
  partyId: string;
  organizationId: string;
  businessUnitId: string;
  status: string;
  stage: string;
  total: Prisma.Decimal;
  currency: string;
  proposalVersion: number;
  proposalHash: string;
  acceptedAt: Date;
  scheduledFor: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  cancelledBySide: string | null;
  rowVersion: number;
  requestCode: string;
  serviceCode: string;
  proposalTitle: string;
  proposalKind: string;
  companyLabel: string | null;
  companySlug: string | null;
}

export interface ContractContactRow {
  contractId: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  address: Record<string, unknown> | null;
  consentVersion: string;
  consentedAt: Date;
  redactedAt: Date | null;
}

export interface ContractEventRow {
  id: string;
  actorSide: string;
  action: string;
  reason: string | null;
  details: Record<string, unknown>;
  createdAt: Date;
}

export interface ErpLinkRow {
  contractId: string;
  customerId: string | null;
  customerReused: boolean;
  quoteId: string | null;
  operationId: string | null;
  status: string;
  claimedUntil: Date | null;
  updatedAt: Date;
}

const PROPOSAL_COLUMNS = Prisma.sql`
  p.id, p.recipient_id AS "recipientId", p.request_id AS "requestId", p.party_id AS "partyId",
  p.organization_id AS "organizationId", p.business_unit_id AS "businessUnitId", p.version, p.kind,
  p.status, p.title, p.summary, p.currency, p.subtotal, p.fees_total AS "feesTotal", p.discount,
  p.discount_reason AS "discountReason", p.total, p.payment_terms AS "paymentTerms",
  p.payment_methods::text[] AS "paymentMethods", p.max_installments::int AS "maxInstallments",
  p.valid_until AS "validUntil", p.earliest_start_date AS "earliestStartDate",
  p.availability_note AS "availabilityNote", p.estimated_duration AS "estimatedDuration",
  p.warranty_days::int AS "warrantyDays", p.warranty_terms AS "warrantyTerms",
  p.materials_included AS "materialsIncluded", p.materials_note AS "materialsNote", p.notes,
  p.limitations, p.provenance, p.policy_version AS "policyVersion", p.engine_version AS "engineVersion",
  p.content_hash AS "contentHash", p.sent_at AS "sentAt", p.viewed_at AS "viewedAt",
  p.decided_at AS "decidedAt", p.withdrawn_at AS "withdrawnAt", p.withdraw_reason AS "withdrawReason",
  p.expired_at AS "expiredAt", p.superseded_at AS "supersededAt", p.superseded_by_id AS "supersededById",
  p.decline_reason AS "declineReason", p.decline_note AS "declineNote",
  p.adjustment_requested_at AS "adjustmentRequestedAt", p.row_version AS "rowVersion",
  p.created_at AS "createdAt", p.updated_at AS "updatedAt",
  r.code AS "requestCode", r.service_code AS "serviceCode",
  r.target_name AS "companyLabel", r.target_slug AS "companySlug"`;

const CONTRACT_COLUMNS = Prisma.sql`
  k.id, k.request_id AS "requestId", k.recipient_id AS "recipientId", k.proposal_id AS "proposalId",
  k.party_id AS "partyId", k.organization_id AS "organizationId", k.business_unit_id AS "businessUnitId",
  k.status, k.stage, k.total, k.currency, k.proposal_version AS "proposalVersion",
  k.proposal_hash AS "proposalHash", k.accepted_at AS "acceptedAt", k.scheduled_for AS "scheduledFor",
  k.completed_at AS "completedAt", k.cancelled_at AS "cancelledAt", k.cancel_reason AS "cancelReason",
  k.cancelled_by_side AS "cancelledBySide", k.row_version AS "rowVersion",
  r.code AS "requestCode", r.service_code AS "serviceCode", p.title AS "proposalTitle",
  p.kind AS "proposalKind", r.target_name AS "companyLabel", r.target_slug AS "companySlug"`;

/**
 * Acesso às propostas e contratações. Leituras e rascunhos sob RLS (a
 * política decide o que cada lado vê); transições pelas funções definer.
 */
@Injectable()
export class ConnectProposalRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rls: RlsTransaction,
  ) {}

  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.rls.run(work, { timeout: 20_000, maxWait: 5_000 });
  }

  async recipient(tx: Tx, id: string): Promise<ProposalRecipientRow | null> {
    const rows = await tx.$queryRaw<ProposalRecipientRow[]>`
      SELECT rr.id, rr.request_id AS "requestId", rr.party_id AS "partyId",
             rr.organization_id AS "organizationId", rr.business_unit_id AS "businessUnitId",
             rr.status, r.status AS "requestStatus", r.code AS "requestCode",
             r.service_code AS "serviceCode", r.equipment_type AS "equipmentType",
             r.equipment_count::int AS "equipmentCount", r.description, r.details,
             r.locality_label AS "localityLabel", r.target_name AS "companyLabel",
             r.target_slug AS "companySlug"
        FROM connect_request_recipients rr
        JOIN connect_requests r ON r.id = rr.request_id
       WHERE rr.id = ${id}::uuid`;
    return rows[0] ?? null;
  }

  proposals(
    tx: Tx,
    filter: { id?: string; recipientId?: string; requestId?: string },
  ): Promise<ProposalRow[]> {
    return tx.$queryRaw<ProposalRow[]>`
      SELECT ${PROPOSAL_COLUMNS}
        FROM connect_proposals p JOIN connect_requests r ON r.id = p.request_id
       WHERE (${filter.id ?? null}::uuid IS NULL OR p.id = ${filter.id ?? null}::uuid)
         AND (${filter.recipientId ?? null}::uuid IS NULL OR p.recipient_id = ${filter.recipientId ?? null}::uuid)
         AND (${filter.requestId ?? null}::uuid IS NULL OR p.request_id = ${filter.requestId ?? null}::uuid)
       ORDER BY p.request_id, p.recipient_id, p.version DESC
       LIMIT 200`;
  }

  /** Proposta do consumidor: todas as versões enviadas, mais recentes antes. */
  partyProposals(
    tx: Tx,
    requestId: string | null,
    limit: number,
  ): Promise<ProposalRow[]> {
    return tx.$queryRaw<ProposalRow[]>`
      SELECT ${PROPOSAL_COLUMNS}
        FROM connect_proposals p JOIN connect_requests r ON r.id = p.request_id
       WHERE p.status <> 'DRAFT'
         AND (${requestId}::uuid IS NULL OR p.request_id = ${requestId}::uuid)
       ORDER BY coalesce(p.sent_at, p.created_at) DESC, p.id DESC
       LIMIT ${limit}`;
  }

  items(tx: Tx, proposalIds: string[]): Promise<ProposalItemRow[]> {
    if (!proposalIds.length) return Promise.resolve([]);
    return tx.$queryRaw<ProposalItemRow[]>`
      SELECT id, proposal_id AS "proposalId", position::int, kind, description, unit,
             quantity, unit_price AS "unitPrice", discount, total
        FROM connect_proposal_items
       WHERE proposal_id = ANY(${proposalIds}::uuid[])
       ORDER BY proposal_id, position`;
  }

  events(tx: Tx, proposalIds: string[]): Promise<ProposalEventRow[]> {
    if (!proposalIds.length) return Promise.resolve([]);
    return tx.$queryRaw<ProposalEventRow[]>`
      SELECT id, proposal_id AS "proposalId", actor_side AS "actorSide", action,
             from_status AS "fromStatus", to_status AS "toStatus", reason, created_at AS "createdAt"
        FROM connect_proposal_events
       WHERE proposal_id = ANY(${proposalIds}::uuid[])
       ORDER BY seq`;
  }

  async insertDraft(
    tx: Tx,
    input: {
      id: string;
      recipientId: string;
      organizationId: string;
      businessUnitId: string;
      userId: string;
      proposal: NormalizedProposal;
      provenance: ProposalProvenanceV1;
    },
  ): Promise<void> {
    const p = input.proposal;
    await tx.$executeRaw`
      INSERT INTO connect_proposals (id, recipient_id, request_id, party_id, organization_id,
        business_unit_id, version, kind, title, summary, subtotal, fees_total, discount,
        discount_reason, total, payment_terms, payment_methods, max_installments, valid_until,
        earliest_start_date, availability_note, estimated_duration, warranty_days, warranty_terms,
        materials_included, materials_note, notes, limitations, provenance, policy_version,
        engine_version, created_by_user_id, updated_by_user_id)
      VALUES (${input.id}::uuid, ${input.recipientId}::uuid, NULL, NULL, ${input.organizationId}::uuid,
        ${input.businessUnitId}::uuid, 0, ${p.kind}, ${p.title}, ${p.summary},
        ${p.totals.subtotal}::numeric, ${p.totals.feesTotal}::numeric, ${p.totals.discount}::numeric,
        ${p.discountReason}, ${p.totals.total}::numeric, ${p.paymentTerms},
        ${[...p.paymentMethods]}::varchar[], ${p.maxInstallments}::smallint,
        ${p.validUntil}::timestamptz, ${p.earliestStartDate}::date, ${p.availabilityNote},
        ${p.estimatedDuration}, ${p.warrantyDays}::smallint, ${p.warrantyTerms},
        ${p.materialsIncluded}, ${p.materialsNote}, ${p.notes}, ${p.limitations},
        ${JSON.stringify(input.provenance)}::jsonb, ${input.provenance.policyId},
        ${input.provenance.engineVersion}, ${input.userId}::uuid, ${input.userId}::uuid)`;
    await this.replaceItems(tx, input.id, p);
  }

  /** Salva o rascunho se ninguém salvou antes (versão da linha). */
  async updateDraft(
    tx: Tx,
    input: {
      id: string;
      expectedRowVersion: number;
      userId: string;
      proposal: NormalizedProposal;
      provenance: ProposalProvenanceV1;
    },
  ): Promise<boolean> {
    const p = input.proposal;
    const updated = await tx.$executeRaw`
      UPDATE connect_proposals SET
        kind = ${p.kind}, title = ${p.title}, summary = ${p.summary},
        subtotal = ${p.totals.subtotal}::numeric, fees_total = ${p.totals.feesTotal}::numeric,
        discount = ${p.totals.discount}::numeric, discount_reason = ${p.discountReason},
        total = ${p.totals.total}::numeric, payment_terms = ${p.paymentTerms},
        payment_methods = ${[...p.paymentMethods]}::varchar[],
        max_installments = ${p.maxInstallments}::smallint, valid_until = ${p.validUntil}::timestamptz,
        earliest_start_date = ${p.earliestStartDate}::date, availability_note = ${p.availabilityNote},
        estimated_duration = ${p.estimatedDuration}, warranty_days = ${p.warrantyDays}::smallint,
        warranty_terms = ${p.warrantyTerms}, materials_included = ${p.materialsIncluded},
        materials_note = ${p.materialsNote}, notes = ${p.notes}, limitations = ${p.limitations},
        provenance = ${JSON.stringify(input.provenance)}::jsonb,
        policy_version = ${input.provenance.policyId}, engine_version = ${input.provenance.engineVersion},
        updated_by_user_id = ${input.userId}::uuid
       WHERE id = ${input.id}::uuid AND status = 'DRAFT' AND row_version = ${input.expectedRowVersion}`;
    if (updated !== 1) return false;
    await this.replaceItems(tx, input.id, p);
    return true;
  }

  private async replaceItems(
    tx: Tx,
    proposalId: string,
    proposal: NormalizedProposal,
  ): Promise<void> {
    await tx.$executeRaw`DELETE FROM connect_proposal_items WHERE proposal_id = ${proposalId}::uuid`;
    for (const item of proposal.items) {
      await tx.$executeRaw`
        INSERT INTO connect_proposal_items (id, proposal_id, organization_id, business_unit_id,
          position, kind, description, unit, quantity, unit_price, discount, total)
        SELECT app_uuid_v7(), ${proposalId}::uuid, organization_id, business_unit_id,
          ${item.position}::smallint, ${item.kind}, ${item.description}, ${item.unit},
          ${item.quantity}::numeric, ${item.unitPrice}::numeric, ${item.discount}::numeric,
          ${item.total}::numeric
          FROM connect_proposals WHERE id = ${proposalId}::uuid`;
    }
  }

  async deleteDraft(tx: Tx, id: string): Promise<boolean> {
    return (
      (await tx.$executeRaw`DELETE FROM connect_proposals WHERE id = ${id}::uuid AND status = 'DRAFT'`) ===
      1
    );
  }

  async send(
    tx: Tx,
    input: {
      id: string;
      organizationId: string;
      userId: string;
      contentHash: string;
    },
  ): Promise<{ outcome: string; previousId: string | null }> {
    const [row] = await tx.$queryRaw<
      { outcome: string; previousId: string | null }[]
    >`SELECT * FROM app_connect_proposal_send(${input.id}::uuid, ${input.organizationId}::uuid,
        ${input.userId}::uuid, ${input.contentHash})`;
    return row!;
  }

  async withdraw(
    tx: Tx,
    id: string,
    organizationId: string,
    userId: string,
    reason: string | null,
  ): Promise<string> {
    const [row] = await tx.$queryRaw<{ outcome: string }[]>`
      SELECT app_connect_proposal_withdraw(${id}::uuid, ${organizationId}::uuid, ${userId}::uuid, ${reason}) AS outcome`;
    return row!.outcome;
  }

  async view(tx: Tx, id: string, partyId: string): Promise<boolean> {
    const [row] = await tx.$queryRaw<{ viewed: boolean }[]>`
      SELECT app_connect_proposal_view(${id}::uuid, ${partyId}::uuid) AS viewed`;
    return row?.viewed ?? false;
  }

  async decline(
    tx: Tx,
    id: string,
    partyId: string,
    reason: string,
    note: string | null,
  ): Promise<string> {
    const [row] = await tx.$queryRaw<{ outcome: string }[]>`
      SELECT app_connect_proposal_decline(${id}::uuid, ${partyId}::uuid, ${reason}, ${note}) AS outcome`;
    return row!.outcome;
  }

  async adjustment(
    tx: Tx,
    id: string,
    partyId: string,
    messageId: string,
  ): Promise<string> {
    const [row] = await tx.$queryRaw<{ outcome: string }[]>`
      SELECT app_connect_proposal_adjustment(${id}::uuid, ${partyId}::uuid, ${messageId}::uuid) AS outcome`;
    return row!.outcome;
  }

  async accept(
    tx: Tx,
    input: {
      proposalId: string;
      partyId: string;
      idempotencyKey: string;
      contentHash: string;
      contact: Record<string, unknown>;
      consentVersion: string;
      contractId: string;
    },
  ): Promise<{
    outcome: string;
    contractId: string | null;
    replayed: boolean;
  }> {
    const [row] = await tx.$queryRaw<
      { outcome: string; contractId: string | null; replayed: boolean }[]
    >`SELECT * FROM app_connect_proposal_accept(${input.proposalId}::uuid, ${input.partyId}::uuid,
        ${input.idempotencyKey}, ${input.contentHash}, ${JSON.stringify(input.contact)}::jsonb,
        ${input.consentVersion}, ${input.contractId}::uuid)`;
    return row!;
  }

  async contractUpdate(
    tx: Tx,
    input: {
      contractId: string;
      organizationId: string;
      userId: string;
      action: 'SCHEDULE' | 'ERP_CONVERTED' | 'COMPLETE' | 'CANCEL';
      scheduledFor?: Date | null;
      reason?: string | null;
      details?: Record<string, unknown>;
    },
  ): Promise<string> {
    const [row] = await tx.$queryRaw<{ outcome: string }[]>`
      SELECT app_connect_contract_update(${input.contractId}::uuid, ${input.organizationId}::uuid,
        ${input.userId}::uuid, ${input.action}, ${input.scheduledFor ?? null}::timestamptz,
        ${input.reason ?? null}, ${JSON.stringify(input.details ?? {})}::jsonb) AS outcome`;
    return row!.outcome;
  }

  /** Worker (fora de transação de usuário). */
  async expire(limit: number): Promise<number> {
    const [row] = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT app_connect_proposal_expire(${limit}::int) AS n`;
    return row?.n ?? 0;
  }

  contracts(
    tx: Tx,
    filter: {
      id?: string;
      requestId?: string;
      recipientId?: string;
      businessUnitId?: string;
    },
  ): Promise<ContractRow[]> {
    return tx.$queryRaw<ContractRow[]>`
      SELECT ${CONTRACT_COLUMNS}
        FROM connect_contracts k
        JOIN connect_requests r ON r.id = k.request_id
        JOIN connect_proposals p ON p.id = k.proposal_id
       WHERE (${filter.id ?? null}::uuid IS NULL OR k.id = ${filter.id ?? null}::uuid)
         AND (${filter.requestId ?? null}::uuid IS NULL OR k.request_id = ${filter.requestId ?? null}::uuid)
         AND (${filter.recipientId ?? null}::uuid IS NULL OR k.recipient_id = ${filter.recipientId ?? null}::uuid)
         AND (${filter.businessUnitId ?? null}::uuid IS NULL OR k.business_unit_id = ${filter.businessUnitId ?? null}::uuid)
       ORDER BY k.accepted_at DESC
       LIMIT 100`;
  }

  async contact(
    tx: Tx,
    contractId: string,
  ): Promise<ContractContactRow | null> {
    const rows = await tx.$queryRaw<ContractContactRow[]>`
      SELECT contract_id AS "contractId", full_name AS "fullName", email, phone, address,
             consent_version AS "consentVersion", consented_at AS "consentedAt", redacted_at AS "redactedAt"
        FROM connect_contract_contacts WHERE contract_id = ${contractId}::uuid`;
    return rows[0] ?? null;
  }

  contractEvents(tx: Tx, contractId: string): Promise<ContractEventRow[]> {
    return tx.$queryRaw<ContractEventRow[]>`
      SELECT id, actor_side AS "actorSide", action, reason, details, created_at AS "createdAt"
        FROM connect_contract_events WHERE contract_id = ${contractId}::uuid ORDER BY seq`;
  }

  async erpLink(tx: Tx, contractId: string): Promise<ErpLinkRow | null> {
    const rows = await tx.$queryRaw<ErpLinkRow[]>`
      SELECT contract_id AS "contractId", customer_id AS "customerId", customer_reused AS "customerReused",
             quote_id AS "quoteId", operation_id AS "operationId", status, claimed_until AS "claimedUntil",
             updated_at AS "updatedAt"
        FROM connect_erp_links WHERE contract_id = ${contractId}::uuid`;
    return rows[0] ?? null;
  }

  /**
   * Reserva a conversão por alguns minutos: duas abas ou um duplo clique não
   * convertem em paralelo. Devolve null se outra conversão está em curso.
   */
  async claimErpLink(
    tx: Tx,
    input: {
      contractId: string;
      organizationId: string;
      businessUnitId: string;
      userId: string;
    },
  ): Promise<ErpLinkRow | null> {
    await tx.$executeRaw`
      INSERT INTO connect_erp_links (contract_id, organization_id, business_unit_id, created_by_user_id)
      VALUES (${input.contractId}::uuid, ${input.organizationId}::uuid, ${input.businessUnitId}::uuid,
        ${input.userId}::uuid)
      ON CONFLICT (contract_id) DO NOTHING`;
    const rows = await tx.$queryRaw<ErpLinkRow[]>`
      UPDATE connect_erp_links
         SET claimed_until = clock_timestamp() + interval '3 minutes', updated_at = clock_timestamp()
       WHERE contract_id = ${input.contractId}::uuid AND status <> 'DONE'
         AND (claimed_until IS NULL OR claimed_until < clock_timestamp())
      RETURNING contract_id AS "contractId", customer_id AS "customerId",
        customer_reused AS "customerReused", quote_id AS "quoteId", operation_id AS "operationId",
        status, claimed_until AS "claimedUntil", updated_at AS "updatedAt"`;
    return rows[0] ?? null;
  }

  /** Cliente já cadastrado com o mesmo e-mail ou telefone (sem duplicar). */
  async findCustomer(
    tx: Tx,
    organizationId: string,
    email: string | null,
    phoneDigits: string | null,
  ): Promise<string | null> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM customers
       WHERE organization_id = ${organizationId}::uuid AND deleted_at IS NULL
         AND ((${email}::text IS NOT NULL AND lower(email) = lower(${email}::text))
           OR (${phoneDigits}::text IS NOT NULL AND length(${phoneDigits}::text) >= 10
               AND right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 11) = right(${phoneDigits}::text, 11)))
       ORDER BY (status = 'ACTIVE') DESC, created_at
       LIMIT 1`;
    return rows[0]?.id ?? null;
  }

  async customerExists(
    tx: Tx,
    organizationId: string,
    id: string,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM customers WHERE id = ${id}::uuid AND organization_id = ${organizationId}::uuid AND deleted_at IS NULL`;
    return rows.length === 1;
  }

  async recordErpStep(
    tx: Tx,
    contractId: string,
    step: {
      customerId?: string;
      customerReused?: boolean;
      quoteId?: string;
      operationId?: string | null;
      done?: boolean;
      release?: boolean;
    },
  ): Promise<void> {
    await tx.$executeRaw`
      UPDATE connect_erp_links SET
        customer_id = coalesce(${step.customerId ?? null}::uuid, customer_id),
        customer_reused = coalesce(${step.customerReused ?? null}::boolean, customer_reused),
        quote_id = coalesce(${step.quoteId ?? null}::uuid, quote_id),
        operation_id = coalesce(${step.operationId ?? null}::uuid, operation_id),
        status = CASE WHEN ${step.done ?? false} THEN 'DONE' ELSE status END,
        claimed_until = CASE WHEN ${step.done ?? false} OR ${step.release ?? false} THEN NULL ELSE claimed_until END,
        updated_at = clock_timestamp()
       WHERE contract_id = ${contractId}::uuid`;
  }
}
