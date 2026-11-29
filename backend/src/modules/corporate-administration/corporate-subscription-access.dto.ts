import {
  IsIn,
  IsInt,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { BillingInterval } from '../subscription-plans/catalog/plan-catalog.types';

/** Why the administrator assigned the subscription; recorded in the receipt and the audit trail. */
export const accessReasons = [
  'COURTESY',
  'PARTNERSHIP',
  'SUPPORT_COMPENSATION',
  'MANUAL_PAYMENT',
  'ADMINISTRATIVE',
  'CORRECTION',
] as const;
export const checkoutReasons = [
  'ADMINISTRATIVE',
  'CUSTOMER_REQUEST',
  'SALES',
  'CORRECTION',
] as const;

class ExpectedSubscriptionDto {
  @IsUUID()
  expectedSubscriptionId!: string;

  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Matches(/^[A-Z][A-Z0-9_]{1,39}$/)
  planCode!: string;

  @IsInt()
  @Min(1)
  expectedCatalogVersion!: number;

  @IsIn(Object.values(BillingInterval))
  billingInterval!: BillingInterval;
}

/** Courtesy or manually paid access period, without a payment provider. */
export class GrantAccessDto extends ExpectedSubscriptionDto {
  /** `COURTESY`: no charge. `MANUAL_PAYMENT`: paid outside the provider (transfer, invoice). */
  @IsIn(['COURTESY', 'MANUAL_PAYMENT'])
  kind!: 'COURTESY' | 'MANUAL_PAYMENT';

  @IsIn(['DAYS', 'MONTHS'])
  durationUnit!: 'DAYS' | 'MONTHS';

  /** Up to 3 years: 1095 days or 36 months (the month bound is checked by the service). */
  @IsInt()
  @Min(1)
  @Max(1095)
  duration!: number;

  @IsIn(accessReasons)
  reason!: (typeof accessReasons)[number];
}

/** Stripe Checkout session the administrator sends to the customer. */
export class CheckoutLinkDto extends ExpectedSubscriptionDto {
  @ValidateIf((_: unknown, value: unknown) => value !== undefined)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9-]{2,31}$/)
  promotionCode?: string;

  @IsIn(checkoutReasons)
  reason!: (typeof checkoutReasons)[number];
}
