import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RequestContextService } from '../../../context';
import {
  RlsTransaction,
  type PrismaTransactionClient as Tx,
} from '../../../database';
import { JobProcessorRegistry } from '../../jobs/job-processor.registry';
import { BackgroundJobQueue } from '../../jobs/background-job.queue';
import {
  JOB_QUEUES,
  type JobProcessor,
  type BackgroundJobRecord,
} from '../../jobs/background-job.types';
import { Encoder, vector } from './encoder';
export const semantic = () =>
  process.env.ORBIT_TOOLKIT_SEMANTIC_ENABLED === 'true';
@Injectable()
export class SearchIndexer implements JobProcessor {
  readonly queue = JOB_QUEUES.toolkitIndex;
  constructor(
    private readonly registry: JobProcessorRegistry,
    private readonly jobs: BackgroundJobQueue,
    private readonly contexts: RequestContextService,
    private readonly rls: RlsTransaction,
    private readonly encoder: Encoder,
  ) {}
  onModuleInit() {
    this.registry.register(this);
  }
  async schedule(tx: Tx, id: string, after = '') {
    if (!semantic()) return;
    const { organizationId, userId } = this.contexts.get();
    if (!organizationId || !userId) throw Error('TK_INDEX_CONTEXT');
    await this.jobs.enqueue(
      {
        queue: this.queue,
        scope: 'ORGANIZATION',
        organizationId,
        actorUserId: userId,
        businessUnitIds: [],
        correlationId: id,
        jobKey: [id, this.encoder.version, after].join(':'),
        payload: { id, after, version: this.encoder.version },
        maxAttempts: 3,
      },
      tx,
    );
  }
  private scope<T>(fn: (tx: Tx) => Promise<T>) {
    return this.rls.runAmbient(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tk_index','yes',true)`;
      return fn(tx);
    });
  }
  async process(job: BackgroundJobRecord, signal?: AbortSignal) {
    const { id, after, version } = job.payload;
    if (
      !semantic() ||
      process.env.ORBIT_TOOLKIT_ENABLED !== 'true' ||
      typeof id !== 'string' ||
      typeof after !== 'string' ||
      version !== this.encoder.version
    )
      return;
    const rows = await this.scope(
      (tx) => tx.$queryRaw<{ hash: string; body: string }[]>`
 SELECT DISTINCT ON (d.content_hash) d.content_hash AS hash,d.body FROM tk_search_documents d
 WHERE d.release_id=${id}::uuid AND d.content_hash>${after}
 AND NOT EXISTS(SELECT FROM tk_search_vectors v WHERE v.content_hash=d.content_hash AND v.model_version=${version})
 ORDER BY d.content_hash LIMIT 16`,
    );
    signal?.throwIfAborted();
    const vectors = rows.length
      ? await this.encoder.encode(
          rows.map((r) => r.body),
          'passage',
        )
      : [];
    signal?.throwIfAborted();
    if (!semantic()) return;
    await this.scope(async (tx) => {
      // Recheck release, purpose and expiry under worker RLS after inference.
      if (rows.length)
        await tx.$executeRaw`INSERT INTO tk_search_vectors(model_version,content_hash,embedding)
 SELECT ${version},x.hash,x.vec::extensions.vector FROM (VALUES ${Prisma.join(rows.map((r, i) => Prisma.sql`(${r.hash},${vector(vectors[i])})`))}) x(hash,vec)
 WHERE EXISTS(SELECT FROM tk_search_documents d WHERE d.release_id=${id}::uuid AND d.content_hash=x.hash)
 ON CONFLICT DO NOTHING`;
      if (rows.length === 16) await this.schedule(tx, id, rows[15]!.hash);
      else
        await tx.$executeRaw`INSERT INTO tk_search_ready(release_id,model_version)
 SELECT ${id}::uuid,${version} WHERE EXISTS(SELECT FROM tk_search_documents WHERE release_id=${id}::uuid)
 AND NOT EXISTS(SELECT FROM tk_search_documents d WHERE d.release_id=${id}::uuid AND NOT EXISTS(SELECT FROM tk_search_vectors v WHERE v.content_hash=d.content_hash AND v.model_version=${version}))
 ON CONFLICT DO NOTHING`;
    });
  }
}
