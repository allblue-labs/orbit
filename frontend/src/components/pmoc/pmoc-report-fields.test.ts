import { describe, expect, it } from "vitest";
import { pmocReportChanges, pmocReportDraft } from "./pmoc-report-fields";

describe("dados do relatório de execução do PMOC", () => {
  it("envia o local, o escopo e os tipos de serviço preenchidos na criação", () => {
    expect(
      pmocReportChanges({
        location: " Unidade Norte, sala 12 ",
        scope: " Manutenção dos equipamentos do térreo. ",
        serviceTypes: "Higienização\n\n Troca de filtros\nHigienização",
      }),
    ).toEqual({
      serviceLocation: { address: "Unidade Norte, sala 12" },
      scope: { description: "Manutenção dos equipamentos do térreo." },
      serviceTypes: ["Higienização", "Troca de filtros"],
    });
  });

  it("preserva o endereço estruturado e envia somente os dados alterados na edição", () => {
    const original = pmocReportDraft({
      serviceLocation: {
        street: "Rua das Acácias",
        number: "150",
        city: "Recife",
      },
      scope: { description: "Manutenção de climatização" },
      serviceTypes: ["Higienização"],
      procedure: {},
      schedulingPaused: false,
      reviewRequired: false,
    });
    expect(original.location).toContain("Rua das Acácias, 150");
    expect(pmocReportChanges(original, original)).toEqual({});
    expect(
      pmocReportChanges({ ...original, scope: "", serviceTypes: "" }, original),
    ).toEqual({ scope: {}, serviceTypes: [] });
  });

  it("tipos de serviço: os da lista voltam marcados e os demais ficam em «Outros»", () => {
    const original = pmocReportDraft({
      serviceLocation: null,
      scope: null,
      serviceTypes: [
        "Torre de resfriamento",
        "Manutenção corretiva",
        "Manutenção preventiva",
      ],
      procedure: {},
      schedulingPaused: false,
      reviewRequired: false,
    });
    expect(original.serviceTypeOptions).toEqual([
      "Manutenção preventiva",
      "Manutenção corretiva",
    ]);
    expect(original.serviceTypes).toBe("Torre de resfriamento");
    /* Reordenar não é mudança: a lista final segue a ordem das opções. */
    expect(pmocReportChanges(original, original)).toEqual({});
    expect(
      pmocReportChanges(
        {
          ...original,
          serviceTypeOptions: ["Limpeza ou troca de filtros"],
        },
        original,
      ),
    ).toEqual({
      serviceTypes: ["Limpeza ou troca de filtros", "Torre de resfriamento"],
    });
  });
});
