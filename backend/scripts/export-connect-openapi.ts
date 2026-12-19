/**
 * Exporta o OpenAPI das rotas do Connect (CN-01 Party/config, CN-02
 * presença comercial, CN-03 solicitações diretas e CN-04 conversas) a partir dos
 * decorators reais. Não sobe banco nem depende de credenciais: os
 * controladores são montados com serviços vazios, só para leitura de metadados.
 *
 *   npx ts-node scripts/export-connect-openapi.ts
 */
import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import {
  PartyAccountsController,
  PartyMeController,
  PartySessionsController,
} from '../src/modules/party/party.controller';
import { PartyService } from '../src/modules/party/party.service';
import { PartyRepository } from '../src/modules/party/party.repository';
import { PartyTokenService } from '../src/modules/party/party-token.service';
import { ConnectConfigController } from '../src/modules/connect/connect-config.controller';
import { ConnectCompanyController } from '../src/modules/connect/connect-company.controller';
import { ConnectPublicController } from '../src/modules/connect/connect-public.controller';
import { ConnectProfileService } from '../src/modules/connect/connect-profile.service';
import {
  ConnectCompanyOpportunitiesController,
  ConnectPartyRequestsController,
  ConnectRequestFormsController,
} from '../src/modules/connect/connect-request.controller';
import { ConnectRequestService } from '../src/modules/connect/connect-request.service';
import {
  ConnectCompanyConversationsController,
  ConnectPartyConversationsController,
} from '../src/modules/connect/connect-conversation.controller';
import { ConnectConversationService } from '../src/modules/connect/connect-conversation.service';
import { ConnectProviderTermsService } from '../src/modules/connect/connect-provider-terms.service';
import {
  ConnectCompanyProposalsController,
  ConnectPartyProposalsController,
} from '../src/modules/connect/connect-proposal.controller';
import { ConnectProposalService } from '../src/modules/connect/connect-proposal.service';
import { ConnectErpConversionService } from '../src/modules/connect/connect-erp-conversion.service';

const OUTPUT = resolve(
  __dirname,
  '../../docs/architecture/connect/openapi/party-connect-v1.openapi.json',
);

async function main(): Promise<void> {
  const moduleRef = await Test.createTestingModule({
    controllers: [
      PartySessionsController,
      PartyMeController,
      PartyAccountsController,
      ConnectConfigController,
      ConnectCompanyController,
      ConnectPublicController,
      ConnectRequestFormsController,
      ConnectPartyRequestsController,
      ConnectCompanyOpportunitiesController,
      ConnectPartyConversationsController,
      ConnectCompanyConversationsController,
      ConnectPartyProposalsController,
      ConnectCompanyProposalsController,
    ],
    providers: [
      { provide: PartyService, useValue: {} },
      // O guard é instanciado pelo Nest; suas dependências só precisam existir.
      { provide: PartyTokenService, useValue: {} },
      { provide: PartyRepository, useValue: {} },
      { provide: ConnectProfileService, useValue: {} },
      { provide: ConnectRequestService, useValue: {} },
      { provide: ConnectConversationService, useValue: {} },
      { provide: ConnectProviderTermsService, useValue: {} },
      { provide: ConnectProposalService, useValue: {} },
      { provide: ConnectErpConversionService, useValue: {} },
    ],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  app.enableVersioning({ type: VersioningType.URI, prefix: 'api/v' });
  const config = new DocumentBuilder()
    .setTitle(
      'Orbit Connect — Party, configuração, presença comercial, solicitações, conversas, propostas e contratação',
    )
    .setVersion(
      'party-identity 2.0.0 · connect-profiles 1.0.0 · connect-requests 1.0.0 · connect-conversations 1.0.0 · connect-proposals 1.0.0',
    )
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'party',
    )
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'organization',
    )
    .build();
  const document = SwaggerModule.createDocument(app, config);
  writeFileSync(OUTPUT, `${JSON.stringify(document, null, 2)}\n`);
  await app.close();
  console.log(`OpenAPI: ${Object.keys(document.paths).length} caminhos`);
}

void main();
