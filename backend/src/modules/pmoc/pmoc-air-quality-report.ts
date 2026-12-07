/**
 * Laudo de qualidade do ar a partir de uma avaliação do PMOC.
 *
 * O laudo é o template oficial "Relatório de Análise da Qualidade do Ar"
 * (`QUALIDADE_AR`), aberto no estúdio de documentos já preenchido com o que a
 * avaliação registrou. Quem assina completa o parecer e emite o PDF.
 *
 * Duas camadas, de propósito:
 *
 * - **respostas do formulário** — os campos que o template tem (cliente,
 *   ambiente, um valor por parâmetro). Um valor por parâmetro não descreve uma
 *   avaliação com vários ambientes e pontos: aí o campo recebe a média, com
 *   uma nota dizendo isso, e serve só para o formulário ficar completo;
 * - **metadados do snapshot** (`pmocAirQuality`) — todas as medições, como
 *   foram registradas: ambiente, ponto, valor, unidade, método e o limite que
 *   o responsável técnico declarou. É o que o PDF imprime na tabela, no lugar
 *   das médias. Congelado no snapshot: o laudo não muda se a avaliação mudar.
 *
 * Funções puras: o serviço busca as linhas, aqui elas viram o documento.
 */
import type { PmocAirQualityAssessmentReadModel } from './pmoc-air-quality.read-models';

/** Campo do template, como está na versão usada. */
export interface ReportTemplateField {
  id: string;
  type: string;
  unit?: string;
}

export interface ReportTemplateSection {
  id: string;
  fields: ReportTemplateField[];
  required?: boolean;
}

export interface ReportEnvironmentFacts {
  id: string;
  name: string;
  areaM2?: number;
  fixedOccupants?: number;
  floatingOccupants?: number;
}

export interface AirQualityReportSource {
  assessment: PmocAirQualityAssessmentReadModel;
  plan: { code: string; name: string };
  customer: { name: string; document: string | null };
  /** Endereço da instalação em uma linha, ou o do cliente. */
  address: string | null;
  environments: readonly ReportEnvironmentFacts[];
  timezone: string;
  /** O RT do plano quando o laudo foi preparado — ver `ReportTechnicalResponsible`. */
  technicalResponsible?: ReportTechnicalResponsible | null;
}

/**
 * O responsável técnico do plano, como o laudo o apresenta antes da
 * assinatura: nome, registro de conselho compatível com o documento de
 * responsabilidade (CRT/CFT para TRT, CREA para ART) e o próprio documento.
 * Depois da aprovação, a assinatura traz o registro de quem assinou.
 */
export interface ReportTechnicalResponsible {
  name: string;
  /** "CRT-03-0123456789", no formato da assinatura. */
  credential: string | null;
  responsibilityRecord: { type: 'ART' | 'TRT'; number: string } | null;
}

/** Registro de conselho em uma linha, igual ao bloco de assinatura. */
export function credentialLine(credential: {
  type: string;
  region: string | null;
  registrationNumber: string;
}): string {
  return [credential.type, credential.region, credential.registrationNumber]
    .map((parte) => parte?.trim())
    .filter(Boolean)
    .join('-');
}

export interface ReportResponse {
  sectionId: string;
  fieldId: string;
  value: string | number;
  valueType: string;
  unit: string | null;
  notes: string | null;
}

/**
 * Versão do laudo nascido da avaliação.
 *
 * 1 — o formulário oficial inteiro, com um valor médio por parâmetro e
 *     temperatura/umidade obrigatórias; o PDF trazia a tabela crua.
 * 2 — o laudo é a avaliação: sem o formulário de parâmetros, com ambientes,
 *     pontos, limites do RT, resultado, ações corretivas e anexos. Só o parecer
 *     e a assinatura do RT são preenchidos à mão.
 */
export const AIR_QUALITY_REPORT_VERSION = 2;

