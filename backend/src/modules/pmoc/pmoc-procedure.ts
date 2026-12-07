import { ValidationException } from '../../exceptions';
import type {
  PmocProcedureField,
  PmocProcedureResult,
  PmocProcedureResults,
} from './pmoc.read-models';

/** A mesma declaração alimenta a preparação, o snapshot e o relatório. */
export function pmocProcedure(
  procedure: unknown,
  units: readonly {
    unit: { name: string; checklistTemplate: { items: unknown } | null };
  }[] = [],
): Record<string, string[]> {
  const groups: Record<string, string[]> = Object.create(null) as Record<
    string,
    string[]
  >;
  if (procedure && typeof procedure === 'object' && !Array.isArray(procedure)) {
    for (const [name, value] of Object.entries(procedure))
      add(name, labels(value));
  }
  for (const { unit } of units)
    add(unit.name, labels(unit.checklistTemplate?.items));
  return groups;

  function add(name: string, items: string[]) {
    if (items.length)
      groups[name] = [...new Set([...(groups[name] ?? []), ...items])];
  }
}

function labels(value: unknown): string[] {
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (!Array.isArray(value)) return [];
  return value
    .map((item: unknown) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') {
        const row = item as Record<string, unknown>;
        const label = row.label ?? row.name ?? row.title ?? row.text;
        return typeof label === 'string' ? label.trim() : '';
      }
      return '';
    })
    .filter(Boolean);
}

/**
 * O roteiro de um atendimento.
 *
 * Execuções anteriores sem snapshot aproveitam o roteiro configurado do plano.
 * Com agenda de periodicidade (`procedure_schedule`), o snapshot é a decisão
 * congelada — mesmo vazio, quando todas as atividades foram adiadas — e nunca
 * volta ao roteiro completo.
 */
export function executionPmocProcedure(
  snapshot: unknown,
  procedure: unknown,
  units: Parameters<typeof pmocProcedure>[1] = [],
  schedule: unknown = null,
) {
  const existing = pmocProcedure(snapshot);
  if (schedule && typeof schedule === 'object') return existing;
  return Object.keys(existing).length
    ? existing
    : pmocProcedure(procedure, units);
}

/** Chaves estáveis dentro do snapshot congelado da execução. */
export function pmocProcedureItems(procedure: unknown) {
  return Object.entries(pmocProcedure(procedure)).flatMap(([group, items], g) =>
    items.map((label, i) => ({ key: `${g}:${i}`, group, label })),
  );
}

export function pmocProcedureAnswers(
  metadata: unknown,
): Record<string, boolean> {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
    return {};
  const answers = (metadata as Record<string, unknown>).pmocChecklistAnswers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers))
    return {};
  return Object.fromEntries(
    Object.entries(answers).filter(([, value]) => typeof value === 'boolean'),
  );
}

export function pmocProcedureResults(metadata: unknown): PmocProcedureResults {
  const value = pmocObject(metadata).pmocProcedureResults;
  const results: PmocProcedureResults = {};
  for (const [key, raw] of Object.entries(pmocObject(value))) {
    const result = parseProcedureResult(raw);
    if (result && /^\d+:\d+$/.test(key)) results[key] = result;
  }
  return results;
}

const CHECK: PmocProcedureField = { type: 'CHECK', required: true };

/**
 * Como responder um item, lido da declaração dele.
 *
 * Texto solto e `BOOLEAN` são de marcar. Os itens dos modelos de checklist das
 * unidades trazem o tipo: `NUMBER` (medição), `TEXT` (anotação) e `SELECT`
 * (uma das opções). Tipo desconhecido, ou seleção sem opções, cai em marcar —
 * melhor um item respondível que um item que trava o atendimento.
 */
export function pmocProcedureFieldOf(item: unknown): PmocProcedureField {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return CHECK;
  const row = item as Record<string, unknown>;
  const required = row.required !== false;
  const type = typeof row.type === 'string' ? row.type.toUpperCase() : '';
  if (type === 'NUMBER') return { type: 'NUMBER', required };
  if (type === 'TEXT') return { type: 'TEXT', required };
  if (type === 'SELECT') {
    const options = Array.isArray(row.options)
      ? [
          ...new Set(
            row.options
              .filter((option): option is string => typeof option === 'string')
              .map((option) => option.trim())
              .filter(Boolean),
          ),
        ]
      : [];
    if (options.length) return { type: 'SELECT', options, required };
  }
  return CHECK;
}

/**
 * O tipo de cada atividade do roteiro, pela chave estável (`grupo:item`).
 *
 * O roteiro congelado guarda só os rótulos; o tipo vem da declaração — do
 * próprio snapshot, quando ele traz objetos, e senão do roteiro do plano e
 * dos modelos de checklist das unidades, pelo mesmo grupo e rótulo. O que não
 * for encontrado é de marcar, como sempre foi.
 */
