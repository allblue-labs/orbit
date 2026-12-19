import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBase64,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

const PLATFORMS = ['ANDROID', 'IOS'] as const;

export class PartyPlatformDto {
  @ApiProperty({ enum: PLATFORMS })
  @IsIn(PLATFORMS)
  platform!: (typeof PLATFORMS)[number];
}

export class PartyAttestationEvidenceDto {
  @ApiProperty({ enum: ['PLAY_INTEGRITY', 'APP_ATTEST'] })
  @IsIn(['PLAY_INTEGRITY', 'APP_ATTEST'])
  provider!: 'PLAY_INTEGRITY' | 'APP_ATTEST';

  @ApiProperty({ maxLength: 16384 })
  @IsString()
  @MinLength(16)
  @MaxLength(16384)
  token!: string;

  @ApiPropertyOptional({ maxLength: 128 })
  @IsOptional()
  @IsBase64()
  @MaxLength(128)
  keyId?: string;
}

export class CreatePartyGuestSessionDto extends PartyPlatformDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  challengeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  nonce?: string;

  @ApiPropertyOptional({ type: PartyAttestationEvidenceDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => PartyAttestationEvidenceDto)
  attestation?: PartyAttestationEvidenceDto;
}

export class PartyRefreshDto {
  @ApiProperty()
  @IsString()
  @MaxLength(80)
  refreshToken!: string;
}

export class SavePartyPreferencesDto {
  @ApiProperty({ enum: ['SYSTEM', 'LIGHT', 'DARK'] })
  @IsIn(['SYSTEM', 'LIGHT', 'DARK'])
  mapTheme!: 'SYSTEM' | 'LIGHT' | 'DARK';

  @ApiPropertyOptional({ nullable: true, pattern: '^[a-z0-9-]{2,32}$' })
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,32}$/)
  homeAreaCode?: string | null;
}

export class RequestPartyAccountChallengeDto {
  @ApiProperty({ maxLength: 320 })
  @IsEmail()
  @MaxLength(320)
  email!: string;
}

export class CompletePartyAccountDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  challengeId!: string;

  @ApiProperty({ pattern: '^[0-9]{6}$' })
  @Matches(/^[0-9]{6}$/)
  code!: string;

  @ApiProperty({ description: 'Versão aceita dos Termos de Uso.' })
  @IsString()
  @MaxLength(32)
  termsVersion!: string;

  @ApiProperty({ description: 'Versão aceita da Política de Privacidade.' })
  @IsString()
  @MaxLength(32)
  privacyVersion!: string;
}
