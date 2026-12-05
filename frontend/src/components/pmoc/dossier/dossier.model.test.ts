import { describe, expect, it } from "vitest";
import {
  defaultDossierPeriod,
  dossierPeriodProblem,
  todayIn,
} from "./dossier.model";

describe("dossiê do PMOC — período", () => {
  it("sugere os últimos doze meses até hoje", () => {
    expect(defaultDossierPeriod("2026-12-05")).toEqual({
      from: "2025-12-06",
      to: "2026-12-05",
    });
  });

  it("aceita um período válido e recusa os inválidos com a frase certa", () => {
    const hoje = "2026-12-05";
    expect(
      dossierPeriodProblem({ from: "2026-01-01", to: hoje }, hoje),
    ).toBeNull();
    expect(dossierPeriodProblem({ from: "", to: hoje }, hoje)).toMatch(
      /duas datas/,
    );
    expect(
      dossierPeriodProblem({ from: "2026-02-30", to: hoje }, hoje),
    ).toMatch(/duas datas/);
    expect(
      dossierPeriodProblem({ from: hoje, to: "2026-01-01" }, hoje),
    ).toMatch(/posterior/);
    expect(
      dossierPeriodProblem({ from: "2026-01-01", to: "2026-12-06" }, hoje),
    ).toMatch(/futuro/);
    expect(
      dossierPeriodProblem({ from: "2020-01-01", to: hoje }, hoje),
    ).toMatch(/cinco anos/);
  });

  it("hoje é o dia do fuso da unidade, não o do navegador", () => {
    const quase = new Date("2026-12-06T02:30:00Z");
    expect(todayIn("America/Sao_Paulo", quase)).toBe("2026-12-05");
    expect(todayIn("UTC", quase)).toBe("2026-12-06");
  });
});
