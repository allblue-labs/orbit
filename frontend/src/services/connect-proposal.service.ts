/**
 * Orbit Connect — propostas e contratações da empresa (CN-05).
 *
 * Espelho de `ConnectCompanyProposalsController`. Totais, arredondamento e
 * pendências vêm sempre do servidor (motor determinístico): a tela só
 * compõe, pré-visualiza e envia. Valores monetários trafegam como texto
 * decimal ("150.00"), nunca como número de ponto flutuante.
 */
import { apiClient } from "@/api/client";
import { queryKeys } from "@/api/query-keys";
import type { RequestOptions } from "@/types/api";

const RESOURCE = "connect";

export type ProposalKind = "SERVICE_QUOTE" | "TECHNICAL_VISIT";
export type ProposalStatus =
  | "DRAFT"
  | "SENT"
  | "VIEWED"
  | "SUPERSEDED"
  | "WITHDRAWN"
  | "EXPIRED"
  | "DECLINED"
  | "ACCEPTED";
export type ProposalItemKind =
  "SERVICE" | "LABOR" | "MATERIAL" | "VISIT" | "FEE";
export type PaymentMethod =
  "PIX" | "CREDIT_CARD" | "DEBIT_CARD" | "CASH" | "BANK_SLIP" | "BANK_TRANSFER";

export interface ProposalItemInput {
  kind: ProposalItemKind;
  description: string;
  unit?: string;
  quantity: string;
  unitPrice: string;
  discount?: string;
}

export interface ProposalContent {
  kind: ProposalKind;
  title: string;
  summary?: string | null;
  items: ProposalItemInput[];
  discount?: string | null;
  discountReason?: string | null;
  paymentTerms?: string | null;
  paymentMethods?: PaymentMethod[];
  maxInstallments?: number | null;
  validUntil?: string | null;
  earliestStartDate?: string | null;
  availabilityNote?: string | null;
  estimatedDuration?: string | null;
  warrantyDays?: number | null;
  warrantyTerms?: string | null;
  materialsIncluded?: boolean;
  materialsNote?: string | null;
  notes?: string | null;
  limitations?: string | null;
}

export interface ProposalIssue {
  field: string;
  code: string;
  message: string;
}

export interface ProposalTotals {
  subtotal: string;
  feesTotal: string;
  discount: string;
  total: string;
}

export interface ProposalItem {
  position: number;
  kind: ProposalItemKind;
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  total: string;
}

export interface ProposalEvent {
  id: string;
  actorSide: "PARTY" | "COMPANY" | "SYSTEM";
  action: string;
  label: string;
  reason: string | null;
  createdAt: string;
}

export interface ConnectProposal {
  id: string;
  opportunityId: string;
  requestId: string;
  requestCode: string;
  version: number;
  kind: ProposalKind;
  status: ProposalStatus;
  statusLabel: string;
  current: boolean;
  title: string;
  summary: string | null;
  currency: string;
  totals: ProposalTotals;
  discountReason: string | null;
  items: ProposalItem[];
  paymentTerms: string | null;
  paymentMethods: PaymentMethod[];
  maxInstallments: number | null;
  validUntil: string | null;
  earliestStartDate: string | null;
  availabilityNote: string | null;
  estimatedDuration: string | null;
  warrantyDays: number | null;
  warrantyTerms: string | null;
  materialsIncluded: boolean;
  materialsNote: string | null;
  notes: string | null;
  limitations: string | null;
  contentHash: string | null;
  source: string;
  policyVersion: string;
  engineVersion: string;
  sentAt: string | null;
  viewedAt: string | null;
  decidedAt: string | null;
  declineReason: string | null;
  withdrawReason: string | null;
  adjustmentRequestedAt: string | null;
  rowVersion: number;
  updatedAt: string;
  events?: ProposalEvent[];
  sendIssues?: ProposalIssue[];
}

