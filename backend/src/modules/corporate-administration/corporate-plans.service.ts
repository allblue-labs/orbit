import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Plan } from '@prisma/client';
import { createHash } from 'node:crypto';
import { RlsTransaction } from '../../database';
import type { PrismaTransactionClient } from '../../database/prisma.types';
import { ConflictException } from '../../exceptions';
import { generateUuidV7 } from '../../utils';
import {
  BILLING_PROVIDER,
  type BillingProvider,
} from '../billing/billing.types';
import { BillingNotConfiguredException } from '../billing/billing.errors';
import {
  AllocationResource,
  BillingInterval,
  PlanCapability,
  UsageResource,
} from '../subscription-plans/catalog/plan-catalog.types';
import {
  CommercialPlanService,
  type CommercialData,
} from '../subscription-plans/catalog/commercial-plan.service';
import { routePermissionsFor } from '../subscription-plans/catalog/plan-route-permissions';
import type { CorporateAuditReference } from '../platform-administration/corporate-organization.read-model';
import type { CorporateCall } from './corporate-access.guard';
import type {
  CreatePlanDto,
  PlanPricesDto,
  PlanVersionDto,
  UpdatePlanDto,
} from './corporate-plans.dto';
import { authorizedCorporateReference } from './corporate-request';
import {
  PLANS_ARCHIVE,
  PLANS_MANAGE,
  PLANS_READ,
} from './technical-credential.service';

export type PlanWrite =
  | { operation: 'CREATE'; input: CreatePlanDto }
  | { operation: 'UPDATE'; code: string; input: UpdatePlanDto }
  | {
      operation: 'ACTIVATE' | 'DEACTIVATE' | 'ARCHIVE' | 'DELETE';
      code: string;
      input: PlanVersionDto;
    };
type Operation = PlanWrite['operation'];
type Interval = 'MONTHLY' | 'SEMIANNUAL' | 'ANNUAL';

const grants = {
  CREATE: PLANS_MANAGE,
  UPDATE: PLANS_MANAGE,
  ACTIVATE: PLANS_MANAGE,
  DEACTIVATE: PLANS_MANAGE,
  ARCHIVE: PLANS_ARCHIVE,
  DELETE: PLANS_ARCHIVE,
} as const;
const INTERVALS: Interval[] = [
  BillingInterval.MONTHLY,
  BillingInterval.SEMIANNUAL,
  BillingInterval.ANNUAL,
] as Interval[];
const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');

export type PlanStatus = 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
export type PlanManagementView = ReturnType<CorporatePlansService['view']>;
type Receipt = {
  operationId: string;
  operation: Operation;
  code: string;
  plan: PlanManagementView | null;
  provider: { createdPrices: Interval[]; retired: boolean | null };
};

/**
 * ADM-11 phase 1: the public commercial catalog managed from the Nexus.
 *
 * Writes are idempotent per (principal, operation, key). Provider objects are
 * created before the database write with deterministic identities, so a
 * command repeated after a lost response neither duplicates Stripe objects nor
 * applies twice. Archive and delete stop offering the prices afterwards; the
 * receipt states whether the provider confirmed it.
 */
@Injectable()
export class CorporatePlansService {
  private readonly logger = new Logger(CorporatePlansService.name);

  constructor(
    private readonly rls: RlsTransaction,
    private readonly catalog: CommercialPlanService,
    @Inject(BILLING_PROVIDER) private readonly provider: BillingProvider,
  ) {}

  /** Every public offer, archived ones included, with what the form needs. */
  async management(call: CorporateCall, reference: unknown) {
    const audit = authorizedCorporateReference(
      call,
      reference,
      PLANS_READ,
      false,
    );
    return this.scope(audit, async (tx) => {
      const rows = await tx.plan.findMany({
        where: { commercial: { not: Prisma.DbNull }, catalogTenantId: null },
        orderBy: [
          { archivedAt: { sort: 'asc', nulls: 'first' } },
          { key: 'asc' },
        ],
      });
      const plans = [];
      for (const row of rows)
        plans.push(this.view(row, await this.references(tx, row.key)));
      await this.audit(tx, audit, null, 'READ', 'MANAGEMENT', 'CONFIRMED');
      return {
        plans,
        options: {
          capabilities: Object.values(PlanCapability),
          allocation: Object.values(AllocationResource),
          usage: Object.values(UsageResource),
          intervals: INTERVALS,
        },
        providerMode: this.provider.isEnabled() ? this.provider.mode : null,
      };
    });
  }

