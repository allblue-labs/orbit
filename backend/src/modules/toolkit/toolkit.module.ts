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
    ProcessingController,
    AcquisitionController,
    ToolkitController,
    ToolkitAdminController,
  ],
  providers: [
    ProcessingService,
    AcquisitionHttp,
    OutboundDns,
    AcquisitionService,
    ToolkitAccess,
    ToolkitService,
  ],
})
export class ToolkitModule {}
