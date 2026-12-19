import type Stripe from 'stripe';
import {
  ensureStripePlanPrices,
  planPriceLookupKey,
  planProductId,
  retireStripePlanPrices,
} from './stripe-plans';
import { routePermissionsFor } from '../../subscription-plans/catalog/plan-route-permissions';

type Price = {
  id: string;
  product: string;
  active: boolean;
  unit_amount: number;
  currency: string;
  livemode: boolean;
  lookup_key: string;
  recurring: {
    interval: 'month' | 'year';
    interval_count: number;
    usage_type: 'licensed';
  };
};

function fakeStripe(live = false) {
  const products = new Map<
    string,
    { id: string; name: string; active: boolean; livemode: boolean }
  >();
  const prices = new Map<string, Price>();
  const stripe = {
    products: {
      retrieve: jest.fn((id: string) => {
        const product = products.get(id);
        return product
          ? Promise.resolve(product)
          : Promise.reject(
              Object.assign(new Error('missing'), { statusCode: 404 }),
            );
      }),
      create: jest.fn((input: { id: string; name: string }) => {
        const product = {
          id: input.id,
          name: input.name,
          active: true,
          livemode: live,
        };
        products.set(input.id, product);
        return Promise.resolve(product);
      }),
      update: jest.fn(
        (id: string, patch: { active?: boolean; name?: string }) => {
          const product = products.get(id);
          if (!product)
            return Promise.reject(
              Object.assign(new Error('missing'), { code: 'resource_missing' }),
            );
          Object.assign(product, patch);
          return Promise.resolve(product);
        },
      ),
    },
    prices: {
      list: jest.fn(({ lookup_keys }: { lookup_keys: string[] }) =>
        Promise.resolve({
          data: [...prices.values()].filter((price) =>
            lookup_keys.includes(price.lookup_key),
          ),
        }),
      ),
      create: jest.fn(
        (
          input: Omit<Price, 'id' | 'active' | 'livemode' | 'recurring'> & {
            recurring: { interval: 'month' | 'year'; interval_count: number };
          },
          // Request options (idempotency key) are asserted from the mock calls.
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          _options?: { idempotencyKey: string },
        ) => {
          const price: Price = {
            ...input,
            id: 'price_' + input.lookup_key,
            active: true,
            livemode: live,
            recurring: { ...input.recurring, usage_type: 'licensed' },
          };
          prices.set(price.id, price);
          return Promise.resolve(price);
        },
      ),
      update: jest.fn((id: string, patch: { active: boolean }) => {
        const price = prices.get(id);
        if (!price)
          return Promise.reject(
            Object.assign(new Error('missing'), { statusCode: 404 }),
          );
        price.active = patch.active;
        return Promise.resolve(price);
      }),
    },
  };
  return { stripe: stripe as unknown as Stripe, raw: stripe, products, prices };
}

const input = {
  code: 'ADM11_BASIC',
  name: 'Plano Básico',
  prices: [
    { interval: 'MONTHLY' as const, amountMinor: 9_990 },
    { interval: 'SEMIANNUAL' as const, amountMinor: 54_940 },
    { interval: 'ANNUAL' as const, amountMinor: 99_900 },
  ],
};

describe('Stripe plan prices (ADM-11)', () => {
  it('creates the product and recurring prices with deterministic identities and cadences', async () => {
    const { stripe, raw, prices } = fakeStripe();
    const ids = await ensureStripePlanPrices(stripe, 'TEST', input);
    expect(ids).toEqual({
      MONTHLY: 'price_' + planPriceLookupKey('ADM11_BASIC', 'MONTHLY', 9_990),
      SEMIANNUAL:
        'price_' + planPriceLookupKey('ADM11_BASIC', 'SEMIANNUAL', 54_940),
      ANNUAL: 'price_' + planPriceLookupKey('ADM11_BASIC', 'ANNUAL', 99_900),
    });
    expect(raw.products.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: planProductId('ADM11_BASIC') }),
      { idempotencyKey: 'orbit-plan-product:TEST:orbit_plan_adm11_basic' },
    );
    expect([...prices.values()].map((price) => price.recurring)).toEqual([
      { interval: 'month', interval_count: 1, usage_type: 'licensed' },
      { interval: 'month', interval_count: 6, usage_type: 'licensed' },
      { interval: 'year', interval_count: 1, usage_type: 'licensed' },
    ]);
    expect(raw.prices.create.mock.calls.map(([, options]) => options)).toEqual([
      {
        idempotencyKey:
          'orbit-plan-price:TEST:orbit_plan_adm11_basic_monthly_9990',
      },
      {
        idempotencyKey:
          'orbit-plan-price:TEST:orbit_plan_adm11_basic_semiannual_54940',
      },
      {
        idempotencyKey:
          'orbit-plan-price:TEST:orbit_plan_adm11_basic_annual_99900',
      },
    ]);
  });

  it('repeating the command after a lost response reuses the same objects', async () => {
    const { stripe, raw } = fakeStripe();
    const first = await ensureStripePlanPrices(stripe, 'TEST', input);
    const again = await ensureStripePlanPrices(stripe, 'TEST', input);
    expect(again).toEqual(first);
    expect(raw.products.create).toHaveBeenCalledTimes(1);
    expect(raw.prices.create).toHaveBeenCalledTimes(3);
  });

  it('reactivates a retired price and refuses objects of the other mode or with another amount', async () => {
    const { stripe, prices } = fakeStripe();
    const ids = await ensureStripePlanPrices(stripe, 'TEST', input);
    prices.get(ids.MONTHLY!)!.active = false;
    await ensureStripePlanPrices(stripe, 'TEST', input);
    expect(prices.get(ids.MONTHLY!)!.active).toBe(true);
    prices.get(ids.ANNUAL!)!.unit_amount = 1;
    await expect(ensureStripePlanPrices(stripe, 'TEST', input)).rejects.toThrow(
      'PLAN_PRICE_MISMATCH',
    );
    await expect(
      ensureStripePlanPrices(fakeStripe(true).stripe, 'TEST', input),
    ).rejects.toThrow('PLAN_PRODUCT_MODE_MISMATCH');
  });

  it('retires prices and the product, ignoring objects that no longer exist', async () => {
    const { stripe, prices, products } = fakeStripe();
    const ids = await ensureStripePlanPrices(stripe, 'TEST', input);
    await retireStripePlanPrices(stripe, {
      code: 'ADM11_BASIC',
      priceIds: [...Object.values(ids), 'price_gone'] as string[],
      retireProduct: true,
    });
    expect([...prices.values()].every((price) => !price.active)).toBe(true);
    expect(products.get(planProductId('ADM11_BASIC'))?.active).toBe(false);
  });
});

describe('route permissions of an offer', () => {
  it('derives the seed baseline and adds the intelligence routes only with intelligence capabilities', () => {
    const base = routePermissionsFor(['CUSTOMERS']);
    // 57 rotas operacionais + 7 do Orbit Connect (CN-02, CN-03 e CN-05).
    expect(base).toHaveLength(64);
    expect(base).toEqual(
      expect.arrayContaining([
        'connect.contract.convert',
        'connect.profile.location.manage',
        'connect.profile.manage',
        'connect.profile.read',
        'connect.proposal.manage',
        'connect.request.read',
        'connect.request.respond',
      ]),
    );
    expect(base).not.toContain('ai.agents.manage');
    const intelligence = routePermissionsFor(['CUSTOMERS', 'AI_ASSISTANTS']);
    expect(intelligence).toHaveLength(69);
    expect(intelligence).toEqual([...intelligence].sort());
  });
});
