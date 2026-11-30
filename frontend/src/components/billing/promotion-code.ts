/**
 * Código promocional na contratação.
 *
 * ## Quando o campo aparece
 *
 * A promoção só vale num pagamento sem avaliação gratuita: o checkout recusa o
 * código em qualquer outro estado. A tela segue a mesma regra — oferecer o
 * campo durante a avaliação seria prometer um desconto que a contratação não
 * aceita.
 *
 * ## O que o navegador decide
 *
 * Só o formato, para devolver o erro de digitação na hora. Validade, vigência,
 * planos elegíveis e limite de usos são decididos na contratação; o desconto é
 * aplicado na página de pagamento.
 */
import type { OrganizationSubscription } from "@/types/billing";

/** Mesmo formato aceito pela contratação. */
const FORMATO = /^[A-Za-z0-9][A-Za-z0-9-]{2,31}$/;

export type CodigoPromocional =
  | { estado: "VAZIO" }
  | { estado: "INVALIDO" }
  | { estado: "VALIDO"; codigo: string };

/** Hífens tipográficos (teclados móveis, texto colado) viram o hífen simples. */
const HIFENS = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g;

export function lerCodigoPromocional(texto: string): CodigoPromocional {
  const codigo = texto.trim().replace(HIFENS, "-").toUpperCase();
  if (!codigo) return { estado: "VAZIO" };
  return FORMATO.test(codigo)
    ? { estado: "VALIDO", codigo }
    : { estado: "INVALIDO" };
}

/** O campo só existe quando a contratação aceita o código. */
export function aceitaCodigoPromocional(
  subscription: OrganizationSubscription | null,
): boolean {
  return subscription?.status === "PENDING_PAYMENT";
}

/** Corpo extra do checkout: nada quando vazio ou fora do estado que aceita. */
export function promocaoDoCheckout(
  subscription: OrganizationSubscription | null,
  texto: string,
): { promotionCode?: string } {
  if (!aceitaCodigoPromocional(subscription)) return {};
  const lido = lerCodigoPromocional(texto);
  return lido.estado === "VALIDO" ? { promotionCode: lido.codigo } : {};
}
