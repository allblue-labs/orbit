import { energyStar } from './energy-star';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { TkKind, type TkFormat } from '@prisma/client';
export const extractor = 'document-1.hvac-2';
export type Cell = {
  key: string;
  raw: string;
  page?: number;
  row?: number | string;
  column?: number;
  table?: string;
  path?: string;
  box?: number[];
  confidence?: number;
  rotation?: number;
};
export async function extract(
  format: TkFormat,
  body: Buffer,
  signal?: AbortSignal,
) {
  const name = 'tk-' + randomUUID();
  const proc = spawn('docker', [
    'run',
    '--pull=never',
    '--rm',
    '--name',
    name,
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--cpus=1',
    '--memory=512m',
    '--memory-swap=512m',
    '--pids-limit=32',
    '--tmpfs=/tmp:rw,noexec,nosuid,size=128m',
    '-i',
    'orbit-tk03-parser:1',
    format,
  ]);
  return new Promise<Cell[][]>((resolve, reject) => {
    const stop = () => {
      proc.kill();
      spawn('docker', ['rm', '-f', name], { stdio: 'ignore' }).on(
        'error',
        () => undefined,
      );
    };
    const timer = setTimeout(stop, 40000);
    signal?.addEventListener('abort', stop, { once: true });
    const chunks: Buffer[] = [];
    let size = 0;
    proc.on('error', reject);
    proc.stderr.resume();
    proc.stdin.on('error', () => undefined);
    proc.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 4194304) stop();
      else chunks.push(chunk);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      try {
        if (code !== 0 || signal?.aborted) throw Error();
        const rows = JSON.parse(Buffer.concat(chunks).toString()) as Cell[][];
        if (
          !Array.isArray(rows) ||
          !rows.length ||
          rows.length > 2000 ||
          rows.some(
            (r) =>
              !Array.isArray(r) ||
              r.length > 200 ||
              r.some(
                (c) => typeof c.raw !== 'string' || typeof c.key !== 'string',
              ),
          )
        )
          throw Error();
        resolve(rows);
      } catch {
        reject(Error('TK_DOCUMENT_INVALID'));
      }
    });
    proc.stdin.end(body);
  });
}
const dimensions: Record<string, [string, string, number, number?]> = {
  '°C': ['temperature', 'K', 1, 273.15],
  'cm³': ['volume', 'cm³', 1],
  K: ['temperature', 'K', 1],
  Pa: ['pressure', 'Pa', 1],
  bar: ['pressure', 'Pa', 100000],
  kPa: ['pressure', 'Pa', 1000],
  kg: ['mass', 'kg', 1],
  g: ['mass', 'kg', 0.001],
  V: ['voltage', 'V', 1],
  kV: ['voltage', 'V', 1000],
  Ω: ['resistance', 'Ω', 1],
  kΩ: ['resistance', 'Ω', 1000],
  W: ['power', 'W', 1],
  kW: ['power', 'W', 1000],
  'BTU/h': ['cooling', 'W', 0.29307107],
};
const expected: Record<string, string> = {
  temperature: 'temperature',
  temperatura: 'temperature',
  pressure: 'pressure',
  pressão: 'pressure',
  mass: 'mass',
  massa: 'mass',
  tensão: 'voltage',
  voltage: 'voltage',
  resistance: 'resistance',
  resistência: 'resistance',
  capacity: 'cooling',
  capacidade: 'cooling',
  power: 'power',
  potência: 'power',
};
export function normalize(cells: Cell[], profile: string, market: string) {
  if (profile.startsWith('epa:')) return energyStar(cells, profile.slice(4));
  const issues = new Set<string>();
  const fields = cells.map((cell, index) => {
    const key = cell.key.trim().toLowerCase();
    const base = {
      ...cell,
      index,
      key,
      originalKey: cell.key,
      normalized: cell.raw.trim(),
    };
    if (cell.confidence !== undefined)
      issues.add(cell.confidence < 90 ? 'OCR_LOW' : 'OCR_VERIFY');
    if (
      /elétric|inflam|flammable|pressur|pressão|proteção|voltage|tensão/i.test(
        cell.raw + ' ' + key,
      )
    )
      issues.add('SAFETY');
    if (
      [
        'id',
        'identifier',
        'model',
        'modelo',
        'error',
        'erro',
        'código de erro',
        'alias',
        'name',
        'manufacturer',
        'fabricante',
        'family',
        'família',
        'suffix',
        'sufixo',
      ].includes(key)
    )
      return base;
    const m = cell.raw
      .trim()
      .match(
        /^([+-]?\d+(?:[.,]\d+)?)\s*([A-Za-zΩ°³/]+)(?:\s*±\s*(\d+(?:[.,]\d+)?)\s*(%)?)?$/,
      );
    if (!m?.[1] || !m[2] || !Object.hasOwn(dimensions, m[2])) {
      if (Object.hasOwn(expected, key)) issues.add('INVALID_UNIT');
      return base;
    }
    const [type, unit, factor, offset = 0] = dimensions[m[2]]!;
    const target = Object.hasOwn(expected, key) ? expected[key] : null;
    const dimension =
      key === 'beta' && m[2] === 'K'
        ? 'beta'
        : type === 'power' && target === 'cooling'
          ? 'cooling'
          : type;
    if ((target && dimension !== target) || (!target && type === 'power'))
      issues.add('DIMENSION');
    const normalized = Number(m[1].replace(',', '.')) * factor + offset;
    if (
      (dimension === 'temperature' && normalized < 0) ||
      (['mass', 'cooling', 'resistance'].includes(dimension) && normalized <= 0)
    )
      issues.add('RANGE');
    if (!Number.isFinite(normalized) || Math.abs(normalized) > 1e12)
      issues.add('RANGE');
    return {
      ...base,
      normalized: String(Number(normalized.toFixed(8))),
      dimension,
      unit,
      originalUnit: m[2],
      tolerance: m[3] ? m[3] + (m[4] || m[2]) : null,
    };
  });
  const value = (...keys: string[]) =>
    fields.find((f) => keys.includes(f.key))?.normalized || '';
  const refrigerant = profile === 'wikidata-refrigerant';
  const wiki = profile === 'wikidata-manufacturer' || refrigerant;
  if (refrigerant) issues.add('TECHNICAL_REVIEW');
  const code = value('error', 'erro', 'código de erro');
  const model = value('model', 'modelo');
  const manufacturer = value('manufacturer', 'fabricante');
  const type = value('kind', 'tipo').toUpperCase();
  const kind = wiki
    ? refrigerant
      ? 'REFRIGERANT'
      : 'MANUFACTURER'
    : Object.hasOwn(TkKind, type)
      ? (type as TkKind)
      : code
        ? 'ERROR_CODE'
        : model
          ? 'MODEL'
          : null;
  const identifier = wiki
    ? value('id')
    : code || model || value('identifier', 'id');
  const conditions = value('conditions', 'condições');
  const family = value('family', 'família');
  const scope = JSON.stringify([
    kind,
    market,
    manufacturer,
    family,
    code ? model : '',
    value('suffix', 'sufixo'),
    conditions,
  ]);
  if (
    !identifier ||
    !kind ||
    (!wiki && (!manufacturer || !conditions)) ||
    (wiki && (!/^Q\d+$/.test(identifier) || !value('name')))
  )
    issues.add('INCOMPLETE');
  if (identifier.length > 300 || Buffer.byteLength(scope) > 1300)
    throw Error('TK_IDENTIFIER_LIMIT');
  if (code && !model) issues.add('MISSING_MODEL');
  if (kind === 'MODEL' && !family) issues.add('MISSING_FAMILY');
  if (code) {
    const field = fields.find((f) =>
      ['error', 'erro', 'código de erro'].includes(f.key),
    );
    if (field) Object.assign(field, { lookupCode: code.toUpperCase() });
  }
  return { kind, identifier, scope, fields, issues: [...issues] };
}
