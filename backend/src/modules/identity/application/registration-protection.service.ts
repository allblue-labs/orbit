import { Resolver } from 'node:dns/promises';
import { domainToASCII } from 'node:url';
import { Injectable } from '@nestjs/common';
import disposableEmailDomains from 'disposable-email-domains';
import { ForbiddenException, ValidationException } from '../../../exceptions';

const disposableDomains = new Set(disposableEmailDomains);
const siteverify = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

@Injectable()
export class RegistrationProtectionService {
  private readonly resolver = new Resolver({ timeout: 1_000, tries: 2 });

  async check(
    email: string,
    token: unknown,
    trustedIp?: string,
  ): Promise<void> {
    const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
    if (secret || process.env.TURNSTILE_REQUIRED === 'true') {
      const accepted = secret && (await this.verify(secret, token, trustedIp));
      if (!accepted) {
        throw new ForbiddenException(
          'Invalid signup challenge',
          'REGISTRATION_CHALLENGE_FAILED',
        );
      }
    }

    const domain = domainToASCII(
      email.slice(email.lastIndexOf('@') + 1),
    ).toLowerCase();
    for (
      let suffix = domain;
      suffix.includes('.');
      suffix = suffix.slice(suffix.indexOf('.') + 1)
    ) {
      if (disposableDomains.has(suffix)) {
        throw new ValidationException(
          'Disposable signup address',
          undefined,
          'REGISTRATION_EMAIL_DISPOSABLE',
        );
      }
    }

    // Match the Turnstile rollout so local/synthetic test addresses still work.
    if (!secret) return;
    const records = domain
      ? await this.resolver.resolveMx(domain).catch(() => [])
      : [];
    if (!records.some(({ exchange }) => exchange !== '' && exchange !== '.')) {
      throw new ValidationException(
        'Signup email domain has no usable MX',
        undefined,
        'REGISTRATION_EMAIL_DOMAIN_INVALID',
      );
    }
  }

  private async verify(
    secret: string,
    token: unknown,
    trustedIp?: string,
  ): Promise<boolean> {
    if (typeof token !== 'string' || token.length > 2048 || !token.trim())
      return false;
    try {
      const origin = new URL(process.env.FRONTEND_ORIGIN ?? '');
      const body = new URLSearchParams({ secret, response: token });
      if (trustedIp) body.set('remoteip', trustedIp);
      const response = await fetch(siteverify, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(3_000),
        redirect: 'error',
      });
      if (!response.ok) return false;
      const result = (await response.json()) as {
        success?: boolean;
        hostname?: string;
        action?: string;
      };
      return (
        result.success === true &&
        result.hostname === origin.hostname &&
        result.action === 'signup'
      );
    } catch {
      return false;
    }
  }
}
