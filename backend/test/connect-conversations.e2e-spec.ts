/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- corpos de resposta dinâmicos */
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import { LEGAL_DOCUMENT_VERSION } from '../src/contracts/modules/legal/legal.read-models';
import { ConnectEligibilityWorker } from '../src/modules/connect/connect-eligibility.worker';
import { ConnectConversationWorker } from '../src/modules/connect/connect-conversation.worker';
import {
  MOBILE_PUSH_PROVIDER,
  type MobilePushDeliveryProvider,
  type MobilePushResult,
  type MobilePushTarget,
} from '../src/modules/notifications/mobile-push.provider';
import type { MobilePushPayloadReadModel } from '../src/modules/notifications/mobile-device.read-models';
import {
  PARTY_CODE_DELIVERY,
  type PartyCodeDelivery,
} from '../src/modules/party/party.types';
import { REGISTRATION_LEGAL_ACCEPTANCE } from './helpers/legal-acceptance';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';
import { memberFixture } from './support/member-fixture';
import { paidSubscriptionFixture } from './support/paid-subscription-fixture';
import { registerVerifiedOwner } from './support/verified-owner-fixture';

jest.setTimeout(240000);

const PASSWORD = 'Orbit#Connect@2026';
/** Base de atendimento da empresa (Recife) e um ponto dentro da cobertura. */
const BASE = { latitude: -8.063149, longitude: -34.871139 };
const HOME = { latitude: -8.047562, longitude: -34.876964 };
const DESCRIPTION =
  'Split de 12 mil BTU parou de gelar na sala; queria limpeza e revisão completa.';

class CapturingPush implements MobilePushDeliveryProvider {
  readonly name = 'capturing';
  readonly sent: {
    target: MobilePushTarget;
    payload: MobilePushPayloadReadModel;
  }[] = [];
  send(
    target: MobilePushTarget,
    payload: MobilePushPayloadReadModel,
  ): Promise<MobilePushResult> {
    this.sent.push({ target, payload });
    return Promise.resolve(
      target.token.startsWith('invalid')
        ? { kind: 'INVALID_TOKEN', code: 'UNREGISTERED' }
        : { kind: 'ACCEPTED_BY_PROVIDER', providerMessageId: 'm' },
    );
  }
}

class InspectableCodeDelivery implements PartyCodeDelivery {
  readonly connected = true;
  private readonly codes = new Map<string, string>();
  deliver(recipient: string, code: string): Promise<void> {
    this.codes.set(recipient, code);
    return Promise.resolve();
  }
  latest(recipient: string): string {
    const code = this.codes.get(recipient);
    if (!code) throw new Error('No code captured');
    return code;
  }
}

function cnpj(): string {
  const base =
    `${Math.floor(Math.random() * 100_000_000)}`.padStart(8, '0') + '0001';
  const digit = (value: string) => {
    const weights =
      value.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const remainder =
      value
        .split('')
        .reduce((sum, item, index) => sum + Number(item) * weights[index]!, 0) %
      11;
    return remainder < 2 ? 0 : 11 - remainder;
  };
  const first = digit(base);
  return `${base}${first}${digit(`${base}${first}`)}`;
}

interface Tenant {
  email: string;
  organizationId: string;
  unitId: string;
  web: string;
  mobile: string;
  slug: string;
}

interface Guest {
  accessToken: string;
  refreshToken: string;
  party: { id: string };
}

type Body = { data: any; error?: { code: string; details?: any } };

