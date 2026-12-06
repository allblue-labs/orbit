import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipArchive } from './zip-archive';

describe('zipArchive', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-zip-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('produz um ZIP que o unzip do sistema lê e confere', () => {
    const pdf = Buffer.from('%PDF-1.7 conteúdo binário \u0000ÿ', 'latin1');
    const texto = Buffer.from('Relatório — manutenção nº 3\n'.repeat(200));
    const arquivo = join(dir, 'dossie.zip');
    writeFileSync(
      arquivo,
      zipArchive([
        { name: 'LEIA-ME.txt', data: texto, compress: true },
        { name: 'relatorios/manutencao-1.pdf', data: pdf },
        { name: 'vazio.csv', data: Buffer.alloc(0), compress: true },
      ]),
    );

    expect(() => execFileSync('unzip', ['-tqq', arquivo])).not.toThrow();
    const saida = join(dir, 'saida');
    execFileSync('unzip', ['-qq', arquivo, '-d', saida]);
    expect(readFileSync(join(saida, 'LEIA-ME.txt'))).toEqual(texto);
    expect(readFileSync(join(saida, 'relatorios/manutencao-1.pdf'))).toEqual(
      pdf,
    );
    expect(readFileSync(join(saida, 'vazio.csv'))).toEqual(Buffer.alloc(0));
  });

  it('marca nomes como UTF-8', () => {
    const zip = zipArchive([
      { name: 'acentuação.txt', data: Buffer.from('a') },
    ]);
    expect(zip.readUInt16LE(6) & 0x0800).toBe(0x0800);
    expect(zip.includes(Buffer.from('acentuação.txt', 'utf8'))).toBe(true);
  });

  it('recusa nome repetido ou que sai da pasta', () => {
    const data = Buffer.from('x');
    expect(() =>
      zipArchive([
        { name: 'a.txt', data },
        { name: 'a.txt', data },
      ]),
    ).toThrow(/repetido/);
    expect(() => zipArchive([{ name: '../a.txt', data }])).toThrow();
  });
});
