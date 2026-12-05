import { productFeedbackEmail } from './product-feedback.email';

const base = {
  id: '01900000-0000-7000-8000-0000000000c1',
  category: 'PROBLEM',
  area: 'OPERATIONS',
  severity: 'BLOCKING',
  title: 'Não consigo concluir a OS',
  description: 'Ao tocar em concluir aparece erro.\nAcontece em todas as OS.',
  pagePath: '/operacoes/123',
  client: 'WEB',
  appVersion: null,
  userAgent: 'Mozilla/5.0',
  allowContact: true,
  reporterName: 'Ana <script>',
  reporterEmail: 'ana@clima.com',
  organizationName: 'Clima Norte',
  createdAt: new Date('2026-12-04T12:00:00.000Z'),
};

describe('e-mail de feedback para o suporte', () => {
  it('marca urgência no assunto e traz o contexto de quem enviou', () => {
    const email = productFeedbackEmail(base);
    expect(email.subject).toBe(
      'Orbit — [URGENTE] Problema: Não consigo concluir a OS',
    );
    expect(email.text).toContain('Organização: Clima Norte');
    expect(email.text).toContain('Gravidade: Bloqueante — operação parada');
    expect(email.text).toContain('Acontece em todas as OS.');
  });

  it('escapa o HTML e respeita quem não quer ser contatado', () => {
    const email = productFeedbackEmail({ ...base, allowContact: false });
    expect(email.html).toContain('Ana &lt;script&gt;');
    expect(email.html).not.toContain('<script>');
    expect(email.text).toContain('E-mail: prefere não ser contatado');
    expect(email.text).not.toContain('ana@clima.com');
  });

  it('não deixa quebra de linha do título chegar ao assunto', () => {
    const email = productFeedbackEmail({
      ...base,
      category: 'SUGGESTION',
      severity: null,
      title: 'Linha 1\r\nBcc: x@y.z',
    });
    expect(email.subject).toBe('Orbit — Sugestão: Linha 1 Bcc: x@y.z');
  });
});
