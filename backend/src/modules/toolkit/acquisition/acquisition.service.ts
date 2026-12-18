import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { TkRun, TkPolicy, TkGrant } from '@prisma/client';
import {
  RlsTransaction,
  type PrismaTransactionClient as Tx,
} from '../../../database';
import {
  ConflictException,
  ForbiddenException,
  ValidationException,
} from '../../../exceptions';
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
import {
  AcquisitionHttp,
  IntakeFailure,
  destination,
  digest,
  validateBytes,
  byteLimit,
  mime,
} from './adapters';
import type {
  PolicyDto,
  StartDto,
  ApprovalDto,
  ControlDto,
} from './acquisition.dto';
import { ToolkitAccess } from '../toolkit.access';

type Run = TkRun & { policy: TkPolicy };
const denied = (): never => {
  throw new ForbiddenException('Aquisição não autorizada', 'TK_INTAKE_DENIED');
};
const conflict = (): never => {
  throw new ConflictException(
    'Transição de aquisição inválida',
    'TK_INTAKE_STATE',
  );
};
const enabled = () =>
  process.env.ORBIT_TOOLKIT_ENABLED === 'true' &&
  process.env.ORBIT_TOOLKIT_EDITOR_ENABLED === 'true' &&
  process.env.ORBIT_TOOLKIT_ACQUISITION_ENABLED === 'true';
export const hashKey = (source: string, ids: string[], hash: string) =>
  'toolkit/private/' +
  source +
  '/' +
  digest([...ids].sort().join(':')) +
  '/' +
  hash;
const include = { policy: true } as const;
export function approvedGrants(grants: TkGrant[], manual: boolean) {
  return [manual ? 'MANUAL' : 'FETCH', 'STORAGE'].map((p) => {
    const grant = grants.find(
      (g) => g.purpose === p && !g.revokedAt && g.expiresAt > new Date(),
    );
    return grant ?? denied();
  });
}

