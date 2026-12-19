/**
 * Orbit Connect — presença comercial da empresa (CN-02).
 *
 * Espelho de `ConnectCompanyController` e `ConnectPublicController`
 * (`backend/src/modules/connect`). O portal web só gerencia: perfil,
 * catálogo, certificações, horários, publicação e leitura textual das
 * áreas. Localização e cobertura são escritas apenas pelo app (o backend
 * recusa a escrita vinda do web com 403).
 */
import { apiClient } from "@/api/client";
import { queryKeys } from "@/api/query-keys";
import type { RequestOptions } from "@/types/api";

export type ConnectProfileStatus =
  "DRAFT" | "PUBLISHED" | "PAUSED" | "UNPUBLISHED";
export type ConnectServiceMode = "ON_SITE" | "STOREFRONT" | "BOTH";
export type ConnectCommercialMode =
  "ON_QUOTE" | "VISIT_FEE" | "STARTING_AT" | "CONTRACT";
export type ConnectWeekday =
  "MON" | "TUE" | "WED" | "THU" | "FRI" | "SAT" | "SUN";
export type ConnectIneligibleReason =
  | "SUBSCRIPTION_INACTIVE"
  | "PLAN_EXCLUDES_CONNECT"
  | "ORGANIZATION_SUSPENDED"
  | "ORGANIZATION_CLOSED"
  | "UNIT_INACTIVE";
export type ConnectTransition = "publish" | "pause" | "resume" | "unpublish";

export interface TaxonomyItem {
  code: string;
  label: string;
  description?: string;
  deprecated?: boolean;
}
export interface TaxonomyService extends TaxonomyItem {
  category: string;
  specialties: string[];
  equipmentTypes: string[];
}
export interface ConnectTaxonomy {
  version: string;
  specialties: TaxonomyItem[];
  segments: TaxonomyItem[];
  serviceCategories: TaxonomyItem[];
  equipmentTypes: TaxonomyItem[];
  services: TaxonomyService[];
  commercialModes: TaxonomyItem[];
  certificationKinds: TaxonomyItem[];
  brandColors: string[];
}

export interface ConnectEligibilityBody {
  eligible: boolean;
  reasons: ConnectIneligibleReason[];
  planKey: string | null;
  subscriptionStatus: string | null;
  validUntil: string | null;
}

export interface ConnectEligibility extends ConnectEligibilityBody {
  businessUnitId: string;
  profile: { id: string; status: ConnectProfileStatus; version: number } | null;
}

export interface BusinessHoursInterval {
  day: ConnectWeekday;
  opens: string;
  closes: string;
}
export interface BusinessHours {
  weekly: BusinessHoursInterval[];
  emergency24h: boolean;
  note: string | null;
}

export interface ConnectServiceEntry {
  serviceCode: string;
  equipmentTypes: string[];
  description: string | null;
  conditions: string | null;
  commercialMode: ConnectCommercialMode;
  priceFromCents: number | null;
}

export interface ConnectCertification {
  id: string;
  kind: string;
  title: string;
  issuer: string | null;
  identifier: string | null;
  validUntil: string | null;
  verificationStatus: "DECLARED" | "VERIFIED" | "REJECTED";
  hasEvidence: boolean;
}

export interface ConnectLocation {
  id: string;
  kind: "STOREFRONT" | "SERVICE_BASE";
  label: string;
  publicDisplay: "EXACT" | "APPROXIMATE" | "HIDDEN";
  latitude: number;
  longitude: number;
  source: "MAP_PIN" | "DEVICE_GPS";
  accuracyM: number | null;
  addressText: string | null;
  setAt: string;
}

export interface ConnectCoverage {
  id: string;
  kind: "RADIUS" | "POLYGON" | "REGION";
  label: string;
  radiusKm: number | null;
  regionCode: string | null;
  regionName: string | null;
  areaKm2: number;
}

