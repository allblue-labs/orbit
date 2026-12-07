/**
 * Relatório de Análise da Qualidade do Ar.
 *
 * ## Medido, unidade — e a referência de quem assina
 *
 * A tabela traz o que foi medido e a unidade. Não traz valor de referência nem
 * "situação": a versão anterior comparava com os limites da Resolução Anvisa
 * RE nº 9/2003, revogada pela RDC nº 886/2024. A referência técnica aplicável
 * depende do ambiente e da norma que o responsável técnico adota, e é ele quem
 * a declara no parecer. Ver `air-quality-parameters.ts`.
 *
 * Documentos já emitidos não mudam: o PDF emitido é imutável.
 */
import {
  definitionCard,
  groupLabel,
  noteBlock,
  sectionTitle,
  statementBlock,
  table,
  type DefinitionItem,
  type TableColumn,
} from '../kit/blocks';
import { photoGrid, signatureBlock } from '../kit/media-blocks';
import type { DocumentContext } from '../kit/document-context';
import type { DocumentTheme } from '../kit/theme';
import type { RenderFieldInput, RenderInput } from '../../artifact-renderer';
import { answerText } from './answer-text';
import {
  AIR_QUALITY_PARAMETERS,
  AIR_QUALITY_REFERENCE_NOTE,
  type AirQualityParameter,
} from './air-quality-parameters';
import { roleLabel } from './labels';

type Doc = PDFKit.PDFDocument;

const COLUNAS_DOS_PARAMETROS: readonly TableColumn[] = [
  { header: 'Parâmetro', weight: 4 },
  { header: 'Medido', weight: 2, align: 'right' },
  { header: 'Unidade', weight: 2 },
];

const CAMPOS_PROPRIOS = new Set([
  'local',
  'area',
  'ocupacao',
  'equipamento_medicao',
  'parecer',
  'recomendacoes',
  'cliente',
  'documento',
  'endereco',
  'contato',
  'data',
  ...AIR_QUALITY_PARAMETERS.map((parametro) => parametro.field),
]);

export function composeAirQuality(
  document: Doc,
  input: RenderInput,
  context: DocumentContext,
  theme: DocumentTheme,
): void {
  const leituras = medicoes(input);
  const pmoc = avaliacaoDoPmoc(input);

  identificacao(document, input, context, theme, pmoc);
  ambiente(document, input, context, theme, pmoc);
  if (pmoc) {
    coletaDoPmoc(document, pmoc, theme);
    resultadoDoPmoc(document, pmoc, theme);
    ambientesDoPmoc(document, pmoc, theme);
    medicoesDoPmoc(document, pmoc, theme);
    metodosDoPmoc(document, pmoc, theme);
    referenciasDoPmoc(document, pmoc, theme);
    naoConformidadesDoPmoc(document, pmoc, theme);
    anexosDoPmoc(document, pmoc, theme);
  } else {
    resumo(document, leituras, theme);
    parametros(document, leituras, theme);
  }
  parecer(document, input, theme);
  recomendacoes(document, input, theme);
  respostasLivres(document, input, theme);
  evidencias(document, input, theme);
  responsabilidadeTecnica(document, input, theme);
  fundamentoLegal(document, leituras.length > 0 || Boolean(pmoc), theme);
}

function identificacao(
  document: Doc,
  input: RenderInput,
  context: DocumentContext,
  theme: DocumentTheme,
  pmoc: AvaliacaoDoPmoc | undefined,
): void {
  const responsavel = responsavelTecnico(input);

  const itens: DefinitionItem[] = [
    { label: 'Número', value: input.execution.code },
    { label: 'Situação', value: situacao(input.execution.status) },
    {
      label: pmoc ? 'Data da coleta' : 'Data da medição',
      value: pmoc
        ? formatDateTime(pmoc.collectedAt, pmoc.timezone)
        : context.operation?.completedAt,
    },
    {
      label: 'Plano PMOC',
      value: pmoc ? `${pmoc.plan.code} — ${pmoc.plan.name}` : undefined,
      full: true,
    },
    { label: 'Atendimento relacionado', value: context.operation?.code },
    /* Assinado, vale quem assinou; antes, o RT do plano como estava ao
       preparar o laudo — nome, registro e ART/TRT já aparecem no rascunho. */
    {
      label: 'Responsável técnico',
      value:
        responsavel?.signerName ??
        pmoc?.technicalResponsible?.name ??
        (pmoc ? 'Aguardando aprovação' : undefined),
    },
    {
      label: 'Registro profissional',
      value: responsavel
        ? responsavel.professionalCredential
        : (pmoc?.technicalResponsible?.credential ?? undefined),
    },
    {
      label: 'Documento de responsabilidade',
      value: pmoc?.technicalResponsible?.responsibilityRecord
        ? `${pmoc.technicalResponsible.responsibilityRecord.type} nº ${pmoc.technicalResponsible.responsibilityRecord.number}`
        : undefined,
    },
  ];

  sectionTitle(document, 'Identificação do relatório', theme);
  definitionCard(document, itens, theme);
}

