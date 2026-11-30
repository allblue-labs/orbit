import { describe, expect, it } from "vitest";

import {
  aceitaCodigoPromocional,
  lerCodigoPromocional,
  promocaoDoCheckout,
} from "./promotion-code";
import type { OrganizationSubscription } from "@/types/billing";

const assinatura = (status: string) =>
  ({ id: "sub-1", status }) as unknown as OrganizationSubscription;

describe("código promocional na contratação", () => {
  it("normaliza o código digitado e confere o formato da contratação", () => {
    expect(lerCodigoPromocional("  orbit-inicio ")).toEqual({
      estado: "VALIDO",
      codigo: "ORBIT-INICIO",
    });
    expect(lerCodigoPromocional("ADM10B\u2013PRO")).toEqual({
      estado: "VALIDO",
      codigo: "ADM10B-PRO",
    });
    expect(lerCodigoPromocional("adm10b\u2212pro")).toEqual({
      estado: "VALIDO",
      codigo: "ADM10B-PRO",
    });
    expect(lerCodigoPromocional("")).toEqual({ estado: "VAZIO" });
    expect(lerCodigoPromocional("   ")).toEqual({ estado: "VAZIO" });
    for (const texto of ["AB", "-ORBIT", "ORBIT INICIO", "ORBIT_10", "A".repeat(33)]) {
      expect(lerCodigoPromocional(texto)).toEqual({ estado: "INVALIDO" });
    }
  });

  it("só oferece o campo no pagamento sem avaliação gratuita", () => {
    expect(aceitaCodigoPromocional(assinatura("PENDING_PAYMENT"))).toBe(true);
    for (const status of ["TRIALING", "ACTIVE", "PAST_DUE", "EXPIRED", "CANCELED"]) {
      expect(aceitaCodigoPromocional(assinatura(status))).toBe(false);
    }
    expect(aceitaCodigoPromocional(null)).toBe(false);
  });

  it("envia o código somente quando válido e aceito", () => {
    expect(
      promocaoDoCheckout(assinatura("PENDING_PAYMENT"), "adm10b-checkout"),
    ).toEqual({ promotionCode: "ADM10B-CHECKOUT" });
    expect(promocaoDoCheckout(assinatura("PENDING_PAYMENT"), "")).toEqual({});
    expect(promocaoDoCheckout(assinatura("PENDING_PAYMENT"), "x!")).toEqual({});
    expect(promocaoDoCheckout(assinatura("TRIALING"), "ADM10B-CHECKOUT")).toEqual(
      {},
    );
  });
});
