import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { PartyModule } from '../party/party.module';
import { ConnectCompanyController } from './connect-company.controller';
import { ConnectConfigController } from './connect-config.controller';
import {
  ConnectCompanyConversationsController,
  ConnectPartyConversationsController,
} from './connect-conversation.controller';
import { ConnectConversationRepository } from './connect-conversation.repository';
import { ConnectConversationService } from './connect-conversation.service';
import { ConnectConversationWorker } from './connect-conversation.worker';
import { ConnectEligibilityService } from './connect-eligibility.service';
import { ConnectEligibilityWorker } from './connect-eligibility.worker';
import {
  connectConversationsEnabled,
  connectDiscoveryEnabled,
  connectProfilesEnabled,
  connectPublicEnabled,
  connectRequestsEnabled,
} from './connect-flags';
import { ConnectProfileRepository } from './connect-profile.repository';
import { ConnectProfileService } from './connect-profile.service';
import { ConnectProviderTermsService } from './connect-provider-terms.service';
import { ConnectPublicController } from './connect-public.controller';
import {
  ConnectCompanyOpportunitiesController,
  ConnectPartyRequestsController,
  ConnectRequestFormsController,
} from './connect-request.controller';
import { ConnectRequestRepository } from './connect-request.repository';
import { ConnectRequestService } from './connect-request.service';
import { ConnectRequestWorker } from './connect-request.worker';

type ControllerClass =
  | typeof ConnectConfigController
  | typeof ConnectCompanyController
  | typeof ConnectPublicController
  | typeof ConnectRequestFormsController
  | typeof ConnectPartyRequestsController
  | typeof ConnectCompanyOpportunitiesController
  | typeof ConnectPartyConversationsController
  | typeof ConnectCompanyConversationsController;

/**
 * Rotas do Connect por flag do backend. Rota de flag desligada não existe
 * (404): é esse 404 que app e portal leem como "desativado".
 *
 * - CONNECT_PUBLIC_ENABLED: `/connect/config` (CN-01).
 * - CONNECT_PROFILES_ENABLED: `/connect/company/*` (gestão pelas empresas).
 * - as duas: `/connect/taxonomy`, `/connect/regions`,
 *   `/connect/discovery/*` e `/connect/profiles/*` (leitura pública).
 * - CONNECT_REQUESTS_ENABLED (+ descoberta e Party): `/connect/request-forms`,
 *   `/connect/requests/*` (consumidor) e `/connect/company/opportunities/*`
 *   (caixa da empresa). O envio regional ainda depende de
 *   CONNECT_REGIONAL_REQUESTS_ENABLED (CN-07), checado no serviço.
 * - CONNECT_CONVERSATIONS_ENABLED (+ solicitações): `/connect/conversations/*`,
 *   `/connect/devices` (consumidor), `/connect/company/conversations/*`,
 *   `/connect/company/opportunities/:id/conversation` e
 *   `/connect/company/provider-terms` (CN-04).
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
    ...(all || connectRequestsEnabled(environment)
      ? [
          ConnectRequestFormsController,
          ConnectPartyRequestsController,
          ConnectCompanyOpportunitiesController,
        ]
      : []),
    ...(all || connectConversationsEnabled(environment)
      ? [
          ConnectPartyConversationsController,
          ConnectCompanyConversationsController,
        ]
      : []),
  ];
}

@Module({
  imports: [PartyModule, NotificationsModule],
  controllers: connectControllers(process.env),
  providers: [
    ConnectProfileRepository,
    ConnectEligibilityService,
    ConnectProfileService,
    ConnectEligibilityWorker,
    ConnectRequestRepository,
    ConnectRequestService,
    ConnectRequestWorker,
    ConnectConversationRepository,
    ConnectProviderTermsService,
    ConnectConversationService,
    ConnectConversationWorker,
  ],
  exports: [ConnectEligibilityService],
})
export class ConnectModule {}