function ambiente(
  document: Doc,
  input: RenderInput,
  context: DocumentContext,
  theme: DocumentTheme,
  pmoc?: AvaliacaoDoPmoc,
): void {
  const cliente = context.customer;

  const itens: DefinitionItem[] = [
    { label: 'Contratante', value: cliente?.name },
    { label: 'Documento', value: cliente?.document },
    { label: 'Ambiente avaliado', value: valorDoCampo(input, 'local') },
    { label: 'Área', value: comUnidade(input, 'area') },
    { label: 'Ocupação média', value: comUnidade(input, 'ocupacao') },
    {
      label: 'Equipamento de medição',
      value: valorDoCampo(input, 'equipamento_medicao'),
    },
    {
      label: 'Endereço',
      value: cliente?.address ?? valorDoCampo(input, 'endereco'),
      full: true,
    },
  ];
  if (!itens.some((item) => item.value)) return;

  /* No laudo do PMOC os ambientes têm tabela própria: aqui fica o contratante. */
  sectionTitle(
    document,
    pmoc ? 'Contratante e local' : 'Ambiente avaliado',
    theme,
  );
  definitionCard(document, itens, theme);
}

/**
 * O que foi medido, antes da tabela — e o aviso de que a avaliação é do RT.
 *
 * O relatório não diz se um valor está bom ou ruim: sem a referência que o
 * responsável técnico adotou, qualquer veredito seria do gerador de PDF, não
 * de quem assina.
 */
function resumo(
  document: Doc,
  leituras: readonly Leitura[],
  theme: DocumentTheme,
): void {
  if (leituras.length === 0) return;
  const medidos = leituras.filter((leitura) => leitura.medido !== undefined);
  const texto =
    `${medidos.length} de ${leituras.length} parâmetros do formulário foram ` +
    'medidos. Este relatório não compara as medições com valores de ' +
    'referência: a avaliação dos resultados está no parecer do responsável ' +
    'técnico.';

  sectionTitle(document, 'Resultado da medição', theme);
  statementBlock(document, texto, theme);
}

function parametros(
  document: Doc,
  leituras: readonly Leitura[],
  theme: DocumentTheme,
): void {
  if (leituras.length === 0) return;

  sectionTitle(document, 'Parâmetros medidos', theme);
  table(
    document,
    COLUNAS_DOS_PARAMETROS,
    leituras.map((leitura) => [
      leitura.parameter.label,
      leitura.medido ?? 'Não medido',
      leitura.parameter.unit,
    ]),
    theme,
    { continuationLabel: '(continuação)' },
  );
}

/** O parecer é de quem assina, e sai como ele escreveu. */
function parecer(
  document: Doc,
  input: RenderInput,
  theme: DocumentTheme,
): void {
  const texto = valorDoCampo(input, 'parecer');
  if (!texto) return;
  sectionTitle(document, 'Parecer técnico', theme, { espacoMinimo: 140 });
  statementBlock(document, texto, theme);
}

function recomendacoes(
  document: Doc,
  input: RenderInput,
  theme: DocumentTheme,
): void {
  const texto = valorDoCampo(input, 'recomendacoes');
  if (!texto) return;
  sectionTitle(document, 'Recomendações', theme);
  noteBlock(document, texto, theme);
}

