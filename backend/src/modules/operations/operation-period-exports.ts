import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { RequestContextService } from '../../context';
import { RlsTransaction } from '../../database';
import { EntityNotFoundException, ValidationException } from '../../exceptions';
import { DocumentContextBuilder } from '../artifact-rendering/document-context.builder';
import { answerText } from '../artifact-rendering/renderers/pdf/documents/answer-text';
import { DocumentExportGeneratorRegistry } from '../document-exports/document-export.registry';
import { DocumentExportService } from '../document-exports/document-export.service';
import {
  DocumentExportRefusal,
  type DocumentExportGenerator,
} from '../document-exports/document-export.types';
import { FileObjectService } from '../storage/file-object.service';
import { operationKindLabel } from './operation-kind-labels';
import {
  operationPeriod,
  operationPeriodBounds,
  type OperationPeriod,
} from './operation-period';
import {
  renderOperationPeriodReport,
  type OperationPeriodReportRow,
} from './operation-period-report.pdf';
import { formatServiceOrderNumber } from './service-order-number';

const DEFAULT_TIMEZONE = 'America/Recife';
const MAX_ORDERS = 500;
const MAX_BYTES = 48 * 1024 * 1024;
const OS_TYPES = ['SERVICE_ORDER', 'ORDEM_SERVICO'];
const issuedPdf = {
  isActive: true,
  status: 'ISSUED',
  deletedAt: null,
  format: 'PDF',
};
const technician = { select: { displayName: true } } as const;
const reportOrder = {
  code: true,
  serviceOrderNumber: true,
  title: true,
  kind: true,
  secondaryKind: true,
  description: true,
  sector: true,
  secondarySector: true,
  createdAt: true,
  startedAt: true,
  completedAt: true,
  location: true,
  businessUnit: { select: { legalName: true, tradeName: true } },
  customerAddress: true,
  secondaryCustomerAddress: true,
  responsibleFieldTechnician: technician,
  completedBy: technician,
  auxiliaryTechnicians: {
    select: { user: technician },
    orderBy: { assignedAt: 'asc' },
  },
  serviceItems: {
    select: {
      serviceSlot: true,
      description: true,
      quantity: true,
      unit: true,
    },
    orderBy: [{ serviceSlot: 'asc' }, { position: 'asc' }, { id: 'asc' }],
  },
  assets: {
    select: {
      asset: {
        select: {
          name: true,
          identifier: true,
          manufacturer: true,
          model: true,
          location: true,
        },
      },
    },
  },
  materials: {
    where: { origin: 'APPLIED', deletedAt: null },
    select: { description: true, quantity: true, unit: true, notes: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  checklistExecutions: {
    where: { status: 'COMPLETED' },
    select: {
      templateSnapshot: true,
      answers: true,
      serviceSlot: true,
      notes: true,
    },
    orderBy: [{ serviceSlot: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  },
  history: {
    where: { action: 'FIELD_NOTE_ADDED' },
    select: { details: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  artifactExecutions: {
    where: {
      deletedAt: null,
      snapshot: { artifactType: { in: OS_TYPES } },
      manifests: { some: issuedPdf },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: {
      manifests: {
        where: issuedPdf,
        take: 1,
        select: {
          contentHash: true,
          file: {
            select: {
              bucket: true,
              objectKey: true,
              sizeBytes: true,
              deletedAt: true,
              status: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.OperationSelect;
type ReportOrder = Prisma.OperationGetPayload<{ select: typeof reportOrder }>;

function ordersInPeriod(
  customerId: string,
  organizationId: string,
  units: readonly string[],
  period: OperationPeriod,
  timezone: string,
): Prisma.OperationWhereInput {
  return {
    customerId,
    organizationId,
    businessUnitId: { in: [...units] },
    status: 'COMPLETED',
    serviceOrderNumber: { not: null },
    deletedAt: null,
    completedAt: operationPeriodBounds(period, timezone),
  };
}

function record(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

const brDate = (day: string) => day.split('-').reverse().join('/');

function tooLarge(): DocumentExportRefusal {
  return new DocumentExportRefusal(
    'OPERATION_PERIOD_TOO_LARGE',
    'O relatório ficou grande demais para um único PDF. Escolha um período menor.',
  );
}

function snapshotText(value: unknown, fallback: string): string {
  return typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
    ? String(value)
    : fallback;
}

@Injectable()
export class OperationPeriodExports
  implements DocumentExportGenerator, OnModuleInit
{
  readonly kinds = ['OPERATION_PERIOD'] as const;

  constructor(
    private readonly registry: DocumentExportGeneratorRegistry,
    private readonly exports: DocumentExportService,
    private readonly contexts: RequestContextService,
    private readonly rls: RlsTransaction,
    private readonly files: FileObjectService,
    private readonly documents: DocumentContextBuilder,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  request(customerId: string, input: OperationPeriod) {
    const context = this.contexts.get();
    const organizationId = context.organizationId;
    if (!organizationId || !context.businessUnitIds.length)
      throw new EntityNotFoundException('Cliente', customerId);

    return this.rls.run(async (tx) => {
      const customer = await tx.customer.findFirst({
        where: { id: customerId, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!customer) throw new EntityNotFoundException('Cliente', customerId);
      const unit = context.businessUnitId
        ? await tx.businessUnit.findFirst({
            where: { id: context.businessUnitId, organizationId },
            select: { timezone: true },
          })
        : null;
      const timezone = unit?.timezone ?? DEFAULT_TIMEZONE;
      const period = operationPeriod(input, timezone);
      const first = await tx.operation.findFirst({
        where: ordersInPeriod(
          customerId,
          organizationId,
          context.businessUnitIds,
          period,
          timezone,
        ),
        select: { id: true },
      });
      if (!first)
        throw new ValidationException(
          'Nenhuma ordem de serviço concluída neste período.',
          undefined,
          'OPERATION_PERIOD_EMPTY',
        );
      return this.exports.request(
        {
          kind: 'OPERATION_PERIOD',
          entityId: customerId,
          businessUnitId: null,
          params: {
            ...period,
            timezone,
            businessUnitIds: [...context.businessUnitIds],
          },
        },
        tx,
      );
    });
  }

  async generate({
    export: row,
    job,
    signal,
  }: Parameters<DocumentExportGenerator['generate']>[0]) {
    const params = record(row.params);
    const timezone =
      typeof params.timezone === 'string' ? params.timezone : DEFAULT_TIMEZONE;
    const period = operationPeriod(params, timezone);
    const { customer, orders } = await this.rls.run(async (tx) => {
      const customer = await tx.customer.findFirst({
        where: {
          id: row.entityId,
          organizationId: row.organizationId,
          deletedAt: null,
        },
        select: {
          legalName: true,
          tradeName: true,
          organization: { select: { displayName: true } },
        },
      });
      if (!customer) throw new EntityNotFoundException('Cliente', row.entityId);
      const orders = await tx.operation.findMany({
        where: ordersInPeriod(
          row.entityId,
          row.organizationId,
          job.businessUnitIds,
          period,
          timezone,
        ),
        orderBy: [
          { completedAt: 'asc' },
          { serviceOrderNumber: 'asc' },
          { id: 'asc' },
        ],
        take: MAX_ORDERS + 1,
        select: {
          ...reportOrder,
          artifactExecutions: {
            ...reportOrder.artifactExecutions,
            // Uma OS transferida não pode expor o PDF do cliente anterior.
            where: {
              ...reportOrder.artifactExecutions.where,
              customerId: row.entityId,
            },
          },
        },
      });
      return { customer, orders };
    });
    if (!orders.length)
      throw new DocumentExportRefusal(
        'OPERATION_PERIOD_EMPTY',
        'Nenhuma ordem de serviço concluída neste período.',
      );
    if (orders.length > MAX_ORDERS) throw tooLarge();

    const annexes = await PDFDocument.create();
    const entries: OperationPeriodReportRow[] = [];
    let annexCount = 0;
    let bytesRead = 0;
    for (const order of orders) {
      signal?.throwIfAborted();
      const manifest = order.artifactExecutions[0]?.manifests[0];
      const file = manifest?.file;
      let annex: number | null = null;
      if (
        file?.status === 'AVAILABLE' &&
        !file.deletedAt &&
        manifest?.contentHash
      ) {
        if (file.sizeBytes > BigInt(MAX_BYTES - bytesRead)) throw tooLarge();
        const content = await this.files.read(file.bucket, file.objectKey);
        bytesRead += content.length;
        if (bytesRead > MAX_BYTES) throw tooLarge();
        if (FileObjectService.hash(content) === manifest.contentHash) {
          const original = await PDFDocument.load(content, {
            updateMetadata: false,
          }).catch(() => null);
          if (original?.getPageCount()) {
            const pages = await annexes.copyPages(
              original,
              original.getPageIndices(),
            );
            for (const page of pages) annexes.addPage(page);
            annex = ++annexCount;
          }
        }
      }
      entries.push(this.reportRow(order, timezone, annex));
    }

    const summary = await renderOperationPeriodReport({
      issuer: customer.organization.displayName,
      customer: customer.tradeName || customer.legalName,
      periodLabel: `${brDate(period.from)} a ${brDate(period.to)} · ${timezone}`,
      rows: entries,
    });
    const cover = await PDFDocument.load(summary);
    const coverPages = await annexes.copyPages(cover, cover.getPageIndices());
    coverPages.forEach((page, index) => annexes.insertPage(index, page));
    annexes.setTitle('Relatório de atendimentos');
    annexes.setCreator('Orbit');
    signal?.throwIfAborted();
    const bytes = Buffer.from(await annexes.save());
    if (bytes.length > MAX_BYTES) throw tooLarge();
    return {
      bytes,
      fileName: `historico-os-${period.from}-${period.to}.pdf`,
      contentType: 'application/pdf',
    };
  }

  private reportRow(
    order: ReportOrder,
    timezone: string,
    annex: number | null,
  ): OperationPeriodReportRow {
    const context = this.documents.build({
      businessUnit: { timezone },
      customer: {},
      operation: order,
    });
    const slot = (value: string | null) =>
      order.secondaryKind
        ? value === 'SECONDARY'
          ? 'Secundário · '
          : 'Primário · '
        : '';
    const observations = [
      {
        title: 'Descrição do atendimento',
        text: order.description?.trim() ?? '',
      },
    ];
    for (const entry of order.history) {
      const details = record(entry.details);
      if (
        details.visibility === 'CUSTOMER_VISIBLE' &&
        typeof details.note === 'string'
      )
        observations.push({
          title:
            details.kind === 'REQUEST'
              ? 'Solicitação do cliente'
              : 'Observação da execução',
          text: details.note.trim(),
        });
    }
    const checklists = order.checklistExecutions.flatMap((checklist) => {
      const snapshot = record(checklist.templateSnapshot);
      const answers = record(checklist.answers);
      if (!Array.isArray(snapshot.items) || !snapshot.items.length) return [];
      const items = (snapshot.items as unknown[]).map(
        (raw, index): [string, string] => {
          const item = record(raw);
          const id = snapshotText(item.key, String(index));
          const label = snapshotText(item.label, id);
          const type = snapshotText(item.type, 'BOOLEAN');
          return [
            label,
            answerText({
              id,
              label,
              type,
              order: index,
              required: false,
              hidden: false,
              value: answers[id] ?? null,
            }) || 'Sem resposta',
          ];
        },
      );
      if (checklist.notes?.trim())
        items.push(['Observações', checklist.notes.trim()]);
      return [
        {
          title:
            slot(checklist.serviceSlot) +
            snapshotText(snapshot.name, 'Checklist'),
          answers: items,
        },
      ];
    });
    return {
      code: formatServiceOrderNumber(order.serviceOrderNumber) ?? order.code,
      title: order.title,
      services: [order.kind, order.secondaryKind]
        .map((kind) => kind && operationKindLabel(kind))
        .filter(Boolean)
        .join(' / '),
      completedAt: context.operation?.completedAt ?? '—',
      technician:
        context.operation?.fieldTechnician ?? context.operation?.completedBy,
      annex,
      detail: {
        context,
        unitName: order.businessUnit.tradeName || order.businessUnit.legalName,
        items: order.serviceItems.map(
          (item) =>
            `${slot(item.serviceSlot)}${item.description} · ${item.quantity.toString()} ${item.unit}`,
        ),
        materials: order.materials.map((item) =>
          [
            `${item.description} · ${item.quantity.toString()} ${item.unit}`,
            item.notes,
          ]
            .filter(Boolean)
            .join(' · '),
        ),
        checklists,
        observations,
      },
    };
  }
}
