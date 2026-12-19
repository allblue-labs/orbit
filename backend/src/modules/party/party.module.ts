import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { EmailModule } from '../email/email.module';
import { EmailPartyCodeDelivery } from './party-code.delivery';
import {
  PARTY_ATTESTATION_VERIFIERS,
  PartyAttestationService,
  attestationVerifiersFromEnvironment,
} from './party-attestation';
import {
  PartyAccountsController,
  PartyMeController,
  PartySessionsController,
} from './party.controller';
import { PartyGuard } from './party.guard';
import { PartyRepository } from './party.repository';
import { PartyService } from './party.service';
import { PartyTokenService } from './party-token.service';
import { PARTY_CODE_DELIVERY } from './party.types';

const PARTY_CONTROLLERS = [
  PartySessionsController,
  PartyMeController,
  PartyAccountsController,
];

/**
 * O Party só existe quando a instalação o liga (`PARTY_IDENTITY_ENABLED`).
 *
 * Desligado — o padrão, inclusive em produção — nenhuma rota é registrada:
 * a API responde 404 como se o módulo não existisse, e nada muda para o
 * produto profissional. Testes isolados sempre enxergam o contrato completo.
 */
export function partyControllers(
  environment: NodeJS.ProcessEnv,
): typeof PARTY_CONTROLLERS {
  if (environment.NODE_ENV === 'test') return PARTY_CONTROLLERS;
  return (environment.PARTY_IDENTITY_ENABLED ?? 'false').trim() === 'true'
    ? PARTY_CONTROLLERS
    : [];
}

@Module({
  imports: [JwtModule.register({}), EmailModule],
  controllers: partyControllers(process.env),
  providers: [
    PartyRepository,
    PartyService,
    PartyTokenService,
    PartyGuard,
    PartyAttestationService,
    {
      provide: PARTY_ATTESTATION_VERIFIERS,
      useFactory: () => attestationVerifiersFromEnvironment(process.env),
    },
    EmailPartyCodeDelivery,
    { provide: PARTY_CODE_DELIVERY, useExisting: EmailPartyCodeDelivery },
  ],
  exports: [PartyGuard, PartyTokenService, PartyRepository],
})
export class PartyModule {}
