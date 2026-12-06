/**
 * Contratos públicos da periodicidade por atividade do PMOC.
 *
 * Espelhado em `frontend/src/types/contracts/modules/pmoc/`.
 * A periodicidade é "a cada N ciclos do plano". Sem definição, a atividade é
 * exigida em todo ciclo.
 */

export interface PmocActivityPersonReadModel {
  id: string;
  name: string;
}

export interface PmocActivityFrequencyRuleReadModel {
  id: string;
  /** Nulo: padrão do plano. Preenchido: só para este equipamento. */
  coverageId: string | null;
  asset: { id: string; name: string } | null;
  group: string;
  label: string;
  everyCycles: number;
  /** Manual do fabricante, norma (edição e item) ou critério do projeto. */
  technicalBasis: string;
  definedBy: PmocActivityPersonReadModel | null;
  definedAt: string;
  revokedAt: string | null;
  revokedBy: PmocActivityPersonReadModel | null;
}

export interface PmocActivityReadModel {
  key: string;
  group: string;
  label: string;
  /** Padrão do plano para esta atividade; nulo = todo ciclo. */
  rule: PmocActivityFrequencyRuleReadModel | null;
  /** Valores próprios de equipamentos. */
  equipmentRules: PmocActivityFrequencyRuleReadModel[];
}

export interface PmocActivityFrequencyOverviewReadModel {
  planId: string;
  /** O ciclo do plano: a menor cadência. */
  planFrequency: { amount: number; unit: string };
  technicalResponsibleUserId: string | null;
  /** Se quem pede é o RT atual do plano: só ele define periodicidades. */
  canDefine: boolean;
  activities: PmocActivityReadModel[];
  coverages: { coverageId: string; asset: { id: string; name: string } }[];
  /** Definições vigentes de atividades que saíram do roteiro. */
  orphanRules: PmocActivityFrequencyRuleReadModel[];
  /** Todas as definições, vigentes e revogadas, da mais recente à mais antiga. */
  history: PmocActivityFrequencyRuleReadModel[];
}

/** Atividade que a periodicidade não exigiu num atendimento. */
export interface PmocDeferredActivityReadModel {
  group: string;
  label: string;
  everyCycles: number;
  lastPerformedCycle: number | null;
  dueAtCycle: number;
  technicalBasis: string | null;
}
