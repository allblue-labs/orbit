/**
 * Arquivo ZIP mínimo, sem dependência externa.
 *
 * Só o que um pacote de documentos precisa: entradas com nome UTF-8, data,
 * e compressão `deflate` para texto ou `store` para o que já vem comprimido
 * (PDF, imagem). Sem ZIP64: o chamador limita o tamanho total muito abaixo de
 * 4 GiB e o número de entradas abaixo de 65 535.
 */
import { crc32, deflateRawSync } from 'node:zlib';

export interface ZipEntry {
  /** Caminho dentro do arquivo, com `/` como separador. */
  readonly name: string;
  readonly data: Buffer;
  readonly modifiedAt?: Date;
  /** `true` para texto; PDFs e imagens vão sem recompressão. */
  readonly compress?: boolean;
}

export const ZIP_MAX_ENTRIES = 65_000;
export const ZIP_MAX_BYTES = 0xffff_fffe;

/** Data e hora no formato MS-DOS do cabeçalho ZIP (resolução de 2 s). */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getUTCFullYear());
  return {
    time:
      (date.getUTCHours() << 11) |
      (date.getUTCMinutes() << 5) |
      Math.floor(date.getUTCSeconds() / 2),
    date:
      ((year - 1980) << 9) |
      ((date.getUTCMonth() + 1) << 5) |
      date.getUTCDate(),
  };
}

export function zipArchive(entries: readonly ZipEntry[]): Buffer {
  if (entries.length > ZIP_MAX_ENTRIES) throw new Error('zip: entradas demais');
  const names = new Set<string>();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = entry.name.replace(/^\/+/, '');
    if (!name || name.includes('..') || names.has(name))
      throw new Error(`zip: nome inválido ou repetido: ${name}`);
    names.add(name);
    const nameBytes = Buffer.from(name, 'utf8');
    const compressed = entry.compress ? deflateRawSync(entry.data) : entry.data;
    const method = entry.compress ? 8 : 0;
    const checksum = crc32(entry.data) >>> 0;
    const { time, date } = dosDateTime(entry.modifiedAt ?? new Date());
    const flags = 0x0800; // nomes em UTF-8

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);

    locals.push(local, nameBytes, compressed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + compressed.length;
    if (offset > ZIP_MAX_BYTES) throw new Error('zip: arquivo grande demais');
  }

  const centralSize = centrals.reduce((total, part) => total + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}
