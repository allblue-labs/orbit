import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Header,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiResponse,
  ApiOperation,
  ApiHeader,
} from '@nestjs/swagger';
import { Permissions, Roles } from '../../decorators';
import { ParseUUIDv7Pipe } from '../../pipes';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';
import { ToolkitAccess } from './toolkit.access';
import { ToolkitService } from './toolkit.service';
import {
  SourceDto,
  GrantDto,
  EvidenceDto,
  RevisionDto,
  ReviewDto,
  PublishDto,
  GenerationDto,
} from './toolkit.dto';

const commandSchema = {
  type: 'object',
  required: ['id'],
  properties: {
    id: { type: 'string' },
    generation: { type: 'integer' },
    entityId: { type: 'string' },
    version: { type: 'integer' },
    state: { type: 'string' },
  },
};
const readSchema = {
  type: 'object',
  properties: {
    releaseId: { type: 'string' },
    generation: { type: 'integer' },
    revision: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        version: { type: 'integer' },
        conditions: { type: 'string' },
        entity: { type: 'object' },
        assertions: { type: 'array', items: { type: 'object' } },
        state: { type: 'string', enum: ['PUBLISHED'] },
      },
    },
  },
};
@ApiTags('Toolkit')
@ApiBearerAuth()
@ApiResponse({
  status: 403,
  description: 'Vínculo, autorização ou elegibilidade insuficiente',
})
@ApiResponse({ status: 404, description: 'Conteúdo indisponível' })
@ApiResponse({ status: 503, description: 'Elegibilidade indeterminada' })
@Permissions('assets.read')
@Controller({ path: 'toolkit/entities', version: '1' })
export class ToolkitController {
  constructor(
    private readonly access: ToolkitAccess,
    private readonly service: ToolkitService,
  ) {}
  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 200, schema: readSchema })
  entity(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
  ) {
    return this.access.run(req, false, (tx) => this.service.read(tx, id));
  }
  @Get(':id/revisions/:revisionId')
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 200, schema: readSchema })
  revision(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Param('revisionId', ParseUUIDv7Pipe) revisionId: string,
  ) {
    return this.access.run(req, false, (tx) =>
      this.service.read(tx, id, revisionId),
    );
  }
}

@ApiTags('Toolkit — curadoria global')
@ApiBearerAuth()
@ApiResponse({
  status: 403,
  description: 'Autoridade global e acesso profissional obrigatórios',
})
@ApiResponse({
  status: 409,
  description: 'Conflito de versão, revisão ou direitos',
})
@ApiResponse({ status: 422, description: 'Afirmação inválida' })
@ApiResponse({ status: 503, description: 'Elegibilidade indeterminada' })
@Roles('PLATFORM_ADMIN')
@Permissions('platform.admin')
@Controller({ path: 'toolkit/admin', version: '1' })
export class ToolkitAdminController {
  constructor(
    private readonly access: ToolkitAccess,
    private readonly service: ToolkitService,
  ) {}
  @Get('revisions/:id')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Inspecionar revisão, evidências e decisões' })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        entity: { type: 'object' },
        version: { type: 'integer' },
        decisions: { type: 'array', items: { type: 'object' } },
        assertions: { type: 'array', items: { type: 'object' } },
      },
    },
  })
  inspect(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
  ) {
    return this.access.run(req, true, (tx) => this.service.inspect(tx, id));
  }
  @Post('sources')
  @ApiOperation({ summary: 'Registrar fonte' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUIDv7 único por comando editorial',
  })
  @ApiResponse({ status: 201, schema: commandSchema })
  source(@Req() req: IdentityRequest, @Body() input: SourceDto) {
    return this.access.run(req, true, (tx, actor) =>
      this.service.source(tx, actor, input),
    );
  }
  @Post('sources/:id/grants')
  @ApiOperation({ summary: 'Autorizar finalidade' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUIDv7 único por comando editorial',
  })
  @ApiResponse({ status: 201, schema: commandSchema })
  grant(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: GrantDto,
  ) {
    return this.access.run(req, true, (tx, actor) =>
      this.service.grant(tx, actor, id, input),
    );
  }
  @Post('evidence')
  @ApiOperation({ summary: 'Registrar edição e localização' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUIDv7 único por comando editorial',
  })
  @ApiResponse({ status: 201, schema: commandSchema })
  evidence(@Req() req: IdentityRequest, @Body() input: EvidenceDto) {
    return this.access.run(req, true, (tx, actor) =>
      this.service.evidence(tx, actor, input),
    );
  }
  @Post('revisions')
  @ApiOperation({ summary: 'Submeter revisão com evidências' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUIDv7 único por comando editorial',
  })
  @ApiResponse({ status: 201, schema: commandSchema })
  submit(@Req() req: IdentityRequest, @Body() input: RevisionDto) {
    return this.access.run(req, true, (tx, actor) =>
      this.service.submit(tx, actor, input),
    );
  }
  @Post('revisions/:id/review')
  @ApiOperation({ summary: 'Aprovar ou colocar em quarentena' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUIDv7 único por comando editorial',
  })
  @ApiResponse({ status: 201, schema: commandSchema })
  review(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: ReviewDto,
  ) {
    return this.access.run(req, true, (tx, actor) =>
      this.service.review(tx, actor, id, input),
    );
  }
  @Post('releases')
  @ApiOperation({ summary: 'Publicar manifesto completo' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUIDv7 único por comando editorial',
  })
  @ApiResponse({ status: 201, schema: commandSchema })
  publish(@Req() req: IdentityRequest, @Body() input: PublishDto) {
    return this.access.run(req, true, (tx, actor) =>
      this.service.publish(tx, actor, input),
    );
  }
  @Post('revisions/:id/withdraw')
  @ApiOperation({ summary: 'Retirar revisão e dependentes' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUIDv7 único por comando editorial',
  })
  @ApiResponse({ status: 201, schema: commandSchema })
  withdraw(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: GenerationDto,
  ) {
    return this.access.run(req, true, (tx, actor) =>
      this.service.withdraw(tx, actor, id, input, false),
    );
  }
  @Post('grants/:id/revoke')
  @ApiOperation({ summary: 'Revogar direito e invalidar dependentes' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUIDv7 único por comando editorial',
  })
  @ApiResponse({ status: 201, schema: commandSchema })
  revoke(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: GenerationDto,
  ) {
    return this.access.run(req, true, (tx, actor) =>
      this.service.withdraw(tx, actor, id, input, true),
    );
  }
}
