import { Injectable } from '@nestjs/common';
import { ForbiddenException } from '../../exceptions';
import { SubscriptionPlanService } from '../subscription-plans/subscription-plan.service';
import { ConnectProfileRepository } from './connect-profile.repository';

export type ConnectIneligibleReason =
  | 'SUBSCRIPTION_INACTIVE'
  | 'PLAN_EXCLUDES_CONNECT'
  | 'ORGANIZATION_SUSPENDED'
  | 'ORGANIZATION_CLOSED'
  | 'UNIT_INACTIVE';

export interface ConnectEligibility {
  eligible: boolean;
  reasons: ConnectIneligibleReason[];
  planKey: string | null;
  subscriptionStatus: string | null;
  /** Até quando a resposta vale sem revalidar (null = inelegível). */
  validUntil: Date | null;
}

/** Teto de validade de uma elegibilidade confirmada, mesmo sem fronteira. */
export const ELIGIBILITY_MAX_TTL_MS = 6 * 60 * 60 * 1000;
export const CONNECT_ROUTE_CAPABILITY = 'connect.profile.manage';

/**
 * Elegibilidade comercial do Connect, derivada do billing existente.
 *
 * Elegível ⇔ a assinatura concede acesso hoje (mesma regra de
 * `SubscriptionPlanService.grantsAccess`: trial vigente, ativa, ou em
 * cobrança/carência) ∧ o plano contratado inclui a rota do Connect ∧ a
 * organização não está suspensa, excluída ou em expurgo ∧ a unidade está
 * ativa. Nenhuma regra de trial ou de cobrança própria.
 */
@Injectable()
export class ConnectEligibilityService {
  constructor(
    private readonly plans: SubscriptionPlanService,
    private readonly repository: ConnectProfileRepository,
  ) {}

  async evaluate(
    organizationId: string,
    businessUnitId: string,
    now = new Date(),
  ): Promise<ConnectEligibility> {
    const reasons: ConnectIneligibleReason[] = [];
    const { entitlements, nextBoundaryAt } =
      await this.plans.entitlementsWithBoundary(organizationId);
    if (!this.plans.grantsAccess(entitlements))
      reasons.push('SUBSCRIPTION_INACTIVE');
    const capabilities = new Set(entitlements.capabilities);
    if (!capabilities.has('*') && !capabilities.has(CONNECT_ROUTE_CAPABILITY))
      reasons.push('PLAN_EXCLUDES_CONNECT');

    const { organization, unit } = await this.repository.transaction(
      async (tx) => ({
        organization: await this.repository.organization(tx, organizationId),
        unit: (
          await this.repository.units(tx, organizationId, [businessUnitId])
        )[0],
      }),
    );
    if (
      !organization ||
      organization.deletedAt ||
      organization.dataPurgeStartedAt
    )
      reasons.push('ORGANIZATION_CLOSED');
    else if (organization.status === 'SUSPENDED')
      reasons.push('ORGANIZATION_SUSPENDED');
    if (!unit || unit.status !== 'ACTIVE') reasons.push('UNIT_INACTIVE');

    const eligible = reasons.length === 0;
    const ceiling = now.getTime() + ELIGIBILITY_MAX_TTL_MS;
    return {
      eligible,
      reasons,
      planKey: entitlements.planKey,
      subscriptionStatus: entitlements.subscriptionStatus,
      validUntil: eligible
        ? new Date(
            nextBoundaryAt
              ? Math.min(nextBoundaryAt.getTime(), ceiling)
              : ceiling,
          )
        : null,
    };
  }

  /**
   * Contrato de revalidação para os fluxos seguintes (CN-03+): antes de
   * aceitar uma solicitação ou contratação para um perfil, confirme que ele
   * continua publicado, elegível e visível — ao vivo, no banco.
   */
  async assertDiscoverable(profileId: string): Promise<void> {
    if (!(await this.repository.discoverable(profileId)))
      throw new ForbiddenException(
        'Este perfil não está disponível no Orbit Connect.',
        'CONNECT_PROFILE_UNAVAILABLE',
      );
  }
}
