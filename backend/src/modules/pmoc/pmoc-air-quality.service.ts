/**
 * Qualidade do ar interior por instalação PMOC (Lei nº 13.589/2018, art. 3º).
 *
 * Fluxo:
 * - quem administra o PMOC registra a coleta (data, quem coletou, laboratório,
 *   laudo) e as medições por ambiente do plano;
 * - só o responsável técnico **atual** do plano declara limites, sempre com a
 *   referência técnica; o resultado (dentro/fora/sem referência) é do banco;
 * - medição fora da referência abre ação corretiva, encerrada só com registro
 *   da resolução — opcionalmente apontando a avaliação que a comprovou;
 * - nada é apagado: avaliação errada é anulada com motivo. Toda mudança vai
 *   para o `AuditLog` do plano.
 *
 * Isolamento: tudo passa pela RLS da requisição (organização + unidade); as
 * FKs compostas garantem no banco que a avaliação é da mesma organização e
 * unidade do plano.
 */
import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RlsTransaction } from '../../database';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import {
  ConflictException,
  EntityNotFoundException,
  ForbiddenException,
  ValidationException,
} from '../../exceptions';
import type {
  CreatePmocAirQualityActionDto,
  CreatePmocAirQualityAssessmentDto,
  PmocAirQualityLimitDto,
  ResolvePmocAirQualityActionDto,
  VoidPmocAirQualityAssessmentDto,
} from './pmoc-air-quality.dto';
import {
  assertCollectedAt,
  assertLimit,
  assessmentInclude,
  parameterLabel,
  planEnvironments,
  summaryOf,
  toAssessmentReadModel,
} from './pmoc-air-quality.domain';
import {
  reportCode,
  reportFacts,
  reportResponses,
  reportTitle,
  type ReportEnvironmentFacts,
  type ReportTemplateSection,
} from './pmoc-air-quality-report';
import { pmocLocationLabel } from './pmoc-location';
import type {
  PmocAirQualityAssessmentReadModel,
  PmocAirQualityAttachmentKind,
  PmocAirQualityOverviewReadModel,
} from './pmoc-air-quality.read-models';

export interface PmocAirQualityActor {
  organizationId: string;
  actorId: string;
}

const today = () => new Date().toISOString().slice(0, 10);

@Injectable()
export class PmocAirQualityService {
  constructor(private readonly rls: RlsTransaction) {}

  /** `GET /pmoc/plans/:planId/air-quality`. */
  async overview(
    planId: string,
    actor: PmocAirQualityActor,
  ): Promise<PmocAirQualityOverviewReadModel> {
    return this.rls.run(async (tx) => {
      const plan = await this.plan(tx, planId, actor);
      const rows = await tx.pmocAirQualityAssessment.findMany({
        where: { planId, organizationId: actor.organizationId },
        include: assessmentInclude,
        orderBy: [{ collectedAt: 'desc' }, { id: 'desc' }],
      });
      const dia = today();
      const assessments = rows.map((row) => toAssessmentReadModel(row, dia));
      return {
        planId,
        technicalResponsibleUserId: plan.technicalResponsibleUserId,
        canDefineLimits: plan.technicalResponsibleUserId === actor.actorId,
        environments: planEnvironments(plan.technicalDocumentation),
        summary: summaryOf(assessments),
        assessments,
      };
    });
  }

