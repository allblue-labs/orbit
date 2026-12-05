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
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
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
