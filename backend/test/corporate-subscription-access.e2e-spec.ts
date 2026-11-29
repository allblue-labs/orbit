import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Prisma } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import {
  BILLING_PROVIDER,
  ProviderCheckoutState,
  type CheckoutSessionRequest,
} from '../src/modules/billing/billing.types';
import { planDefinition } from '../src/modules/subscription-plans/catalog/plan-registry';
import { snapshotOf } from '../src/modules/subscription-plans/subscriptions/subscription.snapshot';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';

jest.setTimeout(90_000);
const prefix = '/api/v1/corporate-admin';
const technicalId = randomUUID();
const administratorId = randomUUID();
function credential(keyId: string, capabilities: string[]) {
  const secret = randomBytes(32).toString('base64url');
  return {
    token: ['orbit-ca1', 'local', keyId, secret].join('.'),
    record: {
      principalId: technicalId,
      keyId,
      capabilities,
      environment: 'local',
      revoked: false,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      secretSha256: createHash('sha256')
        .update(['orbit-corporate-admin.v1', 'local', keyId, secret].join('\0'))
        .digest('hex'),
    },
  };
}
const admin = credential('access-admin', [
  'subscriptions:read',
  'subscriptions:grant-access',
  'subscriptions:checkout-link',
]);
const reader = credential('access-reader', ['subscriptions:read']);
const priceId = 'price_adm11_access_monthly';

const sessions = new Map<string, { url: string; state: string }>();
const createSession = jest.fn((input: CheckoutSessionRequest) => {
  const id = 'cs_test_' + input.checkoutAttemptId.replaceAll('-', '');
  const url = `https://checkout.stripe.com/c/pay/${id}`;
  sessions.set(id, { url, state: ProviderCheckoutState.OPEN });
  return Promise.resolve({
    providerSessionId: id,
    url,
    expiresAt: new Date(Date.now() + 86_400_000),
  });
});
const never = () => {
  throw new Error('Provider unexpectedly contacted');
};
const provider = {
  name: 'STRIPE',
  mode: 'TEST',
  isEnabled: () => true,
  createCustomer: jest.fn(({ organizationId }: { organizationId: string }) =>
    Promise.resolve({
      providerCustomerId: 'cus_' + organizationId.replaceAll('-', ''),
    }),
  ),
  createCheckoutSession: createSession,
  retrieveCheckoutSession: (id: string) =>
    Promise.resolve({
      providerSessionId: id,
      state: sessions.get(id)!.state,
      rawStatus: 'open',
      paymentStatus: 'unpaid',
      url: sessions.get(id)!.url,
      expiresAt: new Date(Date.now() + 86_400_000),
    }),
  expireCheckoutSession: never,
  retrieveSubscription: never,
  retrieveInvoice: never,
};

const snapshot = () =>
  snapshotOf(
    planDefinition('PROFESSIONAL'),
  ) as unknown as Prisma.InputJsonValue;
type Grant = {
  id: string;
  endsAt: string;
  kind: string;
  durationUnit: string;
  duration: number;
};
type Receipt = {
  id: string;
  operation: string;
  subscriptionId: string;
  subscriptionVersion: number;
  previousStatus?: string;
  grant?: Grant;
  checkoutUrl?: string;
  replayed: boolean;
};
const data = <T = Receipt>(response: request.Response) =>
  (response.body as { data: T }).data;

