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
    return "Escolha a fonte do fundamento técnico (em «Outra fonte», diga qual).";
  return {
    group: activity.group,
    label: activity.label,
    everyCycles: n,
    technicalBasis: draft.technicalBasis.trim(),
    ...(draft.scope !== PLANO ? { coverageId: draft.scope } : {}),
  };
}

/**
 * Fontes comuns do fundamento técnico. A tela oferece a lista e um campo curto
 * para o trecho (seção, item, edição); o servidor guarda as duas partes juntas,
 * como texto: "Manual do fabricante — seção 7.2".
 */
export const BASIS_SOURCES = [
  "Manual do fabricante",
  "ABNT NBR 13971",
  "ABNT NBR 16401",
  "Critério do responsável técnico",
] as const;

/** Valor do seletor de fonte quando a resposta não está na lista. */
export const OUTRA_FONTE = "__other__";

const SEPARADOR = " — ";

/** Fonte + trecho → o texto guardado. Fonte fora da lista vai inteira. */
export function joinBasis(source: string, detail: string): string {
  const trecho = detail.trim();
  if (source === OUTRA_FONTE) return trecho;
  if (!source) return "";
  return trecho ? `${source}${SEPARADOR}${trecho}` : source;
}

/** O inverso de `joinBasis`: texto que não começa por fonte conhecida vira "Outra fonte". */
export function splitBasis(text: string): { source: string; detail: string } {
  const limpo = text.trim();
  if (!limpo) return { source: "", detail: "" };
  for (const source of BASIS_SOURCES) {
    if (limpo === source) return { source, detail: "" };
    if (limpo.startsWith(`${source}${SEPARADOR}`))
      return { source, detail: limpo.slice(source.length + SEPARADOR.length) };
  }
  return { source: OUTRA_FONTE, detail: limpo };
}
