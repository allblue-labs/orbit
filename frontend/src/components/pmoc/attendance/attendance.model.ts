/**
 * O atendimento de um equipamento, como decisão de dados.
 *
 * ## O que este módulo resolve
 *
 * Um atendimento de PMOC tem quatro requisições encadeadas — abrir, anexar
 * evidência, concluir, emitir o documento — e a pergunta difícil não é o desenho:
 * é **em que passo a pessoa está** e **o que falta para avançar**. Isso é função
 * de dados, e em teste é onde essas regras se provam.
 *
 * ## A autoridade é do servidor
 *
 * `allowedActions` vem da preparação já resolvida: `START` quando nada bloqueia e
 * nada foi aberto, `COMPLETE`/`ADD_EVIDENCE` enquanto corre, `VIEW` depois.
 * Deduzir isso do status reconstruiria no navegador a máquina de estados que o
 * servidor publica pronta — e ela envelheceria na primeira mudança do domínio.
 *
 * Aqui só se **lê** essa resposta e se traduz em qual passo mostrar.
 */
import { DEFAULT_TIMEZONE } from "@/lib/env";
import { instantFromLocalInput } from "@/lib/scheduling/timezone";
import type { PmocExecutionPreparation } from "@/types/pmoc";
import type {
  PmocProcedureField,
  PmocProcedureResults,
  PmocProcedureResult,
} from "@/types/contracts/modules/pmoc/pmoc.read-models";

export const PROCEDURE_RESULT_LABELS = {
  PERFORMED: "Realizado",
  NOT_PERFORMED: "Não realizado",
  NOT_APPLICABLE: "Não aplicável",
} satisfies Record<PmocProcedureResult["status"], string>;

const CHECK: PmocProcedureField = { type: "CHECK", required: true };

/** Como responder o item `index` do grupo. Servidor antigo: tudo de marcar. */
export function procedureFieldAt(
  group: { fields?: readonly PmocProcedureField[] },
  index: number,
): PmocProcedureField {
  return group.fields?.[index] ?? CHECK;
}

/** O número de uma medição como se digita: "12,5", "1.234,5", "220". */
export function parseMeasurement(value: unknown): number | undefined {
  let parsed = Number.NaN;
  if (typeof value === "number") parsed = value;
  else if (typeof value === "string" && value.trim()) {
    const text = value.trim().replace(/\s/g, "");
    parsed = Number(
      text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text,
    );
  }
  return Number.isFinite(parsed) && Math.abs(parsed) < 1e9 ? parsed : undefined;
}

/** "12,5" — a medição gravada de volta no formato do campo. */
export function formatMeasurement(value: unknown): string {
  if (typeof value === "number")
    return new Intl.NumberFormat("pt-BR", {
      maximumFractionDigits: 4,
      useGrouping: false,
    }).format(value);
  return typeof value === "string" ? value : "";
}

/**
 * A atividade foi respondida do jeito que o tipo pede: marcada, medida,
 * anotada ou escolhida — ou justificada. Medição opcional pode ficar vazia.
 */
export function isProcedureAnswered(
  result: PmocProcedureResult | undefined,
  field: PmocProcedureField,
): boolean {
  if (!result) return field.type !== "CHECK" && !field.required;
  if (result.status !== "PERFORMED") return Boolean(result.reason?.trim());
  switch (field.type) {
    case "CHECK":
      return true;
    case "NUMBER":
      return parseMeasurement(result.value) !== undefined;
    case "TEXT":
      return typeof result.value === "string" && Boolean(result.value.trim());
    case "SELECT":
      return (
        typeof result.value === "string" &&
        (field.options ?? []).includes(result.value.trim())
      );
  }
}

/** O que o resumo mostra: o valor, quando houver; senão o status. */
export function procedureOutcomeLabel(
  result: PmocProcedureResult | undefined,
): string {
  if (!result) return "Pendente";
  if (result.status === "PERFORMED" && result.value !== undefined)
    return typeof result.value === "number"
      ? formatMeasurement(result.value)
      : result.value;
  return PROCEDURE_RESULT_LABELS[result.status];
}

/**
 * Os passos do atendimento.
 *
 * `emitir` é separado de `concluir` porque são duas decisões: a manutenção
 * aconteceu, e o documento sai. O servidor as separa também — concluir não emite
 * — e juntá-las na tela esconderia que um relatório pode ser emitido depois.
 */
export const ATTENDANCE_STEPS = [
  "escalar",
  "roteiro",
  "concluir",
  "resumo",
] as const;

export type AttendanceStep = (typeof ATTENDANCE_STEPS)[number] | "emitir";

export const STEP_TITLES: Readonly<Record<AttendanceStep, string>> = {
  escalar: "Quem atende",
  roteiro: "Roteiro e evidências",
  concluir: "Observações",
  resumo: "Resumo e confirmação",
  emitir: "Emitir o relatório",
};

/** O que a pessoa preenche ao longo do atendimento. */
export interface AttendanceDraft {
  readonly responsibleFieldTechnicianId: string | null;
  readonly auxiliaryTechnicianIds: readonly string[];
  /** `YYYY-MM-DDTHH:mm` no fuso exibido na tela. */
  readonly performedAt: string;
  readonly notes: string;
  readonly procedureResults: PmocProcedureResults;
}

