import {
  AppAttestVerifier,
  PartyAttestationService,
  PlayIntegrityVerifier,
  appAttestNonceFromCertificate,
  evaluatePlayIntegrityPayload,
  type PartyAttestationVerifier,
} from './party-attestation';

const expected = {
  nonce: 'n'.repeat(43),
  packageName: 'com.allbluelabs.orbit',
  certificateDigests: ['digest-a'],
  now: 1_800_000_000_000,
  maxAgeMs: 300_000,
};
const valid = {
  requestDetails: {
    requestPackageName: expected.packageName,
    nonce: expected.nonce,
    timestampMillis: String(expected.now - 1_000),
  },
  appIntegrity: {
    appRecognitionVerdict: 'PLAY_RECOGNIZED',
    packageName: expected.packageName,
    certificateSha256Digest: ['digest-a'],
  },
  deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY'] },
};

describe('Play Integrity verdict rules', () => {
  it('accepts only a fresh, recognised app on a device with integrity, bound to our nonce', () => {
    expect(evaluatePlayIntegrityPayload(valid, expected).verified).toBe(true);
    const cases: Array<[string, object]> = [
      [
        'nonce-mismatch',
        { requestDetails: { ...valid.requestDetails, nonce: 'other' } },
      ],
      [
        'stale',
        {
          requestDetails: {
            ...valid.requestDetails,
            timestampMillis: String(expected.now - 600_000),
          },
        },
      ],
      [
        'app-not-recognized',
        {
          appIntegrity: {
            ...valid.appIntegrity,
            appRecognitionVerdict: 'UNRECOGNIZED_VERSION',
          },
        },
      ],
      [
        'certificate-mismatch',
        {
          appIntegrity: {
            ...valid.appIntegrity,
            certificateSha256Digest: ['x'],
          },
        },
      ],
      [
        'device-integrity',
        { deviceIntegrity: { deviceRecognitionVerdict: [] } },
      ],
      [
        'package-mismatch',
        {
          requestDetails: {
            ...valid.requestDetails,
            requestPackageName: 'com.fake',
          },
        },
      ],
    ];
    for (const [reason, patch] of cases)
      expect(
        evaluatePlayIntegrityPayload({ ...valid, ...patch }, expected),
      ).toEqual({ verified: false, reason });
  });

  it('is not configured without package and service account, and never calls Google then', async () => {
    const fetcher = jest.fn();
    const verifier = new PlayIntegrityVerifier(
      { certificateDigests: [] },
      fetcher as never,
    );
    expect(verifier.configured).toBe(false);
    await expect(
      verifier.verify(
        { provider: 'PLAY_INTEGRITY', token: 'x'.repeat(40) },
        'n',
      ),
    ).resolves.toEqual({
      verified: false,
      reason: 'not-configured',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('App Attest structural checks', () => {
  it('stays unconfigured without the Apple root certificate and rejects garbage', () => {
    const verifier = new AppAttestVerifier({
      appId: 'TEAM.com.allbluelabs.orbit',
      environment: 'production',
    });
    expect(verifier.configured).toBe(false);
    expect(
      verifier.check(
        { provider: 'APP_ATTEST', token: 'AAAA', keyId: 'AA==' },
        'n',
        new Date(),
      ).verified,
    ).toBe(false);
    expect(
      appAttestNonceFromCertificate(Buffer.from('not a certificate')),
    ).toBeNull();
  });

  it('reads the nonce extension from a DER fragment', () => {
    const nonce = Buffer.alloc(32, 7);
    const value = Buffer.concat([
      Buffer.from([0x30, 0x24, 0xa1, 0x22, 0x04, 0x20]),
      nonce,
    ]);
    const der = Buffer.concat([
      Buffer.from([0x30, 0x00]),
      Buffer.from([
        0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x63, 0x64, 0x08, 0x02,
      ]),
      Buffer.from([0x04, value.length]),
      value,
    ]);
    expect(appAttestNonceFromCertificate(der)?.equals(nonce)).toBe(true);
  });
});

describe('PartyAttestationService', () => {
  const fake = (
    overrides: Partial<PartyAttestationVerifier>,
  ): PartyAttestationVerifier => ({
    provider: 'PLAY_INTEGRITY',
    platform: 'ANDROID',
    configured: true,
    verify: () => Promise.resolve({ verified: true, reason: 'ok' }),
    ...overrides,
  });
  const evidence = {
    provider: 'PLAY_INTEGRITY' as const,
    token: 't'.repeat(40),
  };
  const previous = process.env.PARTY_ATTESTATION_MODE;
  afterEach(() => {
    if (previous === undefined) delete process.env.PARTY_ATTESTATION_MODE;
    else process.env.PARTY_ATTESTATION_MODE = previous;
  });

  it('observe mode downgrades missing, unbound or cross-platform proof to LOW', async () => {
    delete process.env.PARTY_ATTESTATION_MODE;
    const service = new PartyAttestationService([fake({})]);
    await expect(
      service.assess('ANDROID', undefined, 'n'),
    ).resolves.toMatchObject({ assurance: 'LOW', reason: 'absent' });
    await expect(
      service.assess('ANDROID', evidence, null),
    ).resolves.toMatchObject({ assurance: 'LOW', reason: 'challenge' });
    await expect(service.assess('IOS', evidence, 'n')).resolves.toMatchObject({
      assurance: 'LOW',
      reason: 'platform-mismatch',
    });
    await expect(service.assess('ANDROID', evidence, 'n')).resolves.toEqual({
      assurance: 'ATTESTED',
      provider: 'PLAY_INTEGRITY',
      reason: 'ok',
    });
  });

  it('provider failure never becomes a pass', async () => {
    const service = new PartyAttestationService([
      fake({ verify: () => Promise.reject(new Error('down')) }),
    ]);
    await expect(
      service.assess('ANDROID', evidence, 'n'),
    ).resolves.toMatchObject({
      assurance: 'LOW',
      reason: 'provider-unavailable',
    });
  });

  it('enforce mode refuses to boot without verifiers and rejects unproven sessions', async () => {
    process.env.PARTY_ATTESTATION_MODE = 'enforce';
    expect(() =>
      new PartyAttestationService([fake({ configured: false })]).onModuleInit(),
    ).toThrow(/enforce/);
    const service = new PartyAttestationService([
      fake({}),
      fake({ provider: 'APP_ATTEST', platform: 'IOS' }),
    ]);
    expect(() => service.onModuleInit()).not.toThrow();
    await expect(
      service.assess('ANDROID', undefined, 'n'),
    ).rejects.toMatchObject({ code: 'PARTY_ATTESTATION_REQUIRED' });
  });
});
