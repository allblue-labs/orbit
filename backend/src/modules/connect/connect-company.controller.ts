import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { MobileManagement } from '../../common/mobile-management';
import { Permissions, Surfaces } from '../../decorators';
import { EntityNotFoundException, ForbiddenException } from '../../exceptions';
import { ParseUUIDv7Pipe } from '../../pipes';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';
import { Capabilities } from '../subscription-plans/plan-access';
import {
  ConnectEvidenceDto,
  ConnectLogoDto,
  ConnectTransitionDto,
  ConnectUnitQueryDto,
  CreateConnectProfileDto,
  ExpectedVersionDto,
  ReplaceConnectCertificationsDto,
  ReplaceConnectCoverageDto,
  ReplaceConnectLocationsDto,
  ReplaceConnectServicesDto,
  UpdateConnectProfileDto,
} from './connect-profile.dto';
import {
  ConnectCompanyProfileReadModel,
  ConnectEligibilityReadModel,
  ConnectPreviewReadModel,
  ConnectTransitionReadModel,
} from './connect-profile.read-models';
import {
  ConnectProfileService,
  type ConnectActor,
  type ConnectTransitionAction,
} from './connect-profile.service';

const READ = 'connect.profile.read';
const MANAGE = 'connect.profile.manage';
const LOCATION = 'connect.profile.location.manage';

/**
 * Presença comercial da empresa no Orbit Connect (CN-02).
 *
 * Portal web e app profissional usam as mesmas rotas. Localização e áreas
 * de atendimento são escritas só pelo app (`@Surfaces('MOBILE')`): o portal
 * web não tem mapa e recebe 403 nessas escritas.
 */
@ApiTags('Connect — Empresa')
@Controller({ path: 'connect/company', version: '1' })
export class ConnectCompanyController {
  constructor(private readonly connect: ConnectProfileService) {}

  @Get('eligibility')
  @MobileManagement('connect')
  @Permissions(READ)
  @ApiOperation({ summary: 'Elegibilidade e estado de adesão da unidade' })
  @ApiOkResponse({ type: ConnectEligibilityReadModel })
  eligibility(@Req() r: IdentityRequest, @Query() q: ConnectUnitQueryDto) {
    return this.connect.eligibilityFor(this.actor(r), q.businessUnitId);
  }

  @Get('profile')
  @MobileManagement('connect')
  @Permissions(READ)
  @ApiOkResponse({ type: ConnectCompanyProfileReadModel })
  profile(@Req() r: IdentityRequest, @Query() q: ConnectUnitQueryDto) {
    return this.connect.get(this.actor(r), q.businessUnitId);
  }

  @Post('profile')
  @MobileManagement('connect')
  @Capabilities(MANAGE)
  @Permissions(MANAGE)
  @ApiOperation({
    summary:
      'Aderir: cria o rascunho (idempotente; repetir devolve o existente)',
  })
  @ApiOkResponse({ type: ConnectCompanyProfileReadModel })
  @HttpCode(HttpStatus.OK)
  create(@Req() r: IdentityRequest, @Body() body: CreateConnectProfileDto) {
    return this.connect.create(this.actor(r), body.businessUnitId);
  }

  @Patch('profile')
  @MobileManagement('connect')
  @Capabilities(MANAGE)
  @Permissions(MANAGE)
  @ApiOkResponse({ type: ConnectCompanyProfileReadModel })
  update(
    @Req() r: IdentityRequest,
    @Query() q: ConnectUnitQueryDto,
    @Body() body: UpdateConnectProfileDto,
  ) {
    return this.connect.update(this.actor(r), q.businessUnitId, body);
  }

  @Put('profile/logo')
  @MobileManagement('connect')
  @Capabilities(MANAGE)
  @Permissions(MANAGE)
  @ApiOkResponse({ type: ConnectCompanyProfileReadModel })
  setLogo(
    @Req() r: IdentityRequest,
    @Query() q: ConnectUnitQueryDto,
    @Body() body: ConnectLogoDto,
  ) {
    return this.connect.setLogo(
      this.actor(r),
      q.businessUnitId,
      body.expectedVersion,
      body.dataUri,
    );
  }

  @Delete('profile/logo')
  @MobileManagement('connect')
  @Capabilities(MANAGE)
  @Permissions(MANAGE)
  @ApiOkResponse({ type: ConnectCompanyProfileReadModel })
  removeLogo(
    @Req() r: IdentityRequest,
    @Query() q: ConnectUnitQueryDto,
    @Query() v: ExpectedVersionDto,
  ) {
    return this.connect.setLogo(
      this.actor(r),
      q.businessUnitId,
      v.expectedVersion,
      null,
    );
  }

  @Put('profile/services')
  @MobileManagement('connect')
  @Capabilities(MANAGE)
  @Permissions(MANAGE)
  @ApiOkResponse({ type: ConnectCompanyProfileReadModel })
  services(
    @Req() r: IdentityRequest,
    @Query() q: ConnectUnitQueryDto,
    @Body() body: ReplaceConnectServicesDto,
  ) {
    return this.connect.replaceServices(this.actor(r), q.businessUnitId, body);
  }

