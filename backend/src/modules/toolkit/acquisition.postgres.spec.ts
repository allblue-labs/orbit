import { ProcessingController } from './processing/processing.controller';
import { ProcessingService } from './processing/processing.service';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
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

// Separate persistent pilot: never run synthetic suites against the corpus.
const pilot = process.env.TK04_CORPUS === 'local-open-v1';
const integration =
  pilot || process.env.TK_ISOLATED_PG === 'true' ? describe : describe.skip;
integration('TK-02 | fila e armazenamento privado', () => {
  const connect = (auth: string) =>
    new PrismaClient({
      adapter: new PrismaPg({
        connectionString:
          'postgresql://' +
          auth +
          (pilot ? '@127.0.0.1:55484/tk04' : '@127.0.0.1:55479/tk02_prisma'),
        max: 1,
      }),
    });
  const fixtures = connect(
    pilot ? 'postgres:tk04-corpus-local' : 'postgres:tk01local',
  );
  const app = connect(
    pilot ? 'orbit_worker:tk04worker-local' : 'orbit_worker:tk02worker-local',
  );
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
  const root = pilot
    ? join(process.cwd(), 'storage/objects/tk04')
    : mkdtempSync(join(tmpdir(), 'orbit-tk02-'));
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
  const reason = pilot ? 'TK04-OPEN-1 | local, sem publicação' : 'fixture';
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
    if (pilot) mkdirSync(root, { recursive: true, mode: 0o700 });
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
    if (!pilot) rmSync(root, { recursive: true, force: true });
  });
  if (!pilot)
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
  if (!pilot)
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
  if (!pilot)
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

  if (!pilot)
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

  const live = !pilot && process.env.TK_WIKIDATA === 'true' ? it : it.skip;
  live(
    'TK-03 Wikidata: aquisição até revisão sem publicar',
    async () => {
      process.env.ORBIT_TOOLKIT_PROCESSING_ENABLED = 'true';
      const service = new ProcessingService(
        rls,
        jobs,
        registry,
        objects,
        intake,
        tk,
      );
      service.onModuleInit();
      const fluid = process.env.TK_FLUID === 'true';
      const item = fluid ? 'Q423029' : 'Q1157589';
      const url =
        'https://www.wikidata.org/wiki/Special:EntityData/' + item + '.json';
      const proof = 'CC0 https://www.wikidata.org/wiki/Help:Data_access';
      const reviewer = generateUuidV7();
      const sourceId = await edit(async (tx) => {
        const { id } = await tk.source(tx, userId, {
          url,
          owner: 'Wikidata',
          reason,
        });
        await intake.policy(tx, userId, org, id, {
          domain: 'www.wikidata.org',
          contentType: fluid ? 'wikidata-refrigerant' : 'wikidata-manufacturer',
          market: 'GLOBAL',
          language: 'pt',
          territory: 'GLOBAL',
          terms: proof,
          format: 'JSON',
          connector: 'api-v1',
          urls: [url],
          intervalSeconds: 1,
          retentionDays: 1,
          reason,
        });
        await intake.approve(tx, reviewer, id, { state: 'APPROVED', reason });
        for (const purpose of [
          'STORAGE',
          'FETCH',
          'EXTRACTION',
          'DERIVATIVE',
          'DISPLAY',
        ] as const)
          await tk.grant(tx, userId, id, {
            purpose,
            proof,
            expiresAt: '2099-01-01T00:00:00Z',
            reason,
          });
        return id;
      });
      const run = await processOne((await start(sourceId, false)).id);
      if (run.state !== 'COMPLETE') throw Error(JSON.stringify(run.attempts));
      const m = run.items[0]!;
      const enqueue = () =>
        edit((tx) => service.start(tx, userId, m.id, reason));
      const batch = await enqueue();
      const job = await jobs.claim(
        groupOf(service.queue),
        [service.queue],
        'test',
      );
      if (!job || job.correlationId !== batch.id) throw Error('job');
      await storage.run(context(false), () => service.process(job));
      await jobs.succeed(job);
      expect(await enqueue()).toEqual({ id: batch.id, complete: true });
      const list = await edit((tx) => service.list(tx, batch.id, -1));
      const id = list.items![0]!.id;
      const candidate = await edit((tx) => service.inspect(tx, id));
      expect(candidate.identifier).toBe(item);
      if (fluid) {
        const claims = (
          candidate.fields as { key: string; raw: string; path: string }[]
        ).filter((f) => f.key.startsWith('p2'));
        expect(claims.some((f) => f.key === 'p274')).toBe(true);
        expect(candidate.issues).toContain('TECHNICAL_REVIEW');
        await expect(
          edit((tx) => service.decide(tx, reviewer, id, 'APPROVED', reason)),
        ).rejects.toThrow();
        process.stdout.write(
          JSON.stringify({
            bytes: m.bytes,
            hash: m.sha256,
            candidate: id,
            claims: claims.map(({ key, path, raw }) => ({ key, path, raw })),
          }) + '\n',
        );
        return;
      }
      expect(candidate.issues).toEqual([]);
      expect(JSON.stringify(candidate.fields)).toContain('Daikin');
      await expect(
        edit((tx) => service.decide(tx, userId, id, 'APPROVED', reason)),
      ).rejects.toThrow();
      await edit((tx) => service.decide(tx, reviewer, id, 'APPROVED', reason));
      expect((await edit((tx) => service.inspect(tx, id))).decision).toBe(
        'APPROVED',
      );
      process.stdout.write(
        JSON.stringify({
          hash: m.sha256,
          bytes: m.bytes,
          batch: batch.id,
          candidate: id,
          fields: (candidate.fields as unknown[]).slice(0, 2),
        }) + '\n',
      );
      await fixtures.tkGrant.updateMany({
        where: { sourceId, purpose: 'DERIVATIVE' },
        data: { revokedAt: new Date() },
      });
      await expect(edit((tx) => service.inspect(tx, id))).rejects.toThrow();
    },
    60000,
  );

  const documents =
    !pilot && process.env.TK_DOCUMENT_TESTS === 'true' ? it : it.skip;
  documents(
    'TK-03 binário > 8 MiB, retenção, revisão imutável e encaminhamento',
    async () => {
      process.env.ORBIT_TOOLKIT_PROCESSING_ENABLED = 'true';
      const service = new ProcessingService(
        rls,
        jobs,
        registry,
        objects,
        intake,
        tk,
      );
      const module = await Test.createTestingModule({
        controllers: [ProcessingController],
        providers: [
          { provide: ToolkitAccess, useValue: access },
          { provide: ProcessingService, useValue: service },
          { provide: AcquisitionService, useValue: intake },
        ],
      }).compile();
      const nest = module.createNestApplication();
      try {
        configureApiVersioning(nest);
        const doc = SwaggerModule.createDocument(
          nest,
          new DocumentBuilder().build(),
        );
        expect(Object.keys(doc.paths)).toHaveLength(8);
      } finally {
        await nest.close();
      }
      const sourceId = await source(true);
      const identifier = generateUuidV7();
      const body = Buffer.from(
        JSON.stringify([
          {
            kind: 'MANUFACTURER',
            id: identifier,
            manufacturer: 'Fixture',
            name: 'Fixture',
            conditions: 'teste',
            market: 'BR',
            namespace: 'test',
          },
        ]) + ' '.repeat(8388608),
      );
      const run = await edit(async (tx) => {
        for (const purpose of ['DERIVATIVE', 'EXTRACTION', 'DISPLAY'] as const)
          await tk.grant(tx, userId, sourceId, {
            purpose,
            proof: 'fixture',
            expiresAt: '2099-01-01T00:00:00Z',
            reason,
          });
        return intake.start(
          tx,
          userId,
          sourceId,
          { edition: '1', custody: 'fixture', reason },
          body,
        );
      });
      const result = await processOne(run.id);
      const m = result.items[0]!;
      expect(m.bytes).toBe(body.length);
      await expect(
        edit((tx) =>
          intake.reconcile(tx, userId, sourceId, {
            grants: result.grantIds,
            reason,
            sha256: m.sha256,
          }),
        ),
      ).rejects.toThrow();
      const batch = await edit((tx) => service.start(tx, userId, m.id, reason));
      const job = await jobs.claim(
        groupOf(service.queue),
        [service.queue],
        'test',
      );
      if (!job || job.correlationId !== batch.id) throw Error('job');
      await storage.run(context(false), () => service.process(job));
      await jobs.succeed(job);
      const list = await edit((tx) => service.list(tx, batch.id, -1));
      const first = list.items![0]!.id;
      const { id } = await edit((tx) =>
        service.decide(tx, userId, first, 'SUPERSEDED', reason, {
          index: 3,
          key: 'name',
          value: 'Corrigido',
        }),
      );
      expect((await edit((tx) => service.inspect(tx, first))).decision).toBe(
        'SUPERSEDED',
      );
      await edit((tx) =>
        service.decide(tx, generateUuidV7(), id, 'APPROVED', reason),
      );
      const revision = await edit((tx) =>
        service.forward(tx, userId, id, {
          kind: 'MANUFACTURER',
          identifier,
          namespace: 'test',
          market: 'BR',
          suffix: '',
          conditions: 'teste',
          designation: 'Corrigido',
          previousVersion: 0,
          reason,
          bindings: [
            '',
            'identifier',
            '',
            'designation',
            'conditions',
            'market',
            'namespace',
          ].flatMap((field, index) => (field ? [{ field, index }] : [])),
        }),
      );
      expect(
        await fixtures.tkAssertion.count({
          where: { revisionId: revision.id },
        }),
      ).toBe(5);
      const same = await fixtures.tkCandidate.findUniqueOrThrow({
        where: { id },
      });
      const other = await fixtures.tkCandidate.create({
        data: {
          batchId: same.batchId,
          position: 9,
          authorId: userId,
          version: 1,
          scope: same.scope,
          identifier,
          kind: 'MANUFACTURER',
          fields: [{ key: 'name', raw: 'Outro', normalized: 'Outro' }],
          issues: [],
        },
      });
      expect(
        (await edit((tx) => service.inspect(tx, other.id))).conflicts,
      ).toContain(id);
      await expect(
        edit((tx) =>
          service.decide(tx, generateUuidV7(), other.id, 'APPROVED', reason),
        ),
      ).rejects.toThrow();
      expect(await fixtures.tkRelease.count()).toBe(0);
    },
    30000,
  );

  if (pilot)
    it('TK-04 | corpus aberto persistente sem decisão editorial', async () => {
      process.env.ORBIT_TOOLKIT_PROCESSING_ENABLED = 'true';
      const processing = new ProcessingService(
        rls,
        jobs,
        registry,
        objects,
        intake,
        tk,
      );
      processing.onModuleInit();
      const datasets = [
        '5xn2-dv4h',
        'wati-2tfp',
        'mgiu-hu4z',
        'Q423029',
        'Q421742',
        'Q407225',
        'Q131189',
        'Q1157589',
      ];
      for (const key of datasets) {
        const wiki = key.startsWith('Q');
        const domain = wiki ? 'www.wikidata.org' : 'data.energystar.gov';
        const url =
          'https://' +
          domain +
          (wiki
            ? '/wiki/Special:EntityData/' + key + '.json'
            : '/resource/' + key + '.json?$limit=250&$order=pd_id');
        const proof = wiki
          ? 'CC0 https://www.wikidata.org/wiki/Help:Data_access'
          : 'EPA Open Data https://edg.epa.gov/EPA_Data_License.html dataset ' +
            key;
        const prior = await fixtures.tkSource.findUnique({ where: { url } });
        if (prior) {
          const ready = await fixtures.tkBatch.findFirst({
            where: {
              manifest: { run: { sourceId: prior.id } },
              complete: true,
            },
          });
          if (ready) continue;
          throw Error(
            'Lote incompleto: retomar pela execução existente ' + prior.id,
          );
        }
        const sourceId = await edit(async (tx) => {
          const { id } = await tk.source(tx, userId, {
            url,
            owner: wiki ? 'Wikidata' : 'US EPA ENERGY STAR',
            reason,
          });
          await intake.policy(tx, userId, org, id, {
            domain,
            contentType: wiki
              ? key === 'Q1157589'
                ? 'wikidata-manufacturer'
                : 'wikidata-refrigerant'
              : 'epa:' + key,
            market: wiki ? 'GLOBAL' : 'AS_REPORTED',
            language: wiki ? 'mul' : 'en',
            territory: wiki ? 'GLOBAL' : 'markets',
            terms: proof,
            format: 'JSON',
            connector: 'api-v1',
            urls: [url],
            intervalSeconds: 2,
            retentionDays: 90,
            reason,
          });
          // Local fixture for the acquisition gate only. No review, DISPLAY or release.
          await intake.approve(tx, generateUuidV7(), id, {
            state: 'APPROVED',
            reason:
              'Política de aquisição isolada, licença aberta; ator de teste',
          });
          for (const purpose of [
            'STORAGE',
            'FETCH',
            'EXTRACTION',
            'DERIVATIVE',
          ] as const)
            await tk.grant(tx, userId, id, {
              purpose,
              proof,
              expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(),
              reason,
            });
          return id;
        });
        const run = await edit((tx) =>
          intake.start(tx, userId, sourceId, {
            edition: 'TK04-OPEN-1:' + key + ':' + new Date().toISOString(),
            custody: 'HTTPS | ' + domain + ' | TK04 local',
            reason,
          }),
        );
        const job = await jobs.claim(
          groupOf(intake.queue),
          [intake.queue],
          'tk04-local',
        );
        if (!job || job.correlationId !== run.id) throw Error('queue mismatch');
        await storage.run(context(false), () => intake.process(job));
        await jobs.succeed(job);
        const acquired = await fixtures.tkRun.findUniqueOrThrow({
          where: { id: run.id },
          include: { items: true, attempts: true },
        });
        if (acquired.state !== 'COMPLETE')
          throw Error(JSON.stringify(acquired.attempts));
        const m = acquired.items[0]!;
        const batch = await edit((tx) =>
          processing.start(tx, userId, m.id, reason),
        );
        const work = await jobs.claim(
          groupOf(processing.queue),
          [processing.queue],
          'tk04-local',
        );
        if (!work || work.correlationId !== batch.id)
          throw Error('processing mismatch');
        await storage.run(context(false), () => processing.process(work));
        await jobs.succeed(work);
        expect(
          await edit((tx) => processing.start(tx, userId, m.id, reason)),
        ).toEqual({ id: batch.id, complete: true });
        const count = await fixtures.tkCandidate.count({
          where: { batchId: batch.id },
        });
        expect(count).toBeGreaterThan(0);
        await expect(
          edit((tx) => processing.list(tx, batch.id, -1)),
        ).rejects.toThrow();
        await expect(
          edit((tx) =>
            intake.reconcile(tx, userId, sourceId, {
              sha256: m.sha256,
              grants: acquired.grantIds,
              reason,
            }),
          ),
        ).rejects.toThrow();
        process.stdout.write(
          JSON.stringify({ key, count, sha: m.sha256, bytes: m.bytes }) + '\n',
        );
      }
      expect(await fixtures.tkRelease.count()).toBe(0);
      expect(await fixtures.tkDecision.count()).toBe(0);
    }, 240000);
});
