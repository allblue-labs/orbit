import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const CONVERSATION_REPORT_REASONS = [
  'SPAM',
  'HARASSMENT',
  'FRAUD',
  'INAPPROPRIATE',
  'PERSONAL_DATA',
  'OTHER',
] as const;

export class ConnectConversationListQueryDto {
  @ApiPropertyOptional()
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

  @ApiPropertyOptional({ description: 'Só as conversas desta solicitação.' })
  @IsOptional()
  @IsUUID('7')
  requestId?: string;

  @ApiPropertyOptional({ description: 'Unidade (empresa).' })
  @IsOptional()
  @IsUUID('7')
  businessUnitId?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  unread?: 'true' | 'false';
}

export class ConnectMessageQueryDto {
  @ApiPropertyOptional({
    description: 'Consulta incremental: mensagens com seq maior que este.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  after?: number;

  @ApiPropertyOptional({
    description: 'Páginas anteriores: mensagens com seq menor que este.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  before?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ConnectMessageAttachmentInputDto {
  @ApiProperty({
    description:
      'data:image/jpeg|png|webp|heic;base64,… ou data:application/pdf;base64,…',
  })
  @IsString()
  @MaxLength(1_000_000)
  dataUri!: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  fileName?: string;
}

export class SendConnectMessageDto {
  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  body?: string;

  @ApiPropertyOptional({ type: ConnectMessageAttachmentInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConnectMessageAttachmentInputDto)
  attachment?: ConnectMessageAttachmentInputDto;
}

export class MarkConnectConversationReadDto {
  @ApiProperty({ description: 'Maior seq lido (o ponteiro só avança).' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  seq!: number;
}

export class ReportConnectConversationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID('7') messageId?: string;

  @ApiProperty({ enum: CONVERSATION_REPORT_REASONS })
  @IsIn(CONVERSATION_REPORT_REASONS)
  reason!: (typeof CONVERSATION_REPORT_REASONS)[number];

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RegisterConnectPartyDeviceDto {
  @ApiProperty({ maxLength: 120 })
  @IsString()
  @Matches(/^[A-Za-z0-9._:-]{8,120}$/)
  deviceInstanceId!: string;

  @ApiProperty({ enum: ['IOS', 'ANDROID'] })
  @IsIn(['IOS', 'ANDROID'])
  platform!: 'IOS' | 'ANDROID';

  @ApiProperty({ description: 'Token FCM do aparelho.' })
  @IsString()
  @MinLength(20)
  @MaxLength(4096)
  token!: string;
}

export class AcceptConnectProviderTermsDto {
  @ApiProperty({ maxLength: 40 })
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{1,40}$/)
  version!: string;
}
