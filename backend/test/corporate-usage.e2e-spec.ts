import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';

jest.setTimeout(90_000);
const root = '/api/v1/corporate-admin/analytics/usage/';
const db = adminPrisma();
const principal = randomUUID();
const credentials = {
  usage: ['analytics:usage:read'],
  revenue: ['analytics:revenue:read'],
};
type Credential = keyof typeof credentials;
const secrets = {
  usage: randomBytes(32).toString('base64url'),
  revenue: randomBytes(32).toString('base64url'),
};
const planCode = 'USAGE_E2E_' + randomBytes(4).toString('hex').toUpperCase();
const snapshot = {
  capabilities: [],
  allocation: {
    BUSINESS_UNITS: 1,
    PLATFORM_USERS: 5,
    FIELD_TECHNICIANS: 2,
    AUXILIARY_TECHNICIANS: 2,
    ACTIVE_CUSTOMERS: 150,
    ACTIVE_EQUIPMENT: null,
  },
  usage: {
    SERVICE_ORDERS_CREATED: 10,
    PMOC_DOCUMENTS_ISSUED: null,
    RVT_DOCUMENTS_ISSUED: null,
    OTHER_DOCUMENTS_ISSUED: null,
    AUTOMATION_RUNS: 100,
    AI_COMPUTE: 0,
  },
};
const at = (value: string) => new Date(value);
const currentMonth = new Date().toISOString().slice(0, 7);
type Body = { data: Record<string, unknown> };

async function person(organizationId: string, roleId: string, field = true) {
  const id = randomUUID();
  const email = 'usage-' + id + '@example.test';
  const user = await db.user.create({
    data: {
      email,
      normalizedEmail: email,
      firstName: 'Pessoa',
      lastName: 'Teste',
      displayName: 'Pessoa Teste',
      status: 'ACTIVE',
      organizationMemberships: { create: { organizationId, roleId } },
    },
  });
  if (field)
    await db.professionalProfile.create({
      data: { organizationId, userId: user.id, fieldTechnicianEnabled: true },
    });
  return user;
}

