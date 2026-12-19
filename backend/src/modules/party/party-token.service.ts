import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { HashHelper } from '../../helpers/foundation.helpers';
import { EnvironmentProvider } from '../../providers';
import {
  PARTY_SESSION_POLICY,
  type PartyAccessClaims,
  type PartyAssurance,
  type PartyKind,
} from './party.types';

/**
 * Credenciais do Party.
 *
 * O access token é um JWT curto com chave, emissor e audiência próprios:
 * derivados do segredo raiz, mas nunca aceitos pelo guard profissional nem
 * pelo do portal (e vice-versa). O refresh é opaco, aleatório (384 bits) e só
 * o SHA-256 dele vai para o banco.
 */
@Injectable()
export class PartyTokenService {
  static readonly REFRESH_PREFIX = 'pr_';
  private readonly secret: string;
  private readonly codeKey: Buffer;
  private readonly issuer: string;
  private readonly audience: string;

  constructor(
    private readonly jwt: JwtService,
    environment: EnvironmentProvider,
  ) {
    const rootSecret =
      process.env.NODE_ENV === 'test'
        ? (environment.getOptional('JWT_ACCESS_SECRET') ??
          'test-only-jwt-secret-at-least-32-bytes')
        : environment.get('JWT_ACCESS_SECRET');
    this.secret = createHmac('sha256', rootSecret)
      .update('orbit/party/access/v1')
      .digest('base64url');
    this.codeKey = createHmac('sha256', rootSecret)
      .update('orbit/party/challenge/v1')
      .digest();
    this.issuer = `${environment.getOptional('JWT_ISSUER') ?? 'orbit-api'}:party`;
    this.audience = `${environment.getOptional('JWT_AUDIENCE') ?? 'orbit'}:party`;
  }

  signAccess(input: {
    partyId: string;
    sessionId: string;
    kind: PartyKind;
    assurance: PartyAssurance;
  }): Promise<string> {
    const claims: PartyAccessClaims = {
      sub: input.partyId,
      sid: input.sessionId,
      actorType: 'PARTY',
      type: 'party_access',
      kind: input.kind,
      assurance: input.assurance,
    };
    return this.jwt.signAsync(claims, {
      secret: this.secret,
      issuer: this.issuer,
      audience: this.audience,
      expiresIn: PARTY_SESSION_POLICY.accessTokenTtlSeconds,
    });
  }

  verifyAccess(token: string): Promise<PartyAccessClaims> {
    return this.jwt.verifyAsync<PartyAccessClaims>(token, {
      secret: this.secret,
      issuer: this.issuer,
      audience: this.audience,
      algorithms: ['HS256'],
    });
  }

  generateRefreshToken(): string {
    return `${PartyTokenService.REFRESH_PREFIX}${randomBytes(48).toString('base64url')}`;
  }

  /** Formato aceito antes de qualquer consulta: evita trabalho com lixo. */
  isWellFormedRefresh(token: string): boolean {
    return /^pr_[A-Za-z0-9_-]{64}$/.test(token);
  }

  hashRefresh(token: string): string {
    return HashHelper.sha256(token);
  }

  generateNonce(): string {
    return randomBytes(32).toString('base64url');
  }

  hashNonce(nonce: string): string {
    return HashHelper.sha256(`orbit/party/nonce/v1:${nonce}`);
  }

  /** Código de 6 dígitos, uniforme. */
  generateCode(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  /**
   * HMAC com chave do servidor: um vazamento da tabela de desafios não permite
   * testar os 10⁶ códigos offline. Amarrado ao desafio, não se reaproveita.
   */
  hashCode(challengeId: string, code: string): string {
    return createHmac('sha256', this.codeKey)
      .update(`${challengeId}:${code}`)
      .digest('hex');
  }
}
