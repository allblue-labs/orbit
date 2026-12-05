import { describe, expect, it } from "vitest";
import {
  MAX_OPERATION_AMOUNT,
  operationInstant,
  operationStepIssues,
  parseOperationAmount,
  type OperationWizardFields,
  type ServiceItemDraft,
  activeServiceItems,
  amountToInput,
  parseServiceQuantity,
  quantityToInput,
  secondaryServicePayload,
  serviceItemIssues,
  serviceItemsPayload,
  serviceItemsTotal,
} from "./operation-wizard.model";

const valid: OperationWizardFields = {
  businessUnitId: "unit",
  title: "Visita técnica",
  code: "OS-001",
  kind: "MAINTENANCE",
  startLocal: "",
  endLocal: "",
  manualAmount: "",
};
const zone = "America/Recife";

describe("operation wizard", () => {
  it.each([
    ["", null],
    ["  ", null],
    ["0", 0],
    ["0,00", 0],
    ["1250,50", 1250.5],
    ["1.250,50", 1250.5],
    ["1250.50", 1250.5],
    ["1.250", 1250],
  ])("parses %s without confusing blank and zero", (input, result) => {
    expect(parseOperationAmount(input as string)).toBe(result);
  });
  it.each([
    "-1",
    "1,001",
    "1.2345",
    "abc",
    "Infinity",
    "1.2,34",
    "1,2,3",
    "R$ 10",
  ])("rejects invalid money %s", (value) => {
    expect(
      operationStepIssues(3, { ...valid, manualAmount: value }, zone),
    ).not.toEqual([]);
  });
  it("checks the database precision limit", () => {
    expect(
      operationStepIssues(
        3,
        { ...valid, manualAmount: String(MAX_OPERATION_AMOUNT) },
        zone,
      ),
    ).toEqual([]);
    expect(
      operationStepIssues(3, { ...valid, manualAmount: "1000000000000" }, zone),
    ).not.toEqual([]);
  });
  it("converts the chosen local timezone rather than the browser timezone", () => {
    expect(operationInstant("2026-10-21T09:00", zone)).toBe(
      "2026-10-21T12:00:00.000Z",
    );
  });
  it("accepts unscheduled operations and a start without an end", () => {
    expect(operationStepIssues(4, valid, zone)).toEqual([]);
    expect(
      operationStepIssues(
        2,
        { ...valid, startLocal: "2026-10-21T09:00" },
        zone,
      ),
    ).toEqual([]);
  });
  it("rejects an end without a start, or at/before its start", () => {
    expect(
      operationStepIssues(2, { ...valid, endLocal: "2026-10-21T08:00" }, zone),
    ).not.toEqual([]);
    for (const endLocal of ["2026-10-21T08:00", "2026-10-21T09:00"])
      expect(
        operationStepIssues(
          2,
          { ...valid, startLocal: "2026-10-21T09:00", endLocal },
          zone,
        ),
      ).not.toEqual([]);
  });
  it("validates each category and rechecks all required fields before confirmation", () => {
    const draft = {
      ...valid,
      title: "",
      businessUnitId: "",
      manualAmount: "-1",
    };
    expect(operationStepIssues(0, draft, zone)).toEqual([]);
    expect(operationStepIssues(1, draft, zone)).toHaveLength(1);
    expect(operationStepIssues(4, draft, zone)).toHaveLength(3);
  });
});

