/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- corpos de resposta dinâmicos */
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import { LEGAL_DOCUMENT_VERSION } from '../src/contracts/modules/legal/legal.read-models';
import { ConnectEligibilityWorker } from '../src/modules/connect/connect-eligibility.worker';
import { ConnectProposalService } from '../src/modules/connect/connect-proposal.service';
import {
  MOBILE_PUSH_PROVIDER,
  type MobilePushDeliveryProvider,
  type MobilePushResult,
} from '../src/modules/notifications/mobile-push.provider';
import {
  PARTY_CODE_DELIVERY,
  type PartyCodeDelivery,
} from '../src/modules/party/party.types';
import { REGISTRATION_LEGAL_ACCEPTANCE } from './helpers/legal-acceptance';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';
import { paidSubscriptionFixture } from './support/paid-subscription-fixture';
import { registerVerifiedOwner } from './support/verified-owner-fixture';

jest.setTimeout(240000);

const PASSWORD = 'Orbit#Connect@2026';
const BASE = { latitude: -8.063149, longitude: -34.871139 };
const HOME = { latitude: -8.047562, longitude: -34.876964 };
const DESCRIPTION =
  'Split de 12 mil BTU parou de gelar na sala; queria limpeza e revisão completa.';

class SilentPush implements MobilePushDeliveryProvider {
  readonly name = 'silent';
  send(): Promise<MobilePushResult> {
    return Promise.resolve({
      kind: 'ACCEPTED_BY_PROVIDER',
      providerMessageId: 'm',
    });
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
  slug: string;
  profileId: string;
}

interface Guest {
  accessToken: string;
  refreshToken: string;
  party: { id: string };
}

type Body = { data: any; error?: { code: string; details?: any } };

const day = 86_400_000;
const isoIn = (ms: number) => new Date(Date.now() + ms).toISOString();
const dateIn = (ms: number) => isoIn(ms).slice(0, 10);

/**
 * Proposta de referência. Totais esperados (calculados no servidor):
 * 250,00 + round(1,5 × 10,05 = 15,075) = 15,08 → subtotal 265,08;
 * desconto 15,08 → 250,00; taxa 35,00 → total 285,00.
 */
const CONTENT = (over: object = {}) => ({
  kind: 'SERVICE_QUOTE',
  title: 'Higienização completa do split',
  summary: 'Limpeza com bomba de alta pressão e revisão elétrica.',
  items: [
    {
      kind: 'SERVICE',
      description: 'Higienização split 12 mil BTU',
      unit: 'UN',
      quantity: '1',
      unitPrice: '250.00',
    },
    {
      kind: 'MATERIAL',
      description: 'Bactericida',
      unit: 'L',
      quantity: '1.5',
      unitPrice: '10.05',
    },
    {
      kind: 'FEE',
      description: 'Deslocamento',
      unit: 'UN',
      quantity: '1',
      unitPrice: '35.00',
    },
  ],
  discount: '15.08',
  discountReason: 'Primeiro atendimento',
  paymentTerms: '50% na aprovação e 50% na conclusão',
  paymentMethods: ['PIX', 'CREDIT_CARD'],
  maxInstallments: 3,
  validUntil: isoIn(7 * day),
  earliestStartDate: dateIn(2 * day),
  availabilityNote: 'Manhãs de segunda a sexta',
  estimatedDuration: '2 horas',
  warrantyDays: 90,
  warrantyTerms: 'Garantia do serviço executado.',
  materialsIncluded: true,
  materialsNote: 'Produtos de limpeza inclusos.',
  notes: 'Levar acesso à condensadora.',
  limitations: 'Não inclui troca de peças.',
  ...over,
});

const CONTACT = (over: object = {}) => ({
  confirmed: true,
  shareContact: true,
  fullName: 'Marina Souza',
  phone: '+55 81 99999-0000',
  address: {
    street: 'Rua dos Navegantes',
    number: '1200',
    complement: 'Apto 802',
    district: 'Boa Viagem',
    city: 'Recife',
    state: 'PE',
    postalCode: '51021-010',
  },
  ...over,
});

describe('CN-05 — propostas, negociação e contratação (e2e)', () => {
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
    put: (path: string, body: object) =>
      http().put(path).set('authorization', `Bearer ${token}`).send(body),
    delete: (path: string) =>
      http().delete(path).set('authorization', `Bearer ${token}`),
  });
  const data = (response: request.Response) => (response.body as Body).data;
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
  const tenantContext = (t: Tenant) => ({
    'app.actor_type': 'INTERNAL_USER',
    'app.organization_id': t.organizationId,
    'app.business_unit_ids': `{${t.unitId}}`,
  });

