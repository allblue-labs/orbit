import type { UUID } from '../../contracts';

/**
 * Party — a identidade pública do Orbit Connect.
 *
 * Independente de `users` (profissionais) e de `customer_portal_identities`
 * (clientes de um inquilino). Não carrega organização, papel nem permissão:
 * o que um Party pode fazer é decidido pelo próprio Connect, por posse do
 * recurso e por nível de garantia da sessão.
 */
export type PartyKind = 'GUEST' | 'ACCOUNT';
export type PartyAssurance = 'LOW' | 'ATTESTED';
export type PartyPlatform = 'ANDROID' | 'IOS';
export type PartyConversionOutcome = 'ATTACHED' | 'MERGED' | 'SIGNED_IN';
export type PartyMapTheme = 'SYSTEM' | 'LIGHT' | 'DARK';

export interface PartyActor {
  readonly actorType: 'PARTY';
  readonly partyId: UUID;
  readonly sessionId: UUID;
  readonly kind: PartyKind;
  readonly assurance: PartyAssurance;
}

export interface PartyAccessClaims {
  sub: string;
  sid: string;
  actorType: 'PARTY';
  type: 'party_access';
  kind: PartyKind;
  assurance: PartyAssurance;
}

export interface PartyRefreshRecord {
  sessionId: string;
  partyId: string;
  familyId: string;
  matched: 'CURRENT' | 'PREVIOUS';
  previousValidUntil: Date | null;
  revokedAt: Date | null;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  assurance: PartyAssurance;
  partyKind: PartyKind;
  partyStatus: 'ACTIVE' | 'MERGED' | 'DELETED';
}

export interface PartyResolvedSession {
  sessionId: string;
  partyId: string;
  partyKind: PartyKind;
  assurance: PartyAssurance;
}

/** Janelas de sessão (doc 04 §3). Visitante dura menos que conta. */
export const PARTY_SESSION_POLICY = {
  accessTokenTtlSeconds: 900,
  refreshGraceSeconds: 30,
  guestIdleDays: 30,
  guestAbsoluteDays: 180,
  accountIdleDays: 60,
  accountAbsoluteDays: 365,
  attestationChallengeTtlSeconds: 300,
  accountCodeTtlSeconds: 600,
  accountCodeMaxAttempts: 5,
} as const;

/** Entrega do código de verificação de e-mail. */
export interface PartyCodeDelivery {
  /** Falso quando não há entrega real: o fluxo responde "indisponível". */
  readonly connected: boolean;
  deliver(recipient: string, code: string): Promise<void>;
}
export const PARTY_CODE_DELIVERY = Symbol('PARTY_CODE_DELIVERY');

export function daysFromNow(days: number, now = Date.now()): Date {
  return new Date(now + days * 86_400_000);
}