function respostasLivres(
  document: Doc,
  input: RenderInput,
  theme: DocumentTheme,
): void {
  const itens: DefinitionItem[] = [...input.sections]
    .sort((esquerda, direita) => esquerda.order - direita.order)
    .flatMap((secao) =>
      [...secao.fields]
        .filter((campo) => !campo.hidden && !CAMPOS_PROPRIOS.has(campo.id))
        .sort((esquerda, direita) => esquerda.order - direita.order)
        .map((campo) => {
          const texto = answerText(campo);
          return {
            label: campo.unit ? `${campo.label} (${campo.unit})` : campo.label,
            value: texto,
            full: texto.length > 60,
          };
        }),
    )
    .filter((item) => item.value);

  if (itens.length === 0) return;

  sectionTitle(document, 'Outras informações registradas', theme);
  definitionCard(document, itens, theme);
}

function evidencias(
  document: Doc,
  input: RenderInput,
  theme: DocumentTheme,
): void {
  const fotos = input.evidence ?? [];
  if (fotos.length === 0) return;
  sectionTitle(document, 'Registro fotográfico', theme, { espacoMinimo: 200 });
  photoGrid(
    document,
    fotos.map((item) => ({
      caption: item.caption,
      bytes: item.bytes,
      mimeType: item.mimeType,
      fileName: item.fileName,
    })),
    theme,
  );
}

function responsabilidadeTecnica(
  document: Doc,
  input: RenderInput,
  theme: DocumentTheme,
): void {
  if (input.signatures.length === 0) return;
  sectionTitle(document, 'Responsabilidade técnica', theme, {
    espacoMinimo: 130,
  });
  signatureBlock(
    document,
    [...input.signatures]
      .sort((esquerda, direita) => esquerda.order - direita.order)
      .map((assinatura) => ({
        label: assinatura.label,
        signerName: assinatura.signerName,
        roleLabel: roleLabel(assinatura.signerRole),
        credential: assinatura.professionalCredential,
        signedAtLabel: assinatura.signedAt
          ? formatDateTime(assinatura.signedAt)
          : undefined,
        image: assinatura.signatureImage,
        imageMimeType: assinatura.signatureImageMimeType,
        identityLines: assinatura.identityLines,
      })),
    theme,
  );
}

/**
 * De onde vem a referência — e de onde não vem.
 *
 * Sem esta nota, quem lê poderia supor que o Orbit avaliou os valores contra
 * alguma norma. Ela diz que a referência é a do responsável técnico e que a
 * RE nº 9/2003, revogada, não é usada.
 */
function fundamentoLegal(
  document: Doc,
  houveMedicao: boolean,
  theme: DocumentTheme,
): void {
  if (!houveMedicao) return;
  noteBlock(document, AIR_QUALITY_REFERENCE_NOTE, theme, {
    title: 'Referência técnica',
  });
}

/* ------------------------------------------------------------------ */
/* Laudo emitido a partir de uma avaliação do PMOC                     */
/* ------------------------------------------------------------------ */

/**
 * As medições da avaliação, como foram registradas no PMOC — congeladas nos
 * metadados do snapshot quando o laudo nasceu (`pmocAirQuality`).
 *
 * Com elas, a tabela traz cada medição (ambiente, ponto, método) no lugar do
 * valor único por parâmetro do formulário, que numa avaliação com vários
 * ambientes é só uma média.
 */
interface AcaoDoPmoc {
  readonly description: string;
  readonly responsible: string | null;
  readonly dueOn: string | null;
  readonly status: string;
  readonly overdue: boolean;
  readonly resolution: string | null;
  readonly resolvedAt: string | null;
}

interface MedicaoDoPmoc {
  readonly environment: string;
  readonly samplingPoint: string | null;
  readonly outdoor: boolean;
  readonly parameter: string;
  readonly value: number;
  readonly unit: string;
  readonly method: string;
  readonly limit: {
    readonly min: number | null;
    readonly max: number | null;
    readonly reference: string;
    readonly definedBy: string | null;
  } | null;
  readonly outcome: string;
  readonly correctiveActions: readonly AcaoDoPmoc[];
}