  async write(
    call: CorporateCall,
    reference: unknown,
    key: unknown,
    command: PlanWrite,
  ) {
    const audit = authorizedCorporateReference(
      call,
      reference,
      grants[command.operation],
      true,
    );
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{16,120}$/.test(key))
      throw new BadRequestException(
        'Informe uma chave de idempotência válida.',
      );
    const keyHash = hash(key);
    const code =
      command.operation === 'CREATE' ? command.input.code : command.code;
    const fields = {
      reason: command.input.reason,
      code,
      ...('expectedVersion' in command.input
        ? { expectedVersion: command.input.expectedVersion }
        : {}),
    };
    const requestHash = hash(
      JSON.stringify({
        operation: command.operation,
        code,
        input: command.input,
      }),
    );
    const replayOf = (previous: {
      requestHash: string;
      result: Prisma.JsonValue;
    }) => {
      if (previous.requestHash !== requestHash)
        throw new ConflictException(
          'Chave já usada para outro comando.',
          'IDEMPOTENCY_MISMATCH',
        );
      return { ...(previous.result as Receipt), replayed: true };
    };
    const findPrevious = (tx: PrismaTransactionClient) =>
      tx.corporatePlanCommand.findFirst({
        where: {
          technicalPrincipalId: audit.technicalPrincipalId,
          operation: command.operation,
          keyHash,
        },
      });

    await this.scope(audit, (tx) =>
      this.audit(
        tx,
        audit,
        null,
        'ATTEMPT',
        command.operation,
        'STARTED',
        fields,
      ),
    );
    try {
      const previous = await this.scope(audit, findPrevious);
      if (previous) {
        const replay = replayOf(previous);
        await this.scope(audit, (tx) =>
          this.audit(
            tx,
            audit,
            replay.plan?.id ?? null,
            'RESULT',
            command.operation,
            'REPLAYED',
            fields,
            previous.id,
          ),
        );
        return replay;
      }

      const current = await this.scope(audit, (tx) =>
        tx.plan.findUnique({ where: { key: code } }),
      );
      const prepared = await this.prepare(command, current);

      const lock = [
        'corporate-plan',
        audit.technicalPrincipalId,
        command.operation,
        keyHash,
      ].join(':');
      const outcome = await this.scope(audit, async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
        const raced = await findPrevious(tx);
        if (raced) return { receipt: replayOf(raced), retire: null };
        const operationId = generateUuidV7();
        const { row, retire } = await this.apply(tx, command, code, prepared);
        const receipt: Receipt = {
          operationId,
          operation: command.operation,
          code,
          plan: row ? this.view(row, await this.references(tx, code)) : null,
          // Retirement happens after the commit; the stored receipt never claims it.
          provider: { createdPrices: prepared.createdPrices, retired: null },
        };
        await tx.corporatePlanCommand.create({
          data: {
            id: operationId,
            technicalPrincipalId: audit.technicalPrincipalId,
            planCode: code,
            operation: command.operation,
            keyHash,
            requestHash,
            result: receipt,
          },
        });
        await this.audit(
          tx,
          audit,
          row?.id ?? current?.id ?? null,
          'RESULT',
          command.operation,
          'APPLIED',
          fields,
          operationId,
        );
        return { receipt: { ...receipt, replayed: false }, retire };
      });

