import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AcquisitionService } from './acquisition/acquisition.service';
import { AcquisitionHttp, IntakeFailure } from './acquisition/adapters';
import { OutboundDns } from '../../network/outbound-dns';
import { BackgroundJobQueue } from '../jobs/background-job.queue';
import { JobProcessorRegistry } from '../jobs/job-processor.registry';
import { groupOf } from '../jobs/queue-groups';
import { LocalFilesystemStorageProvider } from '../storage/providers/local-filesystem.storage';
import { Test } from '@nestjs/testing';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { configureApiVersioning } from '../../configure-api';
import { AcquisitionController } from './acquisition/acquisition.controller';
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

import { ToolkitAccess } from './toolkit.access';

const integration =
  process.env.TK_ISOLATED_PG === 'true' ? describe : describe.skip;
integration('TK-02 | fila e armazenamento privado', () => {
  const connect = (auth: string) =>
    new PrismaClient({
      adapter: new PrismaPg({
        connectionString:
          'postgresql://' + auth + '@127.0.0.1:55479/tk02_prisma',
        max: 1,
      }),
    });
  const fixtures = connect('postgres:tk01local');
  const app = connect('orbit_worker:tk02worker-local');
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

  const registry = new JobProcessorRegistry();
  const jobs = new BackgroundJobQueue(prisma, rls);
  const http = new AcquisitionHttp(new OutboundDns());
  const root = mkdtempSync(join(tmpdir(), 'orbit-tk02-'));
  const objects = new LocalFilesystemStorageProvider(
    'private',
    root,
    'http://localhost',
    'fixture',
  );
  const intake = new AcquisitionService(
    rls,
    jobs,
    registry,
    objects,
    http,
    access,
  );
  const tk = new ToolkitService();
  const env = process.env;
  const reason = 'fixture';
  const context = (editor: boolean) =>
    new RequestContext({
      requestId: generateUuidV7(),
      actorType: editor ? 'INTERNAL_USER' : 'SYSTEM',
      userId,
      organizationId: org,
      businessUnitId: null,
      businessUnitIds: [],
      roles: [],
      permissions: [],
      platformAuthority: editor ? authority : undefined,
      ip: null,
      userAgent: null,
      locale: 'pt-BR',
    });
  let authority: VerifiedPlatformAuthority;
  const edit = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) =>
    storage.run(context(true), () =>
      rls.run(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.tk_editor','yes',true)`;
        return work(tx);
      }),
    );
  beforeAll(async () => {
    process.env = {
      ...env,
      ORBIT_TOOLKIT_ENABLED: 'true',
      ORBIT_TOOLKIT_EDITOR_ENABLED: 'true',
      ORBIT_TOOLKIT_ACQUISITION_ENABLED: 'true',
    };
    intake.onModuleInit();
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
    await fixtures.organizationMembership.create({
      data: { organizationId: org, userId, roleId: role.id },
    });
    const now = new Date(),
      end = new Date(Date.now() + 86400000);
    await fixtures.organizationSubscription.create({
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

    const globalRole =
      (await fixtures.role.findFirst({
        where: { organizationId: null, key: 'PLATFORM_ADMIN' },
      })) ??
      (await fixtures.role.create({
        data: {
          key: 'PLATFORM_ADMIN',
          name: 'Fixture',
          permissions: ['platform.admin'],
        },
      }));
    const assignment = await fixtures.platformRoleAssignment.create({
      data: { userId, roleId: globalRole.id },
      include: { role: true },
    });
    authority = VerifiedPlatformAuthority.fromPersistedAssignments(userId, [
      assignment,
    ]);
  });
  afterAll(async () => {
    process.env = env;
    await fixtures.$disconnect();
    await app.$disconnect();
    rmSync(root, { recursive: true, force: true });
  });
  it('expõe cinco contratos administrativos v1', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AcquisitionController],
      providers: [
        { provide: AcquisitionService, useValue: intake },
        { provide: ToolkitAccess, useValue: access },
      ],
    }).compile();
    const nest = moduleRef.createNestApplication();
    try {
      configureApiVersioning(nest);
      const doc = SwaggerModule.createDocument(
        nest,
        new DocumentBuilder().addBearerAuth().build(),
      );
      expect(Object.keys(doc.paths)).toHaveLength(5);
      expect(doc.components?.schemas?.StartDto).toBeDefined();
    } finally {
      await nest.close();
    }
  });
  const source = (manual: boolean) =>
    edit(async (tx) => {
      const { id } = await tk.source(tx, userId, {
        url: 'https://example.org/' + generateUuidV7(),
        owner: 'fixture',
        reason,
      });
      await intake.policy(tx, userId, org, id, {
        domain: 'example.org',
        contentType: 'fixture',
        market: 'BR',
        language: 'pt',
        territory: 'BR',
        terms: 'test',
        format: 'JSON',
        connector: manual ? 'manual-v1' : 'api-v1',
        urls: manual ? [] : ['https://example.org/a', 'https://example.org/b'],
        intervalSeconds: 1,
        retentionDays: 1,
        reason,
      });
      await intake.approve(tx, generateUuidV7(), id, {
        state: 'APPROVED',
        reason,
      });
      for (const purpose of ['STORAGE', manual ? 'MANUAL' : 'FETCH'] as const)
        await tk.grant(tx, userId, id, {
          purpose,
          proof: 'fixture',
          expiresAt: '2099-01-01T00:00:00Z',
          reason,
        });
      return id;
    });
  const start = (id: string, manual: boolean) =>
    edit((tx) =>
      intake.start(tx, userId, id, {
        edition: '1',
        custody: 'fixture',
        reason,
        file: manual
          ? Buffer.from('{"fixture":1}').toString('base64')
          : undefined,
      }),
    );
  const processOne = async (id: string) => {
    await fixtures.backgroundJob.updateMany({
      where: { organizationId: org, correlationId: id, status: 'PENDING' },
      data: { availableAt: new Date(0) },
    });
    const job = await jobs.claim(groupOf(intake.queue), [intake.queue], 'test');
    if (!job) throw new Error('job ausente');
    expect(job.organizationId).toBe(org);
    await storage.run(context(false), () => intake.process(job));
    await jobs.succeed(job);
    return fixtures.tkRun.findUniqueOrThrow({
      where: { id },
      include: { items: true, attempts: true },
    });
  };
  it('importa duas vezes, armazena um objeto e não publica', async () => {
    const id = await source(true);
    const put = jest.spyOn(objects, 'put');
    const first = await processOne((await start(id, true)).id);
    expect(first.state).toBe('COMPLETE');
    const second = await processOne((await start(id, true)).id);
    expect(second.items[0]?.changed).toBe(false);
    expect(put).toHaveBeenCalledTimes(1);
    expect(await fixtures.tkRelease.count()).toBe(0);
    put.mockRestore();
  });
  it('preserva cursor em falha e pausa; revogação impede novo download', async () => {
    const fetch = jest
      .spyOn(http, 'acquire')
      .mockRejectedValueOnce(new IntakeFailure('HTTP_429', true, 60000))
      .mockResolvedValue({ body: Buffer.from('{}'), delay: 1 });
    const sourceId = await source(false);
    const { id } = await start(sourceId, false);
    const retry = await processOne(id);
    expect(retry.cursor).toBe(0);
    expect(
      retry.attempts.some((a) => a.outcome === 'HTTP_429' && a.retryAt),
    ).toBe(true);
    const first = await processOne(id);
    expect(first.cursor).toBe(1);
    await edit((tx) =>
      intake.control(tx, userId, id, { action: 'pause', reason }),
    );
    expect((await processOne(id)).state).toBe('PAUSED');
    await edit((tx) =>
      intake.control(tx, userId, id, { action: 'resume', reason }),
    );
    await fixtures.tkGrant.updateMany({
      where: { sourceId, purpose: 'FETCH' },
      data: { revokedAt: new Date() },
    });
    const last = await processOne(id);
    expect(last.state).toBe('FAILED');
    expect(last.items).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockRestore();
  });

  it('retoma após desconexão sem repetir o item confirmado e descarta job cancelado', async () => {
    const fetch = jest
      .spyOn(http, 'acquire')
      .mockResolvedValueOnce({ body: Buffer.from('{}'), delay: 1 })
      .mockRejectedValueOnce(new Error('disconnect'))
      .mockResolvedValue({ body: Buffer.from('{}'), delay: 1 });
    const sourceId = await source(false);
    const { id } = await start(sourceId, false);
    expect((await processOne(id)).cursor).toBe(1);
    expect((await processOne(id)).cursor).toBe(1);
    const done = await processOne(id);
    expect(done.state).toBe('COMPLETE');
    expect(done.items).toHaveLength(2);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://example.org/a',
      'https://example.org/b',
      'https://example.org/b',
    ]);
    const next = await start(sourceId, false);
    await edit((tx) =>
      intake.control(tx, userId, next.id, { action: 'cancel', reason }),
    );
    expect((await processOne(next.id)).state).toBe('CANCELLED');
    expect(fetch).toHaveBeenCalledTimes(3);
    fetch.mockRestore();
  });
});
