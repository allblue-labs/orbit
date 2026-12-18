import { Injectable } from '@nestjs/common';
import type { TkFormat } from '@prisma/client';
import { createHash } from 'node:crypto';
import { get } from 'node:https';
import { isIP } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import robotsParser from 'robots-parser';
import { fromBuffer, type Entry } from 'yauzl';
import { OutboundDns } from '../../../network/outbound-dns';
import {
  isPublicOutboundAddress,
  sameAddress,
} from '../../../network/outbound-address';

export class IntakeFailure extends Error {
  constructor(
    readonly code: string,
    readonly retry = false,
    readonly after = 0,
  ) {
    super(code);
  }
}
export const digest = (data: Buffer | string) =>
  createHash('sha256').update(data).digest('hex');
const limit = 8388608;
export function byteLimit(format: TkFormat, source: string, run?: string) {
  const maximum = Math.min(
    67108864,
    Number(process.env['TK_MAX_' + format] ?? 33554432),
    Number(process.env['TK_SOURCE_' + source.replaceAll('-', '_')] ?? 67108864),
    Number(
      run
        ? (process.env['TK_RUN_' + run.replaceAll('-', '_')] ?? 67108864)
        : 67108864,
    ),
  );
  if (!Number.isSafeInteger(maximum) || maximum < 1)
    throw new IntakeFailure('INVALID_LIMIT');
  return maximum;
}
const agent = 'OrbitToolkitBot';
const invalid = (): never => {
  throw new IntakeFailure('INVALID_CONTENT');
};
export function destination(raw: string, domain: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new IntakeFailure('INVALID_URL');
  }
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    url.hostname !== domain ||
    !domain.includes('.') ||
    isIP(domain) ||
    domain.endsWith('.') ||
    /\.(local|internal|localhost)$/.test(domain) ||
    /token|secret|password|api[_-]?key|signature/i.test(url.search)
  )
    throw new IntakeFailure('FORBIDDEN_URL');
  return url;
}
export function retryAfter(header?: string) {
  if (!header) return 0;
  const ms = /^\d+$/.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - Date.now();
  if (!Number.isFinite(ms) || ms > 86400000)
    throw new IntakeFailure('RETRY_REQUIRES_REVIEW');
  return Math.max(0, ms);
}
export const mime: Record<TkFormat, string> = {
  PNG: 'image/png',
  JPEG: 'image/jpeg',
  JSON: 'application/json',
  CSV: 'text/csv',
  PDF: 'application/pdf',
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  HTML: 'text/html',
};

