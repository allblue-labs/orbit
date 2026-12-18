import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TkFormat } from '@prisma/client';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsArray,
  ArrayMaxSize,
  ArrayUnique,
  IsString,
  Matches,
  MaxLength,
  Min,
  Max,
  IsBase64,
  ValidateIf,
} from 'class-validator';
import { ReasonDto } from '../toolkit.dto';

export class PolicyDto extends ReasonDto {
  @ApiProperty() @Matches(/^[a-z0-9.-]+$/) @MaxLength(253) domain!: string;
  @ApiProperty({ enum: TkFormat }) @IsEnum(TkFormat) format!: TkFormat;
  @ApiProperty() @Matches(/\S/) @MaxLength(500) contentType!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(500) market!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(500) language!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(500) territory!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(500) terms!: string;
  @ApiProperty({ enum: ['api-v1', 'file-v1', 'manual-v1'] })
  @IsIn(['api-v1', 'file-v1', 'manual-v1'])
  connector!: string;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  urls!: string[];
  @ApiProperty() @IsInt() @Min(1) @Max(86400) intervalSeconds!: number;
  @ApiProperty() @IsInt() @Min(1) @Max(3650) retentionDays!: number;
}
export class ApprovalDto extends ReasonDto {
  @ApiProperty({ enum: ['APPROVED', 'SUSPENDED', 'REVOKED'] })
  @IsIn(['APPROVED', 'SUSPENDED', 'REVOKED'])
  state!: 'APPROVED' | 'SUSPENDED' | 'REVOKED';
}
export class StartDto extends ReasonDto {
  @ApiProperty() @Matches(/\S/) @MaxLength(140) edition!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(500) custody!: string;
  @ApiPropertyOptional({ description: 'Arquivo manual em base64, até 600 KiB' })
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsBase64()
  @MaxLength(819200)
  file?: string;
}
export class ControlDto extends ReasonDto {
  @ApiProperty({ enum: ['pause', 'resume', 'cancel'] })
  @IsIn(['pause', 'resume', 'cancel'])
  action!: 'pause' | 'resume' | 'cancel';
}
