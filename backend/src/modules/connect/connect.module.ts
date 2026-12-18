import { Module } from '@nestjs/common';
import { ConnectCompanyController } from './connect-company.controller';
import { ConnectConfigController } from './connect-config.controller';
import { ConnectEligibilityService } from './connect-eligibility.service';
import { ConnectEligibilityWorker } from './connect-eligibility.worker';
import {
  connectDiscoveryEnabled,
  connectProfilesEnabled,
  connectPublicEnabled,
} from './connect-flags';
import { ConnectProfileRepository } from './connect-profile.repository';
import { ConnectProfileService } from './connect-profile.service';
import { ConnectPublicController } from './connect-public.controller';

type ControllerClass =
  | typeof ConnectConfigController
  | typeof ConnectCompanyController
  | typeof ConnectPublicController;

/**
 * Rotas do Connect por flag do backend. Rota de flag desligada não existe
 * (404): é esse 404 que app e portal leem como "desativado".
 *
 * - CONNECT_PUBLIC_ENABLED: `/connect/config` (CN-01).
 * - CONNECT_PROFILES_ENABLED: `/connect/company/*` (gestão pelas empresas).
 * - as duas: `/connect/taxonomy`, `/connect/regions`,
 *   `/connect/discovery/*` e `/connect/profiles/*` (leitura pública).
 */
export function connectControllers(
  environment: NodeJS.ProcessEnv,
): ControllerClass[] {
  const all = environment.NODE_ENV === 'test';
  return [
    ...(all || connectPublicEnabled(environment)
      ? [ConnectConfigController]
      : []),
    ...(all || connectProfilesEnabled(environment)
      ? [ConnectCompanyController]
      : []),
    ...(all || connectDiscoveryEnabled(environment)
      ? [ConnectPublicController]
      : []),
  ];
}

@Module({
  controllers: connectControllers(process.env),
  providers: [
    ConnectProfileRepository,
    ConnectEligibilityService,
    ConnectProfileService,
    ConnectEligibilityWorker,
  ],
  exports: [ConnectEligibilityService],
})
export class ConnectModule {}