export interface ConnectCompanyProfile {
  id: string;
  businessUnitId: string;
  slug: string;
  slugLocked: boolean;
  status: ConnectProfileStatus;
  version: number;
  taxonomyVersion: string;
  displayName: string;
  headline: string | null;
  description: string | null;
  logoUrl: string | null;
  brandColor: string | null;
  segments: string[];
  specialties: string[];
  serviceMode: ConnectServiceMode;
  acceptingRequests: boolean;
  businessHours: BusinessHours;
  services: ConnectServiceEntry[];
  certifications: ConnectCertification[];
  locations: ConnectLocation[];
  coverage: ConnectCoverage[];
  coverageSummary: string[];
  publication: {
    sequence: number;
    profileVersion: number;
    publishedAt: string;
  } | null;
  hasUnpublishedChanges: boolean;
  visibility: {
    visible: boolean;
    reason: "VISIBLE" | "PAUSED" | "NOT_PUBLISHED" | "INELIGIBLE";
  };
  completeness: { ready: boolean; missing: string[] };
  eligibility: ConnectEligibilityBody;
  updatedAt: string;
  publishedAt: string | null;
  pausedAt: string | null;
  unpublishedAt: string | null;
  created?: boolean;
}

export interface ConnectTransitionRecord {
  id: string;
  action:
    | "CREATED"
    | "PUBLISHED"
    | "REPUBLISHED"
    | "PAUSED"
    | "RESUMED"
    | "UNPUBLISHED";
  fromStatus: ConnectProfileStatus | null;
  toStatus: ConnectProfileStatus;
  reason: string | null;
  createdAt: string;
}

interface Coded {
  code: string;
  label: string;
}

export interface ConnectPublicProfile {
  slug: string;
  displayName: string;
  headline: string | null;
  description: string | null;
  logoUrl: string | null;
  brandColor: string | null;
  segments: Coded[];
  specialties: Coded[];
  serviceMode: ConnectServiceMode;
  acceptingRequests: boolean;
  businessHours: BusinessHours;
  services: {
    serviceCode: string;
    label: string;
    category: Coded | null;
    equipmentTypes: Coded[];
    description: string | null;
    conditions: string | null;
    commercialMode: Coded;
    priceFromCents: number | null;
  }[];
  certifications: {
    kind: Coded;
    title: string;
    issuer: string | null;
    validUntil: string | null;
    verification: "DECLARED" | "VERIFIED";
  }[];
  storefronts: { label: string; address: string | null }[];
  areas: {
    kind: string;
    label: string;
    radiusKm: number | null;
    regionName: string | null;
  }[];
}

export interface ConnectPreview {
  completeness: { ready: boolean; missing: string[] };
  profile: ConnectPublicProfile;
}

export interface UpdateConnectProfileInput {
  expectedVersion: number;
  displayName?: string;
  headline?: string | null;
  description?: string | null;
  brandColor?: string | null;
  segments?: string[];
  specialties?: string[];
  serviceMode?: ConnectServiceMode;
  acceptingRequests?: boolean;
  businessHours?: {
    weekly: BusinessHoursInterval[];
    emergency24h: boolean;
    note?: string;
  };
}

/* ------------------------------------------------------------------ */
/* CN-03 — oportunidades recebidas (caixa profissional)               */
/* ------------------------------------------------------------------ */

export type ConnectOpportunityStatus =
  "DELIVERED" | "ACKNOWLEDGED" | "DECLINED" | "EXPIRED" | "CANCELLED";
export type ConnectDeclineReason =
  | "OUTSIDE_AREA"
  | "NO_CAPACITY"
  | "SERVICE_NOT_PROVIDED"
  | "INSUFFICIENT_INFORMATION"
  | "OTHER";

export interface ConnectCodeLabel {
  code: string;
  label: string;
}

export interface ConnectOpportunityHistory {
  action: string;
  label: string;
  actor: "CONSUMER" | "COMPANY" | "SYSTEM";
  reason: string | null;
  at: string;
}

