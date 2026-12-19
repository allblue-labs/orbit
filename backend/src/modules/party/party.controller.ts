import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ApiPublicErrors } from '../../common/public-errors';
import { Public } from '../../decorators';
import { UnauthorizedException } from '../../exceptions';
import {
  CompletePartyAccountDto,
  CreatePartyGuestSessionDto,
  PartyPlatformDto,
  PartyRefreshDto,
  RequestPartyAccountChallengeDto,
  SavePartyPreferencesDto,
} from './party.dto';
import { PartyGuard, type PartyRequest } from './party.guard';
import {
  PartyAccountChallengeReadModel,
  PartyAccountCompletionReadModel,
  PartyAttestationChallengeReadModel,
  PartyMeReadModel,
  PartySessionReadModel,
} from './party.read-models';
import { PartyService } from './party.service';
import type { PartyActor } from './party.types';

const actorOf = (request: PartyRequest): PartyActor => {
  if (!request.partyActor) throw new UnauthorizedException();
  return request.partyActor;
};

/**
 * Sessões do Party. Públicas: a navegação do Connect não exige login, e a
 * sessão de visitante só é criada quando o app precisa guardar algo.
 * Limites por IP e por credencial ficam no middleware de rotas sensíveis.
 */
@Public()
@ApiPublicErrors()
@ApiTags('Party Sessions')
@Controller({ path: 'party', version: '1' })
export class PartySessionsController {
  constructor(private readonly party: PartyService) {}

  @Post('attestation/challenges')
  @Header('Cache-Control', 'no-store')
  @ApiBody({ type: PartyPlatformDto })
  @ApiCreatedResponse({ type: PartyAttestationChallengeReadModel })
  attestationChallenge(
    @Body() input: PartyPlatformDto,
  ): Promise<PartyAttestationChallengeReadModel> {
    return this.party.createAttestationChallenge(input.platform);
  }

  @Post('sessions/guest')
  @Header('Cache-Control', 'no-store')
  @ApiBody({ type: CreatePartyGuestSessionDto })
  @ApiCreatedResponse({ type: PartySessionReadModel })
  guest(
    @Body() input: CreatePartyGuestSessionDto,
  ): Promise<PartySessionReadModel> {
    return this.party.createGuestSession(input);
  }

  @Post('sessions/refresh')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiBody({ type: PartyRefreshDto })
  @ApiOkResponse({ type: PartySessionReadModel })
  refresh(@Body() input: PartyRefreshDto): Promise<PartySessionReadModel> {
    return this.party.refresh(input.refreshToken);
  }

  @Post('sessions/logout')
  @UseGuards(PartyGuard)
  @ApiBearerAuth('party')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  logout(@Req() request: PartyRequest): Promise<void> {
    return this.party.logout(actorOf(request));
  }
}

@Public()
@ApiPublicErrors()
@UseGuards(PartyGuard)
@ApiBearerAuth('party')
@ApiTags('Party')
@Controller({ path: 'party/me', version: '1' })
export class PartyMeController {
  constructor(private readonly party: PartyService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: PartyMeReadModel })
  me(@Req() request: PartyRequest): Promise<PartyMeReadModel> {
    return this.party.me(actorOf(request));
  }

  @Put('preferences')
  @Header('Cache-Control', 'no-store')
  @ApiBody({ type: SavePartyPreferencesDto })
  @ApiOkResponse({ type: PartyMeReadModel })
  preferences(
    @Req() request: PartyRequest,
    @Body() input: SavePartyPreferencesDto,
  ): Promise<PartyMeReadModel> {
    return this.party.savePreferences(actorOf(request), input);
  }

  /** Eliminação dos dados pessoais a pedido do titular (LGPD art. 18, VI). */
  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  erase(@Req() request: PartyRequest): Promise<void> {
    return this.party.erase(actorOf(request));
  }
}

@Public()
@ApiPublicErrors()
@UseGuards(PartyGuard)
@ApiBearerAuth('party')
@ApiTags('Party Accounts')
@Controller({ path: 'party/accounts', version: '1' })
export class PartyAccountsController {
  constructor(private readonly party: PartyService) {}

  @Post('challenges')
  @HttpCode(HttpStatus.ACCEPTED)
  @Header('Cache-Control', 'no-store')
  @ApiBody({ type: RequestPartyAccountChallengeDto })
  @ApiAcceptedResponse({ type: PartyAccountChallengeReadModel })
  challenge(
    @Req() request: PartyRequest,
    @Body() input: RequestPartyAccountChallengeDto,
  ): Promise<PartyAccountChallengeReadModel> {
    return this.party.requestAccountChallenge(actorOf(request), input.email);
  }

  @Post('complete')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiBody({ type: CompletePartyAccountDto })
  @ApiOkResponse({ type: PartyAccountCompletionReadModel })
  complete(
    @Req() request: PartyRequest,
    @Body() input: CompletePartyAccountDto,
  ): Promise<PartyAccountCompletionReadModel> {
    return this.party.completeAccount(actorOf(request), input);
  }
}
