/**
 * Contratos públicos da qualidade do ar interior do PMOC.
 *
 * Espelho de `backend/src/modules/pmoc/pmoc-air-quality.read-models.ts`.
 * Nenhum limite vem do sistema: `limit` só existe quando o responsável
 * técnico do plano o definiu, e `outcome` é calculado pelo banco a partir dele.
 */

export const PMOC_AIR_QUALITY_PARAMETERS = [
  "CO2",
  "TEMPERATURE",
  "RELATIVE_HUMIDITY",
  "AIR_VELOCITY",
  "FUNGI",
  "FUNGI_INDOOR_OUTDOOR_RATIO",
  "TOTAL_PARTICULATE",
  "PM10",
  "PM2_5",
  "OTHER",
] as const;
export type PmocAirQualityParameter =
  (typeof PMOC_AIR_QUALITY_PARAMETERS)[number];

export type PmocAirQualityOutcome = "WITHIN" | "OUTSIDE" | "NO_REFERENCE";
export type PmocAirQualityAssessmentStatus = "RECORDED" | "VOIDED";
export type PmocAirQualityAttachmentKind = "REPORT" | "PHOTO" | "OTHER";
export type PmocAirQualityActionStatus = "OPEN" | "RESOLVED";

export interface PmocAirQualityPersonReadModel {
  id: string;
  name: string;
}

export interface PmocAirQualityLimitReadModel {
  min: number | null;
  max: number | null;
  /** Norma, edição e item que sustentam o limite, como o RT informou. */
  reference: string;
  definedBy: PmocAirQualityPersonReadModel | null;
  definedAt: string;
}

export interface PmocAirQualityCorrectiveActionReadModel {
  id: string;
  measurementId: string;
  description: string;
  responsible: PmocAirQualityPersonReadModel | null;
  dueOn: string | null;
  status: PmocAirQualityActionStatus;
  /** Aberta e com prazo vencido (dia civil UTC). */
  overdue: boolean;
  resolution: string | null;
  resolvedAt: string | null;
  resolvedBy: PmocAirQualityPersonReadModel | null;
  verificationAssessmentId: string | null;
  createdBy: PmocAirQualityPersonReadModel | null;
  createdAt: string;
}

export interface PmocAirQualityMeasurementReadModel {
  id: string;
  environmentId: string;
  /** Nome do ambiente na data da coleta. */
  environmentName: string;
  samplingPoint: string | null;
  parameter: PmocAirQualityParameter;
  parameterLabel: string;
  value: number;
  unit: string;
  method: string;
  limit: PmocAirQualityLimitReadModel | null;
  outcome: PmocAirQualityOutcome;
  /** Fora da referência e sem ação corretiva registrada. */
  requiresAction: boolean;
  correctiveActions: PmocAirQualityCorrectiveActionReadModel[];
}

export interface PmocAirQualityAttachmentReadModel {
  id: string;
  kind: PmocAirQualityAttachmentKind;
  caption: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: PmocAirQualityPersonReadModel | null;
  createdAt: string;
}

export interface PmocAirQualityReportReadModel {
  artifactExecutionId: string;
  code: string;
  /**
   * Situação do laudo: `DRAFT` enquanto o parecer é escrito, `APPROVED` depois
   * que o RT aprova e assina — daí ele pode ser emitido em PDF.
   */
  status: string;
  /** Emissão do PDF: `NOT_RENDERED`, `PENDING`, `RENDERING`, `READY`, `FAILED`. */
  renderStatus: string;
  approvedAt: string | null;
  /**
   * Preparado no modelo anterior (formulário com médias): não é aprovado
   * assim — é atualizado com a avaliação, o que gera o laudo no modelo atual.
   */
  outdated: boolean;
}

export interface PmocAirQualityAssessmentReadModel {
  id: string;
  planId: string;
  collectedAt: string;
  collector: { userId: string | null; name: string };
  laboratoryName: string | null;
  laboratoryAccreditation: string | null;
  reportNumber: string | null;
  referenceStandard: string | null;
  notes: string | null;
  status: PmocAirQualityAssessmentStatus;
  voided: {
    at: string;
    by: PmocAirQualityPersonReadModel | null;
    reason: string;
  } | null;
  createdBy: PmocAirQualityPersonReadModel | null;
  createdAt: string;
  /** Laudo emitido a partir desta avaliação, no estúdio de documentos. */
  report: PmocAirQualityReportReadModel | null;
  measurements: PmocAirQualityMeasurementReadModel[];
  attachments: PmocAirQualityAttachmentReadModel[];
}

export interface PmocAirQualitySummaryReadModel {
  /** Avaliações registradas (anuladas não contam). */
  assessments: number;
  lastCollectedAt: string | null;
  measurementsOutside: number;
  measurementsWithoutReference: number;
  openActions: number;
  overdueActions: number;
  /** Medições fora da referência sem nenhuma ação corretiva. */
  outsideWithoutAction: number;
}

export interface PmocAirQualityOverviewReadModel {
  planId: string;
  /** O RT atual do plano: só ele define limites. */
  technicalResponsibleUserId: string | null;
  /** Se quem pede é o RT atual do plano. */
  canDefineLimits: boolean;
  /**
   * Se quem pede aprova e assina o laudo: o RT do plano, ou o proprietário
   * com a responsabilidade técnica ativa no perfil profissional.
   */
  canApproveReport: boolean;
  environments: { id: string; name: string }[];
  summary: PmocAirQualitySummaryReadModel;
  assessments: PmocAirQualityAssessmentReadModel[];
}

/* ------------------------------------------------------------------ */
/* Entradas (espelho dos DTOs)                                         */
/* ------------------------------------------------------------------ */

export interface PmocAirQualityLimitInput {
  min?: number;
  max?: number;
  /** Norma, edição e item que sustentam o limite. */
  reference: string;
}

export interface PmocAirQualityMeasurementInput {
  environmentId: string;
  samplingPoint?: string;
  parameter: PmocAirQualityParameter;
  parameterLabel?: string;
  value: number;
  unit: string;
  method: string;
  limit?: PmocAirQualityLimitInput;
}

export interface CreatePmocAirQualityAssessmentInput {
  collectedAt: string;
  collectorUserId?: string;
  collectorName?: string;
  laboratoryName?: string;
  laboratoryAccreditation?: string;
  reportNumber?: string;
  referenceStandard?: string;
  notes?: string;
  measurements: PmocAirQualityMeasurementInput[];
}

export interface CreatePmocAirQualityActionInput {
  description: string;
  responsibleUserId?: string;
  dueOn?: string;
}

export interface ResolvePmocAirQualityActionInput {
  resolution: string;
  verificationAssessmentId?: string;
}
