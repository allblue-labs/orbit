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
  ApiNoContentResponse,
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
import {
  ConnectConversationPageReadModel,
  ConnectConversationReadModel,
  ConnectConversationReportReadModel,
  ConnectMessagePageReadModel,
  ConnectProviderTermsReadModel,
  ConnectSentMessageReadModel,
} from './connect-conversation.contracts';
import {
  AcceptConnectProviderTermsDto,
  ConnectConversationListQueryDto,
  ConnectMessageQueryDto,
  MarkConnectConversationReadDto,
  RegisterConnectPartyDeviceDto,
  ReportConnectConversationDto,
  SendConnectMessageDto,
} from './connect-conversation.dto';
import { ConnectConversationService } from './connect-conversation.service';
import type { ConnectActor } from './connect-profile.service';
import { ConnectProviderTermsService } from './connect-provider-terms.service';

const IDEMPOTENCY = ApiHeader({
  name: 'Idempotency-Key',
  required: true,
  description:
    'Chave única por intenção (8–100 caracteres). Repetir a mesma chave devolve a mensagem já gravada, sem duplicar.',
});

const partyOf = (request: PartyRequest): PartyActor => {
  if (!request.partyActor) throw new UnauthorizedException();
  return request.partyActor;
};

function companyOf(r: IdentityRequest): ConnectActor {
  const identity = r.identity;
  if (!identity?.organizationId)
    throw new ForbiddenException('Organization context required');
  return {
    organizationId: identity.organizationId,
    userId: identity.id,
    businessUnitIds: identity.businessUnitIds,
  };
}

/**
 * Arquivo privado da conversa: nunca uma URL pública. Imagem abre inline;
 * PDF sempre como download, com `nosniff` e sem cache.
 */
