/**
 * Contratos do módulo Operations.
 *
 * Os **literais** (status, tipo, prioridade, ações de histórico) vêm dos
 * contratos sincronizados do backend e não são redeclarados.
 *
 * As formas públicas são sincronizadas dos Read Models do backend. Este
 * arquivo mantém aliases compatíveis para os componentes existentes.
 */
import type {
  OperationKind,
  OperationPriority,
  OperationStatus,
} from "./contracts";
import type {
  OperationAssignmentReadModel,
  OperationAttachmentReadModel,
  OperationBusinessUnitReadModel,
  OperationCustomerReadModel,
  OperationAssetReadModel,
  OperationChecklistReadModel,
  OperationDetailsReadModel,
  OperationHistoryReadModel,
  OperationListItemReadModel,
  OperationFieldAcknowledgementReadModel,
  OperationFieldEvidenceReadModel,
  OperationFieldRecordReadModel,
  OperationTimelineAttachmentReadModel,
  OperationTimelineReadModel,
  OperationUserReadModel,
} from "./contracts/modules/operations/operation.read-models";

export type OperationUserRef = OperationUserReadModel;
export type OperationAssignment = OperationAssignmentReadModel;
export type OperationAttachment = OperationAttachmentReadModel;
export type OperationTimelineAttachment = OperationTimelineAttachmentReadModel;
export type OperationHistoryEntry = OperationHistoryReadModel;
export type OperationTimeline = OperationTimelineReadModel;

/** O que o campo registrou: fotos e o aceite do cliente. */
export type OperationFieldRecord = OperationFieldRecordReadModel;
export type OperationFieldEvidence = OperationFieldEvidenceReadModel;
export type OperationFieldAcknowledgement =
  OperationFieldAcknowledgementReadModel;
export type OperationBusinessUnitRef = OperationBusinessUnitReadModel;
export type OperationCustomerRef = OperationCustomerReadModel;
export type OperationAssetRef = OperationAssetReadModel;
export type OperationChecklistSummary = OperationChecklistReadModel;
/**
 * A ordem de serviço como o **detalhe** a publica.
 *
 * Só ela traz `transitions`: a listagem é compacta de propósito no backend.
 * Tipar uma linha de lista como este tipo prometeria uma máquina de estados
 * que não vem no payload — e foi o que aconteceu até a PR-FE-01.
 */
export type Operation = OperationDetailsReadModel;

/** Uma linha da listagem. Traz `allowedActions`, não traz `transitions`. */
export type OperationListItem = OperationListItemReadModel;

/** Query de `GET /operations` (`OperationQueryDto`). */
export interface OperationQuery {
  search?: string;
  businessUnitId?: string;
  customerId?: string;
  assetId?: string;
  assignedUserId?: string;
  /**
   * Só o que está atribuído e esperando autorização.
   *
   * É a fila da aba Autorização. Recorte do servidor, não da página: com vinte por
   * página, contar no navegador diria "3 pendentes" numa organização com duzentas.
   */
  pendingAuthorization?: boolean;
  kind?: OperationKind;
  status?: OperationStatus;
  priority?: OperationPriority;
  scheduledFrom?: string;
  scheduledTo?: string;
  page?: number;
  limit?: number;
}

/**
 * `POST /operations` (`CreateOperationDto`).
 *
 * `businessUnitId`, `code`, `kind` e `title` são obrigatórios no DTO. Os
 * limites de tamanho são os do `class-validator`, replicados em
 * `OPERATION_LIMITS` para retorno imediato na tela — a recusa continua sendo
 * do servidor.
 */
/** Um item de um serviço da OS (`OperationServiceItemDto`). */
export interface OperationServiceItemInput {
  slot: "PRIMARY" | "SECONDARY";
  /** Do catálogo; sem ele, é serviço avulso. */
  catalogItemId?: string;
  description?: string;
  quantity: number;
  unitPrice?: number;
}

export interface CreateOperationInput {
  checklists?: readonly StartChecklistInput[];
  /**
   * Os itens dos serviços. Com itens, o valor da OS é a soma deles e
   * `manualAmount` é ignorado. Numa edição, a lista substitui a atual.
   */
  serviceItems?: readonly OperationServiceItemInput[];
  /** Optional manual service value. Null restores the linked quote value. */
  manualAmount?: number | null;
  businessUnitId: string;
  customerId?: string;
  /** Os equipamentos atendidos — era `assetId`, um só. */
  assetIds?: string[];
  /** Para onde o técnico vai: um endereço cadastrado do cliente. */
  customerAddressId?: string;
  /** O ponto exato dentro do endereço. */
  sector?: string;
  /**
   * O serviço secundário da mesma OS — opcional. `null` numa edição remove
   * o secundário inteiro (tipo, endereço e setor).
   */
  secondaryKind?: OperationKind | null;
  /** O endereço do serviço secundário — do mesmo cliente da OS. */
  secondaryCustomerAddressId?: string | null;
  secondarySector?: string | null;
  /**
   * O técnico em campo pode ver quanto este atendimento vale?
   *
   * Exibe o valor manual ou o total do orçamento vinculado.
   * Omitido é `false` — liberar é um ato consciente.
   */
  amountVisibleInField?: boolean;
  code: string;
  kind: OperationKind;
  title: string;
  description?: string;
  priority?: OperationPriority;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;

