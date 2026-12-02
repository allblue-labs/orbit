import type { PrismaTransactionClient } from '../../database/prisma.types';
import type { BillingMode } from '../billing/billing.types';
import { emailMoney } from './billing-account-notices';

/** Uses the checkout eligibility rules without creating a checkout or reserving a use. */
export async function promotionEmailOffer(
  tx: PrismaTransactionClient,
  promotionId: string,
  organizationId: string,
  mode: BillingMode,
) {
  await tx.$queryRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
  const offers = await tx.$queryRaw<
    {
      code: string;
      percentOff: number | null;
      amountOffMinor: number | null;
      currency: string | null;
      endsAt: Date;
    }[]
  >`
    SELECT p.code, p.percent_off AS "percentOff", p.amount_off_minor AS "amountOffMinor", p.currency, p.ends_at AS "endsAt"
    FROM public.billing_promotions p
    WHERE p.id = ${promotionId}::uuid AND p.mode = ${mode} AND p.status = 'ACTIVE'
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(p.eligible_prices) price
        CROSS JOIN LATERAL public.app_reserve_billing_promotion(
          p.code, p.mode, price->>'planCode', price->>'billingInterval', price->>'priceId'
        ) eligible
        WHERE eligible."promotionId" = p.id
      )`;
  const offer = offers[0];
  if (!offer) return null;
  const benefit =
    offer.percentOff !== null
      ? `${offer.percentOff}% de desconto`
      : offer.amountOffMinor !== null && offer.currency
        ? `${emailMoney(offer.amountOffMinor, offer.currency)} de desconto`
        : undefined;
  return {
    promotionCode: offer.code,
    promotionBenefit: benefit,
    promotionDeadline:
      new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'America/Recife',
      }).format(offer.endsAt) + ' (horário de Recife)',
  };
}