      if (outcome.retire) {
        // After the commit: the offer is already out of the catalog either way.
        const retired = await this.retire(outcome.retire).then(
          () => true,
          (error: unknown) => {
            this.logger.warn({
              event: 'corporate_plan_retire_pending',
              code,
              reason: (error as Error)?.message,
            });
            return false;
          },
        );
        outcome.receipt.provider.retired = retired;
      }
      return outcome.receipt;
    } catch (error) {
      await this.scope(audit, (tx) =>
        this.audit(
          tx,
          audit,
          null,
          'RESULT',
          command.operation,
          'UNCONFIRMED_OR_REJECTED',
          fields,
        ),
      );
      throw error;
    }
  }

  /** Validation and provider side effects that must happen before the database write. */
  private async prepare(command: PlanWrite, current: Plan | null) {
    const none = {
      offer: null as CommercialData | null,
      createdPrices: [] as Interval[],
    };
    if (command.operation === 'CREATE') {
      if (current)
        throw new ConflictException(
          'Este código já pertence a um plano.',
          'CONFLICT',
        );
      const input = command.input;
      const offer = this.catalog.validateOffer({
        trialDays: input.trialDays,
        ...(input.promotion ? { promotion: input.promotion } : {}),
        prices: this.amounts(input.prices),
        entitlements: input.entitlements,
      });
      return this.withPrices(input.code, input.name, offer);
    }
    const existing = this.requireManaged(current, command.code);
    if (existing.catalogVersion !== command.input.expectedVersion)
      throw new ConflictException(
        'O plano foi alterado. Atualize antes de salvar.',
        'STALE_VERSION',
      );
    if (existing.archivedAt && command.operation !== 'DELETE')
      throw new ConflictException(
        'Planos arquivados não podem ser alterados.',
        'CONFLICT',
      );
    const stored = this.catalog.validateOffer(existing.commercial);
    if (command.operation === 'UPDATE') {
      const input = command.input;
      if (
        input.name === undefined &&
        input.description === undefined &&
        input.trialDays === undefined &&
        input.promotion === undefined &&
        input.prices === undefined &&
        input.entitlements === undefined
      )
        throw new BadRequestException(
          'Informe pelo menos um campo para edição.',
        );
      const promotion =
        input.promotion === undefined
          ? stored.promotion
          : (input.promotion ?? undefined);
      const offer = this.catalog.validateOffer({
        trialDays: input.trialDays ?? stored.trialDays,
        ...(promotion ? { promotion } : {}),
        prices: input.prices
          ? this.amounts(input.prices, stored)
          : stored.prices,
        entitlements: input.entitlements ?? stored.entitlements,
      });
      return this.withPrices(existing.key, input.name ?? existing.name, offer);
    }
    if (command.operation === 'ACTIVATE')
      return this.withPrices(existing.key, existing.name, stored);
    return none;
  }

  /** Keeps the price id of an unchanged amount; any change is a new price. */
  private amounts(prices: PlanPricesDto, stored?: CommercialData) {
    return Object.fromEntries(
      INTERVALS.map((interval) => {
        const input = prices[interval];
        const previous = stored?.prices[interval];
        const keep =
          previous?.stripePriceId && previous.amountMinor === input.amountMinor;
        return [
          interval,
          {
            amountMinor: input.amountMinor,
            ...(input.listAmountMinor === undefined
              ? {}
              : { listAmountMinor: input.listAmountMinor }),
            ...(keep ? { stripePriceId: previous.stripePriceId } : {}),
          },
        ];
      }),
    );
  }

  /**
   * Every interval sold needs a provider price of the current mode. The
   * provider product keeps the name it was created with; renaming the offer
   * does not touch existing prices.
   */
  private async withPrices(code: string, name: string, offer: CommercialData) {
    const missing = INTERVALS.filter(
      (interval) => !offer.prices[interval]?.stripePriceId,
    );
    if (!missing.length) return { offer, createdPrices: [] as Interval[] };
    if (!this.provider.isEnabled() || !this.provider.ensurePlanPrices)
      throw new BillingNotConfiguredException();
    const created = await this.provider.ensurePlanPrices({
      code,
      name,
      prices: missing.map((interval) => ({
        interval,
        amountMinor: offer.prices[interval]!.amountMinor,
      })),
    });
    for (const interval of missing) {
      const id = created[interval];
      if (!id) throw new Error('PLAN_PRICE_NOT_CREATED');
      offer.prices[interval] = {
        ...offer.prices[interval]!,
        stripePriceId: id,
      };
    }
    return { offer, createdPrices: missing };
  }

  private async apply(
    tx: PrismaTransactionClient,
    command: PlanWrite,
    code: string,
    prepared: { offer: CommercialData | null },
  ): Promise<{
    row: Plan | null;
    retire: { code: string; priceIds: string[]; retireProduct: boolean } | null;
  }> {
    if (
      command.operation === 'CREATE' ||
      command.operation === 'UPDATE' ||
      command.operation === 'ACTIVATE' ||
      command.operation === 'DEACTIVATE'
    ) {
      const existing =
        command.operation === 'CREATE'
          ? null
          : this.requireManaged(
              await tx.plan.findUnique({ where: { key: code } }),
              code,
            );
      const offer =
        prepared.offer ?? this.catalog.validateOffer(existing!.commercial);
      const input = command.input as Partial<CreatePlanDto & UpdatePlanDto>;
      const isActive =
        command.operation === 'ACTIVATE'
          ? true
          : command.operation === 'DEACTIVATE'
            ? false
            : command.operation === 'CREATE'
              ? (input.isActive ?? false)
              : existing!.isActive;
      const { plan } = await this.catalog.publishWithin(
        tx,
        code,
        {
          expectedVersion:
            command.operation === 'CREATE' ? 0 : command.input.expectedVersion,
          name: input.name ?? existing?.name ?? code,
          description: input.description ?? existing?.description ?? '',
          isActive,
          permissions: routePermissionsFor(offer.entitlements.capabilities),
          offer,
        },
        offer,
      );
      return { row: plan, retire: null };
    }

    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'plan:' + code},0))::text`;
    const existing = this.requireManaged(
      await tx.plan.findUnique({ where: { key: code } }),
      code,
    );
    if (existing.catalogVersion !== command.input.expectedVersion)
      throw new ConflictException(
        'O plano foi alterado. Atualize antes de salvar.',
        'STALE_VERSION',
      );
    const priceIds = (
      await tx.planStripePrice.findMany({
        where: { planCode: code },
        select: { id: true },
      })
    ).map((price) => price.id);

    if (command.operation === 'ARCHIVE') {
      if (existing.archivedAt)
        throw new ConflictException('O plano já está arquivado.', 'CONFLICT');
      const row = await tx.plan.update({
        where: { key: code },
        data: {
          isActive: false,
          archivedAt: new Date(),
          catalogVersion: { increment: 1 },
        },
      });
      return { row, retire: { code, priceIds, retireProduct: true } };
    }

    // DELETE: only an offer nothing has ever referenced.
    if (await this.references(tx, code))
      throw new ConflictException(
        'Este plano já foi usado por assinaturas, cobranças ou promoções. Arquive-o em vez de excluir.',
        'CONFLICT',
      );
    await tx.planStripePrice.deleteMany({ where: { planCode: code } });
    await tx.plan.delete({ where: { key: code } });
    return { row: null, retire: { code, priceIds, retireProduct: true } };
  }

  private async retire(input: {
    code: string;
    priceIds: string[];
    retireProduct: boolean;
  }) {
    if (!input.priceIds.length && !input.retireProduct) return;
    if (!this.provider.isEnabled() || !this.provider.retirePlanPrices)
      throw new BillingNotConfiguredException();
    await this.provider.retirePlanPrices(input);
  }

  private requireManaged(row: Plan | null, code: string): Plan {
    if (
      !row ||
      !row.commercial ||
      row.catalogTenantId !== null ||
      row.key !== code
    )
      throw new NotFoundException();
    return row;
  }

  private async references(tx: PrismaTransactionClient, code: string) {
    const [row] = await tx.$queryRaw<
      Array<{ count: bigint | null }>
    >`SELECT public.app_plan_reference_count(${code}) AS count`;
    return Number(row?.count ?? 0);
  }

  view(row: Plan, references: number) {
    const offer = this.catalog.validateOffer(row.commercial);
    return {
      id: row.id,
      code: row.key,
      name: row.name,
      description: row.description ?? '',
      status: row.archivedAt
        ? 'ARCHIVED'
        : row.isActive
          ? 'ACTIVE'
          : 'INACTIVE',
      version: row.catalogVersion,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
      trialDays: offer.trialDays,
      promotion: offer.promotion ?? null,
      prices: Object.fromEntries(
        INTERVALS.map((interval) => {
          const price = offer.prices[interval]!;
          return [
            interval,
            {
              amountMinor: price.amountMinor,
              listAmountMinor: price.listAmountMinor ?? null,
              providerPriceId: price.stripePriceId ?? null,
            },
          ];
        }),
      ) as Record<
        Interval,
        {
          amountMinor: number;
          listAmountMinor: number | null;
          providerPriceId: string | null;
        }
      >,
      entitlements: offer.entitlements,
      references,
      canDelete: references === 0,
    };
  }

  private scope<T>(
    audit: CorporateAuditReference,
    work: (tx: PrismaTransactionClient) => Promise<T>,
  ) {
    return this.rls.runAmbient(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.corporate_plan_principal', ${audit.technicalPrincipalId}, true)`;
      return work(tx);
    });
  }

  private audit(
    tx: PrismaTransactionClient,
    audit: CorporateAuditReference,
    id: string | null,
    phase: 'READ' | 'ATTEMPT' | 'RESULT',
    operation: string,
    outcome: string,
    fields: Prisma.InputJsonObject = {},
    operationId?: string,
  ) {
    return tx.auditLog.createMany({
      data: {
        entityType: 'PLAN',
        entityId: id,
        action: 'CORPORATE_PLAN_' + phase,
        requestId: audit.correlationId,
        metadata: {
          ...audit,
          operation,
          outcome,
          ...fields,
          ...(operationId ? { operationId } : {}),
        },
      },
    });
  }
}
