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

describe("aviso de mensagem (CN-04)", () => {
  it("abre a oportunidade, onde fica a conversa", () => {
    const id = "019a0000-0000-7000-8000-000000000002";
    const reference = readResourceReference({
      kind: "CONNECT_MESSAGE_RECEIVED",
      entityType: "connect-opportunity",
      entityId: id,
      conversationId: "019a0000-0000-7000-8000-000000000003",
    });
    expect(resourceHref(reference!)).toBe(`/connect?oportunidade=${id}`);
  });
});

describe("categoria no sino", () => {
  it.each([
    ["CONNECT_REQUEST_RECEIVED", "Nova oportunidade no Connect"],
    ["CONNECT_REQUEST_CANCELLED", "Oportunidade cancelada"],
    ["CONNECT_MESSAGE_RECEIVED", "Nova mensagem no Connect"],
  ])("traduz %s", (type, label) => {
    expect(notificationCategory(type!).label).toBe(label);
  });
});
