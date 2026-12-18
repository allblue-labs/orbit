/**
 * Contratos versionados das propostas do Connect (CN-05).
 *
 * Servem a dois autores: a pessoa da empresa (hoje) e, no futuro, um agente
 * que proponha valores. Os dois passam pelo **mesmo** motor determinístico
 * (`connect-proposal.engine.ts`) e pela mesma política de preços; nada aqui
 * chama LLM nem envia sozinho. A proveniência fica gravada em cada versão.
 */

export const CONNECT_PROPOSAL_CONTRACT_VERSION = 1 as const;
export const PRICING_ENGINE_VERSION = '1';

export type ProposalKind = 'SERVICE_QUOTE' | 'TECHNICAL_VISIT';
export type ProposalStatus =
  | 'DRAFT'
  | 'SENT'
  | 'VIEWED'
  | 'SUPERSEDED'
  | 'WITHDRAWN'
  | 'EXPIRED'
  | 'DECLINED'
  | 'ACCEPTED';
export type ProposalItemKind =
  'SERVICE' | 'LABOR' | 'MATERIAL' | 'VISIT' | 'FEE';
export type PaymentMethod =
  'PIX' | 'CREDIT_CARD' | 'DEBIT_CARD' | 'CASH' | 'BANK_SLIP' | 'BANK_TRANSFER';

export const PROPOSAL_KINDS: readonly ProposalKind[] = [
  'SERVICE_QUOTE',
  'TECHNICAL_VISIT',
];
export const PROPOSAL_ITEM_KINDS: readonly ProposalItemKind[] = [
  'SERVICE',
  'LABOR',
  'MATERIAL',
  'VISIT',
  'FEE',
];
export const PAYMENT_METHODS: readonly PaymentMethod[] = [
  'PIX',
  'CREDIT_CARD',
  'DEBIT_CARD',
  'CASH',
  'BANK_SLIP',
  'BANK_TRANSFER',
];
/** Versões que ainda podem ser aceitas pelo consumidor. */
export const LIVE_PROPOSAL_STATUSES: readonly ProposalStatus[] = [
  'SENT',
  'VIEWED',
];

/** Política de preços v1: limites e regras que o motor aplica. */
export interface PricingPolicyV1 {
  readonly schema: 'orbit.connect.pricing-policy';
  readonly version: 1;
  readonly id: string;
  readonly currency: 'BRL';
  /** Meio para cima, em centavos, linha a linha (igual ao CHECK do banco). */
  readonly rounding: 'HALF_UP_CENTS';
  readonly maxItems: number;
  readonly maxQuantity: string;
  readonly maxUnitPrice: string;
  readonly maxTotal: string;
  readonly minValidityHours: number;
  readonly maxValidityDays: number;
  readonly maxWarrantyDays: number;
  readonly maxInstallments: number;
  readonly itemKinds: readonly ProposalItemKind[];
  readonly paymentMethods: readonly PaymentMethod[];
}

export const DEFAULT_PRICING_POLICY: PricingPolicyV1 = {
  schema: 'orbit.connect.pricing-policy',
  version: 1,
  id: 'connect.pricing-policy.v1',
  currency: 'BRL',
  rounding: 'HALF_UP_CENTS',
  maxItems: 40,
  maxQuantity: '99999',
  maxUnitPrice: '999999.99',
  maxTotal: '9999999.99',
  minValidityHours: 24,
  maxValidityDays: 90,
  maxWarrantyDays: 3650,
  maxInstallments: 24,
  itemKinds: PROPOSAL_ITEM_KINDS,
  paymentMethods: PAYMENT_METHODS,
};

/** Item como o autor o descreve. Valores em string decimal ou número. */
export interface StructuredProposalItemV1 {
  readonly kind: ProposalItemKind;
  readonly description: string;
  readonly unit?: string;
  readonly quantity: string | number;
  readonly unitPrice: string | number;
  readonly discount?: string | number;
}

/**
 * Proposta estruturada v1 — entrada do motor, igual para humano e agente.
 * Totais nunca vêm do autor: o motor calcula.
 */
