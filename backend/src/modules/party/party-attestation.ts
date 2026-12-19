import { createHash, createSign, X509Certificate } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { decodeAttestationObject } from '@simplewebauthn/server/helpers';
import { ForbiddenException } from '../../exceptions';
import type { PartyAssurance, PartyPlatform } from './party.types';

/**
 * Atestação de app/dispositivo para sessões do Party.
 *
 * Princípio: nada aqui produz "ATTESTED" sem uma prova verificada contra o
 * provedor (Google Play Integrity) ou contra a cadeia da Apple (App Attest).
 * Sem configuração, os verificadores declaram `configured = false` e a sessão
 * nasce com garantia LOW. Cabeçalho, parâmetro ou "surface" MOBILE nunca é
 * prova de origem.
 *
 * Modos (`PARTY_ATTESTATION_MODE`):
 *   observe (padrão) — prova ausente ou inválida rebaixa para LOW;
 *   enforce          — prova obrigatória; subir em enforce sem verificador
 *                      configurado falha no boot, em vez de recusar tudo.
 */
export type AttestationProvider = 'PLAY_INTEGRITY' | 'APP_ATTEST';
export type AttestationMode = 'observe' | 'enforce';

export interface AttestationEvidence {
  provider: AttestationProvider;
  /** Play Integrity: token. App Attest: attestationObject em base64. */
  token: string;
  /** App Attest: keyId em base64. */
  keyId?: string;
}

export interface AttestationVerdict {
  verified: boolean;
  reason: string;
}

export interface PartyAttestationVerifier {
  readonly provider: AttestationProvider;
  readonly platform: PartyPlatform;
  readonly configured: boolean;
  verify(
    evidence: AttestationEvidence,
    nonce: string,
  ): Promise<AttestationVerdict>;
}

export const PARTY_ATTESTATION_VERIFIERS = Symbol(
  'PARTY_ATTESTATION_VERIFIERS',
);

const reject = (reason: string): AttestationVerdict => ({
  verified: false,
  reason,
});

// ---------------------------------------------------------------------------
// Google Play Integrity (requisição clássica, com nonce de uso único).
// ---------------------------------------------------------------------------

export interface PlayIntegrityPayload {
  requestDetails?: {
    requestPackageName?: string;
    nonce?: string;
    timestampMillis?: string | number;
  };
  appIntegrity?: {
    appRecognitionVerdict?: string;
    packageName?: string;
    certificateSha256Digest?: string[];
  };
  deviceIntegrity?: { deviceRecognitionVerdict?: string[] };
}

/** Regra pura sobre o veredito já decodificado pelo Google. */
export function evaluatePlayIntegrityPayload(
  payload: PlayIntegrityPayload,
  expected: {
    nonce: string;
    packageName: string;
    certificateDigests: readonly string[];
    now: number;
    maxAgeMs: number;
  },
): AttestationVerdict {
  const request = payload.requestDetails;
  if (!request) return reject('missing-request-details');
  if (request.requestPackageName !== expected.packageName)
    return reject('package-mismatch');
  if (request.nonce !== expected.nonce) return reject('nonce-mismatch');
  const issuedAt = Number(request.timestampMillis);
  if (
    !Number.isFinite(issuedAt) ||
    Math.abs(expected.now - issuedAt) > expected.maxAgeMs
  )
    return reject('stale');
  const app = payload.appIntegrity;
  if (app?.appRecognitionVerdict !== 'PLAY_RECOGNIZED')
    return reject('app-not-recognized');
  if (app.packageName !== expected.packageName)
    return reject('package-mismatch');
  if (
    expected.certificateDigests.length > 0 &&
    !(app.certificateSha256Digest ?? []).some((digest) =>
      expected.certificateDigests.includes(digest),
    )
  )
    return reject('certificate-mismatch');
  const device = payload.deviceIntegrity?.deviceRecognitionVerdict ?? [];
  if (!device.includes('MEETS_DEVICE_INTEGRITY'))
    return reject('device-integrity');
  return { verified: true, reason: 'ok' };
}

