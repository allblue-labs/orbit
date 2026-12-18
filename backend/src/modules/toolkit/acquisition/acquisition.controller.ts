import {
  Body,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Permissions, Roles } from '../../../decorators';
import { ParseUUIDv7Pipe } from '../../../pipes';
import type { IdentityRequest } from '../../identity/infrastructure/jwt-authentication.guard';
import { ToolkitAccess } from '../toolkit.access';
import { AcquisitionService } from './acquisition.service';
import {
  ApprovalDto,
  ControlDto,
  PolicyDto,
  StartDto,
} from './acquisition.dto';

@ApiTags('Toolkit — aquisição restrita')
@ApiBearerAuth()
@ApiResponse({
  status: 403,
  description: 'Sem autorização editorial, comercial ou da fonte',
})
@ApiResponse({
  status: 409,
  description: 'Transição inválida ou execução concorrente',
})
@Roles('PLATFORM_ADMIN')
@Permissions('platform.admin')
@Controller({ path: 'toolkit/admin/acquisition', version: '1' })
export class AcquisitionController {
  constructor(
    private readonly access: ToolkitAccess,
    private readonly service: AcquisitionService,
  ) {}
  private enabled() {
    if (process.env.ORBIT_TOOLKIT_ACQUISITION_ENABLED !== 'true')
      throw new NotFoundException('TK_DISABLED');
  }
  @Post('sources/:id/policy')
  @ApiOperation({ summary: 'Registrar escopo e política' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUIDv7' })
  @ApiResponse({
    status: 201,
    schema: { type: 'object', properties: { id: { type: 'string' } } },
  })
  policy(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: PolicyDto,
  ) {
    this.enabled();
    return this.access.run(req, true, (tx, actor) =>
      this.service.policy(tx, actor, req.organizationId!, id, input),
    );
  }
  @Post('sources/:id/approval')
  @ApiOperation({ summary: 'Aprovar, suspender ou revogar fonte' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUIDv7' })
  @ApiResponse({
    status: 201,
    schema: { type: 'object', properties: { id: { type: 'string' } } },
  })
  approve(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: ApprovalDto,
  ) {
    this.enabled();
    return this.access.run(req, true, (tx, actor) =>
      this.service.approve(tx, actor, id, input),
    );
  }
  @Post('sources/:id/runs')
  @ApiOperation({ summary: 'Enfileirar coleta ou arquivo manual' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUIDv7' })
  @ApiResponse({
    status: 201,
    schema: { type: 'object', properties: { id: { type: 'string' } } },
  })
  start(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: StartDto,
  ) {
    this.enabled();
    return this.access.run(req, true, (tx, actor) =>
      this.service.start(tx, actor, id, input),
    );
  }
  @Post('runs/:id/control')
  @ApiOperation({ summary: 'Pausar, cancelar ou retomar' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUIDv7' })
  @ApiResponse({
    status: 201,
    schema: { type: 'object', properties: { id: { type: 'string' } } },
  })
  control(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: ControlDto,
  ) {
    this.enabled();
    return this.access.run(req, true, (tx, actor) =>
      this.service.control(tx, actor, id, input),
    );
  }
  @Get('runs/:id')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: 'Conferir cursor, tentativas e manifestos sem URLs assinadas',
  })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      properties: {
        state: { type: 'string' },
        cursor: { type: 'integer' },
        attempts: { type: 'array', items: { type: 'object' } },
        items: { type: 'array', items: { type: 'object' } },
      },
    },
  })
  status(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
  ) {
    this.enabled();
    return this.access.run(req, true, (tx) => this.service.status(tx, id));
  }
}
