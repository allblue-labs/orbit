import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

const MONTH = /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/;
const PLAN_CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/;

export class UsageOrganizationsDto {
  @Matches(MONTH)
  month!: string;

  @IsOptional()
  @Matches(PLAN_CODE)
  planCode?: string;

  @IsOptional()
  @IsIn(['true'])
  includeOrganizationName?: 'true';

  @IsOptional()
  @IsUUID()
  after?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class UsagePlansDto {
  @Matches(MONTH)
  from!: string;

  @Matches(MONTH)
  to!: string;

  @IsOptional()
  @Matches(PLAN_CODE)
  planCode?: string;
}
