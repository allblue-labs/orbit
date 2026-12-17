import { Inject, Injectable, Logger } from '@nestjs/common';
import { LEGAL_DOCUMENT_VERSION } from '../../contracts/modules/legal/legal.read-models';
import {
  ConflictException,
  ServiceUnavailableException,
  UnauthorizedException,
  ValidationException,
} from '../../exceptions';
import { generateUuidV7 } from '../../utils';
import {
  PartyAttestationService,
  type AttestationEvidence,
} from './party-attestation';
import { PartyRepository } from './party.repository';
import { PartyTokenService } from './party-token.service';
import {
  PARTY_CODE_DELIVERY,
  PARTY_SESSION_POLICY as POLICY,
  daysFromNow,
  type PartyActor,
  type PartyAssurance,
  type PartyCodeDelivery,
  type PartyConversionOutcome,
  type PartyKind,
  type PartyMapTheme,
  type PartyPlatform,
} from './party.types';
import type {
  PartyAccountChallengeReadModel,
  PartyAccountCompletionReadModel,
  PartyAttestationChallengeReadModel,
  PartyMeReadModel,
  PartySessionReadModel,
} from './party.read-models';

const SESSION_INVALID = 'PARTY_SESSION_INVALID';

/** Mesmo critério de normalização do restante do Orbit. */
export function normalizePartyEmail(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase('en-US');
}

@Injectable()
export class PartyService {
  private readonly logger = new Logger(PartyService.name);

  constructor(
    private readonly repository: PartyRepository,
    private readonly tokens: PartyTokenService,
    private readonly attestation: PartyAttestationService,
    @Inject(PARTY_CODE_DELIVERY) private readonly delivery: PartyCodeDelivery,
  ) {}

  async createAttestationChallenge(
    platform: PartyPlatform,
  ): Promise<PartyAttestationChallengeReadModel> {
    const id = generateUuidV7();
    const nonce = this.tokens.generateNonce();
    const expiresAt = new Date(
      Date.now() + POLICY.attestationChallengeTtlSeconds * 1000,
    );
    await this.repository.createAttestationChallenge(
      id,
      this.tokens.hashNonce(nonce),
      expiresAt,
    );
    return {
      challengeId: id,
      nonce,
      expiresAt: expiresAt.toISOString(),
      attestationAvailable: this.attestation.configuredFor(platform),
    };
  }

  async createGuestSession(input: {
    platform: PartyPlatform;
    challengeId?: string;
    nonce?: string;
    attestation?: AttestationEvidence;
  }): Promise<PartySessionReadModel> {
    // O nonce é consumido antes da verificação: prova reaproveitada não passa.
    let nonce: string | null = null;
    if (input.challengeId && input.nonce) {
      const consumed = await this.repository.consumeAttestationChallenge(
        input.challengeId,
        this.tokens.hashNonce(input.nonce),
      );
      nonce = consumed ? input.nonce : null;
    }
    const assessment = await this.attestation.assess(
      input.platform,
      input.attestation,
      nonce,
    );
    const partyId = generateUuidV7();
    const sessionId = generateUuidV7();
    const refreshToken = this.tokens.generateRefreshToken();
    const now = Date.now();
    const idle = daysFromNow(POLICY.guestIdleDays, now);
    const absolute = daysFromNow(POLICY.guestAbsoluteDays, now);
    await this.repository.createGuest({
      partyId,
      sessionId,
      familyId: generateUuidV7(),
      refreshHash: this.tokens.hashRefresh(refreshToken),
      platform: input.platform,
      assurance: assessment.assurance,
      attestationProvider: assessment.provider,
      idleExpiresAt: idle,
      absoluteExpiresAt: absolute,
    });
    return this.session({
      partyId,
      sessionId,
      kind: 'GUEST',
      assurance: assessment.assurance,
      refreshToken,
      refreshExpiresAt: idle,
    });
  }

  /**
   * Rotação de refresh.
   *  - atual: gira e devolve o novo par;
   *  - anterior dentro da graça (resposta perdida): gira de novo;
   *  - anterior fora da graça, ou sessão revogada sendo reapresentada: reuso.
   *    A família inteira é revogada e o cliente volta a ser visitante novo.
   */
  async refresh(refreshToken: string): Promise<PartySessionReadModel> {
    if (!this.tokens.isWellFormedRefresh(refreshToken))
      throw this.invalidSession();
    const presented = this.tokens.hashRefresh(refreshToken);
    const record = await this.repository.findRefresh(presented);
    if (!record) throw this.invalidSession();
    const now = Date.now();
    const inGrace =
      record.matched === 'PREVIOUS' &&
      record.previousValidUntil !== null &&
      record.previousValidUntil.getTime() >= now;
    if (record.matched === 'PREVIOUS' && !inGrace) {
      await this.repository.revokeFamily(record.familyId, 'REFRESH_REUSE');
      this.logger.warn('Party refresh token reuse detected; family revoked');
      throw this.invalidSession();
    }
    if (
      record.revokedAt ||
      record.partyStatus !== 'ACTIVE' ||
      record.idleExpiresAt.getTime() <= now ||
      record.absoluteExpiresAt.getTime() <= now
    )
      throw this.invalidSession();
    const next = this.tokens.generateRefreshToken();
    const idle = daysFromNow(
      record.partyKind === 'ACCOUNT'
        ? POLICY.accountIdleDays
        : POLICY.guestIdleDays,
      now,
    );
    const rotated = await this.repository.rotate(
      record.sessionId,
      presented,
      this.tokens.hashRefresh(next),
      idle,
      POLICY.refreshGraceSeconds,
    );
    if (!rotated) throw this.invalidSession();
    return this.session({
      partyId: record.partyId,
      sessionId: record.sessionId,
      kind: record.partyKind,
      assurance: record.assurance,
      refreshToken: next,
      refreshExpiresAt:
        idle < record.absoluteExpiresAt ? idle : record.absoluteExpiresAt,
    });
  }