interface AvaliacaoDoPmoc {
  readonly plan: { readonly code: string; readonly name: string };
  readonly collectedAt: string;
  readonly timezone: string;
  readonly collectorName: string;
  readonly laboratory: {
    readonly name: string;
    readonly accreditation: string | null;
  } | null;
  readonly reportNumber: string | null;
  readonly referenceStandard: string | null;
  readonly notes: string | null;
  readonly technicalResponsible: {
    readonly name: string;
    readonly credential: string | null;
    readonly responsibilityRecord: {
      readonly type: string;
      readonly number: string;
    } | null;
  } | null;
  readonly environments: readonly {
    readonly name: string;
    readonly areaM2: number | null;
    readonly fixedOccupants: number | null;
    readonly floatingOccupants: number | null;
    readonly samplingPoints: readonly string[];
  }[];
  readonly measurements: readonly MedicaoDoPmoc[];
  readonly attachments: readonly {
    readonly kind: string;
    readonly fileName: string;
    readonly caption: string | null;
  }[];
}

const AMOSTRA_EXTERNA = /^ar externo/i;

/**
 * Lê os fatos congelados no snapshot. Os laudos preparados antes da versão 2
 * não têm ambientes, ações nem anexos: saem com o que têm.
 */
function avaliacaoDoPmoc(input: RenderInput): AvaliacaoDoPmoc | undefined {
  const bruto = input.metadata.pmocAirQuality;
  if (!bruto || typeof bruto !== 'object') return undefined;
  const dados = bruto as Partial<
    Omit<AvaliacaoDoPmoc, 'measurements'> & {
      measurements: Partial<MedicaoDoPmoc>[];
    }
  >;
  if (!Array.isArray(dados.measurements) || !dados.plan || !dados.collectedAt)
    return undefined;
  return {
    plan: dados.plan,
    collectedAt: dados.collectedAt,
    timezone: dados.timezone || 'America/Recife',
    collectorName: dados.collectorName ?? '',
    laboratory: dados.laboratory ?? null,
    reportNumber: dados.reportNumber ?? null,
    referenceStandard: dados.referenceStandard ?? null,
    notes: dados.notes ?? null,
    technicalResponsible:
      dados.technicalResponsible &&
      typeof dados.technicalResponsible.name === 'string'
        ? {
            name: dados.technicalResponsible.name,
            credential: dados.technicalResponsible.credential ?? null,
            responsibilityRecord:
              dados.technicalResponsible.responsibilityRecord ?? null,
          }
        : null,
    environments: Array.isArray(dados.environments) ? dados.environments : [],
    measurements: dados.measurements.map((m) => ({
      environment: m.environment ?? '',
      samplingPoint: m.samplingPoint ?? null,
      outdoor:
        m.outdoor ??
        Boolean(
          m.samplingPoint && AMOSTRA_EXTERNA.test(m.samplingPoint.trim()),
        ),
      parameter: m.parameter ?? '',
      value: typeof m.value === 'number' ? m.value : Number(m.value),
      unit: m.unit ?? '',
      method: m.method ?? '',
      limit: m.limit
        ? {
            min: m.limit.min ?? null,
            max: m.limit.max ?? null,
            reference: m.limit.reference ?? '',
            definedBy: m.limit.definedBy ?? null,
          }
        : null,
      outcome: m.outcome ?? 'NO_REFERENCE',
      correctiveActions: Array.isArray(m.correctiveActions)
        ? m.correctiveActions
        : [],
    })),
    attachments: Array.isArray(dados.attachments) ? dados.attachments : [],
  };
}

function coletaDoPmoc(
  document: Doc,
  pmoc: AvaliacaoDoPmoc,
  theme: DocumentTheme,
): void {
  const itens: DefinitionItem[] = [
    { label: 'Coletado por', value: pmoc.collectorName },
    { label: 'Laboratório', value: pmoc.laboratory?.name },
    { label: 'Acreditação', value: pmoc.laboratory?.accreditation },
    { label: 'Laudo do laboratório nº', value: pmoc.reportNumber },
    {
      label: 'Norma seguida na coleta',
      value: pmoc.referenceStandard,
      full: true,
    },
    { label: 'Observações da coleta', value: pmoc.notes, full: true },
  ];
  sectionTitle(document, 'Coleta', theme);
  definitionCard(document, itens, theme);
}

/**
 * A fonte do PDF não tem os dígitos subscritos: "CO₂" saía "CO" e um vazio.
 * Na tabela, o índice vira dígito comum — "CO2", como se escreve em laudo.
 */
