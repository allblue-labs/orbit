import PDFKit from 'pdfkit';
import type { DocumentContext } from '../artifact-rendering/renderers/pdf/kit/document-context';
import {
  definitionCard,
  sectionTitle,
  groupLabel,
  table,
} from '../artifact-rendering/renderers/pdf/kit/blocks';
import {
  contentWidth,
  ensureSpace,
  paintFrames,
} from '../artifact-rendering/renderers/pdf/kit/page-frame';
import {
  buildTheme,
  FONTS,
  METRICS,
  registerFonts,
} from '../artifact-rendering/renderers/pdf/kit/theme';

export interface OperationPeriodReportRow {
  code: string;
  title: string;
  completedAt: string;
  services: string;
  technician: string | undefined;
  annex: number | null;
  detail: {
    context: DocumentContext;
    unitName: string;
    items: string[];
    materials: string[];
    checklists: { title: string; answers: [string, string][] }[];
    observations: { title: string; text: string }[];
  };
}

export function renderOperationPeriodReport(input: {
  issuer: string;
  customer: string;
  periodLabel: string;
  rows: OperationPeriodReportRow[];
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const theme = buildTheme();
    const doc = new PDFKit({
      size: 'A4',
      bufferPages: true,
      margins: {
        top: METRICS.compactHeaderHeight,
        bottom: METRICS.footerHeight + 8,
        left: METRICS.pageMargin,
        right: METRICS.pageMargin,
      },
      info: { Title: 'Relatório de atendimentos', Creator: 'Orbit' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    registerFonts(doc);
    doc.y = METRICS.headerHeight;
    definitionCard(
      doc,
      [
        { label: 'Cliente', value: input.customer, full: true },
        { label: 'Período de conclusão', value: input.periodLabel },
        {
          label: 'Ordens de serviço concluídas',
          value: String(input.rows.length),
        },
      ],
      theme,
    );
    sectionTitle(doc, 'Histórico de atendimentos', theme);
    table(
      doc,
      [
        { header: 'OS', weight: 1 },
        { header: 'Concluída em', weight: 1.35 },
        { header: 'Atendimento e serviços', weight: 2.8 },
        { header: 'Técnico', weight: 1.6 },
        { header: 'Detalhes', weight: 1.1 },
      ],
      input.rows.map((row) => [
        row.code,
        row.completedAt,
        `${row.title}\n${row.services}`,
        row.technician,
        row.annex !== null ? `Anexo ${row.annex}` : 'Registro abaixo',
      ]),
      theme,
      { continuationLabel: 'Histórico de atendimentos (continuação)' },
    );
    if (input.rows.some((row) => row.annex !== null)) {
      doc
        .font(FONTS.regular)
        .fontSize(9)
        .fillColor(theme.ink)
        .text(
          'Os anexos reúnem as páginas dos PDFs emitidos para cada OS, na ordem do histórico.',
          doc.page.margins.left,
          doc.y,
          { width: contentWidth(doc) },
        );
    }

    for (const row of input.rows) {
      if (row.annex !== null) continue;
      const { context, unitName, items, materials, checklists, observations } =
        row.detail;
      sectionTitle(doc, `${row.code} - ${row.title}`, theme);
      definitionCard(
        doc,
        [
          {
            label: 'Fonte',
            value: 'Registro do atendimento (sem PDF individual disponível).',
            full: true,
          },
          { label: 'Unidade executora', value: unitName },
          {
            label: 'Início e duração',
            value: [context.operation?.startedAt, context.operation?.duration]
              .filter(Boolean)
              .join(' · '),
          },
          {
            label: 'Local de atendimento',
            value: [context.customer?.address, context.operation?.sector]
              .filter(Boolean)
              .join(' · '),
            full: true,
          },
          {
            label: 'Local do serviço secundário',
            value: [
              context.operation?.secondaryService?.address,
              context.operation?.secondaryService?.sector,
            ]
              .filter(Boolean)
              .join(' · '),
            full: true,
          },
          {
            label: 'Equipe de apoio',
            value: context.operation?.auxiliaryTechnicians?.join(', '),
            full: true,
          },
        ],
        theme,
      );
      const equipment =
        context.equipment?.map((item) =>
          [
            item.name,
            item.identifier,
            item.manufacturer,
            item.model,
            item.sector,
          ]
            .filter(Boolean)
            .join(' · '),
        ) ?? [];
      const paragraphs = [
        { title: 'Serviços', text: items.join('\n') },
        { title: 'Equipamentos', text: equipment.join('\n') },
        { title: 'Materiais aplicados', text: materials.join('\n') },
        ...observations,
      ];
      for (const { title, text } of paragraphs) {
        if (!text) continue;
        groupLabel(doc, title, theme);
        doc
          .font(FONTS.regular)
          .fontSize(9.5)
          .fillColor(theme.ink)
          .text(text, doc.page.margins.left, doc.y, {
            width: contentWidth(doc),
            lineGap: 2,
          });
        doc.y += 6;
      }
      for (const checklist of checklists) {
        const newPage = ensureSpace(doc, 68);
        groupLabel(
          doc,
          newPage ? `${row.code} · ${checklist.title}` : checklist.title,
          theme,
        );
        table(
          doc,
          [
            { header: 'Verificação', weight: 2 },
            { header: 'Resposta', weight: 1.4 },
          ],
          checklist.answers,
          theme,
          {
            continuationLabel: `${row.code} · ${checklist.title} (continuação)`,
          },
        );
      }
    }

    paintFrames(
      doc,
      {
        documentTitle: 'Relatório de atendimentos',
        documentCode: 'Histórico de OS',
        emitter: { tradeName: input.issuer },
      },
      theme,
    );
    doc.end();
  });
}
