/**
 * Pedido de cancelamento feito em campo, visto pelo proprietário.
 *
 * O atendimento não muda de status com o pedido; o que muda é a lista e a
 * ficha passarem a dizer que há uma decisão esperando. Antes o pedido só
 * aparecia na aba Pendências, e a ficha mostrava "Aberto" sem mais nada.
 */
import { registerVerifiedOwner } from './support/verified-owner-fixture';
import { REGISTRATION_LEGAL_ACCEPTANCE } from './helpers/legal-acceptance';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import { generateUuidV7 } from '../src/utils';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';

const digits = (length: number): string =>
  Array.from({ length }, () => Math.floor(Math.random() * 10)).join('');

function cnpj(): string {
  const base = digits(8) + '0001';
  const check = (numbers: string): number => {
    const weights =
      numbers.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = numbers
      .split('')
      .reduce(
        (total, digit, index) => total + Number(digit) * (weights[index] ?? 0),
        0,
      );
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const first = check(base);
  return `${base}${first}${check(`${base}${first}`)}`;
}

interface Pending {
  id: string;
  reason: string;
  requestedAt: string;
  requestedBy: { id: string; name: string } | null;
}

describe('Pedido de cancelamento na ficha do atendimento (e2e)', () => {
  const prisma = adminPrisma();
  let app: INestApplication<App>;
  let token: string;
  let ownerId: string;
  let organizationId: string;
  let businessUnitId: string;

  const api = () => request(app.getHttpServer());
  const auth = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);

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

    const suffix = randomUUID().slice(0, 8);
    const email = `cancelamento.${suffix}@orbit.local`;
    const registration = await registerVerifiedOwner(app, {
      ...REGISTRATION_LEGAL_ACCEPTANCE,
      email,
      firstName: 'Dona',
      lastName: 'Operação',
      password: 'Orbit#Cancel@2026',
      organizationName: `Cancel ${suffix}`,
      legalName: `Cancel ${suffix} LTDA`,
      documentType: 'CNPJ',
      documentNumber: cnpj(),
      city: 'Recife',
      street: 'Rua da Aurora',
      stateCode: 'PE',
    });
    token = (registration.body as { data: { accessToken: string } }).data
      .accessToken;
    const owner = await prisma.user.findUniqueOrThrow({
      where: { normalizedEmail: email },
      select: {
        id: true,
        organizationMemberships: { select: { organizationId: true } },
      },
    });
    ownerId = owner.id;
    organizationId = owner.organizationMemberships[0]!.organizationId;
    businessUnitId = (
      await prisma.businessUnit.findFirstOrThrow({
        where: { organizationId },
        select: { id: true },
      })
    ).id;
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await disconnectAdminPrisma();
  });

  it('lista e ficha mostram o pedido; decidir tira o aviso', async () => {
    const created = await auth(api().post('/api/v1/operations'))
      .send({
        businessUnitId,
        code: `CANC-${digits(6)}`,
        kind: 'MAINTENANCE',
        title: 'Preventiva da recepção',
      })
      .expect(201);
    const operationId = (created.body as { data: { id: string } }).data.id;

    /* Sem pedido, nada a mostrar. */
    const antes = await auth(
      api().get(`/api/v1/operations/${operationId}`),
    ).expect(200);
    expect(
      (antes.body as { data: { pendingCancellation: unknown } }).data
        .pendingCancellation,
    ).toBeNull();

    /* O pedido que o app grava quando o técnico pede o cancelamento. */
    const requestId = generateUuidV7();
    await prisma.operationCancellationRequest.create({
      data: {
        id: requestId,
        organizationId,
        businessUnitId,
        operationId,
        reason: 'Cliente ausente; portão fechado.',
        requestedById: ownerId,
        requestedAt: new Date(),
        status: 'PENDING',
      },
    });

    const ficha = (
      (await auth(api().get(`/api/v1/operations/${operationId}`)).expect(200))
        .body as {
        data: { status: string; pendingCancellation: Pending | null };
      }
    ).data;
    expect(ficha.status).toBe('OPEN');
    expect(ficha.pendingCancellation).toMatchObject({
      id: requestId,
      reason: 'Cliente ausente; portão fechado.',
      requestedBy: { id: ownerId },
    });

    const lista = (
      (await auth(api().get('/api/v1/operations?limit=50')).expect(200))
        .body as {
        data: { data: { id: string; pendingCancellation: Pending | null }[] };
      }
    ).data.data;
    expect(
      lista.find((item) => item.id === operationId)?.pendingCancellation?.id,
    ).toBe(requestId);

    /* Decidido, o aviso some da ficha. */
    await auth(
      api().post(
        `/api/v1/operations/cancellation-requests/${requestId}/resolve`,
      ),
    )
      .send({ resolution: 'DISMISSED' })
      .expect((res) => expect([200, 201]).toContain(res.status));
    const depois = await auth(
      api().get(`/api/v1/operations/${operationId}`),
    ).expect(200);
    expect(
      (depois.body as { data: { pendingCancellation: unknown } }).data
        .pendingCancellation,
    ).toBeNull();
  }, 60000);
});
