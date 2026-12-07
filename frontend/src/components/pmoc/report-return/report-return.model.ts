/**
 * Correção de um relatório devolvido pelo RT — decisões de dados da tela.
 *
 * O servidor recusa correção vazia e resultado incompleto; aqui a tela só
 * evita mandar o que não mudou e explica o que falta antes de enviar.
 */
import type {
  PmocProcedureField,
  PmocProcedureResult,
  PmocProcedureResults,
} from "@/types/contracts/modules/pmoc/pmoc.read-models";
import {
  isProcedureAnswered,
  parseMeasurement,
} from "../attendance/attendance.model";
import type { CorrectPmocReportInput } from "@/types/contracts/modules/pmoc/pmoc-report-return.read-models";

export const RETURN_REASON_MIN = 10;

/**
 * O ponto de partida da correção: os resultados que o RT leu.
 *
 * Execuções antigas guardavam só sim/não. "Sim" vira Realizado; "não" fica em
 * branco, porque o resultado atual exige justificativa e ela não existe.
 */
export function initialResults(execution: {
  procedureResults: PmocProcedureResults;
  procedureAnswers: Record<string, boolean>;
}): PmocProcedureResults {
  if (Object.keys(execution.procedureResults).length)
    return { ...execution.procedureResults };
  return Object.fromEntries(
    Object.entries(execution.procedureAnswers)
      .filter(([, value]) => value === true)
      .map(([key]) => [key, { status: "PERFORMED" } as PmocProcedureResult]),
  );
}

/** "12,5" digitado é o mesmo 12.5 que o servidor devolveu. */
const sameValue = (a: unknown, b: unknown) => {
  if (typeof a === "string" && typeof b === "string")
    return a.trim() === b.trim();
  if (typeof a === "number" || typeof b === "number")
    return parseMeasurement(a) === parseMeasurement(b);
  return a === b;
};

const same = (a?: PmocProcedureResult, b?: PmocProcedureResult) =>
  a?.status === b?.status &&
  (a?.reason ?? "").trim() === (b?.reason ?? "").trim() &&
  sameValue(a?.value, b?.value);

const CHECK: PmocProcedureField = { type: "CHECK", required: true };

/**
 * O que enviar, ou a frase que explica por que ainda não.
 *
 * `keys` são as chaves do roteiro congelado (`grupo:item`): todas precisam de
 * resultado, e todo resultado diferente de Realizado precisa de justificativa.
 */
export function correctionPayload(input: {
  keys: readonly string[];
  /** O tipo de cada chave; ausente é de marcar. */
  fields?: Readonly<Record<string, PmocProcedureField>>;
  originalResults: PmocProcedureResults;
  originalNotes: string | null;
  results: PmocProcedureResults;
  notes: string;
}): CorrectPmocReportInput | string {
  const payload: {
    procedureResults?: PmocProcedureResults;
    notes?: string | null;
  } = {};
  const resultsChanged = input.keys.some(
    (key) => !same(input.originalResults[key], input.results[key]),
  );
  if (resultsChanged) {
    const field = (key: string) => input.fields?.[key] ?? CHECK;
    const faltando = input.keys.filter(
      (key) =>
        !input.results[key] &&
        !(field(key).type !== "CHECK" && !field(key).required),
    );
    if (faltando.length)
      return "Informe o resultado de todas as atividades do roteiro.";
    const incompletas = input.keys.filter(
      (key) => !isProcedureAnswered(input.results[key], field(key)),
    );
    if (incompletas.length)
      return "Justifique as atividades não realizadas ou não aplicáveis e preencha as medições e anotações.";
    payload.procedureResults = Object.fromEntries(
      input.keys.flatMap((key) => {
        const r = input.results[key];
        if (!r) return [];
        return [
          [
            key,
            r.status !== "PERFORMED"
              ? { status: r.status, reason: (r.reason ?? "").trim() }
              : r.value === undefined
                ? { status: r.status }
                : {
                    status: r.status,
                    value:
                      typeof r.value === "string" ? r.value.trim() : r.value,
                  },
          ],
        ];
      }),
    );
  }
  const notes = input.notes.trim();
  if (notes !== (input.originalNotes ?? "").trim())
    payload.notes = notes || null;
  if (!Object.keys(payload).length)
    return "Nada mudou em relação ao relatório devolvido.";
  return payload;
}
