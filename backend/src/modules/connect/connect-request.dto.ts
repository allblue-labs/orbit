import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsUUIDv7 } from '../../validators/foundation.validators';
import { CONNECT_EQUIPMENT_TYPES, CONNECT_SERVICES } from './connect-taxonomy';

const codes = (items: readonly { code: string }[]) =>
  items.map((entry) => entry.code);

export const REQUEST_MODES = ['DIRECT', 'REGIONAL'] as const;
export const REQUEST_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'CANCELLED',
  'EXPIRED',
  'CLOSED',
] as const;
export const RECIPIENT_STATUSES = [
  'DELIVERED',
  'ACKNOWLEDGED',
  'DECLINED',
  'EXPIRED',
  'CANCELLED',
] as const;
export const DECLINE_REASONS = [
  'OUTSIDE_AREA',
  'NO_CAPACITY',
  'SERVICE_NOT_PROVIDED',
  'INSUFFICIENT_INFORMATION',
  'OTHER',
] as const;
export const SITE_SOURCES = ['MAP_PIN', 'DEVICE_GPS'] as const;

export class ConnectRequestVersionDto {
  @ApiProperty({
    minimum: 1,
    description: 'Versão lida; diferente da atual = 409.',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

/**
 * Onde o serviço é necessário: pino no mapa ou GPS do aparelho. Fica só
 * com o consumidor; a empresa recebe a localidade digitada e uma célula
 * aproximada (~1 km). Nunca há geocodificação.
 */
export class ConnectRequestSiteInputDto {
  @ApiProperty({ example: -8.1189 })
  @Type(() => Number)
  @IsLatitude()
  latitude!: number;

  @ApiProperty({ example: -34.9047 })
  @Type(() => Number)
  @IsLongitude()
  longitude!: number;

  @ApiProperty({ enum: SITE_SOURCES })
  @IsIn(SITE_SOURCES)
  source!: (typeof SITE_SOURCES)[number];

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 100,
    description: 'Obrigatória com DEVICE_GPS (≤ 100 m).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  accuracyM?: number;
}

class ConnectRequestFieldsDto {
  @ApiProperty({ enum: codes(CONNECT_SERVICES) })
  @IsIn(codes(CONNECT_SERVICES))
  serviceCode!: string;

  @ApiPropertyOptional({ enum: codes(CONNECT_EQUIPMENT_TYPES) })
  @IsOptional()
  @IsIn(codes(CONNECT_EQUIPMENT_TYPES))
  equipmentType?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  equipmentCount?: number;

  @ApiPropertyOptional({
    maxLength: 2000,
    description:
      'O que precisa ser feito. Sem endereço, telefone ou documentos: a empresa recebe este texto.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      'Informações adicionais do formulário do serviço (GET /connect/request-forms). Só chaves e opções da lista.',
  })
  @IsOptional()
  @IsObject()
  details?: Record<string, unknown>;

  @ApiPropertyOptional({
    maxLength: 120,
    example: 'Boa Viagem, Recife — PE',
    description: 'Bairro e cidade, como o consumidor quiser escrever.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  localityLabel?: string;
}

export class CreateConnectRequestDto extends ConnectRequestFieldsDto {
  @ApiProperty({
    enum: REQUEST_MODES,
    description:
      'DIRECT: uma empresa escolhida no mapa. REGIONAL: rascunho aceito; o envio depende do CN-07.',
  })
  @IsIn(REQUEST_MODES)
  mode!: (typeof REQUEST_MODES)[number];

  @ApiPropertyOptional({
    description: 'Slug público da empresa (obrigatório em DIRECT).',
    example: 'clima-recife',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])$/)
  targetSlug?: string;

  @ApiPropertyOptional({ type: ConnectRequestSiteInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConnectRequestSiteInputDto)
  site?: ConnectRequestSiteInputDto;
}

export class UpdateConnectRequestDto extends ConnectRequestFieldsDto {
  @ApiProperty({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class SetConnectRequestSiteDto extends ConnectRequestSiteInputDto {
  @ApiProperty({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class ConnectRequestAttachmentDto extends ConnectRequestVersionDto {
  @ApiProperty({
    description:
      'data:image/(jpeg|png|webp|heic);base64,… — reduzida no aparelho. O servidor reprocessa e remove metadados (EXIF/GPS).',
  })
  @IsString()
  @MaxLength(1_000_000)
  dataUri!: string;
}

export class ConnectRequestListQueryDto {
  @ApiPropertyOptional({ description: 'Cursor opaco da página anterior.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class ConnectInboxQueryDto extends ConnectRequestListQueryDto {
  @ApiPropertyOptional({
    enum: RECIPIENT_STATUSES,
    description: 'Filtra pelo estado da oportunidade.',
  })
  @IsOptional()
  @IsIn(RECIPIENT_STATUSES)
  status?: (typeof RECIPIENT_STATUSES)[number];

  @ApiPropertyOptional({ enum: codes(CONNECT_SERVICES) })
  @IsOptional()
  @IsIn(codes(CONNECT_SERVICES))
  serviceCode?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUIDv7()
  businessUnitId?: string;
}

export class DeclineConnectOpportunityDto extends ConnectRequestVersionDto {
  @ApiProperty({ enum: DECLINE_REASONS })
  @IsIn(DECLINE_REASONS)
  reason!: (typeof DECLINE_REASONS)[number];

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Mensagem opcional ao consumidor.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
