import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { generateUuidV7 } from '../../utils';
import { ToolkitService } from './toolkit.service';

const integration =
  process.env.TK_ISOLATED_PG === 'true' ? describe : describe.skip;
integration('TK-01 | PostgreSQL isolado, uma conexão sem BYPASSRLS', () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({
      connectionString:
        'postgresql://orbit_app:tk01app@127.0.0.1:55479/tk01_final',
      max: 1,
    }),
  });
  const service = new ToolkitService();
  const org = generateUuidV7(),
    user = generateUuidV7(),
    other = generateUuidV7();
  const reason = 'fixture';
  const run = <T>(
    actor: string,
    editor: boolean,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ) =>
    db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.organization_id',${org},true),set_config('app.actor_type','INTERNAL_USER',true),set_config('app.user_id',${actor},true),set_config('app.is_platform_admin',${String(editor)},true),set_config('app.tk_editor',${editor ? 'yes' : 'no'},true),set_config('app.tk_reader',${editor ? '' : org},true)`;
      return work(tx);
    });
  it('isola recibos editoriais por organização e ator, mesmo com autoridade global', async () => {
    const key = generateUuidV7();
    await run(user, true, async (tx) => {
      await tx.tkCommand.create({
        data: {
          actorId: user,
          organizationId: org,
          key,
          fingerprint: 'a'.repeat(64),
          result: { id: key },
        },
      });
      expect(await tx.tkCommand.count({ where: { key } })).toBe(1);
      await tx.$queryRaw`SELECT set_config('app.organization_id',${generateUuidV7()},true)`;
      expect(await tx.tkCommand.count({ where: { key } })).toBe(0);
    });
    expect(
      await run(other, true, (tx) => tx.tkCommand.count({ where: { key } })),
    ).toBe(0);
  });
  afterAll(async () => {
    await db.$disconnect();
  });
  it('protege autoria, revisão, publicação, retirada e revogação', async () => {
    const fixture = await run(user, true, async (tx) => {
      const generation =
        (await tx.tkRelease.findFirst({ orderBy: { generation: 'desc' } }))
          ?.generation ?? 0;
      const { id: sourceId } = await service.source(tx, user, {
        owner: 'fixture',
        url: 'https://example.org/' + user,
        reason,
      });
      const grant = async (purpose: 'STORAGE' | 'EXTRACTION' | 'DISPLAY') =>
        service.grant(tx, user, sourceId, {
          purpose,
          proof: 'fixture',
          expiresAt: '2099-01-01T00:00:00Z',
          reason,
        });
      await grant('STORAGE');
      await grant('EXTRACTION');
      const { id: evidenceId } = await service.evidence(tx, user, {
        sourceId,
        title: 'fixture',
        edition: '1',
        market: 'BR',
        language: 'pt',
        locator: 'p1',
        sha256: 'a'.repeat(64),
        reason,
      });
      const values = {
        namespace: user,
        identifier: '001-A',
        designation: 'fixture',
        conditions: 'fixture',
        market: 'BR',
      };
      const row = await service.submit(tx, user, {
        kind: 'MANUFACTURER',
        ...values,
        suffix: '',
        previousVersion: 0,
        reason,
        assertions: Object.entries(values).map(([field, original]) => ({
          field,
          original,
          normalized: original,
          transformation: 'identity',
          evidenceId,
        })),
      });
      return { ...row, generation, sourceId };
    });
    const { id, entityId, generation, sourceId } = fixture;
    const read = () => run(user, false, (tx) => service.read(tx, entityId, id));
    const publish = (expectedGeneration: number) =>
      run(user, true, (tx) =>
        service.publish(tx, user, {
          revisionIds: [id],
          reason,
          expectedGeneration,
        }),
      );
    const review = (actor: string) =>
      run(actor, true, (tx) =>
        service.review(tx, actor, id, { action: 'APPROVED', reason }),
      );
    await expect(read()).rejects.toThrow('TK_NOT_FOUND');
    await expect(review(user)).rejects.toThrow('TK_STATE_CONFLICT');
    await review(other);
    await expect(publish(generation)).rejects.toThrow('TK_STATE_CONFLICT');
    const grant = await run(user, true, (tx) =>
      service.grant(tx, user, sourceId, {
        purpose: 'DISPLAY',
        proof: 'test',
        reason,
        expiresAt: '2099-01-01T00:00:00Z',
      }),
    );
    await publish(generation);
    await expect(read()).resolves.toMatchObject({
      generation: generation + 1,
      revision: { id, state: 'PUBLISHED' },
    });
    await expect(run(user, false, (tx) => tx.tkRevision.count())).resolves.toBe(
      0,
    );
    await expect(db.tkMember.count()).resolves.toBe(0);
    await expect(
      run(user, false, async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.organization_id',${generateUuidV7()},true)`;
        return tx.tkMember.count();
      }),
    ).resolves.toBe(0);
    await expect(
      run(user, true, (tx) =>
        tx.tkRevision.update({
          where: { id },
          data: { designation: 'rewrite' },
        }),
      ),
    ).rejects.toThrow();
    const withdraw = (expectedGeneration: number) =>
      run(user, true, (tx) =>
        service.withdraw(tx, user, id, { reason, expectedGeneration }, false),
      );
    await expect(withdraw(generation)).rejects.toThrow('TK_STATE_CONFLICT');
    await expect(read()).resolves.toMatchObject({ generation: generation + 1 });
    await run(user, true, (tx) =>
      service.withdraw(
        tx,
        user,
        grant.id,
        { reason, expectedGeneration: generation + 1 },
        true,
      ),
    );
    await expect(read()).rejects.toThrow('TK_NOT_FOUND');
    await expect(publish(generation + 2)).rejects.toThrow('TK_STATE_CONFLICT');
    await withdraw(generation + 2);
    await expect(read()).rejects.toThrow('TK_NOT_FOUND');
  }, 20000);
});
