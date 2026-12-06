/**
 * Regras puras da qualidade do ar interior do PMOC.
 *
 * Nada aqui conhece limites de norma. O catálogo traz rótulo e unidade
 * sugerida — a unidade efetiva é a que vem do laudo — e o limite é sempre o
 * que o responsável técnico declarou, com a referência que o sustenta.
 */
import type { Prisma } from '@prisma/client';
import { ValidationException } from '../../exceptions';
import { isCurrentReport } from './pmoc-air-quality-report';
import type {
  PmocAirQualityAssessmentReadModel,
  PmocAirQualityCorrectiveActionReadModel,
  PmocAirQualityMeasurementReadModel,
  PmocAirQualityOutcome,
  PmocAirQualityParameter,
  PmocAirQualityPersonReadModel,
  PmocAirQualitySummaryReadModel,
} from './pmoc-air-quality.read-models';

export const PARAMETER_CATALOG: Readonly<
  Record<PmocAirQualityParameter, { label: string; unit: string }>
> = {
  CO2: { label: 'Dióxido de carbono (CO₂)', unit: 'ppm' },
  TEMPERATURE: { label: 'Temperatura de bulbo seco', unit: '°C' },
  RELATIVE_HUMIDITY: { label: 'Umidade relativa', unit: '%' },
  AIR_VELOCITY: { label: 'Velocidade do ar', unit: 'm/s' },
  FUNGI: { label: 'Fungos', unit: 'UFC/m³' },
  FUNGI_INDOOR_OUTDOOR_RATIO: {
    label: 'Relação interior/exterior de fungos',
    unit: 'I/E',
  },
  TOTAL_PARTICULATE: { label: 'Aerodispersoides totais', unit: 'µg/m³' },
  PM10: { label: 'Material particulado MP10', unit: 'µg/m³' },
  PM2_5: { label: 'Material particulado MP2,5', unit: 'µg/m³' },
  OTHER: { label: 'Outro parâmetro', unit: '' },
};

export function parameterLabel(
  parameter: PmocAirQualityParameter,
  informed: string | undefined,
): string {
  const label = informed?.trim();
  if (parameter === 'OTHER' && !label)
    throw new ValidationException(
      'Informe o nome do parâmetro medido.',
      undefined,
      'PMOC_AIR_QUALITY_PARAMETER_LABEL_REQUIRED',
    );
  return label || PARAMETER_CATALOG[parameter].label;
}

export interface DeclaredLimit {
  min?: number;
  max?: number;
  reference: string;
}

/** Limite é valor(es) + referência. Sem valor, não é limite. */
export function assertLimit(limit: DeclaredLimit): void {
  const temMin = limit.min !== undefined && limit.min !== null;
  const temMax = limit.max !== undefined && limit.max !== null;
  if (!temMin && !temMax)
    throw new ValidationException(
      'Informe o valor mínimo, o máximo ou os dois.',
      undefined,
      'PMOC_AIR_QUALITY_LIMIT_INVALID',
    );
  if (temMin && temMax && limit.min! > limit.max!)
    throw new ValidationException(
      'O mínimo não pode ser maior que o máximo.',
      undefined,
      'PMOC_AIR_QUALITY_LIMIT_INVALID',
    );
  if (!limit.reference?.trim())
    throw new ValidationException(
      'Informe a referência técnica do limite (norma, edição e item).',
      undefined,
      'PMOC_AIR_QUALITY_LIMIT_INVALID',
    );
}

/**
 * Mesma conta da coluna gerada `outcome`. O banco é a autoridade; esta função
 * existe para os testes provarem que as duas dizem a mesma coisa.
 */
export function outcomeOf(
  value: number,
  limit: { min?: number | null; max?: number | null } | null,
): PmocAirQualityOutcome {
  if (!limit) return 'NO_REFERENCE';
  if (limit.min != null && value < limit.min) return 'OUTSIDE';
  if (limit.max != null && value > limit.max) return 'OUTSIDE';
  return 'WITHIN';
}