export function pmocProcedureFields(
  procedure: Record<string, string[]>,
  sources: {
    snapshot?: unknown;
    planProcedure?: unknown;
    units?: Parameters<typeof pmocProcedure>[1];
  } = {},
): Record<string, PmocProcedureField> {
  const catalog = new Map<string, PmocProcedureField>();
  const learn = (group: string, value: unknown) => {
    if (!Array.isArray(value)) return;
    for (const item of value) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const label = row.label ?? row.name ?? row.title ?? row.text;
      if (typeof label !== 'string' || !label.trim()) continue;
      const key = `${group}\u0000${label.trim()}`;
      if (!catalog.has(key)) catalog.set(key, pmocProcedureFieldOf(item));
    }
  };
  for (const source of [sources.snapshot, sources.planProcedure]) {
    if (source && typeof source === 'object' && !Array.isArray(source))
      for (const [group, value] of Object.entries(source)) learn(group, value);
  }
  for (const { unit } of sources.units ?? [])
    learn(unit.name, unit.checklistTemplate?.items);

  const fields: Record<string, PmocProcedureField> = {};
  for (const item of pmocProcedureItems(procedure))
    fields[item.key] = catalog.get(`${item.group}\u0000${item.label}`) ?? CHECK;
  return fields;
}

export function validatePmocProcedureResults(
  procedure: unknown,
  value: unknown,
  fields: Record<string, PmocProcedureField> = {},
): PmocProcedureResults {
  const items = pmocProcedureItems(procedure);
  const provided = pmocObject(value);
  const results: PmocProcedureResults = {};
  const known = new Set(items.map((item) => item.key));
  let valid =
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(provided).every((key) => known.has(key));
  for (const item of valid ? items : []) {
    const field = fields[item.key] ?? CHECK;
    const raw = provided[item.key];
    /* Medição ou anotação opcional pode ficar em branco: o relatório imprime
       "Não informado", que é o que aconteceu. */
    if (raw === undefined || raw === null) {
      if (field.type !== 'CHECK' && !field.required) continue;
      valid = false;
      break;
    }
    const result = validateProcedureResult(raw, field);
    if (!result) {
      valid = false;
      break;
    }
    results[item.key] = result;
  }
  if (valid) return results;
  throw new ValidationException(
    'Registre o resultado de cada atividade do roteiro: marque, meça ou preencha cada item e justifique os não realizados ou não aplicáveis.',
    undefined,
    'PMOC_PROCEDURE_INCOMPLETE',
  );
}

function pmocObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** O número de uma medição: aceita "1.234,5" e "12.5"; recusa o que não é número. */
function measurement(value: unknown): number | undefined {
  let parsed = NaN;
  if (typeof value === 'number') parsed = value;
  else if (typeof value === 'string' && value.trim()) {
    const text = value.trim().replace(/\s/g, '');
    parsed = Number(
      text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text,
    );
  }
  return Number.isFinite(parsed) && Math.abs(parsed) < 1e9 ? parsed : undefined;
}

/** A resposta conferida contra o tipo do item. */
function validateProcedureResult(
  raw: unknown,
  field: PmocProcedureField,
): PmocProcedureResult | undefined {
  const { status, reason: rawReason, value } = pmocObject(raw);
  if (status === 'PERFORMED') {
    switch (field.type) {
      case 'CHECK':
        return { status };
      case 'NUMBER': {
        const number = measurement(value);
        return number === undefined ? undefined : { status, value: number };
      }
      case 'TEXT': {
        const text = typeof value === 'string' ? value.trim() : '';
        return text && text.length <= 500 ? { status, value: text } : undefined;
      }
      case 'SELECT': {
        const option = typeof value === 'string' ? value.trim() : '';
        return field.options?.includes(option)
          ? { status, value: option }
          : undefined;
      }
    }
  }
  if (status !== 'NOT_PERFORMED' && status !== 'NOT_APPLICABLE') return;
  const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
  if (reason && reason.length <= 500) return { status, reason };
}

/** Leitura tolerante do que já foi gravado (sem conferir o tipo de novo). */
function parseProcedureResult(value: unknown): PmocProcedureResult | undefined {
  const { status, reason: rawReason, value: recorded } = pmocObject(value);
  if (status === 'PERFORMED')
    return typeof recorded === 'number' && Number.isFinite(recorded)
      ? { status, value: recorded }
      : typeof recorded === 'string' && recorded.trim()
        ? { status, value: recorded.trim().slice(0, 500) }
        : { status };
  if (status !== 'NOT_PERFORMED' && status !== 'NOT_APPLICABLE') return;
  const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
  if (reason && reason.length <= 500) return { status, reason };
}

/** "12,5" — o número como o técnico escreveria. */
function formatMeasurement(value: number): string {
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 }).format(
    value,
  );
}

export function pmocProcedureOutcome(
  result: PmocProcedureResult | undefined,
  legacyAnswer: unknown,
): string {
  const status =
    result?.status === 'NOT_APPLICABLE'
      ? 'Não aplicável'
      : result?.status === 'NOT_PERFORMED'
        ? 'Não realizado'
        : result?.status === 'PERFORMED' || legacyAnswer === true
          ? 'Realizado'
          : legacyAnswer === false
            ? 'Não realizado'
            : 'Não informado';
  if (result?.status === 'PERFORMED' && result.value !== undefined)
    return typeof result.value === 'number'
      ? formatMeasurement(result.value)
      : result.value;
  return result?.reason ? `${status} · ${result.reason}` : status;
}