interface GoogleServiceAccount {
  client_email: string;
  private_key: string;
}

/**
 * Decodifica o token no servidor do Google (decodeIntegrityToken), com conta
 * de serviço própria e escopo mínimo `playintegrity`. Origens fixas.
 */
export class PlayIntegrityVerifier implements PartyAttestationVerifier {
  readonly provider = 'PLAY_INTEGRITY' as const;
  readonly platform = 'ANDROID' as const;
  private accessToken: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: {
      packageName?: string;
      serviceAccount?: GoogleServiceAccount;
      certificateDigests: readonly string[];
    },
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return Boolean(this.config.packageName && this.config.serviceAccount);
  }

  async verify(
    evidence: AttestationEvidence,
    nonce: string,
  ): Promise<AttestationVerdict> {
    if (!this.configured) return reject('not-configured');
    if (!/^[A-Za-z0-9._-]{20,8192}$/.test(evidence.token))
      return reject('malformed');
    const packageName = this.config.packageName!;
    const response = await this.fetcher(
      `https://playintegrity.googleapis.com/v1/${encodeURIComponent(packageName)}:decodeIntegrityToken`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await this.oauthToken()}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ integrity_token: evidence.token }),
        signal: AbortSignal.timeout(5_000),
      },
    );
    if (!response.ok) return reject(`provider-${response.status}`);
    const body = (await response.json()) as {
      tokenPayloadExternal?: PlayIntegrityPayload;
    };
    return evaluatePlayIntegrityPayload(body.tokenPayloadExternal ?? {}, {
      nonce,
      packageName,
      certificateDigests: this.config.certificateDigests,
      now: Date.now(),
      maxAgeMs: 5 * 60_000,
    });
  }

  private async oauthToken(): Promise<string> {
    if (this.accessToken && this.accessToken.expiresAt > Date.now() + 60_000)
      return this.accessToken.value;
    const account = this.config.serviceAccount!;
    const now = Math.floor(Date.now() / 1000);
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/playintegrity',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })}`;
    const signature = createSign('RSA-SHA256')
      .update(unsigned)
      .sign(account.private_key, 'base64url');
    const response = await this.fetcher('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }).toString(),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error('Play Integrity OAuth failed');
    const body = (await response.json()) as {
      access_token: string;
      expires_in: number;
    };
    this.accessToken = {
      value: body.access_token,
      expiresAt: Date.now() + body.expires_in * 1000,
    };
    return body.access_token;
  }
}

// ---------------------------------------------------------------------------
// Apple App Attest (attestation inicial da chave do app).
// ---------------------------------------------------------------------------

const APP_ATTEST_NONCE_OID = Buffer.from([
  0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x63, 0x64, 0x08, 0x02,
]);
const sha256 = (...parts: Uint8Array[]) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest();
};

/** Valor da extensão 1.2.840.113635.100.8.2 (nonce da Apple), 32 bytes. */
export function appAttestNonceFromCertificate(der: Buffer): Buffer | null {
  const at = der.indexOf(APP_ATTEST_NONCE_OID);
  if (at < 0) return null;
  let cursor = at + APP_ATTEST_NONCE_OID.length;
  if (der[cursor] === 0x01) cursor += 3; // critical BOOLEAN
  if (der[cursor] !== 0x04) return null;
  cursor += 1;
  let length = der[cursor]!;
  cursor += 1;
  if (length & 0x80) {
    const bytes = length & 0x7f;
    if (bytes < 1 || bytes > 2) return null;
    length = der.readUIntBE(cursor, bytes);
    cursor += bytes;
  }
  if (length < 34 || cursor + length > der.length) return null;
  const content = der.subarray(cursor, cursor + length);
  if (content[length - 34] !== 0x04 || content[length - 33] !== 0x20)
    return null;
  return Buffer.from(content.subarray(length - 32));
}

