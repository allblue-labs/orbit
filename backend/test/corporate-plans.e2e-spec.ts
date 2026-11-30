import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import {
  BILLING_PROVIDER,
  type ProviderPlanPrices,
} from '../src/modules/billing/billing.types';
import { CommercialPlanService } from '../src/modules/subscription-plans/catalog/commercial-plan.service';
import { routePermissionsFor } from '../src/modules/subscription-plans/catalog/plan-route-permissions';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';

jest.setTimeout(90_000);
const root = '/api/v1/corporate-admin/plan-management';
const actor = randomUUID();
const principal = randomUUID();
const secrets = {
  manager: randomBytes(32).toString('base64url'),
  archiver: randomBytes(32).toString('base64url'),
  reader: randomBytes(32).toString('base64url'),
};
const token = (key: keyof typeof secrets) =>
  `orbit-ca1.local.${key}.${secrets[key]}`;
const credential = (key: keyof typeof secrets, capabilities: string[]) => ({
  principalId: principal,
  keyId: key,
  capabilities,
  environment: 'local',
  revoked: false,
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  secretSha256: createHash('sha256')
    .update(['orbit-corporate-admin.v1', 'local', key, secrets[key]].join('\0'))
    .digest('hex'),
});

/** Simulated Stripe: deterministic ids by lookup key, like the real adapter. */
const created = new Set<string>();
const ensurePlanPrices = jest.fn((input: ProviderPlanPrices) =>
  Promise.resolve(
    Object.fromEntries(
      input.prices.map(({ interval, amountMinor }) => {
        const id = `price_${input.code.toLowerCase()}_${interval.toLowerCase()}_${amountMinor}`;
        created.add(id);
        return [interval, id];
      }),
    ),
  ),
);
const retirePlanPrices = jest.fn(() => Promise.resolve());
const provider = {
  name: 'STRIPE',
  mode: 'TEST',
  isEnabled: () => true,
  ensurePlanPrices,
  retirePlanPrices,
  createCustomer: () =>
    Promise.resolve({ providerCustomerId: 'cus_synthetic' }),
  createCheckoutSession: () => Promise.reject(new Error('not used')),
};

const allocation = {
  BUSINESS_UNITS: 1,
  PLATFORM_USERS: 3,
  FIELD_TECHNICIANS: 2,
  AUXILIARY_TECHNICIANS: 2,
  ACTIVE_CUSTOMERS: 100,
  ACTIVE_EQUIPMENT: null,
};
const usage = {
  SERVICE_ORDERS_CREATED: 200,
  PMOC_DOCUMENTS_ISSUED: 20,
  RVT_DOCUMENTS_ISSUED: 20,
  OTHER_DOCUMENTS_ISSUED: 50,
  AUTOMATION_RUNS: 0,
  AI_COMPUTE: 0,
};
const plan = (code: string, overrides: object = {}) => ({
  code,
  name: 'Plano ' + code,
  description: 'Oferta criada pelo Nexus.',
  trialDays: 14,
  prices: {
    MONTHLY: { amountMinor: 9_990 },
    SEMIANNUAL: { amountMinor: 54_940 },
    ANNUAL: { amountMinor: 99_900, listAmountMinor: 119_880 },
  },
  entitlements: {
    capabilities: ['CUSTOMERS', 'OPERATIONS'],
    allocation,
    usage,
  },
  reason: 'CATALOG_LAUNCH',
  ...overrides,
});

type View = {
  id: string;
  code: string;
  name: string;
  status: string;
  version: number;
  prices: Record<
    'MONTHLY' | 'SEMIANNUAL' | 'ANNUAL',
    { amountMinor: number; providerPriceId: string | null }
  >;
  references: number;
  canDelete: boolean;
  archivedAt: string | null;
};
type Receipt = {
  operationId: string;
  operation: string;
  code: string;
  replayed: boolean;
  plan: View | null;
  provider: { createdPrices: string[]; retired: boolean | null };
};