@Injectable()
export class AcquisitionService implements JobProcessor, OnModuleInit {
  readonly queue = JOB_QUEUES.toolkitAcquisition;
  constructor(
    private readonly rls: RlsTransaction,
    private readonly jobs: BackgroundJobQueue,
    private readonly registry: JobProcessorRegistry,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly http: AcquisitionHttp,
    private readonly access: ToolkitAccess,
  ) {}
  onModuleInit() {
    this.registry.register(this);
  }
  private async audit(
    tx: Tx,
    actorId: string,
    subjectId: string,
    topic: string,
    reason: string,
  ) {
    await tx.tkEvent.create({
      data: { actorId, subjectId, topic: 'toolkit.intake.' + topic, reason },
    });
    return { id: subjectId };
  }
  async policy(
    tx: Tx,
    authorId: string,
    organizationId: string,
    sourceId: string,
    input: PolicyDto,
  ) {
    const { reason, ...data } = input;
    const source = await tx.tkSource.findUnique({ where: { id: sourceId } });
    if (!source) denied();
    try {
      destination(source!.url, input.domain);
      for (const url of input.urls) destination(url, input.domain);
    } catch {
      throw new ValidationException('Origem não autorizada');
    }
    if (
      input.connector === 'manual-v1'
        ? input.urls.length !== 0
        : !input.urls.length
    )
      conflict();
    if (input.connector === 'api-v1' && input.format !== 'JSON') conflict();
    await tx.tkPolicy.create({
      data: { ...data, authorId, organizationId, sourceId },
    });
    return this.audit(tx, authorId, sourceId, 'policy', reason);
  }
  async approve(tx: Tx, actor: string, sourceId: string, input: ApprovalDto) {
    const p = await tx.tkPolicy.findUnique({ where: { sourceId } });
    if (
      !p ||
      p.state === 'REVOKED' ||
      (input.state === 'APPROVED' && p.authorId === actor)
    )
      return denied();
    await tx.tkPolicy.update({
      where: { sourceId },
      data: { state: input.state },
    });
    if (input.state !== 'APPROVED')
      await tx.tkRun.updateMany({
        where: { sourceId, state: { in: ['PAUSED', 'READY', 'RUNNING'] } },
        data: {
          epoch: { increment: 1 },
          state: input.state === 'REVOKED' ? 'CANCELLED' : 'PAUSED',
        },
      });
    return this.audit(tx, actor, sourceId, input.state, input.reason);
  }
  private async rights(
    tx: Tx,
    sourceId: string,
    manual: boolean,
    ids?: string[],
  ) {
    const grants = await tx.tkGrant.findMany({
      where: { sourceId, id: ids ? { in: ids } : undefined },
      orderBy: { expiresAt: 'desc' },
    });
    return approvedGrants(grants, manual);
  }
  private async enqueue(tx: Tx, run: TkRun, availableAt: Date) {
    await this.jobs.enqueue(
      {
        organizationId: run.organizationId,
        actorUserId: run.actorId,
        queue: this.queue,
        scope: 'ORGANIZATION',
        businessUnitIds: [],
        correlationId: run.id,
        jobKey: [run.id, run.epoch].join(':'),
        payload: { runId: run.id, epoch: run.epoch },
        availableAt,
        maxAttempts: 5,
      },
      tx,
    );
  }
  private async store(key: string, body: Buffer) {
    const ref = { bucket: this.storage.defaultBucket, objectKey: key };
    if (!(await this.storage.head(ref))) {
      await this.storage.put({
        ...ref,
        body,
        mimeType: 'application/octet-stream',
        cacheControl: 'private, no-store',
      });
    } else if (digest(await this.storage.get(ref)) !== digest(body))
      throw new IntakeFailure('HASH_MISMATCH');
  }
  async preflight(tx: Tx, sourceId: string, bytes: number) {
    const policy = await tx.tkPolicy.findUnique({ where: { sourceId } });
    if (
      !policy ||
      policy.state !== 'APPROVED' ||
      policy.connector !== 'manual-v1'
    )
      return denied();
    await this.rights(tx, sourceId, true);
    const maximum = byteLimit(policy.format, sourceId);
    if (!Number.isSafeInteger(maximum) || bytes > maximum)
      throw new ValidationException('TK_SIZE');
    return maximum;
  }
  async reconcile(
    tx: Tx,
    actor: string,
    sourceId: string,
    data: { grants: string[]; sha256: string; reason: string },
  ) {
    if (
      !(await tx.tkPolicy.findUnique({ where: { sourceId } })) ||
      (await tx.tkGrant.count({
        where: { sourceId, id: { in: data.grants } },
      })) !== 2
    )
      return denied();
    const objectKey = hashKey(sourceId, data.grants, data.sha256);
    const ref = { objectKey, bucket: this.storage.defaultBucket };
    if (
      (await tx.tkRun.count({
        where: {
          sourceId,
          state: { in: ['READY', 'PAUSED', 'RUNNING', 'FAILED'] },
        },
      })) ||
      (await tx.tkManifest.count({
        where: {
          objectKey,
          OR: [{ retainUntil: { gt: new Date() } }, { batches: { some: {} } }],
        },
      })) ||
      (await tx.tkEdition.count({ where: { sha256: data.sha256 } }))
    )
      return conflict();
    if (await this.storage.head(ref)) await this.storage.remove(ref);
    return this.audit(
      tx,
      actor,
      sourceId,
      'reconcile',
      data.sha256 + ':' + data.reason,
    );
  }
  async start(
    tx: Tx,
    actorId: string,
    sourceId: string,
    input: StartDto,
    binary?: Buffer,
  ) {
    const p = await tx.tkPolicy.findUnique({ where: { sourceId } });
    if (!p || p.state !== 'APPROVED') return denied();
    const manual = p.connector === 'manual-v1';
    if (manual !== (input.file !== undefined || !!binary)) conflict();
    if (!binary && manual && (!input.file || input.file.length > 819200))
      throw new ValidationException(
        'Arquivo manual fora do limite',
        undefined,
        'TK_INVALID_FILE',
      );
    const grantIds = (await this.rights(tx, sourceId, manual)).map((g) => g.id);
    const maximum = binary
      ? await this.preflight(tx, sourceId, binary.length)
      : Math.min(8388608, byteLimit(p.format, sourceId));
    const body =
      binary ?? (input.file ? Buffer.from(input.file, 'base64') : null);
    const manualHash = body ? digest(body) : null;
    if (body) {
      try {
        await validateBytes(p.format, body, undefined, maximum);
      } catch {
        throw new ValidationException(
          'Arquivo incompatível',
          undefined,
          'TK_INVALID_FILE',
        );
      }
    }
    const run = await tx.tkRun.create({
      data: {
        sourceId,
        organizationId: p.organizationId,
        actorId,
        grantIds,
        manualHash,
        edition: input.edition,
        custody: input.custody,
      },
    });
    if (body && manualHash)
      await this.store(hashKey(sourceId, grantIds, manualHash), body);
    await this.enqueue(tx, run, p.nextAt);
    return this.audit(tx, actorId, run.id, 'start', input.reason);
  }
  async status(tx: Tx, id: string) {
    const run = await tx.tkRun.findUnique({
      where: { id },
      include: {
        attempts: { orderBy: { at: 'asc' } },
        items: {
          select: {
            id: true,
            origin: true,
            sha256: true,
            mime: true,
            bytes: true,
            cursor: true,
            changed: true,
            acquiredAt: true,
            retainUntil: true,
          },
        },
      },
    });
    return run ?? denied();
  }
  async control(tx: Tx, actor: string, id: string, input: ControlDto) {
    const r = await tx.tkRun.findUnique({ where: { id }, include });
    if (!r || ['COMPLETE', 'CANCELLED'].includes(r.state)) return conflict();
    const resume = input.action === 'resume';
    if (resume) {
      if (
        !['PAUSED', 'FAILED', 'RUNNING', 'READY'].includes(r.state) ||
        r.policy.state !== 'APPROVED' ||
        actor !== r.actorId
      )
        denied();
      if (
        ['RUNNING', 'READY'].includes(r.state) &&
        Date.now() - r.updatedAt.getTime() < 120000
      )
        conflict();
      await this.rights(tx, r.sourceId, !!r.manualHash, r.grantIds);
    }
    const updated = await tx.tkRun.update({
      where: { id, epoch: r.epoch },
      data: {
        epoch: { increment: 1 },
        state: resume
          ? 'READY'
          : input.action === 'pause'
            ? 'PAUSED'
            : 'CANCELLED',
        attempt: 0,
      },
    });
    if (resume) await this.enqueue(tx, updated, r.policy.nextAt);
    return this.audit(tx, actor, id, input.action, input.reason);
  }
  private scope<T>(work: (tx: Tx) => Promise<T>) {
    return this.rls.runAmbient(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tk_intake','worker',true)`;
      return work(tx);
    });
  }
  async authorize(tx: Tx, r: Run) {
    if (!enabled() || r.policy.state !== 'APPROVED') denied();
    const assignment = await tx.platformRoleAssignment.findFirst({
      where: {
        userId: r.actorId,
        revokedAt: null,
        role: {
          key: 'PLATFORM_ADMIN',
          permissions: { hasSome: ['platform.admin', '*'] },
          organizationId: null,
          deletedAt: null,
        },
        user: { status: 'ACTIVE', deletedAt: null },
      },
      select: { id: true },
    });
    if (
      !assignment ||
      !(await this.access.eligibleMember(tx, r.organizationId, r.actorId))
    )
      denied();
    return this.rights(tx, r.sourceId, !!r.manualHash, r.grantIds);
  }
  private async active(tx: Tx, id: string, epoch: number) {
    const r = await tx.tkRun.findFirst({
      where: { id, epoch, state: 'RUNNING' },
      include,
    });
    if (!r) throw new IntakeFailure('STALE');
    const rights = await this.authorize(tx, r);
    return { r, rights };
  }
  private async record(tx: Tx, r: TkRun, outcome: string, retryAt?: Date) {
    await tx.tkAttempt.create({
      data: { runId: r.id, cursor: r.cursor, epoch: r.epoch, outcome, retryAt },
    });
  }
  async process(job: BackgroundJobRecord, signal?: AbortSignal) {
    const { runId, epoch } = job.payload;
    if (typeof runId !== 'string' || typeof epoch !== 'number') return;
    const r = await this.scope(async (tx) => {
      const run = await tx.tkRun.findFirst({
        where: {
          id: runId,
          epoch,
          organizationId: job.organizationId,
          actorId: job.actorUserId ?? '',
          state: { in: ['READY', 'RUNNING'] },
        },
        include,
      });
      if (!run) return null;
      await tx.tkRun.update({
        where: { id: runId, epoch },
        data: { state: 'RUNNING' },
      });
      await this.record(tx, run, 'STARTED');
      return run;
    });
    if (!r) return;
    const check = async () => {
      signal?.throwIfAborted();
      await this.scope((tx) => this.active(tx, runId, epoch));
    };
    const p = r.policy;
    try {
      await check();
      let body: Buffer;
      let interval = p.intervalSeconds;
      const origin = r.manualHash ? 'manual:' + r.sourceId : p.urls[r.cursor];
      if (!origin) throw new IntakeFailure('CURSOR');
      if (r.manualHash) {
        body = await this.storage.get({
          bucket: this.storage.defaultBucket,
          objectKey: hashKey(r.sourceId, r.grantIds, r.manualHash),
        });
        if (digest(body) !== r.manualHash)
          throw new IntakeFailure('HASH_MISMATCH');
        await check();
        await validateBytes(
          p.format,
          body,
          undefined,
          byteLimit(p.format, r.sourceId, r.id),
        );
      } else {
        const data = await this.http.acquire(
          origin,
          p.domain,
          p.format,
          check,
          signal,
          interval,
          byteLimit(p.format, r.sourceId, r.id),
        );
        body = data.body;
        interval = data.delay;
      }
      const sha256 = digest(body);
      const objectKey = hashKey(r.sourceId, r.grantIds, sha256);
      await check();
      if (!r.manualHash) await this.store(objectKey, body);
      await this.scope(async (tx) => {
        const { rights } = await this.active(tx, runId, epoch);
        const previous = await tx.tkManifest.findFirst({
          where: { origin, run: { sourceId: r.sourceId } },
          orderBy: { acquiredAt: 'desc' },
        });
        const changed = previous?.sha256 !== sha256;
        const retainUntil = new Date(
          Math.min(
            Date.now() + p.retentionDays * 86400000,
            ...rights.map((g) => g.expiresAt.getTime()),
          ),
        );
        await tx.tkManifest.create({
          data: {
            runId,
            cursor: r.cursor,
            origin,
            sha256,
            objectKey,
            bucket: this.storage.defaultBucket,
            mime: mime[p.format],
            bytes: body.length,
            changed,
            retainUntil,
          },
        });
        const nextAt = new Date(Date.now() + interval * 1000);
        await tx.tkPolicy.update({
          where: { sourceId: r.sourceId },
          data: { nextAt },
        });
        const more = !r.manualHash && r.cursor + 1 < p.urls.length;
        const updated = await tx.tkRun.update({
          where: { id: runId, epoch, state: 'RUNNING' },
          data: {
            cursor: { increment: 1 },
            epoch: { increment: 1 },
            attempt: 0,
            state: more ? 'READY' : 'COMPLETE',
          },
        });
        await this.record(tx, r, changed ? 'ACQUIRED' : 'UNCHANGED');
        if (more) await this.enqueue(tx, updated, nextAt);
      });
    } catch (error) {
      if (signal?.aborted) throw new Error('TK_INTERRUPTED');
      const failure =
        error instanceof IntakeFailure
          ? error
          : error instanceof ForbiddenException
            ? new IntakeFailure('DENIED')
            : new IntakeFailure('IO_FAILURE', true);
      await this.scope(async (tx) => {
        const retry = failure.retry && r.attempt < 4;
        const wait = Math.max(
          failure.after,
          p.intervalSeconds * 1000,
          Math.ceil(5000 * 2 ** r.attempt * (1 + Math.random() / 4)),
        );
        const nextAt = new Date(Date.now() + wait);
        const updated = await tx.tkRun.updateMany({
          where: { id: runId, epoch, state: 'RUNNING' },
          data: {
            epoch: { increment: 1 },
            attempt: { increment: 1 },
            state: retry ? 'READY' : 'FAILED',
          },
        });
        if (!updated.count) return;
        await this.record(tx, r, failure.code, retry ? nextAt : undefined);
        await tx.tkPolicy.update({
          where: { sourceId: r.sourceId },
          data: { nextAt },
        });
        if (retry) await this.enqueue(tx, { ...r, epoch: epoch + 1 }, nextAt);
      });
    }
  }
}