/** Os ambientes declarados no plano, com identidade. */
export function planEnvironments(
  documentation: unknown,
): { id: string; name: string }[] {
  if (!documentation || typeof documentation !== 'object') return [];
  const lista = (documentation as { environments?: unknown }).environments;
  if (!Array.isArray(lista)) return [];
  return lista.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const { id, name } = item as { id?: unknown; name?: unknown };
    return typeof id === 'string' && typeof name === 'string'
      ? [{ id, name }]
      : [];
  });
}

/** Instante de coleta aceitável: não no futuro (tolerância de relógio). */
export function assertCollectedAt(collectedAt: Date, now: Date): void {
  if (Number.isNaN(collectedAt.getTime()))
    throw new ValidationException(
      'Data da coleta inválida.',
      undefined,
      'PMOC_AIR_QUALITY_COLLECTED_AT_INVALID',
    );
  if (collectedAt.getTime() > now.getTime() + 5 * 60_000)
    throw new ValidationException(
      'A data da coleta não pode estar no futuro.',
      undefined,
      'PMOC_AIR_QUALITY_COLLECTED_AT_INVALID',
    );
}

/* ------------------------------------------------------------------ */
/* Leitura                                                             */
/* ------------------------------------------------------------------ */

const person = {
  select: { id: true, displayName: true, firstName: true, lastName: true },
} as const;

export const assessmentInclude = {
  createdBy: person,
  voidedBy: person,
  reportArtifactExecution: {
    select: {
      id: true,
      code: true,
      status: true,
      renderStatus: true,
      approvedAt: true,
      deletedAt: true,
      snapshot: { select: { metadata: true } },
    },
  },
  measurements: {
    orderBy: [{ environmentName: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    include: {
      limitDefinedBy: person,
      correctiveActions: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { responsible: person, createdBy: person, resolvedBy: person },
      },
    },
  },
  attachments: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: {
      uploadedBy: person,
      storageFile: {
        select: { fileName: true, mimeType: true, sizeBytes: true },
      },
    },
  },
} satisfies Prisma.PmocAirQualityAssessmentInclude;

export type AssessmentRow = Prisma.PmocAirQualityAssessmentGetPayload<{
  include: typeof assessmentInclude;
}>;

type PersonRow = {
  id: string;
  displayName: string;
  firstName: string;
  lastName: string;
} | null;

function personOf(row: PersonRow): PmocAirQualityPersonReadModel | null {
  if (!row) return null;
  const name =
    row.displayName?.trim() ||
    [row.firstName, row.lastName].filter(Boolean).join(' ').trim();
  return { id: row.id, name };
}

const iso = (value: Date | null) => (value ? value.toISOString() : null);
const dateOnly = (value: Date | null) =>
  value ? value.toISOString().slice(0, 10) : null;
const num = (value: Prisma.Decimal | null) =>
  value === null ? null : Number(value.toString());