// Somente metadados do ZIP. Nunca extrair, interpretar fórmulas ou abrir itens.
async function workbook(body: Buffer) {
  await new Promise<void>((resolve, reject) =>
    fromBuffer(
      body,
      { lazyEntries: true, strictFileNames: true },
      (err, zip) => {
        const fail = () => reject(new IntakeFailure('INVALID_XLSX'));
        if (err || !zip || zip.entryCount > 512) return fail();
        let total = 0;
        const names = new Set<string>();
        zip.once('error', fail);
        zip.on('entry', (entry: Entry) => {
          const name = entry.fileName.toLowerCase();
          total += entry.uncompressedSize;
          if (
            names.has(name) ||
            entry.isEncrypted() ||
            ![0, 8].includes(entry.compressionMethod) ||
            total > 32 * 1024 * 1024 ||
            entry.uncompressedSize > 100 * Math.max(1, entry.compressedSize) ||
            /vba|activex|embeddings|externallinks|macrosheets|\.bin$/.test(name)
          )
            return fail();
          names.add(name);
          zip.readEntry();
        });
        zip.once('end', () =>
          names.has('[content_types].xml') &&
          names.has('xl/workbook.xml') &&
          [...names].some((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
            ? resolve()
            : fail(),
        );
        zip.readEntry();
      },
    ),
  );
}
export async function validateBytes(
  format: TkFormat,
  body: Buffer,
  declared = mime[format],
  maximum = limit,
) {
  if (
    !body.length ||
    body.length > maximum ||
    declared.toLowerCase().split(';')[0]?.trim() !== mime[format]
  )
    invalid();
  if (format === 'PNG' || format === 'JPEG') {
    const magic = format === 'PNG' ? '89504e470d0a1a0a' : 'ffd8ff';
    if (!body.subarray(0, magic.length / 2).equals(Buffer.from(magic, 'hex')))
      invalid();
    return;
  }
  if (format === 'XLSX') return workbook(body);
  if (format === 'PDF') {
    if (
      !body.subarray(0, 5).equals(Buffer.from('%PDF-')) ||
      !body.subarray(-1024).includes('%%EOF') ||
      /\/(?:JavaScript|JS|Launch|OpenAction|EmbeddedFile)\b/i.test(
        body.toString('latin1'),
      )
    )
      invalid();
    return;
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(body).trim();
    if (!text || text.includes('\0')) invalid();
    if (format === 'JSON') {
      const data: unknown = JSON.parse(text);
      if (data === null || typeof data !== 'object') invalid();
    } else if (format === 'HTML') {
      if (
        !/^(?:<!doctype html|<html\b)/i.test(text) ||
        /<(?:script|object|embed|iframe)\b|\son\w+\s*=|javascript:|captcha|paywall/i.test(
          text,
        )
      )
        invalid();
    } else if (
      !/^[^\n<>]+[,;\t][^\n<>]*\n/.test(text) ||
      /(?:^|[,;\t\n])[ \r]*"?[ ]*[=+@]/m.test(text) ||
      /(?:^|[,;\t\n])[ \r]*"?[ ]*-(?!\d|\.\d)/m.test(text)
    )
      invalid();
  } catch {
    invalid();
  }
}

@Injectable()
export class AcquisitionHttp {
  constructor(private readonly dns: OutboundDns) {}
  private async download(url: URL, max: number, signal?: AbortSignal) {
    const addresses = await this.dns.resolve(url.hostname);
    const pinned = addresses[0];
    if (!pinned) throw new IntakeFailure('DNS_EMPTY', true);
    if (!addresses.every((a) => isPublicOutboundAddress(a.address)))
      throw new IntakeFailure('SSRF_DENIED');
    const options = {
      hostname: pinned.address,
      family: pinned.family,
      servername: url.hostname,
      path: url.pathname + url.search,
      agent: false as const,
      signal: AbortSignal.any([
        AbortSignal.timeout(12000),
        ...(signal ? [signal] : []),
      ]),
      headers: {
        Host: url.hostname,
        'User-Agent': agent + '/1.0 (+https://orbit.allblue-labs.com)',
        'Accept-Encoding': 'identity',
      },
    };
    return new Promise<{ body: Buffer; type: string }>((resolve, reject) => {
      const request = get(options, (res) => {
        const status = res.statusCode ?? 0;
        const stop = (e: Error) => {
          reject(e);
          res.destroy();
        };
        if (!sameAddress(pinned.address, res.socket.remoteAddress ?? ''))
          return stop(new IntakeFailure('PEER_DENIED'));
        if (status !== 200) {
          try {
            return stop(
              new IntakeFailure(
                'HTTP_' + status,
                status === 429 || status === 408 || status >= 500,
                retryAfter(res.headers['retry-after']),
              ),
            );
          } catch {
            return stop(new IntakeFailure('RETRY_REQUIRES_REVIEW'));
          }
        }
        if (
          (res.headers['content-encoding'] ?? 'identity') !== 'identity' ||
          Number(res.headers['content-length']) > max
        )
          return stop(new IntakeFailure('SIZE_OR_ENCODING'));
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('error', reject);
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > max) return stop(new IntakeFailure('TOO_LARGE'));
          chunks.push(chunk);
        });
        res.on('end', () =>
          resolve({
            body: Buffer.concat(chunks),
            type: res.headers['content-type'] ?? '',
          }),
        );
      });
      request.on('error', reject);
    });
  }
  async acquire(
    raw: string,
    domain: string,
    format: TkFormat,
    authorize: () => Promise<void>,
    signal?: AbortSignal,
    interval = 1,
    maximum = limit,
  ) {
    const url = destination(raw, domain);
    await authorize();
    const robots = new URL('/robots.txt', url);
    const rules = await this.download(robots, 512000, signal);
    if (!/^text\/plain\b/i.test(rules.type))
      throw new IntakeFailure('ROBOTS_UNKNOWN');
    const parser = robotsParser(robots.href, rules.body.toString('utf8'));
    if (parser.isAllowed(url.href, agent) !== true)
      throw new IntakeFailure('ROBOTS_DENIED');
    const seconds = Math.max(interval, parser.getCrawlDelay(agent) ?? 0);
    if (seconds > 15) throw new IntakeFailure('SLOW_SOURCE_REVIEW');
    await delay(seconds * 1000, undefined, { signal });
    await authorize();
    const result = await this.download(url, maximum, signal);
    await authorize();
    await validateBytes(format, result.body, result.type, maximum);
    return { body: result.body, delay: seconds };
  }
}