  logout(actor: PartyActor): Promise<void> {
    return this.repository.revokeSession(actor.sessionId, actor.partyId);
  }

  async me(actor: PartyActor): Promise<PartyMeReadModel> {
    const profile = await this.repository.profile();
    if (!profile) throw this.invalidSession();
    return {
      actorType: 'PARTY',
      party: {
        id: profile.id,
        kind: profile.kind,
        email: profile.email,
        createdAt: profile.createdAt.toISOString(),
      },
      session: { id: actor.sessionId, assurance: actor.assurance },
      preferences: {
        mapTheme: profile.mapTheme ?? 'SYSTEM',
        homeAreaCode: profile.homeAreaCode,
      },
    };
  }

  async savePreferences(
    actor: PartyActor,
    input: { mapTheme: PartyMapTheme; homeAreaCode?: string | null },
  ): Promise<PartyMeReadModel> {
    await this.repository.savePreferences(actor.partyId, {
      mapTheme: input.mapTheme,
      homeAreaCode: input.homeAreaCode ?? null,
    });
    return this.me(actor);
  }

  /**
   * Envia o código de verificação. A resposta é a mesma exista ou não conta
   * para o e-mail: não serve para descobrir quem usa o Orbit Connect.
   */
  async requestAccountChallenge(
    actor: PartyActor,
    email: string,
  ): Promise<PartyAccountChallengeReadModel> {
    if (!this.delivery.connected)
      throw new ServiceUnavailableException(
        'A criação de conta está temporariamente indisponível. Continue explorando e tente mais tarde.',
        'PARTY_ACCOUNT_UNAVAILABLE',
      );
    const normalizedEmail = normalizePartyEmail(email);
    const id = generateUuidV7();
    const code = this.tokens.generateCode();
    const expiresAt = new Date(
      Date.now() + POLICY.accountCodeTtlSeconds * 1000,
    );
    const created = await this.repository.createAccountChallenge({
      id,
      partyId: actor.partyId,
      normalizedEmail,
      codeHash: this.tokens.hashCode(id, code),
      expiresAt,
    });
    if (!created)
      throw new ConflictException(
        'Esta conta já está vinculada a outro e-mail.',
        'PARTY_ACCOUNT_CONFLICT',
      );
    await this.delivery.deliver(normalizedEmail, code);
    return { challengeId: id, expiresAt: expiresAt.toISOString() };
  }

  async completeAccount(
    actor: PartyActor,
    input: {
      challengeId: string;
      code: string;
      termsVersion: string;
      privacyVersion: string;
    },
  ): Promise<PartyAccountCompletionReadModel> {
    if (
      input.termsVersion !== LEGAL_DOCUMENT_VERSION ||
      input.privacyVersion !== LEGAL_DOCUMENT_VERSION
    )
      throw new ValidationException(
        'Aceite a versão atual dos Termos de Uso e da Política de Privacidade.',
        undefined,
        'PARTY_LEGAL_VERSION_OUTDATED',
      );
    const result = await this.repository.completeAccount({
      challengeId: input.challengeId,
      partyId: actor.partyId,
      codeHash: this.tokens.hashCode(input.challengeId, input.code),
      termsVersion: input.termsVersion,
      privacyVersion: input.privacyVersion,
      maxAttempts: POLICY.accountCodeMaxAttempts,
      accountAbsoluteExpiresAt: daysFromNow(POLICY.accountAbsoluteDays),
    });
    if (
      result.outcome === 'INVALID' ||
      result.outcome === 'EXPIRED' ||
      !result.targetPartyId
    )
      throw new ValidationException(
        result.outcome === 'EXPIRED'
          ? 'O código expirou. Solicite um novo código.'
          : 'Código inválido. Confira o código enviado para o seu e-mail.',
        undefined,
        result.outcome === 'EXPIRED'
          ? 'PARTY_ACCOUNT_CODE_EXPIRED'
          : 'PARTY_ACCOUNT_CODE_INVALID',
      );
    const outcome: PartyConversionOutcome = result.outcome;
    // A sessão deste aparelho agora pertence ao Party de destino; o refresh
    // continua o mesmo. Só o access token precisa refletir o novo titular.
    return {
      outcome,
      replayed: result.replayed,
      partyId: result.targetPartyId,
      accessToken: await this.tokens.signAccess({
        partyId: result.targetPartyId,
        sessionId: actor.sessionId,
        kind: 'ACCOUNT',
        assurance: actor.assurance,
      }),
      expiresIn: POLICY.accessTokenTtlSeconds,
      tokenType: 'Bearer',
    };
  }

  async erase(actor: PartyActor): Promise<void> {
    const erased = await this.repository.erase(actor.partyId);
    if (!erased) throw this.invalidSession();
  }

  private async session(input: {
    partyId: string;
    sessionId: string;
    kind: PartyKind;
    assurance: PartyAssurance;
    refreshToken: string;
    refreshExpiresAt: Date;
  }): Promise<PartySessionReadModel> {
    return {
      accessToken: await this.tokens.signAccess(input),
      refreshToken: input.refreshToken,
      tokenType: 'Bearer',
      expiresIn: POLICY.accessTokenTtlSeconds,
      refreshExpiresAt: input.refreshExpiresAt.toISOString(),
      party: { id: input.partyId, kind: input.kind },
      assurance: input.assurance,
    };
  }

  private invalidSession(): UnauthorizedException {
    return new UnauthorizedException(
      'Sua sessão expirou. Continue explorando normalmente.',
      SESSION_INVALID,
    );
  }
}
