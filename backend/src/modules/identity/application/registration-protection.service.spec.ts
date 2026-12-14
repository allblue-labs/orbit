import { Resolver } from 'node:dns/promises';
import { RegistrationProtectionService } from './registration-protection.service';

describe('pre-registration protection', () => {
  const email = 'owner@example.test';
  let service: RegistrationProtectionService;
  const result = (data: unknown) => new Response(JSON.stringify(data));

  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      FRONTEND_ORIGIN: 'https://portal.example.test',
      TURNSTILE_SECRET_KEY: 'test-secret',
    });
    jest
      .spyOn(Resolver.prototype, 'resolveMx')
      .mockResolvedValue([{ priority: 10, exchange: 'mx.example.test' }]);
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        result({
          success: true,
          hostname: 'portal.example.test',
          action: 'signup',
        }),
      );
    service = new RegistrationProtectionService();
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([undefined, '', {}, 'x'.repeat(2049)])(
    'rejects an absent or malformed token before DNS',
    async (token) => {
      await expect(service.check(email, token)).rejects.toMatchObject({
        status: 403,
        code: 'REGISTRATION_CHALLENGE_FAILED',
      });
      expect(fetch).not.toHaveBeenCalled();
      expect(Resolver.prototype.resolveMx).not.toHaveBeenCalled();
    },
  );

  it.each([
    { success: false },
    { success: true, hostname: 'other.example.test', action: 'signup' },
    { success: true, hostname: 'portal.example.test', action: 'other' },
  ])(
    'rejects failed verification or a token from a different context',
    async (verification) => {
      jest.mocked(fetch).mockResolvedValueOnce(result(verification));
      await expect(service.check(email, 'token')).rejects.toMatchObject({
        status: 403,
      });
      expect(Resolver.prototype.resolveMx).not.toHaveBeenCalled();
    },
  );

  it('sends an attested IP to Siteverify, and skips disposable domains before DNS', async () => {
    await expect(
      service.check('User@mailinator.com', 'token', '203.0.113.4'),
    ).rejects.toMatchObject({
      status: 400,
      code: 'REGISTRATION_EMAIL_DISPOSABLE',
    });
    expect(fetch).toHaveBeenCalledWith(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      expect.objectContaining({
        method: 'POST',
        body: new URLSearchParams({
          secret: 'test-secret',
          response: 'token',
          remoteip: '203.0.113.4',
        }),
      }),
    );
    expect(Resolver.prototype.resolveMx).not.toHaveBeenCalled();
  });

  it.each([
    { records: [] },
    { records: [{ priority: 0, exchange: '.' }] },
    { records: [{ priority: 0, exchange: '' }] },
  ])('requires a usable MX record', async ({ records }) => {
    jest.mocked(Resolver.prototype.resolveMx).mockResolvedValueOnce(records);
    await expect(service.check(email, 'token')).rejects.toMatchObject({
      status: 400,
      code: 'REGISTRATION_EMAIL_DOMAIN_INVALID',
    });
  });

  it('accepts an address with MX and does not send a substitute IP', async () => {
    await expect(service.check(email, 'token')).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: new URLSearchParams({ secret: 'test-secret', response: 'token' }),
      }),
    );
  });

  it('fails closed if required but the secret is missing', async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    process.env.TURNSTILE_REQUIRED = 'true';
    await expect(service.check(email, 'token')).rejects.toMatchObject({
      status: 403,
    });
  });
});
