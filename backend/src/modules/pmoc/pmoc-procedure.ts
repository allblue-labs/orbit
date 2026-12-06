import { ValidationException } from '../../exceptions';
import type {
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

export function validatePmocProcedureResults(
  procedure: unknown,
  value: unknown,
): PmocProcedureResults {
  const items = pmocProcedureItems(procedure);
  const provided = pmocObject(value);
  const results: PmocProcedureResults = {};
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(provided).length === items.length
  ) {
    for (const item of items) {
      const result = parseProcedureResult(provided[item.key]);
      if (result) results[item.key] = result;
    }
    if (Object.keys(results).length === items.length) return results;
  }
  throw new ValidationException(
    'Registre o resultado de cada atividade do roteiro e justifique os itens não realizados ou não aplicáveis.',
    undefined,
    'PMOC_PROCEDURE_INCOMPLETE',
  );
}

function pmocObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseProcedureResult(value: unknown): PmocProcedureResult | undefined {
  const { status, reason: rawReason } = pmocObject(value);
  if (status === 'PERFORMED') return { status };
  if (status !== 'NOT_PERFORMED' && status !== 'NOT_APPLICABLE') return;
  const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
  if (reason && reason.length <= 500) return { status, reason };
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
  return result?.reason ? `${status} · ${result.reason}` : status;
}