export interface StructuredProposalV1 {
  readonly schema?: 'orbit.connect.structured-proposal';
  readonly version?: 1;
  readonly kind: ProposalKind;
  readonly title: string;
  readonly summary?: string | null;
  readonly items: readonly StructuredProposalItemV1[];
  readonly discount?: string | number | null;
  readonly discountReason?: string | null;
  readonly paymentTerms?: string | null;
  readonly paymentMethods?: readonly PaymentMethod[];
  readonly maxInstallments?: number | null;
  /** ISO 8601. */
  readonly validUntil?: string | null;
  /** AAAA-MM-DD. */
  readonly earliestStartDate?: string | null;
  readonly availabilityNote?: string | null;
  readonly estimatedDuration?: string | null;
  readonly warrantyDays?: number | null;
  readonly warrantyTerms?: string | null;
  readonly materialsIncluded?: boolean;
  readonly materialsNote?: string | null;
  readonly notes?: string | null;
  readonly limitations?: string | null;
}

/** De onde veio a versão. Gravado como está; nunca editado depois. */
export interface ProposalProvenanceV1 {
  readonly source: 'HUMAN' | 'AGENT';
  readonly authorUserId?: string | null;
  /** Reservado para agentes futuros (CN-05 não tem agente). */
  readonly agent?: {
    readonly id: string;
    readonly version: string;
    readonly runId: string;
  } | null;
  readonly policyId: string;
  readonly engineVersion: string;
}

/**
 * Contexto comercial v1 — o que um autor (pessoa ou agente) pode saber para
 * propor. Sem dados pessoais do consumidor: nada de nome, contato, endereço
 * exato ou coordenadas.
 */
export interface CommercialContextV1 {
  readonly schema: 'orbit.connect.commercial-context';
  readonly version: 1;
  readonly request: {
    readonly id: string;
    readonly code: string;
    readonly serviceCode: string;
    readonly equipmentType: string | null;
    readonly equipmentCount: number | null;
    readonly description: string;
    readonly details: Record<string, unknown>;
    readonly localityLabel: string | null;
  };
  readonly company: {
    readonly organizationId: string;
    readonly businessUnitId: string;
  };
  readonly history: readonly {
    readonly version: number;
    readonly status: ProposalStatus;
    readonly kind: ProposalKind;
    readonly total: string;
  }[];
  readonly policy: PricingPolicyV1;
}

export interface ProposalIssue {
  readonly field: string;
  readonly code:
    | 'REQUIRED'
    | 'TOO_LONG'
    | 'TOO_MANY'
    | 'OUT_OF_RANGE'
    | 'INVALID_VALUE'
    | 'PRECISION';
  readonly message: string;
}

export interface EvaluatedItem {
  readonly position: number;
  readonly kind: ProposalItemKind;
  readonly description: string;
  readonly unit: string;
  /** Strings decimais normalizadas (3 casas na quantidade, 2 no dinheiro). */
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount: string;
  readonly total: string;
}

export interface ProposalTotals {
  readonly subtotal: string;
  readonly feesTotal: string;
  readonly discount: string;
  readonly total: string;
}

export interface NormalizedProposal {
  readonly kind: ProposalKind;
  readonly title: string;
  readonly summary: string | null;
  readonly items: readonly EvaluatedItem[];
  readonly totals: ProposalTotals;
  readonly discountReason: string | null;
  readonly paymentTerms: string | null;
  readonly paymentMethods: readonly PaymentMethod[];
  readonly maxInstallments: number | null;
  readonly validUntil: string | null;
  readonly earliestStartDate: string | null;
  readonly availabilityNote: string | null;
  readonly estimatedDuration: string | null;
  readonly warrantyDays: number | null;
  readonly warrantyTerms: string | null;
  readonly materialsIncluded: boolean;
  readonly materialsNote: string | null;
  readonly notes: string | null;
  readonly limitations: string | null;
}

export interface ProposalEvaluation {
  /** Pode ser salva como rascunho (tipos e limites ok). */
  readonly valid: boolean;
  /** Pode ser enviada (além de válida: itens, validade futura etc.). */
  readonly sendable: boolean;
  readonly issues: readonly ProposalIssue[];
  readonly sendIssues: readonly ProposalIssue[];
  readonly proposal: NormalizedProposal;
  readonly policyId: string;
  readonly engineVersion: string;
}