async function tenant(options: { status?: string; active?: boolean } = {}) {
  const id = randomUUID();
  const plan = await db.plan.findUniqueOrThrow({ where: { key: 'ESSENTIAL' } });
  const email = 'usage-owner-' + id + '@example.test';
  const owner = await db.user.create({
    data: {
      email,
      normalizedEmail: email,
      firstName: 'Dona',
      lastName: 'Teste',
      displayName: 'Dona Teste',
      status: 'ACTIVE',
    },
  });
  const org = await db.organization.create({
    data: {
      ownerUserId: owner.id,
      planId: plan.id,
      slug: 'usage-' + id,
      displayName: 'Clima ' + id.slice(0, 8),
      primarySegment: 'HVAC_R',
      status: 'ACTIVE',
      createdAt: at('2008-01-01T00:00:00Z'),
    },
  });
  await db.organizationSubscription.create({
    data: {
      organizationId: org.id,
      status: options.status ?? 'ACTIVE',
      catalogVersion: plan.catalogVersion,
      planCode,
      entitlementsSnapshot: snapshot,
      billingInterval: 'MONTHLY',
      billingAnchorAt: at('2008-01-01T00:00:00Z'),
      currentPeriodStart: at('2008-01-01T00:00:00Z'),
      currentPeriodEnd: at('2099-01-01T00:00:00Z'),
      startedAt: at('2008-01-01T00:00:00Z'),
    },
  });
  if (options.active === false) return { org, technicians: [] };
  const unit = await db.businessUnit.create({
    data: {
      organizationId: org.id,
      slug: 'matriz',
      legalName: 'Matriz',
      documentType: 'CNPJ',
      documentNumber: '12345678000195',
      street: 'Rua de teste',
      city: 'Recife',
    },
  });
  const role = await db.role.create({
    data: { organizationId: org.id, key: 'USAGE_' + id, name: 'Técnico' },
  });
  const technicians = [
    await person(org.id, role.id),
    await person(org.id, role.id),
  ];
  const office = await person(org.id, role.id, false);
  let code = 0;
  const operation = (data: object) =>
    db.operation.create({
      data: {
        organizationId: org.id,
        businessUnitId: unit.id,
        code: 'OS-' + ++code,
        kind: 'MAINTENANCE',
        title: 'Manutenção',
        ...data,
      },
    });
  // Março/2008: um técnico responsável, outro auxiliar; quem concluiu do
  // escritório não tem perfil de campo e não conta.
  const march = await operation({
    responsibleFieldTechnicianId: technicians[0]!.id,
    startedAt: at('2008-03-10T12:00:00Z'),
    completedAt: at('2008-03-10T15:00:00Z'),
    completedByUserId: office.id,
    status: 'COMPLETED',
  });
  await db.operationAuxiliaryTechnician.create({
    data: {
      organizationId: org.id,
      operationId: march.id,
      userId: technicians[1]!.id,
      assignedById: office.id,
    },
  });
  // Fevereiro/2008 e operação apenas agendada em março: fora da conta.
  await operation({
    responsibleFieldTechnicianId: technicians[1]!.id,
    startedAt: at('2008-02-27T12:00:00Z'),
  });
  await operation({
    responsibleFieldTechnicianId: technicians[1]!.id,
    scheduledStart: at('2008-03-20T12:00:00Z'),
  });
  const events: [string, string][] = [
    ...Array.from(
      { length: 9 },
      () =>
        ['SERVICE_ORDERS_CREATED', '2008-03-05T10:00:00Z'] as [string, string],
    ),
    ['SERVICE_ORDERS_CREATED', '2008-02-28T23:59:59Z'],
    ['SERVICE_ORDERS_CREATED', '2008-04-01T00:00:00Z'],
    ['PMOC_DOCUMENTS_ISSUED', '2008-03-31T23:59:59Z'],
    ['PMOC_DOCUMENTS_ISSUED', '2008-03-15T10:00:00Z'],
    ['RVT_DOCUMENTS_ISSUED', '2008-03-15T10:00:00Z'],
  ];
  await db.planUsageEvent.createMany({
    data: events.map(([resource, occurred]) => ({
      organizationId: org.id,
      resource,
      windowStart: at('2008-01-01T00:00:00Z'),
      windowEnd: at('2099-01-01T00:00:00Z'),
      sourceType: 'E2E',
      sourceId: randomUUID(),
      occurredAt: at(occurred),
    })),
  });
  await db.customer.create({
    data: { organizationId: org.id, legalName: 'Cliente atual' },
  });
  return { org, technicians };
}

