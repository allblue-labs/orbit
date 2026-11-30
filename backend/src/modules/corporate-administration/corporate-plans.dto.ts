import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDefined,
  IsIn,
  IsInt,
  IsObject,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PlanCapability } from '../subscription-plans/catalog/plan-catalog.types';

/** Why the catalog changed; recorded in the receipt and in the audit trail. */
export const planReasons = [
  'ADMINISTRATIVE',
  'CATALOG_LAUNCH',
  'PRICE_CHANGE',
  'CATALOG_RETIREMENT',
  'CORRECTION',
] as const;
export const PLAN_CODE = /^[A-Z][A-Z0-9_]{1,39}$/;
const MAX_INT = 2_147_483_647;
const optional = (_: unknown, value: unknown) => value !== undefined;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class PlanPriceDto {
  @IsInt()
  @Min(0)
  @Max(MAX_INT)
  amountMinor!: number;

  /** Reference ("from") price shown crossed out; must be higher than the amount. */
  @ValidateIf(optional)
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  listAmountMinor?: number;
}

export class PlanPricesDto {
  @IsDefined()
  @ValidateNested()
  @Type(() => PlanPriceDto)
  MONTHLY!: PlanPriceDto;

  @IsDefined()
  @ValidateNested()
  @Type(() => PlanPriceDto)
  SEMIANNUAL!: PlanPriceDto;

  @IsDefined()
  @ValidateNested()
  @Type(() => PlanPriceDto)
  ANNUAL!: PlanPriceDto;
}

export class PlanEntitlementsDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(40)
  @IsIn(Object.values(PlanCapability), { each: true })
  capabilities!: string[];

  /** Resource → limit; `null` is unlimited. Every resource of the catalog is required. */
  @IsObject()
  allocation!: Record<string, number | null>;

  @IsObject()
  usage!: Record<string, number | null>;
}

export class CreatePlanDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(PLAN_CODE)
  code!: string;

  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name!: string;

  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @Length(0, 2000)
  description?: string;

  @IsInt()
  @Min(0)
  @Max(730)
  trialDays!: number;

  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @Length(1, 180)
  promotion?: string;

  @ValidateNested()
  @Type(() => PlanPricesDto)
  prices!: PlanPricesDto;

  @ValidateNested()
  @Type(() => PlanEntitlementsDto)
  entitlements!: PlanEntitlementsDto;

  /** A new offer is published inactive unless the administrator activates it. */
  @ValidateIf(optional)
  @IsIn([true, false])
  isActive?: boolean;

  @IsIn(planReasons)
  reason!: (typeof planReasons)[number];
}

export class UpdatePlanDto {
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  expectedVersion!: number;

  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name?: string;

  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @Length(0, 2000)
  description?: string;

  @ValidateIf(optional)
  @IsInt()
  @Min(0)
  @Max(730)
  trialDays?: number;

  /** `null` removes the promotional note. */
  @ValidateIf(
    (_: unknown, value: unknown) => value !== undefined && value !== null,
  )
  @Transform(trim)
  @IsString()
  @Length(1, 180)
  promotion?: string | null;

  @ValidateIf(optional)
  @ValidateNested()
  @Type(() => PlanPricesDto)
  prices?: PlanPricesDto;

  @ValidateIf(optional)
  @ValidateNested()
  @Type(() => PlanEntitlementsDto)
  entitlements?: PlanEntitlementsDto;

  @IsIn(planReasons)
  reason!: (typeof planReasons)[number];
}

export class PlanVersionDto {
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  expectedVersion!: number;

  @IsIn(planReasons)
  reason!: (typeof planReasons)[number];
}