export function toAssessmentReadModel(
  row: AssessmentRow,
  today: string,
): PmocAirQualityAssessmentReadModel {
  return {
    id: row.id,
    planId: row.planId,
    collectedAt: row.collectedAt.toISOString(),
    collector: { userId: row.collectorUserId, name: row.collectorName },
    laboratoryName: row.laboratoryName,
    laboratoryAccreditation: row.laboratoryAccreditation,
    reportNumber: row.reportNumber,
    referenceStandard: row.referenceStandard,
    notes: row.notes,
    status: row.status as PmocAirQualityAssessmentReadModel['status'],
    voided:
      row.status === 'VOIDED' && row.voidedAt
        ? {
            at: row.voidedAt.toISOString(),
            by: personOf(row.voidedBy),
            reason: row.voidReason ?? '',
          }
        : null,
    createdBy: personOf(row.createdBy),
    createdAt: row.createdAt.toISOString(),
    report:
      row.reportArtifactExecution &&
      row.reportArtifactExecution.deletedAt === null
        ? {
            artifactExecutionId: row.reportArtifactExecution.id,
            code: row.reportArtifactExecution.code,
            status: row.reportArtifactExecution.status,
            renderStatus: row.reportArtifactExecution.renderStatus,
            approvedAt: iso(row.reportArtifactExecution.approvedAt),
            outdated: !isCurrentReport(
              row.reportArtifactExecution.snapshot.metadata,
            ),
          }
        : null,
    measurements: row.measurements.map((m) => measurementOf(m, today)),
    attachments: row.attachments.map((a) => ({
      id: a.id,
      kind: a.kind as 'REPORT' | 'PHOTO' | 'OTHER',
      caption: a.caption,
      fileName: a.storageFile.fileName,
      mimeType: a.storageFile.mimeType,
      sizeBytes: Number(a.storageFile.sizeBytes),
      uploadedBy: personOf(a.uploadedBy),
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

function measurementOf(
  m: AssessmentRow['measurements'][number],
  today: string,
): PmocAirQualityMeasurementReadModel {
  const actions = m.correctiveActions.map((a) => actionOf(a, today));
  const outcome = m.outcome as PmocAirQualityOutcome;
  return {
    id: m.id,
    environmentId: m.environmentId,
    environmentName: m.environmentName,
    samplingPoint: m.samplingPoint,
    parameter: m.parameter as PmocAirQualityParameter,
    parameterLabel: m.parameterLabel,
    value: Number(m.value.toString()),
    unit: m.unit,
    method: m.method,
    limit:
      m.limitReference && m.limitDefinedAt
        ? {
            min: num(m.limitMin),
            max: num(m.limitMax),
            reference: m.limitReference,
            definedBy: personOf(m.limitDefinedBy),
            definedAt: m.limitDefinedAt.toISOString(),
          }
        : null,
    outcome,
    requiresAction: outcome === 'OUTSIDE' && actions.length === 0,
    correctiveActions: actions,
  };
}

function actionOf(
  a: AssessmentRow['measurements'][number]['correctiveActions'][number],
  today: string,
): PmocAirQualityCorrectiveActionReadModel {
  const dueOn = dateOnly(a.dueOn);
  return {
    id: a.id,
    measurementId: a.measurementId,
    description: a.description,
    responsible: personOf(a.responsible),
    dueOn,
    status: a.status as 'OPEN' | 'RESOLVED',
    overdue: a.status === 'OPEN' && dueOn !== null && dueOn < today,
    resolution: a.resolution,
    resolvedAt: iso(a.resolvedAt),
    resolvedBy: personOf(a.resolvedBy),
    verificationAssessmentId: a.verificationAssessmentId,
    createdBy: personOf(a.createdBy),
    createdAt: a.createdAt.toISOString(),
  };
}

/** Resumo do plano; anuladas ficam de fora de toda contagem. */
export function summaryOf(
  assessments: readonly PmocAirQualityAssessmentReadModel[],
): PmocAirQualitySummaryReadModel {
  const validas = assessments.filter((a) => a.status === 'RECORDED');
  const medicoes = validas.flatMap((a) => a.measurements);
  const acoes = medicoes.flatMap((m) => m.correctiveActions);
  return {
    assessments: validas.length,
    lastCollectedAt:
      validas
        .map((a) => a.collectedAt)
        .sort()
        .at(-1) ?? null,
    measurementsOutside: medicoes.filter((m) => m.outcome === 'OUTSIDE').length,
    measurementsWithoutReference: medicoes.filter(
      (m) => m.outcome === 'NO_REFERENCE',
    ).length,
    openActions: acoes.filter((a) => a.status === 'OPEN').length,
    overdueActions: acoes.filter((a) => a.overdue).length,
    outsideWithoutAction: medicoes.filter((m) => m.requiresAction).length,
  };
}
