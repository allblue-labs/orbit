import type Stripe from 'stripe';
import type { ProviderPlanPrices } from '../billing.types';

/**
 * Commercial plans managed by the Nexus (ADM-11): Orbit creates the Stripe
 * product and the recurring prices of the current mode.
 *
 * Every object has a deterministic identity (product id, price lookup key,
 * idempotency key), so repeating a command after a lost response finds the
 * same objects instead of duplicating them. A changed amount is a new price;
 * subscribers keep the price they contracted.
 */
const MONTHS = { MONTHLY: 1, SEMIANNUAL: 6, ANNUAL: 12 } as const;

export const planProductId = (code: string) =>
  `orbit_plan_${code.toLowerCase()}`;
export const planPriceLookupKey = (
  code: string,
  interval: keyof typeof MONTHS,
  amountMinor: number,
) =>
  `orbit_plan_${code.toLowerCase()}_${interval.toLowerCase()}_${amountMinor}`;

const missing = (error: unknown) =>
  (error as { statusCode?: number; code?: string })?.statusCode === 404 ||
  (error as { code?: string })?.code === 'resource_missing';

const productOf = (price: Stripe.Price) =>
  typeof price.product === 'string' ? price.product : price.product.id;

export async function ensureStripePlanPrices(
  stripe: Stripe,
  mode: 'TEST' | 'LIVE',
  input: ProviderPlanPrices,
): Promise<Partial<Record<keyof typeof MONTHS, string>>> {
  const live = mode === 'LIVE';
  const productId = planProductId(input.code);
  let product = await stripe.products
    .retrieve(productId)
    .catch((error: unknown) => {
      if (missing(error)) return null;
      throw error;
    });
  if (!product)
    product = await stripe.products.create(
      {
        id: productId,
        name: input.name,
        metadata: { orbitPlanCode: input.code },
      },
      { idempotencyKey: `orbit-plan-product:${mode}:${productId}` },
    );
  else if (!product.active || product.name !== input.name)
    product = await stripe.products.update(productId, {
      active: true,
      name: input.name,
    });
  if (product.livemode !== live) throw new Error('PLAN_PRODUCT_MODE_MISMATCH');

  const result: Partial<Record<keyof typeof MONTHS, string>> = {};
  for (const { interval, amountMinor } of input.prices) {
    const lookup = planPriceLookupKey(input.code, interval, amountMinor);
    let price: Stripe.Price | undefined = (
      await stripe.prices.list({ lookup_keys: [lookup], limit: 1 })
    ).data[0];
    if (!price)
      price = await stripe.prices.create(
        {
          product: productId,
          currency: 'brl',
          unit_amount: amountMinor,
          lookup_key: lookup,
          recurring:
            MONTHS[interval] === 12
              ? { interval: 'year', interval_count: 1 }
              : { interval: 'month', interval_count: MONTHS[interval] },
          metadata: { orbitPlanCode: input.code, billingInterval: interval },
        },
        { idempotencyKey: `orbit-plan-price:${mode}:${lookup}` },
      );
    else if (!price.active)
      price = await stripe.prices.update(price.id, { active: true });
    const cadence =
      price.recurring?.interval === 'year'
        ? 12 * price.recurring.interval_count
        : price.recurring?.interval === 'month'
          ? price.recurring.interval_count
          : 0;
    if (
      productOf(price) !== productId ||
      price.unit_amount !== amountMinor ||
      price.currency !== 'brl' ||
      price.livemode !== live ||
      cadence !== MONTHS[interval] ||
      price.recurring?.usage_type !== 'licensed'
    )
      throw new Error('PLAN_PRICE_MISMATCH');
    result[interval] = price.id;
  }
  return result;
}

/** Archive/delete: the prices stop being offered; existing subscriptions keep billing. */
export async function retireStripePlanPrices(
  stripe: Stripe,
  input: { code: string; priceIds: readonly string[]; retireProduct: boolean },
) {
  for (const id of input.priceIds) {
    await stripe.prices
      .update(id, { active: false })
      .catch((error: unknown) => {
        if (!missing(error)) throw error;
      });
  }
  if (input.retireProduct)
    await stripe.products
      .update(planProductId(input.code), { active: false })
      .catch((error: unknown) => {
        if (!missing(error)) throw error;
      });
}
