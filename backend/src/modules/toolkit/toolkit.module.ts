import { Module } from '@nestjs/common';
import {
  ToolkitController,
  ToolkitAdminController,
} from './toolkit.controller';
import { ToolkitService } from './toolkit.service';
import { ToolkitAccess } from './toolkit.access';

@Module({
  controllers: [ToolkitController, ToolkitAdminController],
  providers: [ToolkitAccess, ToolkitService],
})
export class ToolkitModule {}
