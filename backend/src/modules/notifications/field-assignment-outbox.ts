import { Injectable } from '@nestjs/common';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import { generateUuidV7 } from '../../utils';
import { BackgroundJobQueue } from '../jobs/background-job.queue';
import { JOB_QUEUES, scopeFor } from '../jobs/background-job.types';
import { assignmentAuthorizationRequired } from '../operations/recurring-authorization';
import type { WorkNoticeChange } from './work-notice';

const assignmentFields = {
  id: true,
  organizationId: true,
  businessUnitId: true,
  updatedAt: true,
  authorizedAt: true,
  status: true,
  deletedAt: true,
  responsibleFieldTechnicianId: true,
} as const;

type OutboxRow = {
  id: string;
  organizationId: string;
  businessUnitId: string;
  updatedAt: Date;
};

/** Assignment and notification intent commit together. The recipient worker
 * materializes its private inbox, then rechecks eligibility before delivery.
 *
 * `change` diz ao técnico **o que** aconteceu com o trabalho dele: atribuído,
 * alterado, cancelado ou retirado. Todos usam o tipo `WORK_ASSIGNED` — é a
 * preferência "trabalho atribuído" que o técnico liga ou desliga no app. */
@Injectable()
export class FieldAssignmentOutbox {
  constructor(private readonly jobs: BackgroundJobQueue) {}

  private async enqueue(
    tx: PrismaTransactionClient,
    row: OutboxRow,
    workItemId: string,
    recipients: readonly (string | null | undefined)[],
    change: WorkNoticeChange = 'ASSIGNED',
  ) {
    for (const recipient of new Set(
      recipients.filter((id): id is string => !!id),
    )) {
      const factId = `${workItemId}:${row.updatedAt.toISOString()}`;
      await this.jobs.enqueue(
        {
          queue: JOB_QUEUES.mobileNotification,
          jobKey:
            change === 'ASSIGNED'
              ? `WORK_ASSIGNED:${factId}:${recipient}`
              : `WORK_${change}:${factId}:${recipient}`,
          organizationId: row.organizationId,
          actorUserId: recipient,
          correlationId: generateUuidV7(),
          payload: {
            type: 'WORK_ASSIGNED',
            factId,
            resourceId: row.id,
            workItemId,
            ...(change === 'ASSIGNED' ? {} : { change }),
          },
          ...scopeFor(row.businessUnitId, [row.businessUnitId]),
        },
        tx,
      );
    }
  }

  /**
   * O trabalho saiu das mãos de quem o tinha: cancelado, removido ou passado
   * a outra pessoa.
   *
   * Só avisa quem **via** o trabalho: com a autorização exigida e ainda não
   * dada, o atendimento nunca apareceu para o técnico, e avisar que ele foi
   * cancelado seria a primeira notícia de algo que ele não conhecia.
   */
  async withdrawn(
    tx: PrismaTransactionClient,
    row: OutboxRow & { authorizedAt: Date | null },
    workItemId: string,
    recipients: readonly (string | null | undefined)[],
    change: Extract<WorkNoticeChange, 'CANCELLED' | 'UNASSIGNED'>,
  ) {
    if (
      !row.authorizedAt &&
      (await assignmentAuthorizationRequired(tx, row.organizationId))
    )
      return;
    await this.enqueue(tx, row, workItemId, recipients, change);
  }

  /** Avisa quem segue com o trabalho de que ele mudou. A elegibilidade é
   * reconferida no envio: cancelado ou reatribuído antes disso, não sai. */
  async updated(
    tx: PrismaTransactionClient,
    row: OutboxRow,
    workItemId: string,
    recipients: readonly (string | null | undefined)[],
  ) {
    await this.enqueue(tx, row, workItemId, recipients, 'UPDATED');
  }

