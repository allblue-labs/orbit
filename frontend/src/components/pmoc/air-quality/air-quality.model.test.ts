import { describe, expect, it } from "vitest";

import type { PmocAirQualityAssessmentReadModel } from "@/types/contracts/modules/pmoc/pmoc-air-quality.read-models";

import {
  assessmentPayload,
  emptyMeasurement,
  findLaboratory,
  formatLimit,
  laboratorySuggestions,
  limitReferenceSuggestions,
  limitFromDraft,
  parseDecimal,
  REPORT_STAGE,
  reportStage,
  type AssessmentDraft,
} from "./air-quality.model";

const base = (): AssessmentDraft => ({
  collectedAt: "2026-11-30T09:30",
  collector: "ME",
  collectorName: "",
  laboratoryName: "  Lab Ar Limpo ",
  laboratoryAccreditation: "",
  reportNumber: "LAU-1",
  referenceStandard: "",
  notes: "",
  measurements: [
    {
      ...emptyMeasurement("m0", "env-1"),
      value: "1.180",
      method: "Sensor NDIR",
    },
  ],
});

describe("qualidade do ar · modelo da tela", () => {
  it("lê números em português, com até quatro casas", () => {
    expect(parseDecimal("52,5")).toBe(52.5);
    expect(parseDecimal("1.180,25")).toBe(1180.25);
    expect(parseDecimal("1180.5")).toBe(1180.5);
    expect(parseDecimal("1.180")).toBe(1180);
    expect(parseDecimal("12.345.678")).toBe(12345678);
    expect(parseDecimal("0.125")).toBe(0.125);
    expect(parseDecimal("52.5")).toBe(52.5);
    expect(parseDecimal("1,2,3")).toBeNull();
    expect(parseDecimal("-3")).toBe(-3);
    expect(parseDecimal("0,12345")).toBeNull();
    expect(parseDecimal("abc")).toBeNull();
    expect(parseDecimal("  ")).toBeNull();
  });

  it("limite: vazio é ausência; incompleto vira mensagem", () => {
    expect(limitFromDraft({ min: "", max: "", reference: "" })).toBeUndefined();
    expect(limitFromDraft({ min: "", max: "", reference: "NBR" })).toMatch(
      /mínimo, o máximo/,
    );
    expect(limitFromDraft({ min: "70", max: "40", reference: "NBR" })).toMatch(
      /maior que o máximo/,
    );
    expect(limitFromDraft({ min: "", max: "1000", reference: "" })).toMatch(
      /referência técnica/,
    );
    expect(
      limitFromDraft({ min: "40", max: "65", reference: " Critério do RT " }),
    ).toEqual({ min: 40, max: 65, reference: "Critério do RT" });
  });

  it("monta o registro com o usuário da sessão como coletor", () => {
    const resultado = assessmentPayload(base(), {
      userId: "u-1",
      canDefineLimits: false,
    });
    expect(resultado).toEqual({
      payload: expect.objectContaining({
        collectorUserId: "u-1",
        laboratoryName: "Lab Ar Limpo",
        reportNumber: "LAU-1",
        measurements: [
          expect.objectContaining({
            environmentId: "env-1",
            parameter: "CO2",
            value: 1180,
            unit: "ppm",
            method: "Sensor NDIR",
          }),
        ],
      }),
    });
    if ("payload" in resultado) {
      expect(resultado.payload).not.toHaveProperty("collectorName");
      expect(new Date(resultado.payload.collectedAt).toISOString()).toBe(
        resultado.payload.collectedAt,
      );
    }
  });

  it("quem não é RT não envia limite, mesmo preenchido", () => {
    const draft = base();
    draft.measurements[0]!.limit = { min: "", max: "1000", reference: "NBR" };
    const comum = assessmentPayload(draft, {
      userId: "u-1",
      canDefineLimits: false,
    });
    const rt = assessmentPayload(draft, {
      userId: "u-1",
      canDefineLimits: true,
    });
    expect(
      "payload" in comum && comum.payload.measurements[0],
    ).not.toHaveProperty("limit");
    expect("payload" in rt && rt.payload.measurements[0]?.limit).toEqual({
      max: 1000,
      reference: "NBR",
    });
  });

  it("lista o que falta, por medição", () => {
    const draft = base();
    draft.collector = "THIRD_PARTY";
    draft.collectedAt = "2999-01-01T00:00";
    draft.measurements = [
      { ...emptyMeasurement("m0"), parameter: "OTHER", unit: "" },
    ];
    const resultado = assessmentPayload(draft, {
      userId: null,
      canDefineLimits: false,
    });
    expect(resultado).toEqual({
      problems: [
        "A data da coleta não pode estar no futuro.",
        "Informe quem fez a coleta.",
        "Medição 1: escolha o ambiente.",
        "Medição 1: informe o valor com até quatro casas decimais.",
        "Medição 1: informe a unidade.",
        "Medição 1: escolha o método de coleta ou análise.",
        "Medição 1: informe o nome do parâmetro.",
      ],
    });
  });

  it("descreve o limite como o RT o declarou", () => {
    expect(formatLimit({ min: 40, max: 65 }, "%")).toBe("40 – 65 %");
    expect(formatLimit({ min: null, max: 1000 }, "ppm")).toBe("≤ 1.000 ppm");
    expect(formatLimit({ min: 10, max: null }, "")).toBe("≥ 10");
  });

  it("coletor da equipe vai pelo id; sem escolher, a tela pede", () => {
    const draft = { ...base(), collector: "MEMBER" as const };
    expect(
      assessmentPayload(draft, { userId: "u-1", canDefineLimits: false }),
    ).toEqual({ problems: ["Escolha quem da equipe fez a coleta."] });
    const ok = assessmentPayload(
      { ...draft, collectorUserId: "u-2" },
      { userId: "u-1", canDefineLimits: false },
    );
    expect("payload" in ok && ok.payload.collectorUserId).toBe("u-2");
  });

  it("sem laudo de laboratório, os dados do laudo não seguem", () => {
    const r = assessmentPayload(
      { ...base(), hasLabReport: false },
      { userId: "u-1", canDefineLimits: false },
    );
    expect("payload" in r && r.payload).not.toHaveProperty("laboratoryName");
    expect("payload" in r && r.payload).not.toHaveProperty("reportNumber");
  });

  it("sugere os laboratórios do plano com os dados do laudo mais recente", () => {
    const avaliacao = (
      over: Partial<PmocAirQualityAssessmentReadModel>,
    ): PmocAirQualityAssessmentReadModel =>
      ({
        status: "RECORDED",
        laboratoryAccreditation: null,
        referenceStandard: null,
        reportNumber: null,
        measurements: [],
        ...over,
      }) as PmocAirQualityAssessmentReadModel;
    const lista = [
      avaliacao({
        collectedAt: "2026-06-01T10:00:00Z",
        laboratoryName: "Lab Ar Limpo",
        laboratoryAccreditation: "CRL 0001",
        reportNumber: "LAU-10",
      }),
      avaliacao({
        collectedAt: "2026-11-01T10:00:00Z",
        laboratoryName: "lab ar limpo ",
        laboratoryAccreditation: "CRL 0001",
        reportNumber: "LAU-22",
        measurements: [
          { limit: { reference: "Critério do RT" } },
        ] as PmocAirQualityAssessmentReadModel["measurements"],
      }),
      avaliacao({
        collectedAt: "2026-12-01T10:00:00Z",
        laboratoryName: "Lab Anulado",
        status: "VOIDED",
      }),
      avaliacao({ collectedAt: "2026-12-02T10:00:00Z", laboratoryName: null }),
    ];
    const sugestoes = laboratorySuggestions(lista);
    expect(sugestoes).toEqual([
      {
        name: "lab ar limpo",
        accreditation: "CRL 0001",
        referenceStandard: null,
        lastReportNumber: "LAU-22",
      },
    ]);
    expect(findLaboratory(sugestoes, " LAB AR LIMPO")?.lastReportNumber).toBe(
      "LAU-22",
    );
    expect(findLaboratory(sugestoes, "")).toBeUndefined();
    expect(limitReferenceSuggestions(lista)).toEqual(["Critério do RT"]);
  });
});

