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
  isCurrentReport,
  OPINION_FIELDS,
  REPORT_LOCKED_STATUSES,
  REPORT_SIGNATURE_SLOT_ID,
  REPORT_SIGNATURE_SLOTS,
  reportCode,
  reportFacts,
  reportSections,
  reportResponses,
  reportTitle,
  credentialLine,
  type ReportEnvironmentFacts,
  type ReportTechnicalResponsible,
  type ReportTemplateSection,
} from './pmoc-air-quality-report';
import { pmocLocationLabel } from './pmoc-location';
import {
  credentialTypesFor,
  pmocRecord,
  responsibilityRecordFor,
} from './pmoc-responsibility';
import { OWNER_ROLE_KEY } from '../organizations/team-roles';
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
        canApproveReport: await this.canApproveReport(tx, plan, actor),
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
   * Cria o documento do laudo (`QUALIDADE_AR`) a partir da avaliação: os dados
   * da coleta ficam congelados no snapshot; só o parecer é escrito à mão, e a
   * assinatura é a do RT, na aprovação (`approveReport`).
   *
   * Idempotente: a avaliação guarda o laudo; pedir de novo devolve o mesmo.
   * Com `refresh`, um laudo ainda não aprovado é refeito com a avaliação como
   * está agora — medições, limites e ações corretivas mudam depois da coleta.
   * O anterior é arquivado (não apagado) e o parecer já escrito é levado.
   */
  async issueReport(
    assessmentId: string,
    actor: PmocAirQualityActor,
    options: { refresh?: boolean } = {},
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

      const anterior =
        row.reportArtifactExecution &&
        row.reportArtifactExecution.deletedAt === null
          ? row.reportArtifactExecution
          : null;
      if (anterior && !options.refresh)
        return { artifactExecutionId: anterior.id, created: false };
      if (anterior && REPORT_LOCKED_STATUSES.has(anterior.status))
        throw new ConflictException(
          'Este laudo já foi aprovado pelo responsável técnico e não pode ser refeito.',
          'PMOC_AIR_QUALITY_REPORT_APPROVED',
        );

      const plan = await tx.pmocPlan.findFirstOrThrow({
        where: { id: row.planId, organizationId: actor.organizationId },
        select: {
          code: true,
          name: true,
          customerId: true,
          technicalResponsibleUserId: true,
          responsibilityRecord: true,
          technicalDocumentation: true,
          serviceLocation: true,
          businessUnit: { select: { timezone: true } },
          customer: {
            select: { tradeName: true, legalName: true, documentNumber: true },
          },
        },
      });

      const template = await this.reportTemplate(tx, actor.organizationId);
      const sections = reportSections(
        (Array.isArray(template.version.sections)
          ? template.version.sections
          : []) as unknown as (ReportTemplateSection & {
          fields: ReportTemplateSection['fields'];
        })[],
      );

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
        technicalResponsible: await this.reportTechnicalResponsible(
          tx,
          actor.organizationId,
          plan,
        ),
      };
      const facts = reportFacts(source);
      const responses = reportResponses(source, sections);

      /* O parecer já escrito no laudo anterior vem junto: refazer é atualizar
         os dados da coleta, não recomeçar o texto do RT. */
      if (anterior) {
        const escritos = await tx.artifactExecutionResponse.findMany({
          where: {
            organizationId: actor.organizationId,
            executionId: anterior.id,
            fieldId: { in: [...OPINION_FIELDS] },
          },
          select: {
            sectionId: true,
            fieldId: true,
            value: true,
            valueType: true,
            unit: true,
            notes: true,
          },
        });
        for (const r of escritos) {
          if (!sections.some((s) => s.id === r.sectionId)) continue;
          responses.push({
            sectionId: r.sectionId,
            fieldId: r.fieldId,
            value: r.value as string | number,
            valueType: r.valueType,
            unit: r.unit,
            notes: r.notes,
          });
        }
      }

      const metadata = {
        ...(template.version.metadata &&
        typeof template.version.metadata === 'object' &&
        !Array.isArray(template.version.metadata)
          ? (template.version.metadata as Record<string, unknown>)
          : {}),
        sourceType: 'PMOC_AIR_QUALITY_ASSESSMENT',
        sourceEntityId: row.id,
        pmocAirQuality: facts,
      };
      const structureHash = createHash('sha256')
        .update(
          JSON.stringify({
            metadata,
            sections,
            signatureSlots: REPORT_SIGNATURE_SLOTS,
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
          sections: sections as unknown as Prisma.InputJsonValue,
          signatureSlots: REPORT_SIGNATURE_SLOTS,
          layout: template.version.layout ?? {},
          structureHash,
        },
      });

      /* Um laudo apagado ou refeito deixa o código ocupado: o próximo ganha sufixo. */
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

      if (anterior)
        await tx.artifactExecution.update({
          where: { id: anterior.id },
          data: { status: 'ARCHIVED' },
        });

      await tx.pmocAirQualityAssessment.update({
        where: { id: row.id },
        data: { reportArtifactExecutionId: execution.id },
      });
      await this.audit(
        tx,
        row.planId,
        actor,
        anterior
          ? 'PMOC_AIR_QUALITY_REPORT_REFRESHED'
          : 'PMOC_AIR_QUALITY_REPORT_CREATED',
        anterior ? { artifactExecutionId: anterior.id } : {},
        {
          assessmentId: row.id,
          artifactExecutionId: execution.id,
          templateKey: template.key,
          templateVersion: template.version.version,
          reportVersion: facts.version,
          prefilledFields: responses.length,
        },
      );
      return { artifactExecutionId: execution.id, created: true };
    });
  }

  /**
   * `POST /pmoc/air-quality/assessments/:id/report/approve` — o RT aprova.
   *
   * Mesmo desenho da aprovação técnica do relatório de PMOC: só o RT do plano,
   * com registro profissional ativo e compatível com a ART/TRT do plano, e com
   * assinatura salva em Minha Conta. A assinatura entra no laudo, o laudo fica
   * `APPROVED` e pode ser emitido (renderizado) em PDF.
   */
  async approveReport(
    assessmentId: string,
    actor: PmocAirQualityActor,
  ): Promise<{ artifactExecutionId: string; approvedAt: string }> {
    return this.rls.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:air-quality-report:${assessmentId}`}))`;
      const row = await tx.pmocAirQualityAssessment.findFirst({
        where: { id: assessmentId, organizationId: actor.organizationId },
        select: {
          id: true,
          planId: true,
          status: true,
          businessUnitId: true,
          reportArtifactExecution: {
            select: {
              id: true,
              status: true,
              approvedAt: true,
              deletedAt: true,
              snapshot: {
                select: {
                  structureHash: true,
                  metadata: true,
                  sections: true,
                  signatureSlots: true,
                },
              },
              responses: {
                select: { sectionId: true, fieldId: true, value: true },
              },
            },
          },
        },
      });
      if (!row)
        throw new EntityNotFoundException(
          'PmocAirQualityAssessment',
          assessmentId,
        );
      this.assertRecorded(row.status);
      const laudo =
        row.reportArtifactExecution?.deletedAt === null
          ? row.reportArtifactExecution
          : null;
      if (!laudo)
        throw new ConflictException(
          'Prepare o laudo desta avaliação antes de aprová-lo.',
          'PMOC_AIR_QUALITY_REPORT_MISSING',
        );
      if (REPORT_LOCKED_STATUSES.has(laudo.status) && laudo.approvedAt)
        return {
          artifactExecutionId: laudo.id,
          approvedAt: laudo.approvedAt.toISOString(),
        };
      if (!isCurrentReport(laudo.snapshot.metadata))
        throw new ConflictException(
          'Este laudo foi preparado no modelo anterior. Atualize-o com a avaliação antes de aprovar.',
          'PMOC_AIR_QUALITY_REPORT_OUTDATED',
        );

      const plan = await tx.pmocPlan.findFirstOrThrow({
        where: { id: row.planId, organizationId: actor.organizationId },
        select: {
          technicalResponsibleUserId: true,
          responsibilityRecord: true,
        },
      });
      if (!(await this.canApproveReport(tx, plan, actor)))
        throw new ForbiddenException(
          'Somente o responsável técnico do plano, ou o proprietário com a responsabilidade técnica ativa, aprova o laudo de qualidade do ar.',
          'PMOC_AIR_QUALITY_REPORT_FORBIDDEN',
        );

      /* O que falta preencher: os obrigatórios do formulário, sem a assinatura
         — que é este ato. */
      const respondidos = new Set(
        laudo.responses
          .filter((r) =>
            typeof r.value === 'string'
              ? r.value.trim() !== ''
              : r.value !== null && r.value !== undefined,
          )
          .map((r) => `${r.sectionId}:${r.fieldId}`),
      );
      const faltando = (
        Array.isArray(laudo.snapshot.sections)
          ? (laudo.snapshot.sections as unknown as {
              id: string;
              fields?: {
                id: string;
                label?: string;
                required?: boolean;
                hidden?: boolean;
              }[];
            }[])
          : []
      ).flatMap((section) =>
        (section.fields ?? [])
          .filter(
            (f) =>
              f.required &&
              !f.hidden &&
              !respondidos.has(`${section.id}:${f.id}`),
          )
          .map((f) => f.label ?? f.id),
      );
      if (faltando.length)
        throw new ConflictException(
          `Preencha antes de aprovar: ${faltando.join(', ')}.`,
          'PMOC_AIR_QUALITY_REPORT_INCOMPLETE',
        );

      const record = pmocRecord(plan.responsibilityRecord);
      const credential = await tx.professionalCredential.findFirst({
        where: {
          organizationId: actor.organizationId,
          userId: actor.actorId,
          type: { in: credentialTypesFor(record.type) },
          active: true,
          revokedAt: null,
        },
        orderBy: { createdAt: 'desc' },
        select: {
          type: true,
          registrationNumber: true,
          region: true,
          user: { select: { displayName: true } },
        },
      });
      if (!credential)
        throw new ConflictException(
          'Cadastre um registro profissional ativo e compatível com a ART ou o TRT do plano para aprovar o laudo.',
          'PMOC_REVIEW_CREDENTIAL_REQUIRED',
        );
      const signature = await tx.userSignature.findFirst({
        where: {
          organizationId: actor.organizationId,
          userId: actor.actorId,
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
          'Cadastre uma assinatura ativa em Minha Conta antes de aprovar o laudo.',
          'PMOC_REVIEW_SIGNATURE_REQUIRED',
        );

      const approvedAt = new Date();
      const claimed = await tx.artifactExecution.updateMany({
        where: {
          id: laudo.id,
          organizationId: actor.organizationId,
          status: { in: ['DRAFT', 'IN_PROGRESS', 'PAUSED', 'UNDER_REVIEW'] },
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
          'O laudo foi alterado. Atualize a tela antes de aprovar.',
        );

      const signatureData = {
        purpose: 'PMOC_AIR_QUALITY_REPORT_APPROVAL',
        sourceSnapshotHash: laudo.snapshot.structureHash,
        userSignatureId: signature.id,
        version: signature.version,
        sha256: signature.sha256,
      };
      const signed = {
        userId: actor.actorId,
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
          'Conferi as medições, os limites e as ações corretivas desta avaliação e aprovo este laudo de qualidade do ar.',
      };
      await tx.artifactExecutionSignature.upsert({
        where: {
          executionId_slotId: {
            executionId: laudo.id,
            slotId: REPORT_SIGNATURE_SLOT_ID,
          },
        },
        update: signed,
        create: {
          ...signed,
          organizationId: actor.organizationId,
          executionId: laudo.id,
          slotId: REPORT_SIGNATURE_SLOT_ID,
          signerRole: 'TECHNICAL_RESPONSIBLE',
        },
      });
      await this.audit(
        tx,
        row.planId,
        actor,
        'PMOC_AIR_QUALITY_REPORT_APPROVED',
        {},
        {
          assessmentId: row.id,
          artifactExecutionId: laudo.id,
          sourceSnapshotHash: laudo.snapshot.structureHash,
          approvedAt: approvedAt.toISOString(),
        },
      );
      return {
        artifactExecutionId: laudo.id,
        approvedAt: approvedAt.toISOString(),
      };
    });
  }

  /**
   * `GET /pmoc/air-quality/assessments/:id/report` — o laudo como o app o
   * mostra: etapa, parecer, se quem pede aprova e o PDF emitido.
   *
   * O painel lê o mesmo pelas rotas genéricas de documento; o aplicativo não
   * as tem (são do painel, de qualquer documento da empresa), e por isso o
   * laudo ganha as suas, presas à avaliação.
   */
  async reportState(assessmentId: string, actor: PmocAirQualityActor) {
    return this.rls.run(async (tx) => {
      const row = await tx.pmocAirQualityAssessment.findFirst({
        where: { id: assessmentId, organizationId: actor.organizationId },
        select: {
          plan: { select: { technicalResponsibleUserId: true } },
          reportArtifactExecution: {
            select: {
              id: true,
              code: true,
              title: true,
              status: true,
              renderStatus: true,
              renderError: true,
              approvedAt: true,
              deletedAt: true,
              snapshot: { select: { metadata: true } },
              responses: {
                where: { fieldId: { in: [...OPINION_FIELDS] } },
                select: { fieldId: true, value: true },
              },
              manifests: {
                where: {
                  isActive: true,
                  status: 'ISSUED',
                  format: 'PDF',
                  deletedAt: null,
                },
                orderBy: { revision: 'desc' },
                take: 1,
                select: { id: true },
              },
            },
          },
        },
      });
      if (!row)
        throw new EntityNotFoundException(
          'PmocAirQualityAssessment',
          assessmentId,
        );
      const laudo =
        row.reportArtifactExecution?.deletedAt === null
          ? row.reportArtifactExecution
          : null;
      const texto = (campo: string) => {
        const valor = laudo?.responses.find((r) => r.fieldId === campo)?.value;
        return typeof valor === 'string' ? valor : '';
      };
      return {
        canApprove: await this.canApproveReport(tx, row.plan, actor),
        report: laudo
          ? {
              artifactExecutionId: laudo.id,
              code: laudo.code,
              title: laudo.title,
              status: laudo.status,
              renderStatus: laudo.renderStatus,
              renderError: laudo.renderError,
              approvedAt: laudo.approvedAt?.toISOString() ?? null,
              outdated: !isCurrentReport(laudo.snapshot.metadata),
              opinion: texto('parecer'),
              recommendations: texto('recomendacoes'),
              manifestId: laudo.manifests[0]?.id ?? null,
            }
          : null,
      };
    });
  }

  /**
   * `PUT /pmoc/air-quality/assessments/:id/report/opinion` — o parecer e as
   * recomendações do laudo, antes da aprovação. Depois dela o laudo não muda.
   */
  async saveReportOpinion(
    assessmentId: string,
    actor: PmocAirQualityActor,
    input: { opinion: string; recommendations?: string | null },
  ): Promise<void> {
    await this.rls.run(async (tx) => {
      const row = await tx.pmocAirQualityAssessment.findFirst({
        where: { id: assessmentId, organizationId: actor.organizationId },
        select: {
          status: true,
          reportArtifactExecution: {
            select: {
              id: true,
              status: true,
              deletedAt: true,
              snapshot: { select: { sections: true, metadata: true } },
            },
          },
        },
      });
      if (!row)
        throw new EntityNotFoundException(
          'PmocAirQualityAssessment',
          assessmentId,
        );
      this.assertRecorded(row.status);
      const laudo =
        row.reportArtifactExecution?.deletedAt === null
          ? row.reportArtifactExecution
          : null;
      if (!laudo)
        throw new ConflictException(
          'Prepare o laudo desta avaliação antes de escrever o parecer.',
          'PMOC_AIR_QUALITY_REPORT_MISSING',
        );
      if (REPORT_LOCKED_STATUSES.has(laudo.status))
        throw new ConflictException(
          'Este laudo já foi aprovado pelo responsável técnico e não pode ser refeito.',
          'PMOC_AIR_QUALITY_REPORT_APPROVED',
        );
      if (!isCurrentReport(laudo.snapshot.metadata))
        throw new ConflictException(
          'Este laudo foi preparado no modelo anterior. Atualize-o com a avaliação antes de aprovar.',
          'PMOC_AIR_QUALITY_REPORT_OUTDATED',
        );
      const secoes = Array.isArray(laudo.snapshot.sections)
        ? (laudo.snapshot.sections as unknown as {
            id: string;
            fields?: { id: string; type?: string }[];
          }[])
        : [];
      const campoDe = (campo: string) => {
        for (const secao of secoes) {
          const achado = (secao.fields ?? []).find((f) => f.id === campo);
          if (achado)
            return { sectionId: secao.id, type: achado.type ?? 'LONG_TEXT' };
        }
        return undefined;
      };
      const valores: [string, string][] = [
        ['parecer', input.opinion.trim()],
        ['recomendacoes', (input.recommendations ?? '').trim()],
      ];
      for (const [campo, valor] of valores) {
        const alvo = campoDe(campo);
        if (!alvo) continue;
        const { sectionId } = alvo;
        const chave = {
          executionId_sectionId_fieldId: {
            executionId: laudo.id,
            sectionId,
            fieldId: campo,
          },
        };
        if (!valor) {
          await tx.artifactExecutionResponse.deleteMany({
            where: { executionId: laudo.id, sectionId, fieldId: campo },
          });
          continue;
        }
        await tx.artifactExecutionResponse.upsert({
          where: chave,
          create: {
            organizationId: actor.organizationId,
            executionId: laudo.id,
            sectionId,
            fieldId: campo,
            value: valor,
            valueType: alvo.type,
            provenance: 'USER',
            answeredById: actor.actorId,
          },
          update: {
            value: valor,
            answeredById: actor.actorId,
            answeredAt: new Date(),
          },
        });
      }
    });
  }

  /** O laudo aprovado, para o pedido do PDF: id da execução. */
  async approvedReportId(
    assessmentId: string,
    actor: PmocAirQualityActor,
  ): Promise<string> {
    const row = await this.rls.run((tx) =>
      tx.pmocAirQualityAssessment.findFirst({
        where: { id: assessmentId, organizationId: actor.organizationId },
        select: {
          reportArtifactExecution: {
            select: { id: true, status: true, deletedAt: true },
          },
        },
      }),
    );
    if (!row)
      throw new EntityNotFoundException(
        'PmocAirQualityAssessment',
        assessmentId,
      );
    const laudo = row.reportArtifactExecution;
    if (!laudo || laudo.deletedAt || !REPORT_LOCKED_STATUSES.has(laudo.status))
      throw new ConflictException(
        'O PDF é emitido depois da aprovação do responsável técnico.',
        'PMOC_AIR_QUALITY_REPORT_NOT_APPROVED',
      );
    return laudo.id;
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

  /**
   * Quem aprova (assina) o laudo: o RT do plano, ou o proprietário que também
   * é responsável técnico — perfil profissional ativo com a responsabilidade
   * ligada. A assinatura e o registro que entram no laudo são de quem aprova.
   */
  private async canApproveReport(
    tx: PrismaTransactionClient,
    plan: { technicalResponsibleUserId: string | null },
    actor: PmocAirQualityActor,
  ): Promise<boolean> {
    if (plan.technicalResponsibleUserId === actor.actorId) return true;
    const membership = await tx.organizationMembership.findFirst({
      where: {
        organizationId: actor.organizationId,
        userId: actor.actorId,
        status: 'ACTIVE',
        deletedAt: null,
      },
      select: { role: { select: { key: true } } },
    });
    if (membership?.role.key !== OWNER_ROLE_KEY) return false;
    const profile = await tx.professionalProfile.findUnique({
      where: {
        organizationId_userId: {
          organizationId: actor.organizationId,
          userId: actor.actorId,
        },
      },
      select: { active: true, technicalResponsibleEnabled: true },
    });
    return Boolean(profile?.active && profile.technicalResponsibleEnabled);
  }

  /**
   * O RT do plano como o laudo o apresenta: nome, registro de conselho
   * compatível com a ART/TRT do plano (o mais recente ativo) e o documento
   * de responsabilidade — só o que foi registrado para este RT.
   */
  private async reportTechnicalResponsible(
    tx: PrismaTransactionClient,
    organizationId: string,
    plan: {
      technicalResponsibleUserId: string | null;
      responsibilityRecord: Prisma.JsonValue;
    },
  ): Promise<ReportTechnicalResponsible | null> {
    const userId = plan.technicalResponsibleUserId;
    if (!userId) return null;
    const record = responsibilityRecordFor(plan.responsibilityRecord, userId);
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { displayName: true },
    });
    if (!user) return null;
    const credential = await tx.professionalCredential.findFirst({
      where: {
        organizationId,
        userId,
        type: { in: credentialTypesFor(record?.type) },
        active: true,
        revokedAt: null,
        profile: { active: true },
      },
      orderBy: { createdAt: 'desc' },
      select: { type: true, region: true, registrationNumber: true },
    });
    return {
      name: user.displayName,
      credential: credential ? credentialLine(credential) : null,
      responsibilityRecord: record
        ? { type: record.type, number: record.number }
        : null,
    };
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
