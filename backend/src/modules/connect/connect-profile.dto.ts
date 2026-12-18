import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { IsUUIDv7 } from '../../validators/foundation.validators';
import {
  CONNECT_BRAND_COLORS,
  CONNECT_CERTIFICATION_KINDS,
  CONNECT_COMMERCIAL_MODES,
  CONNECT_EQUIPMENT_TYPES,
  CONNECT_SEGMENTS,
  CONNECT_SERVICES,
  CONNECT_SPECIALTIES,
  CONNECT_WEEKDAYS,
} from './connect-taxonomy';

const codes = (items: readonly { code: string }[]) =>
  items.map((entry) => entry.code);

export const SERVICE_MODES = ['ON_SITE', 'STOREFRONT', 'BOTH'] as const;
export const LOCATION_KINDS = ['STOREFRONT', 'SERVICE_BASE'] as const;
export const LOCATION_DISPLAYS = ['EXACT', 'APPROXIMATE', 'HIDDEN'] as const;
export const LOCATION_SOURCES = ['MAP_PIN', 'DEVICE_GPS'] as const;
export const COVERAGE_KINDS = ['RADIUS', 'POLYGON', 'REGION'] as const;

export const CONNECT_LIMITS = {
  services: 30,
  certifications: 15,
  locations: 5,
  coverageAreas: 10,
  polygonVertices: 200,
  radiusKm: { min: 1, max: 150 },
  hoursPerDay: 2,
} as const;

/** Unidade de negócio alvo; omitida = unidade principal do usuário. */
export class ConnectUnitQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUIDv7()
  businessUnitId?: string;
}

