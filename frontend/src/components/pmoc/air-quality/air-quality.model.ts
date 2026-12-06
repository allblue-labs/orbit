/**
 * Regras de tela da qualidade do ar interior.
 *
 * Nada aqui decide se um valor está bom: o resultado vem do servidor, que só
 * compara com um limite declarado pelo responsável técnico do plano. A tela
 * converte o que a pessoa digitou e diz, em palavras, o que o servidor achou.
 */
import type {
  CreatePmocAirQualityAssessmentInput,
  PmocAirQualityAssessmentReadModel,
  PmocAirQualityLimitInput,
  PmocAirQualityOutcome,
  PmocAirQualityParameter,
} from "@/types/contracts/modules/pmoc/pmoc-air-quality.read-models";
import type { PmocTone } from "@/registry";

/**
 * Parâmetros que a tela oferece, com as unidades e os métodos mais comuns em
 * laudos. A primeira unidade é a sugerida; o método escolhido vai como texto
 * para o servidor, e "Outro método" abre o campo livre.
 */
export const PARAMETERS: readonly {
  value: PmocAirQualityParameter;
  label: string;
  unit: string;
  units: readonly string[];
  methods: readonly string[];
}[] = [
  {
    value: "CO2",
    label: "Dióxido de carbono (CO₂)",
    unit: "ppm",
    units: ["ppm", "mg/m³"],
    methods: ["Leitura direta com sensor infravermelho (NDIR)"],
  },
  {
    value: "TEMPERATURE",
    label: "Temperatura de bulbo seco",
    unit: "°C",
    units: ["°C"],
    methods: ["Leitura direta com termo-higrômetro"],
  },
  {
    value: "RELATIVE_HUMIDITY",
    label: "Umidade relativa",
    unit: "%",
    units: ["%"],
    methods: ["Leitura direta com termo-higrômetro"],
  },
  {
    value: "AIR_VELOCITY",
    label: "Velocidade do ar",
    unit: "m/s",
    units: ["m/s"],
    methods: [
      "Leitura direta com anemômetro de fio quente",
      "Leitura direta com anemômetro de hélice",
    ],
  },
  {
    value: "FUNGI",
    label: "Fungos",
    unit: "UFC/m³",
    units: ["UFC/m³"],
    methods: [
      "Amostrador de ar por impactação em placa, análise em laboratório",
    ],
  },
  {
    value: "FUNGI_INDOOR_OUTDOOR_RATIO",
    label: "Relação interior/exterior de fungos",
    unit: "I/E",
    units: ["I/E"],
    methods: ["Calculada a partir das coletas interna e externa de fungos"],
  },
  {
    value: "TOTAL_PARTICULATE",
    label: "Aerodispersoides totais",
    unit: "µg/m³",
    units: ["µg/m³", "mg/m³"],
    methods: [
      "Gravimetria: coleta em filtro, pesagem em laboratório",
      "Leitura direta com contador óptico de partículas",
    ],
  },
  {
    value: "PM10",
    label: "Material particulado MP10",
    unit: "µg/m³",
    units: ["µg/m³", "mg/m³"],
    methods: [
      "Gravimetria: coleta em filtro, pesagem em laboratório",
      "Leitura direta com contador óptico de partículas",
    ],
  },
  {
    value: "PM2_5",
    label: "Material particulado MP2,5",
    unit: "µg/m³",
    units: ["µg/m³", "mg/m³"],
    methods: [
      "Gravimetria: coleta em filtro, pesagem em laboratório",
      "Leitura direta com contador óptico de partículas",
    ],
  },
  {
    value: "OTHER",
    label: "Outro parâmetro",
    unit: "",
    units: [],
    methods: [],
  },
];

/** Os métodos prontos de um parâmetro (vazio para "Outro parâmetro"). */
export const methodsOf = (parameter: PmocAirQualityParameter) =>
  PARAMETERS.find((p) => p.value === parameter)?.methods ?? [];

/** As unidades de um parâmetro, incluindo a já gravada se for diferente. */
export function unitsOf(parameter: PmocAirQualityParameter, current: string) {
  const units = PARAMETERS.find((p) => p.value === parameter)?.units ?? [];
  return current && !units.includes(current) ? [...units, current] : units;
}

export const OUTCOME: Readonly<
  Record<
    PmocAirQualityOutcome,
    { label: string; tone: PmocTone; description: string }
  >