const SUBSCRITOS: Readonly<Record<string, string>> = {
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '₅': '5',
  '₆': '6',
  '₇': '7',
  '₈': '8',
  '₉': '9',
};
export function semSubscrito(texto: string): string {
  return texto.replace(/[₀-₉]/g, (c) => SUBSCRITOS[c] ?? c);
}

const RESULTADO: Readonly<Record<string, string>> = {
  WITHIN: 'Dentro',
  OUTSIDE: 'Fora',
  NO_REFERENCE: 'Sem limite',
};

const plural = (n: number, um: string, varios: string) =>
  `${n} ${n === 1 ? um : varios}`;

/** A faixa do limite, sem a referência: "18 a 26 °C", "até 1.000 ppm". */
function faixa(m: MedicaoDoPmoc): string {
  if (!m.limit) return '—';
  const n = (v: number) => formatarNumero(v);
  const texto =
    m.limit.min !== null && m.limit.max !== null
      ? `${n(m.limit.min)} a ${n(m.limit.max)}`
      : m.limit.max !== null
        ? `até ${n(m.limit.max)}`
        : m.limit.min !== null
          ? `a partir de ${n(m.limit.min)}`
          : '';
  return `${texto} ${m.unit}`.trim();
}

/** Mantido para quem lê a medição numa linha: faixa, resultado e referência. */
export function limiteDoRt(m: MedicaoDoPmoc): string {
  if (!m.limit) return 'Sem limite declarado';
  const resultado = RESULTADO[m.outcome];
  return [
    faixa(m),
    resultado && m.outcome !== 'NO_REFERENCE'
      ? `(${resultado.toLowerCase()})`
      : '',
    `— ${m.limit.reference}`,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * O resumo antes das tabelas: quantas medições, quantas fora do limite que o
 * RT declarou, e o que está aberto. Quem lê um laudo procura primeiro isto.
 */
function resultadoDoPmoc(
  document: Doc,
  pmoc: AvaliacaoDoPmoc,
  theme: DocumentTheme,
): void {
  const medicoes = pmoc.measurements;
  if (medicoes.length === 0) return;
  const ambientes = new Set(medicoes.map((m) => m.environment)).size;
  const dentro = medicoes.filter((m) => m.outcome === 'WITHIN').length;
  const fora = medicoes.filter((m) => m.outcome === 'OUTSIDE').length;
  const semLimite = medicoes.filter((m) => m.outcome === 'NO_REFERENCE').length;
  const acoes = medicoes.flatMap((m) => m.correctiveActions);
  const abertas = acoes.filter((a) => a.status === 'OPEN').length;
  const foraSemAcao = medicoes.filter(
    (m) => m.outcome === 'OUTSIDE' && m.correctiveActions.length === 0,
  ).length;

  const partes = [
    `${plural(medicoes.length, 'medição', 'medições')} em ${plural(ambientes, 'ambiente', 'ambientes')}.`,
  ];
  const comparadas = [
    dentro ? `${dentro} dentro do limite` : '',
    fora ? `${fora} fora do limite` : '',
    semLimite ? `${semLimite} sem limite declarado` : '',
  ].filter(Boolean);
  if (comparadas.length)
    partes.push(
      `Comparadas com os limites declarados pelo responsável técnico no PMOC: ${comparadas.join(', ')}.`,
    );
  if (fora)
    partes.push(
      abertas || foraSemAcao
        ? [
            abertas
              ? plural(
                  abertas,
                  'ação corretiva aberta',
                  'ações corretivas abertas',
                )
              : '',
            foraSemAcao
              ? `${plural(foraSemAcao, 'medição', 'medições')} fora do limite sem ação registrada`
              : '',
          ]
            .filter(Boolean)
            .join('; ') + '.'
        : 'Todas as ações corretivas registradas estão concluídas.',
    );
  partes.push(
    'A avaliação dos resultados está no parecer do responsável técnico.',
  );

  sectionTitle(document, 'Resultado da avaliação', theme);
  statementBlock(document, partes.join(' '), theme);
}

const COLUNAS_DOS_AMBIENTES: readonly TableColumn[] = [
  { header: 'Ambiente', weight: 4 },
  { header: 'Área', weight: 2, align: 'right' },
  { header: 'Ocupação', weight: 3.5 },
  { header: 'Pontos de coleta', weight: 4.5 },
];

/** "4 fixos · 30 flutuantes" — só o que o plano declarou. */
function ocupacao(fixos: number | null, flutuantes: number | null): string {
  const partes = [
    fixos !== null && fixos !== undefined
      ? `${formatarNumero(fixos)} ${fixos === 1 ? 'fixo' : 'fixos'}`
      : '',
    flutuantes !== null && flutuantes !== undefined
      ? `${formatarNumero(flutuantes)} ${flutuantes === 1 ? 'flutuante' : 'flutuantes'}`
      : '',
  ].filter(Boolean);
  return partes.length ? partes.join(' · ') : '—';
}

function ambientesDoPmoc(
  document: Doc,
  pmoc: AvaliacaoDoPmoc,
  theme: DocumentTheme,
): void {
  if (pmoc.environments.length === 0) return;
  sectionTitle(document, 'Ambientes avaliados', theme);
  table(
    document,
    COLUNAS_DOS_AMBIENTES,
    pmoc.environments.map((e) => [
      e.name,
      e.areaM2 === null || e.areaM2 === undefined
        ? '—'
        : `${formatarNumero(e.areaM2)} m²`,
      ocupacao(e.fixedOccupants, e.floatingOccupants),
      e.samplingPoints.length ? e.samplingPoints.join(', ') : '—',
    ]),
    theme,
    { continuationLabel: '(continuação)' },
  );
}

const COLUNAS_DAS_MEDICOES: readonly TableColumn[] = [
  { header: 'Ponto de coleta', weight: 3 },
  { header: 'Parâmetro', weight: 4 },
  { header: 'Medido', weight: 2.4, align: 'right' },
  { header: 'Limite do RT', weight: 2.8 },
  { header: 'Resultado', weight: 1.8 },
];

/**
 * Cada medição como foi registrada, agrupada por ambiente. O limite é o que o
 * responsável técnico declarou no PMOC; a referência dele vem na seção
 * seguinte, uma vez por limite, e não repetida em cada linha.
 */
function medicoesDoPmoc(
  document: Doc,
  pmoc: AvaliacaoDoPmoc,
  theme: DocumentTheme,
): void {
  if (pmoc.measurements.length === 0) return;
  sectionTitle(document, 'Medições', theme);
  const ambientes = [...new Set(pmoc.measurements.map((m) => m.environment))];
  for (const ambiente of ambientes) {
    groupLabel(document, ambiente, theme);
    table(
      document,
      COLUNAS_DAS_MEDICOES,
      pmoc.measurements
        .filter((m) => m.environment === ambiente)
        .map((m) =>
          [
            m.outdoor
              ? `${m.samplingPoint ?? 'Ar externo'} (referência externa)`
              : (m.samplingPoint ?? '—'),
            m.parameter,
            `${formatarNumero(m.value)} ${m.unit}`.trim(),
            faixa(m),
            RESULTADO[m.outcome] ?? m.outcome,
          ].map(semSubscrito),
        ),
      theme,
      { continuationLabel: `${ambiente} (continuação)` },
    );
  }
}

/** Método e equipamento por parâmetro — uma vez, não em cada linha. */
function metodosDoPmoc(
  document: Doc,
  pmoc: AvaliacaoDoPmoc,
  theme: DocumentTheme,
): void {
  const porParametro = new Map<string, Set<string>>();
  for (const m of pmoc.measurements) {
    if (!m.method.trim()) continue;
    const lista = porParametro.get(m.parameter) ?? new Set<string>();
    lista.add(m.method.trim());
    porParametro.set(m.parameter, lista);
  }
  if (porParametro.size === 0) return;
  sectionTitle(document, 'Métodos e equipamentos', theme);
  definitionCard(
    document,
    [...porParametro].map(([parametro, metodos]) => ({
      label: semSubscrito(parametro),
      value: [...metodos].join('; '),
      full: true,
    })),
    theme,
  );
}

const COLUNAS_DAS_REFERENCIAS: readonly TableColumn[] = [
  { header: 'Parâmetro', weight: 3.5 },
  { header: 'Limite', weight: 2.5 },
  { header: 'Referência técnica', weight: 5 },
  { header: 'Declarado por', weight: 2.5 },
];

/** Os limites usados na comparação e a referência de cada um, como o RT os declarou. */
function referenciasDoPmoc(
  document: Doc,
  pmoc: AvaliacaoDoPmoc,
  theme: DocumentTheme,
): void {
  const vistos = new Set<string>();
  const linhas: string[][] = [];
  for (const m of pmoc.measurements) {
    if (!m.limit) continue;
    const linha = [
      m.parameter,
      faixa(m),
      m.limit.reference,
      m.limit.definedBy ?? '—',
    ];
    const chave = linha.join('|');
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    linhas.push(linha.map(semSubscrito));
  }
  if (linhas.length === 0) return;
  sectionTitle(document, 'Limites e referências do responsável técnico', theme);
  table(document, COLUNAS_DAS_REFERENCIAS, linhas, theme, {
    continuationLabel: '(continuação)',
  });
}

const COLUNAS_DAS_ACOES: readonly TableColumn[] = [
  { header: 'Medição fora do limite', weight: 4 },
  { header: 'Ação corretiva', weight: 4.6 },
  { header: 'Responsável', weight: 2.4 },
  { header: 'Prazo', weight: 2.3 },
  { header: 'Situação', weight: 2.7 },
];

function situacaoDaAcao(a: AcaoDoPmoc): string {
  if (a.status === 'RESOLVED')
    return [
      'Concluída',
      a.resolvedAt ? formatDate(a.resolvedAt) : '',
      a.resolution ? `— ${a.resolution}` : '',
    ]
      .filter(Boolean)
      .join(' ');
  return a.overdue ? 'Aberta — prazo vencido' : 'Aberta';
}

/**
 * Não conformidades: cada medição fora do limite e o que foi feito. Uma
 * medição fora sem ação aparece também — a ausência é informação.
 */
function naoConformidadesDoPmoc(
  document: Doc,
  pmoc: AvaliacaoDoPmoc,
  theme: DocumentTheme,
): void {
  const fora = pmoc.measurements.filter((m) => m.outcome === 'OUTSIDE');
  if (pmoc.measurements.every((m) => !m.limit)) return;
  sectionTitle(document, 'Não conformidades e ações corretivas', theme);
  if (fora.length === 0) {
    noteBlock(
      document,
      'Nenhuma medição ficou fora dos limites declarados pelo responsável técnico.',
      theme,
    );
    return;
  }
  const linhas = fora.flatMap((m) => {
    const medicao = semSubscrito(
      `${m.environment}${m.samplingPoint ? ` (${m.samplingPoint})` : ''} · ${m.parameter}: ${formatarNumero(m.value)} ${m.unit} (limite ${faixa(m)})`,
    );
    if (m.correctiveActions.length === 0)
      return [[medicao, 'Nenhuma ação registrada', '—', '—', '—']];
    return m.correctiveActions.map((a) => [
      medicao,
      a.description,
      a.responsible ?? '—',
      a.dueOn ? formatDate(a.dueOn) : '—',
      situacaoDaAcao(a),
    ]);
  });
  table(document, COLUNAS_DAS_ACOES, linhas, theme, {
    continuationLabel: '(continuação)',
  });
}

const TIPO_DO_ANEXO: Readonly<Record<string, string>> = {
  REPORT: 'Laudo do laboratório',
  PHOTO: 'Foto',
  OTHER: 'Documento',
};

/** Os arquivos guardados com a avaliação — citados, não reproduzidos. */
function anexosDoPmoc(
  document: Doc,
  pmoc: AvaliacaoDoPmoc,
  theme: DocumentTheme,
): void {
  if (pmoc.attachments.length === 0) return;
  sectionTitle(document, 'Documentos anexos à avaliação', theme);
  definitionCard(
    document,
    pmoc.attachments.map((a) => {
      const tipo = TIPO_DO_ANEXO[a.kind] ?? 'Documento';
      const legenda = a.caption?.trim();
      return {
        label: tipo,
        value:
          legenda && legenda.toLowerCase() !== tipo.toLowerCase()
            ? `${legenda} — ${a.fileName}`
            : a.fileName,
        full: true,
      };
    }),
    theme,
  );
}

/* ------------------------------------------------------------------ */
/* Leitura das medições                                                */
/* ------------------------------------------------------------------ */

interface Leitura {
  readonly parameter: AirQualityParameter;
  /** Já formatado em pt-BR; `undefined` quando não houve medição. */
  readonly medido?: string;
}

/**
 * As medições, na ordem do catálogo de parâmetros.
 *
 * Contaminantes primeiro, conforto depois — a ordem em que um laudo é lido, e
 * que não deve mudar porque alguém reordenou campos no editor.
 */
function medicoes(input: RenderInput): readonly Leitura[] {
  return AIR_QUALITY_PARAMETERS.map((parameter) => {
    const campo = campoPorId(input, parameter.field);
    const valor = campo && !campo.hidden ? numero(campo.value) : undefined;
    return {
      parameter,
      medido: valor === undefined ? undefined : formatarNumero(valor),
    };
  }).filter(
    /* Parâmetro que o template não tem some da tabela; parâmetro que o
       template tem e ninguém mediu fica, marcado como não medido — a
       ausência da medição é informação. */
    (leitura) => campoPorId(input, leitura.parameter.field) !== undefined,
  );
}

function numero(valor: unknown): number | undefined {
  if (typeof valor === 'number') {
    return Number.isFinite(valor) ? valor : undefined;
  }
  if (typeof valor !== 'string') return undefined;
  const limpo = valor.replace(/[^\d.,-]/g, '').trim();
  if (limpo === '') return undefined;
  const ultimoSeparador = Math.max(
    limpo.lastIndexOf(','),
    limpo.lastIndexOf('.'),
  );
  const normalizado =
    ultimoSeparador === -1
      ? limpo
      : `${limpo.slice(0, ultimoSeparador).replace(/[.,]/g, '')}.${limpo.slice(ultimoSeparador + 1)}`;
  const resultado = Number(normalizado);
  return Number.isFinite(resultado) ? resultado : undefined;
}

function formatarNumero(valor: number): string {
  return new Intl.NumberFormat('pt-BR', {
    maximumFractionDigits: 2,
  }).format(valor);
}

function responsavelTecnico(input: RenderInput) {
  return (
    input.signatures.find(
      (assinatura) =>
        assinatura.signerRole === 'TECHNICAL_MANAGER' ||
        assinatura.signerRole === 'TECHNICAL_RESPONSIBLE',
    ) ?? input.signatures[0]
  );
}

function campoPorId(
  input: RenderInput,
  id: string,
): RenderFieldInput | undefined {
  for (const secao of input.sections) {
    const achado = secao.fields.find((item) => item.id === id);
    if (achado) return achado;
  }
  return undefined;
}

function valorDoCampo(input: RenderInput, id: string): string | undefined {
  const encontrado = campoPorId(input, id);
  if (!encontrado || encontrado.hidden) return undefined;
  const texto = answerText(encontrado);
  return texto.length > 0 ? texto : undefined;
}

function comUnidade(input: RenderInput, id: string): string | undefined {
  const campo = campoPorId(input, id);
  const texto = valorDoCampo(input, id);
  if (!texto) return undefined;
  return campo?.unit ? `${texto} ${campo.unit}` : texto;
}

function situacao(status: string): string {
  const rotulos: Readonly<Record<string, string>> = {
    DRAFT: 'Rascunho',
    IN_PROGRESS: 'Em elaboração',
    PAUSED: 'Em elaboração',
    UNDER_REVIEW: 'Em revisão',
    APPROVED: 'Aprovado pelo responsável técnico',
    COMPLETED: 'Emitido',
    ARCHIVED: 'Arquivado',
    CANCELLED: 'Cancelado',
    PENDING_SIGNATURE: 'Aguardando assinatura',
  };
  return rotulos[status] ?? status;
}

/** Data civil (`AAAA-MM-DD` ou instante) como `dd/mm/aaaa`. */
function formatDate(valor: string): string {
  const dia = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor);
  if (dia) return `${dia[3]}/${dia[2]}/${dia[1]}`;
  const data = new Date(valor);
  if (Number.isNaN(data.getTime())) return valor;
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeZone: 'America/Recife',
  }).format(data);
}

function formatDateTime(iso: string, timeZone = 'America/Recife'): string {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone,
  }).format(data);
}
