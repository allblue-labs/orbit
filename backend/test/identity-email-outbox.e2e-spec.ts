import { IdentityRepository } from '../src/modules/identity/infrastructure/identity.repository';
import { registerVerifiedOwner } from './support/verified-owner-fixture';
import type { Prisma } from '@prisma/client';
import { AccountNoticesService } from '../src/modules/email/account-notices.service';
import { billingAccountNotices } from '../src/modules/email/billing-account-notices';
import { EmailService } from '../src/modules/email/email.service';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID, randomInt } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import { PrismaService } from '../src/database';
import {
  IdentityEmailOutbox,
  IDENTITY_EMAIL_LEASE_MS,
} from '../src/modules/identity/infrastructure/identity-email.outbox';
import { IdentityEmailWorker } from '../src/modules/identity/infrastructure/identity-email.worker';
import {
  IDENTITY_TOKEN_DELIVERY,
  type IIdentityTokenDelivery,
} from '../src/modules/identity/domain/identity.types';
import { CRYPTO_PROVIDER } from '../src/providers';
import type { ICryptoProvider } from '../src/contracts';
import { HashHelper } from '../src/helpers/foundation.helpers';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';
import { REGISTRATION_LEGAL_ACCEPTANCE } from './helpers/legal-acceptance';

jest.setTimeout(120000);
const password = 'Orbit#Email@2026';
const data = <T>(r: request.Response) => (r.body as { data: T }).data;
function signup() {
  const digits = Array.from({ length: 9 }, () => randomInt(10));
  for (let len = 9; len <= 10; len++) {
    const mod =
      (digits.reduce((s, n, i) => s + n * (len + 1 - i), 0) * 10) % 11;
    digits.push(mod === 10 ? 0 : mod);
  }
  return {
    ...REGISTRATION_LEGAL_ACCEPTANCE,
    email: `fixture.email.${randomUUID()}@orbit.local`,
    firstName: 'Owner',
    lastName: 'Email',
    password,
    organizationName: `Email ${randomUUID()}`,
    legalName: 'Email de teste',
    documentType: 'CPF',
    documentNumber: digits.join(''),
    city: 'Recife',
    street: 'Rua de teste',
    stateCode: 'PE',
    planKey: 'ESSENTIAL',
  };
}

