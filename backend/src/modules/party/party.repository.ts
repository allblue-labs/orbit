import { Injectable } from '@nestjs/common';
import { PrismaService, RlsTransaction } from '../../database';
import { generateUuidV7 } from '../../utils';
import type {
  PartyConversionOutcome,
  PartyMapTheme,
  PartyRefreshRecord,
  PartyResolvedSession,
} from './party.types';

export interface PartyProfileRecord {
  id: string;
  kind: 'GUEST' | 'ACCOUNT';
  email: string | null;
  createdAt: Date;
  mapTheme: PartyMapTheme | null;
  homeAreaCode: string | null;
}

/**
 * Acesso a dados do Party.
 *
 * Duas portas, de propósito:
 * - funções SECURITY DEFINER (via `prisma`, fora de transação) para o que
 *   acontece antes de haver contexto ou cruza dois Partys; cada chamada é a
 *   própria transação, então o contador de tentativas persiste mesmo quando
 *   o código está errado;
 * - `RlsTransaction` com ator PARTY para ler e alterar os dados do próprio
 *   Party — a política de RLS é a cerca, não o WHERE deste arquivo.
 */
@Injectable()
export class PartyRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rls: RlsTransaction,
  ) {}

  async createAttestationChallenge(
    id: string,
    nonceHash: string,
    expiresAt: Date,
  ): Promise<void> {
    // Função void: $executeRaw, porque $queryRaw não desserializa `void`.
    await this.prisma.$executeRaw`
      SELECT app_party_create_attestation_challenge(${id}::uuid, ${nonceHash}, ${expiresAt}::timestamptz)`;
  }

  async consumeAttestationChallenge(
    id: string,
    nonceHash: string,
  ): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<Array<{ consumed: boolean }>>`
      SELECT app_party_consume_attestation_challenge(${id}::uuid, ${nonceHash}) AS consumed`;
    return rows[0]?.consumed === true;
  }

  async createGuest(input: {
    partyId: string;
    sessionId: string;
    familyId: string;
    refreshHash: string;
    platform: string;
    assurance: string;
    attestationProvider: string | null;
    idleExpiresAt: Date;
    absoluteExpiresAt: Date;
  }): Promise<void> {
    await this.prisma.$executeRaw`
      SELECT app_party_create_guest(
        ${input.partyId}::uuid, ${input.sessionId}::uuid, ${input.familyId}::uuid,
        ${input.refreshHash}, ${input.platform}, ${input.assurance},
        ${input.attestationProvider}, ${input.idleExpiresAt}::timestamptz,
        ${input.absoluteExpiresAt}::timestamptz, ${generateUuidV7()}::uuid)`;
  }

  async findRefresh(refreshHash: string): Promise<PartyRefreshRecord | null> {
    const rows = await this.prisma.$queryRaw<PartyRefreshRecord[]>`
      SELECT * FROM app_party_find_refresh(${refreshHash})`;
    return rows[0] ?? null;
  }

  async rotate(
    sessionId: string,
    presentedHash: string,
    nextHash: string,
    idleExpiresAt: Date,
    graceSeconds: number,
  ): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<Array<{ rotated: boolean }>>`
      SELECT app_party_rotate_session(${sessionId}::uuid, ${presentedHash},
        ${nextHash}, ${idleExpiresAt}::timestamptz, ${graceSeconds}::int) AS rotated`;
    return rows[0]?.rotated === true;
  }

  async revokeFamily(familyId: string, reason: string): Promise<number> {
    const rows = await this.prisma.$queryRaw<Array<{ revoked: number }>>`
      SELECT app_party_revoke_family(${familyId}::uuid, ${reason}, ${generateUuidV7()}::uuid) AS revoked`;
    return rows[0]?.revoked ?? 0;
  }

  async resolveSession(
    sessionId: string,
    partyId: string,
  ): Promise<PartyResolvedSession | null> {
    const rows = await this.prisma.$queryRaw<PartyResolvedSession[]>`
      SELECT * FROM app_party_resolve_session(${sessionId}::uuid, ${partyId}::uuid)`;
    return rows[0] ?? null;
  }

  async revokeSession(sessionId: string, partyId: string): Promise<void> {
    await this.prisma.$executeRaw`
      SELECT app_party_revoke_session(${sessionId}::uuid, ${partyId}::uuid)`;
  }

  async createAccountChallenge(input: {
    id: string;
    partyId: string;
    normalizedEmail: string;
    codeHash: string;
    expiresAt: Date;
  }): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<Array<{ created: boolean }>>`
      SELECT app_party_create_account_challenge(${input.id}::uuid, ${input.partyId}::uuid,
        ${input.normalizedEmail}, ${input.codeHash}, ${input.expiresAt}::timestamptz) AS created`;
    return rows[0]?.created === true;
  }

  async completeAccount(input: {
    challengeId: string;
    partyId: string;
    codeHash: string;
    termsVersion: string;
    privacyVersion: string;
    maxAttempts: number;
    accountAbsoluteExpiresAt: Date;
  }): Promise<{
    outcome: PartyConversionOutcome | 'INVALID' | 'EXPIRED';
    targetPartyId: string | null;
    replayed: boolean;
  }> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        outcome: PartyConversionOutcome | 'INVALID' | 'EXPIRED';
        targetPartyId: string | null;
        replayed: boolean;
      }>
    >`
      SELECT * FROM app_party_complete_account(${input.challengeId}::uuid,
        ${input.partyId}::uuid, ${input.codeHash}, ${input.termsVersion},
        ${input.privacyVersion}, ${input.maxAttempts}::int,
        ${input.accountAbsoluteExpiresAt}::timestamptz, ${generateUuidV7()}::uuid)`;
    return (
      rows[0] ?? { outcome: 'INVALID', targetPartyId: null, replayed: false }
    );
  }

  async erase(partyId: string): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<Array<{ erased: boolean }>>`
      SELECT app_party_erase(${partyId}::uuid, ${generateUuidV7()}::uuid) AS erased`;
    return rows[0]?.erased === true;
  }

  /** Lê o próprio Party. Exige contexto PARTY (aplicado pela RlsTransaction). */
  profile(): Promise<PartyProfileRecord | null> {
    return this.rls.run(async (tx) => {
      const rows = await tx.$queryRaw<PartyProfileRecord[]>`
        SELECT p.id, p.kind, a.normalized_email AS email, p.created_at AS "createdAt",
          pref.map_theme AS "mapTheme", pref.home_area_code AS "homeAreaCode"
        FROM parties p
        LEFT JOIN party_accounts a ON a.party_id = p.id
        LEFT JOIN connect_party_preferences pref ON pref.party_id = p.id
        WHERE p.status = 'ACTIVE'`;
      return rows[0] ?? null;
    });
  }

  /** Grava preferências do próprio Party; RLS recusa qualquer outro party_id. */
  savePreferences(
    partyId: string,
    input: { mapTheme: PartyMapTheme; homeAreaCode: string | null },
  ): Promise<void> {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO connect_party_preferences (party_id, map_theme, home_area_code, updated_at)
        VALUES (${partyId}::uuid, ${input.mapTheme}, ${input.homeAreaCode}, clock_timestamp())
        ON CONFLICT (party_id) DO UPDATE SET map_theme = EXCLUDED.map_theme,
          home_area_code = EXCLUDED.home_area_code, updated_at = EXCLUDED.updated_at`;
    });
  }
}