export class AppAttestVerifier implements PartyAttestationVerifier {
  readonly provider = 'APP_ATTEST' as const;
  readonly platform = 'IOS' as const;
  private readonly root: X509Certificate | null;

  constructor(
    private readonly config: {
      /** `TEAMID.bundle.id` */
      appId?: string;
      /** PEM da "Apple App Attestation Root CA", obtida da Apple. */
      rootCertificatePem?: string;
      environment: 'production' | 'development';
    },
  ) {
    this.root = config.rootCertificatePem
      ? new X509Certificate(config.rootCertificatePem)
      : null;
  }

  get configured(): boolean {
    return Boolean(this.config.appId && this.root);
  }

  verify(
    evidence: AttestationEvidence,
    nonce: string,
  ): Promise<AttestationVerdict> {
    return Promise.resolve(this.check(evidence, nonce, new Date()));
  }

  check(
    evidence: AttestationEvidence,
    nonce: string,
    now: Date,
  ): AttestationVerdict {
    if (!this.configured) return reject('not-configured');
    if (!evidence.keyId) return reject('missing-key-id');
    try {
      const keyId = Buffer.from(evidence.keyId, 'base64');
      const attestation = decodeAttestationObject(
        Buffer.from(evidence.token, 'base64'),
      ) as unknown as Map<string, unknown>;
      if (attestation.get('fmt') !== 'apple-appattest') return reject('format');
      const statement = attestation.get('attStmt') as Map<string, unknown>;
      const chain = statement.get('x5c') as Uint8Array[] | undefined;
      const authData = Buffer.from(attestation.get('authData') as Uint8Array);
      if (!chain || chain.length < 2) return reject('chain');
      const leaf = new X509Certificate(Buffer.from(chain[0]!));
      const intermediate = new X509Certificate(Buffer.from(chain[1]!));
      const within = (certificate: X509Certificate) =>
        new Date(certificate.validFrom) <= now &&
        now <= new Date(certificate.validTo);
      if (
        !within(leaf) ||
        !within(intermediate) ||
        !leaf.verify(intermediate.publicKey) ||
        !intermediate.verify(this.root!.publicKey) ||
        !intermediate.checkIssued(this.root!)
      )
        return reject('chain');
      const expectedNonce = sha256(
        authData,
        sha256(Buffer.from(nonce, 'utf8')),
      );
      const certifiedNonce = appAttestNonceFromCertificate(leaf.raw);
      if (!certifiedNonce || !certifiedNonce.equals(expectedNonce))
        return reject('nonce-mismatch');
      const jwk = leaf.publicKey.export({ format: 'jwk' });
      const point = Buffer.concat([
        Buffer.from([0x04]),
        Buffer.from(jwk.x!, 'base64url'),
        Buffer.from(jwk.y!, 'base64url'),
      ]);
      if (!sha256(point).equals(keyId)) return reject('key-mismatch');
      if (authData.length < 55) return reject('auth-data');
      if (
        !authData
          .subarray(0, 32)
          .equals(sha256(Buffer.from(this.config.appId!)))
      )
        return reject('app-id-mismatch');
      if (authData.readUInt32BE(33) !== 0) return reject('counter');
      const aaguid = authData.subarray(37, 53);
      const expectedAaguid =
        this.config.environment === 'development'
          ? Buffer.from('appattestdevelop')
          : Buffer.concat([Buffer.from('appattest'), Buffer.alloc(7)]);
      if (!aaguid.equals(expectedAaguid)) return reject('environment');
      const credentialLength = authData.readUInt16BE(53);
      const credentialId = authData.subarray(55, 55 + credentialLength);
      if (!credentialId.equals(keyId)) return reject('credential-mismatch');
      return { verified: true, reason: 'ok' };
    } catch {
      return reject('malformed');
    }
  }
}