  /** `POST /pmoc/plans/:planId/air-quality/assessments`. */
  async record(
    planId: string,
    actor: PmocAirQualityActor,
    input: CreatePmocAirQualityAssessmentDto,
  ): Promise<PmocAirQualityAssessmentReadModel> {
    const collectedAt = new Date(input.collectedAt);
    assertCollectedAt(collectedAt, new Date());

    return this.rls.run(async (tx) => {
      const plan = await this.plan(tx, planId, actor);
      const ambientes = new Map(
        planEnvironments(plan.technicalDocumentation).map((e) => [e.id, e]),
      );
      const declaraLimite = input.measurements.some((m) => m.limit);
      if (declaraLimite) this.assertTechnicalResponsible(plan, actor);

      const collectorName = await this.collectorName(tx, actor, input);
      const agora = new Date();

      const medicoes = input.measurements.map((m) => {
        const ambiente = ambientes.get(m.environmentId);
        if (!ambiente)
          throw new ValidationException(
            'A medição aponta para um ambiente que não está no plano.',
            { environmentId: m.environmentId },
            'PMOC_AIR_QUALITY_ENVIRONMENT_UNKNOWN',
          );
        if (m.limit) assertLimit(m.limit);
        return {
          organizationId: actor.organizationId,
          environmentId: ambiente.id,
          environmentName: ambiente.name,
          samplingPoint: m.samplingPoint || null,
          parameter: m.parameter,
          parameterLabel: parameterLabel(m.parameter, m.parameterLabel),
          value: m.value,
          unit: m.unit,
          method: m.method,
          ...(m.limit ? this.limitData(m.limit, actor, agora) : {}),
        };
      });

      const criada = await tx.pmocAirQualityAssessment.create({
        data: {
          organizationId: actor.organizationId,
          businessUnitId: plan.businessUnitId,
          planId,
          collectedAt,
          collectorUserId: input.collectorUserId ?? null,
          collectorName,
          laboratoryName: input.laboratoryName || null,
          laboratoryAccreditation: input.laboratoryAccreditation || null,
          reportNumber: input.reportNumber || null,
          referenceStandard: input.referenceStandard || null,
          notes: input.notes || null,
          createdById: actor.actorId,
          measurements: { create: medicoes },
        },
        select: { id: true },
      });

      await this.audit(
        tx,
        planId,
        actor,
        'PMOC_AIR_QUALITY_RECORDED',
        {},
        {
          assessmentId: criada.id,
          collectedAt: collectedAt.toISOString(),
          measurements: medicoes.length,
          limitsDeclared: medicoes.filter((m) => 'limitReference' in m).length,
        },
      );
      return this.read(tx, criada.id, actor);
    });
  }

  /** `PUT /pmoc/air-quality/measurements/:id/limit` — só o RT do plano. */
  async defineLimit(
    measurementId: string,
    actor: PmocAirQualityActor,
    limit: PmocAirQualityLimitDto,
  ): Promise<PmocAirQualityAssessmentReadModel> {
    assertLimit(limit);
    return this.rls.run(async (tx) => {
      const medicao = await tx.pmocAirQualityMeasurement.findFirst({
        where: { id: measurementId, organizationId: actor.organizationId },
        select: {
          id: true,
          limitMin: true,
          limitMax: true,
          limitReference: true,
          outcome: true,
          assessment: { select: { id: true, planId: true, status: true } },
        },
      });
      if (!medicao)
        throw new EntityNotFoundException(
          'PmocAirQualityMeasurement',
          measurementId,
        );
      const plan = await this.plan(tx, medicao.assessment.planId, actor);
      this.assertTechnicalResponsible(plan, actor);
      this.assertRecorded(medicao.assessment.status);

      const atualizada = await tx.pmocAirQualityMeasurement.update({
        where: { id: measurementId },
        data: this.limitData(limit, actor, new Date()),
        select: { outcome: true },
      });
      await this.audit(
        tx,
        medicao.assessment.planId,
        actor,
        'PMOC_AIR_QUALITY_LIMIT_DEFINED',
        {
          measurementId,
          min: medicao.limitMin?.toString() ?? null,
          max: medicao.limitMax?.toString() ?? null,
          reference: medicao.limitReference,
          outcome: medicao.outcome,
        },
        {
          measurementId,
          min: limit.min ?? null,
          max: limit.max ?? null,
          reference: limit.reference,
          outcome: atualizada.outcome,
        },
      );
      return this.read(tx, medicao.assessment.id, actor);
    });
  }

  /** `POST /pmoc/air-quality/assessments/:id/void`. */
  async void(
    assessmentId: string,
    actor: PmocAirQualityActor,
    input: VoidPmocAirQualityAssessmentDto,
  ): Promise<PmocAirQualityAssessmentReadModel> {
    return this.rls.run(async (tx) => {
      const avaliacao = await this.assessment(tx, assessmentId, actor);
      const alterada = await tx.pmocAirQualityAssessment.updateMany({
        where: { id: assessmentId, status: 'RECORDED' },
        data: {
          status: 'VOIDED',
          voidedAt: new Date(),
          voidedById: actor.actorId,
          voidReason: input.reason,
        },
      });
      if (alterada.count !== 1)
        throw new ConflictException(
          'Esta avaliação já foi anulada.',
          'PMOC_AIR_QUALITY_ASSESSMENT_VOIDED',
        );
      await this.audit(
        tx,
        avaliacao.planId,
        actor,
        'PMOC_AIR_QUALITY_VOIDED',
        { assessmentId, status: 'RECORDED' },
        { assessmentId, status: 'VOIDED', reason: input.reason },
      );
      return this.read(tx, assessmentId, actor);
    });
  }