describe('PR-07: outbox SES com HTTP, reinício e RLS real', () => {
  const apps: INestApplication<App>[] = [];
  const admin = adminPrisma();
  const sender = {
    deliver: jest
      .fn<
        ReturnType<IIdentityTokenDelivery['deliver']>,
        Parameters<IIdentityTokenDelivery['deliver']>
      >()
      .mockResolvedValue({
        status: 'SENT',
        provider: 'ses',
        providerMessageId: 'synthetic-ses-id',
      }),
  };
  let principal: {
    email: string;
    id: string;
    token: string;
    org: string;
    role: string;
    unit: string;
  };
  let crypto: ICryptoProvider;
  const http = (replica = 0) => request(apps[replica]!.getHttpServer());
  const auth = (t: request.Test) =>
    t.set('Authorization', `Bearer ${principal.token}`);
  const worker = (replica = 0) => apps[replica]!.get(IdentityEmailWorker);
  const outbox = (replica = 0) => apps[replica]!.get(IdentityEmailOutbox);
  const payload = (row: { encryptedPayload: string | null }) =>
    JSON.parse(crypto.decrypt(row.encryptedPayload!)) as {
      token: string;
      recipient: string;
    };
  const row = () =>
    admin.identityEmailDelivery.findFirstOrThrow({
      where: { purpose: { in: ['EMAIL_VERIFICATION', 'PASSWORD_RESET'] } },
      orderBy: { createdAt: 'desc' },
    });
  const forgot = (email = principal.email) =>
    http().post('/api/v1/identity/password/forgot').send({ email });
  beforeAll(async () => {
    const [db] = await admin.$queryRaw<
      { name: string }[]
    >`SELECT current_database() AS name`;
    if (
      !process.env.ORBIT_E2E_DATABASE?.startsWith('orbit_e2e_') ||
      db?.name !== process.env.ORBIT_E2E_DATABASE
    )
      throw new Error('Disposable runner required');
    process.env.JOBS_WORKER_ENABLED = 'false';
    process.env.ACCOUNT_EMAIL_NOTICES_V2_ENABLED = 'true';
    for (let n = 0; n < 2; n++) {
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(IDENTITY_TOKEN_DELIVERY)
        .useValue(sender)
        .compile();
      const app = module.createNestApplication<INestApplication<App>>();
      apps.push(app);
      configureApiVersioning(app);
      app.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.listen(0, '127.0.0.1');
    }
    crypto = apps[0]!.get<ICryptoProvider>(CRYPTO_PROVIDER);
    const input = signup();
    const registered = await registerVerifiedOwner(apps[0]!, input);
    const user = await admin.user.findUniqueOrThrow({
      where: { normalizedEmail: input.email },
    });
    const org = await admin.organization.findFirstOrThrow({
      where: { ownerUserId: user.id },
    });
    const role = await admin.role.findFirstOrThrow({
      where: { organizationId: org.id, key: 'FIELD_TECHNICIAN' },
    });
    const unit = await admin.businessUnit.findFirstOrThrow({
      where: { organizationId: org.id },
    });
    principal = {
      email: input.email,
      id: user.id,
      token: data<{ accessToken: string }>(registered).accessToken,
      org: org.id,
      role: role.id,
      unit: unit.id,
    };
  });
  beforeEach(async () => {
    await admin.user.update({
      where: { id: principal.id },
      data: { emailVerifiedAt: new Date() },
    });
    await admin.identityEmailDelivery.deleteMany();
    await admin.authRateLimitBucket.deleteMany();
    await admin.passwordResetToken.deleteMany({
      where: { userId: principal.id },
    });
    sender.deliver.mockClear();
    sender.deliver.mockResolvedValue({
      status: 'SENT',
      provider: 'ses',
      providerMessageId: 'synthetic-ses-id',
    });
  });
  afterAll(async () => {
    for (const app of apps) await app.close();
    await disconnectAdminPrisma();
  });

  it('cadastro e boas-vindas são atômicos; uma falha na fila desfaz a conta inteira', async () => {
    const input = signup();
    const fail = jest
      .spyOn(outbox(), 'enqueueIn')
      .mockRejectedValueOnce(new Error('Synthetic outbox failure'));
    try {
      await http().post('/api/v1/identity/register').send(input).expect(500);
    } finally {
      fail.mockRestore();
    }
    expect(
      await admin.user.count({ where: { normalizedEmail: input.email } }),
    ).toBe(0);
    expect(await admin.identityEmailDelivery.count()).toBe(0);
    await http().post('/api/v1/identity/register').send(input).expect(201);
    const pending = await row();
    const secret = payload(pending);
    expect(pending.purpose).toBe('EMAIL_VERIFICATION');
    expect(pending.encryptedPayload).not.toContain(secret.token);
    expect(pending.encryptedPayload).not.toContain(input.email);
    expect(
      (
        await admin.emailVerificationToken.findUniqueOrThrow({
          where: { userId: pending.userId! },
        })
      ).tokenHash,
    ).toBe(HashHelper.sha256(secret.token));
    expect(sender.deliver).not.toHaveBeenCalled();
    await worker(1).tick();
    expect((await row()).status).toBe('ACCEPTED_BY_PROVIDER');
    expect((await row()).encryptedPayload).toBeNull();
    expect(
      await admin.user.count({ where: { normalizedEmail: input.email } }),
    ).toBe(1);
  });
  it('reinício/reivindicação concorrente recupera a mensagem sem criar conta ou token novo', async () => {
    await forgot().expect(202);
    const first = await row();
    const original = payload(first);
    const claimed = await outbox().claim();
    expect(claimed?.id).toBe(first.id);
    await admin.identityEmailDelivery.update({
      where: { id: first.id },
      data: { lockedAt: new Date(Date.now() - IDENTITY_EMAIL_LEASE_MS - 1000) },
    });
    await Promise.all([worker().tick(), worker(1).tick()]);
    expect(sender.deliver).toHaveBeenCalledTimes(1);
    expect(sender.deliver).toHaveBeenCalledWith(
      'PASSWORD_RESET',
      principal.email,
      original.token,
      first.id,
    );
    const done = await row();
    expect(done.status).toBe('ACCEPTED_BY_PROVIDER');
    expect(done.attempts).toBe(2);
    expect(done.encryptedPayload).toBeNull();
    expect(
      (await outbox().finish(claimed!, 'FAILED', 'STALE_REPLICA')).count,
    ).toBe(0);
    await worker().tick();
    expect(sender.deliver).toHaveBeenCalledTimes(1);
  });
  it('a mesma intenção é idempotente mesmo quando gravada novamente', async () => {
    await forgot().expect(202);
    const queued = await row();
    const secret = payload(queued);
    const runtime = apps[0]!.get(PrismaService);
    await runtime.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.user_id', ${principal.id}, true)`;
      await outbox().enqueueIn(tx, {
        purpose: 'PASSWORD_RESET',
        recipient: secret.recipient,
        token: secret.token,
        userId: principal.id,
        expiresAt: queued.expiresAt,
      });
    });
    expect(await admin.identityEmailDelivery.count()).toBe(1);
    await Promise.all([worker().tick(), worker(1).tick()]);
    expect(sender.deliver).toHaveBeenCalledTimes(1);
  });
  it('falha temporária persiste backoff; réplica posterior reaproveita o token', async () => {
    await forgot().expect(202);
    const queued = await row();
    const original = payload(queued);
    sender.deliver.mockResolvedValueOnce({
      status: 'FAILED',
      provider: 'ses',
      code: 'SES_THROTTLED',
      retryable: true,
    });
    await worker().tick();
    const retry = await row();
    expect(retry.status).toBe('PENDING');
    expect(retry.availableAt.getTime()).toBeGreaterThan(Date.now());
    await admin.identityEmailDelivery.update({
      where: { id: queued.id },
      data: { availableAt: new Date(0) },
    });
    await worker(1).tick();
    expect((await row()).status).toBe('ACCEPTED_BY_PROVIDER');
    expect(sender.deliver.mock.calls.map((c) => c[2])).toEqual([
      original.token,
      original.token,
    ]);
  });
  it('falha permanente encerra e elimina o segredo recuperável', async () => {
    await forgot().expect(202);
    sender.deliver.mockResolvedValueOnce({
      status: 'FAILED',
      provider: 'ses',
      code: 'SES_MESSAGE_REJECTED',
      retryable: false,
    });
    await worker().tick();
    expect((await row()).status).toBe('FAILED');
    expect((await row()).encryptedPayload).toBeNull();
    await worker(1).tick();
    expect(sender.deliver).toHaveBeenCalledTimes(1);
  });
  it('recuperação mantém resposta neutra e rollback não destrói o token anterior', async () => {
    await forgot().expect(202);
    const previous = await row();
    const fail = jest
      .spyOn(outbox(), 'enqueueIn')
      .mockRejectedValueOnce(new Error('SECRET_CANARY'));
    let existing: request.Response;
    try {
      existing = await forgot().expect(202);
    } finally {
      fail.mockRestore();
    }
    const absent = await forgot(`missing.${randomUUID()}@orbit.local`).expect(
      202,
    );
    expect(data<unknown>(existing!)).toEqual(data<unknown>(absent));
    expect(await admin.identityEmailDelivery.count()).toBe(1);
    expect(
      (
        await admin.passwordResetToken.findFirstOrThrow({
          where: { userId: principal.id },
        })
      ).tokenHash,
    ).toBe(previous.tokenHash);
  });
  it('recuperação não permite reutilizar o mesmo link após salvar a senha', async () => {
    await forgot().expect(202);
    const token = payload(await row()).token;
    try {
      await http()
        .post('/api/v1/identity/password/reset')
        .send({ token, password })
        .expect(204);
      const saved = await admin.credential.findUniqueOrThrow({
        where: { userId: principal.id },
      });
      for (let attempt = 0; attempt < 3; attempt++) {
        await http(1)
          .post('/api/v1/identity/password/reset')
          .send({ token, password: 'Senha#Replay@2026' })
          .expect(400);
      }
      expect(
        (
          await admin.credential.findUniqueOrThrow({
            where: { userId: principal.id },
          })
        ).passwordHash,
      ).toBe(saved.passwordHash);
      expect(
        (
          await admin.passwordResetToken.findFirstOrThrow({
            where: { userId: principal.id },
          })
        ).usedAt,
      ).not.toBeNull();
    } finally {
      const login = await http()
        .post('/api/v1/identity/login')
        .send({ email: principal.email, password, client: 'WEB' })
        .expect(200);
      principal.token = data<{ accessToken: string }>(login).accessToken;
    }
  });
  it('o link vale por 3h; verificar não o consome e a expiração legada não amplia o prazo', async () => {
    const now = Date.now();
    await forgot().expect(202);
    const token = payload(await row()).token;
    const reset = await admin.passwordResetToken.findFirstOrThrow({
      where: { userId: principal.id },
    });
    expect(reset.expiresAt.getTime()).toBeGreaterThanOrEqual(
      now + 3 * 60 * 60_000,
    );
    expect(reset.expiresAt.getTime()).toBeLessThanOrEqual(
      Date.now() + 3 * 60 * 60_000,
    );
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await http()
        .post('/api/v1/identity/password/reset/validate')
        .send({ token })
        .expect(204);
      expect(response.headers['cache-control']).toBe('no-store');
    }
    expect(
      (
        await admin.passwordResetToken.findUniqueOrThrow({
          where: { id: reset.id },
        })
      ).usedAt,
    ).toBeNull();
    await admin.passwordResetToken.update({
      where: { id: reset.id },
      data: { createdAt: new Date(Date.now() - (3 * 60 * 60_000 - 60_000)) },
    });
    await http()
      .post('/api/v1/identity/password/reset/validate')
      .send({ token })
      .expect(204);
    await admin.passwordResetToken.update({
      where: { id: reset.id },
      data: { createdAt: new Date(Date.now() - 3 * 60 * 60_000 - 1000) },
    });
    for (const path of ['validate', 'consume']) {
      const response = await http()
        .post(
          `/api/v1/identity/password/reset${path === 'validate' ? '/validate' : ''}`,
        )
        .send(path === 'validate' ? { token } : { token, password })
        .expect(400);
      expect(response.body).toMatchObject({
        error: {
          code: 'PASSWORD_RESET_INVALID',
          message:
            'Este link de recuperação é inválido, expirou ou já foi utilizado. Solicite um novo link.',
        },
      });
    }
    // Bypass the service's precheck to prove the atomic DB claim has its own age ceiling.

    await expect(
      apps[0]!
        .get(IdentityRepository)
        .consumePasswordReset(reset.id, principal.id, 'UNREACHABLE_HASH'),
    ).rejects.toMatchObject({ code: 'PASSWORD_RESET_INVALID' });
    expect(
      (
        await admin.passwordResetToken.findUniqueOrThrow({
          where: { id: reset.id },
        })
      ).usedAt,
    ).toBeNull();
  });
  it('somente uma réplica consome o link em requisições simultâneas e as sessões antigas são revogadas', async () => {
    await forgot().expect(202);
    const token = payload(await row()).token;
    try {
      const attempts = await Promise.all(
        [0, 1].map((replica) =>
          http(replica)
            .post('/api/v1/identity/password/reset')
            .send({ token, password }),
        ),
      );
      expect(attempts.map((r) => r.status).sort()).toEqual([204, 400]);
      await http()
        .post('/api/v1/identity/password/reset/validate')
        .send({ token })
        .expect(400);
      await auth(http().get('/api/v1/identity/me')).expect(401);
      expect(
        await admin.session.count({
          where: { userId: principal.id, revokedAt: null },
        }),
      ).toBe(0);
    } finally {
      const login = await http()
        .post('/api/v1/identity/login')
        .send({ email: principal.email, password, client: 'WEB' })
        .expect(200);
      principal.token = data<{ accessToken: string }>(login).accessToken;
    }
  });
  it('um reenvio permitido invalida o link anterior e conta desativada não aceita recuperação', async () => {
    await forgot().expect(202);
    const oldToken = payload(await row()).token;
    await admin.passwordResetToken.updateMany({
      where: { userId: principal.id },
      data: { createdAt: new Date(Date.now() - 61000) },
    });
    await forgot().expect(202);
    const newToken = payload(await row()).token;
    expect(newToken).not.toBe(oldToken);
    await http()
      .post('/api/v1/identity/password/reset/validate')
      .send({ token: oldToken })
      .expect(400);
    await http()
      .post('/api/v1/identity/password/reset/validate')
      .send({ token: newToken })
      .expect(204);
    await admin.user.update({
      where: { id: principal.id },
      data: { status: 'INACTIVE' },
    });
    try {
      await http()
        .post('/api/v1/identity/password/reset/validate')
        .send({ token: newToken })
        .expect(400);
      await http()
        .post('/api/v1/identity/password/reset')
        .send({ token: newToken, password })
        .expect(400);
    } finally {
      await admin.user.update({
        where: { id: principal.id },
        data: { status: 'ACTIVE' },
      });
    }
  });
  it.each(['expired', 'used', 'replaced', 'disabled'] as const)(
    'não envia recuperação %s',
    async (reason) => {
      await forgot().expect(202);
      const queued = await row();
      const original = payload(queued);
      if (reason === 'expired')
        await admin.passwordResetToken.updateMany({
          where: { userId: principal.id },
          data: { expiresAt: new Date(0) },
        });
      if (reason === 'used')
        await http()
          .post('/api/v1/identity/password/reset')
          .send({ token: original.token, password })
          .expect(204);
      if (reason === 'replaced') {
        await admin.passwordResetToken.updateMany({
          where: { userId: principal.id },
          data: { createdAt: new Date(Date.now() - 61000) },
        });
        await forgot().expect(202);
        await admin.identityEmailDelivery.deleteMany({
          where: { id: { not: queued.id } },
        });
      }
      if (reason === 'disabled')
        await admin.user.update({
          where: { id: principal.id },
          data: { status: 'INACTIVE' },
        });
      try {
        await worker().tick();
        expect((await row()).status).toBe('SKIPPED');
        expect(sender.deliver).not.toHaveBeenCalled();
      } finally {
        if (reason === 'used') {
          const login = await http()
            .post('/api/v1/identity/login')
            .send({ email: principal.email, password, client: 'WEB' })
            .expect(200);
          principal.token = data<{ accessToken: string }>(login).accessToken;
        }
        if (reason === 'disabled')
          await admin.user.update({
            where: { id: principal.id },
            data: { status: 'ACTIVE' },
          });
      }
    },
  );
  it('convites e membros, mesmo com e-mail real, usam links manuais e não geram e-mail transacional', async () => {
    const invited = await auth(http().post('/api/v1/identity/invitations'))
      .send({
        email: `inv.${randomUUID()}@example.com`,
        roleId: principal.role,
      })
      .expect(201);
    const inviteId = data<{ id: string }>(invited).id;
    await auth(
      http().post(`/api/v1/identity/invitations/${inviteId}/resend`),
    ).expect(201);
    await auth(
      http().delete(`/api/v1/identity/invitations/${inviteId}`),
    ).expect(204);
    for (const domain of ['orbit.local', 'example.com']) {
      const email = `fixture.member.email.${randomUUID()}@${domain}`;
      const member = await auth(
        http().post('/api/v1/organizations/current/team/members'),
      )
        .send({
          email,
          firstName: 'Técnico',
          lastName: 'Email',
          roleId: principal.role,
          businessUnitIds: [principal.unit],
        })
        .expect(201);
      const id = data<{ member: { userId: string } }>(member).member.userId;
      expect(
        await admin.accountEmailOwner.findUnique({ where: { userId: id } }),
      ).toBeNull();
      expect(
        await admin.emailVerificationToken.count({ where: { userId: id } }),
      ).toBe(0);
      const link = await auth(
        http().post(
          `/api/v1/organizations/current/team/members/${id}/password-link`,
        ),
      ).expect(201);
      expect(
        data<{ emailSent: boolean; emailQueued: boolean; link: string }>(link),
      ).toMatchObject({
        emailSent: false,
        emailQueued: false,
        link: expect.any(String) as unknown,
      });
      await forgot(email).expect(202);
    }
    expect(await admin.identityEmailDelivery.count()).toBe(0);
    await worker().tick();
    expect(sender.deliver).not.toHaveBeenCalled();
  });

  it('owner original tem proveniência persistida e reenvios respeitam cooldown e orçamento sem invalidar o último link', async () => {
    await admin.user.update({
      where: { id: principal.id },
      data: { emailVerifiedAt: null },
    });
    expect(
      await admin.accountEmailOwner.findUnique({
        where: { userId: principal.id },
      }),
    ).toMatchObject({ registrationOrganizationId: principal.org });
    const resend = () =>
      http()
        .post('/api/v1/identity/email/resend')
        .send({ email: principal.email });
    for (let i = 0; i < 7; i++) {
      await admin.emailVerificationToken.updateMany({
        where: { userId: principal.id },
        data: { createdAt: new Date(Date.now() - 61000) },
      });
      await resend().expect(202);
    }
    const deliveries = await admin.identityEmailDelivery.findMany({
      where: { userId: principal.id, purpose: 'EMAIL_VERIFICATION' },
      orderBy: { createdAt: 'desc' },
    });
    expect(deliveries).toHaveLength(5);
    expect(
      await admin.emailVerificationToken.findUnique({
        where: { userId: principal.id },
      }),
    ).toMatchObject({ tokenHash: deliveries[0]!.tokenHash });
    await forgot().expect(202);
    await forgot().expect(202);
    expect(
      await admin.identityEmailDelivery.count({
        where: { userId: principal.id, purpose: 'PASSWORD_RESET' },
      }),
    ).toBe(1);
  });
  it('alteração efetiva da senha persiste somente um aviso de segurança e não inclui senha no payload', async () => {
    const changed = 'Orbit#Changed@2026';
    await auth(http().post('/api/v1/identity/me/password'))
      .send({ currentPassword: password, newPassword: changed })
      .expect(204);
    try {
      const notice = await admin.identityEmailDelivery.findFirstOrThrow({
        where: { userId: principal.id, purpose: 'PASSWORD_CHANGED' },
      });
      const decoded = crypto.decrypt(notice.encryptedPayload!);
      expect(decoded).not.toContain(password);
      expect(decoded).not.toContain(changed);
      expect(decoded).not.toContain('passwordHash');
      const prepared = await apps[0]!
        .get(AccountNoticesService)
        .prepare({ ...notice, leaseId: 'test' }, {});
      expect(prepared?.subject).toContain('senha');
      expect(prepared?.text).toContain('/perfil');
    } finally {
      await auth(http().post('/api/v1/identity/me/password'))
        .send({ currentPassword: changed, newPassword: password })
        .expect(204);
    }
    expect(
      await admin.identityEmailDelivery.count({
        where: { userId: principal.id, purpose: 'PASSWORD_CHANGED' },
      }),
    ).toBe(1);
  });
  it('lembra em D-5 e D-1, sem repetir o mesmo lembrete entre réplicas', async () => {
    const sub = await admin.organizationSubscription.findFirstOrThrow({
      where: {
        organizationId: principal.org,
        endedAt: null,
        status: 'TRIALING',
      },
    });
    const day = 24 * 60 * 60_000;
    const notices = apps.map((app) => app.get(AccountNoticesService));
    const now = new Date();
    const end = new Date(now.getTime() + 5 * day);
    const where = { userId: principal.id, purpose: 'TRIAL_ENDING' };
    await admin.organizationSubscription.update({
      where: { id: sub.id },
      data: { trialEndsAt: end, currentPeriodEnd: end },
    });
    try {
      await Promise.all(notices.map((notice) => notice.scan(now)));
      const first = await admin.identityEmailDelivery.findMany({ where });
      expect(first).toHaveLength(1);
      const { data } = JSON.parse(
        crypto.decrypt(first[0]!.encryptedPayload!),
      ) as { data: Record<string, unknown> };
      expect(
        (await notices[0]!.prepare({ ...first[0]!, leaseId: 'test' }, data))
          ?.subject,
      ).toContain('5 dias');
      await admin.identityEmailDelivery.update({
        where: { id: first[0]!.id },
        data: { createdAt: new Date(now.getTime() - 4 * day) },
      });
      await Promise.all(
        notices.map((notice) => notice.scan(new Date(now.getTime() + 4 * day))),
      );
      expect(await admin.identityEmailDelivery.count({ where })).toBe(2);
    } finally {
      await admin.identityEmailDelivery.deleteMany({ where });
      await admin.organizationSubscription.update({
        where: { id: sub.id },
        data: {
          trialEndsAt: sub.trialEndsAt,
          currentPeriodEnd: sub.currentPeriodEnd,
        },
      });
    }
  });
  it('persiste o aceite e a revogação de ofertas do proprietário inicial', async () => {
    const path = '/api/v1/identity/me/promotion-email';
    expect(data(await auth(http().get(path)).expect(200))).toEqual({
      eligible: true,
      enabled: false,
    });
    expect(
      data(await auth(http().put(path)).send({ enabled: true }).expect(200)),
    ).toEqual({ eligible: true, enabled: true });
    expect(
      data(await auth(http().put(path)).send({ enabled: false }).expect(200)),
    ).toEqual({ eligible: true, enabled: false });
  });
  it('substitui a pendência pelo pagamento confirmado e mantém o vínculo da fatura ao inquilino', async () => {
    const sub = await admin.organizationSubscription.findFirstOrThrow({
      where: { organizationId: principal.org, endedAt: null },
    });
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60_000);
    const invoice = await admin.billingInvoice.create({
      data: {
        organizationId: principal.org,
        subscriptionId: sub.id,
        provider: 'STRIPE',
        mode: 'TEST',
        providerInvoiceId: `in_${randomUUID()}`,
        status: 'OPEN',
        currency: 'brl',
        subtotalMinor: 9900,
        totalMinor: 9900,
        discountMinor: 0,
        taxMinor: 0,
        amountDueMinor: 9900,
        amountPaidMinor: 0,
        amountRemainingMinor: 9900,
        creditNotesMinor: 0,
        attempted: true,
        attemptCount: 1,
        billingReason: 'subscription_cycle',
        collectionMethod: 'send_invoice',
        dueAt: yesterday,
        periodStart: sub.currentPeriodStart,
        periodEnd: sub.currentPeriodEnd,
        providerCreatedAt: yesterday,
        providerObservedAt: now,
      },
    });
    const prior = process.env.ACCOUNT_PAYMENT_EMAILS_FROM;
    process.env.ACCOUNT_PAYMENT_EMAILS_FROM = new Date(
      yesterday.getTime() - 1000,
    ).toISOString();
    const notices = (organizationId: string) =>
      apps[0]!.get(PrismaService).$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
        return billingAccountNotices(tx, principal.org, 'TEST', sub.id, now);
      });
    try {
      expect(await notices(randomUUID())).toEqual([]);
      expect(await notices(principal.org)).toMatchObject([
        { purpose: 'PAYMENT_OVERDUE', eventKey: invoice.id },
      ]);
      const receipt = 'https://invoice.stripe.com/i/acct_example/test_receipt';
      await admin.billingInvoice.update({
        where: { id: invoice.id },
        data: {
          status: 'PAID',
          paidAt: now,
          amountPaidMinor: 9900,
          amountRemainingMinor: 0,
          hostedInvoiceUrl: receipt,
        },
      });
      expect(await notices(principal.org)).toMatchObject([
        { purpose: 'PAYMENT_RECEIVED', eventKey: invoice.id, receipt },
      ]);
    } finally {
      if (prior === undefined) delete process.env.ACCOUNT_PAYMENT_EMAILS_FROM;
      else process.env.ACCOUNT_PAYMENT_EMAILS_FROM = prior;
      await admin.billingInvoice.delete({ where: { id: invoice.id } });
    }
  });
  it('aviso de plano vencido é deduplicado entre réplicas e cancelado se houver reativação antes do envio', async () => {
    const user = await admin.user.findUniqueOrThrow({
      where: { id: principal.id },
    });
    const sub = await admin.organizationSubscription.findFirstOrThrow({
      where: { organizationId: principal.org, endedAt: null },
    });
    const day = 86400000;
    await admin.user.update({
      where: { id: principal.id },
      data: { emailVerifiedAt: new Date() },
    });
    await admin.organizationSubscription.update({
      where: { id: sub.id },
      data: {
        status: 'CANCELED',
        currentPeriodStart: new Date(Date.now() - 32 * day),
        currentPeriodEnd: new Date(Date.now() - 2 * day),
        graceStartsAt: null,
        graceEndsAt: null,
        endedAt: new Date(Date.now() - 2 * day),
      },
    });
    try {
      await Promise.all([
        apps[0]!.get(AccountNoticesService).scan(),
        apps[1]!.get(AccountNoticesService).scan(),
      ]);
      const notices = await admin.identityEmailDelivery.findMany({
        where: { userId: principal.id, purpose: 'PLAN_EXPIRED' },
      });
      expect(notices).toHaveLength(1);
      await admin.organizationSubscription.update({
        where: { id: sub.id },
        data: {
          status: sub.status,
          currentPeriodStart: sub.currentPeriodStart,
          currentPeriodEnd: sub.currentPeriodEnd,
          endedAt: sub.endedAt,
          graceStartsAt: sub.graceStartsAt,
          graceEndsAt: sub.graceEndsAt,
        },
      });
      const send = jest.spyOn(apps[0]!.get(EmailService), 'send');
      try {
        await worker().tick();
        expect(
          await admin.identityEmailDelivery.findUnique({
            where: { id: notices[0]!.id },
          }),
        ).toMatchObject({
          status: 'SKIPPED',
          lastErrorCode: 'NOTICE_NO_LONGER_CURRENT',
        });
        expect(send).not.toHaveBeenCalled();
      } finally {
        send.mockRestore();
      }
    } finally {
      await admin.user.update({
        where: { id: principal.id },
        data: { emailVerifiedAt: user.emailVerifiedAt },
      });
      await admin.organizationSubscription.update({
        where: { id: sub.id },
        data: {
          status: sub.status,
          currentPeriodStart: sub.currentPeriodStart,
          currentPeriodEnd: sub.currentPeriodEnd,
          endedAt: sub.endedAt,
          graceStartsAt: sub.graceStartsAt,
          graceEndsAt: sub.graceEndsAt,
        },
      });
    }
  });

  it('consolida limites reais em um aviso por período e descarta o aviso depois da adequação', async () => {
    const user = await admin.user.findUniqueOrThrow({
      where: { id: principal.id },
    });
    const sub = await admin.organizationSubscription.findFirstOrThrow({
      where: { organizationId: principal.org, endedAt: null },
    });
    const snapshot = sub.entitlementsSnapshot as Prisma.JsonObject;
    const allocation = snapshot.allocation as Prisma.JsonObject;
    const customers: string[] = [];
    await admin.user.update({
      where: { id: principal.id },
      data: { emailVerifiedAt: new Date() },
    });
    await admin.organizationSubscription.update({
      where: { id: sub.id },
      data: {
        entitlementsSnapshot: {
          ...snapshot,
          allocation: { ...allocation, ACTIVE_CUSTOMERS: 1 },
        },
      },
    });
    try {
      await apps[0]!.get(AccountNoticesService).scan();
      expect(
        await admin.identityEmailDelivery.count({
          where: { userId: principal.id, purpose: 'PLAN_LIMIT_REACHED' },
        }),
      ).toBe(0);
      for (let n = 0; n < 2; n++)
        customers.push(
          (
            await admin.customer.create({
              data: {
                organizationId: principal.org,
                legalName: 'Limit fixture',
              },
            })
          ).id,
        );
      await Promise.all([
        apps[0]!.get(AccountNoticesService).scan(),
        apps[1]!.get(AccountNoticesService).scan(),
      ]);
      const notices = await admin.identityEmailDelivery.findMany({
        where: { userId: principal.id, purpose: 'PLAN_LIMIT_REACHED' },
      });
      expect(notices).toHaveLength(1);
      const decoded = JSON.parse(
        crypto.decrypt(notices[0]!.encryptedPayload!),
      ) as { data: Record<string, unknown> };
      const prepared = await apps[0]!
        .get(AccountNoticesService)
        .prepare({ ...notices[0]!, leaseId: 'test' }, decoded.data);
      expect(prepared?.text).toContain('clientes ativos');
      expect(prepared?.text).not.toContain('ACTIVE_CUSTOMERS');
      await admin.customer.deleteMany({ where: { id: { in: customers } } });
      await worker().tick();
      expect(
        await admin.identityEmailDelivery.findUnique({
          where: { id: notices[0]!.id },
        }),
      ).toMatchObject({
        status: 'SKIPPED',
        lastErrorCode: 'NOTICE_NO_LONGER_CURRENT',
      });
    } finally {
      await admin.customer.deleteMany({ where: { id: { in: customers } } });
      await admin.user.update({
        where: { id: principal.id },
        data: { emailVerifiedAt: user.emailVerifiedAt },
      });
      await admin.organizationSubscription.update({
        where: { id: sub.id },
        data: { entitlementsSnapshot: snapshot },
      });
    }
  });
  it('RLS não expõe a fila a requisições nem usa privilégio de worker em tabelas de tenant', async () => {
    await forgot().expect(202);
    const runtime = apps[0]!.get(PrismaService);
    expect(await runtime.identityEmailDelivery.findMany()).toEqual([]);
    await runtime.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.identity_email_worker','true',true)`;
      expect(await tx.identityEmailDelivery.count()).toBe(1);
      expect(
        await tx.organization.findMany({ where: { id: principal.org } }),
      ).toEqual([]);
    });
    const foreign = await admin.user.create({
      data: {
        email: `fixture.foreign.${randomUUID()}@orbit.local`,
        normalizedEmail: `fixture.other.${randomUUID()}@orbit.local`,
        displayName: 'Foreign',
        firstName: 'Foreign',
        lastName: 'User',
      },
    });
    await expect(
      runtime.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.user_id',${principal.id},true)`;
        await tx.identityEmailDelivery.create({
          data: {
            id: randomUUID(),
            purpose: 'PASSWORD_RESET',
            userId: foreign.id,
            tokenHash: HashHelper.sha256('synthetic-private-token'),
            encryptedPayload: 'synthetic-encrypted-payload',
            expiresAt: new Date(Date.now() + 60000),
          },
        });
      }),
    ).rejects.toThrow();
  });
});
