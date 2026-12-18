import type { PrismaTransactionClient } from '../../database/prisma.types';
import type { BillingMode } from '../billing/billing.types';

export const NOTICE_DAY_MS = 24 * 60 * 60_000;
const renewal = 'subscription_cycle';

export function trialReminderDays(endsAt: Date, now: Date): 1 | 5 | null {
  const remaining = endsAt.getTime() - now.getTime();
  if (remaining > 0 && remaining <= NOTICE_DAY_MS) return 1;
  if (remaining > 4 * NOTICE_DAY_MS && remaining <= 5 * NOTICE_DAY_MS) return 5;
  return null;
}

export function emailMoney(minor: number, currency: string): string {
  const format = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency,
  });
  return format.format(
    minor / 10 ** format.resolvedOptions().maximumFractionDigits!,
  );
}

export function stripeReceiptLink(value: string | null): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (
      url.origin === 'https://invoice.stripe.com' &&
      !url.username &&
      !url.password &&
      url.pathname.startsWith('/i/')
    )
      return url.href;
  } catch {
    return;
  }
}

export async function billingAccountNotices(
  tx: PrismaTransactionClient,
  organizationId: string,
  mode: BillingMode,
  subscriptionId: string | undefined,
  at: Date,
) {
  const configuredStart = process.env.ACCOUNT_PAYMENT_EMAILS_FROM?.trim();
  const start =
    configuredStart &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(configuredStart)
      ? Date.parse(configuredStart)
      : NaN;
  if (!Number.isFinite(start) || start > at.getTime()) return [];

  const paidSince = new Date(Math.max(start, at.getTime() - NOTICE_DAY_MS));
  const overdueSince = new Date(
    Math.max(start, at.getTime() - 7 * NOTICE_DAY_MS),
  );
  const scope = { organizationId, provider: 'STRIPE', mode };
  // Sequential on purpose: queries on the same transaction client must not
  // run concurrently (see docs/transaction-concurrency.md).
  const paid = await tx.billingInvoice.findMany({
    where: {
      ...scope,
      status: 'PAID',
      amountPaidMinor: { gt: 0 },
      amountRemainingMinor: 0,
      paidAt: { gte: paidSince, lte: at },
      billingReason: {
        in: ['subscription_create', renewal, 'subscription_update'],
      },
    },
    orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    take: 10,
    select: {
      id: true,
      amountPaidMinor: true,
      currency: true,
      hostedInvoiceUrl: true,
    },
  });
  const overdue = subscriptionId
    ? await tx.billingInvoice.findFirst({
        where: {
          ...scope,
          subscriptionId,
          billingReason: renewal,
          status: 'OPEN',
          paidAt: null,
          amountRemainingMinor: { gt: 0 },
          OR: [
            { dueAt: { gte: overdueSince, lt: at } },
            {
              dueAt: null,
              transitions: {
                some: {
                  sourceEventType: 'invoice.payment_failed',
                  sourceOccurredAt: {
                    gte: overdueSince,
                    lte: new Date(at.getTime() - NOTICE_DAY_MS),
                  },
                },
              },
            },
          ],
        },
        orderBy: [{ providerCreatedAt: 'desc' }, { id: 'desc' }],
        select: { id: true, amountRemainingMinor: true, currency: true },
      })
    : null;
  return [
    ...paid.map((invoice) => ({
      purpose: 'PAYMENT_RECEIVED' as const,
      eventKey: invoice.id,
      amount: emailMoney(invoice.amountPaidMinor, invoice.currency),
      receipt: stripeReceiptLink(invoice.hostedInvoiceUrl),
    })),
    ...(overdue
      ? [
          {
            purpose: 'PAYMENT_OVERDUE' as const,
            eventKey: overdue.id,
            amount: emailMoney(overdue.amountRemainingMinor, overdue.currency),
            receipt: undefined,
          },
        ]
      : []),
  ];
}
