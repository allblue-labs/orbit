/**
 * Periodicidade por atividade do roteiro — regras puras.
 *
 * ```text
 * ciclo do plano   = a menor cadência (ex.: mensal)
 * atividade        = "a cada N ciclos" (padrão do plano ou do equipamento)
 * devida no ciclo  = nunca realizada neste equipamento,
 *                    ou realizada há N ciclos ou mais
 * ```
 *
 * "Realizada" é o resultado `PERFORMED` (ou a resposta legada `true`) numa
 * execução **concluída** do mesmo equipamento no mesmo plano. Atividade não
 * realizada ou não aplicável não zera a contagem: ela volta no ciclo seguinte.
 * A distância é medida em ciclos do plano, não em atendimentos — um
 * equipamento que ficou de fora de um ciclo não empurra o prazo.
 *
 * Sem definição, N = 1: a atividade vale em todo ciclo, como sempre valeu.
 */
import {
  pmocProcedure,
  pmocProcedureAnswers,
  pmocProcedureItems,
  pmocProcedureResults,
} from './pmoc-procedure';

/** Grupo + atividade normalizados: a identidade da atividade no roteiro. */
export function activityKey(group: string, label: string): string {
  const norm = (texto: string) =>
    texto
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  return `${norm(group)}::${norm(label)}`.slice(0, 500);
}

export interface FrequencyRule {
  id: string;
  coverageId: string | null;
  activityKey: string;
  everyCycles: number;
  technicalBasis: string;
}

/** O equipamento manda sobre o plano; sem nenhum dos dois, todo ciclo. */
export function effectiveRule(
  rules: readonly FrequencyRule[],
  coverageId: string,
  key: string,
): FrequencyRule | null {
  return (
    rules.find((r) => r.coverageId === coverageId && r.activityKey === key) ??
    rules.find((r) => r.coverageId === null && r.activityKey === key) ??
    null
  );
}

/** Uma execução concluída deste equipamento, como o histórico precisa dela. */
export interface ActivityHistoryEntry {
  cycleSequence: number;
  procedureSnapshot: unknown;
  /** `operation.data`: onde os resultados do roteiro ficam gravados. */
  operationData: unknown;
}

/** Para cada atividade, o último ciclo em que ela foi realizada. */
export function lastPerformedByActivity(
  history: readonly ActivityHistoryEntry[],
): Map<string, number> {
  const ultimo = new Map<string, number>();
  for (const entrada of history) {
    const resultados = pmocProcedureResults(entrada.operationData);
    const legado = pmocProcedureAnswers(entrada.operationData);
    for (const item of pmocProcedureItems(entrada.procedureSnapshot)) {
      const feito =
        resultados[item.key]?.status === 'PERFORMED' ||
        (resultados[item.key] === undefined && legado[item.key] === true);
      if (!feito) continue;
      const chave = activityKey(item.group, item.label);
      if ((ultimo.get(chave) ?? -Infinity) < entrada.cycleSequence)
        ultimo.set(chave, entrada.cycleSequence);
    }
  }
  return ultimo;
}

export type ScheduledActivity = {
  group: string;
  label: string;
  everyCycles: number;
  /** Ciclo do plano em que foi realizada pela última vez; nulo se nunca. */
  lastPerformedCycle: number | null;
  technicalBasis: string | null;
};

export type DeferredActivity = ScheduledActivity & {
  /** Primeiro ciclo em que volta a ser exigida. */
  dueAtCycle: number;
};

/** O que fica gravado em `pmoc_equipment_executions.procedure_schedule`. */
export type ProcedureSchedule = {
  version: 1;
  cycleSequence: number;
  required: ScheduledActivity[];
  deferred: DeferredActivity[];
};

/**
 * Separa o roteiro do atendimento em exigidas e adiadas.
 *
 * O snapshot devolvido tem só as exigidas, no mesmo formato de sempre — é ele
 * que a tela, a validação dos resultados e o PDF leem.
 */
export function scheduleProcedure(input: {
  procedure: Record<string, string[]>;
  rules: readonly FrequencyRule[];
  coverageId: string;
  cycleSequence: number;
  history: readonly ActivityHistoryEntry[];
}): { snapshot: Record<string, string[]>; schedule: ProcedureSchedule } {
  const ultimo = lastPerformedByActivity(input.history);
  const snapshot: Record<string, string[]> = Object.create(null) as Record<
    string,
    string[]
  >;
  const required: ScheduledActivity[] = [];
  const deferred: DeferredActivity[] = [];

  for (const [group, items] of Object.entries(input.procedure)) {
    for (const label of items) {
      const chave = activityKey(group, label);
      const regra = effectiveRule(input.rules, input.coverageId, chave);
      const every = regra?.everyCycles ?? 1;
      const feitoEm = ultimo.get(chave) ?? null;
      const base = {
        group,
        label,
        everyCycles: every,
        lastPerformedCycle: feitoEm,
        technicalBasis: regra?.technicalBasis ?? null,
      };
      const devida =
        every <= 1 ||
        feitoEm === null ||
        input.cycleSequence - feitoEm >= every;
      if (devida) {
        (snapshot[group] ??= []).push(label);
        required.push(base);
      } else {
        deferred.push({ ...base, dueAtCycle: feitoEm + every });
      }
    }
  }
  return {
    snapshot: { ...snapshot },
    schedule: {
      version: 1,
      cycleSequence: input.cycleSequence,
      required,
      deferred,
    },
  };
}

/** Lê o que foi gravado; qualquer coisa fora do formato vira "sem agenda". */
export function readProcedureSchedule(
  value: unknown,
): ProcedureSchedule | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Partial<ProcedureSchedule>;
  if (
    v.version !== 1 ||
    !Array.isArray(v.required) ||
    !Array.isArray(v.deferred)
  )
    return null;
  return v as ProcedureSchedule;
}

/** As atividades do roteiro atual do plano, com a identidade de cada uma. */
export function planActivities(
  procedure: unknown,
  units: Parameters<typeof pmocProcedure>[1] = [],
): { group: string; label: string; key: string }[] {
  return Object.entries(pmocProcedure(procedure, units)).flatMap(
    ([group, items]) =>
      items.map((label) => ({ group, label, key: activityKey(group, label) })),
  );
}