/** O que o PDF imprime: a avaliação como foi registrada. */
export interface PmocAirQualityReportFacts {
  version: number;
  assessmentId: string;
  plan: { code: string; name: string };
  collectedAt: string;
  timezone: string;
  collectorName: string;
  laboratory: { name: string; accreditation: string | null } | null;
  reportNumber: string | null;
  referenceStandard: string | null;
  notes: string | null;
  technicalResponsible: ReportTechnicalResponsible | null;
  environments: {
    name: string;
    areaM2: number | null;
    fixedOccupants: number | null;
    floatingOccupants: number | null;
    samplingPoints: string[];
  }[];
  measurements: {
    environment: string;
    samplingPoint: string | null;
    /** Amostra do ar externo: comparação, não medição do ambiente. */
    outdoor: boolean;
    parameter: string;
    value: number;
    unit: string;
    method: string;
    limit: {
      min: number | null;
      max: number | null;
      reference: string;
      definedBy: string | null;
    } | null;
    outcome: string;
    correctiveActions: {
      description: string;
      responsible: string | null;
      dueOn: string | null;
      status: string;
      overdue: boolean;
      resolution: string | null;
      resolvedAt: string | null;
    }[];
  }[];
  attachments: { kind: string; fileName: string; caption: string | null }[];
  summary: {
    measurements: number;
    within: number;
    outside: number;
    noReference: number;
    openActions: number;
    outsideWithoutAction: number;
  };
}

/** Assinatura do laudo: a do RT do plano, com a assinatura salva dele. */
export const REPORT_SIGNATURE_SLOT_ID = 'technical_responsible';
export const REPORT_SIGNATURE_SLOTS = [
  {
    id: REPORT_SIGNATURE_SLOT_ID,
    label: 'Responsável técnico',
    signerRole: 'TECHNICAL_RESPONSIBLE',
    order: 1,
    required: true,
  },
] as const;

/**
 * O formulário que acompanha o laudo da avaliação.
 *
 * Os dados vêm da avaliação — as seções de ambiente e de parâmetros do
 * template (um valor por parâmetro, temperatura e umidade obrigatórias) não
 * descrevem uma coleta com vários ambientes e pontos, e travariam a emissão
 * de uma avaliação que não mediu temperatura. Ficam: a identificação, sem
 * obrigar o que o PMOC pode não ter (endereço), e o parecer, que é do RT.
 */
const SECOES_DA_AVALIACAO = new Set(['ambiente', 'parametros']);
const OBRIGATORIOS_DA_IDENTIFICACAO = new Set(['cliente', 'data']);

export function reportSections<
  T extends { id: string; required?: boolean; fields: { id: string }[] },
>(sections: readonly T[]): T[] {
  return sections
    .filter((section) => !SECOES_DA_AVALIACAO.has(section.id))
    .map((section) =>
      section.id === 'identificacao'
        ? {
            ...section,
            fields: section.fields.map((field) => ({
              ...field,
              required: OBRIGATORIOS_DA_IDENTIFICACAO.has(field.id)
                ? (field as { required?: boolean }).required
                : false,
            })),
          }
        : section,
    );
}

/** Parâmetro da avaliação → campo do template oficial. */
const CAMPO_DO_PARAMETRO: Readonly<Record<string, string>> = {
  TEMPERATURE: 'temperatura',
  RELATIVE_HUMIDITY: 'umidade',
  CO2: 'co2',
  AIR_VELOCITY: 'velocidade_ar',
  TOTAL_PARTICULATE: 'particulas',
  PM10: 'particulas',
  PM2_5: 'particulas',
  FUNGI: 'fungos',
};

/** A amostra de fora é comparação, não medição do ambiente. */
const AMOSTRA_EXTERNA = /^ar externo/i;

/** `QAI-` + 20 caracteres do id: único por avaliação, como o do PMOC. */
export function reportCode(assessmentId: string): string {
  return `QAI-${assessmentId.replaceAll('-', '').slice(0, 20).toUpperCase()}`;
}