export interface ConnectOpportunity {
  id: string;
  businessUnitId: string;
  status: ConnectOpportunityStatus;
  statusLabel: string;
  version: number;
  /** Pseudônimo: o consumidor não é identificado nesta etapa. */
  consumerLabel: string;
  receivedAt: string;
  respondBy: string;
  viewedAt: string | null;
  acknowledgedAt: string | null;
  declinedAt: string | null;
  declineReason: ConnectDeclineReason | null;
  declineNote: string | null;
  request: {
    code: string;
    status: string;
    mode: "DIRECT" | "REGIONAL";
    service: ConnectCodeLabel;
    equipment: ConnectCodeLabel | null;
    equipmentCount: number | null;
    /** Nula quando a oportunidade deixou de estar ativa. */
    description: string | null;
    detailLines: { key: string; label: string; value: string }[];
    localityLabel: string | null;
    approxLocation: {
      latitude: number;
      longitude: number;
      precisionM: number;
    } | null;
    submittedAt: string | null;
    expiresAt: string | null;
    closeReason: string | null;
  };
  attachmentCount: number;
  attachments?: {
    id: string;
    position: number;
    byteSize: number;
    mimeType: string;
    contentPath: string;
  }[];
  history?: ConnectOpportunityHistory[];
  allowedActions: ("ACKNOWLEDGE" | "DECLINE")[];
}

export interface ConnectOpportunityPage {
  items: ConnectOpportunity[];
  nextCursor: string | null;
}

export interface ConnectOpportunityFilters {
  status?: ConnectOpportunityStatus;
  serviceCode?: string;
  cursor?: string;
}

/* ------------------------------------------------------------------ */
/* Conversas (CN-04)                                                    */
/* ------------------------------------------------------------------ */

export type ConnectConversationStatus = "OPEN" | "READ_ONLY" | "CLOSED";

export interface ConnectMessageAttachment {
  id: string;
  mimeType: "image/webp" | "application/pdf";
  byteSize: number;
  fileName: string;
  pageCount: number | null;
}

export interface ConnectMessage {
  id: string;
  contractVersion: number;
  seq: number;
  kind: "TEXT" | "SYSTEM";
  senderSide: "PARTY" | "COMPANY" | "SYSTEM";
  mine: boolean;
  senderLabel: string;
  body: string | null;
  systemCode: string | null;
  systemText: string | null;
  redacted: boolean;
  attachments: ConnectMessageAttachment[];
  clientKey: string | null;
  createdAt: string;
}

export interface ConnectConversationSummary {
  id: string;
  contractVersion: number;
  status: ConnectConversationStatus;
  statusReason: string | null;
  statusLabel: string;
  canSend: boolean;
  recipientId: string;
  request: {
    id: string;
    code: string;
    serviceCode: string;
    serviceLabel: string;
    status: string;
  };
  counterpartLabel: string;
  companySlug: string | null;
  lastSeq: number;
  lastMessageAt: string | null;
  unreadCount: number;
}

export interface ConnectConversation extends ConnectConversationSummary {
  partyLastReadSeq: number;
  companyLastReadSeq: number;
  hiddenMessageCount: number;
  privacyNotice: string;
  limits: {
    maxBodyLength: number;
    maxAttachmentsPerMessage: number;
    maxAttachmentBytes: number;
    acceptedMimeTypes: string[];
  };
  version: number;
}

export interface ConnectConversationPage {
  items: ConnectConversationSummary[];
  nextCursor: string | null;
  unreadTotal: number;
}

export interface ConnectMessagePage {
  items: ConnectMessage[];
  hasOlder: boolean;
  latestSeq: number;
  conversation: ConnectConversation;
  pollAfterMs: number;
}

export type ConnectReportReason =
  "SPAM" | "HARASSMENT" | "FRAUD" | "INAPPROPRIATE" | "PERSONAL_DATA" | "OTHER";

export interface ConnectOutgoingMessage {
  body?: string;
  attachment?: { dataUri: string; fileName?: string };
}

const RESOURCE = "connect-company";

const unit = (businessUnitId: string | null) =>
  businessUnitId ? { businessUnitId } : undefined;

