/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- corpos de resposta dinâmicos */
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import { LEGAL_DOCUMENT_VERSION } from '../src/contracts/modules/legal/legal.read-models';
import { ConnectEligibilityWorker } from '../src/modules/connect/connect-eligibility.worker';
import { ConnectRequestWorker } from '../src/modules/connect/connect-request.worker';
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
/** São Paulo: no Brasil, fora da cobertura. */
const FAR = { latitude: -23.55052, longitude: -46.633308 };
const DESCRIPTION =
  'Split de 12 mil BTU parou de gelar na sala; queria limpeza e revisão completa.';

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

describe('CN-03 — solicitações diretas e oportunidades (e2e)', () => {
  let app: INestApplication<App>;
  const admin = adminPrisma();
  const delivery = new InspectableCodeDelivery();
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
    const email = `cn03.${label}.${randomUUID()}@orbit.local`;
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
            `cn03-publish-${randomUUID()}`,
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
      throw new Error('APP_DATABASE_URL is required for CN-03 RLS E2E');
    runtime = new Pool({ connectionString: process.env.APP_DATABASE_URL });
    a = await tenant('a', true);
    b = await tenant('b', false);
  }, 240000);

  afterAll(async () => {
    await runtime?.end();
    await app?.close();
    await disconnectAdminPrisma();
  });

  it('publica os formulários por categoria e o aviso de privacidade', async () => {
    const forms = data(
      await http().get('/api/v1/connect/request-forms').expect(200),
    );
    expect(forms.version).toBe(1);
    expect(forms.maxAttachments).toBe(4);
    expect(forms.privacyNotice).toMatch(/Não inclua nome, telefone/);
    const installation = forms.byCategory.INSTALLATION.map((f: any) => f.key);
    expect(installation).toEqual(
      expect.arrayContaining(['propertyType', 'urgency', 'capacityBtu']),
    );
    expect(JSON.stringify(forms)).not.toMatch(/address|phone|cpf|email/i);
  });

  it('visitante cria rascunho direto sem conta, com idempotência', async () => {
    const party = await guest();
    // Sem sessão Party: nada.
    await http().post('/api/v1/connect/requests').send({}).expect(401);
    // Sessão profissional não serve como Party.
    await as(a.web).get('/api/v1/connect/requests').expect(401);

    const key = `cn03-create-${randomUUID()}`;
    const draft = data(
      await as(party.accessToken)
        .post('/api/v1/connect/requests', draftBody(a.slug), key)
        .expect(201),
    );
    expect(draft).toMatchObject({
      mode: 'DIRECT',
      status: 'DRAFT',
      delivery: 'NOT_SENT',
      target: { slug: a.slug },
      service: { code: 'AC_CLEANING' },
      allowedActions: ['EDIT', 'SUBMIT', 'CANCEL'],
    });
    expect(draft.code).toMatch(/^CN-\d{4}-\d{6}$/);
    expect(draft.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(draft.site).toMatchObject({ ...HOME, source: 'MAP_PIN' });
    expect(draft.detailLines).toEqual(
      expect.arrayContaining([
        { key: 'propertyType', label: 'Tipo de imóvel', value: 'Residência' },
      ]),
    );

    // Resposta perdida: a mesma chave devolve o mesmo rascunho.
    const replay = data(
      await as(party.accessToken)
        .post('/api/v1/connect/requests', draftBody(a.slug), key)
        .expect(201),
    );
    expect(replay.id).toBe(draft.id);
    const mismatch = await as(party.accessToken)
      .post(
        '/api/v1/connect/requests',
        draftBody(a.slug, { equipmentCount: 2 }),
        key,
      )
      .expect(409);
    expect(code(mismatch)).toBe('IDEMPOTENCY_MISMATCH');
    await as(party.accessToken)
      .post('/api/v1/connect/requests', draftBody(a.slug))
      .expect(400);

    // Serviço fora do catálogo da empresa, empresa não publicada.
    const notOffered = await as(party.accessToken)
      .post(
        '/api/v1/connect/requests',
        draftBody(a.slug, {
          serviceCode: 'PMOC_PROGRAM',
          equipmentType: undefined,
          details: {},
        }),
        `c-${randomUUID()}`,
      )
      .expect(422);
    expect(code(notOffered)).toBe('CONNECT_REQUEST_SERVICE_NOT_OFFERED');
    const hidden = await as(party.accessToken)
      .post('/api/v1/connect/requests', draftBody(b.slug), `c-${randomUUID()}`)
      .expect(403);
    expect(code(hidden)).toBe('CONNECT_PROFILE_UNAVAILABLE');
    // Opção fora da lista no formulário estruturado.
    await as(party.accessToken)
      .post(
        '/api/v1/connect/requests',
        draftBody(a.slug, { details: { propertyType: 'CASTELO' } }),
        `c-${randomUUID()}`,
      )
      .expect(400);
    expect(
      await admin.connectRequest.count({ where: { partyId: party.party.id } }),
    ).toBe(1);
  });

  it('envio revalida completude, cobertura e versão; entrega à empresa', async () => {
    const party = await guest();
    const created = data(
      await as(party.accessToken)
        .post(
          '/api/v1/connect/requests',
          draftBody(a.slug, {
            description: 'curta',
            details: { propertyType: 'RESIDENTIAL' },
            site: { ...FAR, source: 'MAP_PIN' },
          }),
          `c-${randomUUID()}`,
        )
        .expect(201),
    );
    const submit = (version: number) =>
      as(party.accessToken).post(
        `/api/v1/connect/requests/${created.id}/submit`,
        { expectedVersion: version },
        `s-${randomUUID()}`,
      );

    const incomplete = await submit(created.version).expect(400);
    expect(code(incomplete)).toBe('CONNECT_REQUEST_INCOMPLETE');
    // Só os caminhos de campo saem, tipados como na validação de DTO —
    // nenhum valor, mensagem interna ou outro dado do `details`.
    expect((incomplete.body as Body).error!.details).toEqual([
      {
        field: 'details.urgency',
        code: 'REQUIRED',
        message: 'Este campo é obrigatório.',
      },
    ]);

    const edited = data(
      await as(party.accessToken)
        .patch(`/api/v1/connect/requests/${created.id}`, {
          ...draftBody(a.slug),
          mode: undefined,
          targetSlug: undefined,
          site: undefined,
          expectedVersion: created.version,
        })
        .expect(200),
    );
    const stale = await as(party.accessToken)
      .patch(`/api/v1/connect/requests/${created.id}`, {
        serviceCode: 'AC_CLEANING',
        expectedVersion: created.version,
      })
      .expect(409);
    expect(code(stale)).toBe('CONNECT_REQUEST_VERSION_CONFLICT');

    const outside = await submit(edited.version).expect(422);
    expect(code(outside)).toBe('CONNECT_REQUEST_OUTSIDE_COVERAGE');
    // GPS impreciso é recusado; pino dentro da área resolve.
    await as(party.accessToken)
      .put(`/api/v1/connect/requests/${created.id}/site`, {
        ...HOME,
        source: 'DEVICE_GPS',
        accuracyM: 500,
        expectedVersion: edited.version,
      })
      .expect(400);
    const placed = data(
      await as(party.accessToken)
        .put(`/api/v1/connect/requests/${created.id}/site`, {
          ...HOME,
          source: 'DEVICE_GPS',
          accuracyM: 20,
          expectedVersion: edited.version,
        })
        .expect(200),
    );

    const key = `s-${randomUUID()}`;
    const sent = data(
      await as(party.accessToken)
        .post(
          `/api/v1/connect/requests/${created.id}/submit`,
          { expectedVersion: placed.version },
          key,
        )
        .expect(200),
    );
    expect(sent).toMatchObject({
      status: 'SUBMITTED',
      delivery: 'DELIVERED',
      allowedActions: ['CANCEL'],
      recipients: [{ status: 'DELIVERED', company: { slug: a.slug } }],
    });
    expect(sent.history.map((h: any) => h.action)).toEqual([
      'CREATED',
      'SUBMITTED',
      'DELIVERED',
    ]);
    // Mesma chave de novo: devolve o envio já feito, sem nova entrega.
    const again = data(
      await as(party.accessToken)
        .post(
          `/api/v1/connect/requests/${created.id}/submit`,
          { expectedVersion: placed.version },
          key,
        )
        .expect(200),
    );
    expect(again.version).toBe(sent.version);
    expect(
      await admin.connectRequestRecipient.count({
        where: { requestId: created.id },
      }),
    ).toBe(1);
    // Chave nova sobre o envio feito: transição inválida.
    expect(code(await submit(sent.version).expect(409))).toBe(
      'CONNECT_REQUEST_TRANSITION_INVALID',
    );
    // Rascunho enviado não se edita.
    await as(party.accessToken)
      .patch(`/api/v1/connect/requests/${created.id}`, {
        serviceCode: 'AC_CLEANING',
        expectedVersion: sent.version,
      })
      .expect(409);
    // Duplicata aberta para a mesma empresa.
    const duplicate = await as(party.accessToken)
      .post('/api/v1/connect/requests', draftBody(a.slug), `c-${randomUUID()}`)
      .expect(409);
    expect(code(duplicate)).toBe('CONNECT_REQUEST_DUPLICATE_OPEN');

    // A empresa recebe a oportunidade com localização aproximada.
    const opportunity = await opportunityFor(a.web, sent.code);
    expect(opportunity).toMatchObject({
      status: 'DELIVERED',
      consumerLabel: 'Consumidor do Orbit Connect',
      allowedActions: ['ACKNOWLEDGE', 'DECLINE'],
      request: {
        status: 'SUBMITTED',
        description: DESCRIPTION,
        localityLabel: 'Boa Viagem, Recife',
        approxLocation: {
          // Centro da célula de 0,01° (app_connect_snap, CN-02).
          latitude: -8.045,
          longitude: -34.875,
          precisionM: 1100,
        },
      },
    });
    const raw = JSON.stringify(opportunity);
    expect(raw).not.toContain(party.party.id);
    expect(raw).not.toContain(String(HOME.latitude));
    expect(raw).not.toContain('accuracy');

    // Aviso para a empresa: outbox → notificação, sem duplicar.
    const worker = app.get(ConnectRequestWorker);
    await worker.tick();
    await worker.tick();
    const notices = await admin.notification.findMany({
      where: {
        organizationId: a.organizationId,
        type: 'CONNECT_REQUEST_RECEIVED',
      },
    });
    const mine = notices.filter((n) => (n.payload as any)?.code === sent.code);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.body).toContain(sent.code);
    expect(JSON.stringify(mine)).not.toContain(DESCRIPTION);
    // Navegação direta: referência de recurso, sem texto do pedido.
    expect(mine[0]!.payload).toMatchObject({
      entityType: 'connect-opportunity',
      entityId: opportunity.id,
    });
  });

  it('isola consumidores e empresas (API e RLS do runtime)', async () => {
    const owner = await guest();
    const other = await guest('IOS');
    const sent = await submitted(owner, a.slug);
    const opportunity = await opportunityFor(a.web, sent.code);

    // Outro visitante: não lista, não lê, não cancela.
    const list = data(
      await as(other.accessToken).get('/api/v1/connect/requests').expect(200),
    );
    expect(list.items).toHaveLength(0);
    expect(
      code(
        await as(other.accessToken)
          .get(`/api/v1/connect/requests/${sent.id}`)
          .expect(404),
      ),
    ).toBe('CONNECT_REQUEST_NOT_FOUND');
    await as(other.accessToken)
      .post(
        `/api/v1/connect/requests/${sent.id}/cancel`,
        { expectedVersion: sent.version },
        `x-${randomUUID()}`,
      )
      .expect(404);

    // Outra empresa: caixa vazia, detalhe 404.
    const empty = data(
      await as(b.web).get('/api/v1/connect/company/opportunities').expect(200),
    );
    expect(
      empty.items.some((item: any) => item.request.code === sent.code),
    ).toBe(false);
    await as(b.web)
      .get(`/api/v1/connect/company/opportunities/${opportunity.id}`)
      .expect(404);
    // Membro sem permissão do Connect.
    const viewer = await memberFixture(admin, {
      organizationId: a.organizationId,
      businessUnitIds: [a.unitId],
      permissions: ['customers.read'],
      password: PASSWORD,
    });
    await as(await login(viewer.email, 'WEB'))
      .get('/api/v1/connect/company/opportunities')
      .expect(403);
    // Leitor sem `respond`: vê, não responde.
    const reader = await memberFixture(admin, {
      organizationId: a.organizationId,
      businessUnitIds: [a.unitId],
      permissions: ['connect.request.read'],
      password: PASSWORD,
    });
    const readerToken = await login(reader.email, 'WEB');
    await as(readerToken)
      .get(`/api/v1/connect/company/opportunities/${opportunity.id}`)
      .expect(200);
    await as(readerToken)
      .post(
        `/api/v1/connect/company/opportunities/${opportunity.id}/acknowledge`,
        { expectedVersion: opportunity.version },
        `a-${randomUUID()}`,
      )
      .expect(403);

    // RLS: o papel do runtime só vê o que o contexto permite.
    const count = (client: PoolClient, table: string) =>
      client
        .query(
          `SELECT count(*)::int AS n FROM ${table} WHERE request_id = $1`,
          [sent.id],
        )
        .then((r) => r.rows[0].n as number);
    const requests = (client: PoolClient) =>
      client
        .query(
          'SELECT count(*)::int AS n FROM connect_requests WHERE id = $1',
          [sent.id],
        )
        .then((r) => r.rows[0].n as number);
    await asRuntime({}, async (client) => {
      expect(await requests(client)).toBe(0);
      expect(await count(client, 'connect_request_recipients')).toBe(0);
    });
    await asRuntime(
      { 'app.actor_type': 'PARTY', 'app.party_id': other.party.id },
      async (client) => {
        expect(await requests(client)).toBe(0);
        expect(await count(client, 'connect_request_sites')).toBe(0);
        expect(await count(client, 'connect_request_events')).toBe(0);
      },
    );
    await asRuntime(
      { 'app.actor_type': 'PARTY', 'app.party_id': owner.party.id },
      async (client) => {
        expect(await requests(client)).toBe(1);
        expect(await count(client, 'connect_request_sites')).toBe(1);
        // Enviada: o dono não reabre nem altera o estado por SQL.
        const reopen = await client.query(
          `UPDATE connect_requests SET status = 'DRAFT' WHERE id = $1`,
          [sent.id],
        );
        expect(reopen.rowCount).toBe(0);
        // E não forja entrega.
        await expect(
          client.query(
            `INSERT INTO connect_request_recipients (id, request_id, party_id, organization_id, business_unit_id, profile_id, respond_by)
             SELECT app_uuid_v7(), id, party_id, $2, $3, target_profile_id, now() FROM connect_requests WHERE id = $1`,
            [sent.id, b.organizationId, b.unitId],
          ),
        ).rejects.toThrow();
      },
    );
    await asRuntime(
      {
        'app.actor_type': 'INTERNAL_USER',
        'app.organization_id': b.organizationId,
        'app.business_unit_ids': `{${b.unitId}}`,
      },
      async (client) => {
        expect(await requests(client)).toBe(0);
        expect(await count(client, 'connect_request_recipients')).toBe(0);
        expect(await count(client, 'connect_request_sites')).toBe(0);
      },
    );
    await asRuntime(
      {
        'app.actor_type': 'INTERNAL_USER',
        'app.organization_id': a.organizationId,
        'app.business_unit_ids': `{${a.unitId}}`,
      },
      async (client) => {
        expect(await requests(client)).toBe(1);
        expect(await count(client, 'connect_request_recipients')).toBe(1);
        // O local exato nunca é da empresa.
        expect(await count(client, 'connect_request_sites')).toBe(0);
        const party = await client.query(
          'SELECT count(*)::int AS n FROM parties WHERE id = $1',
          [owner.party.id],
        );
        expect(party.rows[0].n).toBe(0);
      },
    );
  });

  it('fotos: reprocessadas, privadas e só enquanto a oportunidade está ativa', async () => {
    const party = await guest();
    const draft = data(
      await as(party.accessToken)
        .post(
          '/api/v1/connect/requests',
          draftBody(a.slug),
          `c-${randomUUID()}`,
        )
        .expect(201),
    );
    const png = await sharp({
      create: { width: 64, height: 48, channels: 3, background: '#3366aa' },
    })
      .png()
      .toBuffer();
    const attached = data(
      await as(party.accessToken)
        .post(`/api/v1/connect/requests/${draft.id}/attachments`, {
          expectedVersion: draft.version,
          dataUri: `data:image/png;base64,${png.toString('base64')}`,
        })
        .expect(201),
    );
    expect(attached.attachments).toHaveLength(1);
    const photo = attached.attachments[0];
    expect(photo.mimeType).toBe('image/webp');
    // Tipo declarado que não bate com o conteúdo: recusado.
    const forged = await as(party.accessToken)
      .post(`/api/v1/connect/requests/${draft.id}/attachments`, {
        expectedVersion: attached.version,
        dataUri: `data:image/jpeg;base64,${png.toString('base64')}`,
      })
      .expect(400);
    expect(code(forged)).toBe('CONNECT_REQUEST_ATTACHMENT_INVALID');

    const content = await as(party.accessToken)
      .get(`/api/v1/connect/requests/${draft.id}/attachments/${photo.id}`)
      .expect(200);
    expect(content.headers['content-type']).toBe('image/webp');
    expect(content.headers['cache-control']).toBe('private, no-store');
    const stranger = await guest();
    await as(stranger.accessToken)
      .get(`/api/v1/connect/requests/${draft.id}/attachments/${photo.id}`)
      .expect(404);

    const sent = data(
      await as(party.accessToken)
        .post(
          `/api/v1/connect/requests/${draft.id}/submit`,
          { expectedVersion: attached.version },
          `s-${randomUUID()}`,
        )
        .expect(200),
    );
    // Depois de enviada, foto não muda.
    await as(party.accessToken)
      .delete(
        `/api/v1/connect/requests/${draft.id}/attachments/${photo.id}?expectedVersion=${sent.version}`,
      )
      .expect(409);
    const opportunity = await opportunityFor(a.web, sent.code);
    expect(opportunity.attachmentCount).toBe(1);
    const detail = data(
      await as(a.web)
        .get(`/api/v1/connect/company/opportunities/${opportunity.id}`)
        .expect(200),
    );
    expect(detail.attachments[0].contentPath).toBe(
      `/api/v1/connect/company/opportunities/${opportunity.id}/attachments/${photo.id}`,
    );
    await as(a.web).get(detail.attachments[0].contentPath).expect(200);
    await as(b.web)
      .get(
        `/api/v1/connect/company/opportunities/${opportunity.id}/attachments/${photo.id}`,
      )
      .expect(404);

    // Recusou: a empresa perde acesso à descrição e às fotos.
    const declined = data(
      await as(a.web)
        .post(
          `/api/v1/connect/company/opportunities/${opportunity.id}/decline`,
          { expectedVersion: detail.version, reason: 'NO_CAPACITY' },
          `d-${randomUUID()}`,
        )
        .expect(200),
    );
    expect(declined).toMatchObject({
      status: 'DECLINED',
      attachmentCount: 0,
      attachments: [],
      allowedActions: [],
      request: { description: null, approxLocation: null, status: 'CLOSED' },
    });
    await as(a.web).get(detail.attachments[0].contentPath).expect(404);
    const mine = data(
      await as(party.accessToken)
        .get(`/api/v1/connect/requests/${draft.id}`)
        .expect(200),
    );
    expect(mine).toMatchObject({
      status: 'CLOSED',
      closeReason: 'RECIPIENT_DECLINED',
      delivery: 'ENDED',
      allowedActions: [],
      recipients: [{ status: 'DECLINED', declineReason: 'NO_CAPACITY' }],
    });
    // O consumidor continua vendo a própria foto.
    await as(party.accessToken)
      .get(`/api/v1/connect/requests/${draft.id}/attachments/${photo.id}`)
      .expect(200);
  });

  it('ciência exige elegibilidade e versão; respostas são idempotentes', async () => {
    const party = await guest();
    const sent = await submitted(party, a.slug);
    const opportunity = await opportunityFor(a.web, sent.code);
    const viewed = data(
      await as(a.web)
        .get(`/api/v1/connect/company/opportunities/${opportunity.id}`)
        .expect(200),
    );
    expect(viewed.viewedAt).not.toBeNull();
    expect(viewed.history.map((h: any) => h.action)).toEqual([
      'DELIVERED',
      'VIEWED',
    ]);
    // Abrir de novo não duplica o evento.
    await as(a.web)
      .get(`/api/v1/connect/company/opportunities/${opportunity.id}`)
      .expect(200);

    await admin.organizationSubscription.updateMany({
      where: { organizationId: a.organizationId },
      data: { status: 'SUSPENDED' },
    });
    try {
      // Guard do plano (402) ou revalidação do serviço (403): nunca responde.
      const blocked = await as(a.web).post(
        `/api/v1/connect/company/opportunities/${opportunity.id}/acknowledge`,
        { expectedVersion: viewed.version },
        `a-${randomUUID()}`,
      );
      expect([402, 403]).toContain(blocked.status);
      expect(
        (
          await admin.connectRequestRecipient.findUniqueOrThrow({
            where: { id: opportunity.id },
          })
        ).status,
      ).toBe('DELIVERED');
      // Suspensa, também não recebe pedidos novos.
      const other = await guest();
      const hidden = await as(other.accessToken)
        .post(
          '/api/v1/connect/requests',
          draftBody(a.slug),
          `c-${randomUUID()}`,
        )
        .expect(403);
      expect(code(hidden)).toBe('CONNECT_PROFILE_UNAVAILABLE');
    } finally {
      await admin.organizationSubscription.updateMany({
        where: { organizationId: a.organizationId },
        data: { status: 'ACTIVE' },
      });
      await app.get(ConnectEligibilityWorker).tick();
    }

    const stale = await as(a.web)
      .post(
        `/api/v1/connect/company/opportunities/${opportunity.id}/acknowledge`,
        { expectedVersion: viewed.version + 7 },
        `a-${randomUUID()}`,
      )
      .expect(409);
    expect(code(stale)).toBe('CONNECT_REQUEST_VERSION_CONFLICT');
    const key = `a-${randomUUID()}`;
    const acknowledged = data(
      await as(a.mobile)
        .post(
          `/api/v1/connect/company/opportunities/${opportunity.id}/acknowledge`,
          { expectedVersion: viewed.version },
          key,
        )
        .expect(200),
    );
    expect(acknowledged).toMatchObject({
      status: 'ACKNOWLEDGED',
      allowedActions: ['DECLINE'],
    });
    const replay = data(
      await as(a.mobile)
        .post(
          `/api/v1/connect/company/opportunities/${opportunity.id}/acknowledge`,
          { expectedVersion: viewed.version },
          key,
        )
        .expect(200),
    );
    expect(replay.version).toBe(acknowledged.version);
    // Ciência de novo com outra chave: transição inválida.
    await as(a.web)
      .post(
        `/api/v1/connect/company/opportunities/${opportunity.id}/acknowledge`,
        { expectedVersion: acknowledged.version },
        `a-${randomUUID()}`,
      )
      .expect(409);
    const mine = data(
      await as(party.accessToken)
        .get(`/api/v1/connect/requests/${sent.id}`)
        .expect(200),
    );
    expect(mine.recipients[0].statusLabel).toBe('A empresa está analisando');
    expect(mine.status).toBe('SUBMITTED');
    // Filtros da caixa.
    const filtered = data(
      await as(a.web)
        .get('/api/v1/connect/company/opportunities?status=ACKNOWLEDGED')
        .expect(200),
    );
    expect(filtered.items.every((i: any) => i.status === 'ACKNOWLEDGED')).toBe(
      true,
    );
    expect(filtered.items.some((i: any) => i.id === opportunity.id)).toBe(true);
    const byService = data(
      await as(a.web)
        .get(
          '/api/v1/connect/company/opportunities?serviceCode=AC_INSTALLATION',
        )
        .expect(200),
    );
    expect(byService.items.some((i: any) => i.id === opportunity.id)).toBe(
      false,
    );
  });

  it('cancelamento pelo consumidor: idempotente, sem reabrir, avisa a empresa', async () => {
    const party = await guest();
    const sent = await submitted(party, a.slug);
    const key = `x-${randomUUID()}`;
    const cancelled = data(
      await as(party.accessToken)
        .post(
          `/api/v1/connect/requests/${sent.id}/cancel`,
          { expectedVersion: sent.version },
          key,
        )
        .expect(200),
    );
    expect(cancelled).toMatchObject({
      status: 'CANCELLED',
      closeReason: 'CONSUMER_CANCELLED',
      allowedActions: [],
      recipients: [{ status: 'CANCELLED' }],
    });
    const replay = data(
      await as(party.accessToken)
        .post(
          `/api/v1/connect/requests/${sent.id}/cancel`,
          { expectedVersion: sent.version },
          key,
        )
        .expect(200),
    );
    expect(replay.version).toBe(cancelled.version);
    expect(
      code(
        await as(party.accessToken)
          .post(
            `/api/v1/connect/requests/${sent.id}/cancel`,
            { expectedVersion: cancelled.version },
            `x-${randomUUID()}`,
          )
          .expect(409),
      ),
    ).toBe('CONNECT_REQUEST_TRANSITION_INVALID');
    expect(
      await admin.connectRequestEvent.count({
        where: { requestId: sent.id, action: 'CANCELLED' },
      }),
    ).toBe(2); // um da solicitação, um do destinatário — nenhum repetido
    expect(
      await admin.connectRequestEvent.count({
        where: { requestId: sent.id, action: 'CANCELLED', recipientId: null },
      }),
    ).toBe(1);
    const opportunity = await opportunityFor(a.web, sent.code);
    expect(opportunity).toMatchObject({
      status: 'CANCELLED',
      allowedActions: [],
      request: { description: null },
    });
    await as(a.web)
      .post(
        `/api/v1/connect/company/opportunities/${opportunity.id}/acknowledge`,
        { expectedVersion: opportunity.version },
        `a-${randomUUID()}`,
      )
      .expect(409);

    await app.get(ConnectRequestWorker).tick();
    const notices = await admin.notification.findMany({
      where: {
        organizationId: a.organizationId,
        type: 'CONNECT_REQUEST_CANCELLED',
      },
    });
    // Um aviso por pessoa (proprietário e leitor), nunca repetido.
    const cancelNotices = notices.filter(
      (n) => (n.payload as any)?.code === sent.code,
    );
    expect(cancelNotices.length).toBeGreaterThanOrEqual(1);
    expect(new Set(cancelNotices.map((n) => n.recipientUserId)).size).toBe(
      cancelNotices.length,
    );

    // Banco recusa reabrir mesmo com privilégio de dono da tabela.
    await expect(
      admin.$executeRaw`UPDATE connect_requests SET status = 'SUBMITTED' WHERE id = ${sent.id}::uuid`,
    ).rejects.toThrow();
  });

  it('limites por visitante e regional só como rascunho (desligado até o CN-07)', async () => {
    const party = await guest();
    const regional = {
      mode: 'REGIONAL',
      serviceCode: 'AC_CLEANING',
      description: DESCRIPTION,
      details: { propertyType: 'RESIDENTIAL', urgency: 'FLEXIBLE' },
      localityLabel: 'Recife',
      site: { ...HOME, source: 'MAP_PIN' },
    };
    const draft = data(
      await as(party.accessToken)
        .post('/api/v1/connect/requests', regional, `c-${randomUUID()}`)
        .expect(201),
    );
    expect(draft).toMatchObject({
      mode: 'REGIONAL',
      target: null,
      delivery: 'NOT_SENT',
      allowedActions: ['EDIT', 'CANCEL'],
    });
    const blocked = await as(party.accessToken)
      .post(
        `/api/v1/connect/requests/${draft.id}/submit`,
        { expectedVersion: draft.version },
        `s-${randomUUID()}`,
      )
      .expect(403);
    expect(code(blocked)).toBe('CONNECT_REGIONAL_UNAVAILABLE');
    expect(
      await admin.connectRequestRecipient.count({
        where: { requestId: draft.id },
      }),
    ).toBe(0);

    for (let i = 0; i < 4; i += 1)
      await as(party.accessToken)
        .post('/api/v1/connect/requests', regional, `c-${randomUUID()}`)
        .expect(201);
    const limited = await as(party.accessToken)
      .post('/api/v1/connect/requests', regional, `c-${randomUUID()}`)
      .expect(429);
    expect(code(limited)).toBe('CONNECT_REQUEST_LIMIT_REACHED');
    expect(limited.headers['retry-after']).toBe('3600');
    expect((limited.body as Body).error!.details).toEqual({
      retryAfterSeconds: 3600,
    });
  });

  it('conversão em conta preserva as solicitações (inclusive de outro aparelho)', async () => {
    const email = `cn03.merge.${randomUUID().slice(0, 8)}@orbit.local`;
    const first = await guest();
    const mine = await submitted(first, a.slug);
    const attached = await account(first, email);
    expect(attached.outcome).toBe('ATTACHED');
    const list = data(
      await as(attached.accessToken)
        .get('/api/v1/connect/requests')
        .expect(200),
    );
    expect(list.items.map((i: any) => i.id)).toEqual([mine.id]);

    // Outro aparelho, visitante com rascunho e envio, confirma o mesmo e-mail.
    const second = await guest('IOS');
    const sharedKey = `c-${randomUUID()}`;
    const draft = data(
      await as(second.accessToken)
        .post(
          '/api/v1/connect/requests',
          {
            ...draftBody(a.slug),
            serviceCode: 'AC_INSTALLATION',
            details: { propertyType: 'RESIDENTIAL', urgency: 'FLEXIBLE' },
          },
          sharedKey,
        )
        .expect(201),
    );
    const merged = await account(second, email);
    expect(merged).toMatchObject({
      outcome: 'MERGED',
      partyId: first.party.id,
    });
    await as(second.accessToken).get('/api/v1/connect/requests').expect(401);
    const after = data(
      await as(merged.accessToken).get('/api/v1/connect/requests').expect(200),
    );
    expect(after.items.map((i: any) => i.id).sort()).toEqual(
      [mine.id, draft.id].sort(),
    );
    const moved = data(
      await as(merged.accessToken)
        .get(`/api/v1/connect/requests/${draft.id}`)
        .expect(200),
    );
    expect(moved.history.map((h: any) => h.action)).toContain(
      'OWNERSHIP_MERGED',
    );
    expect(moved.site).not.toBeNull();
    expect(
      await admin.connectRequest.count({ where: { partyId: second.party.id } }),
    ).toBe(0);
    expect(
      await admin.connectRequestSite.count({
        where: { partyId: second.party.id },
      }),
    ).toBe(0);
    // A empresa continua com a mesma oportunidade (sem saber da conta).
    const opportunity = await opportunityFor(a.web, mine.code);
    expect(opportunity.status).toBe('DELIVERED');
    // A conta segue editando o rascunho herdado.
    await as(merged.accessToken)
      .patch(`/api/v1/connect/requests/${draft.id}`, {
        serviceCode: 'AC_INSTALLATION',
        description: DESCRIPTION,
        expectedVersion: moved.version,
      })
      .expect(200);
  });

  it('prazos: sem resposta encerra; rascunho abandonado expira', async () => {
    const party = await guest();
    // Rascunho antes do envio: com um pedido aberto, outro para a mesma
    // empresa seria duplicata.
    const draft = data(
      await as(party.accessToken)
        .post(
          '/api/v1/connect/requests',
          { ...draftBody(a.slug), serviceCode: 'AC_INSTALLATION', details: {} },
          `c-${randomUUID()}`,
        )
        .expect(201),
    );
    const sent = await submitted(party, a.slug);
    await admin.$executeRaw`ALTER TABLE connect_request_recipients DISABLE TRIGGER USER`;
    try {
      await admin.$executeRaw`UPDATE connect_request_recipients SET respond_by = now() - interval '1 minute' WHERE request_id = ${sent.id}::uuid`;
    } finally {
      await admin.$executeRaw`ALTER TABLE connect_request_recipients ENABLE TRIGGER USER`;
    }
    await admin.$executeRaw`UPDATE connect_requests SET updated_at = now() - interval '31 days' WHERE id = ${draft.id}::uuid`;
    await app.get(ConnectRequestWorker).tick();
    const closed = data(
      await as(party.accessToken)
        .get(`/api/v1/connect/requests/${sent.id}`)
        .expect(200),
    );
    expect(closed).toMatchObject({
      status: 'CLOSED',
      closeReason: 'NO_RESPONSE',
      recipients: [{ status: 'EXPIRED' }],
    });
    const abandoned = data(
      await as(party.accessToken)
        .get(`/api/v1/connect/requests/${draft.id}`)
        .expect(200),
    );
    expect(abandoned).toMatchObject({
      status: 'EXPIRED',
      closeReason: 'DRAFT_ABANDONED',
    });
    const opportunity = await opportunityFor(a.web, sent.code);
    expect(opportunity).toMatchObject({
      status: 'EXPIRED',
      allowedActions: [],
    });
  });

  it('apagar os dados do consumidor cancela o que está aberto e redige o conteúdo', async () => {
    const email = `cn03.erase.${randomUUID().slice(0, 8)}@orbit.local`;
    const party = await guest();
    const sent = await submitted(party, a.slug);
    const done = await account(party, email);
    await as(done.accessToken).delete('/api/v1/party/me').expect(204);
    const row = await admin.connectRequest.findUniqueOrThrow({
      where: { id: sent.id },
    });
    expect(row).toMatchObject({
      status: 'CANCELLED',
      closeReason: 'PARTY_ERASED',
      description: '',
      localityLabel: null,
    });
    expect(
      await admin.connectRequestSite.count({ where: { requestId: sent.id } }),
    ).toBe(0);
    const opportunity = await opportunityFor(a.web, sent.code);
    expect(opportunity).toMatchObject({
      status: 'CANCELLED',
      request: { description: null, localityLabel: null },
    });
    expect(JSON.stringify(opportunity)).not.toContain(DESCRIPTION);
  });
});
