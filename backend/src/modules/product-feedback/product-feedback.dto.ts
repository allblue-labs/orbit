import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export const FEEDBACK_CATEGORIES = [
  'PROBLEM',
  'SUGGESTION',
  'QUESTION',
  'PRAISE',
] as const;
export const FEEDBACK_AREAS = [
  'OPERATIONS',
  'SCHEDULING',
  'CUSTOMERS',
  'QUOTES',
  'FINANCIAL',
  'DOCUMENTS',
  'PMOC',
  'MOBILE_APP',
  'ACCOUNT',
  'OTHER',
] as const;
export const FEEDBACK_SEVERITIES = [
  'LOW',
  'MEDIUM',
  'HIGH',
  'BLOCKING',
] as const;
export const FEEDBACK_CLIENTS = ['WEB', 'MOBILE'] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export type FeedbackArea = (typeof FEEDBACK_AREAS)[number];
export type FeedbackSeverity = (typeof FEEDBACK_SEVERITIES)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const optionalTrim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

export class CreateProductFeedbackDto {
  @ApiProperty({ enum: FEEDBACK_CATEGORIES })
  @IsIn(FEEDBACK_CATEGORIES)
  category!: FeedbackCategory;

  @ApiProperty({ enum: FEEDBACK_AREAS })
  @IsIn(FEEDBACK_AREAS)
  area!: FeedbackArea;

  /** Só para problemas: o quanto atrapalha o trabalho. */
  @ApiPropertyOptional({ enum: FEEDBACK_SEVERITIES })
  @ValidateIf((input: CreateProductFeedbackDto) => input.category === 'PROBLEM')
  @IsIn(FEEDBACK_SEVERITIES)
  severity?: FeedbackSeverity;

  @ApiProperty({ minLength: 3, maxLength: 160 })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(160)
  title!: string;

  @ApiProperty({ minLength: 10, maxLength: 5000 })
  @Transform(trim)
  @IsString()
  @MinLength(10)
  @MaxLength(5000)
  description!: string;

  /** Onde a pessoa estava ao abrir o formulário (`/operacoes/…`). */
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @Transform(optionalTrim)
  @IsString()
  @MaxLength(300)
  pagePath?: string;

  @ApiPropertyOptional({ enum: FEEDBACK_CLIENTS })
  @IsOptional()
  @IsIn(FEEDBACK_CLIENTS)
  client?: (typeof FEEDBACK_CLIENTS)[number];

  @ApiPropertyOptional({ maxLength: 40 })
  @IsOptional()
  @Transform(optionalTrim)
  @IsString()
  @MaxLength(40)
  appVersion?: string;

  /** Se o time do Orbit pode responder por e-mail. */
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  allowContact?: boolean;
}
