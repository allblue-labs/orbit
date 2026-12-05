import { Prisma } from '@prisma/client';
import { OperationKind, OperationStatus } from '../../contracts';
import { ForbiddenException, ValidationException } from '../../exceptions';
import type { OperationRepository } from './operation.repository';
import { OperationService } from './operation.service';
import type { OperationStorageService } from './operation-storage.service';
import { OperationStateMachine } from './operation-state-machine';
import type { WorkforceRepository } from '../workforce/workforce.repository';
import type { EntitlementService } from '../subscription-plans/entitlements';

/** Estes testes são sobre as regras da ordem, não sobre cota. */
const semCota = {
  guardAllocation: <T>(_o: string, _r: string, work: () => Promise<T>) =>
    work(),
  guardUsage: <T>(
    _o: string,
    _r: string,
    _s: unknown,
    work: () => Promise<T>,
  ) => work(),
  countAuxiliaryAdditions: () => Promise.resolve(0),
} as unknown as EntitlementService;

describe('OperationService', () => {
  const repository = {
    find: jest.fn(),
    findBusinessUnit: jest.fn(),
    findCustomer: jest.fn(),
    findAsset: jest.fn(),
    findServiceCatalogItems: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    changeStatus: jest.fn(),
    replaceResponsibleFieldTechnician: jest.fn(),
    addAuxiliaryTechnician: jest.fn(),
  };
  const storage = { store: jest.fn(), remove: jest.fn(), read: jest.fn() };
  const workforce = {
    listProfessionals: jest.fn(),
    listFieldAssistantCandidates: jest.fn(),
  };
  /* Estes testes não tocam o registro de campo, e o dublê diz isso: chamar
     `sign` aqui é erro de teste, não comportamento a tolerar. */
  const files = {
    sign: jest.fn(() => {
      throw new Error('assinatura de storage não participa destes testes');
    }),
  };
  const service = new OperationService(
    repository as unknown as OperationRepository,
    storage as unknown as OperationStorageService,
    workforce as unknown as WorkforceRepository,
    semCota,
    files as never,
    {} as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    repository.findBusinessUnit.mockResolvedValue({ id: 'unit-id' });
  });

  it('creates scheduled operations with a normalized code', async () => {
    repository.create.mockResolvedValue({ id: 'operation-id' });
    await service.create('organization-id', 'actor-id', {
      businessUnitId: 'unit-id',
      code: ' os-001 ',
      kind: OperationKind.MAINTENANCE,
      title: 'Manutenção preventiva',
      scheduledStart: new Date('2026-08-01T12:00:00Z'),
    });
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'OS-001',
        status: OperationStatus.SCHEDULED,
      }),
      'actor-id',
      expect.any(Object),
      [],
      /** Os equipamentos, agora uma lista — vazia quando nenhum foi escolhido. */
      [],
    );
  });

  /**
   * O valor do atendimento não vaza por omissão.
   *
   * Quem cria uma ordem sem opinar sobre isso não está liberando o valor
   * combinado com o cliente para quem está em campo. O padrão da coluna já é
   * `false`; o serviço é explícito pelo mesmo motivo — a regra fica visível no
   * único lugar que a aplica.
   */
  it('não libera o valor ao campo quando ninguém pediu', async () => {
    repository.create.mockResolvedValue({ id: 'operation-id' });

    await service.create('organization-id', 'actor-id', {
      businessUnitId: 'unit-id',
      code: 'OS-003',
      kind: OperationKind.MAINTENANCE,
      title: 'Manutenção preventiva',
    });

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ amountVisibleInField: false }),
      'actor-id',
      expect.any(Object),
      [],
      [],
    );
  });

  it('libera o valor quando o dono marca', async () => {
    repository.create.mockResolvedValue({ id: 'operation-id' });

    await service.create('organization-id', 'actor-id', {
      businessUnitId: 'unit-id',
      code: 'OS-004',
      kind: OperationKind.MAINTENANCE,
      title: 'Manutenção preventiva',
      amountVisibleInField: true,
    });

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ amountVisibleInField: true }),
      'actor-id',
      expect.any(Object),
      [],
      [],
    );
  });

  it.each([0, 1250.5, null])(
    'persiste o valor manual %s na criação',
    async (manualAmount) => {
      repository.create.mockResolvedValue({ id: 'operation-id' });
      await service.create('organization-id', 'actor-id', {
        businessUnitId: 'unit-id',
        code: 'OS-VALUE',
        kind: OperationKind.MAINTENANCE,
        title: 'Visita',
        manualAmount,
      });
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ manualAmount }),
        'actor-id',
        expect.any(Object),
        [],
        [],
      );
    },
  );

  it.each([0, 250.5, null, undefined])(
    'atualiza ou limpa o valor manual sem confundir zero com ausência: %s',
    async (manualAmount) => {
      repository.find.mockResolvedValue({
        id: 'operation-id',
        businessUnitId: 'unit-id',
        customerId: null,
        customerAddressId: null,
        assets: [],
        scheduledStart: null,
        scheduledEnd: null,
      });
      repository.update.mockResolvedValue({ id: 'operation-id' });
      await service.update('operation-id', 'organization-id', 'actor-id', {
        manualAmount,
      });
      expect(repository.update).toHaveBeenCalledWith(
        'operation-id',
        expect.objectContaining({ manualAmount }),
        'actor-id',
        expect.any(Object),
        false,
        undefined,
      );
    },
  );

  it('com itens, o valor da OS é a soma deles e a lista substitui a anterior', async () => {
    repository.find.mockResolvedValue({
      id: 'operation-id',
      businessUnitId: 'unit-id',
      customerId: null,
      customerAddressId: null,
      assets: [],
      scheduledStart: null,
      scheduledEnd: null,
      serviceItems: [],
    });
    repository.findServiceCatalogItems.mockResolvedValue([
      {
        id: 'srv-1',
        name: 'Limpeza de split',
        unit: 'UN',
        salePrice: new Prisma.Decimal('150'),
        kind: 'SERVICE',
        status: 'ACTIVE',
        businessUnitId: null,
      },
    ]);
    repository.update.mockResolvedValue({ id: 'operation-id' });
    await service.update('operation-id', 'organization-id', 'actor-id', {
      manualAmount: 10,
      serviceItems: [
        { slot: 'PRIMARY', catalogItemId: 'srv-1', quantity: 2 },
        {
          slot: 'PRIMARY',
          description: 'Visita técnica',
          quantity: 1,
          unitPrice: 80,
        },
      ],
    });
    const [, data, , , , itens] = repository.update.mock.calls[0] as [
      string,
      { manualAmount: Prisma.Decimal },
      string,
      unknown,
      boolean,
      Array<{ description: string; organizationId: string }>,
    ];
    expect(data.manualAmount.toFixed(2)).toBe('380.00');
    expect(itens.map((item) => item.description)).toEqual([
      'Limpeza de split',
      'Visita técnica',
    ]);
    expect(itens[0]).toMatchObject({
      organizationId: 'organization-id',
      businessUnitId: 'unit-id',
    });
  });

  it('tirar o secundário leva os itens dele junto; o valor é recalculado', async () => {
    repository.find.mockResolvedValue({
      id: 'operation-id',
      businessUnitId: 'unit-id',
      customerId: null,
      customerAddressId: null,
      assets: [],
      scheduledStart: null,
      scheduledEnd: null,
      secondaryKind: 'INSTALLATION',
      serviceItems: [
        {
          serviceSlot: 'PRIMARY',
          catalogItemId: null,
          description: 'Desinstalação',
          unit: 'UN',
          quantity: new Prisma.Decimal(1),
          unitPrice: new Prisma.Decimal(100),
        },
        {
          serviceSlot: 'SECONDARY',
          catalogItemId: null,
          description: 'Instalação',
          unit: 'UN',
          quantity: new Prisma.Decimal(1),
          unitPrice: new Prisma.Decimal(200),
        },
      ],
    });
    repository.update.mockResolvedValue({ id: 'operation-id' });
    await service.update('operation-id', 'organization-id', 'actor-id', {
      secondaryKind: null,
    });
    const [, data, , , , itens] = repository.update.mock.calls[0] as [
      string,
      { manualAmount: Prisma.Decimal },
      string,
      unknown,
      boolean,
      Array<{ description: string }>,
    ];
    expect(itens.map((item) => item.description)).toEqual(['Desinstalação']);
    expect(data.manualAmount.toFixed(2)).toBe('100.00');
  });

  it('permite remover o término anterior ao reagendar uma operação', async () => {
    repository.find.mockResolvedValue({
      id: 'operation-id',
      businessUnitId: 'unit-id',
      customerId: null,
      customerAddressId: null,
      assets: [],
      scheduledStart: new Date('2026-10-20T09:00:00Z'),
      scheduledEnd: new Date('2026-10-20T10:00:00Z'),
    });
    repository.update.mockResolvedValue({ id: 'operation-id' });
    const scheduledStart = new Date('2026-10-22T09:00:00Z');
    await service.update('operation-id', 'organization-id', 'actor-id', {
      scheduledStart,
      scheduledEnd: null,
    });
    expect(repository.update).toHaveBeenCalledWith(
      'operation-id',
      expect.objectContaining({ scheduledStart, scheduledEnd: null }),
      'actor-id',
      expect.any(Object),
      true,
      undefined,
    );
  });

  it('rejects an invalid schedule interval', async () => {
    await expect(
      service.create('organization-id', 'actor-id', {
        businessUnitId: 'unit-id',
        code: 'OS-002',
        kind: OperationKind.MAINTENANCE,
        title: 'Manutenção preventiva',
        scheduledStart: new Date('2026-08-02T12:00:00Z'),
        scheduledEnd: new Date('2026-08-01T12:00:00Z'),
      }),
    ).rejects.toBeInstanceOf(ValidationException);
  });

  it('enforces the operation status state machine', async () => {
    repository.find.mockResolvedValue({
      id: 'operation-id',
      status: OperationStatus.OPEN,
    });
    await expect(
      service.changeStatus('operation-id', 'organization-id', 'actor-id', {
        status: OperationStatus.COMPLETED,
      }),
    ).rejects.toBeInstanceOf(ValidationException);
  });

  it('keeps every published transition consistent with the status action', async () => {
    const statuses = Object.values(OperationStatus);
    for (const from of statuses) {
      for (const to of statuses) {
        repository.find.mockResolvedValue({
          id: 'operation-id',
          status: from,
          startedAt: null,
        });
        repository.changeStatus.mockResolvedValue({
          id: 'operation-id',
          status: to,
        });
        const action = service.changeStatus(
          'operation-id',
          'organization-id',
          'actor-id',
          { status: to },
        );
        if (
          (from === OperationStatus.COMPLETED ||
            from === OperationStatus.CANCELLED) &&
          to === OperationStatus.OPEN
        ) {
          await expect(action).rejects.toBeInstanceOf(ForbiddenException);
        } else if (
          OperationStateMachine.allowedTransitions(from).includes(to)
        ) {
          await expect(action).resolves.toMatchObject({ status: to });
        } else {
          await expect(action).rejects.toBeInstanceOf(ValidationException);
        }
      }
    }
  });

  /* ---------------------------------------------------------------- */
  /* Responsável e auxiliar não passam pelo mesmo portão                */
  /* ---------------------------------------------------------------- */

  describe('atribuição na criação', () => {
    const criar = (patch: Record<string, unknown>) =>
      service.create('organization-id', 'actor-id', {
        businessUnitId: 'unit-id',
        code: 'OS-900',
        title: 'Atendimento',
        kind: 'CORRECTIVE',
        ...patch,
      });

    beforeEach(() => {
      repository.create.mockResolvedValue({ id: 'operation-id' });
    });

    it('exige perfil de técnico de campo do responsável', async () => {
      workforce.listProfessionals.mockResolvedValue([]);
      await expect(
        criar({ responsibleFieldTechnicianId: 'tecnico' }),
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it('aceita o responsável que tem o perfil', async () => {
      workforce.listProfessionals.mockResolvedValue([{ userId: 'tecnico' }]);
      await expect(
        criar({ responsibleFieldTechnicianId: 'tecnico' }),
      ).resolves.toBeDefined();
    });

    /**
     * O caso que estava quebrado.
     *
     * O auxiliar passava pelo filtro de `FIELD_TECHNICIAN`, então o papel
     * "Auxiliar técnico" — que existe para acompanhar, e não tem perfil
     * profissional porque não assina nada — nunca podia ser auxiliar de nada.
     * A designação de executante era exigida de quem o produto define como
     * observador.
     */
    it('aceita auxiliar sem perfil de técnico de campo', async () => {
      workforce.listProfessionals.mockResolvedValue([{ userId: 'tecnico' }]);
      workforce.listFieldAssistantCandidates.mockResolvedValue([
        { userId: 'auxiliar' },
      ]);
      await expect(
        criar({
          responsibleFieldTechnicianId: 'tecnico',
          auxiliaryTechnicianIds: ['auxiliar'],
        }),
      ).resolves.toBeDefined();
      expect(workforce.listFieldAssistantCandidates).toHaveBeenCalledWith(
        'organization-id',
        'unit-id',
      );
    });

    /** Aceitar o papel auxiliar não é aceitar qualquer um. */
    it('recusa auxiliar que não pode acompanhar nesta unidade', async () => {
      workforce.listProfessionals.mockResolvedValue([{ userId: 'tecnico' }]);
      workforce.listFieldAssistantCandidates.mockResolvedValue([]);
      await expect(
        criar({
          responsibleFieldTechnicianId: 'tecnico',
          auxiliaryTechnicianIds: ['estranho'],
        }),
      ).rejects.toBeInstanceOf(ValidationException);
    });

    /**
     * Um auxiliar não substitui o responsável.
     *
     * Sem responsável ninguém executa, e o atendimento ficaria com
     * acompanhantes de um trabalho que não começa.
     */
    it('recusa auxiliar sem responsável', async () => {
      workforce.listFieldAssistantCandidates.mockResolvedValue([
        { userId: 'auxiliar' },
      ]);
      await expect(
        criar({ auxiliaryTechnicianIds: ['auxiliar'] }),
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it('recusa a mesma pessoa nos dois papéis', async () => {
      workforce.listProfessionals.mockResolvedValue([{ userId: 'tecnico' }]);
      workforce.listFieldAssistantCandidates.mockResolvedValue([
        { userId: 'tecnico' },
      ]);
      await expect(
        criar({
          responsibleFieldTechnicianId: 'tecnico',
          auxiliaryTechnicianIds: ['tecnico'],
        }),
      ).rejects.toBeInstanceOf(ValidationException);
    });

    /** Sem ninguém atribuído, nenhuma das duas listas é consultada. */
    it('não consulta elegibilidade quando não há atribuição', async () => {
      await expect(criar({})).resolves.toBeDefined();
      expect(workforce.listProfessionals).not.toHaveBeenCalled();
      expect(workforce.listFieldAssistantCandidates).not.toHaveBeenCalled();
    });
  });

  it('only assigns active members of the operation unit', async () => {
    repository.find.mockResolvedValue({
      id: 'operation-id',
      businessUnitId: 'unit-id',
      status: OperationStatus.OPEN,
    });
    workforce.listProfessionals.mockResolvedValue([]);
    await expect(
      service.assign('operation-id', 'organization-id', 'actor-id', {
        userId: 'user-id',
      }),
    ).rejects.toBeInstanceOf(ValidationException);
  });
});
