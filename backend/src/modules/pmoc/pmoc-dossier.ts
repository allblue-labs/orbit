/**
 * Dossiê do PMOC por instalação (plano) e período — regras puras.
 *
 * O dossiê reúne o que a fiscalização pede ver de uma instalação num
 * intervalo: o plano, os ciclos, os relatórios de manutenção já emitidos
 * (arquivos originais, conferidos pelo hash), as avaliações de qualidade do
 * ar com laudos e ações corretivas, e as devoluções de relatório. Não gera
 * documento novo com valor técnico: empacota o que já foi emitido e declara,
 * no LEIA-ME, o que falta.
 */
import { ValidationException } from '../../exceptions';

/** Período máximo de um dossiê: cinco anos. */
export const DOSSIER_MAX_DAYS = 5 * 366;
/** Teto do pacote: acima disso, peça um período menor. */
export const DOSSIER_MAX_BYTES = 150 * 1024 * 1024;
export const DOSSIER_MAX_FILES = 2_000;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function validDay(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DAY.exec(value);
  if (!match) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** A data de hoje (YYYY-MM-DD) num fuso. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Valida o período pedido: datas reais, início ≤ fim, fim até hoje (no fuso
 * da unidade) e no máximo cinco anos.
 */
export function dossierPeriod(
  input: { from?: unknown; to?: unknown },
  timeZone: string,
  now = new Date(),
): { from: string; to: string } {
  const recusa = (message: string): never => {
    throw new ValidationException(
      message,
      undefined,
      'PMOC_DOSSIER_PERIOD_INVALID',
    );
  };
  if (!validDay(input.from) || !validDay(input.to))
    return recusa('Informe o período em datas válidas (AAAA-MM-DD).');
  const from = input.from;
  const to = input.to;
  if (from > to) return recusa('O início do período é posterior ao fim.');
  if (to > todayIn(timeZone, now))
    return recusa('O período não pode terminar no futuro.');
  const days =
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000 +
    1;
  if (days > DOSSIER_MAX_DAYS)
    return recusa('O período máximo de um dossiê é de cinco anos.');
  return { from, to };
}

/** O instante UTC da meia-noite de `day` no fuso `timeZone`. */
export function zonedDayStart(day: string, timeZone: string): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const target = Date.UTC(y, m - 1, d);
  let guess = target;
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(
      format.formatToParts(new Date(guess)).map((p) => [p.type, p.value]),
    );
    const wall = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    guess = target - (wall - guess);
  }
  return new Date(guess);
}

/** `[início, fim)` em UTC para um período de dias locais, fim incluído. */
export function dossierBounds(
  period: { from: string; to: string },
  timeZone: string,
): { start: Date; end: Date } {
  const next = new Date(`${period.to}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return {
    start: zonedDayStart(period.from, timeZone),
    end: zonedDayStart(next.toISOString().slice(0, 10), timeZone),
  };
}

type Cell = string | number | boolean | null | undefined;

/**
 * CSV para planilha brasileira: `;`, UTF-8 com BOM, aspas quando preciso.
 *
 * Texto que começa com `=`, `+`, `-`, `@`, tab ou CR é prefixado com `'`:
 * observação de técnico não pode virar fórmula na planilha de quem fiscaliza.
 */
export function csv(
  header: readonly string[],
  rows: readonly Cell[][],
): Buffer {
  const cell = (value: Cell): string => {
    if (value === null || value === undefined) return '';
    let text = String(value);
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text))
      text = `'${text}`;
    return /[;"\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const lines = [header, ...rows].map((row) => row.map(cell).join(';'));
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

/** Nome de arquivo portátil: ASCII, sem espaço, até 80 caracteres. */
export function fileSlug(value: string, fallback = 'arquivo'): string {
  const slug = value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  return slug || fallback;
}

/** Extensão a partir do tipo do arquivo armazenado. */
export function extensionFor(mimeType: string, fileName: string): string {
  const own = /\.([a-zA-Z0-9]{1,5})$/.exec(fileName)?.[1];
  if (own) return own.toLowerCase();
  return (
    {
      'application/pdf': 'pdf',
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
    }[mimeType] ?? 'bin'
  );
}

export interface DossierSummary {
  plan: { code: string; name: string };
  customer: string;
  installation: string | null;
  technicalResponsible: string | null;
  period: { from: string; to: string };
  timeZone: string;
  generatedAt: Date;
  generatedBy: string | null;
  counts: {
    cycles: number;
    executions: number;
    reports: number;
    assessments: number;
    attachments: number;
    returns: number;
  };
  gaps: string[];
}

export function readme(summary: DossierSummary): Buffer {
  const quando = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: summary.timeZone,
  }).format(summary.generatedAt);
  const br = (day: string) => day.split('-').reverse().join('/');
  const linhas = [
    'DOSSIÊ DO PMOC',
    '',
    `Plano: ${summary.plan.code} — ${summary.plan.name}`,
    `Cliente: ${summary.customer}`,
    `Instalação: ${summary.installation ?? 'não informada no plano'}`,
    `Responsável técnico: ${summary.technicalResponsible ?? 'não definido'}`,
    `Período: ${br(summary.period.from)} a ${br(summary.period.to)} (${summary.timeZone})`,
    `Gerado em ${quando}${summary.generatedBy ? ` por ${summary.generatedBy}` : ''}`,
    '',
    'Conteúdo',
    `- plano/: documento atual do plano (configuração vigente na geração)`,
    `- ciclos.csv: ${summary.counts.cycles} ciclo(s) com vencimento no período`,
    `- execucoes.csv: ${summary.counts.executions} manutenção(ões) realizada(s) no período`,
    `- relatorios/: ${summary.counts.reports} relatório(s) emitido(s), arquivos originais`,
    `- qualidade-do-ar/: ${summary.counts.assessments} avaliação(ões), ${summary.counts.attachments} laudo(s)/anexo(s)`,
    `- revisoes.csv: ${summary.counts.returns} devolução(ões) de relatório pelo RT`,
    '- indice.csv: cada arquivo deste pacote com tamanho e SHA-256',
    '',
    'Os relatórios são os PDFs emitidos pelo Orbit, sem alteração: o SHA-256 de',
    'cada um confere com o registrado na emissão. Limites de qualidade do ar só',
    'aparecem quando definidos pelo responsável técnico, com a referência citada.',
    '',
    'Pendências encontradas',
    ...(summary.gaps.length
      ? summary.gaps.map((gap) => `- ${gap}`)
      : ['- Nenhuma.']),
    '',
  ];
  return Buffer.from(linhas.join('\r\n'), 'utf8');
}