describe('CN-04 — conversas contextualizadas (e2e)', () => {
  let app: INestApplication<App>;
  const admin = adminPrisma();
  const delivery = new InspectableCodeDelivery();
  const pushes = new CapturingPush();
  let runtime: Pool;
  let a: Tenant;
  let b: Tenant;

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({
    get: (path: string) =>
      http().get(path).set('authorization', `Bearer ${token}`),
    post: (path: string, body?: object, key?: string) => {
      const test = http()
        .post(path)
        .set('authorization', `Bearer ${token}`)
        .send(body ?? {});
      return key ? test.set('Idempotency-Key', key) : test;
    },
    patch: (path: string, body: object) =>
      http().patch(path).set('authorization', `Bearer ${token}`).send(body),
    put: (path: string, body: object, key?: string) => {
      const test = http()
        .put(path)
        .set('authorization', `Bearer ${token}`)
        .send(body);
      return key ? test.set('Idempotency-Key', key) : test;
    },
    delete: (path: string) =>
      http().delete(path).set('authorization', `Bearer ${token}`),
  });
  const data = (response: request.Response) => (response.body as Body).data;
  /** `expect(status)` que mostra o corpo quando falha (diagnóstico do e2e). */
  const status = (expected: number) => (response: request.Response) => {
    if (response.status !== expected)
      throw new Error(
        `expected ${expected}, got ${response.status}: ${JSON.stringify(response.body)}`,
      );
  };
  const code = (response: request.Response) =>
    (response.body as Body).error?.code;

  const asRuntime = async <T>(
    context: Record<string, string>,
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> => {
    const client = await runtime.connect();
    try {
      await client.query('BEGIN');
      for (const [key, value] of Object.entries(context))
        await client.query('SELECT set_config($1, $2, true)', [key, value]);
      return await work(client);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  };

  async function login(email: string, client: 'WEB' | 'MOBILE') {
    const response = await http()
      .post('/api/v1/identity/login')
      .send({ email, password: PASSWORD, client })
      .expect(200);
    return data(response).accessToken as string;
  }

  async function guest(platform = 'ANDROID'): Promise<Guest> {
    return data(
      await http()
        .post('/api/v1/party/sessions/guest')
        .send({ platform })
        .expect(201),
    );
  }

  /** Empresa assinante com perfil publicado e cobertura em Recife. */
  async function tenant(label: string, publish: boolean): Promise<Tenant> {
    const email = `cn04.${label}.${randomUUID()}@orbit.local`;
    const suffix = randomUUID().slice(0, 6);
    await registerVerifiedOwner(app, {
      ...REGISTRATION_LEGAL_ACCEPTANCE,
      email,
      firstName: 'Connect',
      lastName: label,
      password: PASSWORD,
      client: 'WEB',
      organizationName: `Clima ${label} ${suffix}`,
      legalName: `Clima ${label} ${suffix} LTDA`,
      documentType: 'CNPJ',
      documentNumber: cnpj(),
      city: 'Recife',
      street: 'Rua da Aurora, 100',
      stateCode: 'PE',
      primarySegment: 'HVAC-R',
    });
    await paidSubscriptionFixture(app, admin, email);
    const user = await admin.user.findUniqueOrThrow({
      where: { email },
      select: {
        organizationMemberships: { select: { organizationId: true } },
      },
    });
    const organizationId = user.organizationMemberships[0]!.organizationId;
    const unit = await admin.businessUnit.findFirstOrThrow({
      where: { organizationId, isPrimary: true },
    });
    const web = await login(email, 'WEB');
    const mobile = await login(email, 'MOBILE');
    let profile = data(
      await as(web).post('/api/v1/connect/company/profile').expect(200),
    );
    if (publish) {
      profile = data(
        await as(web)
          .patch('/api/v1/connect/company/profile', {
            expectedVersion: profile.version,
            headline: `Climatização ${label} em Recife`,
            description:
              'Instalação, higienização e manutenção de ar-condicionado com equipe própria.',
            specialties: ['RESIDENTIAL_AC'],
            segments: ['RESIDENTIAL'],
            acceptingRequests: true,
            serviceMode: 'ON_SITE',
            businessHours: {
              weekly: [{ day: 'MON', opens: '08:00', closes: '18:00' }],
              emergency24h: false,
            },
          })
          .expect(200),
      );
      profile = data(
        await as(web)
          .put('/api/v1/connect/company/profile/services', {
            expectedVersion: profile.version,
            services: [
              {
                serviceCode: 'AC_INSTALLATION',
                equipmentTypes: ['SPLIT_HI_WALL'],
                commercialMode: 'ON_QUOTE',
              },
              {
                serviceCode: 'AC_CLEANING',
                equipmentTypes: ['SPLIT_HI_WALL'],
                commercialMode: 'ON_QUOTE',
              },
            ],
          })
          .expect(200),
      );
      profile = data(
        await as(mobile)
          .put('/api/v1/connect/company/profile/locations', {
            expectedVersion: profile.version,
            locations: [
              {
                kind: 'SERVICE_BASE',
                label: 'Base técnica',
                publicDisplay: 'APPROXIMATE',
                ...BASE,
                source: 'DEVICE_GPS',
                accuracyM: 12,
              },
            ],
          })
          .expect(200),
      );
      profile = data(
        await as(mobile)
          .put('/api/v1/connect/company/profile/coverage', {
            expectedVersion: profile.version,
            areas: [
              {
                kind: 'RADIUS',
                label: 'Grande Recife',
                center: BASE,
                radiusKm: 15,
              },
            ],
          })
          .expect(200),
      );
      profile = data(
        await as(web)
          .post(
            '/api/v1/connect/company/profile/publish',
            { expectedVersion: profile.version },
            `cn04-publish-${randomUUID()}`,
          )
          .expect(status(200)),
      );
      expect(profile.status).toBe('PUBLISHED');
    }
    return {
      email,
      organizationId,
      unitId: unit.id,
      web,
      mobile,
      slug: profile.slug,
    };
  }

  const draftBody = (slug: string, extra: object = {}) => ({
    mode: 'DIRECT',
    targetSlug: slug,
    serviceCode: 'AC_CLEANING',
    equipmentType: 'SPLIT_HI_WALL',
    equipmentCount: 1,
    description: DESCRIPTION,
    details: {
      propertyType: 'RESIDENTIAL',
      urgency: 'THIS_WEEK',
      lastService: 'OVER_12_MONTHS',
    },
    localityLabel: 'Boa Viagem, Recife',
    site: { ...HOME, source: 'MAP_PIN' },
    ...extra,
  });

  /** Cria e envia uma solicitação direta para `slug`; devolve a leitura. */
  async function submitted(party: Guest, slug: string) {
    const draft = data(
      await as(party.accessToken)
        .post('/api/v1/connect/requests', draftBody(slug), `c-${randomUUID()}`)
        .expect(201),
    );
    return data(
      await as(party.accessToken)
        .post(
          `/api/v1/connect/requests/${draft.id}/submit`,
          { expectedVersion: draft.version },
          `s-${randomUUID()}`,
        )
        .expect(200),
    );
  }

  async function opportunityFor(token: string, requestCode: string) {
    const page = data(
      await as(token).get('/api/v1/connect/company/opportunities').expect(200),
    );
    return page.items.find((item: any) => item.request.code === requestCode);
  }

  async function account(party: Guest, email: string) {
    const challenge = data(
      await as(party.accessToken)
        .post('/api/v1/party/accounts/challenges', { email })
        .expect(202),
    );
    return data(
      await as(party.accessToken)
        .post('/api/v1/party/accounts/complete', {
          challengeId: challenge.challengeId,
          code: delivery.latest(email),
          termsVersion: LEGAL_DOCUMENT_VERSION,
          privacyVersion: LEGAL_DOCUMENT_VERSION,
        })
        .expect(200),
    );
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PARTY_CODE_DELIVERY)
      .useValue(delivery)
      .overrideProvider(MOBILE_PUSH_PROVIDER)
      .useValue(pushes)
      .compile();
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
    if (!process.env.APP_DATABASE_URL)
      throw new Error('APP_DATABASE_URL is required for CN-04 RLS E2E');
    runtime = new Pool({ connectionString: process.env.APP_DATABASE_URL });
    a = await tenant('a', true);
    b = await tenant('b', false);
  }, 240000);

  afterAll(async () => {
    await runtime?.end();
    await app?.close();
    await disconnectAdminPrisma();
  });

  const P = '/api/v1/connect/conversations';
  const C = '/api/v1/connect/company/conversations';

  /** Envia para `a` e devolve solicitação, oportunidade e conversa dos dois lados. */
  async function opened(party: Guest, slug = a.slug, company = a) {
    const sent = await submitted(party, slug);
    const opportunity = await opportunityFor(company.web, sent.code);
    const companySide = data(
      await as(company.web)
        .get(
          `/api/v1/connect/company/opportunities/${opportunity.id}/conversation`,
        )
        .expect(status(200)),
    );
    return { sent, opportunity, conversation: companySide };
  }

  const say = (
    token: string,
    base: string,
    id: string,
    body: object,
    key = `m-${randomUUID()}`,
  ) => as(token).post(`${base}/${id}/messages`, body, key);

  it('cria uma conversa por destinatário na entrega, com aviso de privacidade', async () => {
    const party = await guest();
    const { sent, opportunity, conversation } = await opened(party);
    expect(conversation).toMatchObject({
      status: 'OPEN',
      canSend: true,
      recipientId: opportunity.id,
      contractVersion: 1,
      request: { id: sent.id, code: sent.code, serviceCode: 'AC_CLEANING' },
      counterpartLabel: 'Consumidor do Orbit Connect',
      companySlug: null,
      lastSeq: 1,
    });
    expect(conversation.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(conversation.privacyNotice).toMatch(/não os revela/);

    const list = data(
      await as(party.accessToken).get(`${P}?requestId=${sent.id}`).expect(200),
    );
    expect(list.items).toHaveLength(1);
    // A entrega foi o próprio consumidor que causou: não é novidade para ele.
    expect(list.items[0]).toMatchObject({
      id: conversation.id,
      companySlug: a.slug,
      unreadCount: 0,
    });
    const detail = data(
      await as(party.accessToken).get(`${P}/${conversation.id}`).expect(200),
    );
    expect(detail.privacyNotice).toMatch(/Evite compartilhar endereço/);
    const history = data(
      await as(party.accessToken)
        .get(`${P}/${conversation.id}/messages`)
        .expect(200),
    );
    expect(history.items).toEqual([
      expect.objectContaining({
        seq: 1,
        kind: 'SYSTEM',
        senderSide: 'SYSTEM',
        systemCode: 'CONVERSATION_STARTED',
        systemText: expect.stringMatching(/Solicitação entregue/) as unknown,
      }),
    ]);
    expect(history.pollAfterMs).toBe(5000);
    // Nada de contato privado do consumidor no que a empresa recebe.
    expect(JSON.stringify(conversation)).not.toMatch(
      /@|phone|telefone|street/i,
    );
  });

  it('troca de mensagens: ordem, idempotência, leitura, ciência implícita e paginação', async () => {
    const party = await guest();
    const { opportunity, conversation } = await opened(party);
    const id = conversation.id;

    const key = `m-${randomUUID()}`;
    const first = data(
      await say(
        party.accessToken,
        P,
        id,
        { body: '  Olá!\u200b Pode vir amanhã?  ' },
        key,
      ).expect(status(201)),
    );
    expect(first).toMatchObject({
      replayed: false,
      message: {
        seq: 2,
        kind: 'TEXT',
        mine: true,
        body: 'Olá! Pode vir amanhã?',
        clientKey: key,
      },
    });
    // Repetição do mesmo envio: mesma mensagem, sem duplicar.
    const replay = data(
      await say(
        party.accessToken,
        P,
        id,
        { body: '  Olá!\u200b Pode vir amanhã?  ' },
        key,
      ).expect(201),
    );
    expect(replay).toMatchObject({
      replayed: true,
      message: { id: first.message.id, seq: 2 },
    });
    // Mesma chave, outro conteúdo: recusado.
    expect(
      code(
        await say(
          party.accessToken,
          P,
          id,
          { body: 'outro texto' },
          key,
        ).expect(409),
      ),
    ).toBe('IDEMPOTENCY_MISMATCH');
    expect(
      await admin.connectMessage.count({
        where: { conversationId: id, senderSide: 'PARTY' },
      }),
    ).toBe(1);
    // Sem chave: recusado.
    await as(party.accessToken)
      .post(`${P}/${id}/messages`, { body: 'x' })
      .expect(400);
    // Vazia: recusada com código tipado.
    const empty = await say(party.accessToken, P, id, { body: '   ' }).expect(
      400,
    );
    expect(code(empty)).toBe('CONNECT_MESSAGE_INVALID');
    expect((empty.body as Body).error?.details).toEqual([
      expect.objectContaining({ field: 'body', code: 'INVALID_VALUE' }),
    ]);

    // A empresa vê, com não lidas, e a resposta registra ciência implícita.
    const inbox = data(await as(a.web).get(C).expect(200));
    const row = inbox.items.find((item: any) => item.id === id);
    expect(row.unreadCount).toBe(2);
    expect(inbox.unreadTotal).toBeGreaterThanOrEqual(2);
    expect(
      (
        await admin.connectRequestRecipient.findUniqueOrThrow({
          where: { id: opportunity.id },
        })
      ).status,
    ).toBe('DELIVERED');
    const reply = data(
      await say(a.mobile, C, id, { body: 'Posso sim, às 9h.' }).expect(
        status(201),
      ),
    );
    expect(reply.message).toMatchObject({
      seq: 3,
      mine: true,
      senderSide: 'COMPANY',
    });
    const recipient = await admin.connectRequestRecipient.findUniqueOrThrow({
      where: { id: opportunity.id },
    });
    expect(recipient.status).toBe('ACKNOWLEDGED');
    const events = await admin.connectRequestEvent.findMany({
      where: { recipientId: opportunity.id, action: 'ACKNOWLEDGED' },
    });
    expect(events).toHaveLength(1);
    expect(events[0]!.reason).toBe('IMPLICIT_FIRST_MESSAGE');
    // Segunda resposta não registra ciência de novo.
    await say(a.web, C, id, { body: 'Confirma o bairro?' }).expect(201);
    expect(
      await admin.connectRequestEvent.count({
        where: { recipientId: opportunity.id, action: 'ACKNOWLEDGED' },
      }),
    ).toBe(1);

    // Leitura: o ponteiro só avança e não passa da última mensagem.
    const read = data(
      await as(party.accessToken)
        .post(`${P}/${id}/read`, { seq: 3 })
        .expect(200),
    );
    expect(read).toMatchObject({ partyLastReadSeq: 3, unreadCount: 1 });
    const back = data(
      await as(party.accessToken)
        .post(`${P}/${id}/read`, { seq: 1 })
        .expect(200),
    );
    expect(back.partyLastReadSeq).toBe(3);
    const capped = data(
      await as(party.accessToken)
        .post(`${P}/${id}/read`, { seq: 999 })
        .expect(200),
    );
    expect(capped.partyLastReadSeq).toBe(4);
    // A empresa enxerga que o consumidor leu (indicador de leitura).
    const companyView = data(
      await as(a.web)
        .get(
          `/api/v1/connect/company/opportunities/${opportunity.id}/conversation`,
        )
        .expect(200),
    );
    expect(companyView.partyLastReadSeq).toBe(4);

    // Incremental e paginado, em ordem determinística.
    const after = data(
      await as(party.accessToken)
        .get(`${P}/${id}/messages?after=2`)
        .expect(200),
    );
    expect(after.items.map((m: any) => m.seq)).toEqual([3, 4]);
    expect(after.latestSeq).toBe(4);
    const page = data(
      await as(party.accessToken)
        .get(`${P}/${id}/messages?limit=2`)
        .expect(200),
    );
    expect(page.items.map((m: any) => m.seq)).toEqual([3, 4]);
    expect(page.hasOlder).toBe(true);
    const older = data(
      await as(party.accessToken)
        .get(`${P}/${id}/messages?before=3&limit=2`)
        .expect(200),
    );
    expect(older.items.map((m: any) => m.seq)).toEqual([1, 2]);
    expect(older.hasOlder).toBe(false);
    // Só as próprias mensagens levam a chave do cliente.
    expect(after.items.find((m: any) => m.seq === 3).clientKey).toBeNull();
    expect(
      await admin.connectConversationEvent.count({
        where: { conversationId: id, action: 'IMPLICIT_ACKNOWLEDGED' },
      }),
    ).toBe(1);
  });

  it('isola consumidores, organizações e unidades (API e RLS do runtime)', async () => {
    const owner = await guest();
    const other = await guest('IOS');
    const { conversation } = await opened(owner);
    const id = conversation.id;
    await say(owner.accessToken, P, id, {
      body: 'Mensagem privada do consumidor',
    }).expect(201);

    // Outro visitante: lista vazia e 404 em tudo.
    expect(
      data(await as(other.accessToken).get(P).expect(200)).items,
    ).toHaveLength(0);
    for (const response of [
      await as(other.accessToken).get(`${P}/${id}`),
      await as(other.accessToken).get(`${P}/${id}/messages`),
      await say(other.accessToken, P, id, { body: 'oi' }),
      await as(other.accessToken).post(`${P}/${id}/read`, { seq: 2 }),
    ])
      expect(code(response)).toBe('CONNECT_CONVERSATION_NOT_FOUND');
    // Sessão profissional não serve de Party, nem Party serve de empresa.
    await as(a.web).get(P).expect(401);
    await as(owner.accessToken).get(C).expect(401);

    // Outra organização: nada.
    expect(
      data(await as(b.web).get(C).expect(200)).items.some(
        (i: any) => i.id === id,
      ),
    ).toBe(false);
    expect(code(await as(b.web).get(`${C}/${id}/messages`).expect(404))).toBe(
      'CONNECT_CONVERSATION_NOT_FOUND',
    );
    expect(code(await say(b.web, C, id, { body: 'invasão' }).expect(404))).toBe(
      'CONNECT_CONVERSATION_NOT_FOUND',
    );

    // Membro sem Connect: 403; leitor: lê e não escreve.
    const viewer = await memberFixture(admin, {
      organizationId: a.organizationId,
      businessUnitIds: [a.unitId],
      permissions: ['customers.read'],
      password: PASSWORD,
    });
    await as(await login(viewer.email, 'WEB'))
      .get(C)
      .expect(403);
    const reader = await memberFixture(admin, {
      organizationId: a.organizationId,
      businessUnitIds: [a.unitId],
      permissions: ['connect.request.read'],
      password: PASSWORD,
    });
    const readerToken = await login(reader.email, 'WEB');
    await as(readerToken).get(`${C}/${id}/messages`).expect(200);
    await say(readerToken, C, id, { body: 'sem permissão' }).expect(403);
    // Permissão revogada: perde o acesso na próxima requisição.
    await admin.role.updateMany({
      where: {
        organizationId: a.organizationId,
        key: { startsWith: 'FIXTURE_' },
        permissions: { has: 'connect.request.read' },
      },
      data: { permissions: ['customers.read'] },
    });
    const revoked = await as(await login(reader.email, 'WEB')).get(
      `${C}/${id}/messages`,
    );
    expect(revoked.status).toBe(403);

    // RLS do runtime: forjar mensagem por SQL é impossível; leitura por contexto.
    const messages = (client: PoolClient) =>
      client
        .query(
          'SELECT count(*)::int AS n FROM connect_messages WHERE conversation_id = $1',
          [id],
        )
        .then((r) => r.rows[0].n as number);
    await asRuntime({}, async (client) =>
      expect(await messages(client)).toBe(0),
    );
    await asRuntime(
      { 'app.actor_type': 'PARTY', 'app.party_id': other.party.id },
      async (client) => {
        expect(await messages(client)).toBe(0);
        const forged = await client.query(
          `SELECT outcome FROM app_connect_message_send($1, 'PARTY', $2, NULL, app_uuid_v7(), 'forged-key-1', repeat('a', 64), 'x', '[]'::jsonb, '{}'::jsonb)`,
          [id, owner.party.id],
        );
        expect(forged.rows[0].outcome).toBe('NOT_FOUND');
      },
    );
    await asRuntime(
      { 'app.actor_type': 'PARTY', 'app.party_id': owner.party.id },
      async (client) => {
        expect(await messages(client)).toBe(2);
        await client.query('SAVEPOINT forged');
        await expect(
          client.query(
            `INSERT INTO connect_messages (id, conversation_id, seq, kind, sender_side, party_id, organization_id, business_unit_id, body)
             SELECT app_uuid_v7(), id, 99, 'TEXT', 'COMPANY', party_id, organization_id, business_unit_id, 'forjada' FROM connect_conversations WHERE id = $1`,
            [id],
          ),
        ).rejects.toThrow();
        await client.query('ROLLBACK TO SAVEPOINT forged');
        // O consumidor não move o ponteiro da empresa.
        const moved = await client.query(
          `UPDATE connect_conversation_participants SET last_read_seq = 2 WHERE conversation_id = $1 AND side = 'COMPANY'`,
          [id],
        );
        expect(moved.rowCount).toBe(0);
      },
    );
    await asRuntime(
      {
        'app.actor_type': 'INTERNAL_USER',
        'app.organization_id': b.organizationId,
        'app.business_unit_ids': `{${b.unitId}}`,
      },
      async (client) => {
        expect(await messages(client)).toBe(0);
        const conversations = await client.query(
          'SELECT count(*)::int AS n FROM connect_conversations WHERE id = $1',
          [id],
        );
        expect(conversations.rows[0].n).toBe(0);
      },
    );
  });

  it('anexos: reprocessados, privados, sem URL pública e com limites', async () => {
    const party = await guest();
    const { conversation } = await opened(party);
    const id = conversation.id;
    const png = await sharp({
      create: { width: 80, height: 60, channels: 3, background: '#aa3366' },
    })
      .withMetadata({ exif: { IFD0: { Artist: 'Fulano de Tal' } } })
      .png()
      .toBuffer();
    const photo = data(
      await say(party.accessToken, P, id, {
        attachment: {
          dataUri: `data:image/png;base64,${png.toString('base64')}`,
          fileName: '../../etc/foto casa.png',
        },
      }).expect(status(201)),
    ).message;
    expect(photo.body).toBeNull();
    expect(photo.attachments).toEqual([
      expect.objectContaining({
        mimeType: 'image/webp',
        fileName: 'foto casa.webp',
        pageCount: null,
      }),
    ]);
    expect(JSON.stringify(photo)).not.toMatch(/https?:|objectKey|bucket/);
    const file = photo.attachments[0];
    const content = await as(a.web)
      .get(`${C}/${id}/attachments/${file.id}`)
      .buffer(true)
      .expect(200);
    expect(content.headers['content-type']).toBe('image/webp');
    expect(content.headers['cache-control']).toBe('private, no-store');
    expect(content.headers['x-content-type-options']).toBe('nosniff');
    const meta = await sharp(content.body as Buffer).metadata();
    expect(meta.exif).toBeUndefined();
    await as(b.web).get(`${C}/${id}/attachments/${file.id}`).expect(404);
    await as((await guest()).accessToken)
      .get(`${P}/${id}/attachments/${file.id}`)
      .expect(404);

    // PDF: reconstruído, baixado como arquivo.
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    doc.setAuthor('Fulano de Tal');
    const pdf = Buffer.from(await doc.save());
    const sentPdf = data(
      await say(a.web, C, id, {
        body: 'Segue a tabela.',
        attachment: {
          dataUri: `data:application/pdf;base64,${pdf.toString('base64')}`,
          fileName: 'tabela.pdf',
        },
      }).expect(status(201)),
    ).message;
    expect(sentPdf.attachments[0]).toMatchObject({
      mimeType: 'application/pdf',
      pageCount: 1,
    });
    const download = await as(party.accessToken)
      .get(`${P}/${id}/attachments/${sentPdf.attachments[0].id}`)
      .buffer(true)
      .expect(200);
    expect(download.headers['content-disposition']).toMatch(/^attachment;/);
    expect((download.body as Buffer).toString('latin1')).not.toContain(
      'Fulano',
    );

    // Tipo forjado e arquivo inválido: recusados com código tipado.
    expect(
      code(
        await say(party.accessToken, P, id, {
          attachment: {
            dataUri: `data:image/jpeg;base64,${png.toString('base64')}`,
          },
        }).expect(400),
      ),
    ).toBe('CONNECT_ATTACHMENT_INVALID');
    expect(
      code(
        await say(party.accessToken, P, id, {
          attachment: {
            dataUri: `data:application/pdf;base64,${Buffer.from('%PDF-1.4 lixo').toString('base64')}`,
          },
        }).expect(400),
      ),
    ).toBe('CONNECT_ATTACHMENT_INVALID');
    expect(
      await admin.connectMessageAttachment.count({
        where: { conversationId: id },
      }),
    ).toBe(2);
  });

  it('limites contra abuso: rajada, aguarda resposta e links', async () => {
    const party = await guest();
    const { conversation } = await opened(party);
    const id = conversation.id;
    for (let i = 0; i < 5; i += 1)
      await say(party.accessToken, P, id, { body: `Mensagem ${i}` }).expect(
        201,
      );
    const waiting = await say(party.accessToken, P, id, {
      body: 'mais uma',
    }).expect(422);
    expect(code(waiting)).toBe('CONNECT_MESSAGE_AWAITING_REPLY');
    const links = await say(a.web, C, id, {
      body: 'http://a.com http://b.com http://c.com http://d.com',
    }).expect(400);
    expect(code(links)).toBe('CONNECT_MESSAGE_INVALID');
    // Rajada da empresa: a 11ª em 10 minutos espera.
    for (let i = 0; i < 10; i += 1)
      await say(a.web, C, id, { body: `Resposta ${i}` }).expect(201);
    const burst = await say(a.web, C, id, { body: 'excesso' }).expect(429);
    expect(code(burst)).toBe('CONNECT_MESSAGE_RATE_LIMITED');
    expect(burst.headers['retry-after']).toBe('600');
    expect((burst.body as Body).error?.details).toEqual({
      retryAfterSeconds: 600,
    });
  });

  it('elegibilidade: empresa suspensa lê mas não envia; ciência não é pré-requisito', async () => {
    const party = await guest();
    const { conversation, opportunity } = await opened(party);
    await admin.organizationSubscription.updateMany({
      where: { organizationId: a.organizationId },
      data: { status: 'SUSPENDED' },
    });
    try {
      const blocked = await say(a.web, C, conversation.id, { body: 'Olá' });
      expect([402, 403]).toContain(blocked.status);
      expect(
        await admin.connectMessage.count({
          where: { conversationId: conversation.id, senderSide: 'COMPANY' },
        }),
      ).toBe(0);
    } finally {
      await admin.organizationSubscription.updateMany({
        where: { organizationId: a.organizationId },
        data: { status: 'ACTIVE' },
      });
      await app.get(ConnectEligibilityWorker).tick();
    }
    // Sem ciência explícita prévia: a primeira resposta vale.
    await say(a.web, C, conversation.id, { body: 'Olá, tudo bem?' }).expect(
      201,
    );
    expect(
      (
        await admin.connectRequestRecipient.findUniqueOrThrow({
          where: { id: opportunity.id },
        })
      ).status,
    ).toBe('ACKNOWLEDGED');
  });

  it('recusa e cancelamento: somente leitura e privacidade do CN-03 preservada', async () => {
    const party = await guest();
    const { opportunity, conversation, sent } = await opened(party);
    const id = conversation.id;
    await say(party.accessToken, P, id, {
      body: 'Detalhe que só a empresa ativa vê',
    }).expect(201);
    const detail = data(
      await as(a.web)
        .get(`/api/v1/connect/company/opportunities/${opportunity.id}`)
        .expect(200),
    );
    await as(a.web)
      .post(
        `/api/v1/connect/company/opportunities/${opportunity.id}/decline`,
        { expectedVersion: detail.version, reason: 'NO_CAPACITY' },
        `d-${randomUUID()}`,
      )
      .expect(200);
    const companySide = data(
      await as(a.web).get(`${C}/${id}/messages`).expect(200),
    );
    expect(companySide.conversation).toMatchObject({
      status: 'READ_ONLY',
      statusReason: 'RECIPIENT_DECLINED',
      canSend: false,
      hiddenMessageCount: 1,
    });
    // A empresa deixa de ver o que o consumidor escreveu.
    expect(companySide.items.some((m: any) => m.senderSide === 'PARTY')).toBe(
      false,
    );
    expect(JSON.stringify(companySide)).not.toContain('só a empresa ativa');
    expect(
      code(await say(a.web, C, id, { body: 'ainda posso?' }).expect(409)),
    ).toBe('CONNECT_CONVERSATION_READ_ONLY');
    const partySide = data(
      await as(party.accessToken).get(`${P}/${id}/messages`).expect(200),
    );
    expect(partySide.conversation.status).toBe('READ_ONLY');
    expect(partySide.items.map((m: any) => m.systemCode ?? m.body)).toEqual(
      expect.arrayContaining([
        'READ_ONLY_RECIPIENT_DECLINED',
        'Detalhe que só a empresa ativa vê',
      ]),
    );
    expect(partySide.pollAfterMs).toBe(60000);
    // Não lidas por ator: a recusa é novidade só para o consumidor; a
    // entrega, só para a empresa (a mensagem do consumidor ficou oculta).
    const unreadOf = async (token: string, path: string) =>
      data(await as(token).get(path).expect(200)).items.find(
        (item: any) => item.id === id,
      )?.unreadCount;
    expect(await unreadOf(party.accessToken, P)).toBe(1);
    expect(await unreadOf(a.web, C)).toBe(1);
    expect(
      code(
        await say(party.accessToken, P, id, { body: 'e agora?' }).expect(409),
      ),
    ).toBe('CONNECT_CONVERSATION_READ_ONLY');
    expect(sent.status).toBe('SUBMITTED');

    // Cancelamento pelo consumidor: mesma regra.
    const other = await guest();
    const second = await opened(other);
    await as(other.accessToken)
      .post(
        `/api/v1/connect/requests/${second.sent.id}/cancel`,
        { expectedVersion: second.sent.version },
        `x-${randomUUID()}`,
      )
      .expect(200);
    const cancelled = data(
      await as(a.web)
        .get(
          `/api/v1/connect/company/opportunities/${second.opportunity.id}/conversation`,
        )
        .expect(200),
    );
    expect(cancelled).toMatchObject({
      status: 'READ_ONLY',
      statusReason: 'REQUEST_CANCELLED',
      // Entrega + cancelamento: ambos causados pelo consumidor.
      unreadCount: 2,
    });
    const otherList = data(
      await as(other.accessToken).get(P).expect(200),
    ).items.find((item: any) => item.id === cancelled.id);
    expect(otherList.unreadCount).toBe(0);
    // O filtro "só não lidas" segue a mesma regra.
    const onlyUnread = data(
      await as(other.accessToken).get(`${P}?unread=true`).expect(200),
    );
    expect(onlyUnread.items.some((item: any) => item.id === cancelled.id)).toBe(
      false,
    );

    // Retenção: só leitura antiga é encerrada e o conteúdo apagado.
    await admin.$executeRaw`UPDATE connect_conversations SET read_only_at = now() - interval '91 days' WHERE id = ${id}::uuid`;
    const summary = await app.get(ConnectConversationWorker).tick();
    expect(summary.closed).toBeGreaterThanOrEqual(1);
    const closed = data(
      await as(party.accessToken).get(`${P}/${id}/messages`).expect(200),
    );
    expect(closed.conversation).toMatchObject({
      status: 'CLOSED',
      statusReason: 'RETENTION',
    });
    expect(closed.pollAfterMs).toBe(0);
    expect(
      closed.items
        .filter((m: any) => m.kind === 'TEXT')
        .every((m: any) => m.redacted && m.body === null),
    ).toBe(true);
  });

  it('avisos: sinal sem conteúdo, links autorizados, agrupados e só para quem não leu', async () => {
    const party = await guest();
    await as(party.accessToken)
      .put('/api/v1/connect/devices', {
        deviceInstanceId: `cn04-device-${randomUUID().slice(0, 8)}`,
        platform: 'IOS',
        token: `fcm-token-${randomUUID()}`,
      })
      .expect(204);
    const { conversation, opportunity } = await opened(party);
    const id = conversation.id;
    const secret = 'Meu portão é o azul, número 45';
    await say(party.accessToken, P, id, { body: secret }).expect(201);
    await say(party.accessToken, P, id, { body: 'Mais um detalhe' }).expect(
      201,
    );
    await admin.$executeRaw`UPDATE connect_conversation_outbox SET available_at = now() WHERE conversation_id = ${id}::uuid`;
    expect(
      await admin.connectConversationOutbox.count({
        where: { conversationId: id, processedAt: null },
      }),
    ).toBe(1);
    await app.get(ConnectConversationWorker).tick();
    const notice = await admin.notification.findFirstOrThrow({
      where: {
        organizationId: a.organizationId,
        type: 'CONNECT_MESSAGE_RECEIVED',
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(notice.payload).toMatchObject({
      entityType: 'connect-opportunity',
      entityId: opportunity.id,
      conversationId: id,
    });
    expect(JSON.stringify(notice)).not.toContain('portão');

    // Resposta da empresa → push ao consumidor (sem conteúdo).
    pushes.sent.length = 0;
    await say(a.web, C, id, { body: 'Chego às 9h no portão azul.' }).expect(
      201,
    );
    await admin.$executeRaw`UPDATE connect_conversation_outbox SET available_at = now() WHERE conversation_id = ${id}::uuid`;
    await app.get(ConnectConversationWorker).tick();
    expect(pushes.sent).toHaveLength(1);
    const push = pushes.sent[0]!.payload;
    expect(push).toMatchObject({
      recipientUserId: party.party.id,
      deepLink: `/connect/conversations/${id}`,
      data: { audience: 'CONNECT_PARTY', conversationId: id },
    });
    expect(JSON.stringify(push)).not.toMatch(/portão|9h/);

    // Já lido: nenhum aviso.
    pushes.sent.length = 0;
    await say(a.web, C, id, { body: 'Outra' }).expect(201);
    await as(party.accessToken)
      .post(`${P}/${id}/read`, { seq: 999 })
      .expect(200);
    await admin.$executeRaw`UPDATE connect_conversation_outbox SET available_at = now() WHERE conversation_id = ${id}::uuid`;
    await app.get(ConnectConversationWorker).tick();
    expect(pushes.sent).toHaveLength(0);
  });

  it('denúncia de comunicação abusiva: idempotente e só sobre a outra parte', async () => {
    const party = await guest();
    const { conversation } = await opened(party);
    const id = conversation.id;
    const mine = data(
      await say(party.accessToken, P, id, { body: 'Oi' }).expect(201),
    ).message;
    const theirs = data(
      await say(a.web, C, id, { body: 'Mensagem abusiva' }).expect(201),
    ).message;
    expect(
      code(
        await as(party.accessToken)
          .post(
            `${P}/${id}/reports`,
            { reason: 'HARASSMENT', messageId: mine.id },
            `r-${randomUUID()}`,
          )
          .expect(400),
      ),
    ).toBe('CONNECT_REPORT_INVALID');
    const key = `r-${randomUUID()}`;
    const report = data(
      await as(party.accessToken)
        .post(
          `${P}/${id}/reports`,
          { reason: 'HARASSMENT', messageId: theirs.id, note: 'Me ofendeu' },
          key,
        )
        .expect(201),
    );
    const again = data(
      await as(party.accessToken)
        .post(
          `${P}/${id}/reports`,
          { reason: 'HARASSMENT', messageId: theirs.id },
          key,
        )
        .expect(201),
    );
    expect(again).toEqual({ id: report.id, replayed: true });
    await as(a.web)
      .post(`${C}/${id}/reports`, { reason: 'SPAM' }, `r-${randomUUID()}`)
      .expect(201);
    expect(
      await admin.connectConversationReport.count({
        where: { conversationId: id },
      }),
    ).toBe(2);
  });

  it('conversão em conta preserva a conversa, a autoria e a leitura', async () => {
    const email = `cn04.attach.${randomUUID().slice(0, 8)}@orbit.local`;
    const party = await guest();
    const { conversation } = await opened(party);
    await say(party.accessToken, P, conversation.id, {
      body: 'Mensagem antes da conta',
    }).expect(201);
    await as(party.accessToken)
      .post(`${P}/${conversation.id}/read`, { seq: 2 })
      .expect(200);
    const attached = await account(party, email);
    expect(attached.outcome).toBe('ATTACHED');
    const history = data(
      await as(attached.accessToken)
        .get(`${P}/${conversation.id}/messages`)
        .expect(200),
    );
    expect(
      history.items.find((m: any) => m.body === 'Mensagem antes da conta'),
    ).toMatchObject({ mine: true });
    expect(history.conversation.partyLastReadSeq).toBe(2);
  });

  it('fusão move conversas do Party de origem para o de destino', async () => {
    const email = `cn04.move.${randomUUID().slice(0, 8)}@orbit.local`;
    const target = await guest();
    await account(target, email);
    const source = await guest('IOS');
    const moved = await opened(source);
    await say(source.accessToken, P, moved.conversation.id, {
      body: 'Escrito como visitante',
    }).expect(201);
    const merged = await account(source, email);
    expect(merged).toMatchObject({
      outcome: 'MERGED',
      partyId: target.party.id,
    });
    const row = await admin.connectConversation.findUniqueOrThrow({
      where: { id: moved.conversation.id },
    });
    expect(row.partyId).toBe(target.party.id);
    expect(
      await admin.connectMessage.count({ where: { partyId: source.party.id } }),
    ).toBe(0);
    const events = await admin.connectConversationEvent.findMany({
      where: {
        conversationId: moved.conversation.id,
        action: 'OWNERSHIP_MERGED',
      },
    });
    expect(events).toHaveLength(1);
    const history = data(
      await as(merged.accessToken)
        .get(`${P}/${moved.conversation.id}/messages`)
        .expect(200),
    );
    expect(
      history.items.find((m: any) => m.body === 'Escrito como visitante'),
    ).toMatchObject({ mine: true });
    // A empresa continua na mesma conversa, sem saber da conta.
    const companySide = data(
      await as(a.web).get(`${C}/${moved.conversation.id}/messages`).expect(200),
    );
    expect(
      companySide.items.some((m: any) => m.body === 'Escrito como visitante'),
    ).toBe(true);
  });

  it('termos do prestador: aceite versionado, imutável e exigível', async () => {
    const before = data(
      await as(a.web).get('/api/v1/connect/company/provider-terms').expect(200),
    );
    expect(before).toMatchObject({
      published: false,
      required: false,
      currentVersion: null,
    });
    expect(
      code(
        await as(a.web)
          .post(
            '/api/v1/connect/company/provider-terms/accept',
            { version: '2027.1' },
            `t-${randomUUID()}`,
          )
          .expect(409),
      ),
    ).toBe('CONNECT_PROVIDER_TERMS_NOT_PUBLISHED');
    const saved = { ...process.env };
    process.env.CONNECT_PROVIDER_TERMS_VERSION = '2027.1';
    process.env.CONNECT_PROVIDER_TERMS_SHA256 = 'a'.repeat(64);
    process.env.CONNECT_PROVIDER_TERMS_REQUIRED = 'true';
    try {
      const party = await guest();
      const { conversation } = await opened(party);
      expect(
        code(await say(a.web, C, conversation.id, { body: 'Olá' }).expect(403)),
      ).toBe('CONNECT_PROVIDER_TERMS_REQUIRED');
      const key = `t-${randomUUID()}`;
      const accepted = data(
        await as(a.web)
          .post(
            '/api/v1/connect/company/provider-terms/accept',
            { version: '2027.1' },
            key,
          )
          .expect(200),
      );
      expect(accepted).toMatchObject({
        accepted: true,
        currentVersion: '2027.1',
        required: true,
      });
      await as(a.web)
        .post(
          '/api/v1/connect/company/provider-terms/accept',
          { version: '2027.1' },
          key,
        )
        .expect(200);
      expect(
        code(
          await as(a.web)
            .post(
              '/api/v1/connect/company/provider-terms/accept',
              { version: '2026.9' },
              `t-${randomUUID()}`,
            )
            .expect(409),
        ),
      ).toBe('CONNECT_PROVIDER_TERMS_VERSION_INVALID');
      await say(a.web, C, conversation.id, { body: 'Olá' }).expect(201);
      // Nova versão exige novo aceite e preserva o histórico.
      process.env.CONNECT_PROVIDER_TERMS_VERSION = '2027.2';
      const next = data(
        await as(a.web)
          .get('/api/v1/connect/company/provider-terms')
          .expect(200),
      );
      expect(next).toMatchObject({ accepted: false, currentVersion: '2027.2' });
      expect(next.history.map((h: any) => h.version)).toEqual(['2027.1']);
      // Histórico imutável para o runtime.
      await asRuntime(
        {
          'app.actor_type': 'INTERNAL_USER',
          'app.organization_id': a.organizationId,
          'app.business_unit_ids': `{${a.unitId}}`,
        },
        async (client) => {
          const changed = await client.query(
            `UPDATE connect_provider_terms_acceptances SET terms_version = '2027.2' WHERE organization_id = $1`,
            [a.organizationId],
          );
          expect(changed.rowCount).toBe(0);
        },
      );
    } finally {
      for (const key of [
        'CONNECT_PROVIDER_TERMS_VERSION',
        'CONNECT_PROVIDER_TERMS_SHA256',
        'CONNECT_PROVIDER_TERMS_REQUIRED',
      ])
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
    }
  });

  it('apagar os dados do consumidor encerra as conversas e remove o conteúdo', async () => {
    const email = `cn04.erase.${randomUUID().slice(0, 8)}@orbit.local`;
    const party = await guest();
    const { conversation } = await opened(party);
    await say(party.accessToken, P, conversation.id, {
      body: 'Conteúdo a apagar',
    }).expect(201);
    const done = await account(party, email);
    await as(done.accessToken).delete('/api/v1/party/me').expect(204);
    const row = await admin.connectConversation.findUniqueOrThrow({
      where: { id: conversation.id },
    });
    expect(row).toMatchObject({
      status: 'CLOSED',
      statusReason: 'PARTY_ERASED',
    });
    const bodies = await admin.connectMessage.findMany({
      where: { conversationId: conversation.id, kind: 'TEXT' },
      select: { body: true, redactedAt: true },
    });
    expect(bodies.every((m) => m.body === null && m.redactedAt !== null)).toBe(
      true,
    );
    const companySide = data(
      await as(a.web).get(`${C}/${conversation.id}/messages`).expect(200),
    );
    expect(JSON.stringify(companySide)).not.toContain('Conteúdo a apagar');
  });
});