function sendFile(
  res: Response,
  file: { body: Buffer; mimeType: string; fileName: string },
): StreamableFile {
  const pdf = file.mimeType === 'application/pdf';
  const ascii = file.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader(
    'Content-Disposition',
    `${pdf ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
  );
  return new StreamableFile(file.body);
}

/**
 * Conversas do consumidor (visitante ou conta), sempre de uma solicitação
 * que ele enviou. Uma conversa por empresa destinatária.
 */
@Public()
@ApiPublicErrors()
@UseGuards(PartyGuard)
@ApiBearerAuth('party')
@ApiTags('Connect — Conversas')
@Controller({ path: 'connect', version: '1' })
export class ConnectPartyConversationsController {
  constructor(private readonly conversations: ConnectConversationService) {}

  @Get('conversations')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectConversationPageReadModel })
  list(@Req() r: PartyRequest, @Query() q: ConnectConversationListQueryDto) {
    return this.conversations.list(
      ConnectConversationService.party(partyOf(r)),
      q,
    );
  }

  @Get('conversations/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectConversationReadModel })
  get(@Req() r: PartyRequest, @Param('id', ParseUUIDv7Pipe) id: string) {
    return this.conversations.get(
      ConnectConversationService.party(partyOf(r)),
      id,
    );
  }

  @Get('conversations/:id/messages')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Histórico paginado (`before`) ou consulta incremental (`after`), em ordem crescente de seq',
  })
  @ApiOkResponse({ type: ConnectMessagePageReadModel })
  messages(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Query() q: ConnectMessageQueryDto,
  ) {
    return this.conversations.messages(
      ConnectConversationService.party(partyOf(r)),
      id,
      q,
    );
  }

  @Post('conversations/:id/messages')
  @IDEMPOTENCY
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ type: ConnectSentMessageReadModel })
  send(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: SendConnectMessageDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.conversations.send(
      ConnectConversationService.party(partyOf(r)),
      id,
      body,
      key,
    );
  }

  @Post('conversations/:id/read')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectConversationReadModel })
  read(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: MarkConnectConversationReadDto,
  ) {
    return this.conversations.markRead(
      ConnectConversationService.party(partyOf(r)),
      id,
      body.seq,
    );
  }

  @Get('conversations/:id/attachments/:attachmentId')
  @ApiProduces('image/webp', 'application/pdf')
  @ApiOkResponse({ description: 'Arquivo privado (sem cache).' })
  async attachment(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Param('attachmentId', ParseUUIDv7Pipe) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendFile(
      res,
      await this.conversations.attachment(
        ConnectConversationService.party(partyOf(r)),
        id,
        attachmentId,
      ),
    );
  }

  @Post('conversations/:id/reports')
  @IDEMPOTENCY
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Denuncia comunicação abusiva' })
  @ApiCreatedResponse({ type: ConnectConversationReportReadModel })
  report(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: ReportConnectConversationDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.conversations.report(
      ConnectConversationService.party(partyOf(r)),
      id,
      body,
      key,
    );
  }

  @Put('devices')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Registra o aparelho para avisos de mensagem (sinalização, sem conteúdo)',
  })
  @ApiNoContentResponse()
  async registerDevice(
    @Req() r: PartyRequest,
    @Body() body: RegisterConnectPartyDeviceDto,
  ) {
    await this.conversations.registerDevice(partyOf(r), body);
  }

  @Delete('devices/:deviceInstanceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async removeDevice(
    @Req() r: PartyRequest,
    @Param('deviceInstanceId') deviceInstanceId: string,
  ) {
    await this.conversations.removeDevice(
      partyOf(r),
      deviceInstanceId.slice(0, 120),
    );
  }
}

const READ = 'connect.request.read';
const RESPOND = 'connect.request.respond';
const MANAGE = 'connect.profile.manage';

/**
 * Conversas da empresa, dentro da caixa de oportunidades. Ler exige
 * `connect.request.read`; escrever exige `connect.request.respond`, a
 * capability do plano e elegibilidade comercial vigente.
 */
@ApiTags('Connect — Conversas')
@Controller({ path: 'connect/company', version: '1' })
export class ConnectCompanyConversationsController {
  constructor(
    private readonly conversations: ConnectConversationService,
    private readonly terms: ConnectProviderTermsService,
  ) {}

  @Get('conversations')
  @MobileManagement('connect')
  @Permissions(READ)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectConversationPageReadModel })
  list(@Req() r: IdentityRequest, @Query() q: ConnectConversationListQueryDto) {
    return this.conversations.list(
      ConnectConversationService.company(companyOf(r)),
      q,
    );
  }

  @Get('opportunities/:id/conversation')
  @MobileManagement('connect')
  @Permissions(READ)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Conversa da oportunidade (destinatário)' })
  @ApiOkResponse({ type: ConnectConversationReadModel })
  byOpportunity(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
  ) {
    return this.conversations.byOpportunity(
      ConnectConversationService.company(companyOf(r)),
      id,
    );
  }

  @Get('conversations/:id/messages')
  @MobileManagement('connect')
  @Permissions(READ)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectMessagePageReadModel })
  messages(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Query() q: ConnectMessageQueryDto,
  ) {
    return this.conversations.messages(
      ConnectConversationService.company(companyOf(r)),
      id,
      q,
    );
  }

  @Post('conversations/:id/messages')
  @MobileManagement('connect')
  @Capabilities(RESPOND)
  @Permissions(RESPOND)
  @IDEMPOTENCY
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Envia mensagem (revalida elegibilidade; a primeira registra ciência implícita)',
  })
  @ApiCreatedResponse({ type: ConnectSentMessageReadModel })
  send(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: SendConnectMessageDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.conversations.send(
      ConnectConversationService.company(companyOf(r)),
      id,
      body,
      key,
    );
  }

  @Post('conversations/:id/read')
  @MobileManagement('connect')
  @Permissions(READ)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectConversationReadModel })
  read(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: MarkConnectConversationReadDto,
  ) {
    return this.conversations.markRead(
      ConnectConversationService.company(companyOf(r)),
      id,
      body.seq,
    );
  }

  @Get('conversations/:id/attachments/:attachmentId')
  @MobileManagement('connect')
  @Permissions(READ)
  @ApiProduces('image/webp', 'application/pdf')
  @ApiOkResponse({
    description: 'Arquivo privado (do consumidor, só com a conversa aberta).',
  })
  async attachment(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Param('attachmentId', ParseUUIDv7Pipe) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendFile(
      res,
      await this.conversations.attachment(
        ConnectConversationService.company(companyOf(r)),
        id,
        attachmentId,
      ),
    );
  }

  @Post('conversations/:id/reports')
  @MobileManagement('connect')
  @Permissions(READ)
  @IDEMPOTENCY
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ type: ConnectConversationReportReadModel })
  report(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: ReportConnectConversationDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.conversations.report(
      ConnectConversationService.company(companyOf(r)),
      id,
      body,
      key,
    );
  }

  @Get('provider-terms')
  @MobileManagement('connect')
  @Permissions(READ)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Versão vigente dos termos do prestador e histórico de aceites',
  })
  @ApiOkResponse({ type: ConnectProviderTermsReadModel })
  providerTerms(@Req() r: IdentityRequest) {
    return this.terms.status(companyOf(r));
  }

  @Post('provider-terms/accept')
  @MobileManagement('connect')
  @Capabilities(MANAGE)
  @Permissions(MANAGE)
  @IDEMPOTENCY
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Aceita a versão vigente (histórico imutável)' })
  @ApiOkResponse({ type: ConnectProviderTermsReadModel })
  acceptTerms(
    @Req() r: IdentityRequest,
    @Body() body: AcceptConnectProviderTermsDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.terms.accept(companyOf(r), body.version, key);
  }
}
