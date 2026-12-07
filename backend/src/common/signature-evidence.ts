/**
 * A prova de origem de uma assinatura do cliente.
 *
 * ## O que ela comprova
 *
 * A imagem da assinatura diz **o quê**; isto diz **de onde e por onde**: o IP
 * que chegou ao servidor, o aparelho que enviou e — quando o assinante
 * permitiu — o lugar em que ele estava. Vai gravada junto do aceite e impressa
 * logo abaixo da assinatura no documento.
 *
 * ## Três canais, três leituras
 *
 * - `FIELD_DEVICE`: o cliente assina no celular do técnico, no atendimento. O
 *   aparelho e o IP são do técnico, e o documento diz isso. O que prova a
 *   presença é o GPS do atendimento e quem coletou.
 * - `PUBLIC_LINK`: o cliente assina pelo link, no navegador dele. IP e
 *   navegador são dele; a localização depende da permissão do navegador.
 * - `CUSTOMER_APP`: o cliente assina na área dele do app, autenticado. IP,
 *   aparelho e localização (se permitida) são dele.
 *
 * ## O que vem do aparelho não é confiado às cegas
 *
 * IP e navegador o servidor lê da requisição (pelo cabeçalho que só o proxy
 * interno pode atestar). Aparelho e localização vêm no corpo, então passam por
 * `parseSignatureEvidenceInput`: formato, faixa e tamanho conferidos, texto
 * limpo. O que não passa é descartado — a assinatura nunca falha por causa da
 * prova de origem.
 */
import type { Request } from 'express';
import { requestClientIp } from './trusted-client-origin';

export type SignatureChannel = 'FIELD_DEVICE' | 'PUBLIC_LINK' | 'CUSTOMER_APP';

export type SignatureLocationEvidence =
  | {
      status: 'CAPTURED';
      latitude: number;
      longitude: number;
      accuracyM: number | null;
      capturedAt: string | null;
      /** "Bairro, Cidade/UF", resolvido no próprio aparelho. */
      place: string | null;
    }
  /** O assinante (ou o técnico) negou a permissão. */
  | { status: 'DENIED' }
  /** Serviço desligado, sem sinal ou tempo esgotado. */
  | { status: 'UNAVAILABLE' }
  /** Envio de versão antiga do app, que não coletava. */
  | { status: 'NOT_REQUESTED' };

export interface SignatureDeviceEvidence {
  id: string;
  platform: string | null;
  model: string | null;
  appVersion: string | null;
}

export interface SignatureEvidence {
  version: 1;
  channel: SignatureChannel;
  /** Hora do servidor ao receber a assinatura. */
  receivedAt: string;
  ip: string | null;
  userAgent: string | null;
  device: SignatureDeviceEvidence | null;
  location: SignatureLocationEvidence;
  /** No canal de campo: quem coletou a assinatura. */
  collectedBy: { userId: string; name: string | null } | null;
}

/** O que o aparelho declara; o resto o servidor apura. */
export interface SignatureEvidenceInput {
  device: SignatureDeviceEvidence | null;
  location: SignatureLocationEvidence;
}

export interface SignatureRequestOrigin {
  ip: string | null;
  userAgent: string | null;
}

/** IP atestado pelo proxy interno e o navegador/app de quem chamou. */
export function signatureRequestOrigin(
  request: Request,
): SignatureRequestOrigin {
  const ip = requestClientIp(request);
  const userAgent = request.headers?.['user-agent'];
  return {
    ip: ip === '0.0.0.0' ? null : ip,
    userAgent:
      typeof userAgent === 'string' && userAgent.trim()
        ? cleanText(userAgent, 400)
        : null,
  };
}

/** Caracteres de controle (C0, DEL e C1) viram espaço. */
function withoutControl(value: string): string {
  let out = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    out += code < 0x20 || (code >= 0x7f && code <= 0x9f) ? ' ' : char;
  }
  return out;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = withoutControl(value).replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