  @Put('profile/certifications')
  @MobileManagement('connect')
  @Capabilities(MANAGE)
  @Permissions(MANAGE)
  @ApiOkResponse({ type: ConnectCompanyProfileReadModel })
  certifications(
    @Req() r: IdentityRequest,
    @Query() q: ConnectUnitQueryDto,
    @Body() body: ReplaceConnectCertificationsDto,
  ) {
    return this.connect.replaceCertifications(
      this.actor(r),
      q.businessUnitId,
      body,
    );
  }

  @Put('profile/certifications/:id/evidence')
  @MobileManagement('connect')
  @Capabilities(MANAGE)
  @Permissions(MANAGE)
  @ApiOperation({
    summary: 'Evidência privada de uma certificação declarada',
  })
  evidence(
    @Req() r: IdentityRequest,
    @Query() q: ConnectUnitQueryDto,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() body: ConnectEvidenceDto,
  ) {
    return this.connect.setEvidence(
      this.actor(r),
      q.businessUnitId,
      id,
      body.dataUri,
    );
  }

  @Put('profile/locations')
  @Surfaces('MOBILE')
  @MobileManagement('connect')
  @Capabilities(LOCATION)
  @Permissions(LOCATION)
  @ApiOperation({
    summary:
      'Pontos comerciais (só pelo app): pino no mapa ou GPS autorizado, nunca geocodificação',
  })
  @ApiOkResponse({ type: ConnectCompanyProfileReadModel })
  locations(
    @Req() r: IdentityRequest,
    @Query() q: ConnectUnitQueryDto,
    @Body() body: ReplaceConnectLocationsDto,
  ) {
    return this.connect.replaceLocations(
      this.mobileActor(r),
      q.businessUnitId,
      body.expectedVersion,
      body.locations,
    );
  }

  @Put('profile/coverage')
  @Surfaces('MOBILE')
  @MobileManagement('connect')
  @Capabilities(LOCATION)
  @Permissions(LOCATION)
  @ApiOperation({ summary: 'Áreas de atendimento (só pelo app)' })
  @ApiOkResponse({ type: ConnectCompanyProfileReadModel })
  coverage(
    @Req() r: IdentityRequest,
    @Query() q: ConnectUnitQueryDto,
    @Body() body: ReplaceConnectCoverageDto,
  ) {
    return this.connect.replaceCoverage(
      this.mobileActor(r),
      q.businessUnitId,
      body.expectedVersion,
      body.areas,
    );
  }

  @Get('regions')
  @MobileManagement('connect')
  @Permissions(READ)
  @ApiOperation({ summary: 'Regiões de referência para cobertura' })
  regions() {
    return this.connect.regions();
  }

  @Get('profile/preview')
  @MobileManagement('connect')
  @Permissions(READ)
  @ApiOkResponse({ type: ConnectPreviewReadModel })
  preview(@Req() r: IdentityRequest, @Query() q: ConnectUnitQueryDto) {
    return this.connect.preview(this.actor(r), q.businessUnitId);
  }

  @Get('profile/history')
  @MobileManagement('connect')
  @Permissions(READ)
  @ApiOkResponse({ type: [ConnectTransitionReadModel] })
  history(@Req() r: IdentityRequest, @Query() q: ConnectUnitQueryDto) {
    return this.connect.history(this.actor(r), q.businessUnitId);
  }

  @Post('profile/:action')
  @MobileManagement('connect')
  @Capabilities(MANAGE)
  @Permissions(MANAGE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Transição de estado: publish | pause | resume | unpublish (auditada, idempotente com Idempotency-Key)',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @ApiOkResponse({ type: ConnectCompanyProfileReadModel })
  transition(
    @Req() r: IdentityRequest,
    @Param('action') action: string,
    @Query() q: ConnectUnitQueryDto,
    @Body() body: ConnectTransitionDto,
    @Headers('idempotency-key') key?: string,
  ) {
    if (!['publish', 'pause', 'resume', 'unpublish'].includes(action))
      throw new EntityNotFoundException('ConnectProfileAction', action);
    return this.connect.transition(
      this.actor(r),
      q.businessUnitId,
      action as ConnectTransitionAction,
      body,
      key,
    );
  }

  /**
   * `@Surfaces('MOBILE')` confere o que o papel pode usar; a escrita
   * geográfica exige também que ESTA sessão seja do app, onde há mapa e
   * GPS. Uma sessão web do mesmo usuário recebe 403.
   */
  private mobileActor(r: IdentityRequest): ConnectActor {
    if (r.sessionClient !== 'MOBILE')
      throw new ForbiddenException(
        'Localização e áreas de atendimento são definidas pelo aplicativo.',
      );
    return this.actor(r);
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
