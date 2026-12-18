import { execFileSync } from 'node:child_process';
import { normalize, extract } from './extract';
import { validateBytes } from '../acquisition/adapters';

it('preserva sufixos e separa capacidade, potência, massa e pressão', () => {
  const row = normalize(
    Object.entries({
      manufacturer: 'Teste',
      model: 'AC-01/B',
      conditions: 'A',
      capacity: '1,5 kW ± 2%',
      power: '1.5 kW',
      massa: '200 g',
      pressure: '2 bar',
    }).map(([key, raw]) => ({ key, raw })),
    'table',
    'BR',
  );
  expect(row.identifier).toBe('AC-01/B');
  expect(row.fields).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        normalized: '1500',
        dimension: 'cooling',
        tolerance: '2%',
      }),
      expect.objectContaining({ normalized: '1500', dimension: 'power' }),
      expect.objectContaining({ normalized: '0.2', dimension: 'mass' }),
      expect.objectContaining({ normalized: '200000', dimension: 'pressure' }),
    ]),
  );
  expect(row.issues).toContain('SAFETY');
  expect(normalize([{ key: 'massa', raw: '2 kW' }], '', '').issues).toContain(
    'DIMENSION',
  );
});
const isolated =
  process.env.TK_DOCUMENT_TESTS === 'true' ? describe : describe.skip;
isolated('parsers sem rede', () => {
  const fixture = (code: string, input?: Buffer) =>
    execFileSync(
      'docker',
      [
        'run',
        '--rm',
        '--network=none',
        '-i',
        '--entrypoint',
        'node',
        'orbit-tk03-parser:1',
        '-e',
        code,
      ],
      { input, maxBuffer: 8388608 },
    );
  it('mantém posições tabulares HTML, CSV e XLSX', async () => {
    const xlsx = fixture(
      "const b=new(require('exceljs').Workbook)();b.addWorksheet('Dados').addRows([['model','mass'],['A/B','3 kg']]);b.xlsx.write(process.stdout)",
    );
    for (const [fmt, data] of [
      ['CSV', Buffer.from('model;mass\nA/B;3 kg')],
      [
        'HTML',
        Buffer.from(
          '<html><table><tr><th>model</th><th>mass</th></tr><tr><td>A/B</td><td>3 kg</td></tr></table></html>',
        ),
      ],
      ['XLSX', xlsx],
    ] as const) {
      await validateBytes(fmt, data);
      expect((await extract(fmt, data))[1]?.[1]).toMatchObject({
        key: 'mass',
        row: 2,
        column: 2,
        raw: '3 kg',
      });
    }
  }, 40000);
  it('preserva coordenadas nativas e confiança OCR; recusa PDF inválido', async () => {
    const content =
      'BT /F1 20 Tf 40 700 Td (MODEL AC-123 TEST TEMPERATURE 25 C) Tj ET';
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      '<< /Length ' +
        content.length +
        ' >>\nstream\n' +
        content +
        '\nendstream',
    ];
    let pdf = '%PDF-1.4\n',
      xref = 'xref\n0 6\n0000000000 65535 f \n';
    objects.forEach((o, i) => {
      xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
      pdf += i + 1 + ' 0 obj\n' + o + '\nendobj\n';
    });
    const body = Buffer.from(
      pdf +
        xref +
        'trailer << /Size 6 /Root 1 0 R >>\nstartxref\n' +
        pdf.length +
        '\n%%EOF',
    );
    expect((await extract('PDF', body))[0]?.[0]).toMatchObject({
      page: 1,
      raw: 'MODEL',
      box: expect.any(Array) as number[],
    });
    const png = fixture(
      "const fs=require('fs');fs.writeFileSync('/tmp/test.pdf',fs.readFileSync(0));require('child_process').execFileSync('pdftoppm',['-png','-singlefile','/tmp/test.pdf','/tmp/test']);process.stdout.write(fs.readFileSync('/tmp/test.png'))",
      body,
    );
    const jpeg = fixture(
      "const fs=require('fs');fs.writeFileSync('/tmp/test.pdf',fs.readFileSync(0));require('child_process').execFileSync('pdftoppm',['-jpeg','-r','144','-singlefile','/tmp/test.pdf','/tmp/test']);process.stdout.write(fs.readFileSync('/tmp/test.jpg'))",
      body,
    );
    const raster = 'q 612 0 0 792 0 0 cm /Scan Do Q';
    const scanned = [
      objects[0]!,
      objects[1]!,
      objects[2]!.replace('/Font << /F1', '/XObject << /Scan'),
      '<< /Type /XObject /Subtype /Image /Width 1224 /Height 1584 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
        jpeg.length +
        ' >>\nstream\n' +
        jpeg.toString('latin1') +
        '\nendstream',
      '<< /Length ' + raster.length + ' >>\nstream\n' + raster + '\nendstream',
    ];
    let imagePdf = '%PDF-1.4\n',
      table = 'xref\n0 6\n0000000000 65535 f \n';
    scanned.forEach((o, i) => {
      table += String(imagePdf.length).padStart(10, '0') + ' 00000 n \n';
      imagePdf += i + 1 + ' 0 obj\n' + o + '\nendobj\n';
    });
    const scan = Buffer.from(
      imagePdf +
        table +
        'trailer << /Size 6 /Root 1 0 R >>\nstartxref\n' +
        imagePdf.length +
        '\n%%EOF',
      'latin1',
    );
    for (const tokens of [
      await extract('JPEG', jpeg),
      await extract('PDF', scan),
    ]) {
      expect(
        tokens
          .flat()
          .some(
            (t) =>
              t.page === 1 && t.confidence !== undefined && t.raw === 'MODEL',
          ),
      ).toBe(true);
    }
    const lines = await extract('PNG', png);
    expect(lines.flat().some((t) => t.confidence !== undefined)).toBe(true);
    expect(normalize(lines[0]!, '', '').issues.join()).toContain('OCR');
    await expect(extract('PDF', Buffer.from('%PDF-broken'))).rejects.toThrow();
  }, 50000);
});
