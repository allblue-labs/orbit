import { PDFDocument, PDFName } from 'pdf-lib';
import {
  ConversationFileRejected,
  decodeConversationFile,
  processConversationFile,
  safeFileName,
  sanitizePdf,
} from './connect-conversation-files';
import {
  messageLimits,
  normalizeMessageBody,
} from './connect-conversation.service';
import { connectConversationDeepLink } from './connect-conversation.worker';

const reason = async (work: () => Promise<unknown>) => {
  try {
    await work();
  } catch (error) {
    if (error instanceof ConversationFileRejected) return error.reason;
    throw error;
  }
  return null;
};

describe('CN-04 — anexos das conversas', () => {
  it('nome de arquivo: sem caminho, controle nem extensão declarada', () => {
    expect(safeFileName('../../etc/passwd.png', 'webp', 'foto')).toBe(
      'passwd.webp',
    );
    expect(safeFileName('orçamento\u0000<script>.pdf', 'pdf', 'doc')).toBe(
      'orçamento_script_.pdf',
    );
    expect(safeFileName(undefined, 'pdf', 'documento')).toBe('documento.pdf');
  });

  it('data URI: só tipos aceitos e dentro do limite', () => {
    expect(() => decodeConversationFile('data:text/html;base64,PGI+')).toThrow(
      ConversationFileRejected,
    );
    const big = Buffer.alloc(700_001, 1).toString('base64');
    expect(() =>
      decodeConversationFile(`data:application/pdf;base64,${big}`),
    ).toThrow('SIZE');
  });

  it('PDF reconstruído: sem anotações, ações nem metadados', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    page.node.set(PDFName.of('AA'), doc.context.obj({}));
    doc.setAuthor('Fulano de Tal');
    doc.setTitle('Documento pessoal');
    const { body, pageCount } = await sanitizePdf(
      Buffer.from(await doc.save()),
    );
    expect(pageCount).toBe(1);
    const text = body.toString('latin1');
    expect(text).not.toContain('Fulano');
    expect(text).not.toContain('Documento pessoal');
    const clean = await PDFDocument.load(body);
    expect(clean.getPage(0).node.get(PDFName.of('AA'))).toBeUndefined();
  });

  it('PDF inválido, vazio ou longo demais é recusado', async () => {
    expect(await reason(() => sanitizePdf(Buffer.from('%PDF-1.4 lixo')))).toBe(
      'UNREADABLE',
    );
    expect(await reason(() => sanitizePdf(Buffer.from('nada')))).toBe('FORMAT');
    const long = await PDFDocument.create();
    for (let i = 0; i < 21; i += 1) long.addPage([10, 10]);
    const longBytes = Buffer.from(await long.save());
    expect(await reason(() => sanitizePdf(longBytes))).toBe('PAGES');
  });

  it('imagem com tipo declarado diferente do conteúdo é recusada', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage([10, 10]);
    const bytes = Buffer.from(await pdf.save()).toString('base64');
    expect(
      await reason(() =>
        processConversationFile(
          { dataUri: `data:image/png;base64,${bytes}` },
          () => Promise.resolve(Buffer.from('x')),
        ),
      ),
    ).toBe('FORMAT');
  });
});

describe('CN-04 — texto, limites e links', () => {
  it('normaliza quebras e remove controles e caracteres invisíveis', () => {
    expect(normalizeMessageBody('  Olá\u200b\r\nmundo\u202e\u0007  ')).toBe(
      'Olá\nmundo',
    );
    expect(normalizeMessageBody('a\n\n\n\n\n\nb')).toBe('a\n\n\nb');
  });

  it('recusa texto longo e excesso de links com código tipado', () => {
    expect(() => normalizeMessageBody('x'.repeat(2001))).toThrow(
      expect.objectContaining({ code: 'CONNECT_MESSAGE_INVALID' }) as Error,
    );
    expect(() =>
      normalizeMessageBody('http://a http://b http://c www.d.com'),
    ).toThrow(
      expect.objectContaining({ code: 'CONNECT_MESSAGE_INVALID' }) as Error,
    );
    expect(normalizeMessageBody('veja http://a e http://b')).toContain(
      'http://a',
    );
  });

  it('limites por lado, configuráveis por ambiente', () => {
    expect(messageLimits('PARTY', {})).toMatchObject({
      burst: 10,
      daily: 60,
      partyBeforeReply: 5,
    });
    expect(
      messageLimits('COMPANY', { CONNECT_MESSAGE_DAILY_COMPANY: '200' }).daily,
    ).toBe(200);
    expect(
      messageLimits('COMPANY', { CONNECT_MESSAGE_BURST: '-3' }).burst,
    ).toBe(10);
  });

  it('link do push do consumidor só identifica a conversa', () => {
    expect(connectConversationDeepLink('0190-abc')).toBe(
      '/connect/conversations/0190-abc',
    );
  });
});