> = {
  WITHIN: {
    label: "Dentro da referência",
    tone: "success",
    description: "Dentro do limite declarado pelo responsável técnico.",
  },
  OUTSIDE: {
    label: "Fora da referência",
    tone: "critical",
    description: "Fora do limite declarado pelo responsável técnico.",
  },
  NO_REFERENCE: {
    label: "Sem referência",
    tone: "neutral",
    description:
      "O responsável técnico ainda não declarou o limite desta medição.",
  },
};

/**
 * Número digitado em português. Devolve `null` quando não é um número que o
 * servidor aceitaria (até quatro casas decimais).
 *
 * - com vírgula, ela é a decimal e os pontos são milhar: `1.180,5` → 1180,5;
 * - sem vírgula, pontos em grupos de três são milhar: `1.180` → 1180;
 * - qualquer outro ponto é decimal: `52.5` → 52,5, `0.125` → 0,125.
 *
 * A tela mostra como leu o valor (`formatMeasured`) para tirar a dúvida.
 */
export function parseDecimal(raw: string): number | null {
  const texto = raw.trim().replace(/\s/g, "");
  if (!texto) return null;
  let normalizado = texto;
  if (texto.includes(",")) {
    if (!/^-?\d{1,3}(\.\d{3})*,\d+$|^-?\d+,\d+$/.test(texto)) return null;
    normalizado = texto.replace(/\./g, "").replace(",", ".");
  } else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(texto)) {
    normalizado = texto.replace(/\./g, "");
  }
  if (!/^-?\d+(\.\d{1,4})?$/.test(normalizado)) return null;
  const valor = Number(normalizado);
  return Number.isFinite(valor) ? valor : null;
}

export interface LimitDraft {
  min: string;
  max: string;
  reference: string;
}

export const EMPTY_LIMIT: LimitDraft = { min: "", max: "", reference: "" };

/**
 * Converte o limite digitado. `undefined` quando nada foi preenchido; um texto
 * quando está incompleto ou incoerente — e o texto é a mensagem para a tela.
 */
export function limitFromDraft(
  draft: LimitDraft,
): PmocAirQualityLimitInput | undefined | string {
  const vazio =
    !draft.min.trim() && !draft.max.trim() && !draft.reference.trim();
  if (vazio) return undefined;
  const min = draft.min.trim() ? parseDecimal(draft.min) : undefined;
  const max = draft.max.trim() ? parseDecimal(draft.max) : undefined;
  if (min === null || max === null)
    return "Use números com até quatro casas decimais no limite.";
  if (min === undefined && max === undefined)
    return "Informe o mínimo, o máximo ou os dois.";
  if (min !== undefined && max !== undefined && min > max)
    return "O mínimo não pode ser maior que o máximo.";
  if (draft.reference.trim().length < 3)
    return "Informe a referência técnica do limite (norma, edição e item).";
  return {
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
    reference: draft.reference.trim(),
  };
}

export interface MeasurementDraft {
  key: string;
  environmentId: string;
  samplingPoint: string;
  /** A pessoa escolheu "Outro ponto" e descreve no campo livre. */
  samplingPointOther?: boolean;
  parameter: PmocAirQualityParameter;
  parameterLabel: string;
  value: string;
  unit: string;
  method: string;
  /** A pessoa escolheu "Outro método" e descreve no campo livre. */
  methodOther?: boolean;
  limit: LimitDraft;
}

export function emptyMeasurement(
  key: string,
  environmentId = "",
): MeasurementDraft {
  return {
    key,
    environmentId,
    samplingPoint: "",
    parameter: "CO2",
    parameterLabel: "",
    value: "",
    unit: "ppm",
    method: "",
    limit: { ...EMPTY_LIMIT },
  };
}

export interface AssessmentDraft {
  /** `datetime-local`, no fuso da tela. */
  collectedAt: string;
  /**
   * `ME`: quem está na tela; `MEMBER`: outra pessoa da equipe
   * (`collectorUserId`); `THIRD_PARTY`: alguém de fora, pelo nome.
   */
  collector: "ME" | "MEMBER" | "THIRD_PARTY";
  collectorUserId?: string;
  collectorName: string;
  laboratoryName: string;
  laboratoryAccreditation: string;
  reportNumber: string;
  referenceStandard: string;
  /**
   * Há laudo de laboratório. Desligado, laboratório, acreditação, número e
   * referência do laudo não seguem (mesmo se digitados antes).
   */
  hasLabReport?: boolean;
  notes: string;
  measurements: MeasurementDraft[];
}