  /**
   * Quem executa, e quem acompanha.
   *
   * Os dois campos existem no `CreateOperationDto` desde sempre e nenhuma
   * tela os enviava: o atendimento nascia sem dono, e atribuir dependia de
   * abrir a operação depois. O formulário passa a oferecê-los.
   */
  responsibleFieldTechnicianId?: string;
  auxiliaryTechnicianIds?: string[];

  location?: Record<string, unknown>;
  data?: Record<string, unknown>;
}

/** `PATCH /operations/:id` (`UpdateOperationDto` — `PartialType`). */
export type UpdateOperationInput = Partial<
  Omit<CreateOperationInput, "checklists">
>;

/** Limites declarados pelo `class-validator` no `CreateOperationDto`. */
export const OPERATION_LIMITS = {
  codeMinLength: 2,
  codeMaxLength: 60,
  titleMinLength: 2,
  titleMaxLength: 220,
  statusReasonMaxLength: 500,
} as const;

/** `PATCH /operations/:id/status` (`ChangeOperationStatusDto`). */
export interface ChangeOperationStatusInput {
  status: OperationStatus;
  reason?: string;
}

/** `POST /operations/:id/assignments` (`AssignOperationUserDto`). */
export interface AssignOperationUserInput {
  userId: string;
}

/* ------------------------------------------------------------------ */
/* Checklists                                                          */
/* ------------------------------------------------------------------ */

export interface ChecklistTemplateRef {
  id: string;
  key: string;
  name: string;
}

/**
 * Modelo de checklist (`GET /checklist-templates`).
 *
 * `operationKind` organiza o catálogo por tipo de atendimento.
 * `isGeneral` define a seleção inicial, removível, nas novas operações.
 */
export interface ChecklistTemplate {
  id: string;
  key: string;
  name: string;
  description: string | null;
  operationKind: OperationKind | null;
  isGeneral: boolean;
  version: number;
  isActive: boolean;
  items: readonly ChecklistItem[];
}

export interface ChecklistTemplateQuery {
  latestOnly?: boolean;
  operationKind?: OperationKind;
  isActive?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}

/** `POST /operations/:id/checklists`. */
export interface StartChecklistInput {
  templateId: string;
  /** De qual serviço da OS. Omitido, o primário. */
  serviceSlot?: "PRIMARY" | "SECONDARY";
  notes?: string;
  /** Itens só desta execução; o modelo não muda. */
  additionalItems?: readonly ChecklistItem[];
}

/** Item do snapshot do template (`ChecklistItemDto`). */
export interface ChecklistItem {
  key: string;
  label: string;
  type: string;
  required?: boolean;
  options?: readonly string[];
}

/** Execução completa (`checklist.repository.findExecution`). */
export interface ChecklistExecution {
  id: string;
  organizationId: string;
  businessUnitId: string;
  templateId: string;
  operationId: string | null;
  createdById: string;
  status: string;
  templateVersion: number;
  /** Serviço a que o checklist pertence; `null` vale como o primário. */
  serviceSlot?: "PRIMARY" | "SECONDARY" | null;
  templateSnapshot: { items?: readonly ChecklistItem[] } | null;
  answers: Readonly<Record<string, unknown>>;
  progress: number;
  notes: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  template: ChecklistTemplateRef;
  createdBy: { id: string; displayName: string };
  operation?: { id: string; code: string; title: string } | null;
}

export interface ChecklistExecutionQuery {
  operationId?: string;
  businessUnitId?: string;
  status?: string;
  page?: number;
  limit?: number;
}

/* ------------------------------------------------------------------ */
/* Orbit Intelligence da operação                                      */
/* ------------------------------------------------------------------ */

