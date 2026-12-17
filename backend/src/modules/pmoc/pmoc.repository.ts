import {
  credentialTypesFor,
  pmocRecord,
  responsibilityRecordFor,
} from './pmoc-responsibility';
import { TenantOperationPolicy } from '../tenant-operations/tenant-operation.policy';
import { Optional } from '@nestjs/common';
import { FieldAssignmentOutbox } from '../notifications/field-assignment-outbox';
/**
 * Persistência do domínio PMOC.
 *
 * ## O calendário é do Postgres
 *
 * `make_interval(months => 6)` a partir de 31 de agosto dá 28 de fevereiro —
 * `setMonth` em JavaScript daria 3 de março. Num plano semestral que roda por
 * anos, essa diferença acumula e a manutenção "semestral" escorrega de mês. A
 * rolagem da periodicidade acontece **em SQL**, sempre.
 *
 * ## Hoje é o dia do servidor
 *
 * `current_date` no banco. A conformidade não pode depender do relógio de quem
 * consulta: o mesmo plano precisa estar vencido para o técnico em campo e para
 * o gestor no escritório.
 *
 * ## Um ciclo por vencimento
 *
 * `INSERT … ON CONFLICT DO NOTHING` sobre `(plan_id, due_on)`: rolagem
 * disparada duas vezes — por retry da fila ou por dois cliques — produz um
 * ciclo, não dois. E como a ordem de serviço pendura no ciclo, não há como
 * nascerem duas ordens para a mesma manutenção.
 */
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { RequestContextService } from '../../context';
import type { PmocProcedureResults } from './pmoc.read-models';
import {
  ConflictException,
  EntityNotFoundException,
  ForbiddenException,
  ValidationException,
} from '../../exceptions';
import { readProcedureSchedule } from './pmoc-activity-frequency';
import {
  correctionChanges,
  readCorrections,
  type PmocCorrectionEntry,
} from './pmoc-report-return';
import {
  executionPmocProcedure,
  pmocProcedure,
  pmocProcedureAnswers,
  pmocProcedureItems,
  pmocProcedureResults,
  pmocProcedureFields,
  validatePmocProcedureResults,
} from './pmoc-procedure';
import {
  PaginationHelper,
  PrismaService,
  RlsTransaction,
} from '../../database';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import { generateUuidV7 } from '../../utils';
import { DomainEventEmitter } from '../automations/domain-event.emitter';
import {
  buildSuggestedCode,
  plannedExecutionCount,
  toDateOnly,
} from './pmoc.domain';
import type { FrequencyUnit } from './pmoc.domain';
import { nextPmocDueOnSql } from './pmoc-schedule.sql';
import { assignmentAuthorizationRequired } from '../operations/recurring-authorization';
import type {
  PmocAnalyticsQueryDto,
  PmocPlanQueryDto,
  PmocUpcomingQueryDto,
} from './pmoc.dto';

const technicalReviewView = {
  businessUnitId: true,
  planId: true,
  technicalResponsibleSnapshot: true,
  artifactExecution: {
    select: {
      id: true,
      status: true,
      approvedAt: true,
      renderStatus: true,
      snapshot: { select: { structureHash: true, metadata: true } },
    },
  },
} satisfies Prisma.PmocEquipmentExecutionSelect;

type TechnicalReviewScope = {
  executionId: string;
  organizationId: string;
  businessUnitIds: readonly string[];
};

const technicalReviewWhere = (scope: TechnicalReviewScope) => ({
  id: scope.executionId,
  organizationId: scope.organizationId,
  businessUnitId: { in: [...scope.businessUnitIds] },
  status: 'COMPLETED',
});

