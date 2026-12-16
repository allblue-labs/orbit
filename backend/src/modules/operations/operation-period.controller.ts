import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import { MobileManagement } from '../../common/mobile-management';
import { Permissions } from '../../decorators';
import { ParseUUIDv7Pipe } from '../../pipes';
import {
  Capabilities,
  RequiresActivePlan,
} from '../subscription-plans/plan-access';
import { OperationPeriodExports } from './operation-period-exports';

class OperationPeriodDto {
  @IsString()
  @MaxLength(10)
  from!: string;

  @IsString()
  @MaxLength(10)
  to!: string;
}

@Controller('customers/:id/operation-period/exports')
@RequiresActivePlan()
export class OperationPeriodController {
  constructor(private readonly reports: OperationPeriodExports) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @MobileManagement('operations')
  @Capabilities('operations.read')
  @Permissions('customers.read', 'operations.read', 'artifact_manifests.read')
  create(
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() period: OperationPeriodDto,
  ) {
    return this.reports.request(id, period);
  }
}