describe('ADM-11 phase 2: subscriptions assigned by a corporate administrator', () => {
  let app: INestApplication<App>;
  let catalogVersion: number;
  const http = () => request(app.getHttpServer());
  const auth = (call: request.Test, grant: { token: string }) =>
    call.set('Authorization', 'Bearer ' + grant.token);
  const read = (id: string, route = '/subscription/access', grant = reader) =>
    auth(http().get(prefix + '/organizations/' + id + route), grant).set(
      'X-Nexus-Administrator-Id',
      administratorId,
    );
  const post = (
    id: string,
    route: string,
    body: object,
    key: string = randomUUID(),
    grant = admin,
  ) =>
    auth(
      http().post(prefix + '/organizations/' + id + '/subscription/' + route),
      grant,
    )
      .set('X-Nexus-Administrator-Id', administratorId)
      .set('Idempotency-Key', key)
      .send(body);

  async function fixture(
    label: string,
    status: string,
    extra: Prisma.OrganizationSubscriptionUncheckedUpdateInput = {},
  ) {
    const db = adminPrisma();
    const email = label + '-' + randomUUID() + '@example.test';
    const owner = await db.user.create({
      data: {
        email,
        normalizedEmail: email,
        firstName: 'Responsável',
        lastName: 'Sintético',
        displayName: 'Titular',
        status: 'ACTIVE',
      },
    });
    const plan = await db.plan.findUniqueOrThrow({
      where: { key: 'PROFESSIONAL' },
    });
    const organization = await db.organization.create({
      data: {
        ownerUserId: owner.id,
        planId: plan.id,
        slug: label + '-' + randomUUID(),
        displayName: 'Empresa sintética',
        primarySegment: 'HVAC_R',
        status: 'ACTIVE',
      },
    });
    const from = new Date(Date.now() - 3_600_000);
    const subscription = await db.organizationSubscription.create({
      data: {
        organizationId: organization.id,
        planCode: 'PROFESSIONAL',
        catalogVersion,
        entitlementsSnapshot: snapshot(),
        billingInterval: 'MONTHLY',
        status,
        billingAnchorAt: from,
        currentPeriodStart: from,
        currentPeriodEnd: new Date(Date.now() + 7 * 86_400_000),
        startedAt: from,
        ...extra,
      } as Prisma.OrganizationSubscriptionUncheckedCreateInput,
    });
    return { organization, subscription };
  }
  const grantBody = (
    fixed: Awaited<ReturnType<typeof fixture>>,
    extra: object = {},
  ) => ({
    expectedSubscriptionId: fixed.subscription.id,
    expectedVersion: fixed.subscription.version,
    planCode: 'PROFESSIONAL',
    expectedCatalogVersion: catalogVersion,
    billingInterval: 'MONTHLY',
    kind: 'COURTESY',
    durationUnit: 'DAYS',
    duration: 30,
    reason: 'COURTESY',
    ...extra,
  });

  beforeAll(async () => {
    if (!process.env.ORBIT_E2E_DATABASE?.startsWith('orbit_e2e_'))
      throw new Error('Disposable database required');
    const db = adminPrisma();
    const plan = await db.plan.findUniqueOrThrow({
      where: { key: 'PROFESSIONAL' },
    });
    catalogVersion = plan.catalogVersion;
    const commercial = plan.commercial as Prisma.JsonObject & {
      prices: Record<string, Prisma.JsonObject>;
    };
    await db.plan.update({
      where: { id: plan.id },
      data: {
        commercial: {
          ...commercial,
          prices: {
            ...commercial.prices,
            MONTHLY: { ...commercial.prices.MONTHLY, stripePriceId: priceId },
          },
        },
      },
    });
    await db.planStripePrice.upsert({
      where: { id: priceId },
      create: {
        id: priceId,
        planCode: 'PROFESSIONAL',
        billingInterval: 'MONTHLY',
        amountMinor: Number(commercial.prices.MONTHLY?.amountMinor ?? 0),
      },
      update: {},
    });
    const previous = { ...process.env };
    delete process.env.ORBIT_DEPLOYMENT;
    process.env.ORBIT_CORPORATE_ADMIN_ENABLED = 'true';
    process.env.ORBIT_CORPORATE_ADMIN_CREDENTIALS = JSON.stringify(
      [admin, reader].map((item) => item.record),
    );
    try {
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(BILLING_PROVIDER)
        .useValue(provider)
        .compile();
      app = module.createNestApplication<INestApplication<App>>();
      configureApiVersioning(app);
      app.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.listen(0, '127.0.0.1');
    } finally {
      for (const key of [
        'ORBIT_DEPLOYMENT',
        'ORBIT_CORPORATE_ADMIN_ENABLED',
        'ORBIT_CORPORATE_ADMIN_CREDENTIALS',
      ]) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });

  afterAll(async () => {
    await app?.close();
    await disconnectAdminPrisma();
  });

  it('grants a courtesy period to a pending subscription, replays the receipt and refuses a second period', async () => {
    const fixed = await fixture('adm11-pending', 'PENDING_PAYMENT');
    const key = randomUUID();
    const started = Date.now();
    const response = await post(
      fixed.organization.id,
      'access',
      grantBody(fixed),
      key,
    );
    expect(response.status).toBe(200);
    const receipt = data(response);
    expect(receipt).toMatchObject({
      operation: 'GRANT_ACCESS',
      subscriptionId: fixed.subscription.id,
      previousStatus: 'PENDING_PAYMENT',
      replayed: false,
    });
    expect(receipt.grant).toMatchObject({
      kind: 'COURTESY',
      durationUnit: 'DAYS',
      duration: 30,
    });
    const ends = Date.parse(receipt.grant!.endsAt);
    expect(Math.abs(ends - (started + 30 * 86_400_000))).toBeLessThan(60_000);

    const row = await adminPrisma().organizationSubscription.findUniqueOrThrow({
      where: { id: fixed.subscription.id },
    });
    expect(row).toMatchObject({
      status: 'ACTIVE',
      accessGrantId: receipt.grant!.id,
      providerSubscriptionId: null,
      cancelAtPeriodEnd: false,
    });
    expect(row.currentPeriodEnd.toISOString()).toBe(receipt.grant!.endsAt);

    const again = await post(
      fixed.organization.id,
      'access',
      grantBody(fixed),
      key,
    );
    expect(again.status).toBe(200);
    expect(data(again)).toMatchObject({ id: receipt.id, replayed: true });
    const mismatch = await post(
      fixed.organization.id,
      'access',
      grantBody(fixed, { duration: 31 }),
      key,
    );
    expect(mismatch.status).toBe(409);
    expect((mismatch.body as { error: { code: string } }).error.code).toBe(
      'IDEMPOTENCY_MISMATCH',
    );

    const second = await post(fixed.organization.id, 'access', {
      ...grantBody(fixed),
      expectedVersion: row.version,
    });
    expect(second.status).toBe(409);

    const access = data<{
      current: Grant | null;
      history: Grant[];
      effectiveStatus: string;
    }>(await read(fixed.organization.id));
    expect(access).toMatchObject({
      effectiveStatus: 'ACTIVE',
      current: { id: receipt.grant!.id },
    });
    expect(access.history).toHaveLength(1);
  });

  it('a granted period expires at its end instead of renewing', async () => {
    const fixed = await fixture('adm11-expiry', 'PENDING_PAYMENT');
    const receipt = data(
      await post(
        fixed.organization.id,
        'access',
        grantBody(fixed, { durationUnit: 'MONTHS', duration: 2 }),
      ),
    );
    await adminPrisma().organizationSubscription.update({
      where: { id: fixed.subscription.id },
      data: {
        currentPeriodStart: new Date(Date.now() - 60 * 86_400_000),
        currentPeriodEnd: new Date(Date.now() - 1_000),
      },
    });
    const access = data<{ effectiveStatus: string; current: Grant | null }>(
      await read(fixed.organization.id),
    );
    expect(access.effectiveStatus).toBe('EXPIRED');
    expect(receipt.grant).toMatchObject({
      durationUnit: 'MONTHS',
      duration: 2,
    });
  });

  it('starts a new subscription when the current one already ended, keeping the old one in history', async () => {
    const fixed = await fixture('adm11-expired', 'TRIALING', {
      trialStartsAt: new Date(Date.now() - 20 * 86_400_000),
      trialEndsAt: new Date(Date.now() - 86_400_000),
      billingAnchorAt: new Date(Date.now() - 20 * 86_400_000),
      currentPeriodStart: new Date(Date.now() - 20 * 86_400_000),
      currentPeriodEnd: new Date(Date.now() - 86_400_000),
    });
    const response = await post(
      fixed.organization.id,
      'access',
      grantBody(fixed, { kind: 'MANUAL_PAYMENT', reason: 'MANUAL_PAYMENT' }),
    );
    expect(response.status).toBe(200);
    const receipt = data(response);
    expect(receipt.previousStatus).toBe('EXPIRED');
    expect(receipt.subscriptionId).not.toBe(fixed.subscription.id);
    const rows = await adminPrisma().organizationSubscription.findMany({
      where: { organizationId: fixed.organization.id },
      orderBy: { startedAt: 'asc' },
    });
    expect(rows.map((row) => [row.status, row.endedAt !== null])).toEqual([
      ['EXPIRED', true],
      ['ACTIVE', false],
    ]);
  });

  it('refuses provider-managed subscriptions, stale versions, out-of-range periods and missing capabilities', async () => {
    const paid = await fixture('adm11-paid', 'ACTIVE', {
      provider: 'STRIPE',
      providerSubscriptionId: 'sub_adm11_' + randomUUID(),
    });
    expect(
      (await post(paid.organization.id, 'access', grantBody(paid))).status,
    ).toBe(409);
    const fixed = await fixture('adm11-stale', 'PENDING_PAYMENT');
    const stale = await post(
      fixed.organization.id,
      'access',
      grantBody(fixed, { expectedVersion: 99 }),
    );
    expect(stale.status).toBe(409);
    expect((stale.body as { error: { code: string } }).error.code).toBe(
      'STALE_VERSION',
    );
    expect(
      (
        await post(
          fixed.organization.id,
          'access',
          grantBody(fixed, { durationUnit: 'MONTHS', duration: 37 }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await post(
          fixed.organization.id,
          'access',
          grantBody(fixed, { duration: 0 }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await post(
          fixed.organization.id,
          'access',
          grantBody(fixed),
          randomUUID(),
          reader,
        )
      ).status,
    ).toBe(403);
    expect(
      (await post(fixed.organization.id, 'access', grantBody(fixed), 'short'))
        .status,
    ).toBe(400);
  });

  it('creates a Stripe Checkout link for the customer and replays the same link', async () => {
    const fixed = await fixture('adm11-checkout', 'PENDING_PAYMENT');
    const body = {
      expectedSubscriptionId: fixed.subscription.id,
      expectedVersion: fixed.subscription.version,
      planCode: 'PROFESSIONAL',
      expectedCatalogVersion: catalogVersion,
      billingInterval: 'MONTHLY',
      reason: 'SALES',
    };
    const key = randomUUID();
    const response = await post(
      fixed.organization.id,
      'checkout-link',
      body,
      key,
    );
    expect(response.status).toBe(200);
    const receipt = data(response);
    expect(receipt).toMatchObject({
      operation: 'CHECKOUT_LINK',
      subscriptionId: fixed.subscription.id,
      replayed: false,
    });
    expect(receipt.checkoutUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        priceId,
        organizationId: fixed.organization.id,
      }),
    );
    const again = await post(fixed.organization.id, 'checkout-link', body, key);
    expect(data(again)).toMatchObject({
      id: receipt.id,
      checkoutUrl: receipt.checkoutUrl,
      replayed: true,
    });
    expect(createSession).toHaveBeenCalledTimes(1);
    // An open checkout blocks a courtesy period until it is completed or expires.
    expect(
      (await post(fixed.organization.id, 'access', grantBody(fixed))).status,
    ).toBe(409);
  });
});