export function emptyDraft(
  suggestedTechnicianId: string | null,
): AttendanceDraft {
  return {
    /*
     * Sugere quem o plano já indicou, quando indicou.
     *
     * Começar vazio faria todo atendimento pedir uma escolha cuja resposta é
     * quase sempre a mesma — e num ciclo de vinte equipamentos, vinte vezes.
     */
    responsibleFieldTechnicianId: suggestedTechnicianId,
    auxiliaryTechnicianIds: [],
    performedAt: "",
    notes: "",
    procedureResults: {},
  };
}

/* ------------------------------------------------------------------ */
/* Onde a pessoa está                                                  */
/* ------------------------------------------------------------------ */

/**
 * O passo de **entrada**, dado o que o servidor permite agora.
 *
 * `START` → escalar. `COMPLETE` → o roteiro, de onde o wizard avança para
 * concluir sem consultar o servidor: os dois passos são o mesmo estado lá
 * (`IN_PROGRESS`), e a diferença entre eles é só o que a pessoa ainda vai
 * preencher. Resolvida → emitir, que é onde o atendimento termina, com o
 * documento emitido ou pendente.
 *
 * É a preparação que decide o estado; a tela não deduz de `status`.
 */
export function currentStep(
  preparation: PmocExecutionPreparation,
): AttendanceStep {
  const acoes = preparation.allowedActions;
  if (acoes.includes("START")) return "escalar";
  if (acoes.includes("COMPLETE")) return "roteiro";
  return "emitir";
}

/**
 * O atendimento já terminou por completo.
 *
 * Concluído **e** com documento emitido. Sem o documento, o trabalho existe e a
 * prova de conformidade não — e é a prova que o cliente guarda.
 */
export function isFinished(preparation: PmocExecutionPreparation): boolean {
  const execucao = preparation.existingExecution;
  return Boolean(
    execucao &&
    execucao.status === "COMPLETED" &&
    execucao.artifactExecution !== null,
  );
}

/* ------------------------------------------------------------------ */
/* O que falta                                                         */
/* ------------------------------------------------------------------ */

/**
 * O que impede de avançar, em frases.
 *
 * Lista e não booleano: "não é possível avançar" manda a pessoa procurar o que
 * está errado. Cada frase diz o campo e o que fazer.
 */
export function stepIssues(
  step: AttendanceStep,
  draft: AttendanceDraft,
  preparation: PmocExecutionPreparation,
  timeZone = DEFAULT_TIMEZONE,
): readonly string[] {
  const issues: string[] = [];

  switch (step) {
    case "escalar": {
      if (!draft.responsibleFieldTechnicianId) {
        issues.push("Escolha o técnico que vai atender este equipamento.");
      }
      /*
       * O bloqueio do servidor entra aqui como frase.
       *
       * Ele já traduziu os motivos — responsável técnico sem assinatura, plano
       * suspenso, equipamento inativo. Repetir a regra no navegador criaria uma
       * segunda autoridade; o que se faz é mostrar a dele.
       */
      if (!preparation.existingExecution && !preparation.eligibility.ready) {
        issues.push(
          "Não é possível iniciar esta execução. Confira os motivos acima.",
        );
      }
      break;
    }

    case "roteiro":
      if (
        (preparation.procedureGroups ?? []).some((grupo, group) =>
          grupo.items.some(
            (_, item) =>
              !isProcedureAnswered(
                draft.procedureResults[`${group}:${item}`],
                procedureFieldAt(grupo, item),
              ),
          ),
        )
      ) {
        issues.push(
          "Registre o resultado de cada atividade — marque, meça ou preencha — e justifique as exceções.",
        );
      }
      break;

    case "concluir":
    case "resumo":
      if (
        !draft.performedAt ||
        !Number.isFinite(
          instantFromLocalInput(draft.performedAt, timeZone).getTime(),
        )
      ) {
        issues.push("Informe a data e a hora da realização.");
      } else if (isFuture(draft.performedAt, Date.now(), timeZone)) {
        /* O servidor recusa data no futuro. Dizer aqui poupa a requisição e
           explica melhor que o 400 que voltaria. */
        issues.push(
          "A manutenção não pode ser registrada no futuro — ela ainda não aconteceu.",
        );
      }
      break;

    case "emitir":
      break;
  }

  return issues;
}

/**
 * A data escolhida está no futuro?
 *
 * Um minuto de tolerância, como o servidor: relógios de máquinas diferentes não
 * batem no segundo, e recusar por causa disso seria recusar o caminho correto.
 */
export function isFuture(
  local: string,
  now = Date.now(),
  timeZone = DEFAULT_TIMEZONE,
): boolean {
  const escolhido = instantFromLocalInput(local, timeZone).getTime();
  if (Number.isNaN(escolhido)) return false;
  return escolhido > now + 60_000;
}

/* ------------------------------------------------------------------ */
/* O que vai no pedido                                                 */
/* ------------------------------------------------------------------ */

export function startPayload(draft: AttendanceDraft) {
  return {
    responsibleFieldTechnicianId: draft.responsibleFieldTechnicianId!,
    /* Auxiliar igual ao responsável seria a mesma pessoa duas vezes; o servidor
       filtra, e mandar limpo evita depender disso. */
    auxiliaryTechnicianIds: draft.auxiliaryTechnicianIds.filter(
      (id) => id !== draft.responsibleFieldTechnicianId,
    ),
  };
}

export function completePayload(
  draft: AttendanceDraft,
  timeZone = DEFAULT_TIMEZONE,
) {
  return {
    performedAt: instantFromLocalInput(
      draft.performedAt,
      timeZone,
    ).toISOString(),
    procedureResults: draft.procedureResults,
    notes: draft.notes.trim() || undefined,
  };
}
