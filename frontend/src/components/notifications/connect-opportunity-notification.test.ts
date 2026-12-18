import { describe, expect, it } from "vitest";
import { notificationCategory } from "./notification-presentation";
import {
  readResourceReference,
  resourceHref,
} from "@/entities/resource-reference";

describe("notificação de oportunidade do Connect", () => {
  it("abre a oportunidade na caixa do Connect", () => {
    const id = "019a0000-0000-7000-8000-000000000001";
    const reference = readResourceReference({
      kind: "RECEIVED",
      entityType: "connect-opportunity",
      entityId: id,
      opportunityId: id,
    });
    expect(reference).not.toBeNull();
    expect(resourceHref(reference!)).toBe(`/connect?oportunidade=${id}`);
  });
});

describe("categoria no sino", () => {
  it.each([
    ["CONNECT_REQUEST_RECEIVED", "Nova oportunidade no Connect"],
    ["CONNECT_REQUEST_CANCELLED", "Oportunidade cancelada"],
  ])("traduz %s", (type, label) => {
    expect(notificationCategory(type!).label).toBe(label);
  });
});