export const connectService = {
  keys: {
    module: () => queryKeys.module(RESOURCE),
    eligibility: (businessUnitId: string | null) =>
      queryKeys.detail(RESOURCE, `eligibility:${businessUnitId ?? "default"}`),
    profile: (businessUnitId: string | null) =>
      queryKeys.detail(RESOURCE, `profile:${businessUnitId ?? "default"}`),
    preview: (businessUnitId: string | null) =>
      queryKeys.detail(RESOURCE, `preview:${businessUnitId ?? "default"}`),
    history: (businessUnitId: string | null) =>
      queryKeys.detail(RESOURCE, `history:${businessUnitId ?? "default"}`),
    taxonomy: () => queryKeys.detail("connect-taxonomy", "current"),
    opportunities: (
      businessUnitId: string | null,
      filters: ConnectOpportunityFilters,
    ) =>
      queryKeys.detail(
        RESOURCE,
        `opportunities:${businessUnitId ?? "default"}:${filters.status ?? "*"}:${filters.serviceCode ?? "*"}:${filters.cursor ?? ""}`,
      ),
    opportunity: (id: string) =>
      queryKeys.detail(RESOURCE, `opportunity:${id}`),
    conversation: (opportunityId: string) =>
      queryKeys.detail(RESOURCE, `conversation:${opportunityId}`),
    conversations: (businessUnitId: string | null) =>
      queryKeys.detail(
        RESOURCE,
        `conversations:${businessUnitId ?? "default"}`,
      ),
  },

  taxonomy: (options?: RequestOptions) =>
    apiClient.get<ConnectTaxonomy>("/connect/taxonomy", options),

  eligibility: (businessUnitId: string | null, options?: RequestOptions) =>
    apiClient.get<ConnectEligibility>("/connect/company/eligibility", {
      ...options,
      query: unit(businessUnitId),
    }),

  profile: (businessUnitId: string | null, options?: RequestOptions) =>
    apiClient.get<ConnectCompanyProfile>("/connect/company/profile", {
      ...options,
      query: unit(businessUnitId),
    }),

  join: (businessUnitId: string | null) =>
    apiClient.post<ConnectCompanyProfile>(
      "/connect/company/profile",
      businessUnitId ? { businessUnitId } : {},
    ),

  update: (businessUnitId: string | null, input: UpdateConnectProfileInput) =>
    apiClient.patch<ConnectCompanyProfile>("/connect/company/profile", input, {
      query: unit(businessUnitId),
    }),

  setLogo: (
    businessUnitId: string | null,
    input: { expectedVersion: number; dataUri: string },
  ) =>
    apiClient.put<ConnectCompanyProfile>(
      "/connect/company/profile/logo",
      input,
      { query: unit(businessUnitId) },
    ),

  services: (
    businessUnitId: string | null,
    input: {
      expectedVersion: number;
      services: Omit<ConnectServiceEntry, never>[];
    },
  ) =>
    apiClient.put<ConnectCompanyProfile>(
      "/connect/company/profile/services",
      input,
      { query: unit(businessUnitId) },
    ),

  certifications: (
    businessUnitId: string | null,
    input: {
      expectedVersion: number;
      certifications: {
        id?: string;
        kind: string;
        title: string;
        issuer?: string | null;
        identifier?: string | null;
        validUntil?: string | null;
      }[];
    },
  ) =>
    apiClient.put<ConnectCompanyProfile>(
      "/connect/company/profile/certifications",
      input,
      { query: unit(businessUnitId) },
    ),

  evidence: (
    businessUnitId: string | null,
    certificationId: string,
    dataUri: string,
  ) =>
    apiClient.put<{ certificationId: string; hasEvidence: boolean }>(
      `/connect/company/profile/certifications/${certificationId}/evidence`,
      { dataUri },
      { query: unit(businessUnitId) },
    ),

  preview: (businessUnitId: string | null, options?: RequestOptions) =>
    apiClient.get<ConnectPreview>("/connect/company/profile/preview", {
      ...options,
      query: unit(businessUnitId),
    }),

  history: (businessUnitId: string | null, options?: RequestOptions) =>
    apiClient.get<ConnectTransitionRecord[]>(
      "/connect/company/profile/history",
      { ...options, query: unit(businessUnitId) },
    ),

  opportunities: (
    businessUnitId: string | null,
    filters: ConnectOpportunityFilters,
    options?: RequestOptions,
  ) =>
    apiClient.get<ConnectOpportunityPage>("/connect/company/opportunities", {
      ...options,
      query: {
        ...(businessUnitId ? { businessUnitId } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.serviceCode ? { serviceCode: filters.serviceCode } : {}),
        ...(filters.cursor ? { cursor: filters.cursor } : {}),
      },
    }),

  /** Abre a oportunidade (registra a visualização) com histórico e fotos. */
  opportunity: (id: string, options?: RequestOptions) =>
    apiClient.get<ConnectOpportunity>(
      `/connect/company/opportunities/${id}`,
      options,
    ),

  acknowledge: (id: string, expectedVersion: number) =>
    apiClient.postIdempotent<ConnectOpportunity>(
      `/connect/company/opportunities/${id}/acknowledge`,
      { expectedVersion },
    ),

  decline: (
    id: string,
    input: {
      expectedVersion: number;
      reason: ConnectDeclineReason;
      note?: string;
    },
  ) =>
    apiClient.postIdempotent<ConnectOpportunity>(
      `/connect/company/opportunities/${id}/decline`,
      input,
    ),

  /** Foto privada: binário pela API (sem URL pública, sem cache). */
  attachment: async (contentPath: string, signal?: AbortSignal) => {
    const response = await apiClient.raw(
      contentPath.replace(/^\/api\/v1/, ""),
      { signal },
    );
    return response.blob();
  },

  /** Conversa da oportunidade (uma por destinatário). */
  conversation: (opportunityId: string, options?: RequestOptions) =>
    apiClient.get<ConnectConversation>(
      `/connect/company/opportunities/${opportunityId}/conversation`,
      options,
    ),

  /** Não lidas por oportunidade, para os indicadores da caixa. */
  conversations: (businessUnitId: string | null, options?: RequestOptions) =>
    apiClient.get<ConnectConversationPage>("/connect/company/conversations", {
      ...options,
      query: { ...(businessUnitId ? { businessUnitId } : {}), limit: 50 },
    }),

  /** Histórico (`before`) ou consulta incremental (`after`). */
  messages: (
    conversationId: string,
    range: { after?: number; before?: number; limit?: number },
    options?: RequestOptions,
  ) =>
    apiClient.get<ConnectMessagePage>(
      `/connect/company/conversations/${conversationId}/messages`,
      {
        ...options,
        query: {
          ...(range.after !== undefined ? { after: range.after } : {}),
          ...(range.before !== undefined ? { before: range.before } : {}),
          ...(range.limit ? { limit: range.limit } : {}),
        },
      },
    ),

  /**
   * Envio com a chave do próprio cliente: reenviar depois de uma falha usa a
   * mesma chave, e o servidor devolve a mensagem já gravada (sem duplicar).
   */
  sendMessage: (
    conversationId: string,
    clientKey: string,
    message: ConnectOutgoingMessage,
  ) =>
    apiClient.post<{ message: ConnectMessage; replayed: boolean }>(
      `/connect/company/conversations/${conversationId}/messages`,
      message,
      { headers: { "idempotency-key": clientKey }, retries: 1 },
    ),

  markRead: (conversationId: string, seq: number) =>
    apiClient.post<ConnectConversation>(
      `/connect/company/conversations/${conversationId}/read`,
      { seq },
      { retries: 1 },
    ),

  reportConversation: (
    conversationId: string,
    input: { reason: ConnectReportReason; messageId?: string; note?: string },
  ) =>
    apiClient.postIdempotent<{ id: string; replayed: boolean }>(
      `/connect/company/conversations/${conversationId}/reports`,
      input,
    ),

  /** Anexo privado da conversa (binário pela API autenticada). */
  conversationFile: async (
    conversationId: string,
    attachmentId: string,
    signal?: AbortSignal,
  ) => {
    const response = await apiClient.raw(
      `/connect/company/conversations/${conversationId}/attachments/${attachmentId}`,
      { signal },
    );
    return response.blob();
  },

  /** Transição auditada; a mesma chave de idempotência vale para a nova tentativa. */
  transition: (
    businessUnitId: string | null,
    action: ConnectTransition,
    input: { expectedVersion: number; reason?: string },
  ) =>
    apiClient.postIdempotent<ConnectCompanyProfile>(
      `/connect/company/profile/${action}${
        businessUnitId
          ? `?businessUnitId=${encodeURIComponent(businessUnitId)}`
          : ""
      }`,
      input,
    ),
};
