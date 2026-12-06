import { EntityNotFoundException } from '../../exceptions';
import type { CustomerPortalActor } from '../customer-portal/customer-portal.types';
import { PmocPortalContractService } from './pmoc-portal-contract.service';

const actor = {
  actorType: 'CUSTOMER_PORTAL',
  identityId: '01900000-0000-7000-8000-000000000001',
  sessionId: '01900000-0000-7000-8000-000000000002',
  organizationId: '01900000-0000-7000-8000-000000000003',
  customerId: '01900000-0000-7000-8000-000000000004',
} as CustomerPortalActor;

const plan = {
  id: 'plan-1',
  code: 'PMOC-ATUAL',
  name: 'Nome atual',
  startsOn: new Date('2026-01-01T00:00:00Z'),
  endsOn: null,
  frequencyAmount: 1,
  frequencyUnit: 'MONTH',
};

function firstWhere(fn: jest.Mock): Record<string, unknown> {
  const calls = fn.mock.calls as [{ where: Record<string, unknown> }][];
  return calls[0]![0].where;
}

function setup(rows: unknown[] = [], link: unknown = null) {
  const tx = {
    pmocPlanSignatureLink: {
      findMany: jest.fn().mockResolvedValue(rows),
      findFirst: jest.fn().mockResolvedValue(link),
    },
  };
  const rls = { run: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
  const pmoc = {
    contractDocumentByHash: jest
      .fn()
      .mockResolvedValue({ bytes: Buffer.from('%PDF'), fileName: 'c.pdf' }),
    signContractByHash: jest
      .fn()
      .mockResolvedValue({ state: 'ASSINADO', reason: null }),
  };
  const service = new PmocPortalContractService(rls as never, pmoc as never);
  return { service, tx, pmoc };
}

describe('PmocPortalContractService', () => {
  it('separa os que aguardam assinatura dos assinados, com o resumo congelado no envio', async () => {
    const { service, tx } = setup([
      {
        id: 'link-pendente',
        createdAt: new Date('2026-12-01T10:00:00Z'),
        expiresAt: new Date('2026-12-31T10:00:00Z'),
        revokedAt: null,
        signedAt: null,
        signerName: null,
        publicSummary: {
          code: 'PMOC-0001',
          name: 'Plano do envio',
          startsOn: '2026-02-01',
          endsOn: null,
          frequencyAmount: 1,
          frequencyUnit: 'MONTH',
          coveredEquipment: 4,
          technicalResponsible: 'Eng. Ana',
          emitterName: 'Clima Bom',
        },
        plan,
      },
      {
        id: 'link-assinado-antigo',
        createdAt: new Date('2026-10-01T10:00:00Z'),
        expiresAt: new Date('2026-10-31T10:00:00Z'),
        revokedAt: new Date('2026-11-15T10:00:00Z'),
        signedAt: new Date('2026-10-02T10:00:00Z'),
        signerName: 'Cliente',
        publicSummary: null,
        plan,
      },
    ]);

    const result = await service.list(actor);

    expect(result.pending.map((c) => c.id)).toEqual(['link-pendente']);
    expect(result.pending[0]!.plan).toMatchObject({
      code: 'PMOC-0001',
      name: 'Plano do envio',
      startsOn: '2026-02-01',
      coveredEquipment: 4,
      technicalResponsible: 'Eng. Ana',
    });
    expect(result.pending[0]!.emitterName).toBe('Clima Bom');
    expect(result.signed.map((c) => c.id)).toEqual(['link-assinado-antigo']);
    expect(result.signed[0]).toMatchObject({
      superseded: true,
      signerName: 'Cliente',
    });
    /* O plano atual só cobre envios sem resumo congelado. */
    expect(result.signed[0]!.plan.code).toBe('PMOC-ATUAL');

    const where = firstWhere(tx.pmocPlanSignatureLink.findMany);
    expect(where.organizationId).toBe(actor.organizationId);
    expect(where.plan).toMatchObject({
      customerId: actor.customerId,
      deletedAt: null,
    });
  });

  it('contrato de outro cliente responde 404, sem tocar no PDF nem na assinatura', async () => {
    const { service, tx, pmoc } = setup([], null);

    await expect(service.document(actor, 'link-x')).rejects.toBeInstanceOf(
      EntityNotFoundException,
    );
    await expect(
      service.sign(actor, 'link-x', {
        signerName: 'Fulano',
        signature: Buffer.from('png'),
      }),
    ).rejects.toBeInstanceOf(EntityNotFoundException);

    expect(firstWhere(tx.pmocPlanSignatureLink.findFirst)).toMatchObject({
      id: 'link-x',
      organizationId: actor.organizationId,
      plan: { customerId: actor.customerId },
    });
    expect(pmoc.contractDocumentByHash).not.toHaveBeenCalled();
    expect(pmoc.signContractByHash).not.toHaveBeenCalled();
  });

  it('assina pelo mesmo caminho do link público, com o hash do envio', async () => {
    const hash = 'a'.repeat(64);
    const { service, pmoc } = setup([], { tokenHash: hash });

    const result = await service.sign(actor, 'link-1', {
      signerName: 'Fulano de Tal',
      signerDocument: '123',
      signature: Buffer.from('png'),
      ip: '10.0.0.1',
      userAgent: 'Orbit',
    });

    expect(result).toEqual({ state: 'ASSINADO', reason: null });
    expect(pmoc.signContractByHash).toHaveBeenCalledWith(hash, {
      signerName: 'Fulano de Tal',
      signerDocument: '123',
      signature: Buffer.from('png'),
      mimeType: 'image/png',
      ip: '10.0.0.1',
      userAgent: 'Orbit',
    });
  });
});
