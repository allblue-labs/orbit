import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "@/api/client";
import { connectService } from "./connect.service";

vi.mock("@/api/client", () => ({
  apiClient: {
    get: vi.fn().mockResolvedValue({}),
    post: vi.fn().mockResolvedValue({}),
    put: vi.fn().mockResolvedValue({}),
    patch: vi.fn().mockResolvedValue({}),
    postIdempotent: vi.fn().mockResolvedValue({}),
  },
}));

afterEach(() => vi.clearAllMocks());

it("envia a unidade ativa como escopo e omite quando não há seleção", async () => {
  await connectService.profile("unit-b");
  await connectService.profile(null);
  expect(vi.mocked(apiClient.get).mock.calls).toEqual([
    ["/connect/company/profile", { query: { businessUnitId: "unit-b" } }],
    ["/connect/company/profile", { query: undefined }],
  ]);
});

it("transições usam idempotência e concorrência otimista", async () => {
  await connectService.transition("unit-b", "publish", { expectedVersion: 4 });
  expect(apiClient.postIdempotent).toHaveBeenCalledWith(
    "/connect/company/profile/publish?businessUnitId=unit-b",
    { expectedVersion: 4 },
  );
});

it("o portal web não escreve localização nem áreas (só o app)", () => {
  const operations = Object.keys(connectService);
  expect(operations).not.toContain("locations");
  expect(operations).not.toContain("coverage");
  expect(operations).not.toContain("viewport");
});