/** Data da coleta no fuso da unidade, `AAAA-MM-DD`. */
export function localDate(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

export function reportTitle(source: AirQualityReportSource): string {
  const [ano, mes, dia] = localDate(
    source.assessment.collectedAt,
    source.timezone,
  ).split('-');
  return `Laudo de qualidade do ar — ${source.plan.code} — ${dia}/${mes}/${ano}`;
}

export function reportFacts(
  source: AirQualityReportSource,
): PmocAirQualityReportFacts {
  const a = source.assessment;
  const ambientes = [
    ...new Set(a.measurements.map((m) => m.environmentId)),
  ].map((id) => {
    const fato = source.environments.find((e) => e.id === id);
    const daqui = a.measurements.filter((m) => m.environmentId === id);
    return {
      name: fato?.name ?? daqui[0]?.environmentName ?? '',
      areaM2: fato?.areaM2 ?? null,
      fixedOccupants: fato?.fixedOccupants ?? null,
      floatingOccupants: fato?.floatingOccupants ?? null,
      samplingPoints: [
        ...new Set(
          daqui
            .map((m) => m.samplingPoint?.trim())
            .filter((p): p is string => Boolean(p)),
        ),
      ],
    };
  });
  const acoes = a.measurements.flatMap((m) => m.correctiveActions);
  return {
    version: AIR_QUALITY_REPORT_VERSION,
    assessmentId: a.id,
    plan: source.plan,
    collectedAt: a.collectedAt,
    timezone: source.timezone,
    collectorName: a.collector.name,
    laboratory: a.laboratoryName
      ? { name: a.laboratoryName, accreditation: a.laboratoryAccreditation }
      : null,
    reportNumber: a.reportNumber,
    referenceStandard: a.referenceStandard,
    notes: a.notes,
    technicalResponsible: source.technicalResponsible ?? null,
    environments: ambientes,
    measurements: a.measurements.map((m) => ({
      environment: m.environmentName,
      samplingPoint: m.samplingPoint,
      outdoor: Boolean(
        m.samplingPoint && AMOSTRA_EXTERNA.test(m.samplingPoint.trim()),
      ),
      parameter: m.parameterLabel,
      value: m.value,
      unit: m.unit,
      method: m.method,
      limit: m.limit
        ? {
            min: m.limit.min,
            max: m.limit.max,
            reference: m.limit.reference,
            definedBy: m.limit.definedBy?.name ?? null,
          }
        : null,
      outcome: m.outcome,
      correctiveActions: m.correctiveActions.map((c) => ({
        description: c.description,
        responsible: c.responsible?.name ?? null,
        dueOn: c.dueOn,
        status: c.status,
        overdue: c.overdue,
        resolution: c.resolution,
        resolvedAt: c.resolvedAt,
      })),
    })),
    attachments: a.attachments.map((anexo) => ({
      kind: anexo.kind,
      fileName: anexo.fileName,
      caption: anexo.caption,
    })),
    summary: {
      measurements: a.measurements.length,
      within: a.measurements.filter((m) => m.outcome === 'WITHIN').length,
      outside: a.measurements.filter((m) => m.outcome === 'OUTSIDE').length,
      noReference: a.measurements.filter((m) => m.outcome === 'NO_REFERENCE')
        .length,
      openActions: acoes.filter((c) => c.status === 'OPEN').length,
      outsideWithoutAction: a.measurements.filter((m) => m.requiresAction)
        .length,
    },
  };
}

const arredondar = (valor: number) => Math.round(valor * 100) / 100;

/** Soma só quando todos têm o dado: soma parcial seria número inventado. */
function somaCompleta(valores: readonly (number | undefined)[]) {
  if (!valores.length || valores.some((v) => v === undefined)) return null;
  return arredondar(valores.reduce<number>((t, v) => t + (v ?? 0), 0));
}

/**
 * As respostas iniciais do formulário. Só para campos que a versão do template
 * tem; campo que não existe nela é ignorado.
 */
export function reportResponses(
  source: AirQualityReportSource,
  sections: readonly ReportTemplateSection[],
): ReportResponse[] {
  const campos = new Map<
    string,
    { sectionId: string; field: ReportTemplateField }
  >();
  for (const section of sections)
    for (const field of section.fields)
      campos.set(field.id, { sectionId: section.id, field });

  const respostas: ReportResponse[] = [];
  const responder = (
    fieldId: string,
    value: string | number | null | undefined,
    notes: string | null = null,
  ) => {
    const alvo = campos.get(fieldId);
    if (!alvo || value === null || value === undefined || value === '') return;
    respostas.push({
      sectionId: alvo.sectionId,
      fieldId,
      value,
      valueType: alvo.field.type,
      unit: alvo.field.unit ?? null,
      notes,
    });
  };

  const a = source.assessment;
  responder('cliente', source.customer.name);
  responder('documento', source.customer.document);
  responder('endereco', source.address);
  responder('data', localDate(a.collectedAt, source.timezone));

  const idsMedidos = [...new Set(a.measurements.map((m) => m.environmentId))];
  const ambientes = idsMedidos.map(
    (id) =>
      source.environments.find((e) => e.id === id) ?? {
        id,
        name:
          a.measurements.find((m) => m.environmentId === id)?.environmentName ??
          '',
      },
  );
  responder('local', ambientes.map((e) => e.name).join(', '));
  responder('area', somaCompleta(ambientes.map((e) => e.areaM2)));
  responder(
    'ocupacao',
    somaCompleta(
      ambientes.map((e) =>
        e.fixedOccupants === undefined && e.floatingOccupants === undefined
          ? undefined
          : (e.fixedOccupants ?? 0) + (e.floatingOccupants ?? 0),
      ),
    ),
  );
  responder(
    'equipamento_medicao',
    [...new Set(a.measurements.map((m) => m.method.trim()))]
      .filter(Boolean)
      .join('; '),
  );

  const porCampo = new Map<string, number[]>();
  for (const m of a.measurements) {
    const fieldId = CAMPO_DO_PARAMETRO[m.parameter];
    const alvo = fieldId ? campos.get(fieldId) : undefined;
    if (!fieldId || !alvo) continue;
    if (m.samplingPoint && AMOSTRA_EXTERNA.test(m.samplingPoint)) continue;
    /* Unidade diferente da do campo não entra: média de ppm com mg/m³ não existe. */
    if (alvo.field.unit && m.unit !== alvo.field.unit) continue;
    porCampo.set(fieldId, [...(porCampo.get(fieldId) ?? []), m.value]);
  }
  for (const [fieldId, valores] of porCampo) {
    const media = arredondar(
      valores.reduce((t, v) => t + v, 0) / valores.length,
    );
    responder(
      fieldId,
      media,
      valores.length > 1
        ? `Média de ${valores.length} medições. Os valores por ambiente e ponto estão na tabela do laudo.`
        : null,
    );
  }
  return respostas;
}

/** Campos escritos pelo RT: levados quando o laudo é refeito. */
export const OPINION_FIELDS = ['parecer', 'recomendacoes'] as const;

/** Aprovado ou emitido: o laudo não é mais refeito nem reaprovado. */
export const REPORT_LOCKED_STATUSES: ReadonlySet<string> = new Set([
  'APPROVED',
  'COMPLETED',
  'ARCHIVED',
]);

/** O laudo foi preparado no modelo atual (v2)? */
export function isCurrentReport(snapshotMetadata: unknown): boolean {
  if (!snapshotMetadata || typeof snapshotMetadata !== 'object') return false;
  const fatos = (snapshotMetadata as { pmocAirQuality?: { version?: unknown } })
    .pmocAirQuality;
  return (
    typeof fatos?.version === 'number' &&
    fatos.version >= AIR_QUALITY_REPORT_VERSION
  );
}
