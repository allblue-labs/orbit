import { registerVerifiedOwner } from './support/verified-owner-fixture';
import { REGISTRATION_LEGAL_ACCEPTANCE } from './helpers/legal-acceptance';
/**
 * Endereço de atendimento, setor e equipamentos por ordem.
 *
 * O que só aqui se prova:
 *
 * - o endereço é do cliente do atendimento, e o de outro cliente é recusado;
 * - todo equipamento tem de ser do mesmo cliente;
 * - o aceite assinado é invalidado quando a lista de equipamentos muda — a
 *   regra da PR-MB-03 vigiava `asset_id`, que deixou de existir, e sem o
 *   gatilho novo trocar os equipamentos de uma ordem assinada deixaria o aceite
 *   de pé;
 * - remover o endereço é lógico: o atendimento continua dizendo onde foi.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';

jest.setTimeout(120_000);

const PASSWORD = 'Orbit#Location@2026';

interface Envelope<T> {
  data: T;
}

const digits = (length: number) =>
  Array.from({ length }, () => Math.floor(Math.random() * 10)).join('');

const cnpj = () => {
  const base = digits(8) + '0001';
  const check = (value: string) => {
    const weights =
      value.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const rest =
      value
        .split('')
        .reduce(
          (sum, digit, index) => sum + Number(digit) * weights[index]!,
          0,
        ) % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const first = check(base);
  return `${base}${first}${check(`${base}${first}`)}`;
};

describe('Service address, sector and operation equipment (e2e)', () => {
  let app: INestApplication<App>;
  const prisma = adminPrisma();
  let http: () => request.Agent;
  let token: string;
  let organizationId: string;
  let unitId: string;
  let customerA: string;
  let customerB: string;
  let assetA1: string;
  let assetA2: string;
  let assetB: string;
  let addressA: string;

  const auth = (test: request.Test, tok = token) =>
    test.set('Authorization', `Bearer ${tok}`);

  beforeAll(async () => {
    process.env.JOBS_WORKER_ENABLED = 'false';
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApiVersioning(app);
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.listen(0, '127.0.0.1');
    http = () => request(app.getHttpServer());

    const suffix = randomUUID().slice(0, 8);
    const registro = await registerVerifiedOwner(app, {
      ...REGISTRATION_LEGAL_ACCEPTANCE,
      email: `location.${suffix}@orbit.local`,
      firstName: 'Local',
      lastName: 'E2E',
      password: PASSWORD,
      organizationName: `Local ${suffix}`,
      planKey: 'ESSENTIAL',
      legalName: `Local ${suffix} LTDA`,
      documentType: 'CNPJ',
      documentNumber: cnpj(),
      city: 'Recife',
      street: 'Rua do Sol',
      stateCode: 'PE',
    });
    token = (registro.body as Envelope<{ accessToken: string }>).data
      .accessToken;

    const contexto = await auth(
      http().get('/api/v1/organizations/current'),
    ).expect(200);
    const atual = (
      contexto.body as Envelope<{ id: string; businessUnits: { id: string }[] }>
    ).data;
    organizationId = atual.id;
    unitId = atual.businessUnits[0]!.id;

    const criarCliente = async () => {
      const resposta = await auth(http().post('/api/v1/customers'))
        .send({
          legalName: `Cliente ${digits(4)} LTDA`,
          type: 'COMPANY',
          documentType: 'CNPJ',
          documentNumber: cnpj(),
        })
        .expect(201);
      return (resposta.body as Envelope<{ id: string }>).data.id;
    };
    customerA = await criarCliente();
    customerB = await criarCliente();

    const criarAtivo = async (customerId: string, name: string) => {
      const resposta = await auth(http().post('/api/v1/assets'))
        .send({
          businessUnitId: unitId,
          customerId,
          category: 'EQUIPMENT',
          name,
          identifierType: 'SERIAL_NUMBER',
          identifier: `AC-${digits(8)}`,
        })
        .expect(201);
      return (resposta.body as Envelope<{ id: string }>).data.id;
    };
    assetA1 = await criarAtivo(customerA, 'Split Sala 1');
    assetA2 = await criarAtivo(customerA, 'Split Sala 2');
    assetB = await criarAtivo(customerB, 'Split de outro cliente');

    const endereco = await auth(
      http().post(`/api/v1/customers/${customerA}/addresses`),
    )
      .send({
        label: 'Matriz',
        street: 'Rua da Aurora',
        number: '100',
        city: 'Recife',
        stateCode: 'PE',
      })
      .expect(201);
    addressA = (endereco.body as Envelope<{ id: string }>).data.id;
  });

  afterAll(async () => {
    if (app) await app.close();
    await disconnectAdminPrisma();
  });

  async function criarOrdem(body: Record<string, unknown>, expected = 201) {
    const resposta = await auth(http().post('/api/v1/operations'))
      .send({
        businessUnitId: unitId,
        customerId: customerA,
        code: `OS-${digits(6)}`,
        kind: 'MAINTENANCE',
        title: 'Preventiva',
        ...body,
      })
      .expect(expected);
    return resposta.body as Envelope<{ id: string }>;
  }

  it('projects a planned operation and preserves each completed equipment visit after reopening', async () => {
    const firstStart = '2026-12-05T14:00:00.000Z';
    const secondStart = '2026-12-09T15:00:00.000Z';
    const {
      data: { id },
    } = await criarOrdem({
      assetIds: [assetA1],
      title: 'Atendimento com retorno',
      scheduledStart: firstStart,
      manualAmount: 199.9,
    });
    const schedule = () =>
      auth(http().get('/api/v1/scheduling/events'))
        .query({
          from: '2026-12-01T00:00:00Z',
          to: '2026-12-12T00:00:00Z',
          assetId: assetA1,
        })
        .expect(200);
    const changeStatus = (status: string) =>
      auth(http().patch(`/api/v1/operations/${id}/status`))
        .send({ status })
        .expect(200);
    const history = () =>
      auth(http().get(`/api/v1/assets/${assetA1}/service-history`)).expect(200);
    type History = Envelope<{
      data: Array<{
        id: string;
        completedAt: string;
        title: string;
        technicianName: string;
        serviceOrderCode: string;
        observations: string[];
      }>;
    }>;

    expect((await schedule()).body).toMatchObject({
      data: [
        expect.objectContaining({
          startsAt: firstStart,
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- matcher assimétrico do Jest
          source: expect.objectContaining({ entityId: id }),
        }),
      ],
    });
    await changeStatus('IN_PROGRESS');
    await prisma.operationHistory.create({
      data: {
        operationId: id,
        action: 'FIELD_NOTE_ADDED',
        details: { note: 'Filtro substituído.' },
      },
    });
    await changeStatus('COMPLETED');

    const previous = ((await history()).body as History).data.data[0]!;
    expect(previous).toMatchObject({
      id,
      title: 'Atendimento com retorno',
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- matcher assimétrico do Jest
      technicianName: expect.any(String),
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- matcher assimétrico do Jest
      serviceOrderCode: expect.stringMatching(/^OS-\d+$/),
      observations: ['Filtro substituído.'],
    });
    const qr = await prisma.equipmentQrIdentity.findFirstOrThrow({
      where: { equipmentId: assetA1, status: 'ACTIVE' },
      select: { token: true },
    });
    const mobileHistory = await auth(
      http().get(`/api/v1/assets/qr/${qr.token}/service-history`),
    ).expect(200);
    expect((mobileHistory.body as History).data.data).toContainEqual(previous);
    await auth(http().get(`/api/v1/financial/receipts/sources/${id}`))
      .expect(200)
      .expect(({ body }) => {
        expect((body as Envelope<{ amount: string }>).data.amount).toBe(
          '199.90',
        );
      });
    await auth(http().patch(`/api/v1/operations/${id}`))
      .send({ scheduledStart: secondStart })
      .expect(409);

    await changeStatus('OPEN');
    expect(((await history()).body as History).data.data).toContainEqual(
      previous,
    );
    await auth(http().patch(`/api/v1/operations/${id}`))
      .send({ scheduledStart: secondStart, title: 'Retorno técnico' })
      .expect(200);
    expect((await schedule()).body).toMatchObject({
      data: [
        expect.objectContaining({
          startsAt: secondStart,
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- matcher assimétrico do Jest
          source: expect.objectContaining({ entityId: id }),
        }),
      ],
    });
    await changeStatus('IN_PROGRESS');
    await changeStatus('COMPLETED');
    const visits = ((await history()).body as History).data.data.filter(
      (row) => row.id === id,
    );
    expect(visits).toHaveLength(2);
    expect(visits[0]).toMatchObject({
      title: 'Retorno técnico',
      observations: [],
    });
    expect(visits[1]).toEqual(previous);
    const other = await auth(
      http().get(`/api/v1/assets/${assetA2}/service-history`),
    ).expect(200);
    expect((other.body as History).data.data).not.toContainEqual(
      expect.objectContaining({ id }),
    );
  });

  it('a ordem carrega vários equipamentos, o endereço e o setor', async () => {
    const criada = await criarOrdem({
      assetIds: [assetA1, assetA2],
      customerAddressId: addressA,
      sector: 'Auditório',
    });

    const detalhe = await auth(
      http().get(`/api/v1/operations/${criada.data.id}`),
    ).expect(200);
    const ordem = (
      detalhe.body as Envelope<{
        sector: string | null;
        customerAddress: { label: string; city: string } | null;
        assets: { id: string; name: string }[];
      }>
    ).data;

    expect(ordem.assets.map((asset) => asset.id).sort()).toEqual(
      [assetA1, assetA2].sort(),
    );
    expect(ordem.sector).toBe('Auditório');
    expect(ordem.customerAddress?.label).toBe('Matriz');
    expect(ordem.customerAddress?.city).toBe('Recife');
  });

  it('equipamento e endereço têm de ser do cliente da ordem', async () => {
    await criarOrdem({ assetIds: [assetA1, assetB] }, 400);
    await criarOrdem(
      { customerId: customerB, customerAddressId: addressA },
      400,
    );

    /** E nada ficou gravado pelo caminho. */
    expect(
      await prisma.operation.count({
        where: { organizationId, title: 'Preventiva', deletedAt: null },
      }),
    ).toBe(1);
  });

  it('mexer nos equipamentos invalida o aceite assinado', async () => {
    const criada = await criarOrdem({ assetIds: [assetA1] });

    /**
     * O aceite é criado direto no banco: o caminho real passa pelo aplicativo
     * de campo com assinatura, e o que se prova aqui é o **gatilho**, que é de
     * banco e vale para qualquer caminho de escrita.
     */
    const me = await prisma.user.findFirstOrThrow({
      where: { organizationMemberships: { some: { organizationId } } },
      select: { id: true },
    });
    await prisma.customerAcknowledgement.create({
      data: {
        organizationId,
        businessUnitId: unitId,
        executionType: 'OPERATION',
        executionId: criada.data.id,
        signerName: 'Cliente Teste',
        contentVersion: '1',
        contentHash: 'a'.repeat(64),
        summarySnapshot: {},
        commandId: `cmd-${digits(8)}`,
        payloadHash: 'b'.repeat(64),
        capturedByUserId: me.id,
      },
    });

    await prisma.operationAsset.create({
      data: { operationId: criada.data.id, assetId: assetA2 },
    });

    const aceite = await prisma.customerAcknowledgement.findFirstOrThrow({
      where: { executionId: criada.data.id },
      select: { invalidatedAt: true, invalidationReason: true },
    });

    /** Acrescentar equipamento muda o que o cliente assinou. */
    expect(aceite.invalidatedAt).not.toBeNull();
    expect(aceite.invalidationReason).toBe('EXECUTION_CONTENT_CHANGED');
  });

  it('remover o endereço é lógico: a ordem continua dizendo onde foi', async () => {
    const criada = await criarOrdem({ customerAddressId: addressA });

    await auth(
      http().delete(`/api/v1/customers/${customerA}/addresses/${addressA}`),
    ).expect(204);

    const detalhe = await auth(
      http().get(`/api/v1/operations/${criada.data.id}`),
    ).expect(200);
    expect(
      (detalhe.body as Envelope<{ customerAddress: { label: string } | null }>)
        .data.customerAddress?.label,
    ).toBe('Matriz');
  });
  describe('serviço secundário na mesma OS', () => {
    type Secundario = {
      kind: string;
      customerAddressId: string | null;
      sector: string | null;
      customerAddress: { street: string } | null;
    } | null;

    async function enderecoDe(customerId: string, street: string) {
      const resposta = await auth(
        http().post(`/api/v1/customers/${customerId}/addresses`),
      )
        .send({
          label: street,
          street,
          number: '1',
          city: 'Olinda',
          stateCode: 'PE',
        })
        .expect(201);
      return (resposta.body as Envelope<{ id: string }>).data.id;
    }

    /* Próprio: o teste de remoção lógica, acima, apaga o `addressA`. */
    let origem: string;
    beforeAll(async () => {
      origem = await enderecoDe(customerA, 'Rua da Origem');
    });

    const ler = async (id: string) =>
      (
        (await auth(http().get(`/api/v1/operations/${id}`)).expect(200))
          .body as Envelope<{ kind: string; secondaryService: Secundario }>
      ).data;

    it('grava os dois serviços, cada um com o seu endereço, e o técnico recebe os dois', async () => {
      const destino = await enderecoDe(customerA, 'Rua do Destino');
      const {
        data: { id },
      } = await criarOrdem({
        kind: 'UNINSTALLATION',
        customerAddressId: origem,
        sector: 'Sala 1',
        secondaryKind: 'INSTALLATION',
        secondaryCustomerAddressId: destino,
        secondarySector: 'Recepção',
      });

      expect(await ler(id)).toMatchObject({
        kind: 'UNINSTALLATION',
        secondaryService: {
          kind: 'INSTALLATION',
          customerAddressId: destino,
          sector: 'Recepção',
          customerAddress: { street: 'Rua do Destino' },
        },
      });

      const campo = await auth(
        http().get(`/api/v1/mobile/field/work-items/SERVICE_OPERATION:${id}`),
      ).expect(200);
      expect(JSON.stringify(campo.body)).toContain('Desinstalação');
      expect(JSON.stringify(campo.body)).toContain('Rua do Destino');

      /* `null` tira o secundário inteiro. */
      await auth(http().patch(`/api/v1/operations/${id}`))
        .send({ secondaryKind: null })
        .expect(200);
      expect((await ler(id)).secondaryService).toBeNull();
      const linha = await prisma.operation.findUniqueOrThrow({
        where: { id },
        select: {
          secondaryKind: true,
          secondaryCustomerAddressId: true,
          secondarySector: true,
        },
      });
      expect(linha).toEqual({
        secondaryKind: null,
        secondaryCustomerAddressId: null,
        secondarySector: null,
      });

      /* E volta numa edição, mantendo o primário. */
      await auth(http().patch(`/api/v1/operations/${id}`))
        .send({
          secondaryKind: 'MAINTENANCE',
          secondaryCustomerAddressId: origem,
        })
        .expect(200);
      expect(await ler(id)).toMatchObject({
        kind: 'UNINSTALLATION',
        secondaryService: { kind: 'MAINTENANCE', customerAddressId: origem },
      });
    });

    it('sem secundário, a OS segue como sempre', async () => {
      const {
        data: { id },
      } = await criarOrdem({ customerAddressId: origem });
      expect((await ler(id)).secondaryService).toBeNull();
    });

    it('recusa endereço de outro cliente e endereço sem tipo de serviço', async () => {
      const deOutro = await enderecoDe(customerB, 'Rua de Outro');
      await criarOrdem(
        { secondaryKind: 'INSTALLATION', secondaryCustomerAddressId: deOutro },
        400,
      );
      await criarOrdem({ secondaryCustomerAddressId: origem }, 400);
      await criarOrdem({ secondaryKind: 'TELEPORT' }, 400);
    });

    it('o atendimento avulso abre a OS com o secundário num endereço novo', async () => {
      const resposta = await auth(
        http().post('/api/v1/mobile/field/operations/walk-in'),
      )
        .set('Idempotency-Key', randomUUID())
        .send({
          customerId: customerA,
          kind: 'UNINSTALLATION',
          customerAddressId: origem,
          secondaryService: {
            kind: 'INSTALLATION',
            address: {
              street: 'Avenida Nova',
              number: '9',
              city: 'Recife',
              stateCode: 'PE',
            },
            sector: 'Cozinha',
          },
        })
        .expect(201);
      const { operationId } = (
        resposta.body as Envelope<{ operationId: string }>
      ).data;
      expect(await ler(operationId)).toMatchObject({
        kind: 'UNINSTALLATION',
        secondaryService: {
          kind: 'INSTALLATION',
          sector: 'Cozinha',
          customerAddress: { street: 'Avenida Nova' },
        },
      });
      const novo = await prisma.customerAddress.findFirstOrThrow({
        where: { customerId: customerA, street: 'Avenida Nova' },
        select: { isPrimary: true },
      });
      expect(novo.isPrimary).toBe(false);

      /* Endereço de outro cliente, recusado também no avulso. */
      const deOutro = await enderecoDe(customerB, 'Rua Alheia');
      await auth(http().post('/api/v1/mobile/field/operations/walk-in'))
        .set('Idempotency-Key', randomUUID())
        .send({
          customerId: customerA,
          secondaryService: {
            kind: 'INSTALLATION',
            customerAddressId: deOutro,
          },
        })
        .expect(400);
    });
  });

  describe('itens dos serviços da OS', () => {
    interface Item {
      slot: string;
      catalogItemId: string | null;
      description: string;
      quantity: string;
      unitPrice: string;
      total: string;
    }
    const ler = async (id: string) =>
      (
        (await auth(http().get(`/api/v1/operations/${id}`)).expect(200))
          .body as Envelope<{
          manualAmount: string | null;
          serviceItems: Item[];
        }>
      ).data;
    let servico: string;
    let produto: string;
    beforeAll(async () => {
      servico = (
        await prisma.product.create({
          data: {
            organizationId,
            kind: 'SERVICE',
            name: 'Limpeza de split',
            salePrice: '150.00',
          },
        })
      ).id;
      produto = (
        await prisma.product.create({
          data: {
            organizationId,
            kind: 'PRODUCT',
            name: 'Gás R410',
            salePrice: '90.00',
          },
        })
      ).id;
    });

    it('cria com itens do catálogo e avulsos; o valor da OS é a soma', async () => {
      const {
        data: { id },
      } = await criarOrdem({
        manualAmount: 1,
        secondaryKind: 'INSTALLATION',
        serviceItems: [
          { slot: 'PRIMARY', catalogItemId: servico, quantity: 2 },
          {
            slot: 'SECONDARY',
            description: 'Instalação de suporte',
            quantity: 1,
            unitPrice: 75.5,
          },
        ],
      });
      const lida = await ler(id);
      expect(lida.manualAmount).toBe('375.5');
      expect(lida.serviceItems).toEqual([
        expect.objectContaining({
          slot: 'PRIMARY',
          catalogItemId: servico,
          description: 'Limpeza de split',
          unitPrice: '150.00',
          total: '300.00',
        }),
        expect.objectContaining({
          slot: 'SECONDARY',
          catalogItemId: null,
          description: 'Instalação de suporte',
          total: '75.50',
        }),
      ]);

      /* Editar sem a lista não mexe nos itens nem no valor. */
      await auth(http().patch(`/api/v1/operations/${id}`))
        .send({ title: 'Preventiva + instalação', manualAmount: 5 })
        .expect(200);
      expect((await ler(id)).manualAmount).toBe('375.5');

      /* Tirar o secundário leva os itens dele. */
      await auth(http().patch(`/api/v1/operations/${id}`))
        .send({ secondaryKind: null })
        .expect(200);
      const semSecundario = await ler(id);
      expect(semSecundario.serviceItems.map((item) => item.slot)).toEqual([
        'PRIMARY',
      ]);
      expect(semSecundario.manualAmount).toBe('300');

      /* Lista vazia: sem itens, volta o valor manual enviado. */
      await auth(http().patch(`/api/v1/operations/${id}`))
        .send({ serviceItems: [], manualAmount: 42 })
        .expect(200);
      const semItens = await ler(id);
      expect(semItens.serviceItems).toEqual([]);
      expect(semItens.manualAmount).toBe('42');
    });

    it('recusa produto como serviço e item no secundário inexistente', async () => {
      await criarOrdem(
        {
          serviceItems: [
            { slot: 'PRIMARY', catalogItemId: produto, quantity: 1 },
          ],
        },
        400,
      );
      await criarOrdem(
        {
          serviceItems: [
            { slot: 'SECONDARY', description: 'X', quantity: 1, unitPrice: 1 },
          ],
        },
        400,
      );
    });

    it('o atendimento avulso abre a OS com os itens', async () => {
      const lista = await auth(
        http().get('/api/v1/mobile/field/operations/walk-in/services'),
      ).expect(200);
      const nomes = (
        lista.body as Envelope<{ items: { id: string; salePrice: string }[] }>
      ).data.items;
      expect(nomes).toContainEqual(
        expect.objectContaining({ id: servico, salePrice: '150.00' }),
      );
      expect(nomes.some((item) => item.id === produto)).toBe(false);

      const resposta = await auth(
        http().post('/api/v1/mobile/field/operations/walk-in'),
      )
        .set('Idempotency-Key', randomUUID())
        .send({
          customerId: customerA,
          serviceItems: [
            { slot: 'PRIMARY', catalogItemId: servico, quantity: 1 },
          ],
        })
        .expect(201);
      const { operationId } = (
        resposta.body as Envelope<{ operationId: string }>
      ).data;
      const lida = await ler(operationId);
      expect(lida.manualAmount).toBe('150');
      expect(lida.serviceItems).toHaveLength(1);
    });
  });

  describe('checklist por serviço', () => {
    interface Checklist {
      id: string;
      templateId: string;
      templateName: string | null;
      serviceSlot: string;
      status: string;
    }
    const checklistsDe = async (id: string) =>
      (
        (await auth(http().get(`/api/v1/operations/${id}`)).expect(200))
          .body as Envelope<{ checklistExecutions: Checklist[] }>
      ).data.checklistExecutions;
    let modelo: string;
    beforeAll(async () => {
      modelo = (
        await prisma.checklistTemplate.create({
          data: {
            organizationId,
            key: `servico-${digits(6)}`,
            name: 'Instalação de split',
            items: [
              { key: 'vacuo', label: 'Vácuo feito', type: 'BOOLEAN' },
              { key: 'pressao', label: 'Pressão', type: 'TEXT' },
            ],
          },
        })
      ).id;
    });

    it('cria com um checklist em cada serviço, e o secundário saindo cancela o dele', async () => {
      const {
        data: { id },
      } = await criarOrdem({
        secondaryKind: 'INSTALLATION',
        checklists: [
          { templateId: modelo },
          {
            templateId: modelo,
            serviceSlot: 'SECONDARY',
            additionalItems: [
              { key: 'suporte', label: 'Suporte fixado', type: 'BOOLEAN' },
            ],
          },
        ],
      });
      const criados = await checklistsDe(id);
      expect(
        criados.map((c) => [c.serviceSlot, c.templateName, c.status]).sort(),
      ).toEqual([
        ['PRIMARY', 'Instalação de split', 'IN_PROGRESS'],
        ['SECONDARY', 'Instalação de split', 'IN_PROGRESS'],
      ]);
      const secundario = await prisma.checklistExecution.findFirstOrThrow({
        where: { operationId: id, serviceSlot: 'SECONDARY' },
        select: { templateSnapshot: true },
      });
      expect(
        (secundario.templateSnapshot as { items: { key: string }[] }).items.map(
          (item) => item.key,
        ),
      ).toEqual(['vacuo', 'pressao', 'suporte']);

      await auth(http().patch(`/api/v1/operations/${id}`))
        .send({ secondaryKind: null })
        .expect(200);
      const depois = await checklistsDe(id);
      expect(depois.find((c) => c.serviceSlot === 'SECONDARY')?.status).toBe(
        'CANCELLED',
      );
      expect(depois.find((c) => c.serviceSlot === 'PRIMARY')?.status).toBe(
        'IN_PROGRESS',
      );

      /* Na edição, o checklist entra por serviço pela rota de sempre. */
      await auth(http().post(`/api/v1/operations/${id}/checklists`))
        .send({ templateId: modelo, serviceSlot: 'SECONDARY' })
        .expect(400);
      await auth(http().patch(`/api/v1/operations/${id}`))
        .send({ secondaryKind: 'MAINTENANCE' })
        .expect(200);
      await auth(http().post(`/api/v1/operations/${id}/checklists`))
        .send({ templateId: modelo, serviceSlot: 'SECONDARY' })
        .expect(201);
    });

    it('o atendimento avulso abre a OS com o checklist de cada serviço', async () => {
      const lista = await auth(
        http().get(
          '/api/v1/mobile/field/operations/walk-in/checklist-templates',
        ),
      ).expect(200);
      expect(
        (lista.body as Envelope<{ items: { id: string; itemCount: number }[] }>)
          .data.items,
      ).toContainEqual(expect.objectContaining({ id: modelo, itemCount: 2 }));

      const resposta = await auth(
        http().post('/api/v1/mobile/field/operations/walk-in'),
      )
        .set('Idempotency-Key', randomUUID())
        .send({
          customerId: customerA,
          secondaryService: { kind: 'INSTALLATION' },
          checklists: [{ templateId: modelo, serviceSlot: 'SECONDARY' }],
        })
        .expect(201);
      const { operationId } = (
        resposta.body as Envelope<{ operationId: string }>
      ).data;
      expect(
        (await checklistsDe(operationId)).map((c) => c.serviceSlot),
      ).toEqual(['SECONDARY']);

      /* Sem secundário, checklist nele é recusado — e nada é criado. */
      await auth(http().post('/api/v1/mobile/field/operations/walk-in'))
        .set('Idempotency-Key', randomUUID())
        .send({
          customerId: customerA,
          checklists: [{ templateId: modelo, serviceSlot: 'SECONDARY' }],
        })
        .expect(400);
    });
  });
});
