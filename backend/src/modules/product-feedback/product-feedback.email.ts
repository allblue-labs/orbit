import { brandedEmail, escapeEmailHtml as escape } from '../email/email-layout';
import type { ProductFeedback } from '@prisma/client';

export const FEEDBACK_CATEGORY_LABEL: Record<string, string> = {
  PROBLEM: 'Problema',
  SUGGESTION: 'Sugestão',
  QUESTION: 'Dúvida',
  PRAISE: 'Elogio',
};
export const FEEDBACK_AREA_LABEL: Record<string, string> = {
  OPERATIONS: 'Operações e atendimentos',
  SCHEDULING: 'Agenda',
  CUSTOMERS: 'Clientes e equipamentos',
  QUOTES: 'Orçamentos e vendas',
  FINANCIAL: 'Financeiro',
  DOCUMENTS: 'Documentos e relatórios',
  PMOC: 'PMOC',
  MOBILE_APP: 'Aplicativo mobile',
  ACCOUNT: 'Conta, equipe e plano',
  OTHER: 'Outro',
};
export const FEEDBACK_SEVERITY_LABEL: Record<string, string> = {
  LOW: 'Baixa — dá para contornar',
  MEDIUM: 'Média — atrapalha o trabalho',
  HIGH: 'Alta — impede parte do trabalho',
  BLOCKING: 'Bloqueante — operação parada',
};

type FeedbackForEmail = Pick<
  ProductFeedback,
  | 'id'
  | 'category'
  | 'area'
  | 'severity'
  | 'title'
  | 'description'
  | 'pagePath'
  | 'client'
  | 'appVersion'
  | 'userAgent'
  | 'allowContact'
  | 'reporterName'
  | 'reporterEmail'
  | 'organizationName'
  | 'createdAt'
>;

/** O e-mail que chega à caixa de suporte. Responder fala com quem enviou. */
export function productFeedbackEmail(feedback: FeedbackForEmail) {
  const category =
    FEEDBACK_CATEGORY_LABEL[feedback.category] ?? feedback.category;
  const urgent =
    feedback.severity === 'BLOCKING' || feedback.severity === 'HIGH';
  const subject =
    `Orbit — ${urgent ? '[URGENTE] ' : ''}${category}: ${feedback.title}`
      .replace(/[\r\n]+/g, ' ')
      .slice(0, 200);
  const rows: [string, string | null | undefined][] = [
    ['Tipo', category],
    ['Área', FEEDBACK_AREA_LABEL[feedback.area] ?? feedback.area],
    [
      'Gravidade',
      feedback.severity
        ? (FEEDBACK_SEVERITY_LABEL[feedback.severity] ?? feedback.severity)
        : null,
    ],
    ['Organização', feedback.organizationName],
    ['Enviado por', feedback.reporterName],
    [
      'E-mail',
      feedback.allowContact
        ? feedback.reporterEmail
        : 'prefere não ser contatado',
    ],
    ['Tela', feedback.pagePath],
    [
      'Origem',
      [feedback.client === 'MOBILE' ? 'Aplicativo' : 'Web', feedback.appVersion]
        .filter(Boolean)
        .join(' '),
    ],
    ['Navegador', feedback.userAgent],
    ['Recebido em', feedback.createdAt.toISOString()],
    ['Protocolo', feedback.id],
  ];
  const present = rows.filter((row): row is [string, string] =>
    Boolean(row[1]),
  );
  const text = [
    `${category}: ${feedback.title}`,
    present.map(([label, value]) => `${label}: ${value}`).join('\n'),
    feedback.description,
    'Recebido pela página de feedback do Orbit.',
  ].join('\n\n');
  const html = `<p style="font-size:18px;font-weight:600;line-height:1.4">${escape(feedback.title)}</p>
<p style="line-height:1.7">${present
    .map(
      ([label, value]) => `<strong>${escape(label)}:</strong> ${escape(value)}`,
    )
    .join('<br>')}</p>
<div style="line-height:1.7;padding:20px;background:#f4f6fb;border-radius:12px;overflow-wrap:anywhere">${escape(feedback.description).replace(/\r?\n/g, '<br>')}</div>
<p style="font-size:13px;line-height:1.6;color:#5b6475">Recebido pela página de feedback do Orbit.${feedback.allowContact ? ' Use Responder para falar com quem enviou.' : ''}</p>`;
  return brandedEmail(subject, text, html);
}
