import { SearchController } from './search/search.controller';
import { SearchService } from './search/search.service';
import { SearchCache } from './search/cache';
import { SearchIndexer } from './search/indexer';
import { Encoder, LocalE5 } from './search/encoder';
import { ProcessingService } from './processing/processing.service';
import { ProcessingController } from './processing/processing.controller';
import { AcquisitionService } from './acquisition/acquisition.service';
import { AcquisitionController } from './acquisition/acquisition.controller';
import { AcquisitionHttp } from './acquisition/adapters';
import { OutboundDns } from '../../network/outbound-dns';
import { Module } from '@nestjs/common';
import {
  ToolkitController,
  ToolkitAdminController,
} from './toolkit.controller';
import { ToolkitService } from './toolkit.service';
import { ToolkitAccess } from './toolkit.access';

@Module({
  controllers: [
    SearchController,
    ProcessingController,
    AcquisitionController,
    ToolkitController,
    ToolkitAdminController,
  ],
  providers: [
    SearchService,
    SearchCache,
    SearchIndexer,
    { provide: Encoder, useClass: LocalE5 },
    ProcessingService,
    AcquisitionHttp,
    OutboundDns,
    AcquisitionService,
    ToolkitAccess,
    ToolkitService,
  ],
})
export class ToolkitModule {}
