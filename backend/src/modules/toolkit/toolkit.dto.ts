import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { TkKind, TkPurpose } from '@prisma/client';

const uuid =
  /^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const optional = () => ValidateIf((_, v: unknown) => v !== undefined);
export class ReasonDto {
  @ApiProperty() @Matches(/\S/) @MaxLength(500) reason!: string;
}
export class SourceDto extends ReasonDto {
  @ApiProperty() @Matches(/\S/) @MaxLength(200) owner!: string;
  @ApiProperty()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  url!: string;
}
export class GrantDto extends ReasonDto {
  @ApiProperty({ enum: TkPurpose }) @IsEnum(TkPurpose) purpose!: TkPurpose;
  @ApiProperty() @Matches(/\S/) @MaxLength(500) proof!: string;
  @ApiProperty() @IsISO8601({ strict: true }) @Matches(/Z$/) expiresAt!: string;
}
export class EvidenceDto extends ReasonDto {
  @ApiProperty() @Matches(uuid) sourceId!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(240) title!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(240) edition!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(240) language!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(240) market!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(240) locator!: string;
  @ApiProperty() @Matches(/^[0-9a-f]{64}$/) sha256!: string;
  @ApiPropertyOptional() @optional() @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional()
  @optional()
  @Matches(/\S/)
  @MaxLength(120)
  tableName?: string;
}
export class AssertionDto {
  @ApiProperty() @Matches(uuid) evidenceId!: string;
  @ApiProperty() @Matches(/^[a-zA-Z]+$/) @MaxLength(48) field!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(4000) original!: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/\S/)
  @MaxLength(40)
  originalUnit?: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(4000) normalized!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(240) transformation!: string;
}
export class RevisionDto extends ReasonDto {
  @ApiProperty({ enum: TkKind }) @IsEnum(TkKind) kind!: TkKind;
  @ApiProperty() @Matches(/\S/) @MaxLength(300) identifier!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(300) namespace!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(300) market!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(300) designation!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(300) conditions!: string;
  @ApiProperty() @IsString() @MaxLength(80) suffix!: string;
  @ApiProperty() @IsInt() @Min(0) previousVersion!: number;
  @ApiPropertyOptional() @optional() @Matches(uuid) parentId?: string;
  @ApiPropertyOptional() @optional() @Matches(uuid) targetId?: string;
  @ApiPropertyOptional()
  @optional()
  @IsIn(['HVAC', 'COMMERCIAL', 'INDUSTRIAL'])
  segment?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/^\d{1,10}(\.\d{1,6})?$/)
  capacityW?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/^\d{1,10}(\.\d{1,6})?$/)
  voltageV?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/^\d{1,10}(\.\d{1,6})?$/)
  displacementCm3?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/^\d{1,10}(\.\d{1,6})?$/)
  resistanceOhm?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/^\d{1,10}(\.\d{1,6})?$/)
  referenceK?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/^\d{1,10}(\.\d{1,6})?$/)
  betaK?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/\S/)
  @MaxLength(4000)
  composition?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/\S/)
  @MaxLength(4000)
  firmware?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/\S/)
  @MaxLength(4000)
  procedureText?: string;
  @ApiPropertyOptional()
  @optional()
  @IsIn(['R0', 'R1', 'R2', 'R3'])
  risk?: string;
  @ApiProperty({ type: [AssertionDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AssertionDto)
  assertions!: AssertionDto[];
}
export class ReviewDto extends ReasonDto {
  @ApiProperty({ enum: ['APPROVED', 'QUARANTINED'] })
  @IsIn(['APPROVED', 'QUARANTINED'])
  action!: 'APPROVED' | 'QUARANTINED';
}
export class GenerationDto extends ReasonDto {
  @ApiProperty() @IsInt() @Min(0) expectedGeneration!: number;
}
export class PublishDto extends GenerationDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique()
  @Matches(uuid, { each: true })
  revisionIds!: string[];
}
