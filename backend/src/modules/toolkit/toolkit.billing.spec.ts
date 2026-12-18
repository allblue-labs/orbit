import { Test } from '@nestjs/testing';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { configureApiVersioning } from '../../configure-api';
import {
  ToolkitController,
  ToolkitAdminController,
} from './toolkit.controller';
import { VerifiedPlatformAuthority } from '../../common/verified-platform-authority';
import { ToolkitService } from './toolkit.service';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import {
  RequestContext,
  RequestContextService,
  RequestContextStorage,
} from '../../context';
import {
  PrismaService,
  RlsTransaction,
  RlsContextProvider,
} from '../../database';
import { generateUuidV7 } from '../../utils';
import { CommercialPlanService } from '../subscription-plans/catalog/commercial-plan.service';
import { SubscriptionRepository } from '../subscription-plans/subscriptions/subscription.repository';
import { SubscriptionService } from '../subscription-plans/subscriptions/subscription.service';
import { EntitlementRepository } from '../subscription-plans/entitlements/entitlement.repository';
import { EntitlementService } from '../subscription-plans/entitlements/entitlement.service';
import { EntitlementMapper } from '../subscription-plans/entitlements/entitlement.mapper';
import { EntitlementMetrics } from '../subscription-plans/entitlements/entitlement.metrics';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';
import { ToolkitAccess } from './toolkit.access';

const integration =
  process.env.TK_ISOLATED_PG === 'true' ? describe : describe.skip;