/** Execução de IA (`GET /ai-executions?operationId=`). */
export interface AiExecution {
  id: string;
  agentId: string | null;
  operationId: string | null;
  purpose: string;
  status: string;
  model: string | null;
  /** JSON livre produzido pelo agente; o formato depende do `purpose`. */
  output: unknown;
  error: unknown;
  durationMs: number | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface AiExecutionQuery {
  operationId?: string;
  /** `AiExecutionQueryDto` também aceita cliente e relatório. */
  customerId?: string;
  reportId?: string;
  agentId?: string;
  status?: string;
  page?: number;
  limit?: number;
}

/* ------------------------------------------------------------------ */
/* Apresentação                                                        */
/* ------------------------------------------------------------------ */

export const OPERATION_STATUS_LABELS: Readonly<Record<string, string>> = {
  OPEN: "Aberta",
  SCHEDULED: "Agendada",
  IN_PROGRESS: "Em execução",
  PAUSED: "Pausada",
  COMPLETED: "Concluída",
  CANCELLED: "Cancelada",
};

export const OPERATION_STATUS_CLASSES: Readonly<Record<string, string>> = {
  OPEN: "bg-surface-strong text-muted-foreground",
  SCHEDULED: "bg-chart-1/15 text-chart-1",
  IN_PROGRESS: "bg-warning/15 text-warning",
  PAUSED: "bg-surface-strong text-muted-foreground",
  COMPLETED: "bg-success/15 text-success",
  CANCELLED: "bg-destructive/15 text-destructive",
};

export const OPERATION_PRIORITY_LABELS: Readonly<Record<string, string>> = {
  LOW: "Baixa",
  NORMAL: "Normal",
  HIGH: "Alta",
  URGENT: "Urgente",
  CRITICAL: "Crítica",
};

export const OPERATION_KIND_LABELS: Readonly<Record<string, string>> = {
  INSTALLATION: "Instalação",
  UNINSTALLATION: "Desinstalação",
  MAINTENANCE: "Manutenção",
  INSPECTION: "Inspeção",
  DELIVERY: "Entrega",
  OTHER: "Outra",
};

export const OPERATION_HISTORY_LABELS: Readonly<Record<string, string>> = {
  CREATED: "Operação criada",
  UPDATED: "Operação atualizada",
  STATUS_CHANGED: "Situação da operação alterada",
  USER_ASSIGNED: "Técnico atribuído",
  USER_UNASSIGNED: "Técnico removido",
  ATTACHMENT_ADDED: "Anexo adicionado",
  ATTACHMENT_REMOVED: "Anexo removido",
  CHECKLIST_STARTED: "Checklist iniciado",
  CHECKLIST_UPDATED: "Checklist atualizado",
  CHECKLIST_COMPLETED: "Checklist concluído",
  CHECKLIST_CANCELLED: "Checklist cancelado",
  FIELD_OPERATION_STARTED: "Atendimento iniciado",
  FIELD_OPERATION_COMPLETED: "Atendimento concluído",
  FIELD_CHECKLIST_UPDATED: "Checklist atualizado em campo",
  FIELD_NOTE_ADDED: "Observação do atendimento registrada",
  FIELD_MATERIAL_REGISTERED: "Uso de material registrado",
  FIELD_EVIDENCE_ADDED: "Evidência do atendimento adicionada",
  FIELD_DOCUMENT_PREPARED: "Documento do atendimento preparado",
  CUSTOMER_ACKNOWLEDGEMENT_CAPTURED: "Confirmação do cliente registrada",
  RESPONSIBLE_FIELD_TECHNICIAN_REPLACED: "Técnico responsável alterado",
  AUXILIARY_TECHNICIAN_ADDED: "Técnico auxiliar adicionado",
  AUXILIARY_TECHNICIAN_REMOVED: "Técnico auxiliar removido",
  ASSIGNMENT_AUTHORIZED: "Atendimento autorizado para a equipe",
  ASSIGNMENT_AUTHORIZATION_REVOKED: "Autorização do atendimento retirada",
  PMOC_EQUIPMENT_EXECUTION_STARTED: "Manutenção do equipamento iniciada",
  DELETED: "Operação removida",
};

/* ------------------------------------------------------------------ */
/* Roteiros — o catálogo que o dono da organização mantém              */
/* ------------------------------------------------------------------ */

/** Os tipos de resposta que um item de roteiro aceita. */
export const CHECKLIST_ITEM_TYPES = [
  { value: "BOOLEAN", label: "Sim / Não" },
  { value: "TEXT", label: "Texto" },
  { value: "NUMBER", label: "Número" },
  { value: "SELECT", label: "Escolha" },
  /* Sem "Foto": fotos são evidências, com etapa própria no atendimento. */
  { value: "SIGNATURE", label: "Assinatura" },
] as const;

/** `POST /checklist-templates`. */
export interface CreateChecklistTemplateInput {
  isGeneral?: boolean;
  key: string;
  name: string;
  description?: string;
  /**
   * O tipo de atendimento a que o roteiro pertence.
   *
   * Referência para organizar o catálogo; isGeneral define a seleção inicial.
   */
  operationKind?: OperationKind | null;
  items: readonly ChecklistItem[];
  isActive?: boolean;
}

export type UpdateChecklistTemplateInput =
  Partial<CreateChecklistTemplateInput>;

/* ---------------------------------------------------------------- */
/* Pedido de cancelamento vindo do campo                             */
/* ---------------------------------------------------------------- */

export type {
  OperationCancellationResolution,
  OperationCancellationStatus,
} from "./contracts/modules/operations/operation-cancellation.read-models";

import type {
  OperationCancellationInboxItemReadModel,
  OperationCancellationResolution as Resolucao,
} from "./contracts/modules/operations/operation-cancellation.read-models";

/** Um pedido na caixa de entrada do dono. */
export type OperationCancellationRequest =
  OperationCancellationInboxItemReadModel;

/** Alias interno, para as assinaturas abaixo não dependerem da re-exportação. */
export type OperationCancellationDecision = Resolucao;