const opcional = (texto: string) => texto.trim() || undefined;

/**
 * O payload do registro, ou a lista do que falta. `canDefineLimits` vem do
 * servidor: quem não é RT nem vê os campos de limite, e eles não seguem.
 */
export function assessmentPayload(
  draft: AssessmentDraft,
  context: { userId: string | null; canDefineLimits: boolean },
): { payload: CreatePmocAirQualityAssessmentInput } | { problems: string[] } {
  const problems: string[] = [];
  const instante = new Date(draft.collectedAt);
  if (!draft.collectedAt || Number.isNaN(instante.getTime()))
    problems.push("Informe a data e a hora da coleta.");
  else if (instante.getTime() > Date.now() + 5 * 60_000)
    problems.push("A data da coleta não pode estar no futuro.");
  if (draft.collector === "THIRD_PARTY" && !draft.collectorName.trim())
    problems.push("Informe quem fez a coleta.");
  if (draft.collector === "ME" && !context.userId)
    problems.push("Sessão sem usuário: informe o nome de quem coletou.");
  if (draft.collector === "MEMBER" && !draft.collectorUserId)
    problems.push("Escolha quem da equipe fez a coleta.");
  if (!draft.measurements.length) problems.push("Inclua ao menos uma medição.");

  const measurements = draft.measurements.flatMap((m, index) => {
    const linha = `Medição ${index + 1}`;
    const value = parseDecimal(m.value);
    const erros: string[] = [];
    if (!m.environmentId) erros.push(`${linha}: escolha o ambiente.`);
    if (value === null)
      erros.push(`${linha}: informe o valor com até quatro casas decimais.`);
    if (!m.unit.trim()) erros.push(`${linha}: informe a unidade.`);
    if (m.method.trim().length < 3)
      erros.push(
        m.methodOther
          ? `${linha}: descreva o método de coleta ou análise.`
          : `${linha}: escolha o método de coleta ou análise.`,
      );
    if (m.parameter === "OTHER" && !m.parameterLabel.trim())
      erros.push(`${linha}: informe o nome do parâmetro.`);
    const limit = context.canDefineLimits ? limitFromDraft(m.limit) : undefined;
    if (typeof limit === "string") erros.push(`${linha}: ${limit}`);
    problems.push(...erros);
    if (erros.length || value === null) return [];
    return [
      {
        environmentId: m.environmentId,
        samplingPoint: opcional(m.samplingPoint),
        parameter: m.parameter,
        parameterLabel: opcional(m.parameterLabel),
        value,
        unit: m.unit.trim(),
        method: m.method.trim(),
        ...(limit && typeof limit !== "string" ? { limit } : {}),
      },
    ];
  });

  if (problems.length) return { problems };
  return {
    payload: {
      collectedAt: instante.toISOString(),
      ...(draft.collector === "ME" && context.userId
        ? { collectorUserId: context.userId }
        : draft.collector === "MEMBER" && draft.collectorUserId
          ? { collectorUserId: draft.collectorUserId }
          : { collectorName: draft.collectorName.trim() }),
      ...(draft.hasLabReport !== false
        ? {
            laboratoryName: opcional(draft.laboratoryName),
            laboratoryAccreditation: opcional(draft.laboratoryAccreditation),
            reportNumber: opcional(draft.reportNumber),
            referenceStandard: opcional(draft.referenceStandard),
          }
        : {}),
      notes: opcional(draft.notes),
      measurements,
    },
  };
}

/** "1.180 ppm", "52,5 %": o número no formato da tela, com a unidade do laudo. */
export function formatMeasured(value: number, unit: string): string {
  const numero = value.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
  return unit ? `${numero} ${unit}` : numero;
}

/** "≤ 1.000 ppm", "40 – 65 %", "≥ 10 °C". */
export function formatLimit(
  limit: { min: number | null; max: number | null },
  unit: string,
): string {
  const n = (v: number) =>
    v.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
  const sufixo = unit ? ` ${unit}` : "";
  if (limit.min !== null && limit.max !== null)
    return `${n(limit.min)} – ${n(limit.max)}${sufixo}`;
  if (limit.max !== null) return `≤ ${n(limit.max)}${sufixo}`;
  if (limit.min !== null) return `≥ ${n(limit.min)}${sufixo}`;
  return "—";
}

