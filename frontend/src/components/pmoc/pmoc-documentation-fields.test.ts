import { describe, expect, it } from "vitest";

import {
  documentationDraft,
  documentationPayload,
} from "./pmoc-documentation-fields";

describe("documentação técnica do PMOC", () => {
  it("reenvia o id de cada ambiente para o servidor manter a identidade", () => {
    const draft = documentationDraft({
      environments: [
        { id: "a", name: "Recepção", areaM2: 40 },
        { id: "b", name: "Copa" },
      ],
    });
    draft.environments[0]!.name = "Recepção principal";
    draft.environments.push({
      name: "Depósito",
      activity: "",
      fixedOccupants: "",
      floatingOccupants: "",
      areaM2: "",
      thermalLoadBtuH: "",
    });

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
});
