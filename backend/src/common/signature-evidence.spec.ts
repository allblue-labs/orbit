import type { Request } from 'express';
import {
  buildSignatureEvidence,
  describeUserAgent,
  parseSignatureEvidenceInput,
  signatureEvidenceLines,
  signatureRequestOrigin,
} from './signature-evidence';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

describe('prova de origem da assinatura', () => {
  it('confere o que o aparelho declara e descarta o que não passa', () => {
    expect(
      parseSignatureEvidenceInput({
        device: {
          id: 'a1b2c3d4e5f60718',
          platform: 'ios',
          model: 'iPhone\u0000 15',
          appVersion: '1.4.0+52',
        },
        location: {
          status: 'CAPTURED',
          latitude: -8.11923456789,
          longitude: '-34.9047',
          accuracyM: 14.6,
          capturedAt: '2026-12-06T15:00:00Z',
          place: 'Boa Viagem, Recife/PE',
        },
      }),
    ).toEqual({
      device: {
        id: 'a1b2c3d4e5f60718',
        platform: 'ios',
        model: 'iPhone 15',
        appVersion: '1.4.0+52',
      },
      location: {
        status: 'CAPTURED',
        latitude: -8.119235,
        longitude: -34.9047,
        accuracyM: 15,
        capturedAt: '2026-12-06T15:00:00.000Z',
        place: 'Boa Viagem, Recife/PE',
      },
    });

    expect(
      parseSignatureEvidenceInput({
        device: { id: 'x' },
        location: { status: 'CAPTURED', latitude: 120, longitude: 0 },
      }),
    ).toEqual({ device: null, location: { status: 'UNAVAILABLE' } });
    expect(
      parseSignatureEvidenceInput({ location: { status: 'DENIED' } }),
    ).toEqual({ device: null, location: { status: 'DENIED' } });
    /* Versão antiga do app: não pediu, e o documento não pode dizer que tentou. */
    expect(parseSignatureEvidenceInput(undefined).location).toEqual({
      status: 'NOT_REQUESTED',
    });
  });

  it('lê o IP só do cabeçalho atestado pelo proxy interno', () => {
    const secret = 'x'.repeat(40);
    process.env.TRUSTED_PROXY_SECRET = secret;
    const request = (headers: Record<string, string>) =>
      ({
        headers,
        socket: { remoteAddress: '172.20.0.4' },
      }) as unknown as Request;

    expect(
      signatureRequestOrigin(
        request({
          'x-orbit-proxy-secret': secret,
          'x-orbit-client-ip': '189.40.12.7',
          'user-agent': IPHONE_SAFARI,
        }),
      ),
    ).toEqual({ ip: '189.40.12.7', userAgent: IPHONE_SAFARI });
    /* Sem a credencial do proxy, o cabeçalho é ignorado. */
    expect(
      signatureRequestOrigin(request({ 'x-orbit-client-ip': '1.2.3.4' })).ip,
    ).toBe('172.20.0.4');
  });

  it('imprime aparelho do técnico, quem coletou, IP e local no canal de campo', () => {
    const evidence = buildSignatureEvidence({
      channel: 'FIELD_DEVICE',
      origin: { ip: '189.40.12.7', userAgent: 'Dart/3.13 (dart:io)' },
      declared: {
        device: { id: 'a1b2c3d4e5f60718', platform: 'ios' },
        location: {
          status: 'CAPTURED',
          latitude: -8.1192,
          longitude: -34.9047,
          accuracyM: 15,
          place: 'Boa Viagem, Recife/PE',
        },
      },
      collectedBy: { userId: 'u1', name: 'Ana Técnica' },
    });

    expect(signatureEvidenceLines(evidence)).toEqual([
      'Coletada no aparelho do técnico Ana Técnica',
      'IP 189.40.12.7 · Aparelho A1B2C3D4 (iOS)',
      'Local: Boa Viagem, Recife/PE · -8.11920, -34.90470 (±15 m)',
    ]);
  });

  it('no link, sem aparelho, descreve o navegador; sem permissão, diz que foi negada', () => {
    const evidence = buildSignatureEvidence({
      channel: 'PUBLIC_LINK',
      origin: { ip: '2804:14c::1', userAgent: IPHONE_SAFARI },
      declared: { location: { status: 'DENIED' } },
    });

    expect(signatureEvidenceLines(evidence)).toEqual([
      'Assinada pelo link',
      'IP 2804:14c::1 · Safari · iPhone',
      'Local: não autorizado pelo assinante',
    ]);
  });

  it('documento antigo, sem prova gravada, não ganha linha', () => {
    expect(signatureEvidenceLines(null)).toEqual([]);
    expect(signatureEvidenceLines({ ip: '1.2.3.4' })).toEqual([]);
    expect(
      signatureEvidenceLines(
        buildSignatureEvidence({
          channel: 'CUSTOMER_APP',
          origin: { ip: '189.40.12.7', userAgent: null },
          declared: undefined,
        }),
      ),
    ).toEqual(['Assinada na área do cliente', 'IP 189.40.12.7']);
  });

  it('resume o navegador', () => {
    expect(describeUserAgent(IPHONE_SAFARI)).toBe('Safari · iPhone');
    expect(describeUserAgent('Dart/3.13 (dart:io)')).toBe('App Orbit');
    expect(describeUserAgent('node')).toBeNull();
  });
});
