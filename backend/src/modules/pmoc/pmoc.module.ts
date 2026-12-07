/**
 * Composição do domínio PMOC.
 *
 * O módulo é pequeno de propósito: ele **não** traz Operations, Scheduling nem
 * Artifact Engine como dependências de serviço. O que precisa deles é escrita
 * pontual — uma ordem de serviço, um evento de agenda, o vínculo de uma
 * execução —, e isso acontece no repositório, sob a mesma transação e a mesma
 * RLS. Importar os três serviços criaria um nó de dependências entre módulos
 * que hoje não se conhecem.
 *
 * `DomainEventEmitter` vem do `AutomationsModule`, que é global.
 */
import { PmocDocumentExports } from './pmoc-document-exports';
import { PmocDossierExports } from './pmoc-dossier-exports';
import { NotificationsModule } from '../notifications/notifications.module';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { SubscriptionPlansModule } from '../subscription-plans/subscription-plans.module';
import { WorkforceModule } from '../workforce/workforce.module';
import { ArtifactRenderingModule } from '../artifact-rendering/artifact-rendering.module';
import { PmocDueProcessor } from './pmoc-due.processor';
import { PmocPublicContractController } from './pmoc-public-contract.controller';
import { PmocPortalContractController } from './pmoc-portal-contract.controller';
import { PmocPortalContractService } from './pmoc-portal-contract.service';
import { CustomerPortalModule } from '../customer-portal/customer-portal.module';
import { PmocController } from './pmoc.controller';
import { PmocMapper } from './pmoc.mapper';
import { PmocRepository } from './pmoc.repository';
import { PmocService } from './pmoc.service';
import { PmocWebEvidenceController } from './pmoc-web-evidence.controller';
import { PmocAirQualityController } from './pmoc-air-quality.controller';
import { PmocAirQualityService } from './pmoc-air-quality.service';
import { PmocActivityFrequencyController } from './pmoc-activity-frequency.controller';
import { PmocActivityFrequencyService } from './pmoc-activity-frequency.service';
import { PmocReportDocumentService } from './pmoc-report-document.service';
import { PmocReportDocumentController } from './pmoc-report-document.controller';
import { ArtifactManifestModule } from '../artifact-manifests/artifact-manifest.module';

import { PmocResponsibleScopeInterceptor } from './pmoc-responsible-scope';
@Module({
  imports: [
    PrismaModule,
    NotificationsModule,
    SubscriptionPlansModule,
    WorkforceModule,
    ArtifactRenderingModule,
    CustomerPortalModule,
    ArtifactManifestModule,
  ],
  controllers: [
    PmocController,
    PmocPublicContractController,
    PmocPortalContractController,
    PmocWebEvidenceController,
    PmocAirQualityController,
    PmocActivityFrequencyController,
    PmocReportDocumentController,
  ],
  providers: [
    PmocResponsibleScopeInterceptor,
    PmocRepository,
    PmocMapper,
    PmocService,
    PmocPortalContractService,
    PmocDueProcessor,
    PmocDocumentExports,
    PmocDossierExports,
    PmocAirQualityService,
    PmocActivityFrequencyService,
    PmocReportDocumentService,
  ],
  exports: [PmocService, PmocRepository],
})
export class PmocModule {}