export interface ProposalPreview {
  valid: boolean;
  sendable: boolean;
  issues: ProposalIssue[];
  sendIssues: ProposalIssue[];
  totals: ProposalTotals;
  items: ProposalItem[];
  policyVersion: string;
  engineVersion: string;
}

export interface ConnectContract {
  id: string;
  requestId: string;
  opportunityId: string;
  proposalId: string;
  requestCode: string;
  proposalTitle: string;
  proposalVersion: number;
  status: "ACTIVE" | "COMPLETED" | "CANCELLED";
  stage: string;
  stageLabel: string;
  total: string;
  currency: string;
  acceptedAt: string;
  scheduledFor: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  contact: {
    fullName: string | null;
    email: string | null;
    phone: string | null;
    address: Record<string, string | null> | null;
    redacted: boolean;
  } | null;
  events: {
    id: string;
    action: string;
    label: string;
    reason: string | null;
    createdAt: string;
  }[];
  erp?: {
    status: "IN_PROGRESS" | "DONE";
    customerId: string | null;
    customerReused: boolean;
    quoteId: string | null;
    operationId: string | null;
  } | null;
}

export const connectProposalService = {
  keys: {
    proposals: (opportunityId: string) =>
      queryKeys.detail(RESOURCE, `proposals:${opportunityId}`),
    contracts: (opportunityId: string) =>
      queryKeys.detail(RESOURCE, `contracts:${opportunityId}`),
  },

  list: (opportunityId: string, options?: RequestOptions) =>
    apiClient.get<{ items: ConnectProposal[] }>(
      `/connect/company/opportunities/${opportunityId}/proposals`,
      options,
    ),

  detail: (id: string, options?: RequestOptions) =>
    apiClient.get<ConnectProposal>(`/connect/company/proposals/${id}`, options),

  createDraft: (
    opportunityId: string,
    input: { fromLatest?: boolean; content?: ProposalContent },
  ) =>
    apiClient.post<ConnectProposal>(
      `/connect/company/opportunities/${opportunityId}/proposals`,
      input,
    ),

  update: (id: string, expectedRowVersion: number, content: ProposalContent) =>
    apiClient.patch<ConnectProposal>(`/connect/company/proposals/${id}`, {
      expectedRowVersion,
      content,
    }),

  remove: (id: string) => apiClient.delete(`/connect/company/proposals/${id}`),

  preview: (content: ProposalContent) =>
    apiClient.post<ProposalPreview>(
      "/connect/company/proposals/preview",
      content,
    ),

  send: (id: string) =>
    apiClient.post<ConnectProposal>(
      `/connect/company/proposals/${id}/send`,
      {},
    ),

  withdraw: (id: string, reason?: string) =>
    apiClient.post<ConnectProposal>(
      `/connect/company/proposals/${id}/withdraw`,
      reason ? { reason } : {},
    ),

  contracts: (opportunityId: string, options?: RequestOptions) =>
    apiClient.get<{ items: ConnectContract[] }>("/connect/company/contracts", {
      ...options,
      query: { opportunityId },
    }),

  stage: (
    id: string,
    input: {
      action: "SCHEDULE" | "COMPLETE" | "CANCEL";
      scheduledFor?: string;
      reason?: string;
    },
  ) =>
    apiClient.post<ConnectContract>(
      `/connect/company/contracts/${id}/stage`,
      input,
    ),

  convert: (id: string, input: { createOperation?: boolean }) =>
    apiClient.post<ConnectContract>(
      `/connect/company/contracts/${id}/erp-conversion`,
      input,
    ),
};

/** "1234.5" → "R$ 1.234,50" (texto decimal do servidor; sem float). */
export function formatBRL(value: string): string {
  const negative = value.startsWith("-");
  const [int = "0", frac = ""] = value.replace("-", "").split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negative ? "-" : ""}R$ ${grouped},${(frac + "00").slice(0, 2)}`;
}
