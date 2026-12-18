import { readFile } from 'node:fs/promises';
import { SearchCache } from './search/cache';
import { SearchService } from './search/search.service';
import { LocalE5 } from './search/encoder';
import { SearchIndexer } from './search/indexer';
import type { QueryDto } from './search/contracts';
import { HotpathRedis } from '../../common/hotpath/hotpath-redis';
import { BackgroundJobQueue } from '../jobs/background-job.queue';
import { JobProcessorRegistry } from '../jobs/job-processor.registry';
import { groupOf } from '../jobs/queue-groups';
import { setTimeout as delay } from 'node:timers/promises';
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

const suite =
  process.env.TK05_FIXTURE === 'isolated' ? describe : describe.skip;
suite('TK-05 | somente fixtures locais', () => {
  const connect = (auth: string) =>
    new PrismaClient({
      adapter: new PrismaPg({
        connectionString: 'postgresql://' + auth + '@127.0.0.1:55485/tk05',
        max: 6,
      }),
    });
  const fixtures = connect('postgres:tk05-local-only');
  const app = connect('orbit_worker:tk05worker-local');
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

  const saved = process.env;
  const encoder = new LocalE5();
  let redis: HotpathRedis;
  const ctx = (actorType: 'SYSTEM' | 'INTERNAL_USER', organizationId = org) =>
    new RequestContext({
      requestId: generateUuidV7(),
      actorType,
      userId,
      organizationId,
      businessUnitId: null,
      businessUnitIds: [],
      roles: [],
      permissions: ['assets.read'],
      ip: null,
      userAgent: null,
      locale: 'pt-BR',
    });
  afterAll(async () => {
    await encoder.onModuleDestroy();
    redis?.onModuleDestroy();
    process.env = saved;
    await fixtures.$disconnect();
    await app.$disconnect();
  });
  it('mede ranking, cache e nega acesso obsoleto', async () => {
    process.env = {
      ...saved,
      ORBIT_TOOLKIT_ENABLED: 'true',
      ORBIT_TOOLKIT_SEARCH_ENABLED: 'true',
      ORBIT_TOOLKIT_SEARCH_CACHE: 'true',
      ORBIT_TOOLKIT_SEMANTIC_ENABLED: 'true',
      TK_SEARCH_KEY: 'fixture-only-' + generateUuidV7(),
      REDIS_HOTPATH_ENABLED: 'true',
      REDIS_HOTPATH_HOST: '127.0.0.1',
      REDIS_HOTPATH_PORT: '56385',
      REDIS_HOTPATH_PASSWORD: '0123456789abcdef0123456789abcdef',
    };
    redis = new HotpathRedis();
    redis.onModuleInit();
    for (let i = 0; i < 50 && !redis.available; i++) await delay(20);
    expect(redis.available).toBe(true);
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

    const cache = new SearchCache(redis),
      engine = new SearchService(access, cache, encoder);
    const jobs = new BackgroundJobQueue(prisma, rls);
    const index = new SearchIndexer(
      new JobProcessorRegistry(),
      jobs,
      contexts,
      rls,
      encoder,
    );
    const search = (
      q: QueryDto,
      organizationId = org,
      permissions = ['assets.read'],
    ) =>
      storage.run(ctx('INTERNAL_USER', organizationId), () =>
        engine.search(
          {
            actorType: 'INTERNAL_USER',
            identity: { id: userId, organizationId },
            user: { id: userId, permissions, businessUnitIds: [] },
            organizationId,
            method: 'POST',
          } as unknown as IdentityRequest,
          q,
        ),
      );
    const grant = async (emb: boolean) => {
      const s = await fixtures.tkSource.create({
        data: {
          owner: 'synthetic',
          url: 'https://example.invalid/' + generateUuidV7(),
        },
      });
      const display = await fixtures.tkGrant.create({
        data: {
          sourceId: s.id,
          purpose: 'DISPLAY',
          proof: 'fixture',
          expiresAt: end,
        },
      });
      if (emb)
        await fixtures.tkGrant.create({
          data: {
            sourceId: s.id,
            purpose: 'EMBEDDING',
            proof: 'fixture',
            expiresAt: end,
          },
        });
      return display.id;
    };
    const eligible = await grant(true),
      onlyLexical = await grant(false);
    const generation =
      (await fixtures.tkRelease.aggregate({ _max: { generation: true } }))._max
        .generation ?? 0;
    const release = await fixtures.tkRelease.create({
      data: {
        publisherId: userId,
        generation: generation + 1,
        reason: 'isolated fixture',
      },
    });
    const names = [
      'Compressor com ruído',
      'Evaporador congelado',
      'Refrigerant leak',
      'Condenser fan motor',
      'Filtro de ar obstruído',
      'Dreno de condensado',
      'Discharge temperature',
      'Suction pressure',
      'Superaquecimento',
      'Falha no sensor',
      'Ice on coil',
      'Vazamento de água',
    ];
    const data = Array.from({ length: 5000 }, (_, i) => {
      const kind =
        i < 2
          ? 'MANUFACTURER'
          : i < 4
            ? 'ERROR_CODE'
            : i < 68
              ? 'SYMPTOM'
              : 'MODEL';
      const identifier =
        i < 2
          ? 'OEM-' + i
          : i < 4
            ? 'E1'
            : i < 68
              ? 'S-' + i
              : 'AX-' + String(i).padStart(5, '0') + '-BR';
      const entity = {
        id: generateUuidV7(),
        kind: kind as 'MODEL',
        namespace: org + '-' + i,
        market: 'BR',
        identifier,
        suffix: '',
      };
      const revision = {
        id: generateUuidV7(),
        entityId: entity.id,
        version: 1,
        authorId: userId,
        designation:
          i >= 4 && i < 16 ? names[i - 4]! : 'Equipamento de teste ' + i,
        conditions: 'BR',
        segment: 'HVAC',
      };
      return { entity, revision };
    });
    for (let n = 0; n < data.length; n += 500) {
      const block = data.slice(n, n + 500);
      await fixtures.tkEntity.createMany({ data: block.map((r) => r.entity) });
      await fixtures.tkRevision.createMany({
        data: block.map((r) => r.revision),
      });
      await fixtures.tkMember.createMany({
        data: block.map(({ entity, revision }, j) => ({
          entityId: entity.id,
          revisionId: revision.id,
          releaseId: release.id,
          dependencies: [],
          grants: [n + j >= 4 && n + j < 68 ? eligible : onlyLexical],
          expiresAt: end,
          payload: {
            ...revision,
            entity,
            parentId:
              n + j > 1 && n + j < 4 ? data[n + j - 2]!.revision.id : null,
            state: 'PUBLISHED',
            assertions: [
              {
                source: { id: 'fixture' },
                edition: { edition: 'test' },
                span: { locator: 'A1' },
              },
            ],
          },
        })),
      });
    }
    await app.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.organization_id',${org},true),set_config('app.user_id',${userId},true),set_config('app.actor_type','INTERNAL_USER',true),set_config('app.is_platform_admin','true',true),set_config('app.tk_editor','yes',true)`;
        await tx.$queryRaw`SELECT 1 FROM tk_index_release(${release.id}::uuid)`;
        await storage.run(ctx('INTERNAL_USER'), () =>
          index.schedule(tx, release.id),
        );
      },
      { timeout: 15000 },
    );
    await fixtures.$executeRawUnsafe('ANALYZE tk_search_documents');
    await app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.organization_id',${org},true),set_config('app.user_id',${userId},true),set_config('app.actor_type','INTERNAL_USER',true),set_config('app.tk_reader',${org},true)`;
      for (const predicate of [
        "identifier_key='ax-00123-br'",
        "to_tsvector('portuguese',body) @@ plainto_tsquery('portuguese','evaporador')",
        "lower(title) OPERATOR(extensions.%) 'evaporador'",
      ]) {
        const plan = await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
          'EXPLAIN ANALYZE SELECT revision_id FROM tk_search_documents WHERE release_id=$1::uuid AND ' +
            predicate,
          release.id,
        );
        process.stdout.write(
          plan
            .map((x) => x['QUERY PLAN'])
            .filter((x) => /Scan .*tk_search_|Execution Time/.test(x))
            .join(' ') + '\n',
        );
      }
    });
    const begin = performance.now();
    for (let i = 0; i < 6; i++) {
      const job = await jobs.claim(groupOf(index.queue), [index.queue], 'tk05');
      if (!job) break;
      await storage.run(ctx('SYSTEM'), () => index.process(job));
      await jobs.succeed(job);
    }
    const vectors = await fixtures.$queryRaw<
      { n: number }[]
    >`SELECT count(*)::int n FROM tk_search_vectors`;
    process.stdout.write(
      JSON.stringify({
        vectors,
        indexMs: performance.now() - begin,
        rss: process.memoryUsage().rss,
      }) + '\n',
    );
    expect(vectors[0]?.n).toBe(64);
    const exact = { query: 'AX-00123-BR', market: 'BR', semantic: true };
    expect((await search(exact)).state).toBe('RESOLVED');
    expect((await search(exact)).state).toBe('RESOLVED');
    expect(cache.metrics.hit).toBeGreaterThan(0);
    expect((await search({ ...exact, market: 'US' })).state).toBe('ABSTAIN');
    expect((await search({ query: 'E1' })).state).toBe('NEEDS_INPUT');
    expect(
      (await search({ query: 'E1', manufacturer: 'OEM-1', market: 'BR' }))
        .results.length,
    ).toBe(1);
    expect((await search({ query: 'E2', semantic: true })).state).toBe(
      'ABSTAIN',
    );
    await expect(search(exact, generateUuidV7())).rejects.toThrow(
      'TK_NOT_ELIGIBLE',
    );
    await expect(search(exact, org, [])).rejects.toThrow();
    const first = await search({ query: 'E1', limit: 1 });
    expect(first.next).toBeTruthy();
    const second = await search({ query: 'E1', limit: 1, cursor: first.next! });
    expect(first.results[0]?.revision.id).not.toBe(
      second.results[0]?.revision.id,
    );
    await expect(
      search({ query: 'E2', limit: 1, cursor: first.next! }),
    ).rejects.toThrow();
    expect(
      (await search({ query: 'evaporador congeldo', kind: 'SYMPTOM' }))
        .results[0]?.channels,
    ).toContain('trigram');
    expect((await search({ ...exact, query: 'AX-00123-US' })).state).toBe(
      'ABSTAIN',
    );
    expect(
      (await search({ query: 'superheat', semantic: true, market: 'US' }))
        .state,
    ).toBe('ABSTAIN');
    const test = [
      'compressor ruído',
      'evaporador congelado',
      'perda de fluido refrigerante',
      'ventilador do condensador',
      'filtro de ar',
      'condensate drain',
      'temperatura de descarga',
      'pressão de sucção',
      'superheat',
      'sensor failure',
      'gelo na serpentina',
      'water leaking',
    ];
    for (const semantic of [false, true]) {
      const ranks: number[] = [];
      for (const [i, query] of test.entries()) {
        const response = await search({
          query,
          semantic,
          market: 'BR',
          kind: 'SYMPTOM',
        });
        const pos =
          response.results.findIndex(
            (x) => x.revision.id === data[i + 4]!.revision.id,
          ) + 1;
        ranks.push(pos);
      }
      process.stdout.write(JSON.stringify({ semantic, ranks }) + '\n');
      if (semantic)
        expect(ranks.filter(Boolean).length).toBeGreaterThanOrEqual(10);
    }
    const bench = async (label: string, build: (n: number) => QueryDto) => {
      const ms: number[] = [];
      for (let i = 0; i < 20; i++)
        await Promise.all(
          [0, 1].map(async (j) => {
            const t = performance.now();
            await search(build(i * 2 + j));
            ms.push(performance.now() - t);
          }),
        );
      ms.sort((a, b) => a - b);
      process.stdout.write(
        JSON.stringify({ label, p95: ms[37], median: ms[19], max: ms[39] }) +
          '\n',
      );
    };
    await bench('cache', () => exact);
    await bench('exact', (i) => ({
      query: 'AX-00' + (500 + i) + '-BR',
      market: 'BR',
    }));
    await bench('structured', (i) => ({
      query: 'AX-00' + (600 + i) + '-BR',
      kind: 'MODEL',
      market: 'BR',
      segment: 'HVAC',
    }));
    await bench('hybrid', (i) => ({
      query:
        'compressor ' +
        String.fromCharCode(97 + (i % 20)) +
        String.fromCharCode(97 + Math.floor(i / 20)),
      kind: 'SYMPTOM',
      semantic: true,
    }));
    process.stdout.write(JSON.stringify(cache.metrics) + '\n');
    const broken = jest
      .spyOn(encoder, 'encode')
      .mockRejectedValue(new Error('offline'));
    expect(
      (await search({ query: 'evaporador', semantic: true })).results.length,
    ).toBeGreaterThan(0);
    broken.mockRestore();
    await fixtures.organizationSubscription.update({
      where: { id },
      data: { status: 'SUSPENDED' },
    });
    await expect(search(exact)).rejects.toThrow();
    await fixtures.organizationSubscription.update({
      where: { id },
      data: {
        status: 'TRIALING',
        trialStartsAt: new Date(Date.now() - 86400000),
        trialEndsAt: now,
      },
    });
    await expect(search(exact)).rejects.toThrow();
    await fixtures.organizationSubscription.update({
      where: { id },
      data: { status: 'ACTIVE' },
    });
    expect((await search(exact)).state).toBe('RESOLVED');
    expect((await search({ query: 'S-4', market: 'BR' })).state).toBe(
      'RESOLVED',
    );
    await fixtures.tkGrant.update({
      where: { id: onlyLexical },
      data: { revokedAt: new Date() },
    });
    expect((await search(exact)).state).toBe('ABSTAIN');
    redis.onModuleDestroy();
    expect((await search({ query: 'S-4', market: 'BR' })).state).toBe(
      'RESOLVED',
    );
    expect(cache.metrics.fallback).toBeGreaterThan(0);
    await fixtures.tkRelease.create({
      data: {
        generation: generation + 2,
        publisherId: userId,
        reason: 'withdraw all',
      },
    });
    expect((await search({ query: 'S-4', market: 'BR' })).state).toBe(
      'ABSTAIN',
    );
    const editorial = JSON.parse(
      await readFile(
        '../docs/architecture/toolkit/TK-04-evaluation.json',
        'utf8',
      ),
    ) as { queries: { q: string }[] };
    expect(editorial.queries).toHaveLength(13);
    for (const { q } of editorial.queries)
      expect((await search({ query: q })).state).toBe('ABSTAIN');
    await fixtures.organizationMembership.update({
      where: { id: membership.id },
      data: { deletedAt: now },
    });
    await expect(search(exact)).rejects.toThrow();
  }, 100000);
});
