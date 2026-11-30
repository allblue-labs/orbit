import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { RequestContext, RequestContextStorage } from '../../context';
import { RlsTransaction } from '../../database';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import { BaseException, ConflictException } from '../../exceptions';
import { generateUuidV7 } from '../../utils';
import { BillingService } from '../billing/billing.service';
import { CommercialPlanService } from '../subscription-plans/catalog/commercial-plan.service';
import { addMonths } from '../subscription-plans/entitlements/anchored-period';
import { SubscriptionService } from '../subscription-plans/subscriptions/subscription.service';
import { snapshotOf } from '../subscription-plans/subscriptions/subscription.snapshot';
import { SubscriptionStatus } from '../subscription-plans/subscriptions/subscription.types';
import type { CorporateAuditReference } from '../platform-administration/corporate-organization.read-model';
import type { CorporateCall } from './corporate-access.guard';
import type {
  CheckoutLinkDto,
  GrantAccessDto,
} from './corporate-subscription-access.dto';
import { authorizedCorporateReference } from './corporate-request';
import {
  SUBSCRIPTIONS_CHECKOUT_LINK,
  SUBSCRIPTIONS_GRANT_ACCESS,
  SUBSCRIPTIONS_READ,
} from './technical-credential.service';

type Operation = 'GRANT_ACCESS' | 'CHECKOUT_LINK';
const DAY_MS = 24 * 60 * 60_000;
const MAX_MONTHS = 36;
/** A granted period replaces only a subscription nobody is paying for through the provider. */
const GRANTABLE: readonly string[] = [
  SubscriptionStatus.PENDING_PAYMENT,
  SubscriptionStatus.TRIALING,
  SubscriptionStatus.EXPIRED,
  SubscriptionStatus.CANCELED,
];
const TERMINAL: readonly string[] = [
  SubscriptionStatus.EXPIRED,
  SubscriptionStatus.CANCELED,
];

const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');

type GrantView = {
  id: string;
  kind: string;
  planCode: string;
  billingInterval: string;
  catalogVersion: number;
  durationUnit: string;
  duration: number;
  startsAt: string;
  endsAt: string;
  reason: string;
  createdAt: string;
};

/**
 * ADM-11 phase 2: a corporate administrator assigns a subscription to an
 * organization, either as a courtesy/manually paid access period (no payment
 * provider, ends on its own) or as a Stripe Checkout link sent to the customer.
 *
 * Each command is idempotent per (organization, technical principal,
 * operation, key); a resend with the original key returns the stored receipt.
 */
@Injectable()
export class CorporateSubscriptionAccessService {
  constructor(
    private readonly rls: RlsTransaction,
    private readonly catalog: CommercialPlanService,
    private readonly subscriptions: SubscriptionService,
    private readonly billing: BillingService,
    private readonly contexts: RequestContextStorage,
  ) {}