  /** `POST /pmoc/air-quality/measurements/:id/corrective-actions`. */
  async openAction(
    measurementId: string,
    actor: PmocAirQualityActor,
    input: CreatePmocAirQualityActionDto,
  ): Promise<PmocAirQualityAssessmentReadModel> {
    return this.rls.run(async (tx) => {
      const medicao = await tx.pmocAirQualityMeasurement.findFirst({
        where: { id: measurementId, organizationId: actor.organizationId },
        select: {
          id: true,
          assessment: { select: { id: true, planId: true, status: true } },
        },
      });
      if (!medicao)
        throw new EntityNotFoundException(
          'PmocAirQualityMeasurement',
          measurementId,
        );
      this.assertRecorded(medicao.assessment.status);
      if (input.responsibleUserId)
        await this.assertMember(tx, input.responsibleUserId, actor);

      const acao = await tx.pmocAirQualityCorrectiveAction.create({
        data: {
          organizationId: actor.organizationId,
          measurementId,
          description: input.description,
          responsibleUserId: input.responsibleUserId ?? null,
          dueOn: input.dueOn ? new Date(`${input.dueOn}T00:00:00.000Z`) : null,
          createdById: actor.actorId,
        },
        select: { id: true },
      });
      await this.audit(
        tx,
        medicao.assessment.planId,
        actor,
        'PMOC_AIR_QUALITY_ACTION_OPENED',
        {},
        {
          actionId: acao.id,
          measurementId,
          responsibleUserId: input.responsibleUserId ?? null,
          dueOn: input.dueOn ?? null,
        },
      );
      return this.read(tx, medicao.assessment.id, actor);
    });
  }

  /** `POST /pmoc/air-quality/corrective-actions/:id/resolve`. */
  async resolveAction(
    actionId: string,
    actor: PmocAirQualityActor,
    input: ResolvePmocAirQualityActionDto,
  ): Promise<PmocAirQualityAssessmentReadModel> {
    return this.rls.run(async (tx) => {
      const acao = await tx.pmocAirQualityCorrectiveAction.findFirst({
        where: { id: actionId, organizationId: actor.organizationId },
        select: {
          id: true,
          status: true,
          measurement: {
            select: {
              assessment: {
                select: { id: true, planId: true, collectedAt: true },
              },
            },
          },
        },
      });
      if (!acao)
        throw new EntityNotFoundException(
          'PmocAirQualityCorrectiveAction',
          actionId,
        );
      const origem = acao.measurement.assessment;

      if (input.verificationAssessmentId) {
        const verificacao = await tx.pmocAirQualityAssessment.findFirst({
          where: {
            id: input.verificationAssessmentId,
            organizationId: actor.organizationId,
          },
          select: { planId: true, status: true, collectedAt: true },
        });
        if (
          !verificacao ||
          verificacao.planId !== origem.planId ||
          verificacao.status !== 'RECORDED' ||
          verificacao.collectedAt <= origem.collectedAt
        )
          throw new ValidationException(
            'A comprovação precisa ser uma avaliação registrada do mesmo plano, coletada depois da medição original.',
            undefined,
            'PMOC_AIR_QUALITY_VERIFICATION_INVALID',
          );
      }

      const alterada = await tx.pmocAirQualityCorrectiveAction.updateMany({
        where: { id: actionId, status: 'OPEN' },
        data: {
          status: 'RESOLVED',
          resolution: input.resolution,
          resolvedAt: new Date(),
          resolvedById: actor.actorId,
          verificationAssessmentId: input.verificationAssessmentId ?? null,
        },
      });
      if (alterada.count !== 1)
        throw new ConflictException(
          'Esta ação corretiva já foi encerrada.',
          'PMOC_AIR_QUALITY_ACTION_RESOLVED',
        );
      await this.audit(
        tx,
        origem.planId,
        actor,
        'PMOC_AIR_QUALITY_ACTION_RESOLVED',
        { actionId, status: 'OPEN' },
        {
          actionId,
          status: 'RESOLVED',
          verificationAssessmentId: input.verificationAssessmentId ?? null,
        },
      );
      return this.read(tx, origem.id, actor);
    });
  }