describe('Corporate usage analytics (PostgreSQL)', () => {
  let app: INestApplication<App>;
  const get = (path: string, filters: object, key: Credential = 'usage') =>
    request(app.getHttpServer())
      .get(root + path)
      .query(filters)
      .set(
        'Authorization',
        'Bearer orbit-ca1.local.' + key + '.' + secrets[key],
      );

  beforeAll(async () => {
    if (!process.env.ORBIT_E2E_DATABASE?.startsWith('orbit_e2e_'))
      throw new Error('Disposable database required');
    const saved = { ...process.env };
    delete process.env.ORBIT_DEPLOYMENT;
    process.env.ORBIT_CORPORATE_ADMIN_ENABLED = 'true';
    process.env.ORBIT_CORPORATE_ADMIN_CREDENTIALS = JSON.stringify(
      (Object.keys(credentials) as Credential[]).map((key) => ({
        principalId: principal,
        keyId: key,
        capabilities: credentials[key],
        environment: 'local',
        revoked: false,
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        secretSha256: createHash('sha256')
          .update(
            ['orbit-corporate-admin.v1', 'local', key, secrets[key]].join('\0'),
          )
          .digest('hex'),
      })),
    );
    try {
      const module = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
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
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });

  afterAll(async () => {
    await app?.close();
    await disconnectAdminPrisma();
  });

  it('reports historical consumption without inventing limits, audited and without names', async () => {
    const busy = await tenant();
    await tenant({ status: 'TRIALING', active: false });
    const response = await get('organizations', {
      month: '2008-03',
      planCode,
    }).expect(200);
    const body = (response.body as Body).data;
    expect(body).toMatchObject({
      month: '2008-03',
      current: false,
      planCode,
      definitions: { subscriptionBasis: 'CURRENT_OR_LAST_AT_QUERY_TIME' },
    });
    const items = body.items as Record<string, unknown>[];
    expect(items).toHaveLength(2);
    const row = items.find((item) => item.organizationId === busy.org.id)!;
    expect(row).not.toHaveProperty('organizationName');
    expect(row).toMatchObject({
      subscription: { planCode, status: 'ACTIVE' },
      activeTechnicians: 2,
      allocation: null,
      usage: {
        SERVICE_ORDERS_CREATED: {
          used: 9,
          limit: null,
          limitStatus: 'UNKNOWN',
          utilizationPercent: null,
        },
        PMOC_DOCUMENTS_ISSUED: { used: 2, limitStatus: 'UNKNOWN' },
        RVT_DOCUMENTS_ISSUED: { used: 1 },
        AI_COMPUTE: { used: 0, limit: null, utilizationPercent: null },
      },
      attention: [],
    });
    const audit = await db.auditLog.findFirst({
      where: {
        entityType: 'SAAS_ANALYTICS',
        metadata: { path: ['technicalPrincipalId'], equals: principal },
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.metadata).toMatchObject({
      operation: 'USAGE',
      outcome: 'CONFIRMED',
    });
  });

  it('shows current allocation, names on request and pages by cursor', async () => {
    const first = await get('organizations', {
      month: currentMonth,
      planCode,
      includeOrganizationName: 'true',
      limit: 1,
    }).expect(200);
    const body = (first.body as Body).data;
    const [item] = body.items as Record<string, unknown>[];
    expect(item).toHaveProperty('organizationName');
    expect(body.nextCursor).toBe(item!.organizationId);
    const second = await get('organizations', {
      month: currentMonth,
      planCode,
      limit: 1,
      after: body.nextCursor,
    }).expect(200);
    const rest = (second.body as Body).data;
    expect(rest.items).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();
    const busy = [item, ...(rest.items as Record<string, unknown>[])].find(
      (row) => (row!.subscription as { status: string }).status === 'ACTIVE',
    )!;
    expect(busy.allocation).toMatchObject({
      FIELD_TECHNICIANS: {
        used: 2,
        limit: 2,
        utilizationPercent: 100,
      },
      PLATFORM_USERS: { used: 3, limit: 5 },
      ACTIVE_CUSTOMERS: { used: 1, limit: 150 },
      ACTIVE_EQUIPMENT: { used: 0, limitStatus: 'UNLIMITED' },
    });
    expect(busy.attention).toEqual(['FIELD_TECHNICIANS']);
  });

  it('summarises plans month by month', async () => {
    const response = await get('plans', {
      from: '2008-02',
      to: '2008-04',
      planCode,
    }).expect(200);
    const months = (response.body as Body).data.months as {
      month: string;
      plans: Record<string, unknown>[];
    }[];
    expect(months.map((m) => m.month)).toEqual([
      '2008-02',
      '2008-03',
      '2008-04',
    ]);
    expect(months[1]!.plans).toEqual([
      expect.objectContaining({
        planCode,
        organizations: 2,
        bySubscriptionStatus: { ACTIVE: 1, TRIALING: 1 },
        activeOrganizations: 1,
        activeTechnicians: { total: 2, median: 2, p90: 2 },
        serviceOrdersPerActiveTechnician: 4.5,
        organizationsNearTechnicianLimit: null,
      }),
    ]);
    expect(months[0]!.plans[0]).toMatchObject({
      activeTechnicians: { total: 1 },
      usage: { SERVICE_ORDERS_CREATED: { total: 1 } },
    });
  });

  it('rejects other capabilities, bad months and long ranges', async () => {
    await get('organizations', { month: '2008-03' }, 'revenue').expect(403);
    await get('organizations', { month: '2008-13' }).expect(400);
    await get('organizations', { month: '2999-01' }).expect(400);
    await get('plans', { from: '2006-01', to: '2008-03' }).expect(400);
    await get('plans', { from: '2008-03', to: '2008-01' }).expect(400);
  });
});
