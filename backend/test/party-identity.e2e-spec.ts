/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import { LEGAL_DOCUMENT_VERSION } from '../src/contracts/modules/legal/legal.read-models';
import {
  PARTY_CODE_DELIVERY,
  type PartyCodeDelivery,
} from '../src/modules/party/party.types';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';

jest.setTimeout(120_000);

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

interface Session {
  accessToken: string;
  refreshToken: string;
  party: { id: string; kind: string };
  assurance: string;
}

describe('Party identity — CN-01 (e2e)', () => {
  const prisma = adminPrisma();
  const delivery = new InspectableCodeDelivery();
  let app: INestApplication<App>;
  let runtime: Pool;
  const api = () => request(app.getHttpServer());
  const bearer = (test: request.Test, token: string) =>
    test.set('Authorization', `Bearer ${token}`);
  const legal = {
    termsVersion: LEGAL_DOCUMENT_VERSION,
    privacyVersion: LEGAL_DOCUMENT_VERSION,
  };

  const guest = async (platform = 'ANDROID'): Promise<Session> => {
    const response = await api()
      .post('/api/v1/party/sessions/guest')
      .send({ platform })
      .expect(201);
    return response.body.data as Session;
  };

  /** Roda SQL como o papel restrito da aplicação, com o contexto dado. */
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
      throw new Error('APP_DATABASE_URL is required for Party RLS E2E');
    runtime = new Pool({ connectionString: process.env.APP_DATABASE_URL });
  });

  afterAll(async () => {
    await runtime?.end();
    await app?.close();
    await disconnectAdminPrisma();
  });

  it('publishes the shell configuration without any map credential', async () => {
    const response = await api().get('/api/v1/connect/config').expect(200);
    const config = response.body.data;
    expect(config.map.provider).toBe('mapbox');
    expect(config.features).toMatchObject({
      discovery: false,
      requests: false,
    });
    expect(JSON.stringify(config)).not.toMatch(/pk\.|sk\.|access_token/);
  });

  it('creates guest sessions without login and never invents attestation', async () => {
    const challenge = await api()
      .post('/api/v1/party/attestation/challenges')
      .send({ platform: 'IOS' })
      .expect(201);
    expect(challenge.body.data.attestationAvailable).toBe(false);
    // Prova sem verificador configurado: a sessão nasce LOW, nunca ATTESTED.
    const response = await api()
      .post('/api/v1/party/sessions/guest')
      .send({
        platform: 'IOS',
        challengeId: challenge.body.data.challengeId,
        nonce: challenge.body.data.nonce,
        attestation: {
          provider: 'APP_ATTEST',
          token: 'bm90LWEtcmVhbC1hdHRlc3RhdGlvbg==',
          keyId: 'a2V5',
        },
      })
      .expect(201);
    const session = response.body.data as Session;
    expect(session.assurance).toBe('LOW');
    expect(session.party.kind).toBe('GUEST');
    expect(session.refreshToken).toMatch(/^pr_[A-Za-z0-9_-]{64}$/);
    const stored = await prisma.partySession.findFirstOrThrow({
      where: { partyId: session.party.id },
    });
    expect(stored.refreshTokenHash).not.toContain(session.refreshToken);
    expect(stored.attestationProvider).toBeNull();
  });

  it('isolates each party by RLS and hides Party data from every other actor', async () => {
    const a = await guest();
    const b = await guest();
    await bearer(api().put('/api/v1/party/me/preferences'), a.accessToken)
      .send({ mapTheme: 'DARK', homeAreaCode: 'recife-pe' })
      .expect(200);
    const meB = await bearer(
      api().get('/api/v1/party/me'),
      b.accessToken,
    ).expect(200);
    expect(meB.body.data.preferences).toEqual({
      mapTheme: 'SYSTEM',
      homeAreaCode: null,
    });
    expect(meB.body.data.party.id).toBe(b.party.id);

    const asB = { 'app.actor_type': 'PARTY', 'app.party_id': b.party.id };
    await asRuntime(asB, async (client) => {
      const visible = await client.query(
        'SELECT count(*)::int AS n FROM connect_party_preferences WHERE party_id = $1',
        [a.party.id],
      );
      expect(visible.rows[0].n).toBe(0);
      const parties = await client.query<{ id: string }>(
        'SELECT id FROM parties',
      );
      expect(parties.rows.map((row) => row.id)).toEqual([b.party.id]);
      for (const table of [
        'party_challenges',
        'party_audit_events',
        'party_account_conversions',
      ])
        expect(
          (await client.query(`SELECT count(*)::int AS n FROM ${table}`))
            .rows[0].n,
        ).toBe(0);
      await expect(
        client.query(
          "INSERT INTO connect_party_preferences (party_id, map_theme) VALUES ($1, 'LIGHT')",
          [a.party.id],
        ),
      ).rejects.toThrow(/row-level security/);
    });
    // Profissional (mesmo admin da plataforma), portal e anônimo: zero linhas.
    const outsiders: Array<Record<string, string>> = [
      {
        'app.actor_type': 'INTERNAL_USER',
        'app.organization_id': randomUUID(),
        'app.permissions': '*',
        'app.is_platform_admin': 'true',
      },
      {
        'app.actor_type': 'CUSTOMER_PORTAL',
        'app.portal_identity_id': randomUUID(),
      },
      {},
    ];
    for (const context of outsiders)
      await asRuntime(context, async (client) => {
        for (const table of [
          'parties',
          'party_sessions',
          'party_accounts',
          'connect_party_preferences',
        ])
          expect(
            (await client.query(`SELECT count(*)::int AS n FROM ${table}`))
              .rows[0].n,
          ).toBe(0);
      });
    // Um PARTY não ganha party_id de outro: o contexto vem só do token.
    await asRuntime(
      { 'app.actor_type': 'INTERNAL_USER', 'app.party_id': a.party.id },
      async (client) => {
        expect(
          (await client.query('SELECT count(*)::int AS n FROM parties')).rows[0]
            .n,
        ).toBe(0);
      },
    );
  });

  it('rotates refresh tokens, tolerates a lost response and revokes the family on reuse', async () => {
    const session = await guest();
    const r1 = session.refreshToken;
    const second = await api()
      .post('/api/v1/party/sessions/refresh')
      .send({ refreshToken: r1 })
      .expect(200);
    const r2 = second.body.data.refreshToken as string;
    expect(r2).not.toBe(r1);
    // Resposta perdida: o r1 dentro da graça ainda gira.
    const third = await api()
      .post('/api/v1/party/sessions/refresh')
      .send({ refreshToken: r1 })
      .expect(200);
    const r3 = third.body.data.refreshToken as string;
    await prisma.partySession.updateMany({
      where: { partyId: session.party.id },
      data: { previousValidUntil: new Date(Date.now() - 1_000) },
    });
    const reuse = await api()
      .post('/api/v1/party/sessions/refresh')
      .send({ refreshToken: r1 })
      .expect(401);
    expect(reuse.body.error.code).toBe('PARTY_SESSION_INVALID');
    await api()
      .post('/api/v1/party/sessions/refresh')
      .send({ refreshToken: r3 })
      .expect(401);
    const revoked = await prisma.partySession.findFirstOrThrow({
      where: { partyId: session.party.id },
    });
    expect(revoked.revokeReason).toBe('REFRESH_REUSE');
    expect(
      await prisma.partyAuditEvent.count({
        where: { partyId: session.party.id, action: 'SESSION_FAMILY_REVOKED' },
      }),
    ).toBe(1);
    await api()
      .post('/api/v1/party/sessions/refresh')
      .send({ refreshToken: 'pr_short' })
      .expect(401);
  });

  it('converts a guest into an account idempotently and merges another device', async () => {
    const email = `connect.${randomUUID().slice(0, 8)}@orbit.local`;
    const a = await guest();
    await bearer(api().put('/api/v1/party/me/preferences'), a.accessToken)
      .send({ mapTheme: 'DARK' })
      .expect(200);
    const challenge = await bearer(
      api().post('/api/v1/party/accounts/challenges'),
      a.accessToken,
    )
      .send({ email: email.toUpperCase() })
      .expect(202);
    const challengeId = challenge.body.data.challengeId as string;
    const wrong = await bearer(
      api().post('/api/v1/party/accounts/complete'),
      a.accessToken,
    )
      .send({
        challengeId,
        code: '000000' === delivery.latest(email) ? '111111' : '000000',
        ...legal,
      })
      .expect(400);
    expect(wrong.body.error.code).toBe('PARTY_ACCOUNT_CODE_INVALID');
    const body = { challengeId, code: delivery.latest(email), ...legal };
    const attached = await bearer(
      api().post('/api/v1/party/accounts/complete'),
      a.accessToken,
    )
      .send(body)
      .expect(200);
    expect(attached.body.data).toMatchObject({
      outcome: 'ATTACHED',
      replayed: false,
      partyId: a.party.id,
    });
    const replay = await bearer(
      api().post('/api/v1/party/accounts/complete'),
      a.accessToken,
    )
      .send(body)
      .expect(200);
    expect(replay.body.data).toMatchObject({
      outcome: 'ATTACHED',
      replayed: true,
    });
    expect(
      await prisma.partyConsent.count({ where: { partyId: a.party.id } }),
    ).toBe(2);
    const me = await bearer(
      api().get('/api/v1/party/me'),
      attached.body.data.accessToken,
    ).expect(200);
    expect(me.body.data.party).toMatchObject({ kind: 'ACCOUNT', email });

    // Outro aparelho: visitante que confirma o mesmo e-mail é absorvido.
    const c = await guest('IOS');
    await bearer(api().put('/api/v1/party/me/preferences'), c.accessToken)
      .send({ mapTheme: 'LIGHT', homeAreaCode: 'recife-pe' })
      .expect(200);
    const second = await bearer(
      api().post('/api/v1/party/accounts/challenges'),
      c.accessToken,
    )
      .send({ email })
      .expect(202);
    const mergeBody = {
      challengeId: second.body.data.challengeId,
      code: delivery.latest(email),
      ...legal,
    };
    const merged = await bearer(
      api().post('/api/v1/party/accounts/complete'),
      c.accessToken,
    )
      .send(mergeBody)
      .expect(200);
    expect(merged.body.data).toMatchObject({
      outcome: 'MERGED',
      partyId: a.party.id,
    });
    // O token antigo do visitante já não vale; o refresh do aparelho, sim.
    await bearer(api().get('/api/v1/party/me'), c.accessToken).expect(401);
    const refreshed = await api()
      .post('/api/v1/party/sessions/refresh')
      .send({ refreshToken: c.refreshToken })
      .expect(200);
    expect(refreshed.body.data.party).toEqual({
      id: a.party.id,
      kind: 'ACCOUNT',
    });
    const replayMerge = await bearer(
      api().post('/api/v1/party/accounts/complete'),
      refreshed.body.data.accessToken,
    )
      .send(mergeBody)
      .expect(200);
    expect(replayMerge.body.data).toMatchObject({
      outcome: 'MERGED',
      replayed: true,
    });
    const account = await bearer(
      api().get('/api/v1/party/me'),
      refreshed.body.data.accessToken,
    ).expect(200);
    expect(account.body.data.preferences.mapTheme).toBe('DARK');
    expect(
      (await prisma.party.findUniqueOrThrow({ where: { id: c.party.id } }))
        .status,
    ).toBe('MERGED');
    expect(
      await prisma.partyAccount.count({ where: { normalizedEmail: email } }),
    ).toBe(1);

    // Conta não troca de e-mail por aqui.
    await bearer(
      api().post('/api/v1/party/accounts/challenges'),
      refreshed.body.data.accessToken,
    )
      .send({ email: `outro.${email}` })
      .expect(409);
  });

  it('locks a verification challenge after the attempt budget', async () => {
    const email = `locked.${randomUUID().slice(0, 8)}@orbit.local`;
    const d = await guest();
    const challenge = await bearer(
      api().post('/api/v1/party/accounts/challenges'),
      d.accessToken,
    )
      .send({ email })
      .expect(202);
    const code = delivery.latest(email);
    const wrong = code === '123456' ? '654321' : '123456';
    for (let attempt = 0; attempt < 5; attempt++)
      await bearer(api().post('/api/v1/party/accounts/complete'), d.accessToken)
        .send({
          challengeId: challenge.body.data.challengeId,
          code: wrong,
          ...legal,
        })
        .expect(400);
    const locked = await bearer(
      api().post('/api/v1/party/accounts/complete'),
      d.accessToken,
    )
      .send({ challengeId: challenge.body.data.challengeId, code, ...legal })
      .expect(400);
    expect(locked.body.error.code).toBe('PARTY_ACCOUNT_CODE_EXPIRED');
  });

  it('keeps Party and professional credentials mutually unusable', async () => {
    const session = await guest();
    await bearer(api().get('/api/v1/identity/me'), session.accessToken).expect(
      401,
    );
    const professionalShaped = await new JwtService().signAsync(
      {
        sub: session.party.id,
        sid: randomUUID(),
        actorType: 'PARTY',
        type: 'party_access',
        kind: 'GUEST',
        assurance: 'LOW',
      },
      { secret: process.env.JWT_ACCESS_SECRET!, expiresIn: 300 },
    );
    await bearer(api().get('/api/v1/party/me'), professionalShaped).expect(401);
    // Um MOBILE declarado pelo cliente não muda nada.
    await bearer(api().get('/api/v1/party/me'), professionalShaped)
      .set('X-Orbit-Client', 'MOBILE')
      .expect(401);
  });

  it('erases personal data on request and leaves a pseudonymous audit trail', async () => {
    const email = `erase.${randomUUID().slice(0, 8)}@orbit.local`;
    const a = await guest();
    const challenge = await bearer(
      api().post('/api/v1/party/accounts/challenges'),
      a.accessToken,
    )
      .send({ email })
      .expect(202);
    const done = await bearer(
      api().post('/api/v1/party/accounts/complete'),
      a.accessToken,
    )
      .send({
        challengeId: challenge.body.data.challengeId,
        code: delivery.latest(email),
        ...legal,
      })
      .expect(200);
    await bearer(
      api().delete('/api/v1/party/me'),
      done.body.data.accessToken,
    ).expect(204);
    await bearer(
      api().get('/api/v1/party/me'),
      done.body.data.accessToken,
    ).expect(401);
    await api()
      .post('/api/v1/party/sessions/refresh')
      .send({ refreshToken: a.refreshToken })
      .expect(401);
    const party = await prisma.party.findUniqueOrThrow({
      where: { id: a.party.id },
    });
    expect(party).toMatchObject({ status: 'DELETED', displayName: null });
    expect(
      await prisma.partyAccount.count({ where: { normalizedEmail: email } }),
    ).toBe(0);
    expect(
      await prisma.partySession.count({ where: { partyId: a.party.id } }),
    ).toBe(0);
    const audit = await prisma.partyAuditEvent.findMany({
      where: { partyId: a.party.id },
    });
    expect(audit.map((event) => event.action)).toContain('PARTY_ERASED');
    expect(JSON.stringify(audit)).not.toContain(email);
  });

  it('exposes PostGIS only through the dedicated schema, when the image has it', async () => {
    await asRuntime({}, async (client) => {
      const available = (
        await client.query('SELECT app_postgis_available() AS ok')
      ).rows[0].ok as boolean;
      const path = (await client.query('SHOW search_path')).rows[0]
        .search_path as string;
      expect(path).not.toContain('postgis');
      if (!available) return;
      const distance = await client.query(
        `SELECT round(postgis.ST_Distance('SRID=4326;POINT(-34.88 -8.05)'::postgis.geography,
                                          'SRID=4326;POINT(-34.90 -8.06)'::postgis.geography)) AS meters,
                postgis.ST_DWithin('SRID=4326;POINT(-34.88 -8.05)'::postgis.geography,
                                   'SRID=4326;POINT(-34.90 -8.06)'::postgis.geography, 5000) AS within`,
      );
      expect(Number(distance.rows[0].meters)).toBeGreaterThan(2000);
      expect(distance.rows[0].within).toBe(true);
      await expect(
        client.query('CREATE TABLE postgis.intrusion (id int)'),
      ).rejects.toThrow(/permission denied/);
    });
  });
});
