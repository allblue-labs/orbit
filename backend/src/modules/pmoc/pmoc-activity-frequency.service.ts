/**
 * Periodicidade por atividade e por equipamento do PMOC.
 *
 * Só o responsável técnico atual do plano define, sempre com fundamento
 * técnico. Definir é revogar a vigente (se houver) e gravar outra, na mesma
 * transação: a tabela é o histórico, e a trilha vai para o `AuditLog` do
 * plano. A decisão de cada atendimento é tomada quando ele começa
 * (`PmocService.attendanceProcedure`) e fica congelada nele.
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
import { activityKey, planActivities } from './pmoc-activity-frequency';
import type { DefinePmocActivityFrequencyDto } from './pmoc-activity-frequency.dto';
import type {
  PmocActivityFrequencyOverviewReadModel,
  PmocActivityFrequencyRuleReadModel,
  PmocActivityPersonReadModel,
} from './pmoc-activity-frequency.read-models';

export interface PmocActivityActor {
  organizationId: string;
  actorId: string;
}

const person = {
  select: { id: true, displayName: true, firstName: true, lastName: true },
} as const;

const ruleInclude = {
  definedBy: person,
  revokedBy: person,
  coverage: { select: { asset: { select: { id: true, name: true } } } },
} satisfies Prisma.PmocActivityFrequencyInclude;

type RuleRow = Prisma.PmocActivityFrequencyGetPayload<{
  include: typeof ruleInclude;
}>;

function personOf(
  row: {
    id: string;
    displayName: string;
    firstName: string;
    lastName: string;
  } | null,
): PmocActivityPersonReadModel | null {
  if (!row) return null;
  const name =
    row.displayName?.trim() ||
    [row.firstName, row.lastName].filter(Boolean).join(' ').trim();
  return { id: row.id, name };
}

function ruleOf(row: RuleRow): PmocActivityFrequencyRuleReadModel {
  return {
    id: row.id,
    coverageId: row.coverageId,
    asset: row.coverage?.asset ?? null,
    group: row.groupName,
    label: row.activityLabel,
    everyCycles: row.everyCycles,
    technicalBasis: row.technicalBasis,
    definedBy: personOf(row.definedBy),
    definedAt: row.createdAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    revokedBy: personOf(row.revokedBy),
  };
}

@Injectable()
export class PmocActivityFrequencyService {
  constructor(private readonly rls: RlsTransaction) {}

  /** `GET /pmoc/plans/:planId/activity-frequencies`. */
  overview(
    planId: string,
    actor: PmocActivityActor,
  ): Promise<PmocActivityFrequencyOverviewReadModel> {
    return this.rls.run((tx) => this.read(tx, planId, actor));
  }

  /** `PUT /pmoc/plans/:planId/activity-frequencies`. */
  define(
    planId: string,
    actor: PmocActivityActor,
    input: DefinePmocActivityFrequencyDto,
  ): Promise<PmocActivityFrequencyOverviewReadModel> {
    return this.rls.run(async (tx) => {
      const plan = await this.plan(tx, planId, actor);
      this.assertTechnicalResponsible(plan, actor);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pmoc:activity-frequency:${planId}`}))`;

      const chave = activityKey(input.group, input.label);
      const atividade = planActivities(plan.procedure, plan.units).find(
        (a) => a.key === chave,
      );
      if (!atividade)
        throw new ValidationException(
          'Esta atividade não está no roteiro atual do plano.',
          { group: input.group, label: input.label },
          'PMOC_ACTIVITY_UNKNOWN',
        );
      const coverageId = input.coverageId ?? null;
      if (coverageId) {
        const cobertura = await tx.pmocEquipmentCoverage.findFirst({
          where: {
            id: coverageId,
            planId,
            organizationId: actor.organizationId,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (!cobertura)
          throw new ValidationException(
            'O equipamento informado não está coberto por este plano.',
            { coverageId },
            'PMOC_ACTIVITY_COVERAGE_UNKNOWN',
          );
      }

      const vigente = await tx.pmocActivityFrequency.findFirst({
        where: {
          planId,
          organizationId: actor.organizationId,
          coverageId,
          activityKey: chave,
          revokedAt: null,
        },
        select: { id: true, everyCycles: true, technicalBasis: true },
      });
      const agora = new Date();
      if (vigente)
        await tx.pmocActivityFrequency.update({
          where: { id: vigente.id },
          data: { revokedAt: agora, revokedById: actor.actorId },
        });
      const criada = await tx.pmocActivityFrequency.create({
        data: {
          organizationId: actor.organizationId,
          businessUnitId: plan.businessUnitId,
          planId,
          coverageId,
          groupName: atividade.group,
          activityLabel: atividade.label,
          activityKey: chave,
          everyCycles: input.everyCycles,
          technicalBasis: input.technicalBasis,
          definedById: actor.actorId,
        },
        select: { id: true },
      });
      await this.audit(
        tx,
        planId,
        actor,
        'PMOC_ACTIVITY_FREQUENCY_DEFINED',
        vigente
          ? {
              ruleId: vigente.id,
              everyCycles: vigente.everyCycles,
              technicalBasis: vigente.technicalBasis,
            }
          : {},
        {
          ruleId: criada.id,
          coverageId,
          group: atividade.group,
          label: atividade.label,
          everyCycles: input.everyCycles,
          technicalBasis: input.technicalBasis,
        },
      );
      return this.read(tx, planId, actor);
    });
  }

  /** `POST /pmoc/activity-frequencies/:id/revoke` — volta ao padrão. */
  revoke(
    ruleId: string,
    actor: PmocActivityActor,
  ): Promise<PmocActivityFrequencyOverviewReadModel> {
    return this.rls.run(async (tx) => {
      const regra = await tx.pmocActivityFrequency.findFirst({
        where: { id: ruleId, organizationId: actor.organizationId },
        select: {
          id: true,
          planId: true,
          coverageId: true,
          groupName: true,
          activityLabel: true,
          everyCycles: true,
          revokedAt: true,
        },
      });
      if (!regra)
        throw new EntityNotFoundException('PmocActivityFrequency', ruleId);
      const plan = await this.plan(tx, regra.planId, actor);
      this.assertTechnicalResponsible(plan, actor);
      const alterada = await tx.pmocActivityFrequency.updateMany({
        where: { id: ruleId, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: actor.actorId },
      });
      if (alterada.count !== 1)
        throw new ConflictException(
          'Esta periodicidade já foi revogada.',
          'PMOC_ACTIVITY_FREQUENCY_REVOKED',
        );
      await this.audit(
        tx,
        regra.planId,
        actor,
        'PMOC_ACTIVITY_FREQUENCY_REVOKED',
        {
          ruleId,
          coverageId: regra.coverageId,
          group: regra.groupName,
          label: regra.activityLabel,
          everyCycles: regra.everyCycles,
        },
        { ruleId, revoked: true },
      );
      return this.read(tx, regra.planId, actor);
    });
  }

  /* ---------------------------------------------------------------- */

  private async read(
    tx: PrismaTransactionClient,
    planId: string,
    actor: PmocActivityActor,
  ): Promise<PmocActivityFrequencyOverviewReadModel> {
    const plan = await this.plan(tx, planId, actor);
    const linhas = await tx.pmocActivityFrequency.findMany({
      where: { planId, organizationId: actor.organizationId },
      include: ruleInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    const coverages = await tx.pmocEquipmentCoverage.findMany({
      where: { planId, organizationId: actor.organizationId, deletedAt: null },
      select: { id: true, asset: { select: { id: true, name: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const vigentes = linhas.filter((l) => !l.revokedAt);
    const atividades = planActivities(plan.procedure, plan.units);
    const chaves = new Set(atividades.map((a) => a.key));
    return {
      planId,
      planFrequency: {
        amount: plan.frequencyAmount,
        unit: plan.frequencyUnit,
      },
      technicalResponsibleUserId: plan.technicalResponsibleUserId,
      canDefine: plan.technicalResponsibleUserId === actor.actorId,
      activities: atividades.map((a) => {
        const padrao = vigentes.find(
          (l) => l.activityKey === a.key && l.coverageId === null,
        );
        return {
          key: a.key,
          group: a.group,
          label: a.label,
          rule: padrao ? ruleOf(padrao) : null,
          equipmentRules: vigentes
            .filter((l) => l.activityKey === a.key && l.coverageId !== null)
            .map(ruleOf),
        };
      }),
      coverages: coverages.map((c) => ({ coverageId: c.id, asset: c.asset })),
      orphanRules: vigentes
        .filter((l) => !chaves.has(l.activityKey))
        .map(ruleOf),
      history: linhas.map(ruleOf),
    };
  }

  private async plan(
    tx: PrismaTransactionClient,
    planId: string,
    actor: PmocActivityActor,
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
        frequencyAmount: true,
        frequencyUnit: true,
        procedure: true,
        units: {
          select: {
            unit: {
              select: {
                name: true,
                checklistTemplate: { select: { items: true } },
              },
            },
          },
        },
      },
    });
    if (!plan) throw new EntityNotFoundException('PmocPlan', planId);
    return plan;
  }

  private assertTechnicalResponsible(
    plan: { technicalResponsibleUserId: string | null },
    actor: PmocActivityActor,
  ): void {
    if (plan.technicalResponsibleUserId !== actor.actorId)
      throw new ForbiddenException(
        'Somente o responsável técnico do PMOC pode definir a periodicidade das atividades.',
        'PMOC_ACTIVITY_FREQUENCY_FORBIDDEN',
      );
  }

  private audit(
    tx: PrismaTransactionClient,
    planId: string,
    actor: PmocActivityActor,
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
