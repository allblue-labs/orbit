/**
 * Periodicidade por atividade do PMOC — `/api/v1/pmoc/...activity-frequencies`.
 *
 * - leitura: `pmoc.read`;
 * - definir e revogar: `pmoc.read` **e** ser o responsável técnico atual do
 *   plano (conferido no serviço), como os limites de qualidade do ar.
 */
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { MobileManagement } from '../../common/mobile-management';
import { Permissions } from '../../decorators';
import { ForbiddenException } from '../../exceptions';
import { ParseUUIDv7Pipe } from '../../pipes';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';
import {
  Capabilities,
  RequiresActivePlan,
} from '../subscription-plans/plan-access';
import { DefinePmocActivityFrequencyDto } from './pmoc-activity-frequency.dto';
import {
  PmocActivityFrequencyService,
  type PmocActivityActor,
} from './pmoc-activity-frequency.service';
import { PmocResponsibleScopeInterceptor } from './pmoc-responsible-scope';

@ApiTags('PMOC')
@Controller('pmoc')
@UseInterceptors(PmocResponsibleScopeInterceptor)
@RequiresActivePlan()
export class PmocActivityFrequencyController {
  constructor(private readonly frequencies: PmocActivityFrequencyService) {}

  @Get('plans/:planId/activity-frequencies')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.read')
  @Permissions('pmoc.read')
  @ApiOperation({ summary: 'Periodicidade das atividades do roteiro' })
  overview(
    @Param('planId', ParseUUIDv7Pipe) planId: string,
    @Req() request: IdentityRequest,
  ) {
    return this.frequencies.overview(planId, this.actor(request));
  }

  @Put('plans/:planId/activity-frequencies')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.read')
  @Permissions('pmoc.read')
  @ApiOperation({
    summary: 'Define a periodicidade de uma atividade (RT do plano)',
  })
  define(
    @Param('planId', ParseUUIDv7Pipe) planId: string,
    @Req() request: IdentityRequest,
    @Body() input: DefinePmocActivityFrequencyDto,
  ) {
    return this.frequencies.define(planId, this.actor(request), input);
  }

  @Post('activity-frequencies/:ruleId/revoke')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.read')
  @Permissions('pmoc.read')
  @ApiOperation({ summary: 'Revoga a periodicidade (volta ao padrão)' })
  revoke(
    @Param('ruleId', ParseUUIDv7Pipe) ruleId: string,
    @Req() request: IdentityRequest,
  ) {
    return this.frequencies.revoke(ruleId, this.actor(request));
  }

  private actor(request: IdentityRequest): PmocActivityActor {
    const organizationId = request.identity?.organizationId;
    const actorId = request.identity?.id;
    if (!organizationId || !actorId)
      throw new ForbiddenException('Organization context is required');
    return { organizationId, actorId };
  }
}
