import { BadRequestException } from '@nestjs/common';
import {
  AllocationResource,
  UsageResource,
} from '../subscription-plans/catalog/plan-catalog.types';
import type {
  UsageMonth,
  UsageOrganizationRow,
} from './corporate-usage.queries';

/** A partir daqui o recurso entra na lista de atenção (perto do limite). */
export const ATTENTION_RATIO = 0.8;
export const MAX_SUMMARY_MONTHS = 12;

/** Recursos de alocação que a consulta conta, e a coluna de cada um. */
const ALLOCATION_COLUMNS: ReadonlyArray<
  readonly [AllocationResource, keyof UsageOrganizationRow]
> = [
  [AllocationResource.FIELD_TECHNICIANS, 'fieldTechnicians'],
  [AllocationResource.PLATFORM_USERS, 'platformUsers'],
  [AllocationResource.ACTIVE_CUSTOMERS, 'activeCustomers'],
  [AllocationResource.ACTIVE_EQUIPMENT, 'activeEquipment'],
];
const USAGE_RESOURCES = Object.values(UsageResource);

/** `null` é ilimitado; `undefined`, retrato ausente ou ilegível. */
export type SnapshotLimit = number | null | undefined;

export interface Consumption {
  readonly used: number;
  readonly limit: number | null;
  readonly limitStatus: 'LIMITED' | 'UNLIMITED' | 'UNKNOWN';
  readonly utilizationPercent: number | null;
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function parseMonth(value: string, asOf: Date): UsageMonth {
  const match = MONTH.exec(value);
  if (!match || match[1] === '0000')
    throw new BadRequestException('Informe o mês como AAAA-MM.');
  const start = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  const end = new Date(Date.UTC(Number(match[1]), Number(match[2]), 1));
  if (start.getTime() > asOf.getTime())
    throw new BadRequestException('O mês informado ainda não começou.');
  const current = end.getTime() > asOf.getTime();
  return { start, end, reference: current ? asOf : end, current };
}

export function monthRange(from: string, to: string, asOf: Date) {
  const first = parseMonth(from, asOf);
  const last = parseMonth(to, asOf);
  if (last.start.getTime() < first.start.getTime())
    throw new BadRequestException('O mês final vem antes do inicial.');
  const months: UsageMonth[] = [];
  for (
    let cursor = first.start;
    cursor.getTime() <= last.start.getTime();
    cursor = new Date(
      Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1),
    )
  ) {
    months.push(parseMonth(monthKey(cursor), asOf));
    if (months.length > MAX_SUMMARY_MONTHS)
      throw new BadRequestException(
        `Informe no máximo ${MAX_SUMMARY_MONTHS} meses.`,
      );
  }
  return months;
}

export function monthKey(date: Date) {
  return date.toISOString().slice(0, 7);
}

