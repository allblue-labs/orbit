import { describe, expect, it } from "vitest";

import { ROUTES } from "@/lib/routes";
import {
  PMOC_GUIDELINES,
  PMOC_GUIDELINES_INDEX,
  type GuidelineBlock,
} from "./pmoc-guidelines.content";

function texts(blocks: readonly GuidelineBlock[]): string[] {
  return blocks.flatMap((block) => {
    switch (block.kind) {
      case "paragraph":
        return [block.text];
      case "list":
        return [...block.items];
      case "note":
        return [block.title, block.text];
      case "subsection":
        return [block.title, ...texts(block.blocks)];
    }
  });
}

const corpo = [
  PMOC_GUIDELINES.title,
  PMOC_GUIDELINES.summary,
  ...PMOC_GUIDELINES.sections.flatMap((s) => [s.title, ...texts(s.blocks)]),
  ...PMOC_GUIDELINES.references.flatMap((r) => [r.title, r.description]),
].join("\n");

const dia = /^\d{4}-\d{2}-\d{2}$/;

describe("Diretrizes de PMOC — fonte única", () => {
  it("é pública e fica fora das áreas protegidas", () => {
    expect(ROUTES.pmocGuidelines).toBe("/compliance/pmoc");
  });

  it("o índice cobre todas as seções, na ordem, com âncoras únicas", () => {
    const ids = PMOC_GUIDELINES_INDEX.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([
      ...PMOC_GUIDELINES.sections.map((s) => s.id),
      "referencias-oficiais",
    ]);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  it("tem data de revisão e de conferência de cada fonte", () => {
    expect(PMOC_GUIDELINES.revisedOn).toMatch(dia);
    for (const reference of PMOC_GUIDELINES.references)
      expect(reference.checkedOn).toMatch(dia);
  });

  it("só cita fontes oficiais, por HTTPS", () => {
    const oficiais = [
      "www.planalto.gov.br",
      "bvsms.saude.gov.br",
      "anvisalegis.datalegis.net",
      "www.abntcatalogo.com.br",
    ];
    for (const reference of PMOC_GUIDELINES.references)
      for (const link of reference.links) {
        const url = new URL(link.href);
        expect(url.protocol).toBe("https:");
        expect(oficiais).toContain(url.hostname);
      }
  });

  it("a RE nº 9/2003 aparece apenas como referência histórica, revogada pela RDC nº 886/2024", () => {
    const re9 = PMOC_GUIDELINES.references.find((r) =>
      r.title.includes("RE nº 9"),
    )!;
    expect(re9.status).toBe("historica");
    expect(re9.statusLabel).toMatch(/Revogada/);
    expect(re9.description).toMatch(/RDC nº 886\/2024/);
    const rdc = PMOC_GUIDELINES.references.find((r) =>
      r.title.includes("RDC Anvisa nº 886"),
    )!;
    expect(rdc.description).toMatch(/art\. 3º, inciso XI/);
  });

  it("não promete certificação, conformidade integral, aprovação pública nem assinatura qualificada", () => {
    const promessas = [
      /(Orbit|plataforma) (é |está )?certificad/i,
      /emite (um |o )?certificado/i,
      /(?<!não )certifica /i,
      /(?<!não )garante (a )?conformidade/i,
      /100% (em )?conformidade/i,
      /aprovad[oa] pel[oa] (Anvisa|vigilância|órgão)/i,
      /(?<!não )oferece assinatura (digital )?qualificada/i,
      /(?<!não )(são|é) assinaturas? digita(l|is) qualificadas?/i,
      /(?<!não )substitui (o registro|a ART|o TRT)/i,
    ];
    for (const promessa of promessas) expect(corpo).not.toMatch(promessa);
    expect(corpo).toMatch(/não certifica instalações/);
    expect(corpo).toMatch(/não garante a conformidade integral/);
  });

  it("não fixa limites nem periodicidades numéricas", () => {
    const valores = [
      /µg\/m³|ug\/m3|ppm|UFC|°C|m\/s/i,
      /\b(mensal|trimestral|semestral|anual)(mente)?\b/i,
    ];
    for (const valor of valores) expect(corpo).not.toMatch(valor);
  });

  it("diz que a referência à ART/TRT não é emissão nem validação no conselho", () => {
    expect(corpo).toMatch(
      /não emite, não consulta e não valida esse registro junto ao conselho/,
    );
    expect(corpo).toMatch(
      /aceite explícito se aplica aos planos com revisão habilitada/,
    );
  });
});
