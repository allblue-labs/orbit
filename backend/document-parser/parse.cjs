// Untrusted input. No network, credentials, mounts or persistent filesystem.
const fs = require('node:fs'),
  { execFileSync } = require('node:child_process');
const html = require('cheerio'),
  input = fs.readFileSync(0),
  format = process.argv[2];
const rows = [];
function add(row) {
  if (rows.length >= 2000 || row.length > 200) throw Error('limit');
  if (row.length) rows.push(row);
}
function table(data, table, page) {
  const keys = data[0] || [];
  data.forEach((line, i) =>
    add(
      line.map((raw, j) => ({
        raw: String(raw ?? ''),
        key: i ? String(keys[j] || '') : 'header',
        table,
        page,
        row: i + 1,
        column: j + 1,
      })),
    ),
  );
}
function run(cmd, ...args) {
  return execFileSync(cmd, args, {
    timeout: 12000,
    maxBuffer: 8388608,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}
function ocr(path, page) {
  let rotation = 0;
  try {
    rotation = Number(
      run('tesseract', path, 'stdout', '--psm', '0').match(
        /Rotate: (\d+)/,
      )?.[1] || 0,
    );
  } catch {}
  const tokens = run(
    'tesseract',
    path,
    'stdout',
    '-l',
    'por+eng',
    '--psm',
    '1',
    'tsv',
  )
    .trim()
    .split('\n')
    .slice(1)
    .map((l) => l.split('\t'))
    .filter((t) => t[0] === '5');
  const lines = new Map();
  for (const t of tokens) {
    const row = t.slice(2, 5).join('.');
    if (!lines.has(row)) lines.set(row, []);
    const cells = lines.get(row);
    cells.push({
      page,
      row,
      column: cells.length + 1,
      key: 'ocr',
      raw: t[11] || '',
      box: t.slice(6, 10).map(Number),
      confidence: Number(t[10]),
      rotation,
    });
  }
  for (const line of lines.values()) add(line);
  if (!lines.size) throw Error('unreadable');
}
async function parse() {
  switch (format) {
    case 'JSON': {
      const data = JSON.parse(input);
      if (data.entities) {
        for (const [id, v] of Object.entries(data.entities)) {
          const label = v.labels?.pt || v.labels?.en;
          add([
            { key: 'id', raw: id, path: 'entities.' + id + '.id' },
            {
              key: 'name',
              raw: label?.value || '',
              path: 'labels.' + label?.language,
            },
            ...['P274','P231','P2102','P2101'].flatMap(property=>(v.claims?.[property]||[]).flatMap((claim,i)=>{
              const value=claim.mainsnak?.datavalue?.value
              if(!value||claim.rank==='deprecated')return []
              return [{key:property,path:'entities.'+id+'.claims.'+property+'.'+i,raw:typeof value==='string'?value:JSON.stringify(value),qualifiers:claim.qualifiers??{},references:(claim.references||[]).map(ref=>ref.hash),statement:claim.id,rank:claim.rank}]
            })),
            ...['pt', 'en'].flatMap((lang) =>
              (v.aliases?.[lang] || []).map((a, i) => ({
                key: 'alias',
                raw: a.value,
                path: 'aliases.' + lang + '.' + i,
              })),
            ),
          ]);
        }
      } else
        (Array.isArray(data) ? data : [data]).forEach((v, i) =>
          add(
            Object.entries(v).map(([key, value]) => ({
              key,
              raw: typeof value === 'string' ? value : JSON.stringify(value),
              row: i + 1,
            })),
          ),
        );
      break;
    }
    case 'CSV':
      table(
        require('csv-parse/sync').parse(input, {
          bom: true,
          delimiter: input
            .toString('utf8', 0, 2048)
            .split('\n')[0]
            .includes(';')
            ? ';'
            : ',',
          max_record_size: 65536,
        }),
        'csv',
      );
      break;
    case 'HTML': {
      const $ = html.load(input);
      $('h1,h2,h3,h4,h5,h6,p,footer,li,table').each((i, e) => {
        if ($(e).parents('table').length) return;
        if (e.name === 'table')
          table(
            $(e)
              .find('tr')
              .toArray()
              .map((r) =>
                $(r)
                  .children('td,th')
                  .toArray()
                  .map((c) => $(c).text()),
              ),
            'table' + i,
          );
        else add([{ key: e.name, raw: $(e).text(), row: i + 1 }]);
      });
      break;
    }
    case 'XLSX': {
      const book = new (require('exceljs').Workbook)();
      await book.xlsx.load(input);
      book.eachSheet((sheet) => {
        const data = [];
        sheet.eachRow({ includeEmpty: true }, (r) => {
          if (r.number > 2000 || r.cellCount > 200) throw Error('limit');
          data.push(
            Array.from({ length: r.cellCount }, (_, i) => {
              const c = r.getCell(i + 1);
              if (c.formula || c.hyperlink) throw Error('active');
              return c.text;
            }),
          );
        });
        table(data, sheet.name);
      });
      break;
    }
    case 'PDF': {
      fs.writeFileSync('/tmp/in.pdf', input);
      const $ = html.load(
        run('pdftotext', '-bbox-layout', '/tmp/in.pdf', '-'),
        { xml: true },
      );
      if ($('page').length > 80) throw Error('limit');
      $('page').each((i, p) => {
        const page = i + 1;
        if ($(p).find('word').text().trim().length < 8) {
          run(
            'pdftoppm',
            '-f',
            String(page),
            '-l',
            String(page),
            '-singlefile',
            '-scale-to',
            '2400',
            '-png',
            '/tmp/in.pdf',
            '/tmp/page',
          );
          ocr('/tmp/page.png', page);
        } else
          $(p)
            .find('line')
            .each((j, l) =>
              add(
                $(l)
                  .find('word')
                  .toArray()
                  .map((w, k) => ({
                    key: 'text',
                    raw: $(w).text(),
                    page,
                    row: j + 1,
                    column: k + 1,
                    box: ['xMin', 'yMin', 'xMax', 'yMax'].map((a) =>
                      Number($(w).attr(a)),
                    ),
                  })),
              ),
            );
      });
      break;
    }
    case 'PNG':
    case 'JPEG':
      fs.writeFileSync('/tmp/image', input);
      ocr('/tmp/image', 1);
      break;
    default:
      throw Error('format');
  }
  if (!rows.length) throw Error('empty');
  process.stdout.write(JSON.stringify(rows));
}
parse().catch(() => process.exit(1));
