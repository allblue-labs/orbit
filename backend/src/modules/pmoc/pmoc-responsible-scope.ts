/**
 * O Responsável Técnico enxerga só os PMOCs que são dele.
 *
 * O papel de acesso "Responsável técnico" tem `pmoc.read`/`pmoc.manage` para
 * revisar, aprovar e emitir — mas a carteira dele responde pelos planos em que
 * ele é o RT, não pela organização inteira. As listas (planos, próximos
 * vencimentos, conformidade) filtram por `technical_responsible_user_id`; as
 * rotas de um plano — e de tudo o que pende dele: avaliação de qualidade do
 * ar, medição, ação corretiva, anexo, execução de equipamento, frequência —
 * passam por este interceptor, que responde 404 para plano de outro RT, como
 * para um plano que não existe.
 *
 * O dono da organização nunca é restringido, mesmo com o papel.
 */
import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';

import { RlsTransaction } from '../../database';
import { EntityNotFoundException } from '../../exceptions';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import { TECHNICAL_RESPONSIBLE_ROLE_KEY } from '../organizations/team-roles';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';

export function isResponsibleScoped(
  identity: IdentityRequest['identity'],
): boolean {
  return Boolean(
    identity &&
    !identity.isOrganizationOwner &&
    identity.roles.includes(TECHNICAL_RESPONSIBLE_ROLE_KEY),
  );
}

type Params = Record<string, string | undefined>;

@Injectable()
export class PmocResponsibleScopeInterceptor implements NestInterceptor {
  constructor(private readonly rls: RlsTransaction) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<IdentityRequest>();
    const identity = request.identity;
    if (!identity?.organizationId || !isResponsibleScoped(identity))
      return next.handle();

    const params = (request.params ?? {}) as Params;
    const path = String(
      (request.route as { path?: string } | undefined)?.path ?? '',
    );
    const organizationId = identity.organizationId;
    const allowed = await this.rls.run(async (tx) => {
      const planId = await planOf(tx, organizationId, params, path);
      if (planId === undefined) return true;
      if (planId === null) return false;
      const plan = await tx.pmocPlan.findFirst({
        where: { id: planId, organizationId },
        select: { technicalResponsibleUserId: true },
      });
      return plan?.technicalResponsibleUserId === identity.id;
    });
    if (!allowed)
      throw new EntityNotFoundException(
        'PmocPlan',
        params.planId ?? params.id ?? '',
      );
    return next.handle();
  }
}

/**
 * O plano de que a rota trata: `undefined` quando ela não pende de um plano
 * (listas, unidades, opções), `null` quando o recurso não existe.
 */
async function planOf(
  tx: PrismaTransactionClient,
  organizationId: string,
  params: Params,
  path: string,
): Promise<string | null | undefined> {
  const where = { organizationId };
  if (params.planId) return params.planId;
  if (params.id && /\/plans\/:id(\/|$)/.test(path)) return params.id;
  if (params.assessmentId) {
    const row = await tx.pmocAirQualityAssessment.findFirst({
      where: { ...where, id: params.assessmentId },
      select: { planId: true },
    });
    return row?.planId ?? null;
  }
  if (params.measurementId) {
    const row = await tx.pmocAirQualityMeasurement.findFirst({
      where: { ...where, id: params.measurementId },
      select: { assessment: { select: { planId: true } } },
    });
    return row?.assessment.planId ?? null;
  }
  if (params.actionId) {
    const row = await tx.pmocAirQualityCorrectiveAction.findFirst({
      where: { ...where, id: params.actionId },
      select: {
        measurement: { select: { assessment: { select: { planId: true } } } },
      },
    });
    return row?.measurement.assessment.planId ?? null;
  }
  if (params.attachmentId) {
    const row = await tx.pmocAirQualityAttachment.findFirst({
      where: { ...where, id: params.attachmentId },
      select: { assessment: { select: { planId: true } } },
    });
    return row?.assessment.planId ?? null;
  }
  if (params.ruleId) {
    const row = await tx.pmocActivityFrequency.findFirst({
      where: { ...where, id: params.ruleId },
      select: { planId: true },
    });
    return row?.planId ?? null;
  }
  if (params.executionId && /equipment-executions\/:executionId/.test(path)) {
    const row = await tx.pmocEquipmentExecution.findFirst({
      where: { ...where, id: params.executionId },
      select: { planId: true },
    });
    return row?.planId ?? null;
  }
  return undefined;
}