  /**
   * Registra um anexo já gravado no storage, na mesma transação do arquivo.
   * Usado pelo controller de upload (Web).
   */
  async attach(
    assessmentId: string,
    actor: PmocAirQualityActor,
    input: {
      kind: PmocAirQualityAttachmentKind;
      caption?: string;
      store: (
        tx: PrismaTransactionClient,
        businessUnitId: string,
      ) => Promise<{ id: string }>;
    },
  ): Promise<PmocAirQualityAssessmentReadModel> {
    return this.rls.run(async (tx) => {
      const avaliacao = await this.assessment(tx, assessmentId, actor);
      this.assertRecorded(avaliacao.status);
      const arquivo = await input.store(tx, avaliacao.businessUnitId);
      const anexo = await tx.pmocAirQualityAttachment.create({
        data: {
          organizationId: actor.organizationId,
          assessmentId,
          storageFileId: arquivo.id,
          kind: input.kind,
          caption: input.caption || null,
          uploadedById: actor.actorId,
        },
        select: { id: true },
      });
      await this.audit(
        tx,
        avaliacao.planId,
        actor,
        'PMOC_AIR_QUALITY_ATTACHMENT_ADDED',
        {},
        { assessmentId, attachmentId: anexo.id, kind: input.kind },
      );
      return this.read(tx, assessmentId, actor);
    });
  }

  /** O arquivo de um anexo, para a URL assinada — sob a RLS da requisição. */
  attachmentFile(attachmentId: string, actor: PmocAirQualityActor) {
    return this.rls.run(async (tx) => {
      const anexo = await tx.pmocAirQualityAttachment.findFirst({
        where: { id: attachmentId, organizationId: actor.organizationId },
        select: {
          storageFile: {
            select: {
              bucket: true,
              objectKey: true,
              fileName: true,
              mimeType: true,
              status: true,
              deletedAt: true,
            },
          },
        },
      });
      if (!anexo || anexo.storageFile.deletedAt)
        throw new EntityNotFoundException(
          'PmocAirQualityAttachment',
          attachmentId,
        );
      return anexo.storageFile;
    });
  }