export function attestationVerifiersFromEnvironment(
  environment: NodeJS.ProcessEnv,
): PartyAttestationVerifier[] {
  const decode = (value?: string) =>
    value ? Buffer.from(value, 'base64').toString('utf8') : undefined;
  const serviceAccountJson = decode(
    environment.PARTY_PLAY_INTEGRITY_SERVICE_ACCOUNT_B64,
  );
  return [
    new PlayIntegrityVerifier({
      packageName: environment.PARTY_PLAY_INTEGRITY_PACKAGE_NAME?.trim(),
      serviceAccount: serviceAccountJson
        ? (JSON.parse(serviceAccountJson) as GoogleServiceAccount)
        : undefined,
      certificateDigests: (environment.PARTY_PLAY_INTEGRITY_CERT_DIGESTS ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
    }),
    new AppAttestVerifier({
      appId: environment.PARTY_APP_ATTEST_APP_ID?.trim(),
      rootCertificatePem: decode(environment.PARTY_APP_ATTEST_ROOT_CA_B64),
      environment:
        environment.PARTY_APP_ATTEST_ENVIRONMENT === 'development'
          ? 'development'
          : 'production',
    }),
  ];
}

export function attestationMode(
  environment: NodeJS.ProcessEnv,
): AttestationMode {
  return environment.PARTY_ATTESTATION_MODE === 'enforce'
    ? 'enforce'
    : 'observe';
}

export interface AttestationAssessment {
  assurance: PartyAssurance;
  provider: AttestationProvider | null;
  reason: string;
}

@Injectable()
export class PartyAttestationService implements OnModuleInit {
  private readonly logger = new Logger(PartyAttestationService.name);
  readonly mode = attestationMode(process.env);

  constructor(
    @Inject(PARTY_ATTESTATION_VERIFIERS)
    private readonly verifiers: readonly PartyAttestationVerifier[],
  ) {}

  onModuleInit(): void {
    if (this.mode !== 'enforce') return;
    for (const platform of ['ANDROID', 'IOS'] as const) {
      if (!this.verifiers.some((v) => v.platform === platform && v.configured))
        throw new Error(
          `PARTY_ATTESTATION_MODE=enforce requires a configured verifier for ${platform}`,
        );
    }
  }

  /** Disponível para o cliente decidir se vale pedir a prova. */
  configuredFor(platform: PartyPlatform): boolean {
    return this.verifiers.some((v) => v.platform === platform && v.configured);
  }

  async assess(
    platform: PartyPlatform,
    evidence: AttestationEvidence | undefined,
    nonce: string | null,
  ): Promise<AttestationAssessment> {
    const verdict = await this.verdict(platform, evidence, nonce);
    if (verdict.verified)
      return {
        assurance: 'ATTESTED',
        provider: evidence!.provider,
        reason: 'ok',
      };
    if (this.mode === 'enforce')
      throw new ForbiddenException(
        'Não foi possível confirmar a integridade deste aplicativo. Atualize o app e tente novamente.',
        'PARTY_ATTESTATION_REQUIRED',
      );
    if (evidence)
      this.logger.warn(`Party attestation not accepted: ${verdict.reason}`);
    return { assurance: 'LOW', provider: null, reason: verdict.reason };
  }

  private async verdict(
    platform: PartyPlatform,
    evidence: AttestationEvidence | undefined,
    nonce: string | null,
  ): Promise<AttestationVerdict> {
    if (!evidence) return reject('absent');
    if (!nonce) return reject('challenge');
    const verifier = this.verifiers.find(
      (v) => v.provider === evidence.provider,
    );
    if (!verifier || verifier.platform !== platform)
      return reject('platform-mismatch');
    if (!verifier.configured) return reject('not-configured');
    try {
      return await verifier.verify(evidence, nonce);
    } catch {
      return reject('provider-unavailable');
    }
  }
}
