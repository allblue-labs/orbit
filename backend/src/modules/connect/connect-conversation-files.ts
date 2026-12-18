/**
 * Anexos das conversas do Connect: o arquivo que chega nunca é o que se
 * guarda.
 *
 * - Imagem (JPEG, PNG, WebP, HEIC): conferida pela assinatura dos bytes e
 *   reprocessada pelo mesmo pipeline das fotos do CN-03 — sem EXIF/GPS, até
 *   1920 px, WebP.
 * - PDF: conferido pela assinatura, recusado se cifrado ou acima de 20
 *   páginas, e **reconstruído** página a página num documento novo, sem
 *   ações, scripts, formulários, anotações, anexos embutidos nem metadados.
 *
 * O nome do arquivo é só exibição: higienizado, com a extensão do tipo real.
 */
import { PDFDocument, PDFName } from 'pdf-lib';
import { detectImageMime } from '../storage/image-signature';

export const CONVERSATION_FILE_LIMITS = {
  /** Bytes decodificados aceitos na entrada (o corpo JSON tem teto de 1 MB). */
  maxInputBytes: 700_000,
  maxPdfPages: 20,
  acceptedMimeTypes: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',
    'application/pdf',
  ],
} as const;

export interface ProcessedConversationFile {
  body: Buffer;
  mimeType: 'image/webp' | 'application/pdf';
  extension: 'webp' | 'pdf';
  fileName: string;
  pageCount: number | null;
}

export class ConversationFileRejected extends Error {
  constructor(
    readonly reason: 'FORMAT' | 'SIZE' | 'PAGES' | 'ENCRYPTED' | 'UNREADABLE',
  ) {
    super(reason);
    this.name = 'ConversationFileRejected';
  }
}

const DATA_URI =
  /^data:(image\/jpeg|image\/png|image\/webp|image\/heic|application\/pdf);base64,([A-Za-z0-9+/=]+)$/;

/** Nome exibível: sem caminho, sem controle, com a extensão do tipo real. */
export function safeFileName(
  raw: string | undefined,
  extension: string,
  fallback: string,
): string {
  const base = (raw ?? '')
    .split(/[\\/]/)
    .pop()!
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex -- nome sem caracteres de controle
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .replace(/[^\p{L}\p{N} ._()-]/gu, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${base || fallback}.${extension}`;
}

export function decodeConversationFile(dataUri: string): {
  declared: string;
  raw: Buffer;
} {
  const match = DATA_URI.exec(dataUri);
  if (!match) throw new ConversationFileRejected('FORMAT');
  const raw = Buffer.from(match[2]!, 'base64');
  if (!raw.length) throw new ConversationFileRejected('FORMAT');
  if (raw.length > CONVERSATION_FILE_LIMITS.maxInputBytes)
    throw new ConversationFileRejected('SIZE');
  return { declared: match[1]!, raw };
}

/** PDF reconstruído: só o conteúdo das páginas atravessa. */
export async function sanitizePdf(
  raw: Buffer,
): Promise<{ body: Buffer; pageCount: number }> {
  if (raw.subarray(0, 5).toString('latin1') !== '%PDF-')
    throw new ConversationFileRejected('FORMAT');
  let source: PDFDocument;
  try {
    source = await PDFDocument.load(raw, {
      updateMetadata: false,
      throwOnInvalidObject: true,
    });
  } catch (error) {
    if (error instanceof Error && /encrypt/i.test(error.message))
      throw new ConversationFileRejected('ENCRYPTED');
    throw new ConversationFileRejected('UNREADABLE');
  }
  let pageCount: number;
  try {
    pageCount = source.getPageCount();
  } catch {
    throw new ConversationFileRejected('UNREADABLE');
  }
  if (pageCount < 1 || pageCount > CONVERSATION_FILE_LIMITS.maxPdfPages)
    throw new ConversationFileRejected('PAGES');
  try {
    const clean = await PDFDocument.create({ updateMetadata: false });
    const pages = await clean.copyPages(source, source.getPageIndices());
    for (const page of pages) {
      // Anotações carregam links, widgets de formulário e ações (/A, /JS).
      page.node.delete(PDFName.of('Annots'));
      page.node.delete(PDFName.of('AA'));
      clean.addPage(page);
    }
    clean.setTitle('');
    clean.setAuthor('');
    clean.setSubject('');
    clean.setKeywords([]);
    clean.setCreator('Orbit Connect');
    clean.setProducer('Orbit Connect');
    const body = Buffer.from(await clean.save({ useObjectStreams: true }));
    return { body, pageCount };
  } catch {
    // Estrutura que o load tolerou mas a cópia não: arquivo ilegível.
    throw new ConversationFileRejected('UNREADABLE');
  }
}

export async function processConversationFile(
  input: { dataUri: string; fileName?: string },
  optimizeImage: (raw: Buffer, mime: string) => Promise<Buffer>,
): Promise<ProcessedConversationFile> {
  const { declared, raw } = decodeConversationFile(input.dataUri);
  if (declared === 'application/pdf') {
    const { body, pageCount } = await sanitizePdf(raw);
    return {
      body,
      mimeType: 'application/pdf',
      extension: 'pdf',
      fileName: safeFileName(input.fileName, 'pdf', 'documento'),
      pageCount,
    };
  }
  if (detectImageMime(raw) !== declared)
    throw new ConversationFileRejected('FORMAT');
  let body: Buffer;
  try {
    body = await optimizeImage(raw, declared);
  } catch {
    throw new ConversationFileRejected('UNREADABLE');
  }
  return {
    body,
    mimeType: 'image/webp',
    extension: 'webp',
    fileName: safeFileName(input.fileName, 'webp', 'foto'),
    pageCount: null,
  };
}
