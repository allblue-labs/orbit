/**
 * Regras de tela da periodicidade por atividade.
 *
 * A periodicidade é sempre "a cada N ciclos do plano"; a tela traduz para o
 * calendário ("a cada 3 meses") usando a cadência do próprio plano.
 */
import { descricaoDoIntervalo } from "@/components/pmoc/pmoc-cadence";
import type { PmocFrequencyUnit } from "@/types/contracts";
import type { DefinePmocActivityFrequencyInput } from "@/types/contracts/modules/pmoc/pmoc-activity-frequency.read-models";

export const PLANO = "__plan__";

/** "Todo ciclo (a cada 1 mês)", "A cada 3 ciclos (a cada 3 meses)". */
export function describeEvery(
  everyCycles: number,
  plan: { amount: number; unit: string },
): string {
  const calendario = descricaoDoIntervalo(
    plan.amount * everyCycles,
    plan.unit as PmocFrequencyUnit,
  );
  return everyCycles <= 1
    ? `Todo ciclo (${calendario})`
    : `A cada ${everyCycles} ciclos (${calendario})`;
}

export interface FrequencyDraft {
  /** `PLANO` ou o id da cobertura. */
  scope: string;
  everyCycles: string;
  technicalBasis: string;
}

/** O payload, ou a mensagem do que falta. */
export function frequencyPayload(
  activity: { group: string; label: string },
  draft: FrequencyDraft,
): DefinePmocActivityFrequencyInput | string {
  const n = Number(draft.everyCycles.trim());
  if (!Number.isInteger(n) || n < 1 || n > 60)
    return "Informe um número inteiro de ciclos entre 1 e 60.";
  if (draft.technicalBasis.trim().length < 3)
    return "Informe o fundamento: manual do fabricante, norma (edição e item) ou critério do projeto.";
  return {
    group: activity.group,
    label: activity.label,
    everyCycles: n,
    technicalBasis: draft.technicalBasis.trim(),
    ...(draft.scope !== PLANO ? { coverageId: draft.scope } : {}),
  };
}
