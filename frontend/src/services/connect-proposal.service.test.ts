import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "@/api/client";
import { connectProposalService, formatBRL } from "./connect-proposal.service";

vi.mock("@/api/client", () => ({
  apiClient: {
    get: vi.fn().mockResolvedValue({ items: [] }),
    post: vi.fn().mockResolvedValue({}),
    patch: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue(undefined),
  },
}));

afterEach(() => vi.clearAllMocks());

it("formata BRL a partir do texto decimal do servidor, sem ponto flutuante", () => {
  expect(formatBRL("0.00")).toBe("R$ 0,00");
  expect(formatBRL("15.08")).toBe("R$ 15,08");
  expect(formatBRL("1234567.5")).toBe("R$ 1.234.567,50");
  expect(formatBRL("9999999.99")).toBe("R$ 9.999.999,99");
  expect(formatBRL("-35.00")).toBe("-R$ 35,00");
});

it("rascunho salva com a versão da linha; envio e retirada não mandam totais", async () => {
  const content = {
    kind: "SERVICE_QUOTE" as const,
    title: "Limpeza",
    items: [],
  };
  await connectProposalService.update("p1", 3, content);
  await connectProposalService.send("p1");
  await connectProposalService.withdraw("p1");
  expect(vi.mocked(apiClient.patch).mock.calls).toEqual([
    ["/connect/company/proposals/p1", { expectedRowVersion: 3, content }],
  ]);
  expect(vi.mocked(apiClient.post).mock.calls).toEqual([
    ["/connect/company/proposals/p1/send", {}],
    ["/connect/company/proposals/p1/withdraw", {}],
  ]);
});

it("contratações filtram pela oportunidade", async () => {
  await connectProposalService.contracts("o1");
  expect(apiClient.get).toHaveBeenCalledWith("/connect/company/contracts", {
    query: { opportunityId: "o1" },
  });
});
