import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { MobileManagement } from '../../common/mobile-management';
import { ApiPublicErrors } from '../../common/public-errors';
import { Permissions, Public } from '../../decorators';
import { ForbiddenException, UnauthorizedException } from '../../exceptions';
import { ParseUUIDv7Pipe } from '../../pipes';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';
import { PartyGuard, type PartyRequest } from '../party/party.guard';
import type { PartyActor } from '../party/party.types';
import { Capabilities } from '../subscription-plans/plan-access';
import type { ConnectActor } from './connect-profile.service';
import {
  ConnectInboxQueryDto,
  ConnectRequestAttachmentDto,
  ConnectRequestListQueryDto,
  ConnectRequestVersionDto,
  CreateConnectRequestDto,
  DeclineConnectOpportunityDto,
  SetConnectRequestSiteDto,
  UpdateConnectRequestDto,
} from './connect-request.dto';
import {
  ConnectOpportunityPageReadModel,
  ConnectOpportunityReadModel,
  ConnectRequestFormsReadModel,
  ConnectRequestPageReadModel,
  ConnectRequestReadModel,
} from './connect-request.read-models';
import { ConnectRequestService } from './connect-request.service';

const IDEMPOTENCY = ApiHeader({
  name: 'Idempotency-Key',
  required: true,
  description:
    'Chave única por intenção (8–100 caracteres). Repetir a mesma chave devolve o resultado já gravado.',
});

const partyOf = (request: PartyRequest): PartyActor => {
  if (!request.partyActor) throw new UnauthorizedException();
  return request.partyActor;
};

function sendImage(
  res: Response,
  file: { body: Buffer; mimeType: string },
): StreamableFile {
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', 'inline');
  return new StreamableFile(file.body);
}

/** Formulários por categoria de serviço (público, sem dados pessoais). */
@Public()
@ApiPublicErrors()
@ApiTags('Connect — Solicitações')
@Controller({ path: 'connect', version: '1' })
export class ConnectRequestFormsController {
  constructor(private readonly requests: ConnectRequestService) {}

  @Get('request-forms')
  @Header('Cache-Control', 'public, max-age=3600')
  @ApiOperation({
    summary:
      'Informações adicionais por categoria de serviço e aviso de privacidade',
  })
  @ApiOkResponse({ type: ConnectRequestFormsReadModel })
  forms(): ConnectRequestFormsReadModel {
    return this.requests.forms();
  }
}

/**
 * Solicitações do consumidor (Party visitante ou conta). Nenhuma rota exige
 * conta: a sessão de visitante basta para criar, acompanhar e cancelar.
 */
@Public()
@ApiPublicErrors()
@UseGuards(PartyGuard)
@ApiBearerAuth('party')
@ApiTags('Connect — Solicitações')
@Controller({ path: 'connect/requests', version: '1' })
export class ConnectPartyRequestsController {
  constructor(private readonly requests: ConnectRequestService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectRequestPageReadModel })
  list(@Req() r: PartyRequest, @Query() query: ConnectRequestListQueryDto) {
    return this.requests.list(partyOf(r), query);
  }

  @Post()
  @IDEMPOTENCY
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Cria um rascunho (DIRECT para uma empresa publicada; REGIONAL só rascunho)',
  })
  @ApiCreatedResponse({ type: ConnectRequestReadModel })
  create(
    @Req() r: PartyRequest,
    @Body() body: CreateConnectRequestDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.requests.create(partyOf(r), body, key);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectRequestReadModel })
  get(@Req() r: PartyRequest, @Param('id', ParseUUIDv7Pipe) id: string) {
    return this.requests.get(partyOf(r), id);
  }

  @Patch(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Edita o rascunho (concorrência otimista)' })
  @ApiOkResponse({ type: ConnectRequestReadModel })
  update(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: UpdateConnectRequestDto,
  ) {
    return this.requests.update(partyOf(r), id, body);
  }

  @Put(':id/site')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Local do atendimento (pino ou GPS). Nunca compartilhado com a empresa.',
  })
  @ApiOkResponse({ type: ConnectRequestReadModel })
  site(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: SetConnectRequestSiteDto,
  ) {
    return this.requests.setSite(partyOf(r), id, body);
  }

  @Post(':id/attachments')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Anexa uma foto ao rascunho (até 4)' })
  @ApiCreatedResponse({ type: ConnectRequestReadModel })
  attach(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: ConnectRequestAttachmentDto,
  ) {
    return this.requests.addAttachment(
      partyOf(r),
      id,
      body.expectedVersion,
      body.dataUri,
    );
  }

  @Delete(':id/attachments/:attachmentId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectRequestReadModel })
  detach(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Param('attachmentId', ParseUUIDv7Pipe) attachmentId: string,
    @Query() q: ConnectRequestVersionDto,
  ) {
    return this.requests.removeAttachment(
      partyOf(r),
      id,
      attachmentId,
      q.expectedVersion,
    );
  }

  @Get(':id/attachments/:attachmentId')
  @ApiProduces('image/webp')
  @ApiOkResponse({ description: 'Conteúdo da foto (privado, sem cache).' })
  async attachment(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Param('attachmentId', ParseUUIDv7Pipe) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendImage(
      res,
      await this.requests.consumerAttachment(partyOf(r), id, attachmentId),
    );
  }

  @Post(':id/submit')
  @IDEMPOTENCY
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Envia à empresa, revalidando publicação, elegibilidade, catálogo e cobertura',
  })
  @ApiOkResponse({ type: ConnectRequestReadModel })
  submit(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: ConnectRequestVersionDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.requests.submit(partyOf(r), id, body.expectedVersion, key);
  }

  @Post(':id/cancel')
  @IDEMPOTENCY
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectRequestReadModel })
  cancel(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: ConnectRequestVersionDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.requests.cancel(partyOf(r), id, body.expectedVersion, key);
  }
}

