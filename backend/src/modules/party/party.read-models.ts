import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Contratos de resposta do Party (CN-01). Espelhados em party_contracts.dart. */

class PartySummarySchema {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['GUEST', 'ACCOUNT'] }) kind!: 'GUEST' | 'ACCOUNT';
}

export class PartySessionReadModel {
  @ApiProperty() accessToken!: string;
  @ApiProperty({ description: 'Opaco, uso único, prefixo pr_.' })
  refreshToken!: string;
  @ApiProperty({ enum: ['Bearer'] }) tokenType!: 'Bearer';
  @ApiProperty({ example: 900 }) expiresIn!: number;
  @ApiProperty({ format: 'date-time' }) refreshExpiresAt!: string;
  @ApiProperty({ type: PartySummarySchema }) party!: PartySummarySchema;
  @ApiProperty({ enum: ['LOW', 'ATTESTED'] }) assurance!: 'LOW' | 'ATTESTED';
}

export class PartyAttestationChallengeReadModel {
  @ApiProperty({ format: 'uuid' }) challengeId!: string;
  @ApiProperty({ description: 'Nonce de uso único, base64url.' })
  nonce!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
  @ApiProperty({
    description:
      'Se o servidor consegue verificar a prova desta plataforma. Falso: a sessão nasce com garantia LOW.',
  })
  attestationAvailable!: boolean;
}

class PartyMeIdentitySchema {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['GUEST', 'ACCOUNT'] }) kind!: 'GUEST' | 'ACCOUNT';
  @ApiPropertyOptional({ nullable: true, type: String }) email!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

class PartyMeSessionSchema {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['LOW', 'ATTESTED'] }) assurance!: 'LOW' | 'ATTESTED';
}

export class PartyPreferencesSchema {
  @ApiProperty({ enum: ['SYSTEM', 'LIGHT', 'DARK'] })
  mapTheme!: 'SYSTEM' | 'LIGHT' | 'DARK';
  @ApiPropertyOptional({ nullable: true, type: String })
  homeAreaCode!: string | null;
}

export class PartyMeReadModel {
  @ApiProperty({ enum: ['PARTY'] }) actorType!: 'PARTY';
  @ApiProperty({ type: PartyMeIdentitySchema }) party!: PartyMeIdentitySchema;
  @ApiProperty({ type: PartyMeSessionSchema }) session!: PartyMeSessionSchema;
  @ApiProperty({ type: PartyPreferencesSchema })
  preferences!: PartyPreferencesSchema;
}

export class PartyAccountChallengeReadModel {
  @ApiProperty({ format: 'uuid' }) challengeId!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
}

export class PartyAccountCompletionReadModel {
  @ApiProperty({ enum: ['ATTACHED', 'MERGED', 'SIGNED_IN'] })
  outcome!: 'ATTACHED' | 'MERGED' | 'SIGNED_IN';
  @ApiProperty({
    description:
      'Verdadeiro quando é a repetição de uma conclusão já aplicada.',
  })
  replayed!: boolean;
  @ApiProperty({ format: 'uuid' }) partyId!: string;
  @ApiProperty() accessToken!: string;
  @ApiProperty({ example: 900 }) expiresIn!: number;
  @ApiProperty({ enum: ['Bearer'] }) tokenType!: 'Bearer';
}
