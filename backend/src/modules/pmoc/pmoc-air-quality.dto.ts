import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { IsUUIDv7 } from '../../validators';
import {
  PMOC_AIR_QUALITY_PARAMETERS,
  type PmocAirQualityAttachmentKind,
  type PmocAirQualityParameter,
} from './pmoc-air-quality.read-models';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Até quatro casas decimais: o que a coluna `DECIMAL(14,4)` guarda. */
const decimal = ({ value }: { value: unknown }): unknown =>
  typeof value === 'number' && Number(value.toFixed(4)) !== value
    ? Number.NaN
    : value;

const NUMERO = {
  message: 'Informe um número com até quatro casas decimais.',
};

/** Limite declarado pelo responsável técnico do plano. */
export class PmocAirQualityLimitDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(decimal)
  @IsNumber({ allowNaN: false, allowInfinity: false }, NUMERO)
  min?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(decimal)
  @IsNumber({ allowNaN: false, allowInfinity: false }, NUMERO)
  max?: number;

  /** Norma, edição e item que sustentam o limite. */
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reference!: string;
}

export class PmocAirQualityMeasurementDto {
  /** `technicalDocumentation.environments[].id` do plano. */
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  environmentId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(160)
  samplingPoint?: string;

  @ApiProperty({ enum: PMOC_AIR_QUALITY_PARAMETERS })
  @IsIn(PMOC_AIR_QUALITY_PARAMETERS)
  parameter!: PmocAirQualityParameter;

  /** Obrigatório para `OTHER`; nos demais, substitui o rótulo padrão. */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  parameterLabel?: string;

  @ApiProperty()
  @Transform(decimal)
  @IsNumber({ allowNaN: false, allowInfinity: false }, NUMERO)
  value!: number;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  unit!: string;

  /** Método de coleta/análise e equipamento, como no laudo. */
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  method!: string;

  @ApiPropertyOptional({ type: PmocAirQualityLimitDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => PmocAirQualityLimitDto)
  limit?: PmocAirQualityLimitDto;
}

export class CreatePmocAirQualityAssessmentDto {
  @ApiProperty({ description: 'Instante da coleta (ISO 8601).' })
  @IsISO8601({ strict: true })
  collectedAt!: string;

  /** Quem coletou, quando é usuário do Orbit. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  collectorUserId?: string;

  /** Quem coletou, quando é terceiro (obrigatório sem `collectorUserId`). */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(160)
  collectorName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(220)
  laboratoryName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(220)
  laboratoryAccreditation?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  reportNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  referenceStandard?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(4000)
  notes?: string;

  @ApiProperty({ type: [PmocAirQualityMeasurementDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PmocAirQualityMeasurementDto)
  measurements!: PmocAirQualityMeasurementDto[];
}

export class VoidPmocAirQualityAssessmentDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason!: string;
}

export class CreatePmocAirQualityActionDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  description!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  responsibleUserId?: string;

  @ApiPropertyOptional({ description: 'YYYY-MM-DD' })
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'dueOn must be YYYY-MM-DD' })
  dueOn?: string;
}

export class ResolvePmocAirQualityActionDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  resolution!: string;

  /** Avaliação posterior que comprovou a correção. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  verificationAssessmentId?: string;
}

export class UploadPmocAirQualityAttachmentDto {
  @ApiPropertyOptional({ enum: ['REPORT', 'PHOTO', 'OTHER'] })
  @IsOptional()
  @IsIn(['REPORT', 'PHOTO', 'OTHER'])
  kind?: PmocAirQualityAttachmentKind;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  caption?: string;
}

/** Parecer e recomendações do laudo, escritos no aplicativo. */
export class PmocAirQualityReportOpinionDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  opinion!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(8000)
  recommendations?: string;
}
