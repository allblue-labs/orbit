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
  ambiente(document, input, context, theme);
  if (pmoc) {
    coletaDoPmoc(document, pmoc, theme);
    medicoesDoPmoc(document, pmoc, theme);
  } else {
    resumo(document, leituras, theme);
    parametros(document, leituras, theme);
  }
  parecer(document, input, theme);
  recomendacoes(document, input, theme);
  respostasLivres(document, input, theme);
  evidencias(document, input, theme);
  responsabilidadeTecnica(document, input, theme);
  fundamentoLegal(document, leituras, theme);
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
      label: 'Data da medição',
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
    { label: 'Responsável técnico', value: responsavel?.signerName },
    {
      label: 'Registro profissional',
      value: responsavel?.professionalCredential,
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

  sectionTitle(document, 'Ambiente avaliado', theme);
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
  leituras: readonly Leitura[],
  theme: DocumentTheme,
): void {
  if (leituras.length === 0) return;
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
  readonly measurements: readonly {
    readonly environment: string;
    readonly samplingPoint: string | null;
    readonly parameter: string;
    readonly value: number;
    readonly unit: string;
    readonly method: string;
    readonly limit: {
      readonly min: number | null;
      readonly max: number | null;
      readonly reference: string;
    } | null;
    readonly outcome: string;
  }[];
}

function avaliacaoDoPmoc(input: RenderInput): AvaliacaoDoPmoc | undefined {
  const bruto = input.metadata.pmocAirQuality;
  if (!bruto || typeof bruto !== 'object') return undefined;
  const dados = bruto as Partial<AvaliacaoDoPmoc>;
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
    measurements: dados.measurements,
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

const COLUNAS_DO_PMOC: readonly TableColumn[] = [
  { header: 'Ambiente', weight: 3 },
  { header: 'Parâmetro', weight: 3 },
  { header: 'Medido', weight: 2, align: 'right' },
  { header: 'Método', weight: 3 },
  { header: 'Limite do RT', weight: 3 },
];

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
  WITHIN: 'dentro',
  OUTSIDE: 'fora',
};

function limiteDoRt(m: AvaliacaoDoPmoc['measurements'][number]): string {
  if (!m.limit) return 'Sem limite declarado';
  const n = (v: number) => formatarNumero(v);
  const faixa =
    m.limit.min !== null && m.limit.max !== null
      ? `${n(m.limit.min)} a ${n(m.limit.max)}`
      : m.limit.max !== null
        ? `até ${n(m.limit.max)}`
        : m.limit.min !== null
          ? `a partir de ${n(m.limit.min)}`
          : '';
  const resultado = RESULTADO[m.outcome];
  return [
    `${faixa} ${m.unit}`.trim(),
    resultado ? `(${resultado})` : '',
    `— ${m.limit.reference}`,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Cada medição como foi registrada. O limite é o que o responsável técnico
 * declarou no PMOC, com a referência dele; sem declaração, a linha diz isso.
 */
function medicoesDoPmoc(
  document: Doc,
  pmoc: AvaliacaoDoPmoc,
  theme: DocumentTheme,
): void {
  if (pmoc.measurements.length === 0) return;
  const ambientes = new Set(pmoc.measurements.map((m) => m.environment)).size;
  const comLimite = pmoc.measurements.filter((m) => m.limit).length;
  sectionTitle(document, 'Resultado da medição', theme);
  statementBlock(
    document,
    `${pmoc.measurements.length} ${pmoc.measurements.length === 1 ? 'medição' : 'medições'} em ${ambientes} ${ambientes === 1 ? 'ambiente' : 'ambientes'}. ` +
      (comLimite === 0
        ? 'Nenhuma com limite declarado pelo responsável técnico. '
        : comLimite === 1
          ? '1 com limite declarado pelo responsável técnico no PMOC, comparada com esse limite. '
          : `${comLimite} com limite declarado pelo responsável técnico no PMOC, comparadas com esse limite. `) +
      'A avaliação dos resultados está no parecer do responsável técnico.',
    theme,
  );
  sectionTitle(document, 'Parâmetros medidos', theme);
  table(
    document,
    COLUNAS_DO_PMOC,
    pmoc.measurements.map((m) =>
      [
        m.samplingPoint
          ? `${m.environment} (${m.samplingPoint})`
          : m.environment,
        m.parameter,
        `${formatarNumero(m.value)} ${m.unit}`.trim(),
        m.method,
        limiteDoRt(m),
      ].map(semSubscrito),
    ),
    theme,
    { continuationLabel: '(continuação)' },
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
    COMPLETED: 'Emitido',
    CANCELLED: 'Cancelado',
    PENDING_SIGNATURE: 'Aguardando assinatura',
  };
  return rotulos[status] ?? status;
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