  access(call: CorporateCall, reference: unknown, organizationId: string) {
    const audit = authorizedCorporateReference(
      call,
      reference,
      SUBSCRIPTIONS_READ,
      false,
    );
    return this.scoped(audit, organizationId, async (tx) => {
      const current = await this.subscriptions.currentOrNull(
        organizationId,
        new Date(),
        tx,
      );
      const grants = await tx.subscriptionAccessGrant.findMany({
        where: { organizationId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 25,
      });
      await this.audit(
        tx,
        audit,
        organizationId,
        'READ',
        'ACCESS',
        'CONFIRMED',
      );
      const currentGrant = current?.accessGrantId
        ? grants.find((grant) => grant.id === current.accessGrantId)
        : undefined;
      return {
        organizationId,
        subscriptionId: current?.id ?? null,
        subscriptionVersion: current?.version ?? null,
        effectiveStatus: current?.effectiveStatus ?? null,
        current: currentGrant ? this.view(currentGrant) : null,
        history: grants.map((grant) => this.view(grant)),
      };
    });
  }

  grant(
    call: CorporateCall,
    reference: unknown,
    organizationId: string,
    key: unknown,
    input: GrantAccessDto,
  ) {
    if (input.durationUnit === 'MONTHS' && input.duration > MAX_MONTHS)
      throw new BadRequestException('Informe até 36 meses.');
    return this.command(
      call,
      reference,
      organizationId,
      'GRANT_ACCESS',
      key,
      input,
      async (tx, audit, id) => {
        const current = await this.lockCurrent(tx, organizationId, input);
        if (current.providerSubscriptionId)
          throw new ConflictException(
            'A assinatura é gerida pelo provedor de pagamento.',
            'BILLING_COMMAND_NOT_ALLOWED',
          );
        if (current.accessGrantId && current.effectiveStatus === 'ACTIVE')
          throw new ConflictException(
            'A organização já tem um período de acesso vigente.',
            'BILLING_COMMAND_NOT_ALLOWED',
          );
        if (!GRANTABLE.includes(current.effectiveStatus))
          throw new ConflictException(
            'O estado da assinatura não permite atribuir um período de acesso.',
            'SUBSCRIPTION_INVALID_TRANSITION',
          );
        await this.assertNoCheckout(tx, organizationId);
        const offer = await this.offer(tx, organizationId, input);
        const startsAt = new Date();
        const endsAt =
          input.durationUnit === 'DAYS'
            ? new Date(startsAt.getTime() + input.duration * DAY_MS)
            : addMonths(startsAt, input.duration);

        let target: { id: string; version: number } = current;
        if (TERMINAL.includes(current.effectiveStatus)) {
          // Ended contracts stay in history: the new period is a new subscription.
          const ended = await this.updateIfVersion(
            tx,
            current.id,
            current.version,
            {
              status: current.effectiveStatus,
              endedAt: startsAt,
            },
          );
          if (!ended) throw this.stale();
          target = await this.subscriptions.create(
            {
              organizationId,
              planCode: input.planCode,
              billingInterval: input.billingInterval,
              access: { kind: 'PAYMENT_REQUIRED' },
            },
            tx,
          );
        }
        const grantId = generateUuidV7();
        const grant = await tx.subscriptionAccessGrant.create({
          data: {
            id: grantId,
            organizationId,
            subscriptionId: target.id,
            kind: input.kind,
            planCode: offer.code,
            billingInterval: input.billingInterval,
            catalogVersion: offer.version,
            durationUnit: input.durationUnit,
            duration: input.duration,
            startsAt,
            endsAt,
            reason: input.reason,
            technicalPrincipalId: audit.technicalPrincipalId,
          },
        });
        const updated = await this.updateIfVersion(
          tx,
          target.id,
          target.version,
          {
            planCode: offer.code,
            catalogVersion: offer.version,
            entitlementsSnapshot: snapshotOf(
              offer,
            ) as unknown as Prisma.InputJsonValue,
            billingInterval: input.billingInterval,
            status: SubscriptionStatus.ACTIVE,
            billingAnchorAt: startsAt,
            currentPeriodStart: startsAt,
            currentPeriodEnd: endsAt,
            cancelAtPeriodEnd: false,
            canceledAt: null,
            dataRetentionEndsAt: null,
            graceStartsAt: null,
            graceEndsAt: null,
            pendingPlanCode: null,
            pendingBillingInterval: null,
            pendingCatalogVersion: null,
            pendingEntitlementsSnapshot: Prisma.DbNull,
            pendingEffectiveAt: null,
            limitsChangedAt: null,
            previousEntitlementsSnapshot: Prisma.DbNull,
            accessGrantId: grantId,
          },
        );
        if (!updated) throw this.stale();
        return {
          id,
          organizationId,
          operation: 'GRANT_ACCESS' as const,
          subscriptionId: updated.id,
          subscriptionVersion: updated.version,
          previousStatus: current.effectiveStatus,
          grant: this.view(grant),
        };
      },
    );
  }

  checkoutLink(
    call: CorporateCall,
    reference: unknown,
    organizationId: string,
    key: unknown,
    input: CheckoutLinkDto,
  ) {
    return this.command(
      call,
      reference,
      organizationId,
      'CHECKOUT_LINK',
      key,
      input,
      async (tx) => {
        const current = await this.lockCurrent(tx, organizationId, input);
        if (current.providerSubscriptionId)
          throw new ConflictException(
            'A assinatura já é gerida pelo provedor de pagamento.',
            'BILLING_COMMAND_NOT_ALLOWED',
          );
        if (current.accessGrantId && current.effectiveStatus === 'ACTIVE')
          throw new ConflictException(
            'A organização tem um período de acesso vigente.',
            'BILLING_COMMAND_NOT_ALLOWED',
          );
        await this.offer(tx, organizationId, input);
        return current;
      },
      // The provider call runs outside the database transaction.
      async (current, id) => {
        // The customer checkout flow runs under the tenant's RLS context: a fresh
        // SYSTEM context for this organization only, as billing reconciliation does.
        const session = await this.asTenant(organizationId, () =>
          this.billing.createCheckoutSession({
            organizationId,
            planCode: input.planCode,
            expectedCatalogVersion: input.expectedCatalogVersion,
            billingInterval: input.billingInterval,
            ...(input.promotionCode
              ? { promotionCode: input.promotionCode }
              : {}),
            changePlan:
              current.planCode !== input.planCode ||
              current.billingInterval !== input.billingInterval,
            acknowledgeTrialEnd: true,
          }),
        );
        return {
          id,
          organizationId,
          operation: 'CHECKOUT_LINK' as const,
          subscriptionId: session.subscriptionId,
          planCode: input.planCode,
          billingInterval: input.billingInterval,
          promotionCode: input.promotionCode?.toUpperCase() ?? null,
          checkoutUrl: session.url,
          expiresAt: session.expiresAt?.toISOString() ?? null,
        };
      },
    );
  }

  /**
   * ATTEMPT audit → replay check and validation under the tenant lock →
   * (optional provider call outside the transaction) → stored receipt.
   */
  private async command<C, R extends { id: string }>(
    call: CorporateCall,
    reference: unknown,
    organizationId: string,
    operation: Operation,
    key: unknown,
    input: GrantAccessDto | CheckoutLinkDto,
    within: (
      tx: PrismaTransactionClient,
      audit: CorporateAuditReference,
      id: string,
    ) => Promise<C>,
    outside?: (prepared: C, id: string) => Promise<R>,
  ): Promise<R & { createdAt: string; replayed: boolean }> {
    const audit = authorizedCorporateReference(
      call,
      reference,
      operation === 'GRANT_ACCESS'
        ? SUBSCRIPTIONS_GRANT_ACCESS
        : SUBSCRIPTIONS_CHECKOUT_LINK,
      true,
    );
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{16,120}$/.test(key))
      throw new BadRequestException(
        'Informe uma chave de idempotência válida.',
      );
    const normalized = {
      ...input,
      expectedSubscriptionId: input.expectedSubscriptionId.toLowerCase(),
      ...('promotionCode' in input && input.promotionCode
        ? { promotionCode: input.promotionCode.toUpperCase() }
        : {}),
    };
    const keyHash = digest(key);
    const requestHash = digest(
      JSON.stringify(
        Object.entries(normalized).sort(([a], [b]) => a.localeCompare(b)),
      ),
    );
    const details = {
      reason: input.reason,
      subscriptionId: normalized.expectedSubscriptionId,
      planCode: input.planCode,
    };
    const principal = audit.technicalPrincipalId;
    const replay = async (tx: PrismaTransactionClient) => {
      const previous = await tx.corporateSubscriptionAccessCommand.findFirst({
        where: {
          organizationId,
          technicalPrincipalId: principal,
          operation,
          keyHash,
        },
      });
      if (!previous) return null;
      if (previous.requestHash !== requestHash)
        throw new ConflictException(
          'Chave já usada para outro comando.',
          'IDEMPOTENCY_MISMATCH',
        );
      await this.audit(
        tx,
        audit,
        organizationId,
        'RESULT',
        operation,
        'REPLAYED',
        details,
        previous.id,
      );
      return {
        ...(previous.result as R),
        createdAt: previous.createdAt.toISOString(),
        replayed: true,
      };
    };
    const store = async (tx: PrismaTransactionClient, receipt: R) => {
      const row = await tx.corporateSubscriptionAccessCommand.create({
        data: {
          id: receipt.id,
          organizationId,
          technicalPrincipalId: principal,
          operation,
          keyHash,
          requestHash,
          result: receipt,
        },
        select: { createdAt: true },
      });
      await this.audit(
        tx,
        audit,
        organizationId,
        'RESULT',
        operation,
        'APPLIED',
        details,
        receipt.id,
      );
      return {
        ...receipt,
        createdAt: row.createdAt.toISOString(),
        replayed: false,
      };
    };
    const lock = (tx: PrismaTransactionClient) =>
      tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(
        ${['corporate-subscription-access', organizationId, principal, operation, keyHash].join(':')}, 0))::text`;

    await this.scoped(audit, organizationId, (tx) =>
      this.audit(
        tx,
        audit,
        organizationId,
        'ATTEMPT',
        operation,
        'STARTED',
        details,
      ),
    );
    try {
      const id = generateUuidV7();
      const first = await this.scoped(audit, organizationId, async (tx) => {
        await lock(tx);
        const previous = await replay(tx);
        if (previous) return { previous };
        const prepared = await within(tx, audit, id);
        if (outside) return { prepared };
        return { stored: await store(tx, prepared as unknown as R) };
      });
      if ('previous' in first && first.previous) return first.previous;
      if ('stored' in first && first.stored) return first.stored;
      const receipt = await outside!((first as { prepared: C }).prepared, id);
      return await this.scoped(audit, organizationId, async (tx) => {
        await lock(tx);
        // A concurrent resend with the same key may have stored the receipt first.
        return (await replay(tx)) ?? store(tx, receipt);
      });
    } catch (error) {
      const busy =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034';
      const failure = busy ? this.billingBusy() : error;
      const outcome =
        failure instanceof HttpException && failure.getStatus() < 500
          ? 'REJECTED'
          : 'UNCONFIRMED';
      await this.scoped(audit, organizationId, (tx) =>
        this.audit(tx, audit, organizationId, 'RESULT', operation, outcome, {
          ...details,
          code:
            failure instanceof BaseException ? failure.code : 'REQUEST_FAILED',
        }),
      ).catch(() => undefined);
      throw failure;
    }
  }

  /**
   * Optimistic write, with the same side effects as the subscription
   * repository: an ACTIVE subscription clears pending data retention of the
   * tenant's older contracts and reopens a tenant whose data was purged.
   */
  private async updateIfVersion(
    tx: PrismaTransactionClient,
    id: string,
    version: number,
    data: Prisma.OrganizationSubscriptionUncheckedUpdateManyInput,
  ) {
    const { count } = await tx.organizationSubscription.updateMany({
      where: { id, version },
      data: { ...data, version: { increment: 1 } },
    });
    if (count === 0) return null;
    const updated = await tx.organizationSubscription.findUniqueOrThrow({
      where: { id },
    });
    if (data.status === SubscriptionStatus.ACTIVE) {
      await tx.organizationSubscription.updateMany({
        where: {
          organizationId: updated.organizationId,
          id: { not: id },
          dataRetentionEndsAt: { not: null },
        },
        data: { dataRetentionEndsAt: null },
      });
      await tx.organization.updateMany({
        where: { id: updated.organizationId, dataPurgedAt: { not: null } },
        data: { dataPurgeStartedAt: null, dataPurgedAt: null },
      });
    }
    return updated;
  }

  /** Same serialization as the corporate commercial commands and the customer billing flow. */
  private async lockCurrent(
    tx: PrismaTransactionClient,
    organizationId: string,
    input: { expectedSubscriptionId: string; expectedVersion: number },
  ) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0))::text`;
    const organization = await tx.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { dataPurgeStartedAt: true, dataPurgedAt: true },
    });
    if (!organization) throw new NotFoundException();
    if (organization.dataPurgeStartedAt && !organization.dataPurgedAt)
      throw new ConflictException(
        'Os dados da organização estão sendo removidos.',
      );
    const [row] = await tx.$queryRaw<{ version: number }[]>`
      SELECT version FROM organization_subscriptions
      WHERE id = ${input.expectedSubscriptionId.toLowerCase()}::uuid
        AND organization_id = ${organizationId}::uuid AND ended_at IS NULL
      FOR UPDATE SKIP LOCKED`;
    if (!row) {
      const locked = await tx.organizationSubscription.findFirst({
        where: {
          id: input.expectedSubscriptionId.toLowerCase(),
          organizationId,
          version: input.expectedVersion,
          endedAt: null,
        },
        select: { id: true },
      });
      if (locked) throw this.billingBusy();
    }
    if (row?.version !== input.expectedVersion) throw this.stale();
    const current = await this.subscriptions.currentOrNull(
      organizationId,
      new Date(),
      tx,
    );
    if (!current || current.id !== input.expectedSubscriptionId.toLowerCase())
      throw this.stale();
    return current;
  }

  private async offer(
    tx: PrismaTransactionClient,
    organizationId: string,
    input: { planCode: string; expectedCatalogVersion: number },
  ) {
    // Match the catalog publication lock so the offer checked here stays current.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'plan:' + input.planCode}, 0))::text`;
    const offer = await this.catalog.selectable(
      input.planCode,
      organizationId,
      tx,
    );
    if (offer.version !== input.expectedCatalogVersion)
      throw new ConflictException(
        'O plano foi alterado. Atualize antes de continuar.',
        'STALE_VERSION',
      );
    return offer;
  }

  private async assertNoCheckout(
    tx: PrismaTransactionClient,
    organizationId: string,
  ) {
    const open = await tx.billingCheckoutAttempt.findFirst({
      where: { organizationId, status: { in: ['CREATING', 'OPEN'] } },
      select: { id: true },
    });
    if (open)
      throw new ConflictException(
        'Existe uma contratação em andamento.',
        'BILLING_COMMAND_NOT_ALLOWED',
      );
  }

  private view(grant: {
    id: string;
    kind: string;
    planCode: string;
    billingInterval: string;
    catalogVersion: number;
    durationUnit: string;
    duration: number;
    startsAt: Date;
    endsAt: Date;
    reason: string;
    createdAt: Date;
  }): GrantView {
    return {
      id: grant.id,
      kind: grant.kind,
      planCode: grant.planCode,
      billingInterval: grant.billingInterval,
      catalogVersion: grant.catalogVersion,
      durationUnit: grant.durationUnit,
      duration: grant.duration,
      startsAt: grant.startsAt.toISOString(),
      endsAt: grant.endsAt.toISOString(),
      reason: grant.reason,
      createdAt: grant.createdAt.toISOString(),
    };
  }

  private asTenant<T>(
    organizationId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    return this.contexts.run(
      new RequestContext({
        requestId: randomUUID(),
        actorType: 'SYSTEM',
        userId: null,
        organizationId: organizationId as never,
        businessUnitId: null,
        businessUnitIds: [],
        roles: [],
        permissions: [],
        ip: null,
        userAgent: null,
        locale: 'pt-BR',
      }),
      work,
    );
  }

  private stale() {
    return new ConflictException(
      'Versão da assinatura desatualizada.',
      'STALE_VERSION',
    );
  }

  private billingBusy() {
    return new BaseException(
      { code: 'BILLING_BUSY', message: 'A assinatura está sendo processada.' },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  private async scoped<T>(
    audit: CorporateAuditReference,
    organizationId: string,
    work: (tx: PrismaTransactionClient) => Promise<T>,
  ): Promise<T> {
    const result = await this.rls.runAmbient(async (tx) => {
      await tx.$queryRaw`SELECT
        set_config('app.organization_id', ${organizationId}, true),
        set_config('app.corporate_commercial_principal', ${audit.technicalPrincipalId}, true)`;
      const organization = await tx.organization.findFirst({
        where: { id: organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!organization) return null;
      return { data: await work(tx) };
    });
    if (!result) throw new NotFoundException();
    return result.data;
  }

  private audit(
    tx: PrismaTransactionClient,
    audit: CorporateAuditReference,
    organizationId: string,
    phase: 'READ' | 'ATTEMPT' | 'RESULT',
    operation: string,
    result: string,
    detail: Prisma.InputJsonObject = {},
    id?: string,
  ) {
    return tx.auditLog.createMany({
      data: {
        organizationId,
        entityId: id ?? organizationId,
        action: 'CORPORATE_COMMERCIAL_' + phase,
        entityType: 'CORPORATE_COMMERCIAL',
        requestId: audit.correlationId,
        metadata: { ...audit, operation, result, ...detail },
      },
    });
  }
}
