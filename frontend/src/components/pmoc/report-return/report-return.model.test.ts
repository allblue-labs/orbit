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

  it("medição e opção pedem valor; a medição opcional pode ficar vazia", () => {
    const fields = {
      "0:0": { type: "NUMBER" as const, required: true },
      "0:1": { type: "NUMBER" as const, required: false },
      "0:2": {
        type: "SELECT" as const,
        options: ["Nenhum", "Suspeita"],
        required: true,
      },
    };
    const base = {
      keys: ["0:0", "0:1", "0:2"],
      fields,
      originalResults: {},
      originalNotes: null,
      notes: "",
    };
    expect(
      correctionPayload({
        ...base,
        results: {
          "0:0": { status: "PERFORMED", value: "abc" },
          "0:2": { status: "PERFORMED", value: "Nenhum" },
        },
      }),
    ).toContain("medições");
    expect(
      correctionPayload({
        ...base,
        results: {
          "0:0": { status: "PERFORMED", value: " 12,5 " },
          "0:2": { status: "PERFORMED", value: "Nenhum" },
        },
      }),
    ).toEqual({
      procedureResults: {
        "0:0": { status: "PERFORMED", value: "12,5" },
        "0:2": { status: "PERFORMED", value: "Nenhum" },
      },
    });
    /* "12,5" é o 12.5 que o servidor devolveu: nada mudou. */
    expect(
      correctionPayload({
        ...base,
        originalResults: { "0:0": { status: "PERFORMED", value: 12.5 } },
        results: { "0:0": { status: "PERFORMED", value: "12,5" } },
      }),
    ).toContain("Nada mudou");
  });
});
