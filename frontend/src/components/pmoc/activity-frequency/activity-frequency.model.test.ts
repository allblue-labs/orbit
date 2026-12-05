import { describe, expect, it } from "vitest";

import {
  PLANO,
  describeEvery,
  frequencyPayload,
  joinBasis,
  OUTRA_FONTE,
  splitBasis,
} from "./activity-frequency.model";

const atividade = { group: "Evaporadora", label: "Limpar bandeja" };

describe("periodicidade por atividade · modelo da tela", () => {
  it("traduz ciclos para o calendário do plano", () => {
    const mensal = { amount: 1, unit: "MONTHS" };
    expect(describeEvery(1, mensal)).toBe("Todo ciclo (a cada 1 mês)");
    expect(describeEvery(3, mensal)).toBe("A cada 3 ciclos (a cada 3 meses)");
    expect(describeEvery(2, { amount: 6, unit: "MONTHS" })).toBe(
      "A cada 2 ciclos (a cada 12 meses)",
    );
  });

  it("exige inteiro entre 1 e 60 e fundamento técnico", () => {
    const base = { scope: PLANO, everyCycles: "3", technicalBasis: "Manual" };
    expect(frequencyPayload(atividade, { ...base, everyCycles: "0" })).toMatch(
      /entre 1 e 60/,
    );
    expect(
      frequencyPayload(atividade, { ...base, everyCycles: "2.5" }),
    ).toMatch(/entre 1 e 60/);
    expect(
      frequencyPayload(atividade, { ...base, technicalBasis: " " }),
    ).toMatch(/fundamento/);
  });

  it("padrão do plano não envia cobertura; equipamento envia", () => {
    expect(
      frequencyPayload(atividade, {
        scope: PLANO,
        everyCycles: " 3 ",
        technicalBasis: " Manual do fabricante ",
      }),
    ).toEqual({
      group: "Evaporadora",
      label: "Limpar bandeja",
      everyCycles: 3,
      technicalBasis: "Manual do fabricante",
    });
    expect(
      frequencyPayload(atividade, {
        scope: "cov-1",
        everyCycles: "1",
        technicalBasis: "Ambiente úmido",
      }),
    ).toMatchObject({ coverageId: "cov-1", everyCycles: 1 });
  });

  it("fundamento: fonte da lista + trecho, e o caminho de volta", () => {
    expect(joinBasis("Manual do fabricante", " seção 7.2 ")).toBe(
      "Manual do fabricante — seção 7.2",
    );
    expect(joinBasis("ABNT NBR 13971", "")).toBe("ABNT NBR 13971");
    expect(joinBasis(OUTRA_FONTE, " Histórico de falhas do cliente ")).toBe(
      "Histórico de falhas do cliente",
    );
    expect(joinBasis("", "solto")).toBe("");
    expect(splitBasis("Manual do fabricante — seção 7.2")).toEqual({
      source: "Manual do fabricante",
      detail: "seção 7.2",
    });
    expect(splitBasis("ABNT NBR 13971")).toEqual({
      source: "ABNT NBR 13971",
      detail: "",
    });
    /* Texto gravado antes da lista continua inteiro, em "Outra fonte". */
    expect(splitBasis("Manual, seção 7.2; NBR 13971:2014")).toEqual({
      source: OUTRA_FONTE,
      detail: "Manual, seção 7.2; NBR 13971:2014",
    });
  });
});