const planView = {
  id: true,
  code: true,
  name: true,
  status: true,
  notes: true,
  startsOn: true,
  endsOn: true,
  frequencyAmount: true,
  frequencyUnit: true,
  dueSoonDays: true,
  technicalResponsibleUserId: true,
  serviceLocation: true,
  scope: true,
  technicalDocumentation: true,
  serviceTypes: true,
  procedure: true,
  schedulingPaused: true,
  reviewRequired: true,
  responsibilityRecord: true,
  lastExecutedAt: true,
  nextDueOn: true,
  activatedAt: true,
  createdAt: true,
  updatedAt: true,
  businessUnit: { select: { id: true, legalName: true, tradeName: true } },
  customer: { select: { id: true, legalName: true, tradeName: true } },
  technician: { select: { id: true, displayName: true } },
  technicalResponsible: { select: { id: true, displayName: true } },
  createdBy: { select: { id: true, displayName: true } },
  /* O envio vigente do contrato. Editar o plano revoga os envios (assinados
     inclusive), então o que sobra sem `revokedAt` vale para esta versão. */
  signatureLinks: {
    where: { revokedAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: { signedAt: true, expiresAt: true },
  },
  _count: {
    select: { coverages: { where: { deletedAt: null } } },
  },
} satisfies Prisma.PmocPlanSelect;

/**
 * O roteiro vem junto da unidade em toda leitura.
 *
 * Não é conveniência: é o que diz se a unidade tem algo a descrever no
 * relatório. `create` e `update` usam o mesmo include porque uma resposta de
 * escrita com forma diferente da leitura obrigaria o cliente a recarregar para
 * saber o que acabou de gravar.
 */
const unitView = {
  checklistTemplate: { select: { id: true, name: true, items: true } },
} satisfies Prisma.PmocUnitInclude;

const artifactSourceInclude = {
  cycle: {
    include: {
      plan: {
        include: {
          customer: true,
          businessUnit: true,
          units: { include: { unit: { include: unitView } } },
        },
      },
    },
  },
  asset: true,
  responsibleFieldTechnician: {
    select: { id: true, displayName: true },
  },
  completedBy: { select: { id: true, displayName: true } },
  operation: {
    include: {
      materials: {
        where: { deletedAt: null, origin: 'APPLIED' },
        orderBy: { createdAt: 'asc' },
      },
      auxiliaryTechnicians: {
        where: { removedAt: null },
        include: { user: { select: { id: true, displayName: true } } },
      },
    },
  },
  fieldEvidence: {
    where: { status: 'FINALIZED' },
    orderBy: { createdAt: 'asc' },
    include: { storageFile: true },
  },
  evidence: {
    orderBy: { createdAt: 'asc' },
    include: { storageFile: true },
  },
} satisfies Prisma.PmocEquipmentExecutionInclude;

type ArtifactSource = Prisma.PmocEquipmentExecutionGetPayload<{
  include: typeof artifactSourceInclude;
}>;

/** O que a revisão reenviada leva ao documento. */
export type PmocReportRevisionContext = {
  number: number;
  history: {
    revision: number;
    reason: string;
    returnedAt: string;
    returnedBy: string | null;
    corrections: unknown;
    response: string | null;
    resubmittedAt: string | null;
    resubmittedBy: string | null;
  }[];
};

const coverageView = {
  id: true,
  startsOn: true,
  endsOn: true,
  notes: true,
  asset: {
    select: {
      id: true,
      name: true,
      category: true,
      identifier: true,
      serialNumber: true,
      status: true,
    },
  },
} satisfies Prisma.PmocEquipmentCoverageSelect;

const executionView = {
  id: true,
  sequenceNumber: true,
  dueOn: true,
  status: true,
  performedAt: true,
  notes: true,
  schedulingEventId: true,
  createdAt: true,
  completedBy: { select: { id: true, displayName: true } },
  operation: { select: { id: true, code: true, status: true } },
  artifactExecution: { select: { id: true, code: true, status: true } },
} satisfies Prisma.PmocExecutionSelect;

const equipmentExecutionView = {
  id: true,
  status: true,
  /* A posição desta execução na história **deste** equipamento no plano. */
  sequenceNumber: true,
  performedAt: true,
  startedAt: true,
  completedAt: true,
  notes: true,
  procedureSnapshot: true,
  procedureSchedule: true,
  updatedAt: true,
  technicalResponsibleSnapshot: true,
  asset: {
    select: {
      id: true,
      name: true,
      identifier: true,
      serialNumber: true,
      category: true,
    },
  },
  responsibleFieldTechnician: { select: { id: true, displayName: true } },
  operation: {
    select: {
      id: true,
      code: true,
      status: true,
      data: true,
      auxiliaryTechnicians: {
        where: { removedAt: null },
        select: { user: { select: { id: true, displayName: true } } },
      },
    },
  },
  artifactExecution: { select: { id: true, code: true, status: true } },
  /* A devolução aberta, quando o RT pediu correção do relatório. */
  reportReturns: {
    where: { resubmittedAt: null },
    take: 1,
    select: {
      revisionNumber: true,
      reason: true,
      returnedAt: true,
      returnedBy: { select: { id: true, displayName: true } },
    },
  },
  fieldEvidence: {
    where: { status: 'FINALIZED' },
    orderBy: { createdAt: 'asc' as const },
    select: {
      id: true,
      caption: true,
      createdAt: true,
      storageFile: {
        select: {
          id: true,
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          status: true,
        },
      },
    },
  },
  evidence: {
    orderBy: { createdAt: 'asc' as const },
    select: {
      id: true,
      kind: true,
      caption: true,
      createdAt: true,
      storageFile: {
        select: {
          id: true,
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          status: true,
        },
      },
    },
  },
} satisfies Prisma.PmocEquipmentExecutionSelect;

export type PlanRecord = Prisma.PmocPlanGetPayload<{ select: typeof planView }>;

/** Uma unidade como o plano a declarou, com o roteiro dela. */
export type PlanUnitRecord = Prisma.PmocUnitGetPayload<{
  include: typeof unitView;
}>;
export type CoverageRecord = Prisma.PmocEquipmentCoverageGetPayload<{
  select: typeof coverageView;
}>;
export type ExecutionRecord = Prisma.PmocExecutionGetPayload<{
  select: typeof executionView;
}>;
export type EquipmentExecutionRecord = Prisma.PmocEquipmentExecutionGetPayload<{
  select: typeof equipmentExecutionView;
}>;

export interface CreatePlanData {
  organizationId: string;
  businessUnitId: string;
  customerId: string;
  /** `null` quando o produto deve gerar — a alocação é atômica com o insert. */
  code: string | null;
  /** Só para montar o código gerado; identidade continua sendo o UUID. */
  customerName: string;
  name: string;
  startsOn: string;
  endsOn: string | null;
  frequencyAmount: number;
  frequencyUnit: FrequencyUnit;
  dueSoonDays: number;
  technicianUserId: string | null;
  technicalResponsibleUserId: string | null;
  serviceLocation?: Prisma.InputJsonValue;
  scope?: Prisma.InputJsonValue;
  technicalDocumentation?: Prisma.InputJsonValue;
  serviceTypes: Prisma.InputJsonValue;
  procedure: Prisma.InputJsonValue;
  schedulingPaused: boolean;
  reviewRequired: boolean;
  responsibilityRecord?: Prisma.InputJsonValue;
  notes: string | null;
  createdById: string;
  /** Equipamentos que participam do plano desde a criação. */
  assetIds?: readonly string[];
  /// As unidades que o plano declara — o que o relatório final lista.
  unitIds?: readonly string[];
}

@Injectable()
export class PmocRepository {
  private readonly logger = new Logger(PmocRepository.name);

  constructor(
    private readonly rls: RlsTransaction,
    private readonly contexts: RequestContextService,
    /**
     * Os eventos saem **de dentro da transação do domínio**.
     *
     * É o padrão outbox já usado por operações, orçamentos e estoque: ou o fato
     * e o evento acontecem juntos, ou nenhum dos dois. Emitir depois do commit
     * abriria a janela em que a manutenção foi registrada e a automação nunca
     * soube.
     */
    private readonly events: DomainEventEmitter,
    /**
     * Conexão sem contexto de inquilino, para o acesso por token.
     *
     * Quem abre o link de assinatura não tem sessão: não há organização no contexto,
     * e a política de `pmoc_plan_signature_links` não teria como ser satisfeita. As
     * duas funções `SECURITY DEFINER` da PR-58 são o caminho estreito disso, e elas
     * são chamadas por aqui — fora da transação de RLS, porque não há inquilino a
     * declarar. A credencial é o token, e a validação dele é dentro da função.
     */
    private readonly prisma: PrismaService,
    private readonly operational: TenantOperationPolicy,
    @Optional() private readonly assignmentPush?: FieldAssignmentOutbox,
  ) {}

  /* ---------------------------------------------------------------- */
  /* Link de assinatura do contrato                                    */
  /* ---------------------------------------------------------------- */

  /**
   * Cria o link e revoga o anterior, na mesma transação.
   *
   * A revogação vem antes por necessidade, não por estilo: o índice parcial
   * `pmoc_signature_links_pending_unique` recusa um segundo link pendente do mesmo
   * plano, e é ele que garante a regra quando duas telas pedem link ao mesmo tempo.
   * Revogar depois de inserir seria tentar inserir contra o índice.
   *
   * Links já assinados não são tocados: eles são a prova de uma assinatura coletada,
   * e gerar um link novo não apaga o que o contratante assinou.
   */
  createSignatureLink(data: {
    organizationId: string;
    planId: string;
    tokenHash: string;
    expiresAt: Date;
    createdById: string;
    expectedVersion: Date;
    publicSummary: Prisma.InputJsonValue;
    documentBucket: string;
    documentProvider: string;
    documentObjectKey: string;
    documentSha256: string;
  }) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM pmoc_plans WHERE id=${data.planId}::uuid AND organization_id=${data.organizationId}::uuid FOR UPDATE`;
      const current = await tx.pmocPlan.findFirst({
        where: {
          id: data.planId,
          organizationId: data.organizationId,
          deletedAt: null,
        },
        select: { updatedAt: true },
      });
      if (
        !current ||
        current.updatedAt.getTime() !== data.expectedVersion.getTime()
      )
        throw new ConflictException(
          'O contrato mudou durante a geração. Atualize e gere outro link.',
        );
      await tx.pmocPlanSignatureLink.updateMany({
        where: {
          planId: data.planId,
          organizationId: data.organizationId,
          revokedAt: null,
          signedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      return tx.pmocPlanSignatureLink.create({
        data: {
          organizationId: data.organizationId,
          planId: data.planId,
          tokenHash: data.tokenHash,
          expiresAt: data.expiresAt,
          createdById: data.createdById,
          publicSummary: data.publicSummary,
          documentBucket: data.documentBucket,
          documentProvider: data.documentProvider,
          documentObjectKey: data.documentObjectKey,
          documentSha256: data.documentSha256,
        },
        select: { id: true, expiresAt: true, createdAt: true },
      });
    });
  }

  /** O envio aguardando o cliente, ainda no prazo, se houver. */
  pendingSignatureLink(planId: string, organizationId: string, now: Date) {
    return this.rls.run((tx) =>
      tx.pmocPlanSignatureLink.findFirst({
        where: {
          planId,
          organizationId,
          revokedAt: null,
          signedAt: null,
          expiresAt: { gt: now },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, expiresAt: true },
      }),
    );
  }

  /** Quantos acessos ao app o cliente tem em condição de entrar. */
  customerAppAccessCount(customerId: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.customerPortalIdentity.count({
        where: {
          customerId,
          organizationId,
          status: { in: ['ACTIVE', 'INVITED'] },
          disabledAt: null,
        },
      }),
    );
  }

  /** A assinatura coletada mais recente do plano — a que vai no contrato. */
  latestSignature(planId: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.pmocPlanSignatureLink.findFirst({
        where: {
          planId,
          organizationId,
          signedAt: { not: null },
          revokedAt: null,
        },
        orderBy: { signedAt: 'desc' },
        select: {
          signerName: true,
          signerDocument: true,
          signedAt: true,
          signatureEvidence: true,
          signatureFile: {
            select: { bucket: true, objectKey: true, mimeType: true },
          },
        },
      }),
    );
  }

  /**
   * O contrato que o token abre — pela função estreita, sem inquilino no contexto.
   *
   * Linha ausente significa token que não existe. A função distingue isso de token
   * malformado, que ela recusa com erro: um `LIKE` acidental não varre a tabela.
   */
  async signatureLinkByToken(tokenHash: string) {
    const rows = await this.prisma.$queryRaw<
      {
        state: string;
        plan_code: string;
        plan_name: string;
        starts_on: Date;
        ends_on: Date | null;
        frequency_amount: number;
        frequency_unit: string;
        customer_name: string;
        emitter_name: string;
        covered_equipment: number;
        technical_responsible: string | null;
        signer_name: string | null;
        signed_at: Date | null;
        expires_at: Date;
        document_available: boolean;
      }[]
    >`SELECT * FROM app_pmoc_signature_link_read(${tokenHash})`;
    return rows[0] ?? null;
  }

  async publicSignatureDocument(tokenHash: string) {
    const rows = await this.prisma.$queryRaw<
      {
        bucket: string;
        object_key: string;
        sha256: string;
        plan_code: string;
      }[]
    >`SELECT * FROM app_pmoc_signature_document(${tokenHash})`;
    return rows[0] ?? null;
  }

  /**
   * A assinatura de um link **já assinado**, para o PDF público levar o aceite.
   * Link pendente, revogado sem assinatura ou token inexistente: `null`.
   */
  async signatureAcceptance(tokenHash: string) {
    const rows = await this.prisma.$queryRaw<
      {
        signer_name: string;
        signer_document: string | null;
        signed_at: Date;
        signature_bucket: string;
        signature_object_key: string;
        signature_sha256: string | null;
      }[]
    >`SELECT * FROM app_pmoc_signature_acceptance(${tokenHash})`;
    return rows[0] ?? null;
  }

  /**
   * O escopo de um contrato assinado e vigente — organização, unidade e plano —
   * para reemitir o PDF com a assinatura no lugar. `null` quando o link não
   * está assinado, foi substituído ou há uma assinatura mais recente.
   */
  async signedContractScope(tokenHash: string) {
    const rows = await this.prisma.$queryRaw<
      { organization_id: string; business_unit_id: string; plan_id: string }[]
    >`SELECT * FROM app_pmoc_signed_contract_scope(${tokenHash})`;
    return rows[0] ?? null;
  }

  /** Grava a prova de origem num link recém-assinado (uma vez só). */
  async setSignatureEvidence(tokenHash: string, evidence: unknown) {
    const rows = await this.prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT app_pmoc_signature_link_set_evidence(${tokenHash}, ${JSON.stringify(evidence)}::jsonb) AS ok`;
    return rows[0]?.ok === true;
  }

  /** A prova de origem de um link assinado, para o PDF. */
  async signatureEvidence(tokenHash: string): Promise<unknown> {
    const rows = await this.prisma.$queryRaw<{ evidence: unknown }[]>`
      SELECT app_pmoc_signature_evidence(${tokenHash}) AS evidence`;
    return rows[0]?.evidence ?? null;
  }

  /** Registra a assinatura do contratante — arquivo e marca, na mesma transação. */
  async signatureUploadScope(tokenHash: string): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<
      { organization_id: string | null }[]
    >`
      SELECT app_pmoc_signature_upload_scope(${tokenHash}) AS organization_id`;
    const organizationId = rows[0]?.organization_id ?? null;
    if (organizationId)
      await this.operational.assertCapabilityTenant(organizationId);
    return organizationId;
  }

  async signByToken(input: {
    tokenHash: string;
    signerName: string;
    signerDocument?: string;
    signerEmail?: string;
    ip?: string;
    userAgent?: string;
    bucket: string;
    objectKey: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    provider: string;
  }): Promise<{ state: string; signed: boolean }> {
    const rows = await this.prisma.$queryRaw<
      { state: string; signed: boolean }[]
    >`SELECT * FROM app_pmoc_signature_link_sign_storage(
        ${input.tokenHash},
        ${input.signerName},
        ${input.signerDocument ?? null},
        ${input.signerEmail ?? null},
        ${input.ip ?? null},
        ${input.userAgent ?? null},
        ${input.bucket},
        ${input.objectKey},
        ${input.mimeType},
        ${input.sizeBytes}::bigint,
        ${input.sha256},
        ${input.provider}
      )`;
    return rows[0] ?? { state: 'INEXISTENTE', signed: false };
  }

  /* ---------------------------------------------------------------- */
  /* Planos                                                            */
  /* ---------------------------------------------------------------- */

  create(data: CreatePlanData, actorId: string) {
    return this.rls.run(async (tx) => {
      /**
       * O código nasce **aqui dentro**, quando não veio um customizado.
       *
       * Pedir a sugestão e depois criar com ela é uma corrida perdida: quatro
       * telas abertas leem `002` e três falham ao salvar. A sugestão é só uma
       * previsão; quem consome o número é esta transação, e o incremento
       * acontece na mesma que insere o plano.
       */
      const code = data.code ?? (await this.nextCode(tx, data));

      const plan = await tx.pmocPlan.create({
        data: {
          organizationId: data.organizationId,
          businessUnitId: data.businessUnitId,
          customerId: data.customerId,
          code,
          name: data.name,
          startsOn: new Date(`${data.startsOn}T00:00:00.000Z`),
          endsOn: data.endsOn ? new Date(`${data.endsOn}T00:00:00.000Z`) : null,
          frequencyAmount: data.frequencyAmount,
          frequencyUnit: data.frequencyUnit,
          dueSoonDays: data.dueSoonDays,
          technicianUserId: data.technicianUserId,
          technicalResponsibleUserId: data.technicalResponsibleUserId,
          serviceLocation: data.serviceLocation,
          scope: data.scope,
          technicalDocumentation: data.technicalDocumentation,
          serviceTypes: data.serviceTypes,
          procedure: data.procedure,
          schedulingPaused: data.schedulingPaused,
          reviewRequired: data.reviewRequired,
          responsibilityRecord: data.responsibilityRecord,
          notes: data.notes,
          createdById: data.createdById,
        },
        select: planView,
      });

      /**
       * As coberturas nascem **dentro da mesma transação**.
       *
       * Antes o plano era criado num comando e os equipamentos em outro. Entre
       * os dois existia um plano operacional sem equipamento nenhum — e, se o
       * segundo comando falhasse, ele ficava assim. Um PMOC sem equipamento
       * não projeta execução: é um plano que não manda ninguém a lugar nenhum.
       */
      if (data.assetIds?.length) {
        await tx.pmocEquipmentCoverage.createMany({
          data: data.assetIds.map((assetId) => ({
            id: generateUuidV7(),
            organizationId: data.organizationId,
            planId: plan.id,
            assetId,
            startsOn: new Date(`${data.startsOn}T00:00:00.000Z`),
            endsOn: null,
          })),
        });
      }

      /**
       * As unidades declaradas, na mesma transação, pela mesma razão.
       *
       * Unidade descreve o serviço — é o que o relatório final lista. Um
       * plano criado sem elas e completado depois existiria, no intervalo,
       * como um PMOC que não diz o que faz.
       */
      if (data.unitIds?.length) {
        await tx.pmocPlanUnit.createMany({
          data: data.unitIds.map((unitId) => ({
            id: generateUuidV7(),
            planId: plan.id,
            unitId,
          })),
        });
      }

      await this.audit(
        tx,
        plan.id,
        data.organizationId,
        actorId,
        'PMOC_PLAN_CREATED',
        {
          code,
          name: data.name,
          equipmentCount: data.assetIds?.length ?? 0,
          unitCount: data.unitIds?.length ?? 0,
        },
      );
      return plan;
    });
  }

  /**
   * Aloca e devolve o próximo código livre, dentro da transação recebida.
   *
   * O `ON CONFLICT DO UPDATE` incrementa e devolve na mesma instrução: duas
   * transações concorrentes serializam na linha do contador e recebem valores
   * diferentes. Nenhuma precisa de retry no cliente.
   */
  private async nextCode(
    tx: PrismaTransactionClient,
    data: Pick<
      CreatePlanData,
      'organizationId' | 'customerId' | 'customerName'
    >,
  ): Promise<string> {
    for (let tentativa = 0; tentativa < 50; tentativa += 1) {
      const linhas = await tx.$queryRaw<{ last_value: number }[]>`
        INSERT INTO pmoc_code_sequences (organization_id, customer_id, last_value, updated_at)
        VALUES (${data.organizationId}::uuid, ${data.customerId}::uuid, 1, now())
        ON CONFLICT (organization_id, customer_id) DO UPDATE
          SET last_value = pmoc_code_sequences.last_value + 1,
              updated_at = now()
        RETURNING last_value
      `;
      const candidato = buildSuggestedCode(
        data.customerName,
        linhas[0]?.last_value ?? 1,
      );

      /**
       * O número pode estar ocupado por um código digitado à mão. Avança —
       * consumindo a sequência, para que o próximo create não tropece no
       * mesmo — em vez de devolver um código que a constraint recusaria.
       */
      const ocupado = await tx.pmocPlan.findFirst({
        where: {
          organizationId: data.organizationId,
          code: candidato,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!ocupado) return candidato;
    }
    throw new ConflictException(
      'Could not allocate a free PMOC code for this customer',
    );
  }

  /**
   * O próximo número da sequência do cliente — e o código que sai dele.
   *
   * ## Por que não é `COUNT(*) + 1`
   *
   * A unicidade do código é parcial: `pmoc_plans_code_unique_active` só vale
   * onde `deleted_at IS NULL`. Contar planos devolveria um número já usado no
   * instante em que alguém apagasse um, e o histórico ganharia dois
   * `PMOC-CLIENTE-003` distintos.
   *
   * O `ON CONFLICT DO UPDATE` incrementa e devolve na mesma instrução: duas
   * transações concorrentes serializam na linha e recebem valores diferentes.
   * Nenhuma delas precisa de retry no cliente.
   *
   * [reserve] separa as duas necessidades do §22: a sugestão só **lê** o
   * próximo número, e o create **consome** um. Uma tela aberta e abandonada
   * não deve queimar `007` para sempre.
   */
  allocateCode(input: {
    organizationId: string;
    customerId: string;
    customerName: string;
    reserve: boolean;
  }) {
    return this.rls.run(async (tx) => {
      let sequencia: number;

      if (input.reserve) {
        const linhas = await tx.$queryRaw<{ last_value: number }[]>`
          INSERT INTO pmoc_code_sequences (organization_id, customer_id, last_value, updated_at)
          VALUES (${input.organizationId}::uuid, ${input.customerId}::uuid, 1, now())
          ON CONFLICT (organization_id, customer_id) DO UPDATE
            SET last_value = pmoc_code_sequences.last_value + 1,
                updated_at = now()
          RETURNING last_value
        `;
        sequencia = linhas[0]?.last_value ?? 1;
      } else {
        const linhas = await tx.$queryRaw<{ last_value: number }[]>`
          SELECT last_value FROM pmoc_code_sequences
           WHERE organization_id = ${input.organizationId}::uuid
             AND customer_id = ${input.customerId}::uuid
        `;
        sequencia = (linhas[0]?.last_value ?? 0) + 1;
      }

      /**
       * O contador pode apontar para um número já ocupado por um código
       * digitado à mão. Avança até achar livre, e leva o contador junto quando
       * está reservando — senão a próxima chamada tropeçaria no mesmo.
       */
      for (let tentativa = 0; tentativa < 50; tentativa += 1) {
        const candidato = buildSuggestedCode(input.customerName, sequencia);
        const existente = await tx.pmocPlan.findFirst({
          where: {
            organizationId: input.organizationId,
            code: candidato,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (!existente) {
          if (input.reserve && tentativa > 0) {
            await tx.$executeRaw`
              UPDATE pmoc_code_sequences
                 SET last_value = GREATEST(last_value, ${sequencia}), updated_at = now()
               WHERE organization_id = ${input.organizationId}::uuid
                 AND customer_id = ${input.customerId}::uuid
            `;
          }
          return { code: candidato, sequence: sequencia };
        }
        sequencia += 1;
      }

      return {
        code: buildSuggestedCode(input.customerName, sequencia),
        sequence: sequencia,
      };
    });
  }

  /**
   * Estes equipamentos são mesmo deste cliente?
   *
   * A pergunta é do backend, não da tela. O seletor já mostra só o que é do
   * cliente, mas quem manda o corpo da requisição é quem quiser — e um
   * `assetId` de outro cliente entraria como cobertura sem esta checagem.
   */
  findEligibleAssets(input: {
    organizationId: string;
    customerId: string;
    assetIds: readonly string[];
  }) {
    return this.rls.run((tx) =>
      tx.asset.findMany({
        where: {
          id: { in: [...input.assetIds] },
          organizationId: input.organizationId,
          customerId: input.customerId,
          deletedAt: null,
        },
        select: {
          id: true,
          name: true,
          status: true,
          model: true,
          manufacturer: true,
          location: true,
          customerId: true,
        },
      }),
    );
  }

  update(
    id: string,
    organizationId: string,
    actorId: string,
    data: Prisma.PmocPlanUpdateInput,
    action: string,
    before: Record<string, unknown>,
  ) {
    return this.rls.run(async (tx) => {
      /* Quem estava com cada equipamento, lido antes de o plano sair do ar:
         depois do cancelamento não há mais de onde tirar isso. */
      const avisarCancelamento =
        action === 'PMOC_PLAN_CANCELLED' && this.assignmentPush
          ? await this.assignmentPush.pmocPlanRecipients(tx, id)
          : [];
      const plan = await tx.pmocPlan.update({
        where: { id },
        data,
        select: planView,
      });
      for (const item of avisarCancelamento)
        await this.assignmentPush?.pmocWithdrawn(
          tx,
          item.cycleId,
          item.assetId,
          item.recipients,
          'CANCELLED',
        );
      if (action === 'PMOC_PLAN_UPDATED' || action === 'PMOC_PLAN_CANCELLED')
        await tx.pmocPlanSignatureLink.updateMany({
          where: { organizationId, planId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      if (
        data.technician !== undefined ||
        data.serviceLocation !== undefined ||
        data.procedure !== undefined ||
        data.scope !== undefined ||
        data.serviceTypes !== undefined
      ) {
        await tx.pmocExecution.updateMany({
          where: {
            planId: id,
            organizationId,
            status: 'PENDING',
            equipmentExecutions: { none: {} },
          },
          data: {
            authorizedAt: null,
            authorizedById: null,
            updatedAt: new Date(),
          },
        });
      }
      await this.audit(tx, id, organizationId, actorId, action, before, {
        status: plan.status,
        nextDueOn: plan.nextDueOn,
      });
      return plan;
    });
  }

  find(id: string, organizationId: string) {
    return this.rls.run(async (tx) => {
      await this.expireStale(tx, organizationId);
      const plan = await tx.pmocPlan.findFirst({
        where: { id, organizationId, deletedAt: null },
        select: planView,
      });
      if (!plan) {
        await this.logNotFoundContext(tx, 'PmocPlan', id, organizationId);
      }
      return plan;
    });
  }

  /**
   * Listagem, com o filtro de conformidade **resolvido no banco**.
   *
   * `compliance` não é coluna: é a comparação entre `next_due_on`,
   * `current_date` e a antecedência do plano. Filtrar por ela em memória
   * exigiria trazer todos os planos para descartar a maioria — e a página
   * devolvida seria a errada.
   */
  list(
    organizationId: string,
    query: PmocPlanQueryDto,
    /** RT por papel de acesso: só os planos em que ele é o responsável. */
    technicalResponsibleUserId?: string,
  ) {
    const pagination = PaginationHelper.normalize(query.page, query.limit);

    return this.rls.run(async (tx) => {
      await this.expireStale(tx, organizationId);

      const filters = Prisma.sql`
        p.organization_id = ${organizationId}::uuid
        AND p.deleted_at IS NULL
        ${technicalResponsibleUserId ? Prisma.sql`AND p.technical_responsible_user_id = ${technicalResponsibleUserId}::uuid` : Prisma.empty}
        ${query.status ? Prisma.sql`AND p.status = ${query.status}` : Prisma.empty}
        ${query.businessUnitId ? Prisma.sql`AND p.business_unit_id = ${query.businessUnitId}::uuid` : Prisma.empty}
        ${query.customerId ? Prisma.sql`AND p.customer_id = ${query.customerId}::uuid` : Prisma.empty}
        ${
          query.search
            ? Prisma.sql`AND (p.name ILIKE ${`%${query.search}%`} OR p.code ILIKE ${`%${query.search}%`})`
            : Prisma.empty
        }
        ${
          query.dueUntil
            ? Prisma.sql`AND p.next_due_on IS NOT NULL AND p.next_due_on <= ${query.dueUntil}::date`
            : Prisma.empty
        }
        ${
          query.assetId
            ? Prisma.sql`AND EXISTS (
                SELECT 1 FROM pmoc_equipment_coverages c
                 WHERE c.plan_id = p.id AND c.deleted_at IS NULL
                   AND c.asset_id = ${query.assetId}::uuid
              )`
            : Prisma.empty
        }
        ${query.compliance ? Prisma.sql`AND ${this.complianceFilter(query.compliance)}` : Prisma.empty}
      `;

      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT p.id
          FROM pmoc_plans p
         WHERE ${filters}
         ORDER BY p.next_due_on ASC NULLS LAST, p.created_at DESC
         LIMIT ${pagination.limit} OFFSET ${(pagination.page - 1) * pagination.limit}
      `;
      const counted = await tx.$queryRaw<{ total: bigint }[]>`
        SELECT COUNT(*) AS total FROM pmoc_plans p WHERE ${filters}
      `;
      const total = counted[0]?.total ?? 0n;

      const ids = rows.map((row) => row.id);
      const plans = ids.length
        ? await tx.pmocPlan.findMany({
            where: { id: { in: ids } },
            select: planView,
          })
        : [];

      /** A ordem é a do SQL; `findMany` não a preserva. */
      const byId = new Map(plans.map((plan) => [plan.id, plan]));
      const ordered = ids
        .map((id) => byId.get(id))
        .filter((plan): plan is PlanRecord => Boolean(plan));

      return PaginationHelper.result(ordered, Number(total), pagination);
    });
  }

  /** O predicado de conformidade, em SQL — a mesma régua de `evaluateCompliance`. */
  private complianceFilter(status: string) {
    switch (status) {
      case 'OVERDUE':
        return Prisma.sql`(p.status = 'ACTIVE' AND p.next_due_on IS NOT NULL AND p.next_due_on < current_date)`;
      case 'DUE_SOON':
        return Prisma.sql`(
          p.status = 'ACTIVE' AND p.next_due_on IS NOT NULL
          AND p.next_due_on >= current_date
          AND p.next_due_on <= current_date + (p.due_soon_days || ' days')::interval
        )`;
      case 'UP_TO_DATE':
        return Prisma.sql`(
          p.status = 'ACTIVE' AND p.next_due_on IS NOT NULL
          AND p.next_due_on > current_date + (p.due_soon_days || ' days')::interval
        )`;
      default:
        return Prisma.sql`(p.status <> 'ACTIVE' OR p.next_due_on IS NULL)`;
    }
  }

  /**
   * Vencimento de vigência, aplicado na leitura.
   *
   * Um plano cuja vigência acabou não pode continuar `ACTIVE` só porque ninguém
   * abriu a tela. A varredura é barata — atinge apenas o que já passou — e roda
   * antes de listar e de detalhar, como o Commercial Engine faz com propostas
   * vencidas.
   */
  private async expireStale(
    tx: PrismaTransactionClient,
    organizationId: string,
  ): Promise<void> {
    await tx.$executeRaw`
      UPDATE pmoc_plans
         SET status = 'EXPIRED', updated_at = now()
       WHERE organization_id = ${organizationId}::uuid
         AND deleted_at IS NULL
         AND status = 'ACTIVE'
         AND ends_on IS NOT NULL
         AND ends_on < current_date
    `;
  }

  /** Planos cuja vigência acabou — devolvidos para o job emitir os eventos. */
  expireDue(organizationId: string) {
    return this.rls.run((tx) => this.expireStale(tx, organizationId));
  }

  /* ---------------------------------------------------------------- */
  /* Periodicidade e vencimento                                        */
  /* ---------------------------------------------------------------- */

  /**
   * Ativa o plano e define o primeiro vencimento.
   *
   * O primeiro vencimento é o **início da vigência**, não "hoje mais um
   * período": um plano que começou em janeiro e foi cadastrado em março já
   * devia uma manutenção de janeiro, e mostrá-lo em dia esconderia o atraso.
   */
  activate(id: string, organizationId: string, actorId: string) {
    return this.rls.run(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; next_due_on: Date }[]>`
        UPDATE pmoc_plans
           SET status = 'ACTIVE',
               activated_at = COALESCE(activated_at, now()),
               next_due_on = COALESCE(next_due_on, starts_on),
               updated_at = now()
         WHERE id = ${id}::uuid
           AND organization_id = ${organizationId}::uuid
           AND deleted_at IS NULL
           AND status IN ('DRAFT', 'SUSPENDED')
           AND EXISTS (
             SELECT 1
               FROM pmoc_equipment_coverages coverage
              WHERE coverage.plan_id = pmoc_plans.id
                AND coverage.organization_id = pmoc_plans.organization_id
                AND coverage.deleted_at IS NULL
           )
        RETURNING id, next_due_on
      `;
      if (rows.length === 0) return null;

      const cycles = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO pmoc_executions (
          id, organization_id, plan_id, due_on, status, sequence_number, updated_at
        ) VALUES (
          ${generateUuidV7()}::uuid, ${organizationId}::uuid,
          ${id}::uuid, ${rows[0]!.next_due_on}::date, 'PENDING',
          COALESCE((SELECT max(sequence_number)+1 FROM pmoc_executions WHERE plan_id=${id}::uuid),1), now()
        )
        ON CONFLICT (plan_id, due_on) DO UPDATE
          SET updated_at = pmoc_executions.updated_at
        RETURNING id
      `;
      const executionId = cycles[0]!.id;

      await this.audit(
        tx,
        id,
        organizationId,
        actorId,
        'PMOC_PLAN_ACTIVATED',
        {},
        {
          nextDueOn: rows[0]?.next_due_on,
        },
      );

      const plan = await tx.pmocPlan.findFirstOrThrow({
        where: { id },
        select: planView,
      });

      await this.events.emit(tx, {
        type: 'pmoc.plan.activated',
        organizationId,
        businessUnitId: plan.businessUnit.id,
        actorId,
        entityType: 'PMOC_PLAN',
        entityId: plan.id,
        payload: {
          code: plan.code,
          businessUnitId: plan.businessUnit.id,
          customerId: plan.customer.id,
          frequencyUnit: plan.frequencyUnit,
          nextDueOn: plan.nextDueOn
            ? plan.nextDueOn.toISOString().slice(0, 10)
            : '',
        },
      });

      await this.assignmentPush?.pmoc(tx, executionId);
      return { plan, executionId };
    });
  }

  /**
   * Fecha um ciclo e rola a periodicidade.
   *
   * Tudo numa transação: o ciclo vira `COMPLETED`, o plano recebe a data da
   * execução e o próximo vencimento calculado pelo Postgres, sem retroceder
   * em atendimentos antecipados, e o ciclo seguinte nasce. Uma falha
   * no meio deixaria um plano concluído sem próximo vencimento — em dia para
   * sempre.
   */
  completeExecution(input: {
    executionId: string;
    planId: string;
    organizationId: string;
    actorId: string;
    performedAt: Date;
    artifactExecutionId: string | null;
    notes: string | null;
  }) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM pmoc_executions WHERE id=${input.executionId}::uuid AND organization_id=${input.organizationId}::uuid FOR UPDATE`;
      const cycle = await tx.pmocExecution.findFirst({
        where: {
          id: input.executionId,
          planId: input.planId,
          organizationId: input.organizationId,
          status: 'PENDING',
        },
        select: {
          equipmentExecutions: { take: 1, select: { id: true } },
          equipmentSchedules: { take: 1, select: { id: true } },
          plan: {
            select: {
              procedure: true,
              units: { include: { unit: { include: unitView } } },
            },
          },
        },
      });
      if (!cycle) return null;
      if (
        cycle.equipmentExecutions.length ||
        cycle.equipmentSchedules.length ||
        Object.keys(pmocProcedure(cycle.plan.procedure, cycle.plan.units))
          .length
      )
        throw new ConflictException(
          'Conclua a manutenção de cada equipamento pelo seu atendimento, com o resultado do roteiro.',
          'PMOC_EQUIPMENT_COMPLETION_REQUIRED',
        );
      const claimed = await tx.$queryRaw<{ id: string }[]>`
        UPDATE pmoc_executions
           SET status = 'COMPLETED',
               performed_at = ${input.performedAt},
               completed_by_id = ${input.actorId}::uuid,
               notes = COALESCE(${input.notes}, notes),
               artifact_execution_id = COALESCE(${input.artifactExecutionId}::uuid, artifact_execution_id),
               updated_at = now()
         WHERE id = ${input.executionId}::uuid
           AND organization_id = ${input.organizationId}::uuid
           AND status = 'PENDING'
        RETURNING id
      `;

      /** Já concluído: outra requisição chegou primeiro. */
      if (claimed.length === 0) return null;

      const rolled = await tx.$queryRaw<{ next_due_on: Date }[]>`
        UPDATE pmoc_plans
           SET last_executed_at = ${input.performedAt},
               next_due_on = ${nextPmocDueOnSql(input.performedAt, input.executionId)},
               /** O aviso do vencimento novo ainda não foi dado. */
               due_soon_notified_for = NULL,
               overdue_notified_for = NULL,
               updated_at = now()
         WHERE id = ${input.planId}::uuid
           AND organization_id = ${input.organizationId}::uuid
        RETURNING next_due_on
      `;

      const nextDueOn = rolled[0]?.next_due_on ?? null;

      /**
       * O ciclo seguinte nasce junto — mas só enquanto a vigência alcançar.
       *
       * Um plano que termina em dezembro não abre ciclo para janeiro: seria uma
       * manutenção prevista para depois do fim do contrato.
       */
      if (nextDueOn) {
        await tx.$executeRaw`
          INSERT INTO pmoc_executions (
            id, organization_id, plan_id, due_on, status, sequence_number, updated_at
          )
          SELECT ${generateUuidV7()}::uuid, ${input.organizationId}::uuid,
                 ${input.planId}::uuid, ${nextDueOn}::date, 'PENDING',
                 COALESCE((SELECT max(sequence_number)+1 FROM pmoc_executions WHERE plan_id=${input.planId}::uuid),1), now()
            FROM pmoc_plans p
           WHERE p.id = ${input.planId}::uuid
             AND (p.ends_on IS NULL OR p.ends_on >= ${nextDueOn}::date)
          ON CONFLICT DO NOTHING
        `;
      }

      await this.audit(
        tx,
        input.planId,
        input.organizationId,
        input.actorId,
        'PMOC_EXECUTION_COMPLETED',
        {},
        { executionId: input.executionId, nextDueOn },
      );

      const plan = await tx.pmocPlan.findFirstOrThrow({
        where: { id: input.planId },
        select: planView,
      });

      await this.events.emit(tx, {
        type: 'pmoc.execution.completed',
        organizationId: input.organizationId,
        businessUnitId: plan.businessUnit.id,
        actorId: input.actorId,
        entityType: 'PMOC_PLAN',
        entityId: plan.id,
        payload: {
          code: plan.code,
          businessUnitId: plan.businessUnit.id,
          customerId: plan.customer.id,
          nextDueOn: nextDueOn ? nextDueOn.toISOString().slice(0, 10) : '',
        },
      });

      return { nextDueOn };
    });
  }

  /* ---------------------------------------------------------------- */
  /* Ciclos                                                            */
  /* ---------------------------------------------------------------- */

  /** Abre o ciclo do vencimento atual, se ainda não existir. */
  openCycle(organizationId: string, planId: string, dueOn: Date) {
    return this.rls.run(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO pmoc_executions (
          id, organization_id, plan_id, due_on, status, sequence_number, updated_at
        ) VALUES (
          ${generateUuidV7()}::uuid, ${organizationId}::uuid,
          ${planId}::uuid, ${dueOn}::date, 'PENDING',
          COALESCE((SELECT max(sequence_number)+1 FROM pmoc_executions WHERE plan_id=${planId}::uuid),1), now()
        )
        ON CONFLICT DO NOTHING
        RETURNING id
      `;
      if (rows[0]) {
        await this.assignmentPush?.pmoc(tx, rows[0].id);
        return rows[0].id;
      }

      const existing = await tx.pmocExecution.findFirst({
        where: { planId, dueOn, status: { not: 'CANCELLED' } },
        select: { id: true },
      });
      return existing?.id ?? null;
    });
  }

  currentExecution(planId: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.pmocExecution.findFirst({
        where: { planId, organizationId, status: 'PENDING' },
        select: executionView,
        orderBy: { dueOn: 'asc' },
      }),
    );
  }

  findExecution(id: string, organizationId: string) {
    return this.rls.run(async (tx) => {
      const execution = await tx.pmocExecution.findFirst({
        where: { id, organizationId },
        select: { ...executionView, planId: true },
      });
      if (!execution) {
        await this.logNotFoundContext(tx, 'PmocExecution', id, organizationId);
      }
      return execution;
    });
  }

  private async logNotFoundContext(
    tx: PrismaTransactionClient,
    entity: 'PmocPlan' | 'PmocExecution',
    entityId: string,
    expectedOrganizationId: string,
  ): Promise<void> {
    const [probe] = await tx.$queryRaw<
      {
        role: string;
        organization: string | null;
        units: string | null;
        actor: string | null;
      }[]
    >`
      SELECT current_user::text AS role,
             NULLIF(current_setting('app.organization_id', true), '') AS organization,
             NULLIF(current_setting('app.business_unit_ids', true), '') AS units,
             NULLIF(current_setting('app.actor_id', true), '') AS actor
    `;
    const context = this.contexts.getOptional();
    this.logger.warn(
      JSON.stringify({
        stage: 'pmoc-not-found',
        entity,
        entityId,
        requestId: context?.requestId ?? null,
        actorId: context?.userId ?? null,
        expectedOrganizationId,
        requestOrganizationId: context?.organizationId ?? null,
        requestBusinessUnitId: context?.businessUnitId ?? null,
        requestBusinessUnitIds: context?.businessUnitIds ?? [],
        databaseRole: probe?.role ?? null,
        rlsOrganizationId: probe?.organization ?? null,
        rlsBusinessUnitIds: probe?.units?.split(',').filter(Boolean) ?? [],
        rlsActorId: probe?.actor ?? null,
      }),
    );
  }

  listExecutions(planId: string, organizationId: string, limit = 20) {
    return this.rls.run((tx) =>
      tx.pmocExecution.findMany({
        where: { planId, organizationId },
        select: executionView,
        orderBy: [{ dueOn: 'desc' }, { createdAt: 'desc' }],
        take: limit,
      }),
    );
  }

  attachEvidence(executionId: string, artifactExecutionId: string) {
    return this.rls
      .run((tx) =>
        tx.pmocExecution.update({
          where: { id: executionId },
          data: { artifactExecutionId },
          select: { id: true },
        }),
      )
      .then(() => undefined);
  }

  attachSchedulingEvent(executionId: string, schedulingEventId: string) {
    return this.rls
      .run((tx) =>
        tx.pmocExecution.update({
          where: { id: executionId },
          data: { schedulingEventId },
          select: { id: true },
        }),
      )
      .then(() => undefined);
  }

  /**
   * Cria a ordem de serviço do ciclo, uma vez só.
   *
   * `pg_advisory_xact_lock` serializa duas chamadas concorrentes para o mesmo
   * ciclo; a segunda encontra `operation_id` preenchido e devolve o que existe.
   * Sem a trava, as duas passariam pela checagem e o índice único de código de
   * operação derrubaria uma delas com 500 em vez do resultado certo — é a mesma
   * defesa da conversão de orçamento.
   */
  createOperation(input: {
    executionId: string;
    organizationId: string;
    businessUnitId: string;
    customerId: string;
    assetId: string | null;
    actorId: string;
    code: string;
    kind: string;
    title: string;
    description: string;
    scheduledStart: Date | null;
    scheduledEnd: Date | null;
  }) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:operation:${input.executionId}`}))`;

      const current = await tx.pmocExecution.findFirstOrThrow({
        where: { id: input.executionId },
        select: { operationId: true },
      });
      if (current.operationId) {
        return { operationId: current.operationId, created: false };
      }

      const operation = await tx.operation.create({
        data: {
          organizationId: input.organizationId,
          businessUnitId: input.businessUnitId,
          customerId: input.customerId,
          /** O PMOC gera a ordem de um equipamento — a lista tem um só. */
          assets: input.assetId
            ? { create: [{ assetId: input.assetId }] }
            : undefined,
          code: input.code,
          kind: input.kind,
          title: input.title,
          description: input.description,
          status: input.scheduledStart ? 'SCHEDULED' : 'OPEN',
          priority: 'NORMAL',
          scheduledStart: input.scheduledStart,
          scheduledEnd: input.scheduledEnd,
          createdById: input.actorId,
        },
        select: { id: true, code: true, status: true },
      });

      await tx.operationHistory.create({
        data: {
          operationId: operation.id,
          userId: input.actorId,
          action: 'CREATED',
          toStatus: operation.status,
          details: { source: 'pmoc', executionId: input.executionId },
        },
      });

      await tx.pmocExecution.update({
        where: { id: input.executionId },
        data: { operationId: operation.id },
      });

      return { operationId: operation.id, created: true, operation };
    });
  }

  /* ---------------------------------------------------------------- */
  /* Execução física por equipamento (V2)                             */
  /* ---------------------------------------------------------------- */

  executionPreparation(
    organizationId: string,
    planId: string,
    cycleId: string,
    assetId: string,
  ) {
    return this.rls.run(async (tx) => {
      const plan = await tx.pmocPlan.findFirst({
        where: { id: planId, organizationId, deletedAt: null },
        select: {
          id: true,
          code: true,
          name: true,
          status: true,
          businessUnitId: true,
          customer: { select: { id: true, legalName: true, tradeName: true } },
          procedure: true,
          serviceLocation: true,
          scope: true,
          serviceTypes: true,
          reviewRequired: true,
          responsibilityRecord: true,
          technicalResponsible: { select: { id: true, displayName: true } },
          technicalResponsibleUserId: true,
          /* A atribuição operacional: quem atende este contrato. É ela que
             autoriza o técnico a abrir o atendimento dele pelo celular. */
          technicianUserId: true,
          units: { include: { unit: { include: unitView } } },
        },
      });
      if (!plan) return null;
      const cycle = await tx.pmocExecution.findFirst({
        where: { id: cycleId, planId, organizationId },
        select: {
          id: true,
          dueOn: true,
          status: true,
          sequenceNumber: true,
          authorizedAt: true,
          authorizedById: true,
        },
      });
      const coverage = await tx.pmocEquipmentCoverage.findFirst({
        where: { planId, organizationId, assetId, deletedAt: null },
        select: {
          id: true,
          startsOn: true,
          endsOn: true,
          schedules: {
            where: { cycleId },
            include: {
              responsibleFieldTechnician: {
                select: { id: true, displayName: true },
              },
            },
          },
          asset: {
            select: {
              id: true,
              name: true,
              category: true,
              identifier: true,
              serialNumber: true,
              status: true,
              manufacturer: true,
              model: true,
              location: true,
              specifications: true,
            },
          },
        },
      });
      if (!cycle || !coverage) return null;
      const existing = await tx.pmocEquipmentExecution.findUnique({
        where: { cycleId_coverageId: { cycleId, coverageId: coverage.id } },
        select: equipmentExecutionView,
      });
      const signature = plan.technicalResponsibleUserId
        ? await tx.userSignature.findFirst({
            where: {
              organizationId,
              userId: plan.technicalResponsibleUserId,
              active: true,
              revokedAt: null,
            },
            select: {
              id: true,
              storageObjectId: true,
              version: true,
              sha256: true,
            },
          })
        : null;
      const credential = plan.technicalResponsibleUserId
        ? await tx.professionalCredential.findFirst({
            where: {
              organizationId,
              userId: plan.technicalResponsibleUserId,
              type: {
                in: credentialTypesFor(
                  responsibilityRecordFor(
                    plan.responsibilityRecord,
                    plan.technicalResponsibleUserId,
                  )?.type,
                ),
              },
              active: true,
              revokedAt: null,
            },
            orderBy: { createdAt: 'asc' },
            select: {
              type: true,
              registrationNumber: true,
              region: true,
              issuingAuthority: true,
              displayLabel: true,
            },
          })
        : null;
      /*
       * Periodicidade por atividade: as definições vigentes (do plano e deste
       * equipamento) e as execuções concluídas do equipamento neste plano,
       * com o ciclo de cada uma. É daqui que sai o que é devido agora.
       */
      const activityFrequencies = await tx.pmocActivityFrequency.findMany({
        where: {
          organizationId,
          planId,
          revokedAt: null,
          OR: [{ coverageId: null }, { coverageId: coverage.id }],
        },
        select: {
          id: true,
          coverageId: true,
          activityKey: true,
          everyCycles: true,
          technicalBasis: true,
        },
      });
      const activityHistory = (
        await tx.pmocEquipmentExecution.findMany({
          where: {
            organizationId,
            planId,
            assetId,
            status: 'COMPLETED',
            cycle: { sequenceNumber: { lt: cycle.sequenceNumber } },
          },
          select: {
            procedureSnapshot: true,
            cycle: { select: { sequenceNumber: true } },
            operation: { select: { data: true } },
          },
        })
      ).map((row) => ({
        cycleSequence: row.cycle.sequenceNumber,
        procedureSnapshot: row.procedureSnapshot,
        operationData: row.operation?.data ?? null,
      }));
      return {
        plan,
        cycle,
        coverage,
        existing,
        activityFrequencies,
        activityHistory,
        schedule: coverage.schedules[0] ?? null,
        technicalResponsibleSignature: signature,
        technicalResponsibleCredential: credential,
        assignmentAuthorizationRequired: await assignmentAuthorizationRequired(
          tx,
          organizationId,
        ),
      };
    });
  }

  /** O ciclo, para a lista saber em que estado ele está. */
  findCycle(organizationId: string, planId: string, cycleId: string) {
    return this.rls.run((tx) =>
      tx.pmocExecution.findFirst({
        where: { id: cycleId, planId, organizationId },
        select: { id: true, status: true },
      }),
    );
  }

  listEquipmentExecutions(
    organizationId: string,
    planId: string,
    cycleId: string,
  ) {
    return this.rls.run((tx) =>
      tx.pmocEquipmentCoverage.findMany({
        where: { organizationId, planId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          schedules: {
            where: { cycleId },
            include: {
              responsibleFieldTechnician: {
                select: { id: true, displayName: true },
              },
            },
          },
          asset: {
            select: {
              id: true,
              name: true,
              category: true,
              identifier: true,
              serialNumber: true,
              status: true,
            },
          },
          equipmentExecutions: {
            where: { cycleId },
            select: equipmentExecutionView,
          },
        },
      }),
    );
  }

  manageEquipmentSchedule(input: {
    organizationId: string;
    businessUnitId: string;
    planId: string;
    cycleId: string;
    coverageId: string;
    assetId?: string;
    explicitAssignment?: boolean;
    explicitAuxiliaries?: boolean;
    actorId: string;
    expectedVersion: string;
    responsibleFieldTechnicianId: string | null;
    auxiliaryTechnicianIds: string[];
    scheduledFor: Date | null;
    notes: string | null;
    cancellationReason?: string;
    canReopen?: boolean;
  }) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM pmoc_executions WHERE id=${input.cycleId}::uuid AND organization_id=${input.organizationId}::uuid FOR UPDATE`;
      await tx.$executeRaw`SELECT id FROM pmoc_equipment_executions WHERE cycle_id=${input.cycleId}::uuid AND coverage_id=${input.coverageId}::uuid FOR UPDATE`;
      const cycle = await tx.pmocExecution.findFirst({
        where: {
          id: input.cycleId,
          planId: input.planId,
          organizationId: input.organizationId,
          plan: {
            status: 'ACTIVE',
            deletedAt: null,
            businessUnitId: input.businessUnitId,
          },
        },
      });
      const coverage = await tx.pmocEquipmentCoverage.findFirst({
        where: {
          id: input.coverageId,
          planId: input.planId,
          organizationId: input.organizationId,
          deletedAt: null,
          ...(input.assetId ? { assetId: input.assetId } : {}),
        },
      });
      if (!cycle || !coverage)
        throw new EntityNotFoundException('Execução PMOC');
      const existing = await tx.pmocEquipmentExecution.findUnique({
        where: {
          cycleId_coverageId: {
            cycleId: input.cycleId,
            coverageId: input.coverageId,
          },
        },
      });
      const previous = await tx.pmocEquipmentSchedule.findUnique({
        where: {
          cycleId_coverageId: {
            cycleId: input.cycleId,
            coverageId: input.coverageId,
          },
        },
      });
      const reopening =
        input.canReopen &&
        previous?.cancelledAt &&
        (!existing ||
          (existing.status === 'CANCELLED' && !existing.artifactExecutionId));
      if (
        cycle.status !== 'PENDING' ||
        (!reopening &&
          (previous?.cancelledAt ||
            (existing && existing.status !== 'IN_PROGRESS')))
      )
        throw new ConflictException(
          'Esta execução já foi concluída ou cancelada.',
        );
      const version =
        existing?.updatedAt.toISOString() ??
        previous?.updatedAt.toISOString() ??
        'unplanned';
      if (version !== input.expectedVersion)
        throw new ConflictException(
          'Esta execução foi alterada. Atualize a página e tente novamente.',
        );
      if (existing && !input.responsibleFieldTechnicianId)
        throw new ValidationException(
          'Um atendimento em andamento precisa de um técnico em campo.',
        );
      const data = {
        responsibleFieldTechnicianId: input.responsibleFieldTechnicianId,
        auxiliaryTechnicianIds: input.auxiliaryTechnicianIds,
        scheduledFor: input.scheduledFor,
        notes: input.notes,
        cancelledAt: input.cancellationReason ? new Date() : null,
        cancellationReason: input.cancellationReason ?? null,
      };
      const schedule = await tx.pmocEquipmentSchedule.upsert({
        where: {
          cycleId_coverageId: {
            cycleId: input.cycleId,
            coverageId: input.coverageId,
          },
        },
        create: {
          ...data,
          organizationId: input.organizationId,
          businessUnitId: input.businessUnitId,
          cycleId: input.cycleId,
          coverageId: input.coverageId,
        },
        update: data,
      });
      if (existing) {
        await tx.pmocEquipmentExecution.update({
          where: { id: existing.id },
          data: input.cancellationReason
            ? { status: 'CANCELLED' }
            : {
                ...(reopening ? { status: 'IN_PROGRESS' } : {}),
                responsibleFieldTechnicianId:
                  input.responsibleFieldTechnicianId!,
                notes: input.notes,
              },
        });
        if (existing.operationId) {
          await tx.operation.update({
            where: { id: existing.operationId },
            data: input.cancellationReason
              ? { status: 'CANCELLED' }
              : {
                  ...(reopening ? { status: 'IN_PROGRESS' } : {}),
                  responsibleFieldTechnicianId:
                    input.responsibleFieldTechnicianId,
                  scheduledStart: input.scheduledFor,
                },
          });
          if (!input.cancellationReason) {
            await tx.operationUser.deleteMany({
              where: { operationId: existing.operationId },
            });
            await tx.operationUser.create({
              data: {
                operationId: existing.operationId,
                userId: input.responsibleFieldTechnicianId!,
                assignedById: input.actorId,
              },
            });
            await tx.operationAuxiliaryTechnician.updateMany({
              where: { operationId: existing.operationId, removedAt: null },
              data: { removedAt: new Date(), removedById: input.actorId },
            });
            if (input.auxiliaryTechnicianIds.length)
              await tx.operationAuxiliaryTechnician.createMany({
                data: input.auxiliaryTechnicianIds.map((userId) => ({
                  id: generateUuidV7(),
                  organizationId: input.organizationId,
                  operationId: existing.operationId!,
                  userId,
                  assignedById: input.actorId,
                })),
              });
          }
          await tx.operationHistory.create({
            data: {
              operationId: existing.operationId,
              userId: input.actorId,
              action: input.cancellationReason
                ? 'PMOC_EQUIPMENT_EXECUTION_CANCELLED'
                : reopening
                  ? 'PMOC_EQUIPMENT_EXECUTION_REOPENED'
                  : 'PMOC_EQUIPMENT_ASSIGNMENT_UPDATED',
              details: {
                reason: input.cancellationReason ?? null,
                responsibleFieldTechnicianId:
                  input.responsibleFieldTechnicianId,
              },
            },
          });
        }
      }
      // Also advances the feed version when the physical execution has not started.
      await tx.pmocExecution.update({
        where: { id: input.cycleId },
        data: { updatedAt: new Date() },
      });
      await this.audit(
        tx,
        input.planId,
        input.organizationId,
        input.actorId,
        input.cancellationReason
          ? 'PMOC_EQUIPMENT_EXECUTION_CANCELLED'
          : reopening
            ? 'PMOC_EQUIPMENT_EXECUTION_REOPENED'
            : 'PMOC_EQUIPMENT_SCHEDULE_UPDATED',
        {},
        { cycleId: input.cycleId, coverageId: input.coverageId, ...data },
      );
      const quemTinha = [
        existing?.responsibleFieldTechnicianId ??
          previous?.responsibleFieldTechnicianId,
        ...(previous?.auxiliaryTechnicianIds ?? []),
      ].filter((x): x is string => !!x);
      if (input.cancellationReason) {
        await this.resolveEquipmentCycle(tx, input);
        // Quem ia atender este equipamento precisa saber que não vai mais.
        if (!reopening)
          await this.assignmentPush?.pmocWithdrawn(
            tx,
            input.cycleId,
            coverage.assetId,
            quemTinha,
            'CANCELLED',
          );
      } else if (input.assetId && this.assignmentPush) {
        const previousRecipients = new Set<string | null | undefined>(
          quemTinha,
        );
        const quemTem = new Set(
          [
            input.responsibleFieldTechnicianId,
            ...input.auxiliaryTechnicianIds,
          ].filter((x): x is string => !!x),
        );
        if (!reopening) {
          await this.assignmentPush.pmocWithdrawn(
            tx,
            input.cycleId,
            input.assetId,
            quemTinha.filter((x) => !quemTem.has(x)),
            'UNASSIGNED',
          );
          // Remarcar muda o dia de quem segue com o equipamento.
          const remarcado =
            (previous?.scheduledFor?.getTime() ?? null) !==
            (input.scheduledFor?.getTime() ?? null);
          const ficaram = [...quemTem].filter((x) => previousRecipients.has(x));
          if (remarcado && ficaram.length)
            await this.assignmentPush.pmoc(tx, input.cycleId, {
              assetId: input.assetId,
              recipients: ficaram,
              kind: 'UPDATED',
            });
        }
        const recipients = [
          ...new Set([
            ...(input.responsibleFieldTechnicianId &&
            (reopening || input.explicitAssignment)
              ? [input.responsibleFieldTechnicianId]
              : []),
            ...(reopening || input.explicitAuxiliaries
              ? input.auxiliaryTechnicianIds
              : []),
          ]),
        ].filter((id) => reopening || !previousRecipients.has(id));
        if (recipients.length)
          await this.assignmentPush.pmoc(tx, input.cycleId, {
            assetId: input.assetId,
            recipients,
          });
      }
      return schedule;
    });
  }

  startEquipmentExecution(input: {
    organizationId: string;
    planId: string;
    cycleId: string;
    coverageId: string;
    assetId: string;
    businessUnitId: string;
    customerId: string;
    responsibleFieldTechnicianId: string;
    auxiliaryTechnicianIds: string[];
    actorId: string;
    procedureSnapshot: Prisma.InputJsonValue;
    /** A decisão da periodicidade; nulo mantém o comportamento anterior. */
    procedureSchedule?: Prisma.InputJsonValue | null;
    technicalResponsibleSnapshot: Prisma.InputJsonValue;
    code: string;
    title: string;
    authorizationBypass?: boolean;
    restrictToTechnicianId?: string;
  }) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:equipment:${input.cycleId}:${input.coverageId}`}))`;
      await tx.$executeRaw`SELECT id FROM pmoc_executions WHERE id=${input.cycleId}::uuid AND organization_id=${input.organizationId}::uuid FOR UPDATE`;
      const cycle = await tx.pmocExecution.findFirstOrThrow({
        where: {
          id: input.cycleId,
          planId: input.planId,
          organizationId: input.organizationId,
        },
      });
      const authorizationRequired = await assignmentAuthorizationRequired(
        tx,
        input.organizationId,
      );
      if (
        authorizationRequired &&
        !cycle.authorizedAt &&
        !input.authorizationBypass
      )
        throw new ForbiddenException(
          'O ciclo PMOC ainda aguarda autorização do proprietário.',
        );
      const existing = await tx.pmocEquipmentExecution.findUnique({
        where: {
          cycleId_coverageId: {
            cycleId: input.cycleId,
            coverageId: input.coverageId,
          },
        },
        select: equipmentExecutionView,
      });
      if (existing) {
        if (
          input.restrictToTechnicianId &&
          existing.responsibleFieldTechnician.id !==
            input.restrictToTechnicianId
        )
          throw new ForbiddenException(
            'Este atendimento não está mais atribuído a você.',
          );
        return { execution: existing, created: false };
      }
      if (cycle.status !== 'PENDING')
        throw new ConflictException('Esta execução já foi encerrada.');
      const schedule = await tx.pmocEquipmentSchedule.findUnique({
        where: {
          cycleId_coverageId: {
            cycleId: input.cycleId,
            coverageId: input.coverageId,
          },
        },
      });
      if (schedule?.cancelledAt)
        throw new ConflictException(
          'O atendimento deste equipamento foi cancelado.',
        );
      if (input.restrictToTechnicianId) {
        const plan = await tx.pmocPlan.findFirstOrThrow({
          where: { id: input.planId, organizationId: input.organizationId },
        });
        if (
          (schedule
            ? schedule.responsibleFieldTechnicianId
            : plan.technicianUserId) !== input.restrictToTechnicianId
        )
          throw new ForbiddenException(
            'Este atendimento não está mais atribuído a você.',
          );
      }

      const operation = await tx.operation.create({
        data: {
          organizationId: input.organizationId,
          businessUnitId: input.businessUnitId,
          customerId: input.customerId,
          /** O PMOC gera a ordem de um equipamento — a lista tem um só. */
          assets: input.assetId
            ? { create: [{ assetId: input.assetId }] }
            : undefined,
          code: input.code,
          kind: 'PMOC',
          title: input.title,
          status: 'IN_PROGRESS',
          scheduledStart: schedule?.scheduledFor,
          priority: 'NORMAL',
          responsibleFieldTechnicianId: input.responsibleFieldTechnicianId,
          authorizedAt:
            cycle.authorizedAt ?? (authorizationRequired ? null : new Date()),
          authorizedById: cycle.authorizedById,
          startedByUserId: input.actorId,
          startedAt: new Date(),
          createdById: input.actorId,
        },
        select: { id: true },
      });
      await tx.operationUser.create({
        data: {
          operationId: operation.id,
          userId: input.responsibleFieldTechnicianId,
          assignedById: input.actorId,
        },
      });
      if (input.auxiliaryTechnicianIds.length) {
        await tx.operationAuxiliaryTechnician.createMany({
          data: input.auxiliaryTechnicianIds.map((userId) => ({
            id: generateUuidV7(),
            organizationId: input.organizationId,
            operationId: operation.id,
            userId,
            assignedById: input.actorId,
          })),
        });
      }
      await tx.operationHistory.create({
        data: {
          operationId: operation.id,
          userId: input.actorId,
          action: 'PMOC_EQUIPMENT_EXECUTION_STARTED',
          toStatus: 'IN_PROGRESS',
          details: { cycleId: input.cycleId, assetId: input.assetId },
        },
      });
      /*
       * A contagem do equipamento é alocada **dentro do insert**.
       *
       * `max(sequence_number)+1` na própria instrução, como `openCycle` faz para
       * o ciclo: ler o máximo antes e gravar depois abriria a janela em que duas
       * execuções do mesmo aparelho recebem o mesmo número. Aqui quem perde a
       * corrida viola o índice único `(plan_id, asset_id, sequence_number)` e a
       * transação falha — em vez de repetir o número em silêncio.
       *
       * É por isso que este insert não passa pelo `create` do Prisma: ele não
       * sabe expressar um valor derivado de uma subconsulta sobre a própria
       * tabela.
       */
      const inserido = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO pmoc_equipment_executions (
          id, organization_id, business_unit_id, cycle_id, plan_id,
          coverage_id, asset_id, operation_id,
          responsible_field_technician_id, status,
          procedure_snapshot, procedure_schedule, technical_responsible_snapshot,
          started_by_id, sequence_number, started_at, created_at, updated_at
        ) VALUES (
          ${generateUuidV7()}::uuid,
          ${input.organizationId}::uuid,
          ${input.businessUnitId}::uuid,
          ${input.cycleId}::uuid,
          ${input.planId}::uuid,
          ${input.coverageId}::uuid,
          ${input.assetId}::uuid,
          ${operation.id}::uuid,
          ${input.responsibleFieldTechnicianId}::uuid,
          'IN_PROGRESS',
          ${JSON.stringify(input.procedureSnapshot ?? {})}::jsonb,
          ${input.procedureSchedule == null ? null : JSON.stringify(input.procedureSchedule)}::jsonb,
          ${JSON.stringify(input.technicalResponsibleSnapshot ?? {})}::jsonb,
          ${input.actorId}::uuid,
          COALESCE((
            SELECT max(sequence_number) + 1
              FROM pmoc_equipment_executions
             WHERE plan_id = ${input.planId}::uuid
               AND asset_id = ${input.assetId}::uuid
          ), 1),
          now(), now(), now()
        )
        RETURNING id
      `;
      if (schedule?.notes)
        await tx.pmocEquipmentExecution.update({
          where: { id: inserido[0]!.id },
          data: { notes: schedule.notes },
        });
      const execution = await tx.pmocEquipmentExecution.findUniqueOrThrow({
        where: { id: inserido[0]!.id },
        select: equipmentExecutionView,
      });
      await this.audit(
        tx,
        input.planId,
        input.organizationId,
        input.actorId,
        'PMOC_EQUIPMENT_EXECUTION_STARTED',
        {},
        {
          cycleId: input.cycleId,
          assetId: input.assetId,
          executionId: execution.id,
        },
      );
      return { execution, created: true };
    });
  }

  addEquipmentEvidence(input: {
    organizationId: string;
    executionId: string;
    storageFileId: string;
    kind: string;
    caption: string | null;
    actorId: string;
  }) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:evidence:${input.executionId}`}))`;
      const execution = await tx.pmocEquipmentExecution.findFirst({
        where: { id: input.executionId, organizationId: input.organizationId },
        select: { id: true },
      });
      const file = await tx.storageFile.findFirst({
        where: {
          id: input.storageFileId,
          organizationId: input.organizationId,
          status: 'AVAILABLE',
          deletedAt: null,
        },
        select: { id: true, mimeType: true },
      });
      if (!execution || !file) return null;
      const count = await tx.pmocEquipmentEvidence.count({
        where: { equipmentExecutionId: input.executionId },
      });
      if (count >= 6) return { limitReached: true as const };
      const evidence = await tx.pmocEquipmentEvidence.create({
        data: {
          organizationId: input.organizationId,
          equipmentExecutionId: input.executionId,
          storageFileId: input.storageFileId,
          kind: input.kind,
          caption: input.caption,
          uploadedById: input.actorId,
        },
        select: { id: true },
      });
      return { limitReached: false as const, evidence };
    });
  }

  /** Imagem e vínculo na mesma transação; a conclusão aguarda o upload em voo. */
  uploadEquipmentPhoto(input: {
    organizationId: string;
    businessUnitIds: readonly string[];
    executionId: string;
    actorId: string;
    store: (
      tx: PrismaTransactionClient,
      businessUnitId: string,
    ) => Promise<{ id: string }>;
  }) {
    return this.rls.runAmbient(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`field-evidence-target:PMOC_EQUIPMENT_EXECUTION:${input.executionId}`}))`;
        await tx.$queryRaw`SELECT id FROM pmoc_equipment_executions WHERE id = ${input.executionId}::uuid AND organization_id = ${input.organizationId}::uuid FOR UPDATE`;
        const execution = await tx.pmocEquipmentExecution.findFirst({
          where: {
            id: input.executionId,
            organizationId: input.organizationId,
            businessUnitId: { in: [...input.businessUnitIds] },
          },
          select: { businessUnitId: true, status: true },
        });
        if (!execution)
          throw new EntityNotFoundException('PmocEquipmentExecution');
        if (execution.status !== 'IN_PROGRESS')
          throw new ConflictException('Execution closed');
        const count =
          (await tx.pmocEquipmentEvidence.count({
            where: { equipmentExecutionId: input.executionId },
          })) +
          (await tx.fieldEvidence.count({
            where: {
              pmocEquipmentExecutionId: input.executionId,
              status: 'FINALIZED',
            },
          }));
        if (count >= 6)
          throw new ConflictException(
            'Evidence limit reached',
            'EVIDENCE_LIMIT_REACHED',
          );
        const file = await input.store(tx, execution.businessUnitId);
        return tx.pmocEquipmentEvidence.create({
          data: {
            organizationId: input.organizationId,
            equipmentExecutionId: input.executionId,
            storageFileId: file.id,
            kind: 'PHOTO',
            uploadedById: input.actorId,
          },
          select: { id: true },
        });
      },
      { timeout: 30_000 },
    );
  }

  linkEquipmentArtifact(
    organizationId: string,
    executionId: string,
    artifactExecutionId: string,
  ) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:artifact:${executionId}`}))`;
      const execution = await tx.pmocEquipmentExecution.findFirst({
        where: { id: executionId, organizationId },
        select: {
          id: true,
          businessUnitId: true,
          assetId: true,
          artifactExecutionId: true,
          technicalResponsibleSnapshot: true,
          plan: { select: { reviewRequired: true } },
        },
      });
      if (!execution) return null;
      /* A flag vigente do plano decide, não a congelada no início do
         atendimento: desligar a aprovação vale para o que ainda não saiu. */
      if (execution.plan.reviewRequired || execution.artifactExecutionId)
        return {
          invalidArtifact:
            execution.artifactExecutionId !== artifactExecutionId,
        };

      const artifact = await tx.artifactExecution.findFirst({
        where: {
          id: artifactExecutionId,
          organizationId,
          businessUnitId: execution.businessUnitId,
          assetId: execution.assetId,
          deletedAt: null,
          template: { artifactType: { contains: 'PMOC', mode: 'insensitive' } },
        },
        select: { id: true },
      });
      if (!artifact) return { invalidArtifact: true as const };
      await tx.pmocEquipmentExecution.update({
        where: { id: executionId },
        data: { artifactExecutionId },
      });
      return { invalidArtifact: false as const };
    });
  }

  /**
   * Cria (ou reaproveita) o documento de uma execução concluída.
   *
   * `restrictToTechnicianId` é a autoridade de quem emite pelo celular: quando
   * presente, só o técnico escalado **daquela execução** passa. A conferência
   * mora dentro desta transação, junto do lock que garante a idempotência —
   * conferir fora deixaria a janela em que a escala muda entre a leitura e a
   * criação do documento, e o que se está decidindo é de quem é o nome que sai
   * assinando.
   *
   * `null` é a ausência de restrição: é assim que o dono emite o relatório da
   * execução de um técnico que faltou.
   */
  createEquipmentArtifact(
    organizationId: string,
    equipmentExecutionId: string,
    actorId: string,
    restrictToTechnicianId: string | null = null,
  ) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:artifact:${equipmentExecutionId}`}))`;
      const physical = await tx.pmocEquipmentExecution.findFirst({
        where: {
          id: equipmentExecutionId,
          organizationId,
          status: 'COMPLETED',
        },
        include: artifactSourceInclude,
      });
      if (!physical) return null;

      /* Recusa nomeada, e não `null`: "execução não encontrada" mandaria o
         técnico procurar um registro que existe e está correto. */
      if (
        restrictToTechnicianId &&
        physical.responsibleFieldTechnicianId !== restrictToTechnicianId
      ) {
        return { refused: 'NOT_ASSIGNED' as const };
      }

      if (physical.artifactExecutionId) {
        const current = await tx.artifactExecution.findUniqueOrThrow({
          where: { id: physical.artifactExecutionId },
          select: { id: true, code: true, renderStatus: true, status: true },
        });
        if (
          current.status === 'UNDER_REVIEW' &&
          !physical.cycle.plan.reviewRequired &&
          !(await tx.pmocReportReturn.count({
            where: { organizationId, equipmentExecutionId: physical.id },
          }))
        )
          return this.releaseWithoutReview(
            tx,
            organizationId,
            physical,
            current,
            actorId,
          );
        return {
          artifactExecutionId: current.id,
          renderStatus: current.renderStatus,
          status: current.status,
          created: false,
        };
      }
      return this.writeEquipmentArtifact(tx, organizationId, physical, actorId);
    });
  }

  /**
   * Libera o relatório que ficou aguardando o RT depois que o plano deixou de
   * exigir aprovação.
   *
   * O documento em revisão não é apagado nem reescrito: fica ARCHIVED, como
   * registro do que foi enviado ao RT, e um novo documento — já sem a etapa de
   * aprovação — passa a ser o da execução. Uma revisão aberta por devolução não
   * chega aqui: quem pediu a correção continua decidindo.
   */
  private async releaseWithoutReview(
    tx: PrismaTransactionClient,
    organizationId: string,
    physical: ArtifactSource,
    current: { id: string; code: string },
    actorId: string,
  ) {
    const archived = await tx.artifactExecution.updateMany({
      where: { id: current.id, organizationId, status: 'UNDER_REVIEW' },
      data: { status: 'ARCHIVED' },
    });
    if (!archived.count) return null;
    const released = await tx.artifactExecution.count({
      where: {
        organizationId,
        code: { startsWith: `${current.code}-L` },
      },
    });
    const result = await this.writeEquipmentArtifact(
      tx,
      organizationId,
      physical,
      actorId,
      null,
      `-L${released + 1}`,
    );
    if (result)
      await this.audit(
        tx,
        physical.cycle.plan.id,
        organizationId,
        actorId,
        'PMOC_REPORT_REVIEW_WAIVED',
        { artifactExecutionId: current.id, status: 'UNDER_REVIEW' },
        {
          equipmentExecutionId: physical.id,
          archivedArtifactExecutionId: current.id,
          artifactExecutionId: result.artifactExecutionId,
          status: 'ARCHIVED',
        },
      );
    return result;
  }

  /**
   * Monta o snapshot e o artefato do relatório de uma execução concluída.
   *
   * Com `revision`, é o reenvio depois de uma devolução: o código e o título
   * ganham o número da revisão, a revisão técnica é sempre exigida e o
   * histórico de devoluções vai para o contexto que o PDF imprime.
   */
  private async writeEquipmentArtifact(
    tx: PrismaTransactionClient,
    organizationId: string,
    physical: ArtifactSource,
    actorId: string,
    revision: PmocReportRevisionContext | null = null,
    codeSuffix = '',
  ) {
    const template = await tx.artifactTemplate.findFirst({
      where: {
        artifactType: { contains: 'PMOC', mode: 'insensitive' },
        status: 'ACTIVE',
        deletedAt: null,
        OR: [
          { organizationId },
          { organizationId: null, visibility: 'GLOBAL' },
        ],
      },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      orderBy: { createdAt: 'asc' },
    });
    const version = template?.versions[0];
    if (!template || !version) return null;
    const technical = pmocRecord(physical.technicalResponsibleSnapshot);
    /* A flag vigente do plano decide. A revisão depois de uma devolução
       sempre volta ao RT: foi ele quem pediu a correção. */
    const reviewRequired =
      revision !== null || physical.cycle.plan.reviewRequired;
    // A identidade é histórica. A imagem fica reservada ao consentimento explícito do RT.
    const technicalContext = { ...technical };
    delete technicalContext.signature;
    const fieldTechnician =
      physical.completedBy ?? physical.responsibleFieldTechnician;
    const signedOn =
      physical.completedAt ?? physical.performedAt ?? physical.startedAt;
    // A assinatura acompanha o autor da conclusão, inclusive quando o proprietário cobre a escala.
    const fieldSignature =
      fieldTechnician.id !== physical.completedById
        ? null
        : await tx.userSignature.findFirst({
            where: {
              organizationId,
              userId: fieldTechnician.id,
              createdAt: { lte: signedOn },
              OR: [
                { active: true, revokedAt: null },
                { revokedAt: { gt: signedOn } },
              ],
            },
            orderBy: { version: 'desc' },
            select: {
              id: true,
              storageObjectId: true,
              version: true,
              sha256: true,
            },
          });
    const acknowledgement = physical.operationId
      ? await tx.customerAcknowledgement.findFirst({
          where: {
            organizationId,
            executionType: 'OPERATION',
            executionId: physical.operationId,
            invalidatedAt: null,
          },
          orderBy: { acknowledgedAt: 'desc' },
        })
      : null;
    const evidence = [
      ...physical.evidence.map((item) => ({ ...item, kind: item.kind })),
      ...physical.fieldEvidence.map((item) => ({ ...item, kind: 'PHOTO' })),
    ].map((item) => ({
      id: item.id,
      kind: item.kind,
      caption: item.caption,
      fileId: item.storageFile.id,
      fileName: item.storageFile.fileName,
      mimeType: item.storageFile.mimeType,
      sha256: item.storageFile.sha256,
    }));
    const context = {
      sourceType: 'PMOC_EQUIPMENT_EXECUTION',
      sourceEntityId: physical.id,
      plan: {
        id: physical.cycle.plan.id,
        code: physical.cycle.plan.code,
        name: physical.cycle.plan.name,
      },
      cycle: {
        id: physical.cycle.id,
        sequenceNumber: physical.cycle.sequenceNumber,
        dueOn: physical.cycle.dueOn.toISOString().slice(0, 10),
      },
      /*
       * Qual manutenção **deste equipamento** é esta.
       *
       * Separado de `cycle.sequenceNumber`, que é a do ciclo e vale para todos
       * os aparelhos atendidos no mesmo período. Um equipamento que entrou no
       * plano no meio da vigência está na sua primeira manutenção dentro do
       * sétimo ciclo, e é a primeira que o relatório precisa afirmar.
       *
       * O total sai da vigência com a periodicidade — `null` em plano sem prazo
       * final, e aí o documento imprime só a posição.
       */
      maintenance: {
        sequence: physical.sequenceNumber,
        total: plannedExecutionCount({
          startsOn: toDateOnly(physical.cycle.plan.startsOn),
          endsOn: physical.cycle.plan.endsOn
            ? toDateOnly(physical.cycle.plan.endsOn)
            : null,
          frequencyAmount: physical.cycle.plan.frequencyAmount,
          frequencyUnit: physical.cycle.plan.frequencyUnit as FrequencyUnit,
        }),
      },
      performedAt: physical.performedAt?.toISOString() ?? null,
      timezone: physical.cycle.plan.businessUnit.timezone,
      /*
       * A observação de quem atendeu.
       *
       * O documento já tem a seção "Observações e conclusão" e a lê de
       * `metadata.executionNotes` — que **ninguém preenchia** fora da fábrica de
       * amostras. O técnico escrevia o que encontrou, o texto ficava na
       * execução, e o relatório saía sem ele: a substância do atendimento
       * gravada e não impressa.
       *
       * O assembler espalha os metadados do snapshot no render input, então
       * nomear o campo aqui é o que faz a seção existir em produção.
       */
      executionNotes: [
        physical.notes,
        ...(physical.operation?.materials ?? []).map(
          (item) =>
            `Material utilizado: ${item.description} — ${item.quantity.toString()} ${item.unit}`,
        ),
      ]
        .filter(Boolean)
        .join('\n'),
      customer: {
        id: physical.cycle.plan.customer.id,
        name:
          physical.cycle.plan.customer.tradeName ??
          physical.cycle.plan.customer.legalName,
      },
      serviceLocation: physical.cycle.plan.serviceLocation,
      scope: physical.cycle.plan.scope,
      serviceTypes: physical.cycle.plan.serviceTypes,
      equipment: {
        id: physical.asset.id,
        name: physical.asset.name,
        manufacturer: physical.asset.manufacturer,
        model: physical.asset.model,
        serialNumber: physical.asset.serialNumber,
        identifier: physical.asset.identifier,
        location: physical.asset.location,
      },
      procedureAnswers: pmocProcedureAnswers(physical.operation?.data),
      procedureResults: pmocProcedureResults(physical.operation?.data),
      procedure: executionPmocProcedure(
        physical.procedureSnapshot,
        physical.cycle.plan.procedure,
        physical.cycle.plan.units,
        physical.procedureSchedule,
      ),
      /* Revisão do relatório: nula na primeira emissão. */
      reportRevision: revision,
      /* Atividades que a periodicidade do RT não exigiu nesta execução. */
      procedureDeferred:
        readProcedureSchedule(physical.procedureSchedule)?.deferred ?? [],
      fieldTechnician,
      auxiliaries:
        physical.operation?.auxiliaryTechnicians.map((item) => item.user) ?? [],
      technicalResponsible: technicalContext,
      evidence,
      reviewRequired,
    };
    const sections = [
      {
        id: 'pmoc_context',
        title: 'Execução PMOC por equipamento',
        order: 1,
        type: 'FORM',
        fields: Object.keys(context)
          .filter((key) => key !== 'procedure')
          .map((key, index) => ({
            id: key,
            label: key,
            type: 'TEXT',
            order: index + 1,
            required: true,
          })),
      },
    ];
    const signatureSlots: {
      id: string;
      label: string;
      signerRole: string;
      required: boolean;
      order: number;
    }[] = [];
    if (reviewRequired)
      signatureSlots.push({
        id: 'technical_responsible',
        label: 'Aprovação técnica',
        signerRole: 'TECHNICAL_RESPONSIBLE',
        required: true,
        order: 1,
      });
    if (fieldSignature)
      signatureSlots.push({
        id: 'field_technician',
        label: 'Técnico em Campo',
        signerRole: 'FIELD_TECHNICIAN',
        required: false,
        order: signatureSlots.length + 1,
      });
    if (acknowledgement)
      signatureSlots.push({
        id: 'customer',
        label: 'Aceite do cliente',
        signerRole: 'CUSTOMER',
        required: false,
        order: signatureSlots.length + 1,
      });
    const structureHash = createHash('sha256')
      .update(JSON.stringify({ sections, signatureSlots, context }))
      .digest('hex');
    const snapshot = await tx.artifactSnapshot.create({
      data: {
        organizationId,
        templateId: template.id,
        templateVersionId: version.id,
        templateVersion: version.version,
        templateKey: template.key,
        templateName: template.name,
        artifactType: template.artifactType,
        segment: template.segment,
        metadata: context as Prisma.InputJsonValue,
        sections,
        signatureSlots,
        layout: version.layout ?? {},
        structureHash,
      },
    });
    const artifact = await tx.artifactExecution.create({
      data: {
        organizationId,
        businessUnitId: physical.businessUnitId,
        operationId: physical.operationId,
        customerId: physical.cycle.plan.customerId,
        assetId: physical.assetId,
        templateId: template.id,
        snapshotId: snapshot.id,
        responsibleUserId:
          typeof technical.userId === 'string' ? technical.userId : null,
        createdById: actorId,
        code: `PMOC-${physical.id.replaceAll('-', '').slice(0, 20).toUpperCase()}${revision ? `-R${revision.number}` : ''}${codeSuffix}`,
        /* A contagem do **equipamento**, não a do ciclo: era o número do ciclo
             aqui, e o documento de um aparelho que entrou no meio da vigência
             saía intitulado "Execução 7" na sua primeira manutenção. */
        title: `PMOC — Manutenção ${physical.sequenceNumber} — ${physical.asset.name}${revision ? ` — Revisão ${revision.number}` : ''}`,
        status: reviewRequired ? 'UNDER_REVIEW' : 'COMPLETED',
        submittedAt: reviewRequired ? new Date() : null,
        startedAt: physical.startedAt,
        completedAt: physical.completedAt,
        context: context as Prisma.InputJsonValue,
        responses: {
          create: Object.entries(context).map(([key, value]) => ({
            organizationId,
            sectionId: 'pmoc_context',
            fieldId: key,
            value:
              value === null
                ? Prisma.JsonNull
                : (value as Prisma.InputJsonValue),
            valueType: typeof value === 'object' ? 'JSON' : 'TEXT',
            provenance: 'SYSTEM',
            answeredById: actorId,
          })),
        },
      },
    });
    if (fieldSignature)
      await tx.artifactExecutionSignature.create({
        data: {
          organizationId,
          executionId: artifact.id,
          slotId: 'field_technician',
          signerRole: 'FIELD_TECHNICIAN',
          signedAs: 'FIELD_TECHNICIAN',
          userId: fieldTechnician.id,
          signerName: fieldTechnician.displayName,
          signatureData: fieldSignature,
          signatureHash: fieldSignature.sha256,
          signatureAssetId: fieldSignature.storageObjectId,
          signatureAssetHash: fieldSignature.sha256,
          professionalRole: 'FIELD_TECHNICIAN',
          capturedAt: signedOn,
        },
      });
    if (acknowledgement)
      await tx.artifactExecutionSignature.create({
        data: {
          organizationId,
          executionId: artifact.id,
          slotId: 'customer',
          signerRole: 'CUSTOMER',
          signerName: acknowledgement.signerName,
          signatureData: {
            acknowledgementId: acknowledgement.id,
            contentHash: acknowledgement.contentHash,
            /* A prova de origem do aceite vai impressa sob a assinatura. */
            evidence: acknowledgement.signatureEvidence ?? null,
          },
          signatureHash:
            acknowledgement.signatureSha256 ?? acknowledgement.contentHash,
          signatureAssetId: acknowledgement.signatureStorageFileId,
          signatureAssetHash: acknowledgement.signatureSha256,
          signedAt: acknowledgement.acknowledgedAt,
        },
      });
    await tx.pmocEquipmentExecution.update({
      where: { id: physical.id },
      data: { artifactExecutionId: artifact.id },
    });
    await this.audit(
      tx,
      physical.cycle.plan.id,
      organizationId,
      actorId,
      'PMOC_EQUIPMENT_ARTIFACT_CREATED',
      {},
      {
        equipmentExecutionId: physical.id,
        artifactExecutionId: artifact.id,
        assetId: physical.assetId,
      },
    );
    return {
      artifactExecutionId: artifact.id,
      renderStatus: artifact.renderStatus,
      status: artifact.status,
      created: true,
    };
  }

  compatibleResponsibilityCredential(
    organizationId: string,
    userId: string,
    recordType: string,
  ) {
    return this.rls.run((tx) =>
      tx.professionalCredential.findFirst({
        where: {
          organizationId,
          userId,
          active: true,
          revokedAt: null,
          type: { in: credentialTypesFor(recordType) },
          profile: { active: true, technicalResponsibleEnabled: true },
        },
        select: { id: true },
      }),
    );
  }

  pendingTechnicalReviews(
    input: Omit<TechnicalReviewScope, 'executionId'>,
    actorId: string,
  ) {
    return this.rls.run(async (tx) => {
      const documents = await tx.artifactExecution.findMany({
        where: {
          organizationId: input.organizationId,
          responsibleUserId: actorId,
          businessUnitId: { in: [...input.businessUnitIds] },
          status: 'UNDER_REVIEW',
          deletedAt: null,
          pmocEquipmentExecution: { status: 'COMPLETED' },
        },
        select: {
          title: true,
          customer: { select: { legalName: true, tradeName: true } },
          pmocEquipmentExecution: {
            select: { id: true, technicalResponsibleSnapshot: true },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 30,
      });
      return documents.flatMap((document) => {
        const execution = document.pmocEquipmentExecution;
        return execution &&
          pmocRecord(execution.technicalResponsibleSnapshot).userId === actorId
          ? [
              {
                executionId: execution.id,
                title: document.title,
                customerName:
                  document.customer?.tradeName ??
                  document.customer?.legalName ??
                  null,
              },
            ]
          : [];
      });
    });
  }

  technicalReviewTarget(scope: TechnicalReviewScope) {
    return this.rls.run((tx) =>
      tx.pmocEquipmentExecution.findFirst({
        where: technicalReviewWhere(scope),
        select: technicalReviewView,
      }),
    );
  }

  /**
   * O RT devolve o relatório em revisão para correção, com motivo.
   *
   * O artefato devolvido fica RETURNED e intacto — é a revisão que o RT leu. A
   * execução continua concluída.
   */
  returnEquipmentArtifact(
    scope: TechnicalReviewScope,
    actorId: string,
    reason: string,
  ) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:artifact:${scope.executionId}`}))`;
      const target = await tx.pmocEquipmentExecution.findFirst({
        where: technicalReviewWhere(scope),
        select: technicalReviewView,
      });
      const artifact = target?.artifactExecution;
      if (!target || !artifact)
        throw new EntityNotFoundException(
          'Relatório de PMOC',
          scope.executionId,
        );
      if (pmocRecord(target.technicalResponsibleSnapshot).userId !== actorId)
        throw new ForbiddenException(
          'Somente o Responsável Técnico desta execução pode devolver o relatório.',
          'PMOC_TECHNICAL_REVIEW_FORBIDDEN',
        );
      const source = pmocRecord(artifact.snapshot.metadata);
      if (
        source.sourceType !== 'PMOC_EQUIPMENT_EXECUTION' ||
        source.sourceEntityId !== scope.executionId
      )
        throw new ConflictException(
          'O relatório não foi gerado a partir desta execução de PMOC.',
        );
      const claimed = await tx.artifactExecution.updateMany({
        where: {
          id: artifact.id,
          organizationId: scope.organizationId,
          status: 'UNDER_REVIEW',
        },
        data: { status: 'RETURNED' },
      });
      if (!claimed.count)
        throw new ConflictException(
          'Este relatório não está aguardando aprovação técnica.',
          'PMOC_REPORT_NOT_UNDER_REVIEW',
        );
      const previous = await tx.pmocReportReturn.count({
        where: {
          organizationId: scope.organizationId,
          equipmentExecutionId: scope.executionId,
        },
      });
      const created = await tx.pmocReportReturn.create({
        data: {
          organizationId: scope.organizationId,
          businessUnitId: target.businessUnitId,
          planId: target.planId,
          equipmentExecutionId: scope.executionId,
          revisionNumber: previous + 1,
          artifactExecutionId: artifact.id,
          reason,
          returnedById: actorId,
        },
        select: { id: true, revisionNumber: true, returnedAt: true },
      });
      await this.audit(
        tx,
        target.planId,
        scope.organizationId,
        actorId,
        'PMOC_REPORT_RETURNED',
        { artifactExecutionId: artifact.id, status: 'UNDER_REVIEW' },
        {
          equipmentExecutionId: scope.executionId,
          artifactExecutionId: artifact.id,
          returnId: created.id,
          revision: created.revisionNumber,
          reason,
          status: 'RETURNED',
        },
      );
      return {
        returnId: created.id,
        revision: created.revisionNumber,
        returnedAt: created.returnedAt,
      };
    });
  }

  /**
   * Corrige resultados do roteiro e observação de um relatório devolvido.
   *
   * Só enquanto a devolução está aberta. O roteiro (o snapshot congelado no
   * início do atendimento) não muda; cada correção entra no histórico da
   * devolução com o valor anterior e o novo.
   */
  correctReturnedExecution(input: {
    organizationId: string;
    executionId: string;
    actorId: string;
    isOwner: boolean;
    businessUnitIds: readonly string[];
    procedureResults?: PmocProcedureResults;
    notes?: string | null;
  }) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:artifact:${input.executionId}`}))`;
      const execution = await tx.pmocEquipmentExecution.findFirst({
        where: {
          id: input.executionId,
          organizationId: input.organizationId,
          businessUnitId: { in: [...input.businessUnitIds] },
          status: 'COMPLETED',
        },
        include: {
          operation: true,
          plan: {
            include: { units: { include: { unit: { include: unitView } } } },
          },
          artifactExecution: { select: { id: true, status: true } },
          reportReturns: { where: { resubmittedAt: null }, take: 1 },
        },
      });
      if (!execution)
        throw new EntityNotFoundException(
          'PmocEquipmentExecution',
          input.executionId,
        );
      this.assertCorrectionAuthority(execution, input);
      const open = execution.reportReturns[0];
      if (
        !open ||
        execution.artifactExecution?.id !== open.artifactExecutionId ||
        execution.artifactExecution.status !== 'RETURNED'
      )
        throw new ConflictException(
          'Este relatório não foi devolvido para correção.',
          'PMOC_REPORT_NOT_RETURNED',
        );
      const procedure = executionPmocProcedure(
        execution.procedureSnapshot,
        execution.plan.procedure,
        execution.plan.units,
        execution.procedureSchedule,
      );
      const results =
        input.procedureResults === undefined
          ? undefined
          : validatePmocProcedureResults(
              procedure,
              input.procedureResults,
              pmocProcedureFields(procedure, {
                snapshot: execution.procedureSnapshot,
                planProcedure: execution.plan.procedure,
                units: execution.plan.units,
              }),
            );
      const data = (execution.operation?.data ??
        null) as Prisma.JsonObject | null;
      const changes = correctionChanges({
        procedure,
        beforeResults: pmocProcedureResults(data),
        beforeAnswers: pmocProcedureAnswers(data),
        afterResults: results,
        beforeNotes: execution.notes,
        afterNotes: input.notes,
      });
      if (!changes.length)
        throw new ValidationException(
          'Nada mudou em relação ao relatório devolvido.',
          undefined,
          'PMOC_REPORT_CORRECTION_EMPTY',
        );
      if (results) {
        if (!execution.operation)
          throw new ConflictException(
            'Este atendimento não tem registro de execução para corrigir.',
          );
        await tx.operation.update({
          where: { id: execution.operation.id },
          data: { data: { ...data, pmocProcedureResults: results } },
        });
      }
      if (input.notes !== undefined)
        await tx.pmocEquipmentExecution.update({
          where: { id: execution.id },
          data: { notes: input.notes?.trim() || null },
        });
      const actor = await tx.user.findUnique({
        where: { id: input.actorId },
        select: { displayName: true },
      });
      const entry: PmocCorrectionEntry = {
        at: new Date().toISOString(),
        byId: input.actorId,
        byName: actor?.displayName ?? null,
        changes,
      };
      await tx.pmocReportReturn.update({
        where: { id: open.id },
        data: {
          corrections: [...readCorrections(open.corrections), entry],
        },
      });
      await this.audit(
        tx,
        execution.planId,
        input.organizationId,
        input.actorId,
        'PMOC_REPORT_CORRECTED',
        { returnId: open.id },
        {
          equipmentExecutionId: execution.id,
          returnId: open.id,
          changes,
        },
      );
      return { returnId: open.id, changes };
    });
  }

  /**
   * Reenvia o relatório corrigido: nova revisão, de novo sob revisão técnica.
   */
  resubmitEquipmentArtifact(input: {
    organizationId: string;
    executionId: string;
    actorId: string;
    isOwner: boolean;
    businessUnitIds: readonly string[];
    response: string;
  }) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:artifact:${input.executionId}`}))`;
      const physical = await tx.pmocEquipmentExecution.findFirst({
        where: {
          id: input.executionId,
          organizationId: input.organizationId,
          businessUnitId: { in: [...input.businessUnitIds] },
          status: 'COMPLETED',
        },
        include: artifactSourceInclude,
      });
      if (!physical)
        throw new EntityNotFoundException(
          'PmocEquipmentExecution',
          input.executionId,
        );
      this.assertCorrectionAuthority(physical, input);
      const returns = await tx.pmocReportReturn.findMany({
        where: {
          organizationId: input.organizationId,
          equipmentExecutionId: physical.id,
        },
        include: {
          returnedBy: { select: { displayName: true } },
          resubmittedBy: { select: { displayName: true } },
        },
        orderBy: { revisionNumber: 'asc' },
      });
      const open = returns.find((item) => !item.resubmittedAt);
      const current = physical.artifactExecutionId
        ? await tx.artifactExecution.findUnique({
            where: { id: physical.artifactExecutionId },
            select: { id: true, status: true },
          })
        : null;
      if (
        !open ||
        current?.id !== open.artifactExecutionId ||
        current.status !== 'RETURNED'
      )
        throw new ConflictException(
          'Este relatório não foi devolvido para correção.',
          'PMOC_REPORT_NOT_RETURNED',
        );
      const now = new Date();
      const actor = await tx.user.findUnique({
        where: { id: input.actorId },
        select: { displayName: true },
      });
      const revision: PmocReportRevisionContext = {
        number: open.revisionNumber + 1,
        history: returns.map((item) => ({
          revision: item.revisionNumber,
          reason: item.reason,
          returnedAt: item.returnedAt.toISOString(),
          returnedBy: item.returnedBy?.displayName ?? null,
          corrections: readCorrections(item.corrections),
          response: item.id === open.id ? input.response : item.response,
          resubmittedAt:
            item.id === open.id
              ? now.toISOString()
              : (item.resubmittedAt?.toISOString() ?? null),
          resubmittedBy:
            item.id === open.id
              ? (actor?.displayName ?? null)
              : (item.resubmittedBy?.displayName ?? null),
        })),
      };
      const written = await this.writeEquipmentArtifact(
        tx,
        input.organizationId,
        physical,
        input.actorId,
        revision,
      );
      if (!written)
        throw new ConflictException(
          'Não há modelo de relatório de PMOC ativo para gerar a nova revisão.',
        );
      await tx.pmocReportReturn.update({
        where: { id: open.id },
        data: {
          response: input.response,
          resubmittedAt: now,
          resubmittedById: input.actorId,
          nextArtifactExecutionId: written.artifactExecutionId,
        },
      });
      await this.audit(
        tx,
        physical.planId,
        input.organizationId,
        input.actorId,
        'PMOC_REPORT_RESUBMITTED',
        { artifactExecutionId: open.artifactExecutionId, status: 'RETURNED' },
        {
          equipmentExecutionId: physical.id,
          returnId: open.id,
          artifactExecutionId: written.artifactExecutionId,
          revision: revision.number,
          response: input.response,
        },
      );
      return {
        artifactExecutionId: written.artifactExecutionId,
        revision: revision.number,
        status: written.status,
      };
    });
  }

  /** Histórico de revisões do relatório de uma execução. */
  reportRevisions(scope: TechnicalReviewScope) {
    return this.rls.run(async (tx) => {
      const execution = await tx.pmocEquipmentExecution.findFirst({
        where: technicalReviewWhere(scope),
        select: {
          id: true,
          responsibleFieldTechnicianId: true,
          technicalResponsibleSnapshot: true,
          artifactExecution: {
            select: { id: true, code: true, status: true, approvedAt: true },
          },
        },
      });
      if (!execution)
        throw new EntityNotFoundException(
          'PmocEquipmentExecution',
          scope.executionId,
        );
      const returns = await tx.pmocReportReturn.findMany({
        where: {
          organizationId: scope.organizationId,
          equipmentExecutionId: execution.id,
        },
        include: {
          returnedBy: { select: { id: true, displayName: true } },
          resubmittedBy: { select: { id: true, displayName: true } },
          artifactExecution: { select: { id: true, code: true } },
        },
        orderBy: { revisionNumber: 'asc' },
      });
      return { execution, returns };
    });
  }

  /**
   * O atendimento PMOC dono de um documento — pela execução de artefato ou
   * por um manifesto dela —, dentro das unidades de quem pergunta.
   *
   * Vale a revisão atual e as devolvidas (`pmoc_report_returns`). `null` quando
   * o documento não é de um relatório PMOC visível: o chamador responde 404,
   * sem dizer se o documento existe em outro lugar.
   */
  reportDocumentOwner(input: {
    organizationId: string;
    businessUnitIds: readonly string[];
    artifactExecutionId?: string;
    manifestId?: string;
  }) {
    return this.rls.run(async (tx) => {
      let artifactExecutionId = input.artifactExecutionId;
      if (input.manifestId) {
        const manifest = await tx.artifactManifest.findFirst({
          where: { id: input.manifestId, organizationId: input.organizationId },
          select: { executionId: true },
        });
        artifactExecutionId = manifest?.executionId;
      }
      if (!artifactExecutionId) return null;
      const execution = await tx.pmocEquipmentExecution.findFirst({
        where: {
          organizationId: input.organizationId,
          businessUnitId: { in: [...input.businessUnitIds] },
          OR: [
            { artifactExecutionId },
            { reportReturns: { some: { artifactExecutionId } } },
          ],
        },
        select: {
          id: true,
          responsibleFieldTechnicianId: true,
          technicalResponsibleSnapshot: true,
          plan: { select: { technicalResponsibleUserId: true } },
          operation: {
            select: {
              auxiliaryTechnicians: {
                where: { removedAt: null },
                select: { user: { select: { id: true } } },
              },
            },
          },
        },
      });
      if (execution)
        return {
          kind: 'execution' as const,
          artifactExecutionId,
          execution,
          planTechnicalResponsibleUserId:
            execution.plan.technicalResponsibleUserId,
        };
      /* O laudo de qualidade do ar não nasce de um atendimento: pende da
         avaliação, e a avaliação, do plano. */
      const assessment = await tx.pmocAirQualityAssessment.findFirst({
        where: {
          organizationId: input.organizationId,
          businessUnitId: { in: [...input.businessUnitIds] },
          reportArtifactExecutionId: artifactExecutionId,
        },
        select: { plan: { select: { technicalResponsibleUserId: true } } },
      });
      return assessment
        ? {
            kind: 'airQuality' as const,
            artifactExecutionId,
            execution: null,
            planTechnicalResponsibleUserId:
              assessment.plan.technicalResponsibleUserId,
          }
        : null;
    });
  }

  /** Devoluções abertas das execuções escaladas para o técnico. */
  openReportReturns(
    input: Omit<TechnicalReviewScope, 'executionId'>,
    actorId: string,
  ) {
    return this.rls.run((tx) =>
      tx.pmocReportReturn.findMany({
        where: {
          organizationId: input.organizationId,
          businessUnitId: { in: [...input.businessUnitIds] },
          resubmittedAt: null,
          equipmentExecution: { responsibleFieldTechnicianId: actorId },
        },
        select: {
          equipmentExecutionId: true,
          planId: true,
          revisionNumber: true,
          reason: true,
          returnedAt: true,
          returnedBy: { select: { id: true, displayName: true } },
          equipmentExecution: {
            select: {
              cycleId: true,
              asset: { select: { id: true, name: true } },
              plan: { select: { code: true, name: true } },
            },
          },
        },
        orderBy: [{ returnedAt: 'asc' }, { id: 'asc' }],
        take: 30,
      }),
    );
  }

  private assertCorrectionAuthority(
    execution: { responsibleFieldTechnicianId: string },
    input: { actorId: string; isOwner: boolean },
  ) {
    if (
      !input.isOwner &&
      execution.responsibleFieldTechnicianId !== input.actorId
    )
      throw new ForbiddenException(
        'Somente o técnico escalado ou o proprietário corrige o relatório devolvido.',
        'PMOC_REPORT_CORRECTION_FORBIDDEN',
      );
  }

  approveEquipmentArtifact(scope: TechnicalReviewScope, actorId: string) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:artifact:${scope.executionId}`}))`;
      const target = await tx.pmocEquipmentExecution.findFirst({
        where: technicalReviewWhere(scope),
        select: technicalReviewView,
      });
      const artifact = target?.artifactExecution;
      if (!target || !artifact)
        throw new EntityNotFoundException(
          'Relatório de PMOC',
          scope.executionId,
        );
      const technical = pmocRecord(target.technicalResponsibleSnapshot);
      if (technical.userId !== actorId)
        throw new ForbiddenException(
          'Somente o Responsável Técnico desta execução pode aprovar seu relatório.',
          'PMOC_TECHNICAL_REVIEW_FORBIDDEN',
        );
      const source = pmocRecord(artifact.snapshot.metadata);
      if (
        source.sourceType !== 'PMOC_EQUIPMENT_EXECUTION' ||
        source.sourceEntityId !== scope.executionId
      )
        throw new ConflictException(
          'O relatório não foi gerado a partir desta execução de PMOC.',
        );
      if (artifact.status === 'APPROVED' && artifact.approvedAt)
        return {
          artifactId: artifact.id,
          approvedAt: artifact.approvedAt,
          renderStatus: artifact.renderStatus,
        };
      if (artifact.status !== 'UNDER_REVIEW')
        throw new ConflictException(
          'Este relatório não está aguardando aprovação técnica.',
        );

      const record = pmocRecord(technical.responsibilityRecord);
      const credential = await tx.professionalCredential.findFirst({
        where: {
          organizationId: scope.organizationId,
          userId: actorId,
          type: { in: credentialTypesFor(record.type) },
          active: true,
          revokedAt: null,
          profile: {
            active: true,
            technicalResponsibleEnabled: true,
            user: {
              status: 'ACTIVE',
              deletedAt: null,
              organizationMemberships: {
                some: {
                  organizationId: scope.organizationId,
                  status: 'ACTIVE',
                  deletedAt: null,
                },
              },
              businessUnitMemberships: {
                some: {
                  organizationId: scope.organizationId,
                  businessUnitId: target.businessUnitId,
                  status: 'ACTIVE',
                  deletedAt: null,
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
        select: {
          type: true,
          registrationNumber: true,
          region: true,
          user: { select: { displayName: true } },
        },
      });
      if (!credential)
        throw new ConflictException(
          'Cadastre um registro profissional ativo e compatível com a ART ou o TRT do plano para aprovar este relatório.',
          'PMOC_REVIEW_CREDENTIAL_REQUIRED',
        );
      const signature = await tx.userSignature.findFirst({
        where: {
          organizationId: scope.organizationId,
          userId: actorId,
          active: true,
          revokedAt: null,
        },
        select: {
          id: true,
          version: true,
          sha256: true,
          storageObjectId: true,
          storageObject: { select: { status: true, sha256: true } },
        },
      });
      if (
        !signature ||
        signature.storageObject.status !== 'AVAILABLE' ||
        signature.storageObject.sha256 !== signature.sha256
      )
        throw new ConflictException(
          'Cadastre uma assinatura ativa em Minha Conta antes de aprovar este relatório.',
          'PMOC_REVIEW_SIGNATURE_REQUIRED',
        );

      const approvedAt = new Date();
      const claimed = await tx.artifactExecution.updateMany({
        where: {
          id: artifact.id,
          organizationId: scope.organizationId,
          status: 'UNDER_REVIEW',
        },
        data: {
          status: 'APPROVED',
          approvedAt,
          renderStatus: 'NOT_RENDERED',
          renderError: null,
          renderRequestedAt: null,
          renderStartedAt: null,
          renderCompletedAt: null,
        },
      });
      if (!claimed.count)
        throw new ConflictException(
          'O relatório foi alterado. Atualize a tela antes de aprovar.',
        );

      const signatureData = {
        purpose: 'PMOC_TECHNICAL_APPROVAL',
        sourceSnapshotHash: artifact.snapshot.structureHash,
        userSignatureId: signature.id,
        version: signature.version,
        sha256: signature.sha256,
      };
      const signed = {
        userId: actorId,
        signedAs: 'TECHNICAL_RESPONSIBLE',
        signerName: credential.user.displayName,
        credentialType: credential.type,
        credentialNumber: credential.registrationNumber,
        credentialRegion: credential.region,
        professionalRole: 'TECHNICAL_RESPONSIBLE',
        signatureData,
        signatureHash: createHash('sha256')
          .update(JSON.stringify(signatureData))
          .digest('hex'),
        signatureAssetId: signature.storageObjectId,
        signatureAssetHash: signature.sha256,
        capturedAt: approvedAt,
        signedAt: approvedAt,
        revokedAt: null,
        consentText:
          'Conferi os dados e as evidências da execução por equipamento e aprovo este relatório de PMOC.',
      };
      await tx.artifactExecutionSignature.upsert({
        where: {
          executionId_slotId: {
            executionId: artifact.id,
            slotId: 'technical_responsible',
          },
        },
        update: signed,
        create: {
          ...signed,
          organizationId: scope.organizationId,
          executionId: artifact.id,
          slotId: 'technical_responsible',
          signerRole: 'TECHNICAL_RESPONSIBLE',
        },
      });
      // Uma revisão emitida pelo fluxo anterior ao aceite não representa a aprovação de hoje.
      await tx.artifactManifest.updateMany({
        where: {
          organizationId: scope.organizationId,
          executionId: artifact.id,
          status: { not: 'REVOKED' },
        },
        data: {
          status: 'REVOKED',
          isActive: false,
          revokedAt: approvedAt,
          revokedReason: 'Revisão anterior à aprovação técnica do PMOC.',
        },
      });
      await this.audit(
        tx,
        target.planId,
        scope.organizationId,
        actorId,
        'PMOC_EQUIPMENT_ARTIFACT_APPROVED',
        {},
        {
          equipmentExecutionId: scope.executionId,
          artifactExecutionId: artifact.id,
          sourceSnapshotHash: artifact.snapshot.structureHash,
          approvedAt: approvedAt.toISOString(),
        },
      );
      return {
        artifactId: artifact.id,
        approvedAt,
        renderStatus: 'NOT_RENDERED',
      };
    });
  }

  /**
   * Conclui a execução de um equipamento.
   *
   * ## Quem pode concluir entra no `where`
   *
   * `restrictToTechnicianId` é o técnico escalado, ou `null` para o dono da
   * organização — que atende qualquer execução. A restrição viaja **dentro** do
   * claim, junto do status: conferir antes e gravar depois deixaria a janela em
   * que a atribuição muda entre a leitura e a escrita.
   *
   * ## A recusa diz qual recusa é
   *
   * Sem isso, quem não é o técnico escalado receberia "execução não está em
   * andamento" — a mensagem do outro motivo, e a pessoa iria procurar o estado
   * errado. Quando o claim não pega nada, uma leitura decide qual foi o motivo.
   * Ela só acontece no caminho da falha, então o caminho felizes segue com uma
   * instrução.
   */
  saveEquipmentWork(input: {
    organizationId: string;
    planId: string;
    cycleId: string;
    executionId: string;
    actorId: string;
    isOwner: boolean;
    businessUnitIds: readonly string[];
    expectedVersion: string;
    answers?: Record<string, boolean>;
    procedureResults?: PmocProcedureResults;
    notes?: string;
  }) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT id FROM pmoc_equipment_executions WHERE id=${input.executionId}::uuid FOR UPDATE`;
      const execution = await tx.pmocEquipmentExecution.findFirst({
        where: {
          id: input.executionId,
          organizationId: input.organizationId,
          planId: input.planId,
          cycleId: input.cycleId,
        },
        include: {
          operation: true,
          cycle: true,
          plan: {
            include: { units: { include: { unit: { include: unitView } } } },
          },
        },
      });
      if (
        !execution ||
        !input.businessUnitIds.includes(execution.businessUnitId)
      )
        throw new EntityNotFoundException(
          'PmocEquipmentExecution',
          input.executionId,
        );
      if (
        !input.isOwner &&
        !execution.cycle.authorizedAt &&
        (await assignmentAuthorizationRequired(tx, input.organizationId))
      )
        throw new ForbiddenException(
          'O ciclo PMOC ainda aguarda autorização do proprietário.',
        );
      if (
        !input.isOwner &&
        execution.responsibleFieldTechnicianId !== input.actorId
      )
        throw new ForbiddenException(
          'Somente o técnico escalado pode registrar este atendimento.',
        );
      if (execution.status !== 'IN_PROGRESS' || !execution.operation)
        throw new ConflictException('Este atendimento não está em andamento.');
      if (execution.updatedAt.toISOString() !== input.expectedVersion)
        throw new ConflictException(
          'O atendimento foi alterado. Atualize antes de salvar.',
        );
      const procedure = executionPmocProcedure(
        execution.procedureSnapshot,
        execution.plan.procedure,
        execution.plan.units,
        execution.procedureSchedule,
      );
      const results =
        input.procedureResults === undefined
          ? undefined
          : validatePmocProcedureResults(
              procedure,
              input.procedureResults,
              pmocProcedureFields(procedure, {
                snapshot: execution.procedureSnapshot,
                planProcedure: execution.plan.procedure,
                units: execution.plan.units,
              }),
            );
      const answers = input.answers;
      if (!results) {
        const items = pmocProcedureItems(procedure);
        if (
          !answers ||
          Object.keys(answers).length !== items.length ||
          items.some(({ key }) => typeof answers[key] !== 'boolean')
        )
          throw new ValidationException(
            'Confira as respostas de todos os itens do roteiro.',
          );
      }
      const metadata = execution.operation.data as Prisma.JsonObject | null;
      await tx.operation.update({
        where: { id: execution.operation.id },
        data: {
          data: {
            ...metadata,
            ...(results
              ? { pmocProcedureResults: results }
              : { pmocChecklistAnswers: answers }),
          },
          updatedAt: new Date(),
        },
      });
      await tx.pmocEquipmentExecution.update({
        where: { id: execution.id },
        data: {
          procedureSnapshot: procedure,
          notes: input.notes?.trim(),
          updatedAt: new Date(),
        },
      });
      await this.audit(
        tx,
        input.planId,
        input.organizationId,
        input.actorId,
        'PMOC_EQUIPMENT_WORK_SAVED',
        {},
        {
          executionId: execution.id,
          ...(results ? { procedureResults: results } : { answers }),
        },
      );
      return { saved: true };
    });
  }

  /** A cancelled machine resolves only its cycle; future coverage remains intact. */
  private async resolveEquipmentCycle(
    tx: PrismaTransactionClient,
    input: {
      organizationId: string;
      planId: string;
      cycleId: string;
      actorId: string;
      performedAt?: Date;
    },
  ) {
    const coverageWhere = {
      planId: input.planId,
      organizationId: input.organizationId,
      deletedAt: null,
    };
    const required = await tx.pmocEquipmentCoverage.count({
      where: coverageWhere,
    });
    const resolved = await tx.pmocEquipmentCoverage.count({
      where: {
        ...coverageWhere,
        OR: [
          {
            equipmentExecutions: {
              some: {
                cycleId: input.cycleId,
                status: { in: ['COMPLETED', 'CANCELLED'] },
              },
            },
          },
          {
            schedules: {
              some: { cycleId: input.cycleId, cancelledAt: { not: null } },
            },
          },
        ],
      },
    });
    const allResolved = required > 0 && resolved === required;
    let nextDueOn: Date | null = null;
    if (!allResolved) return { allResolved, nextDueOn };
    const last = await tx.pmocEquipmentExecution.findFirst({
      where: {
        organizationId: input.organizationId,
        cycleId: input.cycleId,
        status: 'COMPLETED',
      },
      orderBy: { performedAt: 'desc' },
      select: { performedAt: true },
    });
    const performedAt = last?.performedAt ?? input.performedAt ?? null;
    const cycle = await tx.pmocExecution.findFirstOrThrow({
      where: {
        id: input.cycleId,
        planId: input.planId,
        organizationId: input.organizationId,
      },
    });
    const closed = await tx.pmocExecution.updateMany({
      where: { id: cycle.id, status: 'PENDING' },
      data: {
        status: performedAt ? 'COMPLETED' : 'CANCELLED',
        performedAt,
        completedById: input.actorId,
      },
    });
    if (closed.count) {
      const rolled = await tx.$queryRaw<{ next_due_on: Date }[]>`
        UPDATE pmoc_plans SET
          last_executed_at=COALESCE(${performedAt}::timestamptz, last_executed_at),
          next_due_on=${nextPmocDueOnSql(performedAt ?? cycle.dueOn, input.cycleId)},
          due_soon_notified_for=NULL, overdue_notified_for=NULL, updated_at=now()
        WHERE id=${input.planId}::uuid AND organization_id=${input.organizationId}::uuid
        RETURNING next_due_on
      `;
      nextDueOn = rolled[0]?.next_due_on ?? null;
      if (nextDueOn)
        await tx.$executeRaw`
        INSERT INTO pmoc_executions(id,organization_id,plan_id,due_on,status,sequence_number,updated_at)
        SELECT ${generateUuidV7()}::uuid,${input.organizationId}::uuid,${input.planId}::uuid,${nextDueOn}::date,'PENDING',
          COALESCE((SELECT max(sequence_number)+1 FROM pmoc_executions WHERE plan_id=${input.planId}::uuid),1),now()
        FROM pmoc_plans p WHERE p.id=${input.planId}::uuid AND p.status='ACTIVE'
          AND (p.ends_on IS NULL OR p.ends_on>=${nextDueOn}::date)
        ON CONFLICT DO NOTHING
      `;
    }
    return { allResolved, nextDueOn };
  }

  completeEquipmentExecution(input: {
    organizationId: string;
    planId: string;
    cycleId: string;
    executionId: string;
    actorId: string;
    restrictToTechnicianId: string | null;
    performedAt: Date;
    notes: string | undefined;
    ownerMustSign?: boolean;
    procedureResults?: PmocProcedureResults;
    expectedVersion?: Date;
    businessUnitIds?: readonly string[];
  }) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:cycle-completion:${input.cycleId}`}))`;
      await tx.$executeRaw`SELECT id FROM pmoc_executions WHERE id=${input.cycleId}::uuid AND organization_id=${input.organizationId}::uuid FOR UPDATE`;
      if (
        input.restrictToTechnicianId &&
        (await assignmentAuthorizationRequired(tx, input.organizationId))
      ) {
        const cycle = await tx.pmocExecution.findFirst({
          where: {
            id: input.cycleId,
            organizationId: input.organizationId,
            planId: input.planId,
          },
          select: { authorizedAt: true },
        });
        if (!cycle?.authorizedAt)
          throw new ForbiddenException(
            'O ciclo PMOC ainda aguarda autorização do proprietário.',
          );
      }
      const scope = {
        id: input.executionId,
        organizationId: input.organizationId,
        cycleId: input.cycleId,
        cycle: { planId: input.planId },
        ...(input.businessUnitIds?.length
          ? { businessUnitId: { in: [...input.businessUnitIds] } }
          : {}),
      };
      const claimed = await tx.pmocEquipmentExecution.updateMany({
        where: {
          ...scope,
          status: 'IN_PROGRESS',
          ...(input.expectedVersion
            ? { updatedAt: input.expectedVersion }
            : {}),
          OR: [
            { operationId: null },
            { operation: { status: { not: 'CANCELLED' }, deletedAt: null } },
          ],
          cycle: {
            planId: input.planId,
            status: 'PENDING',
            plan: { status: 'ACTIVE', deletedAt: null },
          },
          ...(input.restrictToTechnicianId
            ? { responsibleFieldTechnicianId: input.restrictToTechnicianId }
            : {}),
        },
        data: {
          status: 'COMPLETED',
          performedAt: input.performedAt,
          completedAt: new Date(),
          completedById: input.actorId,
          notes: input.notes,
        },
      });
      if (!claimed.count) {
        const atual = await tx.pmocEquipmentExecution.findFirst({
          where: scope,
          select: {
            status: true,
            responsibleFieldTechnicianId: true,
            updatedAt: true,
          },
        });
        if (!atual) return { refused: 'NOT_FOUND' as const } as const;
        if (
          atual.status === 'IN_PROGRESS' &&
          input.restrictToTechnicianId &&
          atual.responsibleFieldTechnicianId !== input.restrictToTechnicianId
        )
          return { refused: 'NOT_ASSIGNED' as const };
        if (
          atual.status === 'IN_PROGRESS' &&
          input.expectedVersion &&
          atual.updatedAt.getTime() !== input.expectedVersion.getTime()
        )
          return { refused: 'STALE_VERSION' as const };
        return { refused: 'NOT_IN_PROGRESS' as const };
      }
      const row = await tx.pmocEquipmentExecution.findFirstOrThrow({
        where: { id: input.executionId },
        select: {
          operationId: true,
          businessUnitId: true,
          assetId: true,
          technicalResponsibleSnapshot: true,
          procedureSnapshot: true,
          procedureSchedule: true,
          operation: { select: { data: true } },
          plan: {
            select: {
              procedure: true,
              units: { include: { unit: { include: unitView } } },
            },
          },
        },
      });
      if (input.ownerMustSign) {
        const technical = row.technicalResponsibleSnapshot as Record<
          string,
          unknown
        >;
        if (technical.userId !== input.actorId || !technical.signature) {
          const signature = await tx.userSignature.findFirst({
            where: {
              organizationId: input.organizationId,
              userId: input.actorId,
              active: true,
              revokedAt: null,
            },
            select: { id: true },
          });
          if (!signature)
            throw new ConflictException(
              'Cadastre sua assinatura no perfil antes de concluir este atendimento.',
              'FIELD_TECHNICIAN_SIGNATURE_MISSING',
            );
        }
      }
      const procedure = executionPmocProcedure(
        row.procedureSnapshot,
        row.plan.procedure,
        row.plan.units,
        row.procedureSchedule,
      );
      const results = validatePmocProcedureResults(
        procedure,
        input.procedureResults === undefined
          ? pmocProcedureResults(row.operation?.data)
          : input.procedureResults,
        pmocProcedureFields(procedure, {
          snapshot: row.procedureSnapshot,
          planProcedure: row.plan.procedure,
          units: row.plan.units,
        }),
      );
      if (
        !Object.keys(pmocProcedure(row.procedureSnapshot)).length &&
        Object.keys(procedure).length
      )
        await tx.pmocEquipmentExecution.update({
          where: { id: input.executionId },
          data: { procedureSnapshot: procedure },
        });
      if (row.operationId)
        await tx.operation.update({
          where: { id: row.operationId },
          data: {
            status: 'COMPLETED',
            completedAt: new Date(),
            completedByUserId: input.actorId,
            data: {
              ...(row.operation?.data as Prisma.JsonObject | null),
              pmocProcedureResults: results,
            },
          },
        });
      const { allResolved, nextDueOn } = await this.resolveEquipmentCycle(
        tx,
        input,
      );
      await this.audit(
        tx,
        input.planId,
        input.organizationId,
        input.actorId,
        'PMOC_EQUIPMENT_EXECUTION_COMPLETED',
        {},
        {
          cycleId: input.cycleId,
          executionId: input.executionId,
          assetId: row.assetId,
          performedAt: input.performedAt.toISOString(),
          allResolved,
          nextDueOn,
        },
      );
      await this.events.emit(tx, {
        type: 'pmoc.equipment_execution.completed',
        organizationId: input.organizationId,
        businessUnitId: row.businessUnitId,
        actorId: input.actorId,
        entityType: 'PMOC_EQUIPMENT_EXECUTION',
        entityId: input.executionId,
        payload: {
          planId: input.planId,
          cycleId: input.cycleId,
          assetId: row.assetId,
          performedAt: input.performedAt.toISOString(),
        },
      });
      if (allResolved) {
        await this.events.emit(tx, {
          type: 'pmoc.execution.completed',
          organizationId: input.organizationId,
          businessUnitId: row.businessUnitId,
          actorId: input.actorId,
          entityType: 'PMOC_PLAN',
          entityId: input.planId,
          payload: {
            cycleId: input.cycleId,
            nextDueOn: nextDueOn?.toISOString().slice(0, 10) ?? '',
          },
        });
      }
      return {
        refused: null,
        allResolved,
        nextDueOn,
        execution: await tx.pmocEquipmentExecution.findFirstOrThrow({
          where: { id: input.executionId },
          select: equipmentExecutionView,
        }),
      };
    });
  }

  /* ---------------------------------------------------------------- */
  /* Cobertura                                                         */
  /* ---------------------------------------------------------------- */

  addCoverage(input: {
    organizationId: string;
    planId: string;
    assetId: string;
    startsOn: Date;
    endsOn: Date | null;
    notes: string | null;
    actorId: string;
  }) {
    return this.rls.run(async (tx) => {
      await tx.pmocPlan.update({
        where: { id: input.planId },
        data: { updatedAt: new Date() },
      });
      await tx.pmocPlanSignatureLink.updateMany({
        where: {
          planId: input.planId,
          organizationId: input.organizationId,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      const coverage = await tx.pmocEquipmentCoverage.create({
        data: {
          organizationId: input.organizationId,
          planId: input.planId,
          assetId: input.assetId,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
          notes: input.notes,
        },
        select: coverageView,
      });
      await this.audit(
        tx,
        input.planId,
        input.organizationId,
        input.actorId,
        'PMOC_COVERAGE_ADDED',
        {},
        { assetId: input.assetId },
      );
      return coverage;
    });
  }

  removeCoverage(
    id: string,
    planId: string,
    organizationId: string,
    actorId: string,
  ) {
    return this.rls.run(async (tx) => {
      /**
       * Serializa alterações de cobertura do mesmo plano. Sem esta trava,
       * duas remoções simultâneas poderiam enxergar duas coberturas e apagar
       * ambas, deixando um plano ACTIVE sem trabalho operacional.
       */
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:coverage:${planId}`}))`;
      const plan = await tx.pmocPlan.findFirst({
        where: { id: planId, organizationId, deletedAt: null },
        select: {
          status: true,
          _count: {
            select: { coverages: { where: { deletedAt: null } } },
          },
        },
      });
      if (!plan) return false;
      if (plan.status === 'ACTIVE' && plan._count.coverages <= 1) {
        throw new ConflictException(
          'An active PMOC plan must keep at least one covered equipment',
        );
      }
      const removed = await tx.pmocEquipmentCoverage.updateMany({
        where: { id, planId, organizationId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (removed.count === 0) return false;
      await tx.pmocPlan.update({
        where: { id: planId },
        data: { updatedAt: new Date() },
      });
      await tx.pmocPlanSignatureLink.updateMany({
        where: { planId, organizationId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit(
        tx,
        planId,
        organizationId,
        actorId,
        'PMOC_COVERAGE_REMOVED',
        {},
        { coverageId: id },
      );
      return true;
    });
  }

  /**
   * Tudo o que o documento do plano imprime, numa leitura.
   *
   * Projeção própria de propósito: `coverageView` serve a listagens e traz o
   * mínimo do equipamento. O documento precisa de marca, modelo e local, e
   * alargar a projeção compartilhada faria toda listagem de cobertura carregar
   * campos que ela não mostra.
   */
  documentSource(planId: string, organizationId: string) {
    return this.rls.run(async (tx) => {
      const plan = await tx.pmocPlan.findFirst({
        where: { id: planId, organizationId, deletedAt: null },
        select: {
          code: true,
          name: true,
          status: true,
          notes: true,
          startsOn: true,
          endsOn: true,
          frequencyAmount: true,
          frequencyUnit: true,
          serviceLocation: true,
          scope: true,
          technicalDocumentation: true,
          serviceTypes: true,
          procedure: true,
          lastExecutedAt: true,
          nextDueOn: true,
          technician: { select: { displayName: true } },
          /**
           * O Responsável Técnico, com a assinatura ativa dele.
           *
           * É a assinatura que sai no contrato impresso — o documento do PMOC a
           * pedia ao compositor e ninguém a carregava, então a linha saía sempre em
           * branco. `active` e `revokedAt: null` no filtro porque uma assinatura
           * revogada é exatamente a que não pode sair impressa; `take: 1` porque o
           * índice único garante uma ativa por pessoa.
           */
          technicalResponsibleUserId: true,
          responsibilityRecord: true,
          technicalResponsible: {
            select: {
              displayName: true,
              professionalCredentials: {
                where: {
                  organizationId,
                  active: true,
                  revokedAt: null,
                  profile: { active: true },
                },
                orderBy: { createdAt: 'asc' as const },
                select: { type: true, registrationNumber: true, region: true },
              },
              professionalSignatures: {
                where: { active: true, revokedAt: null },
                orderBy: { version: 'desc' as const },
                take: 1,
                select: {
                  storageObject: {
                    select: {
                      bucket: true,
                      objectKey: true,
                      mimeType: true,
                    },
                  },
                },
              },
            },
          },
          customer: {
            select: {
              legalName: true,
              tradeName: true,
              documentType: true,
              documentNumber: true,
              phone: true,
              email: true,
            },
          },
          businessUnit: {
            select: {
              legalName: true,
              tradeName: true,
              documentType: true,
              documentNumber: true,
              email: true,
              phone: true,
              website: true,
              logoUrl: true,
              /* A marca da empresa, para quando a unidade não tiver a sua.
                 `issuerLogo` decide; aqui só se garante que o dado chegue. */
              organization: { select: { logoUrl: true } },
              city: true,
              stateCode: true,
              district: true,
              street: true,
              number: true,
              timezone: true,
            },
          },
        },
      });
      if (!plan) return null;

      /* Sequencial, não `Promise.all`: são consultas do mesmo cliente
         transacional, que o driver serializa de qualquer forma enquanto
         mantém a transação aberta pelo intervalo inteiro. */
      const coverages = await tx.pmocEquipmentCoverage.findMany({
        where: { planId, organizationId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: {
          startsOn: true,
          endsOn: true,
          asset: {
            select: {
              name: true,
              manufacturer: true,
              model: true,
              identifier: true,
              serialNumber: true,
              location: true,
              specifications: true,
            },
          },
        },
      });

      const planUnits = await tx.pmocPlanUnit.findMany({
        where: { planId, plan: { organizationId } },
        orderBy: { createdAt: 'asc' },
        select: {
          unit: {
            select: {
              name: true,
              checklistTemplate: { select: { name: true, items: true } },
            },
          },
        },
      });

      return { plan, coverages, planUnits };
    });
  }

  listCoverages(planId: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.pmocEquipmentCoverage.findMany({
        where: { planId, organizationId, deletedAt: null },
        select: coverageView,
        orderBy: { createdAt: 'asc' },
      }),
    );
  }

  listCoveragesPage(input: {
    planId: string;
    organizationId: string;
    limit: number;
    cursor: { name: string; id: string } | null;
    search?: string;
    status?: 'ACTIVE' | 'INACTIVE';
  }) {
    return this.rls.run(async (tx) => {
      const cursorFilter = input.cursor
        ? {
            OR: [
              { asset: { name: { gt: input.cursor.name } } },
              {
                asset: { name: input.cursor.name },
                id: { gt: input.cursor.id },
              },
            ],
          }
        : undefined;
      return tx.pmocEquipmentCoverage.findMany({
        where: {
          planId: input.planId,
          organizationId: input.organizationId,
          deletedAt: null,
          ...(input.status ? { asset: { status: input.status } } : {}),
          ...(input.search
            ? {
                OR: [
                  {
                    asset: {
                      name: { contains: input.search, mode: 'insensitive' },
                    },
                  },
                  {
                    asset: {
                      identifier: {
                        contains: input.search,
                        mode: 'insensitive',
                      },
                    },
                  },
                  {
                    asset: {
                      serialNumber: {
                        contains: input.search,
                        mode: 'insensitive',
                      },
                    },
                  },
                ],
              }
            : {}),
          ...(cursorFilter ? { AND: [cursorFilter] } : {}),
        },
        select: coverageView,
        orderBy: [{ asset: { name: 'asc' } }, { id: 'asc' }],
        take: input.limit + 1,
      });
    });
  }

  listTimelinePage(input: {
    planId: string;
    organizationId: string;
    limit: number;
    cursor: { occurredAt: Date; id: string } | null;
  }) {
    return this.rls.run(async (tx) => {
      const rows = await tx.auditLog.findMany({
        where: {
          organizationId: input.organizationId,
          entityType: 'PMOC_PLAN',
          entityId: input.planId,
          ...(input.cursor
            ? {
                OR: [
                  { createdAt: { lt: input.cursor.occurredAt } },
                  {
                    createdAt: input.cursor.occurredAt,
                    id: { lt: input.cursor.id },
                  },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          action: true,
          after: true,
          createdAt: true,
          user: { select: { id: true, displayName: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: input.limit + 1,
      });
      const assetIds = rows.flatMap((row) => {
        const after = row.after as Record<string, unknown> | null;
        return typeof after?.assetId === 'string' ? [after.assetId] : [];
      });
      const assets = assetIds.length
        ? await tx.asset.findMany({
            where: {
              organizationId: input.organizationId,
              id: { in: assetIds },
            },
            select: { id: true, name: true },
          })
        : [];
      return { rows, assets };
    });
  }

  /** O equipamento coberto há mais tempo — vira o `assetId` da ordem gerada. */
  firstCoveredAsset(planId: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.pmocEquipmentCoverage.findFirst({
        where: { planId, organizationId, deletedAt: null },
        select: { assetId: true },
        orderBy: { createdAt: 'asc' },
      }),
    );
  }

  /* ---------------------------------------------------------------- */
  /* Analytics                                                         */
  /* ---------------------------------------------------------------- */

  /**
   * O painel de conformidade, numa varredura por tabela.
   *
   * Contagens com `FILTER`, e a conformidade calculada com a **mesma** régua do
   * filtro de listagem. Duas fórmulas para "vencido" divergiriam no primeiro
   * caso de borda, e o painel discordaria da lista logo abaixo dele.
   */
  complianceSummary(
    organizationId: string,
    query: PmocAnalyticsQueryDto,
    technicalResponsibleUserId?: string,
  ) {
    const from = query.from ?? new Date(Date.now() - 30 * 24 * 3600_000);
    const to = query.to ?? new Date();

    return this.rls.run(async (tx) => {
      await this.expireStale(tx, organizationId);

      const unit = Prisma.sql`${
        query.businessUnitId
          ? Prisma.sql`AND p.business_unit_id = ${query.businessUnitId}::uuid`
          : Prisma.empty
      } ${
        technicalResponsibleUserId
          ? Prisma.sql`AND p.technical_responsible_user_id = ${technicalResponsibleUserId}::uuid`
          : Prisma.empty
      }`;

      const [plans] = await tx.$queryRaw<
        {
          total: bigint;
          draft: bigint;
          active: bigint;
          suspended: bigint;
          expired: bigint;
          cancelled: bigint;
          up_to_date: bigint;
          due_soon: bigint;
          overdue: bigint;
        }[]
      >`
        SELECT
          COUNT(*) AS total,
          COUNT(*) FILTER (WHERE p.status = 'DRAFT') AS draft,
          COUNT(*) FILTER (WHERE p.status = 'ACTIVE') AS active,
          COUNT(*) FILTER (WHERE p.status = 'SUSPENDED') AS suspended,
          COUNT(*) FILTER (WHERE p.status = 'EXPIRED') AS expired,
          COUNT(*) FILTER (WHERE p.status = 'CANCELLED') AS cancelled,
          COUNT(*) FILTER (
            WHERE p.status = 'ACTIVE' AND p.next_due_on IS NOT NULL
              AND p.next_due_on > current_date + (p.due_soon_days || ' days')::interval
          ) AS up_to_date,
          COUNT(*) FILTER (
            WHERE p.status = 'ACTIVE' AND p.next_due_on IS NOT NULL
              AND p.next_due_on >= current_date
              AND p.next_due_on <= current_date + (p.due_soon_days || ' days')::interval
          ) AS due_soon,
          COUNT(*) FILTER (
            WHERE p.status = 'ACTIVE' AND p.next_due_on IS NOT NULL
              AND p.next_due_on < current_date
          ) AS overdue
        FROM pmoc_plans p
        WHERE p.organization_id = ${organizationId}::uuid
          AND p.deleted_at IS NULL
          ${unit}
      `;

      const [equipment] = await tx.$queryRaw<{ covered: bigint }[]>`
        SELECT COUNT(DISTINCT c.asset_id) AS covered
          FROM pmoc_equipment_coverages c
          JOIN pmoc_plans p ON p.id = c.plan_id
         WHERE c.organization_id = ${organizationId}::uuid
           AND c.deleted_at IS NULL
           AND p.deleted_at IS NULL
           AND p.status = 'ACTIVE'
           ${unit}
      `;

      const [executions] = await tx.$queryRaw<
        { completed: bigint; pending: bigint; overdue: bigint }[]
      >`
        SELECT
          (SELECT COUNT(*) FROM pmoc_equipment_executions pe
            JOIN pmoc_executions ce ON ce.id=pe.cycle_id
            JOIN pmoc_plans p ON p.id=ce.plan_id
           WHERE pe.organization_id=${organizationId}::uuid AND pe.status='COMPLETED'
             AND pe.performed_at BETWEEN ${from} AND ${to} AND p.deleted_at IS NULL ${unit}) AS completed,
          COALESCE(SUM(GREATEST(c.covered - c.resolved, 0)) FILTER (WHERE c.status='PENDING'),0) AS pending,
          COALESCE(SUM(GREATEST(c.covered - c.resolved, 0)) FILTER (WHERE c.status='PENDING' AND c.due_on<current_date),0) AS overdue
        FROM (
          SELECT e.id,e.status,e.due_on,
            (SELECT COUNT(*) FROM pmoc_equipment_coverages pc WHERE pc.plan_id=e.plan_id AND pc.deleted_at IS NULL) AS covered,
            (SELECT COUNT(*) FROM pmoc_equipment_executions pe WHERE pe.cycle_id=e.id AND pe.status IN ('COMPLETED','CANCELLED')) AS resolved
          FROM pmoc_executions e JOIN pmoc_plans p ON p.id=e.plan_id
          WHERE e.organization_id=${organizationId}::uuid AND p.deleted_at IS NULL ${unit}
        ) c
      `;

      return { plans, equipment, executions, period: { from, to } };
    });
  }

  /** As próximas manutenções, em ordem de vencimento. */
  upcoming(
    organizationId: string,
    query: PmocUpcomingQueryDto,
    technicalResponsibleUserId?: string,
  ) {
    return this.rls.run(async (tx) => {
      await this.expireStale(tx, organizationId);
      return tx.$queryRaw<
        {
          plan_id: string;
          plan_code: string;
          plan_name: string;
          execution_id: string | null;
          due_on: Date;
          days_until_due: number;
          due_soon_days: number;
          business_unit_id: string;
          business_unit_name: string;
          customer_id: string;
          customer_name: string;
          covered: bigint;
        }[]
      >`
        SELECT p.id AS plan_id,
               p.code AS plan_code,
               p.name AS plan_name,
               e.id AS execution_id,
               p.next_due_on AS due_on,
               (p.next_due_on - current_date) AS days_until_due,
               p.due_soon_days,
               b.id AS business_unit_id,
               COALESCE(b.trade_name, b.legal_name) AS business_unit_name,
               c.id AS customer_id,
               COALESCE(c.trade_name, c.legal_name) AS customer_name,
               (
                 SELECT COUNT(*) FROM pmoc_equipment_coverages cov
                  WHERE cov.plan_id = p.id AND cov.deleted_at IS NULL
               ) AS covered
          FROM pmoc_plans p
          JOIN business_units b ON b.id = p.business_unit_id
          JOIN customers c ON c.id = p.customer_id
          LEFT JOIN pmoc_executions e
            ON e.plan_id = p.id AND e.due_on = p.next_due_on AND e.status = 'PENDING'
         WHERE p.organization_id = ${organizationId}::uuid
           AND p.deleted_at IS NULL
           AND p.status = 'ACTIVE'
           AND p.next_due_on IS NOT NULL
           AND p.next_due_on <= current_date + (${query.days} || ' days')::interval
           ${query.businessUnitId ? Prisma.sql`AND p.business_unit_id = ${query.businessUnitId}::uuid` : Prisma.empty}
           ${technicalResponsibleUserId ? Prisma.sql`AND p.technical_responsible_user_id = ${technicalResponsibleUserId}::uuid` : Prisma.empty}
         ORDER BY p.next_due_on ASC
         LIMIT ${query.limit}
      `;
    });
  }

  /* ---------------------------------------------------------------- */
  /* Avisos de vencimento                                              */
  /* ---------------------------------------------------------------- */

  /**
   * Marca que o aviso deste vencimento já foi dado.
   *
   * O `WHERE` compara com o vencimento atual: se a manutenção foi feita e o
   * vencimento rolou, a marca não bate e o aviso do novo ciclo acontece. É o
   * que impede o mesmo "vence em 15 dias" todo dia durante quinze dias.
   */
  notify(input: {
    planId: string;
    organizationId: string;
    phase: 'DUE_SOON' | 'OVERDUE';
    dueOn: Date;
    days: number;
    actorId: string | null;
  }): Promise<boolean> {
    const column =
      input.phase === 'DUE_SOON'
        ? 'due_soon_notified_for'
        : 'overdue_notified_for';

    return this.rls.run(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        UPDATE pmoc_plans
           SET ${Prisma.raw(column)} = ${input.dueOn}::date, updated_at = now()
         WHERE id = ${input.planId}::uuid
           AND organization_id = ${input.organizationId}::uuid
           AND status = 'ACTIVE'
           AND next_due_on = ${input.dueOn}::date
           AND (${Prisma.raw(column)} IS DISTINCT FROM ${input.dueOn}::date)
        RETURNING id
      `;

      /**
       * Nada atualizado: ou a manutenção já foi feita e o vencimento rolou, ou
       * o aviso deste vencimento já saiu. Nos dois casos, não há evento.
       */
      if (rows.length === 0) return false;

      const plan = await tx.pmocPlan.findFirstOrThrow({
        where: { id: input.planId },
        select: planView,
      });

      await this.events.emit(tx, {
        type: input.phase === 'DUE_SOON' ? 'pmoc.due_soon' : 'pmoc.overdue',
        organizationId: input.organizationId,
        businessUnitId: plan.businessUnit.id,
        actorId: input.actorId,
        entityType: 'PMOC_PLAN',
        entityId: plan.id,
        payload: {
          code: plan.code,
          businessUnitId: plan.businessUnit.id,
          customerId: plan.customer.id,
          dueOn: input.dueOn.toISOString().slice(0, 10),
          ...(input.phase === 'DUE_SOON'
            ? { daysUntilDue: input.days }
            : { daysOverdue: input.days }),
        },
      });

      return true;
    });
  }

  /** O plano como o job precisa dele: situação, vencimento e antecedência. */
  findForNotification(planId: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.pmocPlan.findFirst({
        where: { id: planId, organizationId, deletedAt: null },
        select: {
          id: true,
          status: true,
          nextDueOn: true,
          dueSoonDays: true,
          endsOn: true,
        },
      }),
    );
  }

  /* ---------------------------------------------------------------- */
  /* Referências                                                       */
  /* ---------------------------------------------------------------- */

  findBusinessUnit(id: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.businessUnit.findFirst({
        where: { id, organizationId, deletedAt: null },
        select: {
          id: true,
          legalName: true,
          tradeName: true,
          /** O preview projeta datas civis: o fuso é da unidade. */
          timezone: true,
        },
      }),
    );
  }

  /* ---------------------------------------------------------------- */
  /* Unidades                                                          */
  /* ---------------------------------------------------------------- */

  listUnits(organizationId: string, onlyActive = true) {
    return this.rls.run((tx) =>
      tx.pmocUnit.findMany({
        where: {
          organizationId,
          deletedAt: null,
          ...(onlyActive ? { isActive: true } : {}),
        },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: unitView,
      }),
    );
  }

  /**
   * As unidades que **este plano** declarou atender.
   *
   * Leitura própria, fora do `planView`: a listagem de planos não precisa
   * delas, e carregá-las ali faria toda página de lista pagar um join que só o
   * detalhe e o relatório usam.
   */
  listPlanUnits(planId: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.pmocPlanUnit.findMany({
        where: { planId, plan: { organizationId, deletedAt: null } },
        orderBy: [{ unit: { sortOrder: 'asc' } }, { unit: { name: 'asc' } }],
        include: { unit: { include: unitView } },
      }),
    );
  }

  /**
   * As unidades declaradas por planos **ativos**, para o relatório.
   *
   * Vem pela tabela de vínculo e não pela de unidades: o relatório descreve o
   * que está em vigor, e uma unidade cadastrada que nenhum plano atende não é
   * serviço prestado. A agregação fica no serviço porque o volume é o número de
   * vínculos ativos — unidades por plano, alguns por organização —, e um
   * `GROUP BY` em SQL cru aqui custaria a tipagem do `items` do roteiro.
   */
  listActiveUnitLinks(organizationId: string, businessUnitId?: string) {
    return this.rls.run((tx) =>
      tx.pmocPlanUnit.findMany({
        where: {
          plan: {
            organizationId,
            deletedAt: null,
            status: 'ACTIVE',
            ...(businessUnitId ? { businessUnitId } : {}),
          },
          unit: { deletedAt: null },
        },
        select: {
          planId: true,
          unit: { include: unitView },
        },
      }),
    );
  }

  /** As unidades destes ids que são **desta** organização e estão vivas. */
  findEligibleUnits(organizationId: string, unitIds: readonly string[]) {
    return this.rls.run((tx) =>
      tx.pmocUnit.findMany({
        where: {
          organizationId,
          deletedAt: null,
          isActive: true,
          id: { in: [...unitIds] },
        },
        select: { id: true },
      }),
    );
  }

  /** O modelo de checklist, restrito à organização — a FK não a conhece. */
  findChecklistTemplate(id: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.checklistTemplate.findFirst({
        where: { id, organizationId, deletedAt: null },
        select: { id: true },
      }),
    );
  }

  findUnit(id: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.pmocUnit.findFirst({
        where: { id, organizationId, deletedAt: null },
        include: unitView,
      }),
    );
  }

  createUnit(data: {
    organizationId: string;
    key: string;
    name: string;
    description?: string;
    checklistTemplateId?: string;
    sortOrder?: number;
  }) {
    return this.rls.run((tx) =>
      tx.pmocUnit.create({
        data: { id: generateUuidV7(), ...data },
        include: unitView,
      }),
    );
  }

  updateUnit(
    id: string,
    data: {
      name?: string;
      description?: string;
      checklistTemplateId?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    return this.rls.run(async (tx) => {
      const unit = await tx.pmocUnit.update({
        where: { id },
        data,
        include: unitView,
      });
      await this.invalidateUnitContracts(tx, id);
      return unit;
    });
  }

  /**
   * Remoção é lógica.
   *
   * Planos já criados apontam para a unidade, e o relatório de um período
   * passado precisa continuar dizendo o que foi feito. Apagar a linha
   * deixaria o histórico sem nome.
   */
  softDeleteUnit(id: string) {
    return this.rls.run(async (tx) => {
      const unit = await tx.pmocUnit.update({
        where: { id },
        data: { deletedAt: new Date(), isActive: false },
      });
      await this.invalidateUnitContracts(tx, id);
      return unit;
    });
  }

  private async invalidateUnitContracts(
    tx: Prisma.TransactionClient,
    unitId: string,
  ) {
    const plans = await tx.pmocPlanUnit.findMany({
      where: { unitId },
      select: { planId: true },
    });
    const ids = plans.map(({ planId }) => planId).sort();
    // A atualização do plano invalida a versão usada durante a geração do PDF.
    for (const id of ids)
      await tx.pmocPlan.update({
        where: { id },
        data: { updatedAt: new Date() },
      });
    await tx.pmocPlanSignatureLink.updateMany({
      where: { planId: { in: ids }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * O catálogo de nomes sugeridos.
   *
   * Tabela global, sem `organizationId` — mesma forma de `plans`. Continua
   * passando pelo `rls.run` para usar a mesma conexão e o mesmo papel de
   * runtime que o resto do módulo; não há política a satisfazer porque não
   * há coluna de inquilino.
   */
  planNameOptions() {
    return this.rls.run((tx) =>
      tx.pmocPlanNameOption.findMany({
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
        select: { key: true, label: true },
      }),
    );
  }

  findCustomer(id: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.customer.findFirst({
        where: { id, organizationId, deletedAt: null },
        select: { id: true, legalName: true, tradeName: true },
      }),
    );
  }

  /** O equipamento precisa ser do tenant **e** da mesma unidade do plano. */
  findAsset(id: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.asset.findFirst({
        where: { id, organizationId, deletedAt: null },
        select: {
          id: true,
          businessUnitId: true,
          customerId: true,
          name: true,
        },
      }),
    );
  }

  findMember(userId: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.organizationMembership.findFirst({
        where: { userId, organizationId, status: 'ACTIVE' },
        select: { userId: true },
      }),
    );
  }

  /** A execução de artefato que serve de evidência — precisa existir de verdade. */
  findArtifactExecution(id: string, organizationId: string) {
    return this.rls.run((tx) =>
      tx.artifactExecution.findFirst({
        where: { id, organizationId, deletedAt: null },
        select: {
          id: true,
          code: true,
          status: true,
          businessUnitId: true,
          template: { select: { artifactType: true } },
        },
      }),
    );
  }

  defaultCalendar(organizationId: string, businessUnitId: string) {
    return this.rls.run((tx) =>
      tx.schedulingCalendar.findFirst({
        where: {
          organizationId,
          isActive: true,
          deletedAt: null,
          OR: [{ businessUnitId }, { businessUnitId: null }],
        },
        select: { id: true, timezone: true },
        orderBy: [{ isDefault: 'desc' }, { businessUnitId: 'desc' }],
      }),
    );
  }

  ensureSchedulingEvent(
    executionId: string,
    data: Prisma.SchedulingEventUncheckedCreateInput,
  ) {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:schedule:${executionId}`}))`;
      const current = await tx.pmocExecution.findFirstOrThrow({
        where: { id: executionId },
        select: { schedulingEventId: true },
      });
      if (current.schedulingEventId) return current.schedulingEventId;
      const event = await tx.schedulingEvent.create({
        data,
        select: { id: true },
      });
      await tx.pmocExecution.update({
        where: { id: executionId },
        data: { schedulingEventId: event.id },
      });
      return event.id;
    });
  }

  /** Próximo código de operação livre — a autoridade é o índice único. */
  operationCodeTaken(organizationId: string, code: string) {
    return this.rls.run(async (tx) => {
      const taken = await tx.operation.findFirst({
        where: { organizationId, code, deletedAt: null },
        select: { id: true },
      });
      return Boolean(taken);
    });
  }

  planCodeTaken(organizationId: string, code: string) {
    return this.rls.run(async (tx) => {
      const taken = await tx.pmocPlan.findFirst({
        where: { organizationId, code, deletedAt: null },
        select: { id: true },
      });
      return Boolean(taken);
    });
  }

  /* ---------------------------------------------------------------- */
  /* Auditoria                                                         */
  /* ---------------------------------------------------------------- */

  private audit(
    tx: PrismaTransactionClient,
    planId: string,
    organizationId: string,
    actorId: string,
    action: string,
    before: Record<string, unknown>,
    after: Record<string, unknown> = {},
  ) {
    return tx.auditLog.create({
      data: {
        organizationId,
        userId: actorId,
        action,
        entityType: 'PMOC_PLAN',
        entityId: planId,
        before: before as Prisma.InputJsonValue,
        after: after as Prisma.InputJsonValue,
      },
    });
  }
}
