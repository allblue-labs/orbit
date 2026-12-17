/**
 * Exporta o OpenAPI das rotas do CN-01 (Party e Connect) a partir dos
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
    ],
    providers: [
      { provide: PartyService, useValue: {} },
      // O guard é instanciado pelo Nest; suas dependências só precisam existir.
      { provide: PartyTokenService, useValue: {} },
      { provide: PartyRepository, useValue: {} },
    ],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  app.enableVersioning({ type: VersioningType.URI, prefix: 'api/v' });
  const config = new DocumentBuilder()
    .setTitle('Orbit Connect — Party e configuração pública (CN-01)')
    .setVersion('party-identity 2.0.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'party',
    )
    .build();
  const document = SwaggerModule.createDocument(app, config);
  writeFileSync(OUTPUT, `${JSON.stringify(document, null, 2)}\n`);
  await app.close();
  console.log(`OpenAPI: ${Object.keys(document.paths).length} caminhos`);
}

void main();
