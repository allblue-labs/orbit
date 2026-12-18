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
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { MobileManagement } from '../../common/mobile-management';
import { ApiPublicErrors } from '../../common/public-errors';
import { Permissions, Public } from '../../decorators';
import { ForbiddenException, UnauthorizedException } from '../../exceptions';
import { ParseUUIDv7Pipe } from '../../pipes';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';
import { PartyGuard, type PartyRequest } from '../party/party.guard';
import type { PartyActor } from '../party/party.types';
import { Capabilities } from '../subscription-plans/plan-access';
import { ConnectErpConversionService } from './connect-erp-conversion.service';
import type { ConnectActor } from './connect-profile.service';
import {
  AcceptConnectProposalDto,
  ConnectAcceptResultReadModel,
  ConnectContractListReadModel,
  ConnectContractReadModel,
  ConnectProposalDraftDto,
  ConnectProposalListReadModel,
  ConnectProposalPreviewReadModel,
  ConnectProposalReadModel,
  ConvertConnectContractDto,
  CreateConnectProposalDto,
  DeclineConnectProposalDto,
  RequestProposalAdjustmentDto,
  UpdateConnectContractDto,
  UpdateConnectProposalDto,
  WithdrawConnectProposalDto,
} from './connect-proposal.dto';
import { ConnectProposalService } from './connect-proposal.service';

const IDEMPOTENCY = ApiHeader({
  name: 'Idempotency-Key',
  required: true,
  description:
    'Chave única por intenção (8–100 caracteres). Repetir a mesma chave devolve o mesmo resultado, sem duplicar.',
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const optionalId = (value: string | undefined) =>
  value && UUID.test(value) ? value : undefined;

/**
 * Propostas e contratações do consumidor. Visitante consulta, negocia e
 * recusa; aceitar exige conta Party com e-mail confirmado.
 */
@Public()
@ApiPublicErrors()
@UseGuards(PartyGuard)
@ApiBearerAuth('party')
@ApiTags('Connect — Propostas')
@Controller({ path: 'connect', version: '1' })
export class ConnectPartyProposalsController {
  constructor(private readonly proposals: ConnectProposalService) {}

  @Get('proposals')
  @Header('Cache-Control', 'no-store')
  @ApiQuery({ name: 'requestId', required: false })
  @ApiOperation({
    summary:
      'Propostas recebidas (todas as versões enviadas, mais novas antes)',
  })
  @ApiOkResponse({ type: ConnectProposalListReadModel })
  list(@Req() r: PartyRequest, @Query('requestId') requestId?: string) {
    return this.proposals.partyList(partyOf(r), optionalId(requestId));
  }

  @Get('proposals/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Detalhe comercial; marca como visualizada' })
  @ApiOkResponse({ type: ConnectProposalReadModel })
  detail(@Req() r: PartyRequest, @Param('id', ParseUUIDv7Pipe) id: string) {
    return this.proposals.partyDetail(partyOf(r), id);
  }

  @Post('proposals/:id/decline')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ConnectProposalReadModel })
  decline(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: DeclineConnectProposalDto,
  ) {
    return this.proposals.decline(partyOf(r), id, body);
  }

  @Post('proposals/:id/adjustments')
  @IDEMPOTENCY
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Pede ajustes pela conversa, ligado a esta versão',
  })
  @ApiOkResponse({ type: ConnectProposalReadModel })
  adjust(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: RequestProposalAdjustmentDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.proposals.requestAdjustment(partyOf(r), id, body, key);
  }

  @Post('proposals/:id/accept')
  @IDEMPOTENCY
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Aceita a proposta (conta confirmada; confirmação explícita; uma contratação por solicitação)',
  })
  @ApiOkResponse({ type: ConnectAcceptResultReadModel })
  accept(
    @Req() r: PartyRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: AcceptConnectProposalDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.proposals.accept(partyOf(r), id, body, key);
  }

  @Get('contracts')
  @Header('Cache-Control', 'no-store')
  @ApiQuery({ name: 'requestId', required: false })
  @ApiOkResponse({ type: ConnectContractListReadModel })
  contracts(@Req() r: PartyRequest, @Query('requestId') requestId?: string) {
    return this.proposals.partyContracts(partyOf(r), optionalId(requestId));
  }

  @Get('contracts/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectContractReadModel })
  contract(@Req() r: PartyRequest, @Param('id', ParseUUIDv7Pipe) id: string) {
    return this.proposals.partyContract(partyOf(r), id);
  }
}

const READ = 'connect.request.read';
const PROPOSE = 'connect.proposal.manage';
const CONVERT = 'connect.contract.convert';

/**
 * Propostas e contratações da empresa, dentro da caixa de oportunidades.
 * Ler exige `connect.request.read`; compor, enviar e retirar exigem
 * `connect.proposal.manage`; converter no ERP, `connect.contract.convert`.
 * Agir comercialmente também exige plano elegível e termos aceitos.
 */