describe("serviço secundário no corpo", () => {
  const desligado = {
    secondaryEnabled: false,
    secondaryKind: "INSTALLATION",
    secondaryCustomerAddressId: "",
    secondarySameAddress: true,
    secondarySector: "",
  };
  const ligado = {
    secondaryEnabled: true,
    secondaryKind: "INSTALLATION",
    secondaryCustomerAddressId: "addr-2",
    secondarySameAddress: false,
    secondarySector: " Recepção ",
  };

  it("criando sem secundário, nada vai", () => {
    expect(secondaryServicePayload(desligado, "criar")).toEqual({});
  });

  it("editando sem secundário, pede a remoção", () => {
    expect(secondaryServicePayload(desligado, "editar")).toEqual({
      secondaryKind: null,
    });
  });

  it("com secundário, vai tipo, endereço e setor aparado", () => {
    expect(secondaryServicePayload(ligado, "criar")).toEqual({
      secondaryKind: "INSTALLATION",
      secondaryCustomerAddressId: "addr-2",
      secondarySector: "Recepção",
    });
  });

  it("no endereço do primeiro serviço, o endereço escolhido antes não vai", () => {
    expect(
      secondaryServicePayload(
        { ...ligado, secondarySameAddress: true },
        "editar",
      ),
    ).toEqual({
      secondaryKind: "INSTALLATION",
      secondaryCustomerAddressId: null,
      secondarySector: "Recepção",
    });
    expect(
      secondaryServicePayload(
        { ...ligado, secondarySameAddress: true },
        "criar",
      ),
    ).toEqual({
      secondaryKind: "INSTALLATION",
      secondaryCustomerAddressId: undefined,
      secondarySector: "Recepção",
    });
  });

  it("editando, endereço e setor vazios vão nulos para limpar", () => {
    expect(
      secondaryServicePayload(
        { ...ligado, secondaryCustomerAddressId: "", secondarySector: "  " },
        "editar",
      ),
    ).toEqual({
      secondaryKind: "INSTALLATION",
      secondaryCustomerAddressId: null,
      secondarySector: null,
    });
  });
});

describe("itens dos serviços da OS", () => {
  const item = (patch: Partial<ServiceItemDraft> = {}): ServiceItemDraft => ({
    key: "k",
    slot: "PRIMARY",
    description: "Visita",
    unit: "UN",
    quantity: "1",
    unitPrice: "100,00",
    ...patch,
  });

  it("soma linha a linha em centavos, aceitando vírgula", () => {
    expect(
      serviceItemsTotal([
        item({ quantity: "2", unitPrice: "150,00" }),
        item({ quantity: "1,5", unitPrice: "33,33" }),
      ]),
    ).toBe(350);
  });

  it("os itens do secundário só valem com o secundário ligado", () => {
    const itens = [item(), item({ key: "s", slot: "SECONDARY" })];
    expect(activeServiceItems(itens, false)).toHaveLength(1);
    expect(activeServiceItems(itens, true)).toHaveLength(2);
  });

  it("avulso exige descrição; quantidade e valor precisam ser válidos", () => {
    expect(serviceItemIssues([item()])).toEqual([]);
    expect(serviceItemIssues([item({ description: " " })])).toHaveLength(1);
    expect(
      serviceItemIssues([item({ catalogItemId: "c", description: "" })]),
    ).toEqual([]);
    expect(serviceItemIssues([item({ quantity: "0" })])).toHaveLength(1);
    expect(serviceItemIssues([item({ unitPrice: "" })])).toHaveLength(1);
  });

  it("o corpo leva o id do catálogo ou a descrição, com números", () => {
    expect(
      serviceItemsPayload([
        item({ catalogItemId: "c", quantity: "2", unitPrice: "150,00" }),
        item({
          slot: "SECONDARY",
          description: " Suporte ",
          unitPrice: "75,5",
        }),
      ]),
    ).toEqual([
      { slot: "PRIMARY", catalogItemId: "c", quantity: 2, unitPrice: 150 },
      {
        slot: "SECONDARY",
        description: "Suporte",
        quantity: 1,
        unitPrice: 75.5,
      },
    ]);
  });

  it("converte o que vem da API para os campos", () => {
    expect(amountToInput("150.00")).toBe("150,00");
    expect(amountToInput(null)).toBe("");
    expect(quantityToInput("1.500")).toBe("1,5");
    expect(parseServiceQuantity("1,2345")).toBeNaN();
  });
});