  async function login(email: string, client: 'WEB' | 'MOBILE' = 'WEB') {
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

  async function tenant(label: string): Promise<Tenant> {
    const email = `cn05.${label}.${randomUUID()}@orbit.local`;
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
    const web = await login(email);
    const mobile = await login(email, 'MOBILE');
    let profile = data(
      await as(web).post('/api/v1/connect/company/profile').expect(200),
    );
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
          `cn05-publish-${randomUUID()}`,
        )
        .expect(status(200)),
    );
    return {
      email,
      organizationId,
      unitId: unit.id,
      web,
      slug: profile.slug,
      profileId: profile.id,
    };
  }

  async function submitted(party: Guest, slug: string) {
    const draft = data(
      await as(party.accessToken)
        .post(
          '/api/v1/connect/requests',
          {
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
          },
          `c-${randomUUID()}`,
        )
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

  const CO = '/api/v1/connect/company';
  const PP = '/api/v1/connect/proposals';

  /** Rascunho da empresa para a oportunidade (conteúdo padrão). */
  async function draft(company: Tenant, opportunityId: string, over = {}) {
    return data(
      await as(company.web)
        .post(`${CO}/opportunities/${opportunityId}/proposals`, {
          content: CONTENT(over),
        })
        .expect(status(201)),
    );
  }

  async function sent(company: Tenant, opportunityId: string, over = {}) {
    const created = await draft(company, opportunityId, over);
    return data(
      await as(company.web)
        .post(`${CO}/proposals/${created.id}/send`)
        .expect(status(200)),
    );
  }

  /** Vence a validade (a política exige 24 h; o guard impede pela API). */
  async function backdate(id: string) {
    await admin.$transaction([
      admin.$executeRawUnsafe(
        'ALTER TABLE connect_proposals DISABLE TRIGGER connect_proposals_guard',
      ),
      admin.$executeRawUnsafe(
        `UPDATE connect_proposals SET valid_until = now() - interval '1 minute' WHERE id = '${id}'`,
      ),
      admin.$executeRawUnsafe(
        'ALTER TABLE connect_proposals ENABLE TRIGGER connect_proposals_guard',
      ),
    ]);
  }

  /** Solicitação enviada para `a` e a oportunidade correspondente. */
  async function opened(party: Guest, company = a) {
    const req = await submitted(party, company.slug);
    const opportunity = await opportunityFor(company.web, req.code);
    return { req, opportunity };
  }

  async function accountParty(label: string) {
    const party = await guest();
    const email = `cn05.${label}.${randomUUID().slice(0, 8)}@orbit.local`;
    const done = await account(party, email);
    return {
      ...party,
      accessToken: done.accessToken as string,
      email,
    };
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PARTY_CODE_DELIVERY)
      .useValue(delivery)
      .overrideProvider(MOBILE_PUSH_PROVIDER)
      .useValue(new SilentPush())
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
      throw new Error('APP_DATABASE_URL is required for CN-05 RLS E2E');
    runtime = new Pool({ connectionString: process.env.APP_DATABASE_URL });
    a = await tenant('a');
    b = await tenant('b');
  }, 240000);

  afterAll(async () => {
    await runtime?.end();
    await app?.close();
    await disconnectAdminPrisma();
  });

  it('visitante recebe, negocia e contrata; a conta só é exigida no aceite', async () => {
    const party = await guest();
    const { req, opportunity } = await opened(party);

    // Rascunho: totais e arredondamento no servidor; invisível ao consumidor.
    const v1Draft = await draft(a, opportunity.id);
    expect(v1Draft).toMatchObject({
      version: 1,
      status: 'DRAFT',
      currency: 'BRL',
      totals: {
        subtotal: '265.08',
        discount: '15.08',
        feesTotal: '35.00',
        total: '285.00',
      },
      source: 'HUMAN',
      policyVersion: 'connect.pricing-policy.v1',
    });
    expect(v1Draft.items[1]).toMatchObject({
      quantity: '1.500',
      unitPrice: '10.05',
      total: '15.08',
    });
    expect(v1Draft.sendIssues).toEqual([]);
    expect(
      data(await as(party.accessToken).get(PP).expect(200)).items,
    ).toHaveLength(0);
    // Pedir outro rascunho devolve o mesmo (um rascunho por oportunidade).
    expect(
      data(
        await as(a.web)
          .post(`${CO}/opportunities/${opportunity.id}/proposals`, {})
          .expect(201),
      ).id,
    ).toBe(v1Draft.id);

    const v1 = data(
      await as(a.web)
        .post(`${CO}/proposals/${v1Draft.id}/send`)
        .expect(status(200)),
    );
    expect(v1).toMatchObject({ status: 'SENT', current: true });
    expect(v1.contentHash).toMatch(/^[a-f0-9]{64}$/);
    // Reenvio não duplica.
    await as(a.web).post(`${CO}/proposals/${v1Draft.id}/send`).expect(200);
    // Enviada é imutável.
    const locked = await as(a.web)
      .patch(`${CO}/proposals/${v1.id}`, {
        expectedRowVersion: v1.rowVersion,
        content: CONTENT({ title: 'Outro título' }),
      })
      .expect(409);
    expect(code(locked)).toBe('CONNECT_PROPOSAL_NOT_EDITABLE');
    // A primeira proposta registra a ciência da oportunidade.
    expect(
      (
        await admin.connectRequestRecipient.findUniqueOrThrow({
          where: { id: opportunity.id },
        })
      ).status,
    ).toBe('ACKNOWLEDGED');

    // Consumidor (visitante): lista, abre (visualizada), pede ajuste.
    const listed = data(await as(party.accessToken).get(PP).expect(200));
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({
      id: v1.id,
      acceptable: true,
      companyLabel: expect.any(String),
    });
    const opened1 = data(
      await as(party.accessToken).get(`${PP}/${v1.id}`).expect(200),
    );
    expect(opened1.status).toBe('VIEWED');
    expect(opened1.events.map((e: any) => e.action)).toEqual(
      expect.arrayContaining(['SENT', 'VIEWED']),
    );
    // O histórico do rascunho é da empresa.
    expect(opened1.events.map((e: any) => e.action)).not.toContain('CREATED');
    const adjusted = data(
      await as(party.accessToken)
        .post(
          `${PP}/${v1.id}/adjustments`,
          { body: 'Consegue incluir a limpeza da condensadora?' },
          `adj-${randomUUID()}`,
        )
        .expect(status(200)),
    );
    expect(adjusted.adjustmentRequestedAt).not.toBeNull();
    const conversation = await admin.connectConversation.findFirstOrThrow({
      where: { recipientId: opportunity.id },
    });
    const messages = await admin.connectMessage.findMany({
      where: { conversationId: conversation.id },
      orderBy: { seq: 'asc' },
    });
    expect(
      messages.filter((m) => m.kind === 'SYSTEM').map((m) => m.systemCode),
    ).toEqual(expect.arrayContaining(['PROPOSAL_SENT']));
    expect(
      messages.find((m) => m.senderSide === 'PARTY' && m.proposalId === v1.id)
        ?.body,
    ).toContain('Consegue incluir a limpeza');

    // Empresa emite a versão 2 a partir da 1; a 1 vira substituída.
    const v2Draft = data(
      await as(a.web)
        .post(`${CO}/opportunities/${opportunity.id}/proposals`, {
          fromLatest: true,
        })
        .expect(201),
    );
    expect(v2Draft).toMatchObject({ version: 2, status: 'DRAFT' });
    expect(v2Draft.sendIssues.map((i: any) => i.field)).toContain('validUntil');
    const items = [
      ...CONTENT().items,
      {
        kind: 'LABOR',
        description: 'Limpeza da condensadora',
        unit: 'UN',
        quantity: '1',
        unitPrice: '80.00',
      },
    ];
    const v2Saved = data(
      await as(a.web)
        .patch(`${CO}/proposals/${v2Draft.id}`, {
          expectedRowVersion: v2Draft.rowVersion,
          content: CONTENT({ items }),
        })
        .expect(status(200)),
    );
    expect(v2Saved.totals.total).toBe('365.00');
    // Edição concorrente com versão de linha antiga é recusada.
    const stale = await as(a.web)
      .patch(`${CO}/proposals/${v2Draft.id}`, {
        expectedRowVersion: v2Draft.rowVersion,
        content: CONTENT(),
      })
      .expect(409);
    expect(code(stale)).toBe('CONNECT_PROPOSAL_STALE');
    const v2 = data(
      await as(a.web).post(`${CO}/proposals/${v2Draft.id}/send`).expect(200),
    );
    const history = data(
      await as(party.accessToken).get(`${PP}?requestId=${req.id}`).expect(200),
    ).items;
    expect(history.map((p: any) => [p.version, p.status, p.current])).toEqual([
      [2, 'SENT', true],
      [1, 'SUPERSEDED', false],
    ]);

    // Aceitar exige conta.
    const guestAccept = await as(party.accessToken)
      .post(
        `${PP}/${v2.id}/accept`,
        { contentHash: v2.contentHash, ...CONTACT() },
        `acc-${randomUUID()}`,
      )
      .expect(403);
    expect(code(guestAccept)).toBe('CONNECT_ACCOUNT_REQUIRED');

    // Conversão Party preserva pedidos, propostas e conversa.
    const email = `cn05.buyer.${randomUUID().slice(0, 8)}@orbit.local`;
    const done = await account(party, email);
    expect(done.outcome).toBe('ATTACHED');
    const token = done.accessToken as string;
    expect(
      data(await as(token).get(`${PP}?requestId=${req.id}`).expect(200)).items,
    ).toHaveLength(2);

    // Versão substituída não é aceita; hash diferente do visto também não.
    const superseded = await as(token)
      .post(
        `${PP}/${v1.id}/accept`,
        { contentHash: v1.contentHash, ...CONTACT() },
        `acc-${randomUUID()}`,
      )
      .expect(409);
    expect(code(superseded)).toBe('CONNECT_PROPOSAL_SUPERSEDED');
    const wrongHash = await as(token)
      .post(
        `${PP}/${v2.id}/accept`,
        { contentHash: v1.contentHash, ...CONTACT() },
        `acc-${randomUUID()}`,
      )
      .expect(409);
    expect(code(wrongHash)).toBe('CONNECT_PROPOSAL_STALE');
    const unconfirmed = await as(token)
      .post(
        `${PP}/${v2.id}/accept`,
        { contentHash: v2.contentHash, ...CONTACT({ confirmed: false }) },
        `acc-${randomUUID()}`,
      )
      .expect(400);
    expect(code(unconfirmed)).toBe('CONNECT_CONTACT_INVALID');

    // Antes do aceite, a empresa não vê contato nenhum.
    expect(
      data(await as(a.web).get(`${CO}/contracts`).expect(200)).items.filter(
        (c: any) => c.requestId === req.id,
      ),
    ).toHaveLength(0);

    const key = `acc-${randomUUID()}`;
    const accepted = data(
      await as(token)
        .post(
          `${PP}/${v2.id}/accept`,
          { contentHash: v2.contentHash, ...CONTACT() },
          key,
        )
        .expect(status(200)),
    );
    expect(accepted).toMatchObject({
      replayed: false,
      contract: {
        status: 'ACTIVE',
        stage: 'CONTRACTED',
        total: '365.00',
        proposalVersion: 2,
      },
    });
    const again = data(
      await as(token)
        .post(
          `${PP}/${v2.id}/accept`,
          { contentHash: v2.contentHash, ...CONTACT() },
          key,
        )
        .expect(200),
    );
    expect(again).toMatchObject({
      replayed: true,
      contract: { id: accepted.contract.id },
    });

    // Empresa contratada vê o contato exato e o endereço.
    const companyContract = data(
      await as(a.web)
        .get(`${CO}/contracts/${accepted.contract.id}`)
        .expect(200),
    );
    expect(companyContract.contact).toMatchObject({
      fullName: 'Marina Souza',
      email,
      phone: '+5581999990000',
      address: { street: 'Rua dos Navegantes', postalCode: '51021010' },
    });
    expect(companyContract.events.map((e: any) => e.action)).toContain(
      'ACCEPTED',
    );

    // Solicitação contratada não é cancelada nem recusada pelo fluxo antigo.
    const detail = data(
      await as(token).get(`/api/v1/connect/requests/${req.id}`).expect(200),
    );
    // As ações oferecidas já refletem a contratação.
    expect(detail.allowedActions).not.toContain('CANCEL');
    expect(detail.contracted).toBe(true);
    expect(detail.statusLabel).toBe('Contratada');
    const cancel = await as(token)
      .post(
        `/api/v1/connect/requests/${req.id}/cancel`,
        { expectedVersion: detail.version },
        `x-${randomUUID()}`,
      )
      .expect(409);
    expect(code(cancel)).toBe('CONNECT_OPPORTUNITY_CONTRACTED');
    const opp = data(
      await as(a.web).get(`${CO}/opportunities/${opportunity.id}`).expect(200),
    );
    expect(opp.allowedActions).toEqual([]);
    const decline = await as(a.web)
      .post(
        `${CO}/opportunities/${opportunity.id}/decline`,
        { expectedVersion: opp.version, reason: 'NO_CAPACITY' },
        `d-${randomUUID()}`,
      )
      .expect(409);
    expect(code(decline)).toBe('CONNECT_OPPORTUNITY_CONTRACTED');

    // Acompanhamento: agendamento aparece para o consumidor.
    const scheduled = data(
      await as(a.web)
        .post(`${CO}/contracts/${accepted.contract.id}/stage`, {
          action: 'SCHEDULE',
          scheduledFor: isoIn(3 * day),
        })
        .expect(status(200)),
    );
    expect(scheduled.stage).toBe('SCHEDULED');
    const mine = data(
      await as(token)
        .get(`/api/v1/connect/contracts/${accepted.contract.id}`)
        .expect(200),
    );
    expect(mine).toMatchObject({ stage: 'SCHEDULED', stageLabel: 'Agendado' });
    expect(
      await admin.connectMessage.count({
        where: {
          conversationId: conversation.id,
          systemCode: { in: ['PROPOSAL_ACCEPTED', 'CONTRACT_SCHEDULED'] },
        },
      }),
    ).toBe(2);
  });

  it('aceite concorrente: uma única contratação por solicitação', async () => {
    const party = await accountParty('race');
    const { req, opportunity } = await opened(party);
    const proposal = await sent(a, opportunity.id);
    const attempts = await Promise.all(
      [1, 2, 3].map((n) =>
        as(party.accessToken).post(
          `${PP}/${proposal.id}/accept`,
          { contentHash: proposal.contentHash, ...CONTACT() },
          `race-${n}-${randomUUID()}`,
        ),
      ),
    );
    const statuses = attempts.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409]);
    expect(
      attempts
        .filter((r) => r.status === 409)
        .map((r) => code(r))
        .every((c) => c === 'CONNECT_OPPORTUNITY_CONTRACTED'),
    ).toBe(true);
    expect(
      await admin.connectContract.count({ where: { requestId: req.id } }),
    ).toBe(1);
  });

  it('expirada, retirada e empresa inelegível não são aceitas', async () => {
    // Uma solicitação aberta por empresa e consumidor (CN-03): um consumidor
    // por cenário.
    const party = await accountParty('withdrawn');

    // Retirada.
    const one = await opened(party);
    const withdrawn = await sent(a, one.opportunity.id);
    expect(
      data(
        await as(a.web)
          .post(`${CO}/proposals/${withdrawn.id}/withdraw`, {
            reason: 'Agenda cheia',
          })
          .expect(200),
      ).status,
    ).toBe('WITHDRAWN');
    const refused = await as(party.accessToken)
      .post(
        `${PP}/${withdrawn.id}/accept`,
        { contentHash: withdrawn.contentHash, ...CONTACT() },
        `w-${randomUUID()}`,
      )
      .expect(409);
    expect(code(refused)).toBe('CONNECT_PROPOSAL_WITHDRAWN');

    // Expirada: validade vencida (ajustada no banco; a política exige 24 h).
    const late1 = await accountParty('expired');
    const two = await opened(late1);
    const expiring = await sent(a, two.opportunity.id);
    await backdate(expiring.id);
    expect(
      data(await as(late1.accessToken).get(`${PP}/${expiring.id}`).expect(200)),
    ).toMatchObject({ status: 'EXPIRED', acceptable: false });
    const late = await as(late1.accessToken)
      .post(
        `${PP}/${expiring.id}/accept`,
        { contentHash: expiring.contentHash, ...CONTACT() },
        `e-${randomUUID()}`,
      )
      .expect(409);
    expect(code(late)).toBe('CONNECT_PROPOSAL_EXPIRED');
    // A expiração descoberta no aceite fica gravada (a recusa sai após o commit).
    expect(
      (
        await admin.connectProposal.findUniqueOrThrow({
          where: { id: expiring.id },
        })
      ).status,
    ).toBe('EXPIRED');
    expect(
      await admin.connectMessage.count({
        where: { proposalId: expiring.id, systemCode: 'PROPOSAL_EXPIRED' },
      }),
    ).toBe(1);
    // E a rotina expira as vencidas que ninguém tentou aceitar.
    const idle = await sent(a, (await opened(await guest())).opportunity.id);
    await backdate(idle.id);
    expect(
      await app.get(ConnectProposalService).expireDue(50),
    ).toBeGreaterThanOrEqual(1);
    expect(
      (
        await admin.connectProposal.findUniqueOrThrow({
          where: { id: idle.id },
        })
      ).status,
    ).toBe('EXPIRED');

    // Empresa inelegível: não envia e não recebe contratação.
    const buyer = await accountParty('ineligible');
    const three = await opened(buyer);
    const live = await sent(a, three.opportunity.id);
    const pending = await draft(
      a,
      (await opened(await guest())).opportunity.id,
    );
    await admin.organizationSubscription.updateMany({
      where: { organizationId: a.organizationId },
      data: { status: 'SUSPENDED' },
    });
    try {
      const blocked = await as(buyer.accessToken)
        .post(
          `${PP}/${live.id}/accept`,
          { contentHash: live.contentHash, ...CONTACT() },
          `i-${randomUUID()}`,
        )
        .expect(409);
      expect(code(blocked)).toBe('CONNECT_COMPANY_INELIGIBLE');
      const notSent = await as(a.web).post(
        `${CO}/proposals/${pending.id}/send`,
      );
      expect([402, 403]).toContain(notSent.status);
    } finally {
      await admin.organizationSubscription.updateMany({
        where: { organizationId: a.organizationId },
        data: { status: 'ACTIVE' },
      });
      await app.get(ConnectEligibilityWorker).tick();
    }
    expect(
      await admin.connectContract.count({ where: { proposalId: live.id } }),
    ).toBe(0);
  });

  it('múltiplas empresas: cada uma vê só a própria proposta; ninguém vê o preço do concorrente', async () => {
    const party = await accountParty('multi');
    const { req, opportunity } = await opened(party);
    // Segunda destinatária (o que a distribuição regional do CN-07 fará).
    const ids = await admin.$queryRawUnsafe<{ id: string }[]>(
      'SELECT app_uuid_v7()::text AS id',
    );
    const second = ids[0]!.id;
    await admin.$executeRawUnsafe(
      `INSERT INTO connect_request_recipients (id, request_id, party_id, organization_id, business_unit_id, profile_id, respond_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, now() + interval '2 days')`,
      second,
      req.id,
      party.party.id,
      b.organizationId,
      b.unitId,
      b.profileId,
    );
    const fromA = await sent(a, opportunity.id);
    const fromB = await sent(b, second, {
      items: [
        {
          kind: 'SERVICE',
          description: 'Higienização',
          quantity: '1',
          unitPrice: '199.90',
        },
      ],
      discount: null,
      discountReason: null,
    });
    expect(fromB.totals.total).toBe('199.90');

    // A empresa A não lê a proposta da B (nem por id, nem por SQL).
    expect(
      code(await as(a.web).get(`${CO}/proposals/${fromB.id}`).expect(404)),
    ).toBe('CONNECT_PROPOSAL_NOT_FOUND');
    await asRuntime(tenantContext(a), async (client) => {
      const rows = await client.query(
        'SELECT id, total FROM connect_proposals WHERE request_id = $1',
        [req.id],
      );
      expect(rows.rows.map((r) => r.id)).toEqual([fromA.id]);
      const items = await client.query(
        'SELECT count(*)::int AS n FROM connect_proposal_items WHERE proposal_id = $1',
        [fromB.id],
      );
      expect(items.rows[0].n).toBe(0);
    });
    const context = data(
      await as(b.web)
        .get(`${CO}/opportunities/${second}/commercial-context`)
        .expect(200),
    );
    expect(context.history.map((h: any) => h.total)).toEqual(['199.90']);
    expect(JSON.stringify(context)).not.toContain('Marina');

    // O consumidor compara as duas.
    expect(
      data(await as(party.accessToken).get(`${PP}?requestId=${req.id}`))
        .items.map((p: any) => p.totals.total)
        .sort(),
    ).toEqual(['199.90', '285.00']);

    const accepted = data(
      await as(party.accessToken)
        .post(
          `${PP}/${fromB.id}/accept`,
          { contentHash: fromB.contentHash, ...CONTACT() },
          `m-${randomUUID()}`,
        )
        .expect(status(200)),
    );
    // A perde sem saber preço nem empresa escolhida; não recebe contato.
    const lost = data(
      await as(a.web).get(`${CO}/proposals/${fromA.id}`).expect(200),
    );
    expect(lost).toMatchObject({
      status: 'DECLINED',
      declineReason: 'ANOTHER_PROPOSAL_ACCEPTED',
    });
    expect(JSON.stringify(lost)).not.toContain('199.90');
    await asRuntime(tenantContext(a), async (client) => {
      expect(
        (
          await client.query(
            'SELECT count(*)::int AS n FROM connect_contracts WHERE request_id = $1',
            [req.id],
          )
        ).rows[0].n,
      ).toBe(0);
      expect(
        (
          await client.query(
            'SELECT count(*)::int AS n FROM connect_contract_contacts WHERE contract_id = $1',
            [accepted.contract.id],
          )
        ).rows[0].n,
      ).toBe(0);
    });
    await asRuntime(tenantContext(b), async (client) => {
      expect(
        (
          await client.query(
            'SELECT full_name FROM connect_contract_contacts WHERE contract_id = $1',
            [accepted.contract.id],
          )
        ).rows[0].full_name,
      ).toBe('Marina Souza');
    });
    expect(
      await admin.connectMessage.count({
        where: { proposalId: fromA.id, systemCode: 'PROPOSAL_NOT_SELECTED' },
      }),
    ).toBe(1);
  });

  it('dados protegidos: rascunho, outra empresa e outro consumidor não enxergam', async () => {
    const party = await guest();
    const other = await guest('IOS');
    const { opportunity } = await opened(party);
    const pending = await draft(a, opportunity.id);
    // Outro tenant não acha a oportunidade nem a proposta.
    expect(
      (await as(b.web).get(`${CO}/opportunities/${opportunity.id}/proposals`))
        .status,
    ).toBe(404);
    expect((await as(b.web).get(`${CO}/proposals/${pending.id}`)).status).toBe(
      404,
    );
    // Rascunho não existe para o consumidor.
    expect(
      (await as(party.accessToken).get(`${PP}/${pending.id}`)).status,
    ).toBe(404);
    const proposal = data(
      await as(a.web).post(`${CO}/proposals/${pending.id}/send`).expect(200),
    );
    expect(
      (await as(other.accessToken).get(`${PP}/${proposal.id}`)).status,
    ).toBe(404);
    await asRuntime(
      { 'app.actor_type': 'PARTY', 'app.party_id': other.party.id },
      async (client) => {
        expect(
          (
            await client.query(
              'SELECT count(*)::int AS n FROM connect_proposals WHERE id = $1',
              [proposal.id],
            )
          ).rows[0].n,
        ).toBe(0);
      },
    );
    // Empresa não altera versão enviada nem por SQL (RLS só deixa rascunho).
    await asRuntime(tenantContext(a), async (client) => {
      const changed = await client.query(
        `UPDATE connect_proposals SET total = 1 WHERE id = $1`,
        [proposal.id],
      );
      expect(changed.rowCount).toBe(0);
    });
    // Valores com precisão excessiva são recusados com o campo.
    const invalid = await as(a.web)
      .post(`${CO}/proposals/preview`, {
        ...CONTENT(),
        items: [
          {
            kind: 'SERVICE',
            description: 'x',
            quantity: '1.0001',
            unitPrice: '10.001',
          },
        ],
      })
      .expect(200);
    expect(data(invalid).valid).toBe(false);
    expect(data(invalid).issues.map((i: any) => i.field)).toEqual(
      expect.arrayContaining(['items.0.quantity', 'items.0.unitPrice']),
    );
  });

  it('fusão de Party move propostas e a contratação segue com a conta', async () => {
    const email = `cn05.merge.${randomUUID().slice(0, 8)}@orbit.local`;
    const target = await guest();
    await account(target, email);
    const source = await guest('IOS');
    const { req, opportunity } = await opened(source);
    const proposal = await sent(a, opportunity.id);
    const merged = await account(source, email);
    expect(merged).toMatchObject({
      outcome: 'MERGED',
      partyId: target.party.id,
    });
    expect(
      (
        await admin.connectProposal.findUniqueOrThrow({
          where: { id: proposal.id },
        })
      ).partyId,
    ).toBe(target.party.id);
    const list = data(
      await as(merged.accessToken).get(`${PP}?requestId=${req.id}`).expect(200),
    );
    expect(list.items.map((p: any) => p.id)).toEqual([proposal.id]);
    await as(merged.accessToken)
      .post(
        `${PP}/${proposal.id}/accept`,
        { contentHash: proposal.contentHash, ...CONTACT() },
        `mg-${randomUUID()}`,
      )
      .expect(status(200));
  });

  it('recusa do consumidor: motivo fica com ele; a empresa vê só o fato', async () => {
    const party = await guest();
    const { opportunity } = await opened(party);
    const proposal = await sent(a, opportunity.id);
    const declined = data(
      await as(party.accessToken)
        .post(`${PP}/${proposal.id}/decline`, {
          reason: 'PRICE',
          note: 'Achei caro',
        })
        .expect(200),
    );
    expect(declined).toMatchObject({
      status: 'DECLINED',
      declineReason: 'PRICE',
    });
    const seen = data(
      await as(a.web).get(`${CO}/proposals/${proposal.id}`).expect(200),
    );
    expect(seen).toMatchObject({
      status: 'DECLINED',
      declineReason: 'CONSUMER_DECLINED',
    });
    expect(JSON.stringify(seen)).not.toContain('Achei caro');
    // Nova versão continua possível depois da recusa.
    const next = await sent(a, opportunity.id);
    expect(next.version).toBe(2);
  });

  it('conversão ERP: cliente, orçamento aprovado e OS sem duplicar; nada financeiro definitivo', async () => {
    const party = await accountParty('erp');
    const { opportunity } = await opened(party);
    const proposal = await sent(a, opportunity.id);
    const { contract } = data(
      await as(party.accessToken)
        .post(
          `${PP}/${proposal.id}/accept`,
          { contentHash: proposal.contentHash, ...CONTACT() },
          `erp-${randomUUID()}`,
        )
        .expect(200),
    );
    const customersBefore = await admin.customer.count({
      where: { organizationId: a.organizationId },
    });
    const first = data(
      await as(a.web)
        .post(`${CO}/contracts/${contract.id}/erp-conversion`, {
          createOperation: true,
        })
        .expect(status(200)),
    );
    expect(first.erp).toMatchObject({
      status: 'DONE',
      customerReused: false,
      customerId: expect.any(String),
      quoteId: expect.any(String),
      operationId: expect.any(String),
    });
    const quote = await admin.quote.findUniqueOrThrow({
      where: { id: first.erp.quoteId },
      include: { items: true },
    });
    expect(quote.status).toBe('APPROVED');
    expect(quote.total.toFixed(2)).toBe('285.00');
    expect(quote.items).toHaveLength(3);
    expect(first.events.map((e: any) => e.action)).toContain('ERP_CONVERTED');

    // Repetir não duplica nada.
    const second = data(
      await as(a.web)
        .post(`${CO}/contracts/${contract.id}/erp-conversion`, {
          createOperation: true,
        })
        .expect(200),
    );
    expect(second.erp).toEqual(first.erp);
    expect(
      await admin.customer.count({
        where: { organizationId: a.organizationId },
      }),
    ).toBe(customersBefore + 1);
    expect(
      await admin.quote.count({ where: { customerId: first.erp.customerId } }),
    ).toBe(1);
    // Só previsão (PENDING), nunca baixa/pagamento automático.
    expect(
      await admin.financialEntry.count({
        where: {
          sourceEntityId: first.erp.quoteId,
          status: { not: 'PENDING' },
        },
      }),
    ).toBe(0);

    // Outro pedido com o mesmo e-mail de contato reaproveita o cliente.
    const sameBuyer = await accountParty('erp-again');
    const { opportunity: o2 } = await opened(sameBuyer);
    const p2 = await sent(a, o2.id);
    const { contract: c2 } = data(
      await as(sameBuyer.accessToken)
        .post(
          `${PP}/${p2.id}/accept`,
          { contentHash: p2.contentHash, ...CONTACT({ email: party.email }) },
          `erp2-${randomUUID()}`,
        )
        .expect(200),
    );
    const reused = data(
      await as(a.web)
        .post(`${CO}/contracts/${c2.id}/erp-conversion`, {})
        .expect(200),
    );
    expect(reused.erp).toMatchObject({
      customerReused: true,
      customerId: first.erp.customerId,
      operationId: null,
    });
    // Outra empresa não converte o contrato alheio.
    expect(
      (await as(b.web).post(`${CO}/contracts/${c2.id}/erp-conversion`, {}))
        .status,
    ).toBe(404);
  });
});
