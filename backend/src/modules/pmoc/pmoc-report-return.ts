/**
 * Devolução do relatório de PMOC para correção — regras puras.
 *
 * ```text
 * UNDER_REVIEW ──RT devolve (motivo)──▶ RETURNED (revisão N, intacta)
 *                                         │ técnico corrige resultados/observação
 *                                         ▼ (cada correção: antes → depois)
 *                         reenvio (resposta) ──▶ nova revisão N+1, UNDER_REVIEW
 * ```
 *
 * A execução do equipamento continua concluída durante tudo isso: o ciclo e o
 * vencimento já foram decididos e não dependem do relatório.
 */
import { pmocProcedureItems, pmocProcedureOutcome } from './pmoc-procedure';
import type { PmocProcedureResults } from './pmoc.read-models';

export type PmocCorrectionChange =
  | {
      field: 'procedureResult';
      item: string;
      group: string;
      before: string;
      after: string;
    }
  | { field: 'notes'; before: string | null; after: string | null };

export type PmocCorrectionEntry = {
  at: string;
  byId: string;
  byName: string | null;
  changes: PmocCorrectionChange[];
};

/**
 * O que mudou entre o que o RT leu e o que foi corrigido.
 *
 * Os resultados entram como texto ("Realizado", "Não realizado · motivo"): é
 * como o relatório os imprime e como o histórico precisa mostrá-los, mesmo que
 * o roteiro seja alterado depois.
 */
export function correctionChanges(input: {
  procedure: unknown;
  beforeResults: PmocProcedureResults;
  beforeAnswers: Record<string, boolean>;
  afterResults: PmocProcedureResults | undefined;
  beforeNotes: string | null;
  afterNotes: string | null | undefined;
}): PmocCorrectionChange[] {
  const changes: PmocCorrectionChange[] = [];
  if (input.afterResults) {
    for (const item of pmocProcedureItems(input.procedure)) {
      const before = pmocProcedureOutcome(
        input.beforeResults[item.key],
        input.beforeAnswers[item.key],
      );
      const after = pmocProcedureOutcome(
        input.afterResults[item.key],
        undefined,
      );
      if (before !== after)
        changes.push({
          field: 'procedureResult',
          item: item.label,
          group: item.group,
          before,
          after,
        });
    }
  }
  if (input.afterNotes !== undefined) {
    const before = input.beforeNotes?.trim() || null;
    const after = input.afterNotes?.trim() || null;
    if (before !== after) changes.push({ field: 'notes', before, after });
  }
  return changes;
}

/** Lê `corrections` gravado; entradas fora do formato são descartadas. */
export function readCorrections(value: unknown): PmocCorrectionEntry[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is PmocCorrectionEntry =>
      !!entry &&
      typeof entry === 'object' &&
      typeof (entry as PmocCorrectionEntry).at === 'string' &&
      Array.isArray((entry as PmocCorrectionEntry).changes),
  );
}
