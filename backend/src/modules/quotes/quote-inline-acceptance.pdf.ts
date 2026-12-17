import PDFKit from 'pdfkit';
import {
  decodePDFRawStream,
  PDFArray,
  PDFDocument,
  PDFRawStream,
  rgb,
  type PDFPage,
} from 'pdf-lib';
import sharp from 'sharp';
import {
  buildTheme,
  FONTS,
  METRICS,
  registerFonts,
} from '../artifact-rendering/renderers/pdf/kit/theme';
import type { CustomerAcceptance } from './quote-accepted-document.service';

/** Encontra as duas linhas vizinhas desenhadas por signatureBlock no PDF congelado. */
function signaturePosition(page: PDFPage) {
  const { width, height } = page.getSize();
  const left = METRICS.pageMargin;
  const column = (width - 2 * left - METRICS.gutter) / 2;
  const right = left + column + METRICS.gutter;
  const contents = page.node.Contents();
  const streams =
    contents instanceof PDFArray
      ? contents.asArray().map((ref) => page.doc.context.lookup(ref))
      : [contents];
  const text = streams
    .flatMap((stream) =>
      stream instanceof PDFRawStream
        ? [Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')]
        : [],
    )
    .join('\n');
  const close = (a: number, b: number) => Math.abs(a - b) < 0.02;
  const rows = [
    ...text.matchAll(/^([\d.]+) ([\d.]+) m\s+([\d.]+) ([\d.]+) l\s+0\.7 w\b/gm),
  ]
    .map(
      ([, x, y, end, y2]) =>
        [Number(x), Number(y), Number(end), Number(y2)] as const,
    )
    .filter(([, y, , y2]) => close(y, y2));
  const line = rows.find(
    ([x, y, end]) =>
      close(x, right) &&
      close(end, right + column) &&
      rows.some(
        ([otherX, otherY, otherEnd]) =>
          close(otherX, left) &&
          close(otherEnd, left + column) &&
          close(otherY, y),
      ),
  );
  return line ? { x: right, y: height - line[1], width: column } : null;
}

/** Troca só o campo do cliente. A proposta original continua intacta no storage. */
export async function stampQuoteAcceptance(
  original: Buffer,
  acceptance: CustomerAcceptance,
): Promise<Buffer> {
  const pdf = await PDFDocument.load(original, { updateMetadata: false });
  const target = pdf
    .getPages()
    .slice()
    .reverse()
    .map((page) => ({ page, field: signaturePosition(page) }))
    .find(({ field }) => field !== null);
  if (!target?.field)
    throw new Error('Campo de aceite ausente no PDF original');
  const {
    page,
    field: { x, y, width },
  } = target;

  const signature = await pdf.embedPng(
    await sharp(acceptance.signature, {
      limitInputPixels: 4_000_000,
    })
      .png()
      .toBuffer(),
  );
  const size = signature.scaleToFit(width * 0.7, 46);
  page.drawImage(signature, {
    x: x + (width - size.width) / 2,
    y: y + 4 + (46 - size.height) / 2,
    ...size,
  });

  const signedAt = `${new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' }).format(acceptance.signedAt)} (UTC)`;
  const label = await signedLabel(width, acceptance.signerName, signedAt);
  const [overlay] = await pdf.embedPdf(label, [0]);
  page.drawRectangle({ x, y: y - 40, width, height: 39, color: rgb(1, 1, 1) });
  page.drawPage(overlay!, { x, y: y - 40 });

  // O registro completo continua no banco e acompanha o PDF como anexo interno,
  // sem criar uma página extra nem expor a prova de origem no corpo da proposta.
  await pdf.attach(
    Buffer.from(
      [
        `Aceite do orçamento ${acceptance.code}`,
        `Cliente: ${acceptance.signerName}`,
        `Assinado em: ${signedAt}`,
        `SHA-256 da proposta original: ${acceptance.originalSha256}`,
        ...(acceptance.identityLines ?? []),
      ].join('\n'),
      'utf8',
    ),
    'registro-do-aceite.txt',
    {
      mimeType: 'text/plain',
      creationDate: acceptance.signedAt,
      modificationDate: acceptance.signedAt,
    },
  );
  pdf.setModificationDate(acceptance.signedAt);
  return Buffer.from(await pdf.save());
}

function signedLabel(
  width: number,
  name: string,
  signedAt: string,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const document = new PDFKit({ size: [width, 40], margin: 0 });
    const chunks: Buffer[] = [];
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('error', reject);
    document.on('end', () => resolve(Buffer.concat(chunks)));
    registerFonts(document);
    const theme = buildTheme();
    const options = {
      width,
      height: 12,
      align: 'center' as const,
      ellipsis: true,
    };
    document
      .font(FONTS.bold)
      .fillColor(theme.ink)
      .fontSize(9)
      .text(name.replace(/\s+/g, ' '), 0, 6, options);
    document
      .font(FONTS.regular)
      .fillColor(theme.inkMuted)
      .fontSize(7.5)
      .text(`Aceite do cliente · ${signedAt}`, 0, 19, options);
    document.end();
  });
}