describe('ADM-11 phase 1: plan management with restricted database role and simulated Stripe', () => {
  let app: INestApplication<App>;
  let catalog: CommercialPlanService;
  const db = adminPrisma();
  const http = () => request(app.getHttpServer());
  const send = (
    who: keyof typeof secrets,
    method: 'post' | 'patch',
    route: string,
    body: object,
    key = randomUUID(),
  ) =>
    http()
      [method](root + route)
      .set('Authorization', 'Bearer ' + token(who))
      .set('X-Nexus-Administrator-Id', actor)
      .set('Idempotency-Key', key)
      .send(body);
  const list = () =>
    http()
      .get(root)
      .set('Authorization', 'Bearer ' + token('reader'));
  const data = <T = Receipt>(response: request.Response) =>
    (response.body as { data: T }).data;
  const error = (response: request.Response) =>
    (response.body as { error: { code: string } }).error?.code;

  beforeAll(async () => {
    if (!process.env.ORBIT_E2E_DATABASE?.startsWith('orbit_e2e_'))
      throw new Error('Disposable database required');
    const old = { ...process.env };
    delete process.env.ORBIT_DEPLOYMENT;
    process.env.ORBIT_CORPORATE_ADMIN_ENABLED = 'true';
    process.env.ORBIT_CORPORATE_ADMIN_CREDENTIALS = JSON.stringify([
      credential('manager', ['plans:manage', 'plans:read']),
      credential('archiver', ['plans:archive']),
      credential('reader', ['plans:read', 'receipts:read']),
    ]);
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
      catalog = app.get(CommercialPlanService);
    } finally {
      for (const key of [
        'ORBIT_DEPLOYMENT',
        'ORBIT_CORPORATE_ADMIN_ENABLED',
        'ORBIT_CORPORATE_ADMIN_CREDENTIALS',
      ]) {
        if (old[key] === undefined) delete process.env[key];
        else process.env[key] = old[key];
      }
    }
  });
  afterAll(async () => {
    await app?.close();
    await disconnectAdminPrisma();
  });

  it('lists the public catalog with the form options and enforces each capability', async () => {
    const response = await list().expect(200);
    const body = data<{
      plans: View[];
      options: {
        capabilities: string[];
        allocation: string[];
        usage: string[];
      };
      providerMode: string;
    }>(response);
    expect(body.plans.map((item) => item.code)).toEqual(
      expect.arrayContaining(['ESSENTIAL', 'PROFESSIONAL']),
    );
    expect(body.options.allocation).toEqual(
      expect.arrayContaining(Object.keys(allocation)),
    );
    expect(body.options.usage).toEqual(
      expect.arrayContaining(Object.keys(usage)),
    );
    expect(body.providerMode).toBe('TEST');
    await send('reader', 'post', '', plan('ADM11_DENIED')).expect(403);
    await send('manager', 'post', '/ESSENTIAL/archive', {
      expectedVersion: 1,
      reason: 'CATALOG_RETIREMENT',
    }).expect(403);
    await send('archiver', 'patch', '/ESSENTIAL', {
      expectedVersion: 1,
      name: 'x',
      reason: 'CORRECTION',
    }).expect(403);
    await http()
      .post(root)
      .set('Authorization', 'Bearer ' + token('manager'))
      .set('Idempotency-Key', randomUUID())
      .send(plan('ADM11_NO_ACTOR'))
      .expect(400);
  });

  it('creates an offer with provider prices, derived routes and a stable idempotent receipt', async () => {
    const key = randomUUID();
    const first = data(
      await send('manager', 'post', '', plan('ADM11_BASIC'), key).expect(201),
    );
    expect(first).toMatchObject({
      operation: 'CREATE',
      code: 'ADM11_BASIC',
      replayed: false,
      provider: {
        createdPrices: ['MONTHLY', 'SEMIANNUAL', 'ANNUAL'],
        retired: null,
      },
    });
    expect(first.plan).toMatchObject({
      status: 'INACTIVE',
      version: 1,
      references: 0,
      canDelete: true,
    });
    expect(first.plan!.prices.MONTHLY.providerPriceId).toBe(
      'price_adm11_basic_monthly_9990',
    );
    expect(ensurePlanPrices).toHaveBeenCalledTimes(1);
    const row = await db.plan.findUniqueOrThrow({
      where: { key: 'ADM11_BASIC' },
    });
    expect(row.capabilities).toEqual(
      routePermissionsFor(['CUSTOMERS', 'OPERATIONS']),
    );
    expect(
      await db.planStripePrice.count({ where: { planCode: 'ADM11_BASIC' } }),
    ).toBe(3);

    const replay = data(
      await send('manager', 'post', '', plan('ADM11_BASIC'), key).expect(201),
    );
    expect(replay).toMatchObject({
      operationId: first.operationId,
      replayed: true,
    });
    expect(ensurePlanPrices).toHaveBeenCalledTimes(1);
    expect(
      error(
        await send(
          'manager',
          'post',
          '',
          plan('ADM11_BASIC', { name: 'Outro' }),
          key,
        ).expect(409),
      ),
    ).toBe('IDEMPOTENCY_MISMATCH');
    expect(
      error(await send('manager', 'post', '', plan('ADM11_BASIC')).expect(409)),
    ).toBe('CONFLICT');
    await send(
      'manager',
      'post',
      '',
      plan('ADM11_BAD', {
        entitlements: {
          capabilities: ['CUSTOMERS'],
          allocation: { BUSINESS_UNITS: 1 },
          usage,
        },
      }),
    ).expect(400);
  });

  it('creates a new price only for a changed amount and keeps the version check', async () => {
    ensurePlanPrices.mockClear();
    const before = await db.plan.findUniqueOrThrow({
      where: { key: 'ADM11_BASIC' },
    });
    const prices = {
      MONTHLY: { amountMinor: 10_990 },
      SEMIANNUAL: { amountMinor: 54_940 },
      ANNUAL: { amountMinor: 99_900, listAmountMinor: 119_880 },
    };
    const updated = data(
      await send('manager', 'patch', '/adm11_basic', {
        expectedVersion: before.catalogVersion,
        name: 'Plano Básico',
        prices,
        reason: 'PRICE_CHANGE',
      }).expect(200),
    );
    expect(updated.provider.createdPrices).toEqual(['MONTHLY']);
    expect(ensurePlanPrices).toHaveBeenCalledWith(
      expect.objectContaining({
        prices: [{ interval: 'MONTHLY', amountMinor: 10_990 }],
      }),
    );
    expect(updated.plan).toMatchObject({
      name: 'Plano Básico',
      version: before.catalogVersion + 1,
    });
    expect(updated.plan!.prices.MONTHLY.providerPriceId).toBe(
      'price_adm11_basic_monthly_10990',
    );
    expect(updated.plan!.prices.SEMIANNUAL.providerPriceId).toBe(
      'price_adm11_basic_semiannual_54940',
    );
    // The previous price stays mapped for the subscriptions that already use it.
    expect(
      await db.planStripePrice.findUnique({
        where: { id: 'price_adm11_basic_monthly_9990' },
      }),
    ).not.toBeNull();
    expect(
      error(
        await send('manager', 'patch', '/ADM11_BASIC', {
          expectedVersion: before.catalogVersion,
          trialDays: 7,
          reason: 'CORRECTION',
        }).expect(409),
      ),
    ).toBe('STALE_VERSION');
    await send('manager', 'patch', '/ADM11_BASIC', {
      expectedVersion: before.catalogVersion + 1,
      reason: 'CORRECTION',
    }).expect(400);
  });

  it('activates and deactivates the offer without touching the provider', async () => {
    ensurePlanPrices.mockClear();
    let version = (
      await db.plan.findUniqueOrThrow({ where: { key: 'ADM11_BASIC' } })
    ).catalogVersion;
    const active = data(
      await send('manager', 'post', '/ADM11_BASIC/activate', {
        expectedVersion: version,
        reason: 'CATALOG_LAUNCH',
      }).expect(200),
    );
    expect(active.plan).toMatchObject({
      status: 'ACTIVE',
      version: version + 1,
    });
    expect((await catalog.find('ADM11_BASIC'))?.isActive).toBe(true);
    version += 1;
    const inactive = data(
      await send('manager', 'post', '/ADM11_BASIC/deactivate', {
        expectedVersion: version,
        reason: 'ADMINISTRATIVE',
      }).expect(200),
    );
    expect(inactive.plan?.status).toBe('INACTIVE');
    expect(ensurePlanPrices).not.toHaveBeenCalled();
  });

  it('deletes only an unused offer and archives a used one, which stays resolvable for subscribers', async () => {
    data(await send('manager', 'post', '', plan('ADM11_SPARE')).expect(201));
    const spare = await db.plan.findUniqueOrThrow({
      where: { key: 'ADM11_SPARE' },
    });
    const removed = data(
      await send('archiver', 'post', '/ADM11_SPARE/delete', {
        expectedVersion: spare.catalogVersion,
        reason: 'CORRECTION',
      }).expect(200),
    );
    expect(removed).toMatchObject({
      operation: 'DELETE',
      plan: null,
      provider: { retired: true },
    });
    expect(retirePlanPrices).toHaveBeenLastCalledWith(
      expect.objectContaining({
        code: 'ADM11_SPARE',
        retireProduct: true,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- jest matcher
        priceIds: expect.arrayContaining(['price_adm11_spare_monthly_9990']),
      }),
    );
    expect(
      await db.plan.findUnique({ where: { key: 'ADM11_SPARE' } }),
    ).toBeNull();
    expect(
      await db.planStripePrice.count({ where: { planCode: 'ADM11_SPARE' } }),
    ).toBe(0);

    // A reference anywhere (here a promotion) forbids deletion.
    await db.billingPromotion.create({
      data: {
        id: randomUUID(),
        code: 'ADM11-REF-' + randomBytes(3).toString('hex').toUpperCase(),
        name: 'Referência',
        percentOff: 10,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 86_400_000),
        planCodes: ['ADM11_BASIC'],
        billingIntervals: ['MONTHLY'],
        totalLimit: 1,
        customerLimit: 1,
        audience: 'ANY',
        status: 'DRAFT',
      },
    });
    const basic = await db.plan.findUniqueOrThrow({
      where: { key: 'ADM11_BASIC' },
    });
    expect(
      error(
        await send('archiver', 'post', '/ADM11_BASIC/delete', {
          expectedVersion: basic.catalogVersion,
          reason: 'CORRECTION',
        }).expect(409),
      ),
    ).toBe('CONFLICT');
    const archived = data(
      await send('archiver', 'post', '/ADM11_BASIC/archive', {
        expectedVersion: basic.catalogVersion,
        reason: 'CATALOG_RETIREMENT',
      }).expect(200),
    );
    expect(archived.plan).toMatchObject({
      status: 'ARCHIVED',
      canDelete: false,
    });
    expect(archived.plan!.references).toBeGreaterThan(0);
    expect(
      (await catalog.list()).some((offer) => offer.code === 'ADM11_BASIC'),
    ).toBe(false);
    expect((await catalog.find('ADM11_BASIC'))?.isActive).toBe(false);
    expect(
      error(
        await send('manager', 'patch', '/ADM11_BASIC', {
          expectedVersion: basic.catalogVersion + 1,
          trialDays: 3,
          reason: 'CORRECTION',
        }).expect(409),
      ),
    ).toBe('CONFLICT');
    const listed = data<{ plans: View[] }>(await list().expect(200)).plans.find(
      (item) => item.code === 'ADM11_BASIC',
    );
    expect(listed?.status).toBe('ARCHIVED');
  });

  it('never reaches tenant-private offers and records a sanitized audit trail', async () => {
    const owner = await db.user.create({
      data: {
        email: `adm11-${randomUUID()}@example.test`,
        normalizedEmail: `adm11-${randomUUID()}@example.test`,
        firstName: 'O',
        lastName: 'F',
        displayName: 'O F',
        status: 'ACTIVE',
      },
    });
    const base = await db.plan.findUniqueOrThrow({
      where: { key: 'ESSENTIAL' },
    });
    const tenant = await db.organization.create({
      data: {
        ownerUserId: owner.id,
        planId: base.id,
        slug: 'adm11-' + randomUUID(),
        displayName: 'Tenant',
        primarySegment: 'HVAC_R',
        status: 'ACTIVE',
      },
    });
    await db.plan.create({
      data: {
        key: 'ADM11_PRIVATE',
        name: 'Privado',
        description: '',
        catalogTenantId: tenant.id,
        commercial: base.commercial ?? undefined,
        capabilities: base.capabilities,
      },
    });
    await send('manager', 'patch', '/ADM11_PRIVATE', {
      expectedVersion: 1,
      trialDays: 1,
      reason: 'CORRECTION',
    }).expect(404);
    expect(
      data<{ plans: View[] }>(await list().expect(200)).plans.some(
        (item) => item.code === 'ADM11_PRIVATE',
      ),
    ).toBe(false);

    const rows = await db.auditLog.findMany({
      where: { entityType: 'PLAN', action: { startsWith: 'CORPORATE_PLAN_' } },
    });
    expect(rows.length).toBeGreaterThan(10);
    const text = JSON.stringify(rows.map((row) => row.metadata));
    expect(text).toContain(principal);
    expect(text).not.toContain(secrets.manager);
    expect(
      rows.every((row) => row.organizationId === null && row.userId === null),
    ).toBe(true);
  });
});
