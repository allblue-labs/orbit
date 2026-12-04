import { describe, expect, it } from "vitest";

import {
  completedMessage,
  formatWhatsappNumber,
  scheduledMessage,
  whatsappNumber,
  whatsappUrl,
} from "./whatsapp-message";

describe("o número do cliente para o WhatsApp", () => {
  it("aceita o número como o cadastro guarda e põe o 55", () => {
    expect(whatsappNumber("(81) 99876-5432")).toBe("5581998765432");
    expect(whatsappNumber("81 3456-7890")).toBe("558134567890");
    expect(whatsappNumber("081998765432")).toBe("5581998765432");
  });

  it("mantém o DDI informado", () => {
    expect(whatsappNumber("+55 81 99876-5432")).toBe("5581998765432");
    expect(whatsappNumber("5581998765432")).toBe("5581998765432");
    expect(whatsappNumber("+1 415 555 0100")).toBe("14155550100");
  });

  it("recusa o que não dá para ter certeza", () => {
    expect(whatsappNumber("")).toBeNull();
    expect(whatsappNumber(null)).toBeNull();
    expect(whatsappNumber("99876-5432")).toBeNull();
    expect(whatsappNumber("ramal 12")).toBeNull();
  });

  it("mostra o destino legível e monta o link com o texto", () => {
    expect(formatWhatsappNumber("5581998765432")).toBe("(81) 99876-5432");
    expect(formatWhatsappNumber("558134567890")).toBe("(81) 3456-7890");
    expect(whatsappUrl("5581998765432", "Olá & até")).toBe(
      "https://wa.me/5581998765432?text=Ol%C3%A1%20%26%20at%C3%A9",
    );
  });
});

describe("os textos prontos", () => {
  const base = {
    organizationName: "Clima Norte",
    customerName: "Clínica Sol",
    title: "Manutenção preventiva",
    kindLabel: "Manutenção",
    reference: "OS-000087",
    timeZone: "America/Recife",
    address: "Rua das Flores, 10 - Recife/PE",
    technicianName: "Eduardo",
    assets: ["Split sala 1", "Split recepção"],
  };

  it("o agendamento traz data no fuso da organização e os dados do atendimento", () => {
    const texto = scheduledMessage({
      ...base,
      scheduledStart: "2026-12-10T17:00:00.000Z",
    });
    expect(texto).toContain(
      "Olá, Clínica Sol! Tudo bem? Aqui é da *Clima Norte*.",
    );
    expect(texto).toContain("*Data:* quinta-feira, 10/12/2026 às 14:00");
    expect(texto).toContain("*Ordem de serviço:* OS-000087");
    expect(texto).toContain("*Equipamentos:* Split sala 1, Split recepção");
  });

  it("sem data, não inventa uma", () => {
    const texto = scheduledMessage({ title: "Visita técnica" });
    expect(texto).toContain("*Data:* a combinar");
    expect(texto).not.toContain("Técnico");
    expect(texto.startsWith("Olá! Tudo bem?")).toBe(true);
  });

  it("a conclusão só cita o PDF quando ele vai junto", () => {
    const contexto = { ...base, completedAt: "2026-12-10T19:30:00.000Z" };
    expect(completedMessage(contexto)).not.toContain("PDF");
    expect(completedMessage(contexto, { withDocument: true })).toContain(
      "Segue em anexo o relatório do atendimento (PDF).",
    );
    expect(completedMessage(contexto)).toContain(
      "*Concluído em:* quinta-feira, 10/12/2026 às 16:30",
    );
  });
});
