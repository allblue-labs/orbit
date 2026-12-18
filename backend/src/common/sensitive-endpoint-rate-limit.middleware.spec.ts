import type { NextFunction, Request, Response } from 'express';
import { SensitiveEndpointRateLimitMiddleware } from './sensitive-endpoint-rate-limit.middleware';

const request = (path: string, body: unknown = {}): Request =>
  ({
    socket: { remoteAddress: '192.0.2.10' },
    headers: {},
    method: 'POST',
    path,
    body,
  }) as Request;

describe('SensitiveEndpointRateLimitMiddleware', () => {
  const check = jest.fn().mockResolvedValue(undefined);
  const middleware = new SensitiveEndpointRateLimitMiddleware({
    check,
  } as never);
  beforeEach(() => check.mockClear());
  it.each([
    '/api/v1/identity/login',
    '/api/v1/identity/email/verify',
    '/api/v1/identity/email/resend',
    '/API/V1/IDENTITY/LOGIN/',
    '/identity/password/forgot',
    '/api/v1/public/contact',
    '/identity/password/reset/validate',
    '/api/v1/billing/checkout-session',
  ])(
    'applies the shared budget without a NODE_ENV bypass: %s',
    async (path) => {
      const next = jest.fn() as NextFunction;
      await middleware.use(
        request(path, { email: '  USER@EXAMPLE.TEST ' }),
        {} as Response,
        next,
      );
      expect(check).toHaveBeenCalledWith(
        expect.any(String),
        '192.0.2.10',
        'email::user@example.test',
      );
      expect(next).toHaveBeenCalledTimes(1);
    },
  );
  it('limits Connect consumer writes per Party session and origin (CN-03)', async () => {
    const id = '01a288fc-8a2d-7d32-989a-c2b206ef049b';
    const next = jest.fn() as NextFunction;
    for (const path of [
      '/api/v1/connect/requests',
      `/api/v1/connect/requests/${id}/submit`,
      `/api/v1/connect/requests/${id}/cancel`,
      `/api/v1/connect/requests/${id}/attachments`,
    ])
      await middleware.use(
        {
          ...request(path),
          headers: { authorization: 'Bearer party-token' },
        } as Request,
        {} as Response,
        next,
      );
    expect(check).toHaveBeenCalledTimes(4);
    for (const call of check.mock.calls)
      expect(call).toEqual([
        'connect/requests',
        '192.0.2.10',
        'bearer:Bearer party-token',
      ]);
    // Caixa da empresa não entra neste orçamento.
    await middleware.use(
      request(`/api/v1/connect/company/opportunities/${id}/acknowledge`),
      {} as Response,
      next,
    );
    expect(check).toHaveBeenCalledTimes(4);
  });
  it('does not consume for unrelated APIs or GET', async () => {
    const next = jest.fn() as NextFunction;
    await middleware.use(request('/api/v1/operations'), {} as Response, next);
    await middleware.use(
      { ...request('/api/v1/identity/login'), method: 'GET' } as Request,
      {} as Response,
      next,
    );
    expect(check).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(2);
  });
  it('keeps one route budget and one canonical token budget for public approvals', async () => {
    const token = 'A'.repeat(64);
    const next = jest.fn() as NextFunction;
    await middleware.use(
      request(`/API/V1/PUBLIC/QUOTES/PROPOSALS/%41${token.slice(1)}/RESPONSE/`),
      {} as Response,
      next,
    );
    expect(check).toHaveBeenCalledWith(
      'public/quotes/response',
      '192.0.2.10',
      `token:${token}`,
    );
  });
  it('does not execute a handler when the shared store refuses', async () => {
    const next = jest.fn() as NextFunction;
    check.mockRejectedValueOnce(new Error('limited'));
    await expect(
      middleware.use(request('/identity/login'), {} as Response, next),
    ).rejects.toThrow('limited');
    expect(next).not.toHaveBeenCalled();
  });
  it.each([
    '/api/v1/identity/biometrics/webauthn/authentication/options',
    '/api/v1/portal/auth/biometrics/webauthn/authentication/options',
    '/api/v1/identity/biometrics/devices/authentication/options',
    '/api/v1/portal/auth/biometrics/devices/authentication/options',
  ])(
    'uses one challenge budget for both audiences before database work: %s',
    async (path) => {
      const next = jest.fn() as NextFunction;
      await middleware.use(request(path), {} as Response, next);
      expect(check).toHaveBeenCalledWith('passkey-challenge', '192.0.2.10');
      expect(next).toHaveBeenCalledTimes(1);
    },
  );
});
