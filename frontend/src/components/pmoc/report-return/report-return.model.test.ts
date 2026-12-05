import { describe, expect, it } from "vitest";

import { correctionPayload, initialResults } from "./report-return.model";

const keys = ["0:0", "0:1"];
const original = {
  "0:0": { status: "PERFORMED" as const },
  "0:1": { status: "PERFORMED" as const },
};

describe("correção do relatório devolvido · modelo", () => {
  it("parte do que o RT leu; legado sim/não vira Realizado ou em branco", () => {
    expect(
      initialResults({ procedureResults: original, procedureAnswers: {} }),
    ).toEqual(original);
    expect(
      initialResults({
        procedureResults: {},
        procedureAnswers: { "0:0": true, "0:1": false },
      }),
    ).toEqual({ "0:0": { status: "PERFORMED" } });
  });

  it("não envia o que não mudou", () => {
    expect(
      correctionPayload({
        keys,
        originalResults: original,
        originalNotes: "ok",
        results: original,
        notes: " ok ",
      }),
    ).toMatch(/Nada mudou/);
  });

  it("exige todos os resultados e justificativa", () => {
    const base = {
      keys,
      originalResults: original,
      originalNotes: null,
      notes: "",
    };
    expect(
      correctionPayload({ ...base, results: { "0:0": original["0:0"] } }),
    ).toMatch(/todas as atividades/);
    expect(
      correctionPayload({
        ...base,
        results: {
          ...original,
          "0:1": { status: "NOT_PERFORMED", reason: " " },
        },
      }),
    ).toMatch(/Justifique/);
  });

  it("envia resultados completos e observação só quando mudam", () => {
    expect(
      correctionPayload({
        keys,
        originalResults: original,
        originalNotes: "ok",
        results: {
          ...original,
          "0:1": { status: "NOT_PERFORMED", reason: " Peça em falta " },
        },
        notes: "ok",
      }),
    ).toEqual({
      procedureResults: {
        "0:0": { status: "PERFORMED" },
        "0:1": { status: "NOT_PERFORMED", reason: "Peça em falta" },
      },
    });
    expect(
      correctionPayload({
        keys,
        originalResults: original,
        originalNotes: "ok",
        results: original,
        notes: "",
      }),
    ).toEqual({ notes: null });
  });
});