@ApiTags('Connect — Propostas')
@Controller({ path: 'connect/company', version: '1' })
export class ConnectCompanyProposalsController {
  constructor(
    private readonly proposals: ConnectProposalService,
    private readonly erp: ConnectErpConversionService,
  ) {}

  @Get('opportunities/:id/proposals')
  @MobileManagement('connect')
  @Permissions(READ)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectProposalListReadModel })
  list(@Req() r: IdentityRequest, @Param('id', ParseUUIDv7Pipe) id: string) {
    return this.proposals.companyList(companyOf(r), id);
  }

  @Get('opportunities/:id/commercial-context')
  @MobileManagement('connect')
  @Permissions(READ)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Contexto comercial versionado (sem dados pessoais) e política de preços vigente',
  })
  context(@Req() r: IdentityRequest, @Param('id', ParseUUIDv7Pipe) id: string) {
    return this.proposals.commercialContext(companyOf(r), id);
  }

  @Post('opportunities/:id/proposals')
  @MobileManagement('connect')
  @Capabilities(PROPOSE)
  @Permissions(PROPOSE)
  @ApiOperation({
    summary:
      'Cria o rascunho da próxima versão (devolve o rascunho existente, se houver)',
  })
  @ApiCreatedResponse({ type: ConnectProposalReadModel })
  create(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: CreateConnectProposalDto,
  ) {
    return this.proposals.createDraft(companyOf(r), id, body);
  }

  @Post('proposals/preview')
  @MobileManagement('connect')
  @Permissions(PROPOSE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Calcula totais e pendências sem gravar' })
  @ApiOkResponse({ type: ConnectProposalPreviewReadModel })
  preview(@Body() body: ConnectProposalDraftDto) {
    return this.proposals.preview(body);
  }

  @Get('proposals/:id')
  @MobileManagement('connect')
  @Permissions(READ)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectProposalReadModel })
  detail(@Req() r: IdentityRequest, @Param('id', ParseUUIDv7Pipe) id: string) {
    return this.proposals.companyDetail(companyOf(r), id);
  }

  @Patch('proposals/:id')
  @MobileManagement('connect')
  @Capabilities(PROPOSE)
  @Permissions(PROPOSE)
  @ApiOkResponse({ type: ConnectProposalReadModel })
  update(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: UpdateConnectProposalDto,
  ) {
    return this.proposals.updateDraft(companyOf(r), id, body);
  }

  @Delete('proposals/:id')
  @MobileManagement('connect')
  @Capabilities(PROPOSE)
  @Permissions(PROPOSE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async remove(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
  ) {
    await this.proposals.deleteDraft(companyOf(r), id);
  }

  @Post('proposals/:id/send')
  @MobileManagement('connect')
  @Capabilities(PROPOSE)
  @Permissions(PROPOSE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Envia o rascunho (substitui a versão vigente; repetir não duplica)',
  })
  @ApiOkResponse({ type: ConnectProposalReadModel })
  send(@Req() r: IdentityRequest, @Param('id', ParseUUIDv7Pipe) id: string) {
    return this.proposals.send(companyOf(r), id);
  }

  @Post('proposals/:id/withdraw')
  @MobileManagement('connect')
  @Capabilities(PROPOSE)
  @Permissions(PROPOSE)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ConnectProposalReadModel })
  withdraw(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: WithdrawConnectProposalDto,
  ) {
    return this.proposals.withdraw(companyOf(r), id, body.reason);
  }

  @Get('contracts')
  @MobileManagement('connect')
  @Permissions(READ)
  @Header('Cache-Control', 'no-store')
  @ApiQuery({ name: 'opportunityId', required: false })
  @ApiOkResponse({ type: ConnectContractListReadModel })
  contracts(
    @Req() r: IdentityRequest,
    @Query('opportunityId') opportunityId?: string,
  ) {
    return this.proposals.companyContracts(companyOf(r), {
      opportunityId: optionalId(opportunityId),
    });
  }

  @Get('contracts/:id')
  @MobileManagement('connect')
  @Permissions(READ)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ConnectContractReadModel })
  contract(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
  ) {
    return this.proposals.companyContract(companyOf(r), id);
  }

  @Post('contracts/:id/stage')
  @MobileManagement('connect')
  @Capabilities(PROPOSE)
  @Permissions(PROPOSE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Agendar, concluir ou cancelar o atendimento' })
  @ApiOkResponse({ type: ConnectContractReadModel })
  stage(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: UpdateConnectContractDto,
  ) {
    return this.proposals.updateContract(companyOf(r), id, body);
  }

  @Post('contracts/:id/erp-conversion')
  @MobileManagement('connect')
  @Capabilities(CONVERT)
  @Permissions(CONVERT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Converte em cliente, orçamento aprovado e (opcional) OS do Orbit; idempotente',
  })
  @ApiOkResponse({ type: ConnectContractReadModel })
  convert(
    @Req() r: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: ConvertConnectContractDto,
  ) {
    return this.erp.convert(companyOf(r), id, body);
  }
}
