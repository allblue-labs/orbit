import { Optional } from '@nestjs/common';
import { SearchIndexer } from './search/indexer';
import { Injectable, HttpStatus } from '@nestjs/common';
import { BaseException, ConflictException } from '../../exceptions';
import { Prisma, type TkMember } from '@prisma/client';
import type { PrismaTransactionClient as Tx } from '../../database';
import type {
  EvidenceDto,
  GrantDto,
  SourceDto,
  RevisionDto,
  ReviewDto,
  PublishDto,
  GenerationDto,
} from './toolkit.dto';
import { invalid, validateRevision } from './toolkit.rules';

function conflict(): never {
  throw new ConflictException('TK_STATE_CONFLICT', 'TK_STATE_CONFLICT');
}
function missing(): never {
  throw new BaseException(
    { message: 'TK_NOT_FOUND', code: 'TK_NOT_FOUND' },
    HttpStatus.NOT_FOUND,
  );
}
const details = {
  entity: true,
  decisions: true,
  assertions: {
    include: {
      evidence: {
        include: {
          edition: {
            include: {
              document: { include: { source: { include: { grants: true } } } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.TkRevisionInclude;
type Detailed = Prisma.TkRevisionGetPayload<{ include: typeof details }>;
type Projection = Omit<TkMember, 'releaseId' | 'payload'> & {
  payload: Prisma.InputJsonValue;
};

function project(row: Detailed, now: Date): Projection {
  const { authorId, decisions, assertions, ...revision } = row;
  if (
    !decisions.some((d) => d.action === 'APPROVED' && d.actorId !== authorId) ||
    decisions.some(
      (d) => d.action === 'WITHDRAWN' || d.action === 'QUARANTINED',
    ) ||
    !assertions.length ||
    row.risk === 'R3'
  )
    conflict();
  const grants = new Set<string>();
  let expiry = Infinity;
  const facts = assertions.map(({ evidence, ...claim }) => {
    const { edition, ...span } = evidence;
    const { document, ...issue } = edition;
    const { source, ...doc } = document;
    for (const purpose of [
      'DISPLAY',
      'STORAGE',
      'EXTRACTION',
      ...(span.locator.startsWith('tk3:') ? ['DERIVATIVE'] : []),
    ]) {
      const grant = source.grants
        .filter(
          (g) => g.purpose === purpose && !g.revokedAt && g.expiresAt > now,
        )
        .sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime())[0];
      if (!grant) conflict();
      grants.add(grant.id);
      expiry = Math.min(expiry, grant.expiresAt.getTime());
    }
    return {
      ...claim,
      span,
      edition: issue,
      document: doc,
      source: { id: source.id, url: source.url, owner: source.owner },
    };
  });
  const payload: Prisma.InputJsonValue = JSON.parse(
    JSON.stringify({ ...revision, state: 'PUBLISHED', assertions: facts }),
  ) as Prisma.InputJsonValue;
  return {
    entityId: row.entityId,
    revisionId: row.id,
    expiresAt: new Date(expiry),
    dependencies: [row.parentId, row.targetId].filter(
      (id): id is string => !!id,
    ),
    grants: [...grants],
    payload,
  };
}

@Injectable()
export class ToolkitService {
  constructor(@Optional() private readonly indexer?: SearchIndexer) {}
  private async audit(
    tx: Tx,
    actorId: string,
    subjectId: string,
    topic: string,
    reason: string,
  ) {
    await tx.tkEvent.create({
      data: { actorId, subjectId, topic: 'toolkit.' + topic, reason },
    });
    return { id: subjectId };
  }
  async source(tx: Tx, actor: string, { reason, ...data }: SourceDto) {
    const source = await tx.tkSource.create({ data });
    return this.audit(tx, actor, source.id, 'source.created', reason);
  }
  async grant(tx: Tx, actor: string, sourceId: string, input: GrantDto) {
    const { purpose, proof, reason } = input;
    const expiresAt = new Date(input.expiresAt);
    if (expiresAt <= new Date()) invalid();
    const grant = await tx.tkGrant.create({
      data: { sourceId, purpose, proof, expiresAt },
    });
    return this.audit(tx, actor, grant.id, 'grant.created', reason);
  }
  async evidence(tx: Tx, actor: string, input: EvidenceDto) {
    const {
      sourceId,
      title,
      edition,
      market,
      language,
      sha256,
      locator,
      page,
      tableName,
      reason,
    } = input;
    const grants = await tx.tkGrant.findMany({
      where: { sourceId, revokedAt: null, expiresAt: { gt: new Date() } },
    });
    if (
      !['STORAGE', 'EXTRACTION'].every((p) =>
        grants.some((g) => g.purpose === p),
      )
    )
      conflict();
    const doc = await tx.tkDocument.upsert({
      where: { sourceId_title: { sourceId, title } },
      create: { sourceId, title },
      update: {},
    });
    const key = { documentId: doc.id, edition, market, language };
    const issue = await tx.tkEdition.upsert({
      where: { documentId_edition_language_market: key },
      create: { ...key, sha256 },
      update: {},
    });
    if (issue.sha256 !== sha256) conflict();
    const span = await tx.tkEvidence.create({
      data: { editionId: issue.id, locator, page, tableName },
    });
    return this.audit(tx, actor, span.id, 'evidence.created', reason);
  }
  async submit(tx: Tx, actorId: string, input: RevisionDto) {
    const {
      kind,
      namespace,
      identifier,
      market,
      suffix,
      reason,
      previousVersion,
      assertions,
      ...technical
    } = input;
    const linked = async (id?: string) => {
      if (!id) return undefined;
      const ref = await tx.tkRevision.findUnique({
        where: { id },
        include: { entity: true },
      });
      if (!ref) missing();
      if (ref.entity.market !== market && ref.entity.market !== 'GLOBAL')
        invalid();
      return ref.entity.kind;
    };
    const { claims, conflict: divergent } = validateRevision(
      input,
      await linked(input.parentId),
      await linked(input.targetId),
    );
    const evidence = await tx.tkEvidence.findMany({
      where: { id: { in: assertions.map((a) => a.evidenceId) } },
      include: {
        edition: {
          include: {
            document: { include: { source: { include: { grants: true } } } },
          },
        },
      },
    });
    if (evidence.length !== new Set(assertions.map((a) => a.evidenceId)).size)
      missing();
    for (const e of evidence) {
      if (e.edition.market !== market && e.edition.market !== 'GLOBAL')
        invalid();
      if (
        !['STORAGE', 'EXTRACTION'].every((p) =>
          e.edition.document.source.grants.some(
            (g) => g.purpose === p && !g.revokedAt && g.expiresAt > new Date(),
          ),
        )
      )
        conflict();
    }
    const key = { kind, namespace, identifier, market, suffix };
    const entity = await tx.tkEntity.upsert({
      where: { kind_namespace_identifier_market_suffix: key },
      create: key,
      update: {},
    });
    const last = await tx.tkRevision.findFirst({
      where: { entityId: entity.id },
      orderBy: { version: 'desc' },
    });
    if ((last?.version ?? 0) !== previousVersion) conflict();
    // Uma revisão pode atualizar o suporte, mas não trocar a identidade da aresta.
    if (last) {
      for (const field of ['parentId', 'targetId'] as const) {
        const oldId = last[field];
        const newId = input[field];
        if (!oldId) continue;
        if (!newId) conflict();
        const refs = await tx.tkRevision.findMany({
          where: { id: { in: [oldId, newId] } },
          select: { entityId: true },
        });
        if (new Set(refs.map((ref) => ref.entityId)).size !== 1) conflict();
      }
    }
    const action = divergent ? 'QUARANTINED' : 'SUBMITTED';
    const row = await tx.tkRevision.create({
      data: {
        ...technical,
        authorId: actorId,
        entityId: entity.id,
        version: previousVersion + 1,
        assertions: { create: claims },
        decisions: {
          create: {
            actorId,
            action,
            reason: divergent ? 'FIELD_CONFLICT: ' + reason : reason,
          },
        },
      },
    });
    await this.audit(tx, actorId, row.id, action, reason);
    return {
      id: row.id,
      entityId: entity.id,
      version: row.version,
      state: action,
    };
  }
  async inspect(tx: Tx, id: string) {
    return (
      (await tx.tkRevision.findUnique({ where: { id }, include: details })) ??
      missing()
    );
  }
  async review(
    tx: Tx,
    actorId: string,
    revisionId: string,
    { action, reason }: ReviewDto,
  ) {
    const row = await this.inspect(tx, revisionId);
    if (
      actorId === row.authorId ||
      row.decisions.length !== 1 ||
      row.decisions[0]?.action !== 'SUBMITTED'
    )
      conflict();
    await tx.tkDecision.create({
      data: { revisionId, actorId, action, reason },
    });
    return this.audit(tx, actorId, revisionId, action, reason);
  }
  async read(tx: Tx, entityId: string, revisionId?: string) {
    const active = await tx.tkRelease.findFirst({
      orderBy: { generation: 'desc' },
      select: { id: true },
    });
    if (!active) missing();
    const current = await tx.tkMember.findFirst({
      where: {
        releaseId: active.id,
        entityId,
        revisionId,
        expiresAt: { gt: new Date() },
      },
      include: { release: { select: { generation: true } } },
    });
    if (!current) missing();
    return {
      releaseId: current.releaseId,
      generation: current.release.generation,
      revision: current.payload,
    };
  }
  private async release(
    tx: Tx,
    publisherId: string,
    input: GenerationDto,
    members: Projection[],
  ) {
    const latest = await tx.tkRelease.findFirst({
      orderBy: { generation: 'desc' },
    });
    if ((latest?.generation ?? 0) !== input.expectedGeneration) conflict();
    const generation = input.expectedGeneration + 1;
    const { id } = await tx.tkRelease.create({
      data: {
        publisherId,
        generation,
        reason: input.reason,
        members: { createMany: { data: members } },
      },
    });
    await this.audit(tx, publisherId, id, 'release.published', input.reason);
    await this.audit(tx, publisherId, id, 'catalog.invalidate', input.reason);
    await tx.$queryRaw`SELECT 1 FROM tk_index_release(${id}::uuid)`;
    await this.indexer?.schedule(tx, id);
    return { id, generation };
  }
  async publish(tx: Tx, actor: string, input: PublishDto) {
    const rows = await tx.tkRevision.findMany({
      where: { id: { in: input.revisionIds } },
      include: details,
    });
    if (
      rows.length !== input.revisionIds.length ||
      new Set(rows.map((r) => r.entityId)).size !== rows.length
    )
      conflict();
    const now = new Date();
    for (const row of rows) {
      if (row.assertions.some((a) => a.evidence.locator.startsWith('tk3:'))) {
        if (
          row.authorId === actor ||
          row.decisions.some((d) => d.actorId === actor)
        )
          conflict();
        const candidate = await tx.tkCandidate.findFirst({
          where: { revisionId: row.id, decision: 'APPROVED' },
          include: { batch: true },
        });
        if (
          !candidate ||
          [
            candidate.authorId,
            candidate.reviewerId,
            candidate.batch.actorId,
          ].includes(actor)
        )
          conflict();
      }
    }
    const members = rows.map((r) => project(r, now));
    const index = new Map(members.map((m) => [m.revisionId, m]));
    // Fechamento transitivo: expiração ou retirada de um suporte invalida seus dependentes.
    for (const m of members) {
      const closure = new Set(m.dependencies);
      const grants = new Set(m.grants);
      for (const id of closure) {
        const dep = index.get(id);
        if (!dep || id === m.revisionId) conflict();
        dep.dependencies.forEach((d) => closure.add(d));
        dep.grants.forEach((g) => grants.add(g));
        if (dep.expiresAt < m.expiresAt) m.expiresAt = dep.expiresAt;
      }
      m.dependencies = [...closure];
      m.grants = [...grants];
    }
    return this.release(tx, actor, input, members);
  }
  async withdraw(
    tx: Tx,
    actorId: string,
    id: string,
    input: GenerationDto,
    grant: boolean,
  ) {
    const active = await tx.tkRelease.findFirst({
      orderBy: { generation: 'desc' },
      include: { members: true },
    });
    if (grant) {
      const updated = await tx.tkGrant.updateMany({
        where: { id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (!updated.count) missing();
    } else {
      const row = await this.inspect(tx, id);
      if (row.decisions.some((d) => d.action === 'WITHDRAWN')) conflict();
      await tx.tkDecision.create({
        data: {
          actorId,
          revisionId: id,
          action: 'WITHDRAWN',
          reason: input.reason,
        },
      });
    }
    await this.audit(
      tx,
      actorId,
      id,
      grant ? 'grant.revoked' : 'revision.withdrawn',
      input.reason,
    );
    const kept = (active?.members ?? []).filter((m) =>
      grant
        ? !m.grants.includes(id)
        : m.revisionId !== id && !m.dependencies.includes(id),
    );
    return this.release(
      tx,
      actorId,
      input,
      kept.map(
        ({
          entityId,
          revisionId,
          dependencies,
          grants,
          expiresAt,
          payload,
        }) => ({
          entityId,
          revisionId,
          dependencies,
          grants,
          expiresAt,
          payload: payload ?? conflict(),
        }),
      ),
    );
  }
}