export class ExpectedVersionDto {
  @ApiProperty({
    minimum: 1,
    description: 'Versão lida; diferente da atual = 409.',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class CreateConnectProfileDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUIDv7()
  businessUnitId?: string;
}

export class BusinessHoursIntervalDto {
  @ApiProperty({ enum: CONNECT_WEEKDAYS })
  @IsIn(CONNECT_WEEKDAYS)
  day!: (typeof CONNECT_WEEKDAYS)[number];

  @ApiProperty({ example: '08:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  opens!: string;

  @ApiProperty({ example: '18:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/)
  closes!: string;
}

export class BusinessHoursDto {
  @ApiProperty({ type: [BusinessHoursIntervalDto] })
  @IsArray()
  @ArrayMaxSize(14)
  @ValidateNested({ each: true })
  @Type(() => BusinessHoursIntervalDto)
  weekly!: BusinessHoursIntervalDto[];

  @ApiProperty()
  @IsBoolean()
  emergency24h!: boolean;

  @ApiPropertyOptional({ maxLength: 160 })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  note?: string;
}

export class UpdateConnectProfileDto extends ExpectedVersionDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 120 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  displayName?: string;

  @ApiPropertyOptional({
    description:
      'Endereço público do perfil; só pode mudar antes da primeira publicação.',
  })
  @IsOptional()
  @Matches(/^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])$/)
  slug?: string;

  @ApiPropertyOptional({ maxLength: 160, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  headline?: string | null;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ enum: CONNECT_BRAND_COLORS, nullable: true })
  @IsOptional()
  @IsIn([...CONNECT_BRAND_COLORS, null])
  brandColor?: string | null;

  @ApiPropertyOptional({ enum: codes(CONNECT_SEGMENTS), isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(codes(CONNECT_SEGMENTS), { each: true })
  segments?: string[];

  @ApiPropertyOptional({ enum: codes(CONNECT_SPECIALTIES), isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsIn(codes(CONNECT_SPECIALTIES), { each: true })
  specialties?: string[];

  @ApiPropertyOptional({ enum: SERVICE_MODES })
  @IsOptional()
  @IsIn(SERVICE_MODES)
  serviceMode?: (typeof SERVICE_MODES)[number];

  @ApiPropertyOptional({
    description:
      'Disponibilidade declarada para receber solicitações (os pedidos em si chegam no CN-03).',
  })
  @IsOptional()
  @IsBoolean()
  acceptingRequests?: boolean;

  @ApiPropertyOptional({ type: BusinessHoursDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BusinessHoursDto)
  businessHours?: BusinessHoursDto;
}

export class ConnectLogoDto extends ExpectedVersionDto {
  @ApiProperty({ description: 'data:image/(png|jpeg|webp|heic);base64,…' })
  @IsString()
  @MaxLength(7_000_000)
  dataUri!: string;
}

export class ConnectServiceInputDto {
  @ApiProperty({ enum: codes(CONNECT_SERVICES) })
  @IsIn(codes(CONNECT_SERVICES))
  serviceCode!: string;

  @ApiProperty({ enum: codes(CONNECT_EQUIPMENT_TYPES), isArray: true })
  @IsArray()
  @ArrayMaxSize(15)
  @IsIn(codes(CONNECT_EQUIPMENT_TYPES), { each: true })
  equipmentTypes!: string[];

  @ApiPropertyOptional({ maxLength: 600, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(600)
  description?: string | null;

  @ApiPropertyOptional({ maxLength: 600, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(600)
  conditions?: string | null;

  @ApiProperty({ enum: codes(CONNECT_COMMERCIAL_MODES) })
  @IsIn(codes(CONNECT_COMMERCIAL_MODES))
  commercialMode!: string;

  @ApiPropertyOptional({
    description: 'Em centavos; só para VISIT_FEE e STARTING_AT.',
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  priceFromCents?: number | null;
}

export class ReplaceConnectServicesDto extends ExpectedVersionDto {
  @ApiProperty({ type: [ConnectServiceInputDto] })
  @IsArray()
  @ArrayMaxSize(CONNECT_LIMITS.services)
  @ValidateNested({ each: true })
  @Type(() => ConnectServiceInputDto)
  services!: ConnectServiceInputDto[];
}

export class ConnectCertificationInputDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Mantém a evidência já enviada.',
  })
  @IsOptional()
  @IsUUIDv7()
  id?: string;

  @ApiProperty({ enum: codes(CONNECT_CERTIFICATION_KINDS) })
  @IsIn(codes(CONNECT_CERTIFICATION_KINDS))
  kind!: string;

  @ApiProperty({ minLength: 2, maxLength: 160 })
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @ApiPropertyOptional({ maxLength: 160, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  issuer?: string | null;

  @ApiPropertyOptional({ maxLength: 80, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  identifier?: string | null;

  @ApiPropertyOptional({ format: 'date', nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true })
  validUntil?: string | null;
}

export class ReplaceConnectCertificationsDto extends ExpectedVersionDto {
  @ApiProperty({ type: [ConnectCertificationInputDto] })
  @IsArray()
  @ArrayMaxSize(CONNECT_LIMITS.certifications)
  @ValidateNested({ each: true })
  @Type(() => ConnectCertificationInputDto)
  certifications!: ConnectCertificationInputDto[];
}

export class ConnectEvidenceDto {
  @ApiProperty({
    description:
      'data:(image/png|image/jpeg|image/webp|application/pdf);base64,… — até 5 MB. Nunca é público.',
  })
  @IsString()
  @MaxLength(7_000_000)
  dataUri!: string;
}

export class ConnectLocationInputDto {
  @ApiProperty({ enum: LOCATION_KINDS })
  @IsIn(LOCATION_KINDS)
  kind!: (typeof LOCATION_KINDS)[number];

  @ApiProperty({ minLength: 2, maxLength: 80 })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  label!: string;

  @ApiProperty({
    enum: LOCATION_DISPLAYS,
    description:
      'STOREFRONT é sempre EXACT; SERVICE_BASE é APPROXIMATE ou HIDDEN.',
  })
  @IsIn(LOCATION_DISPLAYS)
  publicDisplay!: (typeof LOCATION_DISPLAYS)[number];

  @ApiProperty()
  @IsLatitude()
  latitude!: number;

  @ApiProperty()
  @IsLongitude()
  longitude!: number;

  @ApiProperty({ enum: LOCATION_SOURCES })
  @IsIn(LOCATION_SOURCES)
  source!: (typeof LOCATION_SOURCES)[number];

  @ApiPropertyOptional({ description: 'Precisão do GPS em metros (≤ 100).' })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(100)
  accuracyM?: number;

  @ApiPropertyOptional({
    maxLength: 240,
    description:
      'Endereço digitado pela empresa. Público apenas no STOREFRONT; nunca geocodificado.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  addressText?: string | null;
}

export class ReplaceConnectLocationsDto extends ExpectedVersionDto {
  @ApiProperty({ type: [ConnectLocationInputDto] })
  @IsArray()
  @ArrayMaxSize(CONNECT_LIMITS.locations)
  @ValidateNested({ each: true })
  @Type(() => ConnectLocationInputDto)
  locations!: ConnectLocationInputDto[];
}

export class ConnectPointDto {
  @ApiProperty()
  @IsLatitude()
  latitude!: number;

  @ApiProperty()
  @IsLongitude()
  longitude!: number;
}

export class ConnectCoverageInputDto {
  @ApiProperty({ enum: COVERAGE_KINDS })
  @IsIn(COVERAGE_KINDS)
  kind!: (typeof COVERAGE_KINDS)[number];

  @ApiProperty({ minLength: 2, maxLength: 80 })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  label!: string;

  @ApiPropertyOptional({ type: ConnectPointDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConnectPointDto)
  center?: ConnectPointDto;

  @ApiPropertyOptional({ minimum: 1, maximum: 150 })
  @IsOptional()
  @IsNumber()
  @Min(CONNECT_LIMITS.radiusKm.min)
  @Max(CONNECT_LIMITS.radiusKm.max)
  radiusKm?: number;

  @ApiPropertyOptional({ example: 'recife-pe' })
  @IsOptional()
  @Matches(/^[a-z0-9-]{3,60}$/)
  regionCode?: string;

  @ApiPropertyOptional({
    type: [ConnectPointDto],
    description: 'Vértices do polígono (3–200), sem repetir o primeiro.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(3)
  @ArrayMaxSize(CONNECT_LIMITS.polygonVertices)
  @ValidateNested({ each: true })
  @Type(() => ConnectPointDto)
  polygon?: ConnectPointDto[];
}

export class ReplaceConnectCoverageDto extends ExpectedVersionDto {
  @ApiProperty({ type: [ConnectCoverageInputDto] })
  @IsArray()
  @ArrayMaxSize(CONNECT_LIMITS.coverageAreas)
  @ValidateNested({ each: true })
  @Type(() => ConnectCoverageInputDto)
  areas!: ConnectCoverageInputDto[];
}

export class ConnectTransitionDto extends ExpectedVersionDto {
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class ConnectViewportQueryDto {
  @ApiProperty({
    description: 'minLng,minLat,maxLng,maxLat (WGS84)',
    example: '-35.1,-8.2,-34.8,-7.9',
  })
  @Matches(/^-?\d{1,3}(\.\d+)?(,-?\d{1,3}(\.\d+)?){3}$/)
  bbox!: string;

  @ApiPropertyOptional({ enum: codes(CONNECT_SERVICES) })
  @IsOptional()
  @IsIn(codes(CONNECT_SERVICES))
  service?: string;
}