function finite(value: unknown): number | null {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(value)
        : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * O que o aparelho mandou, conferido.
 *
 * Ausente (`undefined`/`null`) é envio de versão antiga: a localização fica
 * `NOT_REQUESTED`, e não `UNAVAILABLE` — o documento não pode dizer que o
 * aparelho tentou quando ele nem sabia pedir.
 */
export function parseSignatureEvidenceInput(
  raw: unknown,
): SignatureEvidenceInput {
  if (raw === undefined || raw === null)
    return { device: null, location: { status: 'NOT_REQUESTED' } };
  const input = record(raw);

  const rawDevice = record(input.device);
  const deviceId =
    typeof rawDevice.id === 'string' &&
    /^[A-Za-z0-9-]{8,64}$/.test(rawDevice.id)
      ? rawDevice.id
      : null;
  const device: SignatureDeviceEvidence | null = deviceId
    ? {
        id: deviceId,
        platform: cleanText(rawDevice.platform, 20),
        model: cleanText(rawDevice.model, 60),
        appVersion: cleanText(rawDevice.appVersion, 30),
      }
    : null;

  const rawLocation = record(input.location);
  let location: SignatureLocationEvidence = { status: 'UNAVAILABLE' };
  if (rawLocation.status === 'DENIED') location = { status: 'DENIED' };
  else if (rawLocation.status === 'CAPTURED') {
    const latitude = finite(rawLocation.latitude);
    const longitude = finite(rawLocation.longitude);
    const accuracy = finite(rawLocation.accuracyM);
    if (
      latitude !== null &&
      longitude !== null &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180 &&
      !(latitude === 0 && longitude === 0)
    )
      location = {
        status: 'CAPTURED',
        latitude: Math.round(latitude * 1e6) / 1e6,
        longitude: Math.round(longitude * 1e6) / 1e6,
        accuracyM:
          accuracy !== null && accuracy >= 0 && accuracy <= 100_000
            ? Math.round(accuracy)
            : null,
        capturedAt: isoDate(rawLocation.capturedAt),
        place: cleanText(rawLocation.place, 120),
      };
  }
  return { device, location };
}

export function buildSignatureEvidence(input: {
  channel: SignatureChannel;
  origin: SignatureRequestOrigin | null;
  declared: unknown;
  collectedBy?: { userId: string; name: string | null } | null;
  receivedAt?: Date;
}): SignatureEvidence {
  const declared = parseSignatureEvidenceInput(input.declared);
  return {
    version: 1,
    channel: input.channel,
    receivedAt: (input.receivedAt ?? new Date()).toISOString(),
    ip: input.origin?.ip ?? null,
    userAgent: input.origin?.userAgent ?? null,
    device: declared.device,
    location: declared.location,
    collectedBy: input.collectedBy ?? null,
  };
}

/** "Safari · iPhone", "Chrome · Windows", "App Orbit · Android". */
export function describeUserAgent(userAgent: string | null): string | null {
  if (!userAgent) return null;
  const ua = userAgent;
  const system = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'Mac'
            : /Linux/.test(ua)
              ? 'Linux'
              : null;
  const browser = /Dart\//.test(ua)
    ? 'App Orbit'
    : /Edg\//.test(ua)
      ? 'Edge'
      : /OPR\//.test(ua)
        ? 'Opera'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /CriOS\/|Chrome\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : null;
  const parts = [browser, system].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

const PLATFORM_LABEL: Record<string, string> = {
  ios: 'iOS',
  android: 'Android',
  web: 'Web',
};

function formatCoordinate(value: number): string {
  return value.toFixed(5);
}

/**
 * As linhas impressas sob a assinatura.
 *
 * Tolerante: lê o JSON gravado, de qualquer versão; o que faltar some da
 * linha, e sem nada útil não há linha alguma — documento antigo sai como
 * sempre saiu.
 */
export function signatureEvidenceLines(raw: unknown): string[] {
  const evidence = record(raw);
  if (evidence.version !== 1) return [];
  const channel = evidence.channel as SignatureChannel | undefined;
  const device = record(evidence.device);
  const location = record(evidence.location);
  const collectedBy = record(evidence.collectedBy);
  const ip = typeof evidence.ip === 'string' ? evidence.ip : null;
  const deviceId = typeof device.id === 'string' ? device.id : null;
  const platform =
    typeof device.platform === 'string'
      ? (PLATFORM_LABEL[device.platform.toLowerCase()] ?? device.platform)
      : null;
  const shortDevice = deviceId
    ? `Aparelho ${deviceId.replaceAll('-', '').slice(0, 8).toUpperCase()}${platform ? ` (${platform})` : ''}`
    : null;
  const client =
    deviceId === null
      ? describeUserAgent(
          typeof evidence.userAgent === 'string' ? evidence.userAgent : null,
        )
      : null;

  /* Linhas curtas: o bloco de assinatura é estreito, e um IP quebrado no
     meio deixa de ser lido como IP. */
  const lines: string[] = [];
  if (channel === 'FIELD_DEVICE') {
    const name =
      typeof collectedBy.name === 'string' && collectedBy.name
        ? collectedBy.name
        : null;
    lines.push(
      name
        ? `Coletada no aparelho do técnico ${name}`
        : 'Coletada no aparelho do técnico',
    );
  } else if (channel === 'CUSTOMER_APP') {
    lines.push('Assinada na área do cliente');
  } else if (channel === 'PUBLIC_LINK') {
    lines.push('Assinada pelo link');
  }
  const origin = [ip ? `IP ${ip}` : null, shortDevice ?? client]
    .filter(Boolean)
    .join(' · ');
  if (origin) lines.push(origin);

  const latitude = finite(location.latitude);
  const longitude = finite(location.longitude);
  if (
    location.status === 'CAPTURED' &&
    latitude !== null &&
    longitude !== null
  ) {
    const accuracy = finite(location.accuracyM);
    const place =
      typeof location.place === 'string' && location.place
        ? location.place
        : null;
    lines.push(
      `Local: ${[
        place,
        `${formatCoordinate(latitude)}, ${formatCoordinate(longitude)}${accuracy !== null ? ` (±${accuracy} m)` : ''}`,
      ]
        .filter(Boolean)
        .join(' · ')}`,
    );
  } else if (location.status === 'DENIED') {
    lines.push(
      channel === 'FIELD_DEVICE'
        ? 'Local: permissão de localização negada no aparelho'
        : 'Local: não autorizado pelo assinante',
    );
  } else if (location.status === 'UNAVAILABLE') {
    lines.push('Local: indisponível no momento da assinatura');
  }
  return lines;
}
