/**
 * Dossiê do PMOC por instalação e período — pedido e geração.
 *
 * O pedido (`POST /pmoc/plans/:id/dossier/exports`) confere o plano pelo RLS
 * de quem pede, valida o período no fuso da unidade e registra o pedido na
 * trilha do plano. O worker monta um ZIP com os arquivos **já emitidos**
 * (relatórios, laudos), conferindo cada um pelo SHA-256 gravado, mais os CSV
 * de ciclos, execuções, qualidade do ar e devoluções, um índice com hashes e
 * o LEIA-ME com as pendências encontradas.
 */
import { createHash } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { RlsTransaction } from '../../database';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import { EntityNotFoundException } from '../../exceptions';
import { zipArchive, type ZipEntry } from '../../utils/zip-archive';
import { DocumentExportGeneratorRegistry } from '../document-exports/document-export.registry';
import { DocumentExportService } from '../document-exports/document-export.service';
import {
  DocumentExportRefusal,
  type DocumentExportGenerator,
  type GeneratedDocument,
} from '../document-exports/document-export.types';
import { FileObjectService } from '../storage/file-object.service';
import { pmocLocationLabel } from './pmoc-location';
import {
  pmocProcedureItems,
  pmocProcedureOutcome,
  pmocProcedureAnswers,
  pmocProcedureResults,
} from './pmoc-procedure';
import {
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_FILES,
  csv,
  dossierBounds,
  dossierPeriod,
  extensionFor,
  fileSlug,
  readme,
} from './pmoc-dossier';
import { readCorrections } from './pmoc-report-return';
import { PmocService, type PmocActor } from './pmoc.service';

const FALLBACK_TZ = 'America/Sao_Paulo';

const fileSelect = {
  id: true,
  bucket: true,
  objectKey: true,
  fileName: true,
  mimeType: true,
  sha256: true,
  status: true,
  deletedAt: true,
} satisfies Prisma.StorageFileSelect;

type StoredFile = Prisma.StorageFileGetPayload<{ select: typeof fileSelect }>;