integration('TK-01 | vínculo e assinatura canônica no PostgreSQL local', () => {
  const connect = (auth: string) =>
    new PrismaClient({
      adapter: new PrismaPg({
        connectionString:
          'postgresql://' + auth + '@127.0.0.1:55479/tk01_final',
        max: 1,
      }),
    });
  const fixtures = connect('postgres:tk01local');
  const app = connect('orbit_app:tk01app');
  const prisma = app as PrismaService;
  const storage = new RequestContextStorage();
  const contexts = new RequestContextService(storage);
  const rls = new RlsTransaction(prisma, new RlsContextProvider(contexts));
  const plans = new CommercialPlanService(prisma, rls, contexts);
  const subscriptions = new SubscriptionService(
    new SubscriptionRepository(prisma, rls),
    plans,
  );
  const rights = new EntitlementService(
    new EntitlementRepository(rls),
    subscriptions,
    rls,
    contexts,
    new EntitlementMetrics(),
    plans,
    new EntitlementMapper(),
  );
  const access = new ToolkitAccess(rls, subscriptions, rights);
  const userId = generateUuidV7(),
    org = generateUuidV7();
  const commandKey = generateUuidV7();
  const run = (
    organizationId = org,
    editor = false,
    platformAuthority?: VerifiedPlatformAuthority,
  ) => {
    const req = {
      identity: { id: userId, organizationId, platformAuthority },
      method: 'POST',
      path: '/toolkit/admin/sources',
      header: () => commandKey,
      organizationId,
      user: { id: userId },
      actorType: 'INTERNAL_USER',
    } as unknown as IdentityRequest;
    return storage.run(
      new RequestContext({
        requestId: generateUuidV7(),
        platformAuthority,
        userId,
        organizationId,
        businessUnitId: null,
        businessUnitIds: [],
        roles: [],
        permissions: ['assets.read'],
        ip: null,
        userAgent: null,
        locale: 'pt-BR',
      }),
      async () => {
        if (platformAuthority)
          return access.run(req, editor, (tx, actor) =>
            new ToolkitService().source(tx, actor, {
              owner: 'fixture',
              url: 'https://example.org/' + commandKey,
              reason: 'fixture',
            }),
          );
        return access.run(req, editor, (tx) => tx.tkRevision.count());
      },
    );
  };
  const env = process.env;
  beforeAll(() => {
    process.env = {
      ...env,
      ORBIT_TOOLKIT_ENABLED: 'true',
      ORBIT_TOOLKIT_EDITOR_ENABLED: 'true',
    };
  });
  afterAll(async () => {
    process.env = env;
    await app.$disconnect();
    await fixtures.$disconnect();
  });
  it('documenta somente as onze rotas v1 com autenticação e DTOs', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ToolkitController, ToolkitAdminController],
      providers: [ToolkitService, { provide: ToolkitAccess, useValue: access }],
    }).compile();
    const nest = moduleRef.createNestApplication();
    try {
      configureApiVersioning(nest);
      const doc = SwaggerModule.createDocument(
        nest,
        new DocumentBuilder().addBearerAuth().build(),
      );
      expect(Object.keys(doc.paths)).toHaveLength(11);
      for (const [path, route] of Object.entries(doc.paths)) {
        expect(path.startsWith('/api/v1/toolkit/')).toBe(true);
        expect((route.get ?? route.post)?.security).toContainEqual({
          bearer: [],
        });
        if (route.post) expect(route.post.requestBody).toBeDefined();
      }
      expect(doc.components?.schemas?.RevisionDto).toBeDefined();
    } finally {
      await nest.close();
    }
  });
  it('aplica Essencial, suspensão, troca de empresa, trial, expiração e perda do vínculo', async () => {
    const email = userId + '@example.org';
    const plan = await fixtures.plan.findUniqueOrThrow({
      where: { key: 'ESSENTIAL' },
    });
    const snapshot = (plan.commercial as Prisma.JsonObject)
      .entitlements as Prisma.InputJsonObject;
    await fixtures.user.create({
      data: {
        id: userId,
        email,
        normalizedEmail: email,
        firstName: 'TK',
        lastName: 'Fixture',
        displayName: 'Fixture',
        status: 'ACTIVE',
      },
    });
    await fixtures.organization.create({
      data: {
        id: org,
        slug: org,
        displayName: 'Fixture',
        primarySegment: 'HVAC',
        ownerUserId: userId,
        planId: plan.id,
        status: 'ACTIVE',
      },
    });
    const role = await fixtures.role.create({
      data: {
        organizationId: org,
        key: 'TK_FIXTURE',
        name: 'Fixture',
        permissions: ['assets.read'],
      },
    });
    const membership = await fixtures.organizationMembership.create({
      data: { organizationId: org, userId, roleId: role.id },
    });
    const now = new Date(),
      end = new Date(Date.now() + 86400000);
    const { id } = await fixtures.organizationSubscription.create({
      data: {
        organizationId: org,
        planCode: plan.key,
        catalogVersion: plan.catalogVersion,
        entitlementsSnapshot: snapshot,
        billingInterval: 'MONTHLY',
        status: 'ACTIVE',
        billingAnchorAt: now,
        currentPeriodStart: now,
        currentPeriodEnd: end,
      },
    });
    process.env.ORBIT_TOOLKIT_ENABLED = 'false';
    try {
      await expect(run()).rejects.toThrow('TK_DISABLED');
    } finally {
      process.env.ORBIT_TOOLKIT_ENABLED = 'true';
    }
    await expect(run()).resolves.toBe(0);
    await expect(run(org, true)).rejects.toThrow('TK_ACCESS_DENIED');
    const roleId = generateUuidV7();
    const authority = VerifiedPlatformAuthority.fromPersistedAssignments(
      userId,
      [
        {
          id: generateUuidV7(),
          userId,
          roleId,
          revokedAt: null,
          role: {
            id: roleId,
            organizationId: null,
            key: 'PLATFORM_ADMIN',
            deletedAt: null,
            permissions: ['platform.admin'],
            allowedSurfaces: ['WEB'],
          },
        },
      ],
    );
    const receipt = await run(org, true, authority);
    expect(await run(org, true, authority)).toEqual(receipt);
    await expect(run(generateUuidV7())).rejects.toThrow('TK_NOT_ELIGIBLE');
    const update = (data: Prisma.OrganizationSubscriptionUpdateInput) =>
      fixtures.organizationSubscription.update({ where: { id }, data });
    await update({ entitlementsSnapshot: { capabilities: ['TOOLKIT'] } });
    await expect(run()).rejects.toThrow('TK_ELIGIBILITY_UNAVAILABLE');
    await update({ status: 'SUSPENDED', entitlementsSnapshot: snapshot });
    await expect(run()).rejects.toThrow('TK_NOT_ELIGIBLE');
    await update({
      status: 'ACTIVE',
      entitlementsSnapshot: { ...snapshot, capabilities: [] },
    });
    await expect(run()).rejects.toThrow('TK_NOT_ELIGIBLE');
    await update({ status: 'TRIALING', trialStartsAt: now, trialEndsAt: end });
    await expect(run()).resolves.toBe(0);
    await update({
      trialStartsAt: new Date(now.getTime() - 86400000),
      trialEndsAt: now,
    });
    await expect(run()).rejects.toThrow('TK_NOT_ELIGIBLE');
    await update({ status: 'ACTIVE', entitlementsSnapshot: snapshot });
    await fixtures.organizationMembership.update({
      where: { id: membership.id },
      data: { deletedAt: now },
    });
    await expect(run()).rejects.toThrow('TK_NOT_ELIGIBLE');
  }, 20000);
});
