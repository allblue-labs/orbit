/**
 * Opções prontas dos formulários do PMOC.
 *
 * O servidor guarda texto nesses campos, mas quase sempre a resposta é uma
 * entre poucas conhecidas. A tela oferece a lista e só abre texto livre para o
 * que ficar de fora ("Outro"). O app (`owner_pmoc_options.dart`) usa as mesmas
 * frases: um plano editado em um lado aparece marcado do mesmo jeito no outro.
 */

/** Uso do ambiente climatizado — vai para `environments[].activity`. */
export const ENVIRONMENT_ACTIVITIES = [
  "Escritório",
  "Recepção ou atendimento ao público",
  "Sala de reunião",
  "Consultório ou sala de exame",
  "Sala de aula ou treinamento",
  "Loja ou área de vendas",
  "Restaurante ou refeitório",
  "Cozinha",
  "Academia",
  "Auditório",
  "Quarto ou dormitório",
  "Laboratório",
  "Sala de servidores ou equipamentos",
  "Depósito ou almoxarifado",
] as const;

/** Tipos de serviço do plano — vão para `serviceTypes`, um por item. */
export const SERVICE_TYPES = [
  "Manutenção preventiva",
  "Limpeza e higienização dos equipamentos",
  "Limpeza ou troca de filtros",
  "Inspeção e limpeza de dutos",
  "Avaliação da qualidade do ar interior",
  "Manutenção corretiva",
] as const;

/**
 * Orientações para falha e emergência — vão para `emergencyProcedures`, uma
 * por linha. Genéricas de propósito: o que for específico da instalação entra
 * em "Outras orientações".
 */
export const EMERGENCY_GUIDANCE = [
  "Em caso de falha, desligue o equipamento e chame a equipe de manutenção.",
  "Se houver vazamento de água ou de gás refrigerante, desligue o equipamento, afaste as pessoas e areje o local.",
  "Se houver cheiro de queimado ou fumaça, desligue o disjuntor do equipamento e acione a brigada ou os bombeiros.",
  "Com o sistema parado, abra portas e janelas para renovar o ar do ambiente.",
  "Não religue o equipamento antes da liberação da equipe técnica.",
] as const;

/**
 * Separa uma lista guardada entre o que é opção conhecida e o resto.
 * A ordem das conhecidas segue a da lista de opções, não a guardada.
 */
export function splitKnown(
  options: readonly string[],
  values: readonly string[],
): { known: string[]; other: string[] } {
  const clean = values.map((value) => value.trim()).filter(Boolean);
  return {
    known: options.filter((option) => clean.includes(option)),
    other: clean.filter((value) => !options.includes(value)),
  };
}

/** Texto de várias linhas → itens; linhas vazias somem. */
export const linesOf = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * Orientações marcadas + texto livre → o texto que o servidor guarda.
 * As marcadas vão primeiro, uma por linha; depois o texto livre, como foi
 * digitado.
 */
export function joinGuidance(selected: readonly string[], other: string) {
  return [
    ...EMERGENCY_GUIDANCE.filter((item) => selected.includes(item)),
    other.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}

/** O inverso de `joinGuidance`: o que é frase conhecida volta marcada. */
export function splitGuidance(text: string): {
  selected: string[];
  other: string;
} {
  const { known, other } = splitKnown(EMERGENCY_GUIDANCE, linesOf(text));
  return { selected: known, other: other.join("\n") };
}
