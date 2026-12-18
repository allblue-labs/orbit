import { Injectable, HttpStatus } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  BaseException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  ValidationException,
} from '../../exceptions';
import { isUuidV7 } from '../../utils/uuid-v7';
import { VerifiedPlatformAuthority } from '../../common/verified-platform-authority';
import { RlsTransaction, type PrismaTransactionClient } from '../../database';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';
import { SubscriptionService } from '../subscription-plans/subscriptions/subscription.service';
import { EntitlementService } from '../subscription-plans/entitlements/entitlement.service';
import { PlanCapability } from '../subscription-plans/catalog/plan-catalog.types';

export function eligible(
  status: string,
  start: Date | null,
  end: Date | null,
  capability: boolean,
  now: Date,
) {
  if (status === 'ACTIVE') return capability;
  return status === 'TRIALING' && !!start && !!end && start <= now && now < end;
}
type Work<T> = (tx: PrismaTransactionClient, actor: string) => Promise<T>;

@Injectable()
export class ToolkitAccess {
  constructor(
    private readonly rls: RlsTransaction,
    private readonly subscriptions: SubscriptionService,
    private readonly rights: EntitlementService,
  ) {}
  async eligibleMember(
    tx: PrismaTransactionClient,
    org: string,
    actor: string,
  ) {
    const member = await tx.organizationMembership.findFirst({
      where: {
        organizationId: org,
        userId: actor,
        status: 'ACTIVE',
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!member) return false;
    const now = new Date();
    const subscription = await this.subscriptions.currentOrNull(org, now, tx);
    if (!subscription) return false;
    const effective = await this.rights.resolve(org, false);
    return (
      effective.source === 'SUBSCRIPTION' &&
      effective.accessGranted &&
      eligible(
        subscription.effectiveStatus,
        subscription.trialStartsAt,
        subscription.trialEndsAt,
        effective.capabilities.has(PlanCapability.TOOLKIT),
        now,
      )
    );
  }
  run<T>(
    req: IdentityRequest,
    editor: boolean,
    work: Work<T>,
    preflight = false,
  ): Promise<T> {
    if (
      process.env.ORBIT_TOOLKIT_ENABLED !== 'true' ||
      (editor && process.env.ORBIT_TOOLKIT_EDITOR_ENABLED !== 'true')
    )
      throw new BaseException(
        { message: 'TK_DISABLED', code: 'TK_DISABLED' },
        HttpStatus.NOT_FOUND,
      );
    const identity = req.identity;
    const org = identity?.organizationId;
    if (
      req.actorType !== 'INTERNAL_USER' ||
      !identity ||
      !org ||
      org !== req.organizationId ||
      identity.id !== req.user?.id ||
      (editor &&
        !VerifiedPlatformAuthority.hasRole(
          identity.platformAuthority,
          identity.id,
          'PLATFORM_ADMIN',
        ))
    )
      throw new ForbiddenException('TK_ACCESS_DENIED', 'TK_ACCESS_DENIED');
    return this.rls.runAmbient(async (tx) => {
      if (editor)
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(7010173)`;
      const check = () => this.eligibleMember(tx, org, identity.id);
      const authorize = async () => {
        const allowed = await check().catch(() => {
          throw new ServiceUnavailableException(
            'TK_ELIGIBILITY_UNAVAILABLE',
            'TK_ELIGIBILITY_UNAVAILABLE',
          );
        });
        if (!allowed)
          throw new ForbiddenException('TK_NOT_ELIGIBLE', 'TK_NOT_ELIGIBLE');
      };
      await authorize();
      if (editor)
        await tx.$queryRaw`SELECT set_config('app.tk_editor','yes',true)`;
      else await tx.$queryRaw`SELECT set_config('app.tk_reader',${org},true)`;
      if (preflight || !editor || req.method === 'GET')
        return work(tx, identity.id);
      const key = req.header('idempotency-key');
      if (!key || !isUuidV7(key))
        throw new ValidationException(
          'Idempotency-Key UUIDv7 obrigatório',
          undefined,
          'TK_COMMAND_KEY',
        );
      const scope = { organizationId: org, actorId: identity.id, key };
      const fingerprint = createHash('sha256')
        .update(JSON.stringify([req.path, req.body]))
        .digest('hex');
      const prior = await tx.tkCommand.findUnique({
        where: { organizationId_actorId_key: scope },
      });
      if (prior) {
        if (prior.fingerprint !== fingerprint)
          throw new ConflictException(
            'Chave reutilizada com outro comando',
            'TK_COMMAND_CONFLICT',
          );
        return prior.result as T;
      }
      try {
        const result = await work(tx, identity.id);
        await authorize();
        await tx.tkCommand.create({
          data: {
            ...scope,
            fingerprint,
            result: result as Prisma.InputJsonValue,
          },
        });
        return result;
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          ['P2002', 'P2003'].includes(error.code)
        )
          throw new ConflictException(
            'Registro duplicado ou referência inválida',
            'TK_REFERENCE_CONFLICT',
          );
        throw error;
      }
    });
  }
}