  /**
   * `POST /pmoc/air-quality/assessments/:id/report` — o laudo da avaliação.
   *
   * Cria, no estúdio de documentos, um documento do template oficial de
   * qualidade do ar (`QUALIDADE_AR`) já preenchido com a avaliação. Quem
   * assina completa o parecer e emite o PDF por lá.
   *
   * Idempotente: a avaliação guarda o laudo; pedir de novo devolve o mesmo
   * documento. Se ele foi apagado, nasce outro.
   */
  async issueReport(
    assessmentId: string,
    actor: PmocAirQualityActor,
  ): Promise<{ artifactExecutionId: string; created: boolean }> {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:air-quality-report:${assessmentId}`}))`;
      const row = await tx.pmocAirQualityAssessment.findFirst({
        where: { id: assessmentId, organizationId: actor.organizationId },
        include: assessmentInclude,
      });
      if (!row)
        throw new EntityNotFoundException(
          'PmocAirQualityAssessment',
          assessmentId,
        );
      this.assertRecorded(row.status);
      if (
        row.reportArtifactExecution &&
        row.reportArtifactExecution.deletedAt === null
      )
        return {
          artifactExecutionId: row.reportArtifactExecution.id,
          created: false,
        };

      const plan = await tx.pmocPlan.findFirstOrThrow({
        where: { id: row.planId, organizationId: actor.organizationId },
        select: {
          code: true,
          name: true,
          customerId: true,
          technicalResponsibleUserId: true,
          technicalDocumentation: true,
          serviceLocation: true,
          businessUnit: { select: { timezone: true } },
          customer: {
            select: { tradeName: true, legalName: true, documentNumber: true },
          },
        },
      });

      const template = await this.reportTemplate(tx, actor.organizationId);
      const sections = (Array.isArray(template.version.sections)
        ? template.version.sections
        : []) as unknown as ReportTemplateSection[];

      const source = {
        assessment: toAssessmentReadModel(row, today()),
        plan: { code: plan.code, name: plan.name },
        customer: {
          name: plan.customer.tradeName ?? plan.customer.legalName,
          document: plan.customer.documentNumber,
        },
        address: pmocLocationLabel(plan.serviceLocation) ?? null,
        environments: environmentFacts(plan.technicalDocumentation),
        timezone: plan.businessUnit.timezone ?? 'America/Recife',
      };
      const facts = reportFacts(source);
      const responses = reportResponses(source, sections);

      const metadata = {
        ...(template.version.metadata &&
        typeof template.version.metadata === 'object' &&
        !Array.isArray(template.version.metadata)
          ? (template.version.metadata as Record<string, unknown>)
          : {}),
        pmocAirQuality: facts,
      };
      const structureHash = createHash('sha256')
        .update(
          JSON.stringify({
            metadata,
            sections: template.version.sections,
            signatureSlots: template.version.signatureSlots,
            layout: template.version.layout,
          }),
        )
        .digest('hex');
      const snapshot = await tx.artifactSnapshot.create({
        data: {
          organizationId: actor.organizationId,
          templateId: template.id,
          templateVersionId: template.version.id,
          templateVersion: template.version.version,
          templateKey: template.key,
          templateName: template.name,
          artifactType: template.artifactType,
          segment: template.segment,
          metadata: metadata as unknown as Prisma.InputJsonValue,
          sections: template.version.sections ?? [],
          signatureSlots: template.version.signatureSlots ?? [],
          layout: template.version.layout ?? {},
          structureHash,
        },
      });

      /* Um laudo apagado deixa o código ocupado: o próximo ganha sufixo. */
      const base = reportCode(row.id);
      const ocupados = await tx.artifactExecution.count({
        where: {
          organizationId: actor.organizationId,
          code: { startsWith: base },
        },
      });
      const code = ocupados ? `${base}-${ocupados + 1}` : base;

      const execution = await tx.artifactExecution.create({
        data: {
          organizationId: actor.organizationId,
          businessUnitId: row.businessUnitId,
          customerId: plan.customerId,
          templateId: template.id,
          snapshotId: snapshot.id,
          responsibleUserId: plan.technicalResponsibleUserId,
          createdById: actor.actorId,
          code,
          title: reportTitle(source),
          context: {
            sourceType: 'PMOC_AIR_QUALITY_ASSESSMENT',
            sourceEntityId: row.id,
            planId: row.planId,
          },
          responses: {
            create: responses.map((r) => ({
              organizationId: actor.organizationId,
              sectionId: r.sectionId,
              fieldId: r.fieldId,
              value: r.value,
              valueType: r.valueType,
              unit: r.unit,
              notes: r.notes,
              provenance: 'IMPORT',
              answeredById: actor.actorId,
            })),
          },
        },
        select: { id: true },
      });

      await tx.pmocAirQualityAssessment.update({
        where: { id: row.id },
        data: { reportArtifactExecutionId: execution.id },
      });
      await this.audit(
        tx,
        row.planId,
        actor,
        'PMOC_AIR_QUALITY_REPORT_CREATED',
        {},
        {
          assessmentId: row.id,
          artifactExecutionId: execution.id,
          templateKey: template.key,
          templateVersion: template.version.version,
          prefilledFields: responses.length,
        },
      );
      return { artifactExecutionId: execution.id, created: true };
    });
  }

  /**
   * O template de qualidade do ar em uso: o da organização, se ela tiver um
   * ativo, senão o oficial. Sempre a versão corrente.
   */
  private async reportTemplate(
    tx: PrismaTransactionClient,
    organizationId: string,
  ) {
    const candidatos = await tx.artifactTemplate.findMany({
      where: {
        artifactType: 'QUALIDADE_AR',
        status: 'ACTIVE',
        deletedAt: null,
        OR: [
          { organizationId },
          { organizationId: null, visibility: 'GLOBAL' },
        ],
      },
      orderBy: { createdAt: 'asc' },
    });
    const template =
      candidatos.find((t) => t.organizationId === organizationId) ??
      candidatos[0];
    if (!template)
      throw new EntityNotFoundException('ArtifactTemplate', 'QUALIDADE_AR');
    const version = await tx.artifactTemplateVersion.findUnique({
      where: {
        templateId_version: {
          templateId: template.id,
          version: template.currentVersion,
        },
      },
    });
    if (!version)
      throw new EntityNotFoundException('ArtifactTemplate', 'QUALIDADE_AR');
    return { ...template, version };
  }

  /* ---------------------------------------------------------------- */

  private async plan(
    tx: PrismaTransactionClient,
    planId: string,
    actor: PmocAirQualityActor,
  ) {
    const plan = await tx.pmocPlan.findFirst({
      where: {
        id: planId,
        organizationId: actor.organizationId,
        deletedAt: null,
      },
      select: {
        id: true,
        businessUnitId: true,
        technicalResponsibleUserId: true,
        technicalDocumentation: true,
      },
    });
    if (!plan) throw new EntityNotFoundException('PmocPlan', planId);
    return plan;
  }

  private async assessment(
    tx: PrismaTransactionClient,
    id: string,
    actor: PmocAirQualityActor,
  ) {
    const row = await tx.pmocAirQualityAssessment.findFirst({
      where: { id, organizationId: actor.organizationId },
      select: { id: true, planId: true, status: true, businessUnitId: true },
    });
    if (!row) throw new EntityNotFoundException('PmocAirQualityAssessment', id);
    return row;
  }

  private async read(
    tx: PrismaTransactionClient,
    id: string,
    actor: PmocAirQualityActor,
  ) {
    const row = await tx.pmocAirQualityAssessment.findFirstOrThrow({
      where: { id, organizationId: actor.organizationId },
      include: assessmentInclude,
    });
    return toAssessmentReadModel(row, today());
  }

  private assertTechnicalResponsible(
    plan: { technicalResponsibleUserId: string | null },
    actor: PmocAirQualityActor,
  ) {
    if (
      !plan.technicalResponsibleUserId ||
      plan.technicalResponsibleUserId !== actor.actorId
    )
      throw new ForbiddenException(
        'Somente o responsável técnico do plano define limites de qualidade do ar.',
        'PMOC_AIR_QUALITY_LIMIT_FORBIDDEN',
      );
  }

  private assertRecorded(status: string) {
    if (status !== 'RECORDED')
      throw new ConflictException(
        'Esta avaliação foi anulada e não aceita alterações.',
        'PMOC_AIR_QUALITY_ASSESSMENT_VOIDED',
      );
  }

  private limitData(
    limit: PmocAirQualityLimitDto,
    actor: PmocAirQualityActor,
    at: Date,
  ) {
    return {
      limitMin: limit.min ?? null,
      limitMax: limit.max ?? null,
      limitReference: limit.reference,
      limitDefinedById: actor.actorId,
      limitDefinedAt: at,
    };
  }

  private async collectorName(
    tx: PrismaTransactionClient,
    actor: PmocAirQualityActor,
    input: CreatePmocAirQualityAssessmentDto,
  ): Promise<string> {
    if (input.collectorUserId) {
      const membro = await this.assertMember(tx, input.collectorUserId, actor);
      return (
        membro.user.displayName?.trim() ||
        `${membro.user.firstName} ${membro.user.lastName}`.trim()
      );
    }
    if (!input.collectorName?.trim())
      throw new ValidationException(
        'Informe quem fez a coleta.',
        undefined,
        'PMOC_AIR_QUALITY_COLLECTOR_REQUIRED',
      );
    return input.collectorName.trim();
  }

  private async assertMember(
    tx: PrismaTransactionClient,
    userId: string,
    actor: PmocAirQualityActor,
  ) {
    const membro = await tx.organizationMembership.findFirst({
      where: { userId, organizationId: actor.organizationId, status: 'ACTIVE' },
      select: {
        user: {
          select: { displayName: true, firstName: true, lastName: true },
        },
      },
    });
    if (!membro)
      throw new ValidationException(
        'A pessoa indicada não faz parte da organização.',
        { userId },
        'PMOC_AIR_QUALITY_MEMBER_UNKNOWN',
      );
    return membro;
  }

  private audit(
    tx: PrismaTransactionClient,
    planId: string,
    actor: PmocAirQualityActor,
    action: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ) {
    return tx.auditLog.create({
      data: {
        organizationId: actor.organizationId,
        userId: actor.actorId,
        action,
        entityType: 'PMOC_PLAN',
        entityId: planId,
        before: before as Prisma.InputJsonValue,
        after: after as Prisma.InputJsonValue,
      },
    });
  }
}

/** Área e ocupação dos ambientes do plano, para o formulário do laudo. */
function environmentFacts(documentation: unknown): ReportEnvironmentFacts[] {
  if (!documentation || typeof documentation !== 'object') return [];
  const lista = (documentation as { environments?: unknown }).environments;
  if (!Array.isArray(lista)) return [];
  const numero = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  return lista.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const e = item as Record<string, unknown>;
    return typeof e.id === 'string' && typeof e.name === 'string'
      ? [
          {
            id: e.id,
            name: e.name,
            areaM2: numero(e.areaM2),
            fixedOccupants: numero(e.fixedOccupants),
            floatingOccupants: numero(e.floatingOccupants),
          },
        ]
      : [];
  });
}