/** O limite declarado no retrato da assinatura, sem inventar ilimitado. */
export function snapshotLimit(
  snapshot: unknown,
  group: 'allocation' | 'usage',
  resource: string,
): SnapshotLimit {
  if (!snapshot || typeof snapshot !== 'object') return undefined;
  const section = (snapshot as Record<string, unknown>)[group];
  if (!section || typeof section !== 'object') return undefined;
  if (!(resource in section)) return undefined;
  const value = (section as Record<string, unknown>)[resource];
  if (value === null) return null;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

export function consumption(used: number, limit: SnapshotLimit): Consumption {
  if (limit === undefined)
    return {
      used,
      limit: null,
      limitStatus: 'UNKNOWN',
      utilizationPercent: null,
    };
  if (limit === null)
    return {
      used,
      limit: null,
      limitStatus: 'UNLIMITED',
      utilizationPercent: null,
    };
  return {
    used,
    limit,
    limitStatus: 'LIMITED',
    utilizationPercent:
      limit === 0
        ? used > 0
          ? 100
          : 0
        : Math.round((used / limit) * 1000) / 10,
  };
}

function atLimit(value: Consumption) {
  return (
    value.limitStatus === 'LIMITED' &&
    value.utilizationPercent !== null &&
    value.utilizationPercent >= ATTENTION_RATIO * 100
  );
}

export function eventsOf(row: UsageOrganizationRow): Record<string, number> {
  return Object.fromEntries(
    USAGE_RESOURCES.map((resource) => [
      resource,
      Number(row.events?.[resource] ?? 0),
    ]),
  );
}

export function isActive(row: UsageOrganizationRow) {
  return (
    row.activeTechnicians > 0 ||
    Object.values(eventsOf(row)).some((value) => value > 0)
  );
}

export function organizationView(
  row: UsageOrganizationRow,
  month: UsageMonth,
  includeName: boolean,
) {
  const events = eventsOf(row);
  const usage = Object.fromEntries(
    USAGE_RESOURCES.map((resource) => [
      resource,
      consumption(
        events[resource] ?? 0,
        month.current
          ? snapshotLimit(row.entitlements, 'usage', resource)
          : undefined,
      ),
    ]),
  );
  const allocation = month.current
    ? Object.fromEntries(
        ALLOCATION_COLUMNS.map(([resource, column]) => [
          resource,
          consumption(
            Number(row[column] ?? 0),
            snapshotLimit(row.entitlements, 'allocation', resource),
          ),
        ]),
      )
    : null;
  const attention = [
    ...Object.entries(allocation ?? {}),
    ...Object.entries(usage),
  ]
    .filter(([, value]) => atLimit(value))
    .map(([resource]) => resource);
  return {
    organizationId: row.organizationId,
    ...(includeName ? { organizationName: row.displayName } : {}),
    createdAt: row.createdAt,
    subscription: row.planCode
      ? {
          planCode: row.planCode,
          status: row.subscriptionStatus,
          startedAt: row.subscriptionStartedAt,
          endedAt: row.subscriptionEndedAt,
          trialEndsAt: row.trialEndsAt,
        }
      : null,
    activeTechnicians: row.activeTechnicians,
    usage,
    allocation,
    attention,
  };
}

/** Percentil por posição mais próxima; `null` sem amostra. */
export function percentile(values: readonly number[], p: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1];
}

function distribution(values: readonly number[]) {
  return {
    total: values.reduce((sum, value) => sum + value, 0),
    median: percentile(values, 50),
    p90: percentile(values, 90),
  };
}

/**
 * O resumo de um mês, por plano.
 *
 * Totais somam todas as organizações do plano; mediana e p90 olham só as
 * ativas no mês (algum consumo ou técnico em campo). Empresas paradas em trial
 * puxariam a mediana para zero e esconderiam quanto quem usa de verdade usa.
 */
export function planSummary(
  rows: readonly UsageOrganizationRow[],
  month: UsageMonth,
) {
  const plans = new Map<string, UsageOrganizationRow[]>();
  for (const row of rows) {
    const key = row.planCode ?? 'NO_SUBSCRIPTION';
    plans.set(key, [...(plans.get(key) ?? []), row]);
  }
  return [...plans.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([planCode, members]) => {
      const active = members.filter(isActive);
      const statuses: Record<string, number> = {};
      for (const row of members) {
        const status = row.subscriptionStatus ?? 'NONE';
        statuses[status] = (statuses[status] ?? 0) + 1;
      }
      const events = Object.fromEntries(
        USAGE_RESOURCES.map((resource) => {
          const values = active.map((row) => eventsOf(row)[resource] ?? 0);
          return [resource, distribution(values)];
        }),
      );
      const technicians = distribution(
        active.map((row) => row.activeTechnicians),
      );
      const serviceOrders =
        events[UsageResource.SERVICE_ORDERS_CREATED]?.total ?? 0;
      return {
        planCode,
        organizations: members.length,
        bySubscriptionStatus: statuses,
        activeOrganizations: active.length,
        activeTechnicians: technicians,
        usage: events,
        serviceOrdersPerActiveTechnician: technicians.total
          ? Math.round((serviceOrders / technicians.total) * 10) / 10
          : null,
        organizationsNearTechnicianLimit: month.current
          ? members.filter((row) =>
              atLimit(
                consumption(
                  Number(row.fieldTechnicians ?? 0),
                  snapshotLimit(
                    row.entitlements,
                    'allocation',
                    AllocationResource.FIELD_TECHNICIANS,
                  ),
                ),
              ),
            ).length
          : null,
      };
    });
}
