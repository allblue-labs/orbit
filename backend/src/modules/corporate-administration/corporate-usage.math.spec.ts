import { BadRequestException } from '@nestjs/common';
import {
  consumption,
  monthRange,
  organizationView,
  parseMonth,
  percentile,
  planSummary,
  snapshotLimit,
} from './corporate-usage.math';
import type { UsageOrganizationRow } from './corporate-usage.queries';

const asOf = new Date('2027-03-15T12:00:00.000Z');
const snapshot = {
  capabilities: [],
  allocation: {
    FIELD_TECHNICIANS: 5,
    PLATFORM_USERS: 5,
    ACTIVE_CUSTOMERS: 150,
    ACTIVE_EQUIPMENT: null,
  },
  usage: { SERVICE_ORDERS_CREATED: 500, PMOC_DOCUMENTS_ISSUED: null },
};

function row(overrides: Partial<UsageOrganizationRow> = {}) {
  return {
    organizationId: '00000000-0000-4000-8000-000000000001',
    displayName: 'Clima Teste',
    createdAt: new Date('2027-01-02T00:00:00.000Z'),
    planCode: 'ESSENTIAL',
    subscriptionStatus: 'ACTIVE',
    subscriptionStartedAt: new Date('2027-01-02T00:00:00.000Z'),
    subscriptionEndedAt: null,
    trialEndsAt: null,
    entitlements: snapshot,
    events: { SERVICE_ORDERS_CREATED: 420, PMOC_DOCUMENTS_ISSUED: 3 },
    activeTechnicians: 3,
    fieldTechnicians: 4,
    platformUsers: 2,
    activeCustomers: 40,
    activeEquipment: 900,
    ...overrides,
  } satisfies UsageOrganizationRow;
}

describe('corporate usage math', () => {
  it('parses calendar months in UTC and marks the current one', () => {
    const past = parseMonth('2027-02', asOf);
    expect(past).toEqual({
      start: new Date('2027-02-01T00:00:00.000Z'),
      end: new Date('2027-03-01T00:00:00.000Z'),
      reference: new Date('2027-03-01T00:00:00.000Z'),
      current: false,
    });
    const current = parseMonth('2027-03', asOf);
    expect(current.current).toBe(true);
    expect(current.reference).toEqual(asOf);
    expect(() => parseMonth('2027-04', asOf)).toThrow(BadRequestException);
    expect(() => parseMonth('2027-13', asOf)).toThrow(BadRequestException);
  });

  it('bounds the summary range', () => {
    expect(monthRange('2026-12', '2027-03', asOf)).toHaveLength(4);
    expect(() => monthRange('2027-03', '2027-01', asOf)).toThrow(
      BadRequestException,
    );
    expect(() => monthRange('2025-01', '2027-03', asOf)).toThrow(
      BadRequestException,
    );
  });

  it('never turns a missing limit into unlimited', () => {
    expect(snapshotLimit(snapshot, 'usage', 'PMOC_DOCUMENTS_ISSUED')).toBe(
      null,
    );
    expect(snapshotLimit(snapshot, 'usage', 'AI_COMPUTE')).toBeUndefined();
    expect(snapshotLimit(null, 'usage', 'AI_COMPUTE')).toBeUndefined();
    expect(consumption(3, undefined).limitStatus).toBe('UNKNOWN');
    expect(consumption(3, null).limitStatus).toBe('UNLIMITED');
    expect(consumption(4, 5)).toEqual({
      used: 4,
      limit: 5,
      limitStatus: 'LIMITED',
      utilizationPercent: 80,
    });
    expect(consumption(1, 0).utilizationPercent).toBe(100);
  });

  it('flags resources at 80% of the plan and hides names by default', () => {
    const month = parseMonth('2027-03', asOf);
    const view = organizationView(row(), month, false);
    expect(view).not.toHaveProperty('organizationName');
    expect(view.attention).toEqual([
      'FIELD_TECHNICIANS',
      'SERVICE_ORDERS_CREATED',
    ]);
    expect(view.allocation?.ACTIVE_EQUIPMENT?.limitStatus).toBe('UNLIMITED');
    expect(view.usage.RVT_DOCUMENTS_ISSUED?.used).toBe(0);
    expect(organizationView(row(), month, true).organizationName).toBe(
      'Clima Teste',
    );
  });

  it('reports allocation only for the current month', () => {
    const view = organizationView(row(), parseMonth('2027-02', asOf), false);
    expect(view.allocation).toBeNull();
    expect(view.usage.SERVICE_ORDERS_CREATED).toMatchObject({
      limit: null,
      limitStatus: 'UNKNOWN',
      utilizationPercent: null,
    });
    expect(view.attention).toEqual([]);
  });

  it('computes nearest-rank percentiles', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([5, 1, 3], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
  });

  it('summarises plans over active organizations only', () => {
    const month = parseMonth('2027-03', asOf);
    const summary = planSummary(
      [
        row(),
        row({
          organizationId: '00000000-0000-4000-8000-000000000002',
          events: { SERVICE_ORDERS_CREATED: 60 },
          activeTechnicians: 1,
          fieldTechnicians: 1,
        }),
        row({
          organizationId: '00000000-0000-4000-8000-000000000003',
          subscriptionStatus: 'TRIALING',
          events: null,
          activeTechnicians: 0,
          fieldTechnicians: 0,
        }),
        row({
          organizationId: '00000000-0000-4000-8000-000000000004',
          planCode: null,
          subscriptionStatus: null,
          events: null,
          activeTechnicians: 0,
        }),
      ],
      month,
    );
    expect(summary.map((plan) => plan.planCode)).toEqual([
      'ESSENTIAL',
      'NO_SUBSCRIPTION',
    ]);
    const essential = summary[0]!;
    expect(essential.organizations).toBe(3);
    expect(essential.bySubscriptionStatus).toEqual({ ACTIVE: 2, TRIALING: 1 });
    expect(essential.activeOrganizations).toBe(2);
    expect(essential.activeTechnicians).toEqual({
      total: 4,
      median: 1,
      p90: 3,
    });
    expect(essential.usage.SERVICE_ORDERS_CREATED?.total).toBe(480);
    expect(essential.serviceOrdersPerActiveTechnician).toBe(120);
    expect(essential.organizationsNearTechnicianLimit).toBe(1);
    expect(
      planSummary([row()], parseMonth('2027-02', asOf))[0]
        ?.organizationsNearTechnicianLimit,
    ).toBeNull();
  });
});