  async operation(tx: PrismaTransactionClient, id: string) {
    const row = await tx.operation.findUnique({
      where: { id },
      select: {
        ...assignmentFields,
        auxiliaryTechnicians: {
          where: { removedAt: null },
          select: { userId: true },
        },
      },
    });
    if (
      !row ||
      row.deletedAt ||
      ['CANCELLED', 'COMPLETED'].includes(row.status)
    )
      return;
    if (
      !row.authorizedAt &&
      (await assignmentAuthorizationRequired(tx, row.organizationId))
    )
      return;
    await this.enqueue(tx, row, `SERVICE_OPERATION:${id}`, [
      row.responsibleFieldTechnicianId,
      ...row.auxiliaryTechnicians.map((x) => x.userId),
    ]);
  }

  async rvt(
    tx: PrismaTransactionClient,
    id: string,
    change: Extract<WorkNoticeChange, 'ASSIGNED' | 'UPDATED'> = 'ASSIGNED',
  ) {
    const row = await tx.rvtOccurrence.findUnique({
      where: { id },
      select: assignmentFields,
    });
    if (
      !row ||
      row.deletedAt ||
      !['SCHEDULED', 'IN_PROGRESS'].includes(row.status)
    )
      return;
    if (
      !row.authorizedAt &&
      (await assignmentAuthorizationRequired(tx, row.organizationId))
    )
      return;
    await this.enqueue(
      tx,
      row,
      `RVT:${id}`,
      [row.responsibleFieldTechnicianId],
      change,
    );
  }

  /** A visita técnica deixou de ser de quem a tinha. */
  async rvtWithdrawn(
    tx: PrismaTransactionClient,
    id: string,
    recipients: readonly (string | null | undefined)[],
    change: Extract<WorkNoticeChange, 'CANCELLED' | 'UNASSIGNED'>,
    authorizedAt?: Date | null,
  ) {
    const row = await tx.rvtOccurrence.findUnique({
      where: { id },
      select: assignmentFields,
    });
    if (!row) return;
    await this.withdrawn(
      tx,
      // A visita cancelada perde o carimbo; vale o que havia antes.
      { ...row, authorizedAt: authorizedAt ?? row.authorizedAt },
      `RVT:${id}`,
      recipients,
      change,
    );
  }

  async pmoc(
    tx: PrismaTransactionClient,
    id: string,
    change?: {
      assetId: string;
      recipients: readonly string[];
      kind?: Extract<WorkNoticeChange, 'ASSIGNED' | 'UPDATED'>;
    },
  ) {
    const row = await tx.pmocExecution.findUnique({
      where: { id },
      select: {
        id: true,
        organizationId: true,
        updatedAt: true,
        authorizedAt: true,
        status: true,
        plan: {
          select: {
            businessUnitId: true,
            deletedAt: true,
            status: true,
            technicianUserId: true,
            schedulingPaused: true,
            coverages: {
              where: { deletedAt: null },
              select: { assetId: true },
            },
          },
        },
        equipmentSchedules: {
          select: {
            coverage: { select: { assetId: true } },
            responsibleFieldTechnicianId: true,
            auxiliaryTechnicianIds: true,
            cancelledAt: true,
          },
        },
        equipmentExecutions: {
          select: {
            assetId: true,
            status: true,
            responsibleFieldTechnicianId: true,
            operation: {
              select: {
                auxiliaryTechnicians: {
                  where: { removedAt: null },
                  select: { userId: true },
                },
              },
            },
          },
        },
      },
    });
    if (
      !row ||
      ['CANCELLED', 'COMPLETED'].includes(row.status) ||
      row.plan.deletedAt ||
      row.plan.status !== 'ACTIVE'
    )
      return;
    if (
      !row.authorizedAt &&
      (await assignmentAuthorizationRequired(tx, row.organizationId))
    )
      return;
    const schedules = new Map(
      row.equipmentSchedules.map((x) => [x.coverage.assetId, x]),
    );
    const executions = new Map(
      row.equipmentExecutions.map((x) => [x.assetId, x]),
    );
    for (const coverage of row.plan.coverages) {
      if (change && change.assetId !== coverage.assetId) continue;
      const schedule = schedules.get(coverage.assetId);
      const execution = executions.get(coverage.assetId);
      if (row.plan.schedulingPaused && !schedule && !execution) continue;
      if (
        schedule?.cancelledAt ||
        (execution && ['CANCELLED', 'COMPLETED'].includes(execution.status))
      )
        continue;
      const recipients = execution
        ? [
            execution.responsibleFieldTechnicianId,
            ...(execution.operation?.auxiliaryTechnicians ?? []).map(
              (x) => x.userId,
            ),
          ]
        : schedule
          ? [
              schedule.responsibleFieldTechnicianId,
              ...schedule.auxiliaryTechnicianIds,
            ]
          : [row.plan.technicianUserId];
      await this.enqueue(
        tx,
        { ...row, businessUnitId: row.plan.businessUnitId },
        `PMOC:${id}:${coverage.assetId}`,
        change
          ? recipients.filter((id) => id && change.recipients.includes(id))
          : recipients,
        change?.kind ?? 'ASSIGNED',
      );
    }
  }