describe("etapa do laudo", () => {
  const laudo = (
    over: Partial<NonNullable<PmocAirQualityAssessmentReadModel["report"]>>,
  ): NonNullable<PmocAirQualityAssessmentReadModel["report"]> => ({
    artifactExecutionId: "e",
    code: "QAI-1",
    status: "DRAFT",
    renderStatus: "NOT_RENDERED",
    approvedAt: null,
    outdated: false,
    ...over,
  });

  it("sem laudo, em preparo e no modelo anterior", () => {
    expect(reportStage(null)).toBe("none");
    expect(reportStage(laudo({}))).toBe("draft");
    expect(reportStage(laudo({ outdated: true }))).toBe("outdated");
  });

  it("aprovado não é emitido: o PDF ainda é gerado", () => {
    const aprovado = laudo({
      status: "APPROVED",
      approvedAt: "2026-12-05T12:00:00.000Z",
    });
    expect(reportStage(aprovado)).toBe("approved");
    expect(reportStage(aprovado, "PENDING")).toBe("rendering");
    expect(reportStage(aprovado, "RENDERING")).toBe("rendering");
    expect(reportStage(aprovado, "FAILED")).toBe("failed");
    expect(reportStage(aprovado, "READY")).toBe("issued");
  });

  it("o estado do arquivo vindo do render prevalece sobre o da visão", () => {
    expect(
      reportStage(
        laudo({ status: "APPROVED", renderStatus: "PENDING" }),
        "READY",
      ),
    ).toBe("issued");
    expect(REPORT_STAGE.issued.label).toBe("Laudo emitido");
  });
});