@Injectable()
export class PmocDossierExports
  implements DocumentExportGenerator, OnModuleInit
{
  readonly kinds = ['PMOC_DOSSIER'] as const;

  constructor(
    private readonly generators: DocumentExportGeneratorRegistry,
    private readonly exports: DocumentExportService,
    private readonly rls: RlsTransaction,
    private readonly files: FileObjectService,
    private readonly pmoc: PmocService,
  ) {}

  onModuleInit(): void {
    this.generators.register(this);
  }

  /** `POST /pmoc/plans/:id/dossier/exports`. */
  request(
    id: string,
    actor: PmocActor,
    input: { from?: unknown; to?: unknown },
  ) {
    return this.rls.run(async (tx) => {
      const plan = await tx.pmocPlan.findFirst({
        where: {
          id,
          organizationId: actor.organizationId,
          businessUnitId: { in: [...actor.businessUnitIds] },
        },
        select: {
          id: true,
          businessUnitId: true,
          businessUnit: { select: { timezone: true } },
        },
      });
      if (!plan) throw new EntityNotFoundException('PmocPlan', id);
      const period = dossierPeriod(
        input,
        plan.businessUnit.timezone || FALLBACK_TZ,
      );
      const accepted = await this.exports.request(
        {
          kind: 'PMOC_DOSSIER',
          entityId: plan.id,
          businessUnitId: plan.businessUnitId,
          params: period,
        },
        tx,
      );
      await tx.auditLog.create({
        data: {
          organizationId: actor.organizationId,
          userId: actor.actorId,
          action: 'PMOC_DOSSIER_REQUESTED',
          entityType: 'PMOC_PLAN',
          entityId: plan.id,
          before: {},
          after: { exportId: accepted.exportId, ...period },
        },
      });
      return accepted;
    });
  }

  async generate({
    export: row,
    job,
  }: Parameters<
    DocumentExportGenerator['generate']
  >[0]): Promise<GeneratedDocument> {
    const actor: PmocActor = {
      organizationId: row.organizationId,
      actorId: job.actorUserId ?? '',
      permissions: [],
      businessUnitIds: job.businessUnitIds,
      isOrganizationOwner: false,
    };
    const params = (row.params ?? {}) as { from?: unknown; to?: unknown };
    const data = await this.rls.run((tx) =>
      this.collect(tx, row.entityId, row.organizationId, params),
    );
    const { plan, period, timeZone } = data;
    const generatedBy = job.actorUserId
      ? await this.rls.run((tx) =>
          tx.user.findUnique({
            where: { id: job.actorUserId! },
            select: { displayName: true },
          }),
        )
      : null;

    const entries: ZipEntry[] = [];
    const index: (string | number)[][] = [];
    const gaps: string[] = [];
    let total = 0;
    const add = (
      name: string,
      bytes: Buffer,
      description: string,
      compress: boolean,
    ) => {
      total += bytes.length;
      if (total > DOSSIER_MAX_BYTES || entries.length >= DOSSIER_MAX_FILES)
        throw new DocumentExportRefusal(
          'PMOC_DOSSIER_TOO_LARGE',
          'O dossiê passou do tamanho máximo; peça um período menor.',
        );
      entries.push({ name, data: bytes, compress });
      index.push([
        name,
        bytes.length,
        createHash('sha256').update(bytes).digest('hex'),
        description,
      ]);
    };
    const stored = async (file: StoredFile | null) => {
      if (!file || file.status !== 'AVAILABLE' || file.deletedAt) return null;
      const bytes = await this.files.read(file.bucket, file.objectKey);
      const hash = createHash('sha256').update(bytes).digest('hex');
      return file.sha256 && hash !== file.sha256 ? null : bytes;
    };

    /* Plano */
    const document = await this.pmoc.document(plan.id, actor);
    add(
      `plano/${fileSlug(document.fileName, 'plano.pdf')}`,
      Buffer.from(document.bytes),
      'Documento atual do plano',
      false,
    );

    /* Ciclos */
    const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? '';
    const local = (date: Date | null | undefined) =>
      date
        ? new Intl.DateTimeFormat('pt-BR', {
            dateStyle: 'short',
            timeStyle: 'short',
            timeZone,
          }).format(date)
        : '';
    const cicloStatus: Record<string, string> = {
      PENDING: 'Pendente',
      COMPLETED: 'Concluído',
      CANCELLED: 'Cancelado',
    };
    add(
      'ciclos.csv',
      csv(
        ['Ciclo', 'Vencimento', 'Situação', 'Realizado em'],
        data.cycles.map((c) => [
          c.sequenceNumber,
          day(c.dueOn),
          cicloStatus[c.status] ?? c.status,
          local(c.performedAt),
        ]),
      ),
      'Ciclos com vencimento no período',
      true,
    );
    for (const c of data.cycles)
      if (c.status === 'PENDING' && c.dueOn < new Date())
        gaps.push(
          `Ciclo ${c.sequenceNumber} (vencimento ${day(c.dueOn)}) em aberto.`,
        );

    /* Execuções e relatórios */
    const linhasExecucao: (string | number | null)[][] = [];
    let relatorios = 0;
    for (const e of data.executions) {
      const nome = `Manutenção ${e.sequenceNumber} — ${e.asset.name}`;
      const artifact = e.artifactExecution;
      const manifest = artifact?.manifests[0] ?? null;
      let arquivo: string | null = null;
      if (manifest) {
        const bytes = await stored(manifest.file);
        if (
          bytes &&
          (!manifest.contentHash ||
            createHash('sha256').update(bytes).digest('hex') ===
              manifest.contentHash)
        ) {
          arquivo = `relatorios/${fileSlug(`${artifact!.code}-${e.asset.name}`)}.pdf`;
          add(arquivo, bytes, `Relatório emitido — ${nome}`, false);
          relatorios++;
        } else
          gaps.push(
            `${nome}: arquivo do relatório indisponível ou com hash divergente.`,
          );
      } else
        gaps.push(
          `${nome}: sem relatório emitido${artifact ? ` (situação: ${artifact.status})` : ''}.`,
        );
      const resultados = pmocProcedureResults(e.operation?.data);
      const legado = pmocProcedureAnswers(e.operation?.data);
      const naoRealizadas = pmocProcedureItems(e.procedureSnapshot)
        .map((item) => ({
          item,
          outcome: pmocProcedureOutcome(resultados[item.key], legado[item.key]),
        }))
        .filter(({ outcome }) => !outcome.startsWith('Realizado'))
        .map(({ item, outcome }) => `${item.label}: ${outcome}`);
      linhasExecucao.push([
        e.cycle.sequenceNumber,
        e.sequenceNumber,
        e.asset.name,
        e.asset.identifier ?? e.asset.serialNumber ?? '',
        local(e.performedAt),
        e.responsibleFieldTechnician.displayName,
        artifact?.code ?? '',
        artifact?.status ?? 'NÃO EMITIDO',
        local(artifact?.approvedAt),
        manifest?.contentHash ?? '',
        arquivo ?? '',
        naoRealizadas.join(' | '),
      ]);
    }
    add(
      'execucoes.csv',
      csv(
        [
          'Ciclo',
          'Manutenção do equipamento',
          'Equipamento',
          'Identificação',
          'Realizada em',
          'Técnico',
          'Relatório',
          'Situação do relatório',
          'Aprovado pelo RT em',
          'SHA-256 do PDF',
          'Arquivo no dossiê',
          'Atividades não realizadas / não aplicáveis',
        ],
        linhasExecucao,
      ),
      'Manutenções realizadas no período',
      true,
    );

    /* Qualidade do ar */
    const medicoes: (string | number | null)[][] = [];
    const acoes: (string | number | null)[][] = [];
    let anexos = 0;
    for (const a of data.assessments) {
      const quando = local(a.collectedAt);
      for (const m of a.measurements) {
        medicoes.push([
          quando,
          a.status === 'VOIDED'
            ? `ANULADA: ${a.voidReason ?? ''}`
            : 'Registrada',
          a.collectorName,
          a.laboratoryName ?? '',
          a.reportNumber ?? '',
          m.environmentName,
          m.samplingPoint ?? '',
          m.parameterLabel,
          m.value.toString(),
          m.unit,
          m.method,
          m.limitMin?.toString() ?? '',
          m.limitMax?.toString() ?? '',
          m.limitReference ?? '',
          {
            WITHIN: 'Dentro da referência',
            OUTSIDE: 'Fora da referência',
            NO_REFERENCE: 'Sem referência definida',
          }[m.outcome] ?? m.outcome,
        ]);
        for (const acao of m.correctiveActions) {
          acoes.push([
            quando,
            m.environmentName,
            m.parameterLabel,
            acao.description,
            acao.responsible?.displayName ?? '',
            day(acao.dueOn),
            acao.status === 'RESOLVED' ? 'Encerrada' : 'Aberta',
            acao.resolution ?? '',
            local(acao.resolvedAt),
          ]);
          if (acao.status !== 'RESOLVED')
            gaps.push(
              `Ação corretiva aberta: ${m.parameterLabel} em ${m.environmentName} (coleta de ${quando}).`,
            );
        }
      }
      for (const anexo of a.attachments) {
        const bytes = await stored(anexo.storageFile);
        if (!bytes) {
          gaps.push(
            `Anexo de qualidade do ar indisponível (coleta de ${quando}).`,
          );
          continue;
        }
        anexos++;
        add(
          `qualidade-do-ar/anexos/${fileSlug(`${day(a.collectedAt)}-${anexo.id.slice(-8)}-${anexo.caption ?? anexo.kind}`)}.${extensionFor(anexo.storageFile.mimeType, anexo.storageFile.fileName)}`,
          bytes,
          `Anexo da coleta de ${quando}${anexo.caption ? ` — ${anexo.caption}` : ''}`,
          false,
        );
      }
    }
    add(
      'qualidade-do-ar/medicoes.csv',
      csv(
        [
          'Coleta',
          'Situação',
          'Coletor',
          'Laboratório',
          'Nº do laudo',
          'Ambiente',
          'Ponto',
          'Parâmetro',
          'Valor',
          'Unidade',
          'Método',
          'Limite mínimo (RT)',
          'Limite máximo (RT)',
          'Referência do limite',
          'Resultado',
        ],
        medicoes,
      ),
      'Medições de qualidade do ar no período',
      true,
    );
    add(
      'qualidade-do-ar/acoes-corretivas.csv',
      csv(
        [
          'Coleta',
          'Ambiente',
          'Parâmetro',
          'Ação',
          'Responsável',
          'Prazo',
          'Situação',
          'Resolução',
          'Encerrada em',
        ],
        acoes,
      ),
      'Ações corretivas das medições do período',
      true,
    );

    /* Devoluções (L4) */
    add(
      'revisoes.csv',
      csv(
        [
          'Equipamento',
          'Revisão devolvida',
          'Devolvida em',
          'Devolvida por',
          'Motivo',
          'Correções',
          'Resposta',
          'Reenviada em',
        ],
        data.returns.map((r) => [
          r.equipmentExecution.asset.name,
          r.revisionNumber,
          local(r.returnedAt),
          r.returnedBy?.displayName ?? '',
          r.reason,
          readCorrections(r.corrections)
            .flatMap((c) =>
              c.changes.map((m) =>
                m.field === 'notes'
                  ? `Observação: ${m.before ?? '—'} → ${m.after ?? '—'}`
                  : `${m.item}: ${m.before} → ${m.after}`,
              ),
            )
            .join(' | '),
          r.response ?? '',
          local(r.resubmittedAt),
        ]),
      ),
      'Devoluções de relatório pelo RT no período',
      true,
    );
    for (const r of data.returns)
      if (!r.resubmittedAt)
        gaps.push(
          `Relatório de ${r.equipmentExecution.asset.name} devolvido pelo RT e ainda não reenviado.`,
        );

    /* LEIA-ME e índice, por último: descrevem o que entrou. */
    const tecnico = plan.technicalResponsible?.displayName ?? null;
    if (!tecnico) gaps.push('Plano sem responsável técnico definido.');
    const leiame = readme({
      plan: { code: plan.code, name: plan.name },
      customer: plan.customer.tradeName ?? plan.customer.legalName,
      installation: pmocLocationLabel(plan.serviceLocation) ?? null,
      technicalResponsible: tecnico,
      period,
      timeZone,
      generatedAt: new Date(),
      generatedBy: generatedBy?.displayName ?? null,
      counts: {
        cycles: data.cycles.length,
        executions: data.executions.length,
        reports: relatorios,
        assessments: data.assessments.length,
        attachments: anexos,
        returns: data.returns.length,
      },
      gaps,
    });
    add('LEIA-ME.txt', leiame, 'Resumo e pendências', true);
    const indice = csv(['Arquivo', 'Bytes', 'SHA-256', 'Descrição'], index);
    entries.push({ name: 'indice.csv', data: indice, compress: true });

    return {
      bytes: zipArchive(entries),
      fileName: `dossie-${fileSlug(plan.code)}-${period.from}-a-${period.to}.zip`,
      contentType: 'application/zip',
    };
  }

  /** Tudo o que o dossiê lê, numa transação sob o RLS do job. */
  private async collect(
    tx: PrismaTransactionClient,
    planId: string,
    organizationId: string,
    params: { from?: unknown; to?: unknown },
  ) {
    const plan = await tx.pmocPlan.findFirst({
      where: { id: planId, organizationId },
      select: {
        id: true,
        code: true,
        name: true,
        serviceLocation: true,
        businessUnit: { select: { timezone: true } },
        customer: { select: { legalName: true, tradeName: true } },
        technicalResponsible: { select: { displayName: true } },
      },
    });
    if (!plan) throw new EntityNotFoundException('PmocPlan', planId);
    const timeZone = plan.businessUnit.timezone || FALLBACK_TZ;
    /* Revalida: o período pode ter sido aceito ontem e o pedido é o mesmo. */
    const period = dossierPeriod(
      params,
      timeZone,
      new Date(Date.now() + 86_400_000 * 2),
    );
    const { start, end } = dossierBounds(period, timeZone);

    const cycles = await tx.pmocExecution.findMany({
      where: {
        organizationId,
        planId,
        dueOn: {
          gte: new Date(`${period.from}T00:00:00Z`),
          lte: new Date(`${period.to}T00:00:00Z`),
        },
      },
      select: {
        sequenceNumber: true,
        dueOn: true,
        status: true,
        performedAt: true,
      },
      orderBy: { sequenceNumber: 'asc' },
    });
    const executions = await tx.pmocEquipmentExecution.findMany({
      where: {
        organizationId,
        planId,
        status: 'COMPLETED',
        performedAt: { gte: start, lt: end },
      },
      select: {
        sequenceNumber: true,
        performedAt: true,
        procedureSnapshot: true,
        asset: {
          select: { name: true, identifier: true, serialNumber: true },
        },
        cycle: { select: { sequenceNumber: true } },
        responsibleFieldTechnician: { select: { displayName: true } },
        operation: { select: { data: true } },
        artifactExecution: {
          select: {
            code: true,
            status: true,
            approvedAt: true,
            manifests: {
              where: {
                isActive: true,
                format: 'PDF',
                status: 'ISSUED',
                deletedAt: null,
                revokedAt: null,
              },
              orderBy: { revision: 'desc' },
              take: 1,
              select: { contentHash: true, file: { select: fileSelect } },
            },
          },
        },
      },
      orderBy: [{ performedAt: 'asc' }, { id: 'asc' }],
    });
    const assessments = await tx.pmocAirQualityAssessment.findMany({
      where: { organizationId, planId, collectedAt: { gte: start, lt: end } },
      select: {
        collectedAt: true,
        status: true,
        voidReason: true,
        collectorName: true,
        laboratoryName: true,
        reportNumber: true,
        measurements: {
          orderBy: [{ environmentName: 'asc' }, { parameterLabel: 'asc' }],
          select: {
            environmentName: true,
            samplingPoint: true,
            parameterLabel: true,
            value: true,
            unit: true,
            method: true,
            limitMin: true,
            limitMax: true,
            limitReference: true,
            outcome: true,
            correctiveActions: {
              orderBy: { createdAt: 'asc' },
              select: {
                description: true,
                dueOn: true,
                status: true,
                resolution: true,
                resolvedAt: true,
                responsible: { select: { displayName: true } },
              },
            },
          },
        },
        attachments: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            kind: true,
            caption: true,
            storageFile: { select: fileSelect },
          },
        },
      },
      orderBy: { collectedAt: 'asc' },
    });
    const returns = await tx.pmocReportReturn.findMany({
      where: { organizationId, planId, returnedAt: { gte: start, lt: end } },
      select: {
        revisionNumber: true,
        returnedAt: true,
        reason: true,
        corrections: true,
        response: true,
        resubmittedAt: true,
        returnedBy: { select: { displayName: true } },
        equipmentExecution: { select: { asset: { select: { name: true } } } },
      },
      orderBy: { returnedAt: 'asc' },
    });
    return { plan, period, timeZone, cycles, executions, assessments, returns };
  }
}