  /** O equipamento do ciclo saiu das mãos de quem o tinha. */
  async pmocWithdrawn(
    tx: PrismaTransactionClient,
    cycleId: string,
    assetId: string,
    recipients: readonly (string | null | undefined)[],
    change: Extract<WorkNoticeChange, 'CANCELLED' | 'UNASSIGNED'>,
  ) {
    const row = await tx.pmocExecution.findUnique({
      where: { id: cycleId },
      select: {
        id: true,
        organizationId: true,
        updatedAt: true,
        authorizedAt: true,
        plan: { select: { businessUnitId: true } },
      },
    });
    if (!row) return;
    await this.withdrawn(
      tx,
      { ...row, businessUnitId: row.plan.businessUnitId },
      `PMOC:${cycleId}:${assetId}`,
      recipients,
      change,
    );
  }

  /**
   * Quem está com cada equipamento dos ciclos abertos de um plano — lido
   * **antes** de cancelar o plano, para avisar quem perde o trabalho.
   */
  async pmocPlanRecipients(tx: PrismaTransactionClient, planId: string) {
    const cycles = await tx.pmocExecution.findMany({
      where: { planId, status: { notIn: ['CANCELLED', 'COMPLETED'] } },
      select: {
        id: true,
        plan: {
          select: {
            technicianUserId: true,
            coverages: {
              where: { deletedAt: null },
              select: { assetId: true },
            },
          },
        },
        equipmentSchedules: {
          select: {
            coverage: { select: { assetId: true } },
            responsibleFieldTechnicianId: true,
            auxiliaryTechnicianIds: true,
            cancelledAt: true,
          },
        },
        equipmentExecutions: {
          select: {
            assetId: true,
            status: true,
            responsibleFieldTechnicianId: true,
            operation: {
              select: {
                auxiliaryTechnicians: {
                  where: { removedAt: null },
                  select: { userId: true },
                },
              },
            },
          },
        },
      },
    });
    const result: { cycleId: string; assetId: string; recipients: string[] }[] =
      [];
    for (const cycle of cycles) {
      for (const coverage of cycle.plan.coverages) {
        const schedule = cycle.equipmentSchedules.find(
          (x) => x.coverage.assetId === coverage.assetId,
        );
        const execution = cycle.equipmentExecutions.find(
          (x) => x.assetId === coverage.assetId,
        );
        if (
          schedule?.cancelledAt ||
          (execution && ['CANCELLED', 'COMPLETED'].includes(execution.status))
        )
          continue;
        const recipients = execution
          ? [
              execution.responsibleFieldTechnicianId,
              ...(execution.operation?.auxiliaryTechnicians ?? []).map(
                (x) => x.userId,
              ),
            ]
          : schedule
            ? [
                schedule.responsibleFieldTechnicianId,
                ...schedule.auxiliaryTechnicianIds,
              ]
            : [cycle.plan.technicianUserId];
        result.push({
          cycleId: cycle.id,
          assetId: coverage.assetId,
          recipients: recipients.filter((x): x is string => !!x),
        });
      }
    }
    return result;
  }
}
