/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- corpos de resposta dinâmicos */
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import { ConnectEligibilityWorker } from '../src/modules/connect/connect-eligibility.worker';
import { REGISTRATION_LEGAL_ACCEPTANCE } from './helpers/legal-acceptance';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';
import { memberFixture } from './support/member-fixture';
import { paidSubscriptionFixture } from './support/paid-subscription-fixture';
import { registerVerifiedOwner } from './support/verified-owner-fixture';

jest.setTimeout(180000);

const PASSWORD = 'Orbit#Connect@2026';
/** Base privada de atendimento (Recife). Nunca pode aparecer exata no público. */
const BASE = { latitude: -8.063149, longitude: -34.871139 };
const STORE = { latitude: -8.05428, longitude: -34.88111 };
const RECIFE_BBOX = '-35.1,-8.3,-34.7,-7.8';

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
  document: string;
  web: string;
  mobile: string;
}

type Body = { data: any; error?: { code: string; details?: any } };

describe('CN-02 — presença comercial no Orbit Connect (e2e)', () => {
  let app: INestApplication<App>;
  const admin = adminPrisma();
  const runtime = new Pool({ connectionString: process.env.APP_DATABASE_URL });
  let a: Tenant;
  let b: Tenant;
  let version = 0;
  let slug = '';

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({
    get: (path: string) =>
      http().get(path).set('authorization', `Bearer ${token}`),
    post: (path: string, body?: object) =>
      http()
        .post(path)
        .set('authorization', `Bearer ${token}`)
        .send(body ?? {}),
    patch: (path: string, body: object) =>
      http().patch(path).set('authorization', `Bearer ${token}`).send(body),
    put: (path: string, body: object) =>
      http().put(path).set('authorization', `Bearer ${token}`).send(body),
  });

  async function login(email: string, client: 'WEB' | 'MOBILE') {
    const response = await http()
      .post('/api/v1/identity/login')
      .send({ email, password: PASSWORD, client })
      .expect(200);
    return (response.body as Body).data.accessToken as string;
  }

  async function tenant(label: string): Promise<Tenant> {
    const email = `connect.${label}.${randomUUID()}@orbit.local`;
    const document = cnpj();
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
      documentNumber: document,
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
    return {
      email,
      organizationId,
      unitId: unit.id,
      document,
      web: await login(email, 'WEB'),
      mobile: await login(email, 'MOBILE'),
    };
  }

  async function profile(token: string) {
    const response = await as(token)
      .get('/api/v1/connect/company/profile')
      .expect(200);
    version = (response.body as Body).data.version;
    return (response.body as Body).data;
  }

  const viewport = async () =>
    (
      (
        await http()
          .get(`/api/v1/connect/discovery/viewport?bbox=${RECIFE_BBOX}`)
          .expect(200)
      ).body as Body
    ).data;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApiVersioning(app);
    // Mesmo pipe de main.ts: DTOs validados, campos extras recusados.
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.listen(0, '127.0.0.1');
    a = await tenant('a');
    b = await tenant('b');
  }, 180000);

  afterAll(async () => {
    await runtime.end();
    await app?.close();
    await disconnectAdminPrisma();
  });

  it('serve a taxonomia versionada e as regiões de referência sem login', async () => {
    const taxonomy = (
      (await http().get('/api/v1/connect/taxonomy').expect(200)).body as Body
    ).data;
    expect(taxonomy.version).toMatch(/^\d{4}\.\d{2}\.\d+$/);
    const codes = taxonomy.services.map((s: { code: string }) => s.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'AC_INSTALLATION',
        'AC_CLEANING',
        'PMOC_PROGRAM',
        'AIR_QUALITY_REPORT',
        'INDUSTRIAL_REFRIGERATION_MAINTENANCE',
      ]),
    );
    expect(new Set(codes).size).toBe(codes.length);
    const regions = (
      (await http().get('/api/v1/connect/regions').expect(200)).body as Body
    ).data;
    expect(regions).toHaveLength(27);
    expect(
      regions.find((r: { code: string }) => r.code === 'recife-pe'),
    ).toMatchObject({ name: 'Recife', stateCode: 'PE' });
  });

  it('adesão voluntária: elegível, cria rascunho sem publicar e é idempotente', async () => {
    const eligibility = (
      (await as(a.web).get('/api/v1/connect/company/eligibility').expect(200))
        .body as Body
    ).data;
    expect(eligibility).toMatchObject({
      eligible: true,
      reasons: [],
      profile: null,
      businessUnitId: a.unitId,
    });

    await as(a.web).get('/api/v1/connect/company/profile').expect(404);
    const created = (
      (await as(a.web).post('/api/v1/connect/company/profile').expect(200))
        .body as Body
    ).data;
    expect(created).toMatchObject({
      created: true,
      status: 'DRAFT',
      version: 1,
      visibility: { visible: false, reason: 'NOT_PUBLISHED' },
    });
    expect(created.displayName).toMatch(/Clima a/);
    slug = created.slug;
    // Nada do cadastro privado entra no perfil: nem documento nem endereço.
    expect(JSON.stringify(created)).not.toContain(a.document);
    expect(JSON.stringify(created)).not.toContain('Rua da Aurora');

    const again = (
      (await as(a.web).post('/api/v1/connect/company/profile').expect(200))
        .body as Body
    ).data;
    expect(again).toMatchObject({ created: false, id: created.id });
    // Rascunho não aparece no público.
    await http().get(`/api/v1/connect/profiles/${slug}`).expect(404);
  });

  it('recusa publicar perfil incompleto, informando o que falta', async () => {
    await profile(a.web);
    const response = await as(a.web)
      .post('/api/v1/connect/company/profile/publish', {
        expectedVersion: version,
      })
      .expect(400);
    expect((response.body as Body).error!.code).toBe(
      'CONNECT_PROFILE_INCOMPLETE',
    );
    // O contrato público de erro não carrega detalhes: o que falta vem
    // do próprio perfil.
    expect((await profile(a.web)).completeness.missing).toEqual(
      expect.arrayContaining([
        'description',
        'specialties',
        'services',
        'businessHours',
        'coverage',
      ]),
    );
  });

  it('edita o rascunho com concorrência otimista e só códigos da taxonomia', async () => {
    await profile(a.web);
    const patch = {
      expectedVersion: version,
      headline: 'Climatização residencial e comercial em Recife',
      description:
        'Instalação, higienização e manutenção de ar-condicionado com equipe própria e PMOC.',
      specialties: ['RESIDENTIAL_AC', 'COMMERCIAL_AC'],
      segments: ['RESIDENTIAL', 'OFFICE'],
      brandColor: '#0F6CBD',
      acceptingRequests: true,
      serviceMode: 'BOTH',
      businessHours: {
        weekly: [
          { day: 'MON', opens: '08:00', closes: '18:00' },
          { day: 'SAT', opens: '08:00', closes: '12:00' },
        ],
        emergency24h: false,
      },
    };
    const updated = (
      (
        await as(a.web)
          .patch('/api/v1/connect/company/profile', patch)
          .expect(200)
      ).body as Body
    ).data;
    expect(updated.version).toBe(version + 1);
    const stale = await as(a.web)
      .patch('/api/v1/connect/company/profile', { ...patch, headline: 'x' })
      .expect(409);
    expect((stale.body as Body).error!.code).toBe('CONNECT_VERSION_CONFLICT');
    await as(a.web)
      .patch('/api/v1/connect/company/profile', {
        expectedVersion: updated.version,
        specialties: ['TEXTO_LIVRE'],
      })
      .expect(400);
    version = updated.version;

    await as(a.web)
      .put('/api/v1/connect/company/profile/services', {
        expectedVersion: version,
        services: [
          {
            serviceCode: 'AC_INSTALLATION',
            equipmentTypes: ['SPLIT_HI_WALL'],
            commercialMode: 'ON_QUOTE',
            priceFromCents: 9900,
          },
        ],
      })
      .expect(400);
    const withServices = (
      (
        await as(a.web)
          .put('/api/v1/connect/company/profile/services', {
            expectedVersion: version,
            services: [
              {
                serviceCode: 'AC_INSTALLATION',
                equipmentTypes: ['SPLIT_HI_WALL', 'SPLIT_CASSETTE'],
                commercialMode: 'ON_QUOTE',
                conditions: 'Material de instalação orçado à parte.',
              },
              {
                serviceCode: 'AC_CLEANING',
                equipmentTypes: ['SPLIT_HI_WALL'],
                commercialMode: 'STARTING_AT',
                priceFromCents: 18000,
              },
              {
                serviceCode: 'PMOC_PROGRAM',
                equipmentTypes: [],
                commercialMode: 'CONTRACT',
              },
            ],
          })
          .expect(200)
      ).body as Body
    ).data;
    expect(withServices.services).toHaveLength(3);
    version = withServices.version;
  });

  it('certificação é sempre declarada; evidência fica privada', async () => {
    const certification = {
      kind: 'NR35',
      title: 'NR-35 — equipe de instalação',
      issuer: 'SENAI-PE',
      identifier: 'CERT-SECRETO-123',
      validUntil: '2027-06-30',
    };
    // A empresa não marca a própria certificação como verificada.
    await as(a.web)
      .put('/api/v1/connect/company/profile/certifications', {
        expectedVersion: version,
        certifications: [{ ...certification, verificationStatus: 'VERIFIED' }],
      })
      .expect(400);
    const current = (
      (
        await as(a.web)
          .put('/api/v1/connect/company/profile/certifications', {
            expectedVersion: version,
            certifications: [certification],
          })
          .expect(200)
      ).body as Body
    ).data;
    expect(current.certifications[0]).toMatchObject({
      verificationStatus: 'DECLARED',
      hasEvidence: false,
    });
    version = current.version;
    const certificationId = current.certifications[0].id as string;

    // Nem uma escrita direta no banco pelo papel do tenant vira VERIFIED.
    await admin.$executeRaw`UPDATE connect_profile_certifications SET verification_status = 'VERIFIED' WHERE id = ${certificationId}::uuid`;
    const [row] = await admin.$queryRaw<{ verification_status: string }[]>`
      SELECT verification_status FROM connect_profile_certifications WHERE id = ${certificationId}::uuid`;
    expect(row!.verification_status).toBe('DECLARED');

    await as(a.web)
      .put(
        `/api/v1/connect/company/profile/certifications/${certificationId}/evidence`,
        { dataUri: 'data:application/pdf;base64,AAAA' },
      )
      .expect(400);
    const pdf = Buffer.from('%PDF-1.4\n% evidencia\n').toString('base64');
    await as(a.web)
      .put(
        `/api/v1/connect/company/profile/certifications/${certificationId}/evidence`,
        { dataUri: `data:application/pdf;base64,${pdf}` },
      )
      .expect(200);
    expect((await profile(a.web)).certifications[0].hasEvidence).toBe(true);
  });

  it('localização e cobertura: só pelo app, validadas pelo PostGIS', async () => {
    const locations = {
      expectedVersion: version,
      locations: [
        {
          kind: 'SERVICE_BASE',
          label: 'Base técnica',
          publicDisplay: 'APPROXIMATE',
          ...BASE,
          source: 'DEVICE_GPS',
          accuracyM: 12,
          addressText: 'Rua Privada do Técnico, 77',
        },
        {
          kind: 'STOREFRONT',
          label: 'Loja Boa Vista',
          publicDisplay: 'EXACT',
          ...STORE,
          source: 'MAP_PIN',
          addressText: 'Av. Conde da Boa Vista, 500 — Recife',
        },
      ],
    };
    // Portal web: sem mapa, sem escrita geográfica.
    await as(a.web)
      .put('/api/v1/connect/company/profile/locations', locations)
      .expect(403);
    await as(a.web)
      .put('/api/v1/connect/company/profile/coverage', {
        expectedVersion: version,
        areas: [],
      })
      .expect(403);

    const outside = await as(a.mobile)
      .put('/api/v1/connect/company/profile/locations', {
        ...locations,
        locations: [
          { ...locations.locations[0], latitude: 40.7, longitude: -74 },
        ],
      })
      .expect(400);
    expect((outside.body as Body).error!.code).toBe('CONNECT_LOCATION_INVALID');
    // GPS impreciso (> 100 m) é barrado já no contrato de entrada…
    await as(a.mobile)
      .put('/api/v1/connect/company/profile/locations', {
        ...locations,
        locations: [{ ...locations.locations[0], accuracyM: 500 }],
      })
      .expect(400);
    // …e GPS sem precisão informada, pela regra de negócio.
    const noAccuracy: Record<string, unknown> = { ...locations.locations[0] };
    delete noAccuracy.accuracyM;
    const imprecise = await as(a.mobile)
      .put('/api/v1/connect/company/profile/locations', {
        ...locations,
        locations: [noAccuracy],
      })
      .expect(400);
    expect((imprecise.body as Body).error!.code).toBe(
      'CONNECT_LOCATION_INVALID',
    );

    const placed = (
      (
        await as(a.mobile)
          .put('/api/v1/connect/company/profile/locations', locations)
          .expect(200)
      ).body as Body
    ).data;
    // Endereço de base de atendimento não é guardado.
    const base = placed.locations.find(
      (l: { kind: string }) => l.kind === 'SERVICE_BASE',
    );
    expect(base.addressText).toBeNull();
    version = placed.version;

    const bowtie = await as(a.mobile)
      .put('/api/v1/connect/company/profile/coverage', {
        expectedVersion: version,
        areas: [
          {
            kind: 'POLYGON',
            label: 'Inválida',
            polygon: [
              { latitude: -8.0, longitude: -34.9 },
              { latitude: -8.1, longitude: -34.8 },
              { latitude: -8.0, longitude: -34.8 },
              { latitude: -8.1, longitude: -34.9 },
            ],
          },
        ],
      })
      .expect(400);
    expect((bowtie.body as Body).error!.code).toBe('CONNECT_LOCATION_INVALID');
    const huge = await as(a.mobile)
      .put('/api/v1/connect/company/profile/coverage', {
        expectedVersion: version,
        areas: [
          {
            kind: 'POLYGON',
            label: 'Estado inteiro',
            polygon: [
              { latitude: -7.3, longitude: -41.3 },
              { latitude: -7.3, longitude: -34.8 },
              { latitude: -9.5, longitude: -34.8 },
              { latitude: -9.5, longitude: -41.3 },
            ],
          },
        ],
      })
      .expect(400);
    expect((huge.body as Body).error!.code).toBe('CONNECT_LOCATION_INVALID');

    const covered = (
      (
        await as(a.mobile)
          .put('/api/v1/connect/company/profile/coverage', {
            expectedVersion: version,
            areas: [
              {
                kind: 'RADIUS',
                label: 'Grande Recife',
                center: BASE,
                radiusKm: 15,
              },
              { kind: 'REGION', label: 'Recife', regionCode: 'recife-pe' },
            ],
          })
          .expect(200)
      ).body as Body
    ).data;
    expect(covered.coverage).toHaveLength(2);
    expect(covered.coverage[0].areaKm2).toBeGreaterThan(690);
    expect(covered.coverage[0].areaKm2).toBeLessThan(720);
    expect(covered.coverageSummary[0]).toContain('raio de 15 km');
    expect(covered.completeness).toEqual({ ready: true, missing: [] });
    version = covered.version;

    // Leitura pela web continua disponível (resumo textual das áreas).
    const web = await profile(a.web);
    expect(web.coverageSummary).toHaveLength(2);
  });

  it('publica com idempotência e expõe só a projeção pública', async () => {
    const key = `cn02-publish-${randomUUID()}`;
    const published = (
      (
        await as(a.web)
          .post('/api/v1/connect/company/profile/publish', {
            expectedVersion: version,
          })
          .set('Idempotency-Key', key)
          .expect(200)
      ).body as Body
    ).data;
    expect(published).toMatchObject({
      status: 'PUBLISHED',
      slugLocked: true,
      hasUnpublishedChanges: false,
      visibility: { visible: true, reason: 'VISIBLE' },
    });
    // Mesmo pedido de novo (resposta perdida): não cria outra publicação.
    const replay = (
      (
        await as(a.web)
          .post('/api/v1/connect/company/profile/publish', {
            expectedVersion: version,
          })
          .set('Idempotency-Key', key)
          .expect(200)
      ).body as Body
    ).data;
    expect(replay.publication.sequence).toBe(published.publication.sequence);
    version = published.version;

    const markers = await viewport();
    const mine = markers.features.filter(
      (f: { properties: { slug: string } }) => f.properties.slug === slug,
    );
    expect(mine.map((f: any) => f.properties.display).sort()).toEqual([
      'APPROXIMATE',
      'EXACT',
    ]);
    const approx = mine.find(
      (f: any) => f.properties.display === 'APPROXIMATE',
    );
    const [lng, lat] = approx.geometry.coordinates;
    expect(lng).not.toBeCloseTo(BASE.longitude, 4);
    expect(lat).not.toBeCloseTo(BASE.latitude, 4);
    expect(Math.abs(lng - BASE.longitude)).toBeLessThan(0.011);
    expect(Math.abs(lat - BASE.latitude)).toBeLessThan(0.011);
    const exact = mine.find((f: any) => f.properties.display === 'EXACT');
    expect(exact.geometry.coordinates).toEqual([
      STORE.longitude,
      STORE.latitude,
    ]);

    const response = await http()
      .get(`/api/v1/connect/profiles/${slug}`)
      .expect(200);
    expect(response.headers['cache-control']).toBe('public, max-age=30');
    const etag = response.headers.etag as string;
    await http()
      .get(`/api/v1/connect/profiles/${slug}`)
      .set('If-None-Match', etag)
      .expect(304);
    const body = (response.body as Body).data;
    expect(body.services.map((s: any) => s.serviceCode)).toEqual([
      'AC_INSTALLATION',
      'AC_CLEANING',
      'PMOC_PROGRAM',
    ]);
    expect(body.certifications[0]).toMatchObject({
      verification: 'DECLARED',
      kind: { code: 'NR35' },
    });
    expect(body.storefronts).toEqual([
      {
        label: 'Loja Boa Vista',
        address: 'Av. Conde da Boa Vista, 500 — Recife',
      },
    ]);
    expect(body.areas[0]).toMatchObject({ kind: 'RADIUS', radiusKm: 15 });
    expect(['Polygon', 'MultiPolygon']).toContain(body.coverage.type);

    // Privacidade: lista positiva, nada interno nem privado.
    const text = JSON.stringify({ body, markers });
    for (const secret of [
      a.organizationId,
      a.unitId,
      a.document,
      a.email,
      'CERT-SECRETO-123',
      'Rua Privada do Técnico',
      'Rua da Aurora',
      String(BASE.latitude),
      String(BASE.longitude),
      'evidence',
      'organizationId',
      'businessUnitId',
      'eligib',
      'version"',
    ])
      expect(text).not.toContain(secret);
  });

  it('pausa e despublicação somem do público na hora; histórico auditado', async () => {
    const paused = (
      (
        await as(a.web)
          .post('/api/v1/connect/company/profile/pause', {
            expectedVersion: version,
            reason: 'Equipe de férias',
          })
          .expect(200)
      ).body as Body
    ).data;
    expect(paused.status).toBe('PAUSED');
    await http().get(`/api/v1/connect/profiles/${slug}`).expect(404);
    expect(
      (await viewport()).features.some((f: any) => f.properties.slug === slug),
    ).toBe(false);
    await as(a.web)
      .post('/api/v1/connect/company/profile/pause', {
        expectedVersion: paused.version,
      })
      .expect(409);

    const resumed = (
      (
        await as(a.web)
          .post('/api/v1/connect/company/profile/resume', {
            expectedVersion: paused.version,
          })
          .expect(200)
      ).body as Body
    ).data;
    await http().get(`/api/v1/connect/profiles/${slug}`).expect(200);
    version = resumed.version;
  });

  it('perda de elegibilidade esconde sem apagar; volta quando regulariza', async () => {
    await admin.organizationSubscription.updateMany({
      where: { organizationId: a.organizationId },
      data: { status: 'SUSPENDED' },
    });
    // O gatilho invalida na mesma transação: some sem esperar worker/cache.
    await http().get(`/api/v1/connect/profiles/${slug}`).expect(404);
    const kept = await profile(a.web);
    expect(kept.status).toBe('PUBLISHED');
    expect(kept.services).toHaveLength(3);
    expect(kept.eligibility).toMatchObject({
      eligible: false,
      reasons: ['SUBSCRIPTION_INACTIVE'],
    });
    expect(kept.visibility.reason).toBe('INELIGIBLE');
    await as(a.web)
      .post('/api/v1/connect/company/profile/publish', {
        expectedVersion: kept.version,
      })
      .expect(403);

    const worker = app.get(ConnectEligibilityWorker);
    await worker.tick();
    await http().get(`/api/v1/connect/profiles/${slug}`).expect(404);

    await admin.organizationSubscription.updateMany({
      where: { organizationId: a.organizationId },
      data: { status: 'ACTIVE' },
    });
    await worker.tick();
    await http().get(`/api/v1/connect/profiles/${slug}`).expect(200);

    // Plano que deixa de incluir o Connect: mesma regra, pelo contrato.
    const [subscription] = await admin.organizationSubscription.findMany({
      where: { organizationId: a.organizationId },
    });
    const snapshot = subscription!.entitlementsSnapshot as Record<
      string,
      unknown
    >;
    const routes = (snapshot.routeCapabilities as string[]).filter(
      (route) => !route.startsWith('connect.'),
    );
    await admin.organizationSubscription.update({
      where: { id: subscription!.id },
      data: {
        entitlementsSnapshot: { ...snapshot, routeCapabilities: routes },
      },
    });
    await worker.tick();
    await http().get(`/api/v1/connect/profiles/${slug}`).expect(404);
    const reasons = (
      (await as(a.web).get('/api/v1/connect/company/eligibility').expect(200))
        .body as Body
    ).data.reasons;
    expect(reasons).toContain('PLAN_EXCLUDES_CONNECT');
    await admin.organizationSubscription.update({
      where: { id: subscription!.id },
      // Devolve o snapshot original, sem os casts do teste.
      data: {
        entitlementsSnapshot: subscription!
          .entitlementsSnapshot as Prisma.InputJsonValue,
      },
    });
    await worker.tick();
    await http().get(`/api/v1/connect/profiles/${slug}`).expect(200);

    // Organização suspensa: escondida também.
    await admin.organization.update({
      where: { id: a.organizationId },
      data: { status: 'SUSPENDED' },
    });
    await http().get(`/api/v1/connect/profiles/${slug}`).expect(404);
    await admin.organization.update({
      where: { id: a.organizationId },
      data: { status: 'ACTIVE' },
    });
    await worker.tick();
    await http().get(`/api/v1/connect/profiles/${slug}`).expect(200);
  });

  it('isola organizações e unidades (API e RLS)', async () => {
    // Outra organização não alcança a unidade de A, nem por parâmetro.
    await as(b.web)
      .get(`/api/v1/connect/company/profile?businessUnitId=${a.unitId}`)
      .expect(403);
    await as(b.web).get('/api/v1/connect/company/profile').expect(404);

    // Unidade B da mesma organização: membro de B não edita A.
    const unitB = await admin.businessUnit.create({
      data: {
        organizationId: a.organizationId,
        slug: `filial-${randomUUID().slice(0, 6)}`,
        type: 'BRANCH',
        isPrimary: false,
        legalName: 'Filial Caruaru LTDA',
        documentType: 'CNPJ',
        documentNumber: cnpj(),
        city: 'Caruaru',
        street: 'Rua Filial',
        status: 'ACTIVE',
      },
    });
    const member = await memberFixture(admin, {
      organizationId: a.organizationId,
      businessUnitIds: [unitB.id],
      permissions: [
        'connect.profile.read',
        'connect.profile.manage',
        'connect.profile.location.manage',
      ],
      password: PASSWORD,
    });
    const token = await login(member.email, 'WEB');
    const forbidden = await as(token)
      .patch(`/api/v1/connect/company/profile?businessUnitId=${a.unitId}`, {
        expectedVersion: version,
        headline: 'invasão',
      })
      .expect(403);
    expect((forbidden.body as Body).error!.code).toBe('CONNECT_UNIT_FORBIDDEN');
    const own = (
      (await as(token).post('/api/v1/connect/company/profile').expect(200))
        .body as Body
    ).data;
    expect(own.businessUnitId).toBe(unitB.id);
    expect(own.slug).not.toBe(slug);

    // Sem as permissões do Connect, nem leitura.
    const viewer = await memberFixture(admin, {
      organizationId: a.organizationId,
      businessUnitIds: [a.unitId],
      permissions: ['customers.read'],
      password: PASSWORD,
    });
    await as(await login(viewer.email, 'WEB'))
      .get('/api/v1/connect/company/profile')
      .expect(403);

    // RLS no banco: o papel do runtime, com o contexto da unidade B, não lê A.
    const client = await runtime.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.organization_id', $1, true),
                set_config('app.business_unit_ids', $2, true),
                set_config('app.actor_type', 'INTERNAL_USER', true)`,
        [a.organizationId, `{${unitB.id}}`],
      );
      const rows = await client.query(
        'SELECT business_unit_id FROM connect_business_profiles',
      );
      expect(rows.rows.map((r) => r.business_unit_id)).toEqual([unitB.id]);
      const locations = await client.query(
        'SELECT count(*)::int AS n FROM connect_profile_locations',
      );
      expect(locations.rows[0].n).toBe(0);
      const update = await client.query(
        `UPDATE connect_business_profiles SET headline = 'x' WHERE business_unit_id = $1`,
        [a.unitId],
      );
      expect(update.rowCount).toBe(0);
      await client.query('ROLLBACK');

      // Sem contexto nenhum: nada.
      await client.query('BEGIN');
      expect(
        (
          await client.query(
            'SELECT count(*)::int AS n FROM connect_business_profiles',
          )
        ).rows[0].n,
      ).toBe(0);
      expect(
        (
          await client.query(
            'SELECT count(*)::int AS n FROM connect_profile_publications',
          )
        ).rows[0].n,
      ).toBe(0);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('despublica: some do público, preserva dados e histórico', async () => {
    const current = await profile(a.web);
    const unpublished = (
      (
        await as(a.web)
          .post('/api/v1/connect/company/profile/unpublish', {
            expectedVersion: current.version,
          })
          .expect(200)
      ).body as Body
    ).data;
    expect(unpublished).toMatchObject({
      status: 'UNPUBLISHED',
      publication: null,
    });
    expect(unpublished.services).toHaveLength(3);
    await http().get(`/api/v1/connect/profiles/${slug}`).expect(404);

    const history = (
      (
        await as(a.web)
          .get('/api/v1/connect/company/profile/history')
          .expect(200)
      ).body as Body
    ).data.map((row: { action: string }) => row.action);
    expect(history).toEqual([
      'UNPUBLISHED',
      'RESUMED',
      'PAUSED',
      'PUBLISHED',
      'CREATED',
    ]);
    const publications = await admin.connectProfilePublication.findMany({
      where: { profileId: current.id },
      select: { state: true },
    });
    expect(publications.map((p) => p.state)).toEqual(['WITHDRAWN']);
  });

  it('recusa viewport inválida ou ampla demais', async () => {
    await http()
      .get('/api/v1/connect/discovery/viewport?bbox=-80,-40,-20,10')
      .expect(400);
    await http()
      .get('/api/v1/connect/discovery/viewport?bbox=-34,-8,-35,-7')
      .expect(400);
    await http()
      .get(
        '/api/v1/connect/discovery/viewport?bbox=-35,-8,-34,-7&service=LIVRE',
      )
      .expect(400);
  });
});
