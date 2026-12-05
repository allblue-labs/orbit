import { describe, expect, it } from "vitest";

import {
  documentationDraft,
  documentationIsValid,
  documentationPayload,
  emptyEnvironment,
} from "./pmoc-documentation-fields";
import { EMERGENCY_GUIDANCE } from "./pmoc-form-options";

describe("documentação técnica do PMOC", () => {
  it("reenvia o id de cada ambiente para o servidor manter a identidade", () => {
    const draft = documentationDraft({
      environments: [
        { id: "a", name: "Recepção", areaM2: 40 },
        { id: "b", name: "Copa" },
      ],
    });
    draft.environments[0]!.name = "Recepção principal";
    draft.environments.push({ ...emptyEnvironment, name: "Depósito" });

    const payload = documentationPayload(draft);
    expect(payload.environments?.map((item) => item.id)).toEqual([
      "a",
      "b",
      undefined,
    ]);
    expect(payload.environments?.[0]).toMatchObject({
      id: "a",
      name: "Recepção principal",
      areaM2: 40,
    });
    /* Ambiente novo não leva a chave `id`: quem cria a identidade é o servidor. */
    expect(payload.environments?.[2]).not.toHaveProperty("id");
  });

  it("uso do ambiente: opção da lista volta marcada; texto próprio vai para «Outro uso»", () => {
    const draft = documentationDraft({
      environments: [
        { id: "a", name: "Recepção", activity: "Sala de reunião" },
        { id: "b", name: "Ateliê", activity: "Ateliê de costura" },
        { id: "c", name: "Copa" },
      ],
    });
    expect(draft.environments.map((item) => item.activityChoice)).toEqual([
      "Sala de reunião",
      "__other__",
      "",
    ]);
    expect(draft.environments[1]!.activityOther).toBe("Ateliê de costura");
    expect(
      documentationPayload(draft).environments?.map((item) => item.activity),
    ).toEqual(["Sala de reunião", "Ateliê de costura", undefined]);
  });

  it("«Outro uso» sem descrição não deixa salvar", () => {
    const draft = documentationDraft({ environments: [{ name: "Sala" }] });
    draft.environments[0]!.activityChoice = "__other__";
    expect(documentationIsValid(draft)).toBe(false);
    draft.environments[0]!.activityOther = "Estúdio";
    expect(documentationIsValid(draft)).toBe(true);
  });

  it("orientações de emergência: marcadas em linhas, depois o texto livre, e o caminho de volta", () => {
    const [primeira, , terceira] = EMERGENCY_GUIDANCE;
    const draft = documentationDraft({});
    draft.emergencySelected = [terceira, primeira];
    draft.emergencyOther = "Plantão: ramal 200";
    const texto = documentationPayload(draft).emergencyProcedures;
    expect(texto).toBe(`${primeira}\n${terceira}\nPlantão: ramal 200`);

    const relido = documentationDraft({ emergencyProcedures: texto });
    expect(relido.emergencySelected).toEqual([primeira, terceira]);
    expect(relido.emergencyOther).toBe("Plantão: ramal 200");
  });

  it("texto antigo de orientações continua inteiro em «Outras orientações»", () => {
    const antigo = "Desligar o disjuntor geral.\nLigar para 0800.";
    const draft = documentationDraft({ emergencyProcedures: antigo });
    expect(draft.emergencySelected).toEqual([]);
    expect(draft.emergencyOther).toBe(antigo);
    expect(documentationPayload(draft).emergencyProcedures).toBe(antigo);
  });
});