const READ = 'connect.request.read';
const RESPOND = 'connect.request.respond';

/**
 * Caixa de oportunidades da empresa (portal web e app profissional). Não é
 * CRM: nada vira cliente, orçamento ou OS automaticamente.
 */
@ApiTags('Connect — Oportunidades')
@Controller({ path: 'connect/company/opportunities', version: '1' })
export class ConnectCompanyOpportunitiesController {
  constructor(private readonly requests: ConnectRequestService) {}

  @Get()
  @MobileManagement('connect')
  @Permissions(READ)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectOpportunityPageReadModel })
  inbox(@Req() r: IdentityRequest, @Query() q: ConnectInboxQueryDto) {
    return this.requests.inbox(this.actor(r), q);
  }

  @Get(':id')
  @MobileManagement('connect')
  @Permissions(READ)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Detalhe e histórico; marca como visualizada' })
  @ApiOkResponse({ type: ConnectOpportunityReadModel })
  detail(@Req() r: IdentityRequest, @Param('id', ParseUUIDv7Pipe) id: string) {
    return this.requests.opportunity(this.actor(r), id);
  }

  @Get(':id/attachments/:attachmentId')
  @MobileManagement('connect')
  @Permissions(READ)
  @ApiProduces('image/webp')
  @ApiOkResponse({
    description: 'Foto (só enquanto a oportunidade está ativa).',
  })
  async attachment(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Param('attachmentId', ParseUUIDv7Pipe) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendImage(
      res,
      await this.requests.companyAttachment(this.actor(r), id, attachmentId),
    );
  }

  @Post(':id/acknowledge')
  @MobileManagement('connect')
  @Capabilities(RESPOND)
  @Permissions(RESPOND)
  @IDEMPOTENCY
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Registra ciência (revalida a elegibilidade comercial)',
  })
  @ApiOkResponse({ type: ConnectOpportunityReadModel })
  acknowledge(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: ConnectRequestVersionDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.requests.acknowledge(
      this.actor(r),
      id,
      body.expectedVersion,
      key,
    );
  }

  @Post(':id/decline')
  @MobileManagement('connect')
  @Capabilities(RESPOND)
  @Permissions(RESPOND)
  @IDEMPOTENCY
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ConnectOpportunityReadModel })
  decline(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: DeclineConnectOpportunityDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.requests.decline(this.actor(r), id, body, key);
  }

  private actor(r: IdentityRequest): ConnectActor {
    const identity = r.identity;
    if (!identity?.organizationId)
      throw new ForbiddenException('Organization context required');
    return {
      organizationId: identity.organizationId,
      userId: identity.id,
      businessUnitIds: identity.businessUnitIds,
    };
  }
}
