/**
 * Avisos de trabalho além da atribuição: alterado, cancelado, retirado.
 *
 * O técnico era avisado só quando recebia um atendimento. Editar, cancelar ou
 * passar o trabalho a outra pessoa não chegava ao celular — ele descobria
 * abrindo o app, ou chegando ao cliente para um atendimento cancelado.
 */
import type { EnqueueJobInput } from '../jobs/background-job.types';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import { FieldAssignmentOutbox } from './field-assignment-outbox';
import { MobileNotificationPolicy } from './mobile-notification.policy';
import { isWorkNoticeChange, workNoticeWithdrawn } from './work-notice';

const base = {
  organizationId: 'tenant',
  businessUnitId: 'unit',
  recipientUserId: 'technician',
  type: 'WORK_ASSIGNED' as const,
  factId: 'op-1:2026-12-10T12:00:00.000Z',
  resourceId: 'op-1',
  workItemId: 'SERVICE_OPERATION:op-1',
  correlationId: 'corr',
};

describe('MobileNotificationPolicy — mudanças no trabalho', () => {
  const policy = new MobileNotificationPolicy();

  it('sem mudança informada continua sendo "novo atendimento" com a mesma chave', () => {
    const resolved = policy.resolve(base);
    expect(resolved.title).toBe('Novo atendimento atribuído');
    expect(resolved.dedupeKey).toBe(
      'WORK_ASSIGNED:op-1:2026-12-10T12:00:00.000Z:technician',
    );
    expect(resolved.deepLink).toBe('/field/work-items/SERVICE_OPERATION:op-1');
  });

  it('alterado abre o próprio atendimento', () => {
    const resolved = policy.resolve({ ...base, change: 'UPDATED' });
    expect(resolved.title).toBe('Atendimento alterado');
    expect(resolved.deepLink).toBe('/field/work-items/SERVICE_OPERATION:op-1');
  });

  it.each([
    ['CANCELLED', 'Atendimento cancelado'],
    ['UNASSIGNED', 'Atendimento retirado'],
  ] as const)(
    '%s leva à caixa de avisos: o item não abre mais',
    (change, title) => {
      const resolved = policy.resolve({ ...base, change });
      expect(resolved.title).toBe(title);
      expect(resolved.deepLink).toBe('/field/inbox');
    },
  );

  it('cada mudança tem chave própria: cancelar não colide com atribuir', () => {
    const keys = (['ASSIGNED', 'UPDATED', 'CANCELLED', 'UNASSIGNED'] as const)
      .map((change) => policy.resolve({ ...base, change }).dedupeKey)
      .filter((key, index, all) => all.indexOf(key) === index);
    expect(keys).toHaveLength(4);
  });
});

describe('work-notice', () => {
  it('reconhece só as mudanças conhecidas', () => {
    expect(isWorkNoticeChange('CANCELLED')).toBe(true);
    expect(isWorkNoticeChange('DELETED')).toBe(false);
    expect(isWorkNoticeChange(undefined)).toBe(false);
  });

  it('cancelado e retirado dispensam reconferir a atribuição', () => {
    expect(workNoticeWithdrawn('CANCELLED')).toBe(true);
    expect(workNoticeWithdrawn('UNASSIGNED')).toBe(true);
    expect(workNoticeWithdrawn('UPDATED')).toBe(false);
    expect(workNoticeWithdrawn(undefined)).toBe(false);
  });
});

describe('FieldAssignmentOutbox.withdrawn', () => {
  const row = {
    id: 'op-1',
    organizationId: 'tenant',
    businessUnitId: 'unit',
    updatedAt: new Date('2026-12-10T12:00:00Z'),
  };

  function fixture(required: boolean) {
    const enqueue = jest.fn<Promise<void>, [EnqueueJobInput, unknown]>();
    enqueue.mockResolvedValue(undefined);
    const tx = {
      organization: {
        findUnique: jest.fn().mockResolvedValue({
          settings: {
            operations: { requireAssignmentAuthorization: required },
          },
        }),
      },
    } as unknown as PrismaTransactionClient;
    const outbox = new FieldAssignmentOutbox({ enqueue } as never);
    return { tx, enqueue, outbox };
  }

  it('avisa quem tinha o trabalho, com a mudança no payload', async () => {
    const { tx, enqueue, outbox } = fixture(false);
    await outbox.withdrawn(
      tx,
      { ...row, authorizedAt: null },
      'SERVICE_OPERATION:op-1',
      ['technician', 'auxiliary', 'technician', null],
      'CANCELLED',
    );
    expect(enqueue).toHaveBeenCalledTimes(2);
    const [job] = enqueue.mock.calls[0]!;
    expect(job.jobKey).toBe(
      'WORK_CANCELLED:SERVICE_OPERATION:op-1:2026-12-10T12:00:00.000Z:technician',
    );
    expect(job.payload).toMatchObject({
      type: 'WORK_ASSIGNED',
      change: 'CANCELLED',
    });
  });

  it('com autorização exigida e não dada, o técnico nunca viu: não avisa', async () => {
    const { tx, enqueue, outbox } = fixture(true);
    await outbox.withdrawn(
      tx,
      { ...row, authorizedAt: null },
      'SERVICE_OPERATION:op-1',
      ['technician'],
      'CANCELLED',
    );
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('autorizado, avisa mesmo com a exigência ligada', async () => {
    const { tx, enqueue, outbox } = fixture(true);
    await outbox.withdrawn(
      tx,
      { ...row, authorizedAt: new Date('2026-12-09T10:00:00Z') },
      'RVT:visit-1',
      ['technician'],
      'UNASSIGNED',
    );
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]![0].payload).toMatchObject({
      change: 'UNASSIGNED',
      workItemId: 'RVT:visit-1',
    });
  });
});