/**
 * Onde, dentro do ambiente, a amostra foi tomada. "Ar externo" é a amostra de
 * fora que serve de comparação (relação interior/exterior de fungos).
 */
export const SAMPLING_POINTS = [
  "Centro do ambiente",
  "Perto da saída de ar do aparelho",
  "Perto do retorno de ar",
  "Ar externo (amostra de comparação)",
] as const;

export interface LaboratorySuggestion {
  name: string;
  accreditation: string | null;
  referenceStandard: string | null;
  /** Número do laudo mais recente desse laboratório no plano. */
  lastReportNumber: string | null;
}

/**
 * Laboratórios já usados neste plano, do mais recente para o mais antigo, com
 * o que veio no último laudo de cada um. Anuladas não contam: um laudo anulado
 * pode ter sido justamente o de dados errados.
 */
export function laboratorySuggestions(
  assessments: readonly PmocAirQualityAssessmentReadModel[],
): LaboratorySuggestion[] {
  const porNome = new Map<string, LaboratorySuggestion>();
  const ordenadas = [...assessments]
    .filter((a) => a.status !== "VOIDED" && a.laboratoryName?.trim())
    .sort((a, b) => b.collectedAt.localeCompare(a.collectedAt));
  for (const a of ordenadas) {
    const name = a.laboratoryName!.trim();
    const chave = name.toLocaleLowerCase("pt-BR");
    if (porNome.has(chave)) continue;
    porNome.set(chave, {
      name,
      accreditation: a.laboratoryAccreditation,
      referenceStandard: a.referenceStandard,
      lastReportNumber: a.reportNumber,
    });
  }
  return [...porNome.values()];
}

/** A sugestão cujo nome é o digitado (sem diferença de maiúsculas). */
export function findLaboratory(
  suggestions: readonly LaboratorySuggestion[],
  name: string,
): LaboratorySuggestion | undefined {
  const chave = name.trim().toLocaleLowerCase("pt-BR");
  return chave
    ? suggestions.find((s) => s.name.toLocaleLowerCase("pt-BR") === chave)
    : undefined;
}

/** Referências de limite já declaradas no plano, sem repetição. */
export function limitReferenceSuggestions(
  assessments: readonly PmocAirQualityAssessmentReadModel[],
): string[] {
  return [
    ...new Set(
      assessments.flatMap((a) =>
        a.measurements.flatMap((m) =>
          m.limit?.reference ? [m.limit.reference] : [],
        ),
      ),
    ),
  ];
}

/* ------------------------------------------------------------------ */
/* Laudo                                                               */
/* ------------------------------------------------------------------ */

/**
 * Em que ponto está o laudo da avaliação — o que o botão do cartão mostra.
 *
 * ```text
 * sem laudo → preparado (parecer) → aprovado pelo RT → PDF emitido
 *                 └ modelo anterior: precisa ser atualizado
 * ```
 *
 * A etapa vem de dois estados do servidor: o da execução (`status`) e o do
 * arquivo (`renderStatus`). Aprovado não é emitido: o PDF ainda é gerado.
 */
export type ReportStage =
  | "none"
  | "outdated"
  | "draft"
  | "approved"
  | "rendering"
  | "failed"
  | "issued";

export function reportStage(
  report: PmocAirQualityAssessmentReadModel["report"],
  renderStatus?: string | null,
): ReportStage {
  if (!report) return "none";
  const arquivo = renderStatus ?? report.renderStatus;
  const aprovado =
    report.status === "APPROVED" || report.status === "COMPLETED";
  if (!aprovado) return report.outdated ? "outdated" : "draft";
  if (arquivo === "READY") return "issued";
  if (arquivo === "PENDING" || arquivo === "RENDERING") return "rendering";
  if (arquivo === "FAILED") return "failed";
  return "approved";
}

export const REPORT_STAGE: Readonly<
  Record<ReportStage, { label: string; tone: PmocTone }>
> = {
  none: { label: "Sem laudo", tone: "neutral" },
  outdated: { label: "Laudo a atualizar", tone: "warning" },
  draft: { label: "Laudo em preparo", tone: "info" },
  approved: { label: "Aprovado pelo RT", tone: "info" },
  rendering: { label: "Gerando PDF", tone: "info" },
  failed: { label: "Falha ao gerar PDF", tone: "critical" },
  issued: { label: "Laudo emitido", tone: "success" },
};
