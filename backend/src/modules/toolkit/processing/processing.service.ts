import { Injectable, Inject } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  RlsTransaction,
  type PrismaTransactionClient as Tx,
} from '../../../database';
import { ConflictException, ForbiddenException } from '../../../exceptions';
import {
  STORAGE_PROVIDER,
  type StorageProvider,
} from '../../storage/storage.types';
import { BackgroundJobQueue } from '../../jobs/background-job.queue';
import { JobProcessorRegistry } from '../../jobs/job-processor.registry';
import {
  JOB_QUEUES,
  type BackgroundJobRecord,
  type JobProcessor,
} from '../../jobs/background-job.types';
import { AcquisitionService } from '../acquisition/acquisition.service';
import { digest, validateBytes, byteLimit } from '../acquisition/adapters';
import { extract, extractor, normalize, type Cell } from './extract';
import { ToolkitService } from '../toolkit.service';
import type { ForwardDto } from './processing.controller';
import type { AssertionDto } from '../toolkit.dto';
const include = { run: { include: { policy: true } } } as const;
const batchInclude = { manifest: { include } } as const;
type Manifest = Prisma.TkManifestGetPayload<{ include: typeof include }>;
function deny(): never {
  throw new ForbiddenException('TK_PROCESS_DENIED', 'TK_PROCESS_DENIED');
}
function conflict(): never {
  throw new ConflictException('TK_PROCESS_CONFLICT', 'TK_PROCESS_CONFLICT');
}
export function processingEnabled() {
  if (
    process.env.ORBIT_TOOLKIT_PROCESSING_ENABLED !== 'true' ||
    process.env.ORBIT_TOOLKIT_ACQUISITION_ENABLED !== 'true'
  )
    deny();
}
const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
@Injectable()
export class ProcessingService implements JobProcessor {
  readonly queue = JOB_QUEUES.toolkitProcessing;
  constructor(
    private readonly rls: RlsTransaction,
    private readonly jobs: BackgroundJobQueue,
    private readonly registry: JobProcessorRegistry,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly intake: AcquisitionService,
    private readonly toolkit: ToolkitService,
  ) {}
  onModuleInit() {
    this.registry.register(this);
  }
  private async rights(tx: Tx, m: Manifest, ids?: string[], display = false) {
    processingEnabled();
    if (m.run.policy.state !== 'APPROVED' || m.retainUntil <= new Date())
      deny();
    const grants = await tx.tkGrant.findMany({
      where: {
        sourceId: m.run.sourceId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { expiresAt: 'desc' },
    });
    return [
      'STORAGE',
      'EXTRACTION',
      'DERIVATIVE',
      ...(display ? ['DISPLAY'] : []),
    ].map(
      (p) =>
        grants.find(
          (g) =>
            g.purpose === p &&
            (p !== 'STORAGE' || m.run.grantIds.includes(g.id)) &&
            (!ids || p === 'DISPLAY' || ids.includes(g.id)),
        )?.id ?? deny(),
    );
  }
  async start(tx: Tx, actorId: string, id: string, reason: string) {
    const m =
      (await tx.tkManifest.findUnique({ where: { id }, include })) ?? deny();
    const grantIds = await this.rights(tx, m);
    const fingerprint = digest(
      JSON.stringify([
        m.run.sourceId,
        m.run.edition,
        m.sha256,
        extractor,
        grantIds,
      ]),
    );
    let batch = await tx.tkBatch.findUnique({ where: { fingerprint } });
    if (!batch)
      batch = await tx.tkBatch.create({
        data: { manifestId: id, actorId, extractor, fingerprint, grantIds },
      });
    if (!batch.complete) {
      if (batch.actorId !== actorId) deny();
      await this.jobs.enqueue(
        {
          queue: this.queue,
          organizationId: m.run.organizationId,
          actorUserId: actorId,
          scope: 'ORGANIZATION',
          businessUnitIds: [],
          jobKey: batch.id,
          correlationId: batch.id,
          payload: { batchId: batch.id },
          maxAttempts: 3,
        },
        tx,
      );
    }
    await tx.tkEvent.create({
      data: {
        subjectId: batch.id,
        actorId,
        topic: 'toolkit.process.request',
        reason,
      },
    });
    return { id: batch.id, complete: batch.complete };
  }
  private scope<T>(work: (tx: Tx) => Promise<T>) {
    return this.rls.runAmbient(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tk_intake','worker',true)`;
      return work(tx);
    });
  }
  async process(job: BackgroundJobRecord, signal?: AbortSignal) {
    if (this.running) throw Error('TK_PARSER_BUSY');
    this.running = true;
    try {
      await this.execute(job, signal);
    } finally {
      this.running = false;
    }
  }
  private running = false;
  private async execute(job: BackgroundJobRecord, signal?: AbortSignal) {
    const id = String(job.payload.batchId);
    const check = async (tx: Tx) => {
      signal?.throwIfAborted();
      const b =
        (await tx.tkBatch.findUnique({
          where: { id },
          include: batchInclude,
        })) ?? deny();
      if (
        b.actorId !== job.actorUserId ||
        b.manifest.run.organizationId !== job.organizationId ||
        b.extractor !== extractor
      )
        deny();
      await this.intake.authorize(tx, {
        ...b.manifest.run,
        actorId: b.actorId,
      });
      await this.rights(tx, b.manifest, b.grantIds);
      return b;
    };
    const batch = await this.scope(check);
    if (batch.complete) return;
    const m = batch.manifest,
      p = m.run.policy;
    const ref = { objectKey: m.objectKey, bucket: m.bucket };
    if (m.bytes > byteLimit(p.format, m.run.sourceId, m.runId)) deny();
    if ((await this.storage.head(ref))?.sizeBytes !== m.bytes) deny();
    const body = await this.storage.get(ref);
    if (body.length !== m.bytes || digest(body) !== m.sha256) deny();
    await validateBytes(p.format, body, m.mime, 67108864);
    await this.scope(check);
    const rows = await extract(p.format, body, signal);
    const checkpoint = await this.scope((tx) =>
      tx.tkCandidate.count({ where: { batchId: id, version: 1 } }),
    );
    for (let offset = checkpoint; offset < rows.length; offset += 50) {
      await this.scope(async (tx) => {
        const current = await check(tx);
        if (current.complete) return;
        await tx.tkCandidate.createMany({
          skipDuplicates: true,
          data: rows.slice(offset, offset + 50).map((cells, i) => {
            const result = normalize(cells, p.contentType, p.market);
            return {
              ...result,
              fields: json(result.fields),
              batchId: id,
              position: offset + i,
              version: 1,
              authorId: batch.actorId,
            };
          }),
        });
        if (offset + 50 >= rows.length)
          await tx.tkBatch.update({ where: { id }, data: { complete: true } });
      });
    }
  }
  async inspect(tx: Tx, id: string) {
    const c =
      (await tx.tkCandidate.findUnique({
        where: { id },
        include: { batch: { include: batchInclude } },
      })) ?? deny();
    const { manifest: m, ...batch } = c.batch;
    if (!batch.complete) conflict();
    await this.rights(tx, m, batch.grantIds, true);
    const others = c.identifier
      ? await tx.tkCandidate.findMany({
          where: {
            identifier: c.identifier,
            scope: c.scope,
            id: { not: id },
            OR: [{ decision: null }, { decision: 'APPROVED' }],
            batch: { complete: true },
          },
          take: 101,
        })
      : [];
    const fields = c.fields as unknown as (Cell & {
      normalized: string;
      originalUnit?: string;
      dimension?: string;
      tolerance?: string;
    })[];
    const conflicts = others
      .filter((row) =>
        (row.fields as unknown as typeof fields).some((f) =>
          fields.some(
            (a) =>
              a.key === f.key &&
              a.key !== 'alias' &&
              (a.normalized !== f.normalized ||
                a.dimension !== f.dimension ||
                a.tolerance !== f.tolerance),
          ),
        ),
      )
      .map((r) => r.id);
    if (others.length > 100) conflict();
    const matches = await tx.tkEntity.findMany({
      where: {
        kind: c.kind ?? undefined,
        identifier: c.identifier,
        market: m.run.policy.market,
      },
      select: { id: true, namespace: true, suffix: true },
      take: 20,
    });
    const aliases = await tx.tkEntity.findMany({
      where: {
        kind: 'ALIAS',
        identifier: {
          in: fields
            .filter((f) =>
              ['alias', 'manufacturer', 'fabricante', 'name'].includes(f.key),
            )
            .map((f) => f.normalized),
        },
        market: m.run.policy.market,
      },
      take: 20,
    });
    return {
      ...c,
      validation:
        c.decision ??
        (conflicts.length || c.issues.length ? 'QUARANTINED' : 'PENDING'),
      aliases,
      batch,
      sourceId: m.run.sourceId,
      edition: m.run.edition,
      origin: m.origin,
      sha256: m.sha256,
      market: m.run.policy.market,
      language: m.run.policy.language,
      conflicts,
      duplicates: others.map((r) => r.id),
      matches,
    };
  }
  async list(tx: Tx, id: string, after: number) {
    const batch =
      (await tx.tkBatch.findUnique({ where: { id }, include: batchInclude })) ??
      deny();
    await this.rights(tx, batch.manifest, batch.grantIds, true);
    if (!batch.complete) return { complete: false };
    return {
      complete: true,
      items: await tx.tkCandidate.findMany({
        where: {
          batchId: id,
          position: { gt: after },
          OR: [{ decision: null }, { decision: { not: 'SUPERSEDED' } }],
        },
        orderBy: { position: 'asc' },
        take: 50,
        select: {
          id: true,
          version: true,
          position: true,
          kind: true,
          identifier: true,
          decision: true,
          issues: true,
        },
      }),
    };
  }
  async decide(
    tx: Tx,
    actorId: string,
    id: string,
    action: 'APPROVED' | 'REJECTED' | 'SUPERSEDED',
    reason: string,
    correction?: { index: number; value: string; key: string },
  ) {
    const c = await this.inspect(tx, id);
    if (c.decision) conflict();
    if (
      action !== 'SUPERSEDED' &&
      (c.authorId === actorId || c.batch.actorId === actorId)
    )
      deny();
    if (action === 'APPROVED' && (c.issues.length || c.conflicts.length))
      conflict();
    await tx.tkCandidate.update({
      where: { id, decision: null },
      data: {
        decision: action,
        reviewerId: action === 'SUPERSEDED' ? null : actorId,
      },
    });
    await tx.tkEvent.create({
      data: {
        actorId,
        subjectId: id,
        topic: 'toolkit.process.' + action,
        reason,
      },
    });
    if (action !== 'SUPERSEDED') return { id };
    const fields = c.fields as unknown as (Cell & { corrected?: string })[];
    if (!correction || !fields[correction.index]) return conflict();
    const { index, value, key } = correction;
    const original = fields[index]!;
    fields[index] = { ...original, key, corrected: value };
    const m = await tx.tkManifest.findUniqueOrThrow({
      where: { id: c.batch.manifestId },
      include,
    });
    const n = normalize(
      fields.map((f) => ({ ...f, raw: f.corrected ?? f.raw })),
      m.run.policy.contentType,
      c.market,
    );
    const next = await tx.tkCandidate.create({
      data: {
        batchId: c.batchId,
        position: c.position,
        authorId: actorId,
        version: c.version + 1,
        ...n,
        fields: json(n.fields.map((f, i) => ({ ...f, raw: fields[i]!.raw }))),
      },
    });
    return { id: next.id };
  }
  async forward(tx: Tx, actor: string, id: string, input: ForwardDto) {
    const c = await this.inspect(tx, id);
    if (
      c.decision !== 'APPROVED' ||
      c.revisionId ||
      actor === c.reviewerId ||
      c.conflicts.length ||
      input.identifier !== c.identifier ||
      input.kind !== c.kind ||
      input.market !== c.market
    )
      conflict();
    const fields = c.fields as unknown as (Cell & {
      normalized: string;
      originalUnit?: string;
      dimension?: string;
      tolerance?: string;
    })[];
    const { bindings, ...revisionInput } = input;
    const assertions: AssertionDto[] = [];
    for (const { index, field } of bindings) {
      const span = fields[index];
      if (
        !span ||
        !span.raw.trim() ||
        span.raw.length > 4000 ||
        span.normalized.length > 4000
      )
        conflict();
      const required: Record<string, string> = {
        capacityW: 'cooling',
        voltageV: 'voltage',
        resistanceOhm: 'resistance',
        referenceK: 'temperature',
        displacementCm3: 'volume',
        betaK: 'beta',
      };
      if (Object.hasOwn(required, field) && span.dimension !== required[field])
        conflict();
      const value = revisionInput[field as keyof typeof revisionInput];
      if (value !== span.normalized) conflict();
      const ev = await this.toolkit.evidence(tx, actor, {
        sourceId: c.sourceId,
        title: c.origin.slice(0, 240),
        market: c.market,
        language: c.language,
        edition: c.edition,
        sha256: c.sha256,
        locator:
          'tk3:' +
          JSON.stringify({
            candidate: id,
            index,
            row: span.row,
            column: span.column,
          }),
        page: span.page,
        tableName: span.table,
        reason: input.reason,
      });
      assertions.push({
        field,
        evidenceId: ev.id,
        original: span.raw,
        normalized: span.normalized,
        originalUnit: span.originalUnit,
        transformation: extractor,
      });
    }
    const revision = await this.toolkit.submit(tx, actor, {
      ...revisionInput,
      assertions,
    });
    await tx.tkCandidate.update({
      where: { id },
      data: { revisionId: revision.id },
    });
    return revision;
  }
}
