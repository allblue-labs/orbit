import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { generateUuidV7 } from '../../../utils';
import type { PrismaTransactionClient as Tx } from '../../../database';
import type { IdentityRequest } from '../../identity/infrastructure/jwt-authentication.guard';
import {
  ConflictException,
  ForbiddenException,
  RateLimitException,
} from '../../../exceptions';
import { ToolkitAccess } from '../toolkit.access';
import { Encoder, vector } from './encoder';
import { busy, SearchCache } from './cache';
import { semantic } from './indexer';
import {
  fold,
  literal,
  fuse,
  resolveState,
  type QueryDto,
  type Ranking,
  type Channel,
} from './contracts';

type Version = {
  id: string;
  generation: number;
  ready: boolean;
  revoked: bigint;
};
type Row = {
  id: string;
  manufacturer: string | null;
  model: string | null;
  variant: string | null;
  firmware: string | null;
  market: string;
  kind: string;
  conditions: string;
  payload: Prisma.JsonObject;
};
const sql = Prisma.sql;
function stale(): never {
  throw new ConflictException('Reinicie a consulta', 'TK_SEARCH_STALE');
}
function filters(q: QueryDto, release: string) {
  const list = [sql`d.release_id=${release}::uuid`];
  if (q.market) list.push(sql`d.market IN (${q.market},'GLOBAL')`);
  for (const k of [
    'manufacturer',
    'model',
    'variant',
    'segment',
    'firmware',
    'kind',
  ] as const)
    if (q[k]) list.push(sql`d.${Prisma.raw(k)}=${q[k]}`);
  return Prisma.join(list, ' AND ');
}
const terms: Record<string, string> = {
  compressor: 'compressor',
  superaquecimento: 'superheat',
  superheat: 'superaquecimento',
  subcooling: 'subresfriamento',
  subresfriamento: 'subcooling',
  evaporador: 'evaporator',
  evaporator: 'evaporador',
  refrigerant: 'refrigerante',
  refrigerante: 'refrigerant',
  condenser: 'condensador',
  condensador: 'condenser',
};
@Injectable()
export class SearchService {
  private active = 0;
  private readonly logger = new Logger(SearchService.name);
  private lastReport = performance.now();
  constructor(
    private readonly access: ToolkitAccess,
    private readonly cache: SearchCache,
    private readonly encoder: Encoder,
  ) {}
  private async version(tx: Tx) {
    const [row] = await tx.$queryRaw<
      Version[]
    >`SELECT r.id,r.generation,EXISTS(SELECT FROM tk_search_ready WHERE release_id=r.id AND model_version=${this.encoder.version}) ready,
 (SELECT count(*) FROM tk_search_revoked) revoked FROM tk_releases r ORDER BY generation DESC LIMIT 1`;
    return row;
  }
  private async rank(
    tx: Tx,
    q: QueryDto,
    v: Version,
    scope: string,
  ): Promise<Ranking> {
    const where = filters(q, v.id),
      text = fold(q.query);
    const ids = async (statement: Prisma.Sql) =>
      (await tx.$queryRaw<{ id: string }[]>(statement)).map((r) => r.id);
    const exact = await ids(
      sql`SELECT d.revision_id id FROM tk_search_documents d WHERE ${where} AND d.identifier_key=${text} ORDER BY d.revision_id LIMIT 51`,
    );
    if (exact.length)
      return {
        hits: exact.map((id) => ({ id, channels: ['exact'], score: 1 })),
        degraded: false,
      };
    if (literal(q)) return { hits: [], degraded: false };
    const lists: Partial<Record<Channel, string[]>> = {};
    lists.structured = await ids(
      sql`SELECT d.revision_id id FROM tk_search_documents d WHERE ${where} AND d.title_key=${text} ORDER BY d.revision_id LIMIT 50`,
    );
    const translated = text
      .split(/\s+/)
      .map((w) => (Object.hasOwn(terms, w) ? terms[w] : w))
      .join(' ');
    const expression = sql`(plainto_tsquery('portuguese',${text}) || plainto_tsquery('english',${text}) || plainto_tsquery('simple',${translated}))`;
    const lang =
      q.language === 'en'
        ? sql`'english'::regconfig`
        : sql`'portuguese'::regconfig`;
    lists.fts =
      await ids(sql`SELECT d.revision_id id FROM tk_search_documents d WHERE ${where} AND
 (to_tsvector('portuguese',d.body) @@ ${expression} OR to_tsvector('english',d.body) @@ ${expression})
 ORDER BY ts_rank_cd(to_tsvector(${lang},d.body),${expression}) DESC,d.revision_id LIMIT 50`);
    if (text.length >= 6 && text.length <= 80 && /^[\p{L} ]+$/u.test(text))
      lists.trigram =
        await ids(sql`SELECT d.revision_id id FROM tk_search_documents d WHERE ${where} AND d.kind NOT IN ('ERROR_CODE','COMPONENT','MODEL','VARIANT','COMPRESSOR')
 AND lower(d.title) OPERATOR(extensions.%) ${text} AND extensions.similarity(lower(d.title),${text})>=0.48
 ORDER BY extensions.similarity(lower(d.title),${text}) DESC,d.revision_id LIMIT 50`);
    let degraded = false;
    if (q.semantic && semantic()) {
      if (this.cache.degraded || !v.ready) degraded = true;
      else {
        await tx.$executeRawUnsafe('SAVEPOINT tk_semantic');
        try {
          const start = performance.now();
          const embedding = await this.cache.embedding(
            this.cache.hash([scope, text]),
            async () => {
              let timer: ReturnType<typeof setTimeout> | undefined;
              try {
                const [result] = await Promise.race([
                  this.encoder.encode([text], 'query'),
                  new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(Error('deadline')), 950);
                  }),
                ]);
                vector(result);
                return result!;
              } finally {
                clearTimeout(timer);
              }
            },
          );
          this.cache.metrics.encoderMs += performance.now() - start;
          const distance = sql`v.embedding OPERATOR(extensions.<=>) ${vector(embedding)}::extensions.vector`;
          lists.semantic =
            await ids(sql`SELECT d.revision_id id FROM tk_search_documents d JOIN tk_search_vectors v ON v.content_hash=d.content_hash
 WHERE ${where} AND v.model_version=${this.encoder.version} AND d.embedding_until>statement_timestamp()
 AND NOT EXISTS(SELECT FROM tk_search_revoked r WHERE r.id=ANY(d.embedding_ids))
 AND ${distance}<=0.2 ORDER BY ${distance},d.revision_id LIMIT 50`);
        } catch {
          await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT tk_semantic');
          this.cache.metrics.encoderFailures++;
          degraded = true;
        } finally {
          await tx.$executeRawUnsafe('RELEASE SAVEPOINT tk_semantic');
        }
      }
    }
    return { hits: fuse(lists), degraded };
  }
  async search(req: IdentityRequest, q: QueryDto) {
    const actor = req.user;
    if (
      process.env.ORBIT_TOOLKIT_SEARCH_ENABLED !== 'true' ||
      !actor ||
      !actor.permissions.some((p) => p === 'assets.read' || p === '*')
    )
      throw new ForbiddenException('TK_SEARCH_DENIED');
    if (this.active >= (this.cache.degraded ? 2 : 16))
      throw new RateLimitException(1);
    this.active++;
    const start = performance.now(),
      metrics = this.cache.metrics,
      traceId = generateUuidV7();
    metrics.requests++;
    try {
      return await this.access.run(req, false, async (tx, userId) => {
        const org = req.organizationId!;
        const v = await this.version(tx);
        if (!v)
          return {
            state: 'ABSTAIN',
            traceId,
            release: null,
            next: null,
            degraded: false,
            results: [],
            missing: [],
            divergences: [],
          };
        const generation = [
          v.id,
          v.ready,
          String(v.revoked),
          semantic(),
          this.encoder.version,
        ].join(':');
        this.cache.observe(generation);
        const scope = this.cache.hash([
          generation,
          org,
          userId,
          req.businessUnitId,
          actor.businessUnitIds,
          actor.permissions,
        ]);
        const { cursor, limit = 10, ...query } = q;
        const key = this.cache.hash([scope, query, limit]);
        const offset = cursor ? Number(cursor.split('.')[0]) : 0;
        const page = (n: number) => n + '.' + this.cache.hash([key, n]);
        if (
          cursor &&
          (!Number.isSafeInteger(offset) ||
            offset < 0 ||
            offset >= 50 ||
            cursor !== page(offset))
        )
          stale();
        const rankStart = performance.now();
        const ranking = await this.cache.get(key, async () => {
          await tx.$queryRaw`SELECT set_config('statement_timeout',${this.cache.degraded ? '100ms' : '450ms'},true)`;
          return this.rank(tx, q, v, scope);
        });
        metrics.rankMs += performance.now() - rankStart;
        // Never trust cached payloads, including the winner count of an exact lookup.
        const hydration = performance.now();
        if (!(await this.access.eligibleMember(tx, org, userId)))
          throw new ForbiddenException('TK_NOT_ELIGIBLE');
        const ids = ranking.hits.map((h) => h.id);
        const semanticIds = ranking.hits
          .filter((h) => h.channels.includes('semantic'))
          .map((h) => h.id);
        const rows = ids.length
          ? await tx.$queryRaw<
              Row[]
            >`SELECT d.revision_id id,d.manufacturer,d.model,d.variant,d.market,d.kind,d.firmware,m.payload->>'conditions' conditions,
 CASE WHEN d.revision_id=ANY(${ids.slice(offset, offset + limit)}::uuid[]) THEN m.payload END payload
 FROM tk_search_documents d JOIN tk_members m ON m."revisionId"=d.revision_id AND m."releaseId"=d.release_id
 WHERE ${filters(q, v.id)} AND d.revision_id=ANY(${ids}::uuid[])
 AND (NOT(d.revision_id=ANY(${semanticIds}::uuid[])) OR (d.embedding_until>statement_timestamp() AND NOT EXISTS(SELECT FROM tk_search_revoked r WHERE r.id=ANY(d.embedding_ids))))`
          : [];
        const latest = await this.version(tx);
        if (
          !latest ||
          latest.ready !== v.ready ||
          latest.id !== v.id ||
          latest.revoked !== v.revoked
        )
          stale();
        if (rows.length !== ids.length) {
          await this.cache.invalidate(key);
          stale();
        }
        const decision = resolveState(ranking.hits, rows, q);
        const results = ranking.hits
          .slice(offset, Math.min(50, offset + limit))
          .map((h) => {
            const row = rows.find((r) => r.id === h.id) ?? busy();
            if (
              !row.payload ||
              row.payload.state !== 'PUBLISHED' ||
              !Array.isArray(row.payload.assertions) ||
              !row.payload.assertions.length
            )
              busy();
            return {
              revision: row.payload,
              channels: h.channels,
              applicability: {
                manufacturer: row.manufacturer,
                model: row.model,
                variant: row.variant,
                market: row.market,
                firmware: row.firmware,
                conditions: row.conditions,
              },
            };
          });
        metrics.hydrateMs += performance.now() - hydration;
        return {
          ...decision,
          traceId,
          results,
          release: { id: v.id, generation: v.generation },
          degraded: ranking.degraded,
          divergences: decision.state === 'CONFLICT' ? ids : [],
          next:
            offset + limit < Math.min(50, ids.length)
              ? page(offset + limit)
              : null,
        };
      });
    } finally {
      this.active--;
      metrics.totalMs += performance.now() - start;
      if (performance.now() - this.lastReport >= 60000) {
        this.lastReport = performance.now();
        this.logger.log({
          event: 'toolkit.search.cumulative',
          ...metrics,
          active: this.active,
          redisDegraded: this.cache.degraded,
        });
      }
    }
  }
}
