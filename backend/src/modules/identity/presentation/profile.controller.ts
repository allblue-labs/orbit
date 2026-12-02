import { TenantRecovery } from '../../tenant-operations/tenant-operation.policy';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ApiPublicErrors } from '../../../common/public-errors';
import { requestClientIp } from '../../../common/trusted-client-origin';
import {
  SECURITY_CONFIRMATION_HEADER,
  SecurityConfirmation,
  SecurityConfirmationDto,
} from '../../../common/biometrics/security-confirmation';
import { Surfaces } from '../../../decorators';
import { ForbiddenException } from '../../../exceptions';
import { ParseUUIDv7Pipe } from '../../../pipes';
import { AuthenticationService } from '../application/authentication.service';
import { MfaService } from '../application/mfa.service';
import { AvatarService } from '../application/avatar.service';
import { ProfileService } from '../application/profile.service';
import { IsBoolean } from 'class-validator';
import { AccountNoticesService } from '../../email/account-notices.service';
import type { IdentityRequest } from '../infrastructure/jwt-authentication.guard';
import { IdentityReadModelMapper } from '../identity.mapper';
import { PlatformMfaSetup } from '../platform-mfa-setup.decorator';
import {
  ActivateAvatarDto,
  ChangePasswordDto,
  EnableMfaDto,
  ReserveAvatarUploadDto,
  UpdateProfileDto,
} from './dto/identity.dto';

class PromotionEmailPreferenceDto {
  @IsBoolean()
  enabled!: boolean;
}

@ApiTags('Identity Profile')
@ApiPublicErrors()
@Controller('identity/me')
@Surfaces('WEB', 'MOBILE', 'API')
export class ProfileController {
  constructor(
    private readonly profiles: ProfileService,
    private readonly authentication: AuthenticationService,
    private readonly mfa: MfaService,
    private readonly avatars: AvatarService,
    private readonly readModels: IdentityReadModelMapper,
    private readonly confirmation: SecurityConfirmation,
    private readonly notices: AccountNoticesService,
  ) {}

  @TenantRecovery('identity')
  @PlatformMfaSetup()
  @Get()
  async get(@Req() request: IdentityRequest) {
    return this.readModels.profile(
      await this.profiles.get(
        request.identity!.id,
        request.identity!.organizationId,
      ),
    );
  }

  /** Current server-resolved access; no token or credential material. */
  @TenantRecovery('identity')
  @PlatformMfaSetup()
  @Get('access')
  access(@Req() request: IdentityRequest) {
    const identity = request.identity!;
    return {
      isOwner: identity.isOrganizationOwner,
      roles: identity.roles,
      permissions: identity.permissions,
      ...(identity.platformMfaRequired ? { platformMfaRequired: true } : {}),
      surfaceAccess: identity.allowedSurfaces,
      unitIds: identity.businessUnitIds,
    };
  }

  @Patch()
  async update(
    @Req() request: IdentityRequest,
    @Body() input: UpdateProfileDto,
  ) {
    return this.readModels.profile(
      await this.profiles.update(request.identity!.id, input),
    );
  }

  @TenantRecovery('identity')
  @Get('promotion-email')
  promotionEmail(@Req() request: IdentityRequest) {
    return this.notices.promotionPreference(request.identity!.id);
  }

  @TenantRecovery('identity')
  @Put('promotion-email')
  setPromotionEmail(
    @Req() request: IdentityRequest,
    @Body() input: PromotionEmailPreferenceDto,
  ) {
    return this.notices.promotionPreference(
      request.identity!.id,
      input.enabled,
    );
  }

  /* ---------------------------------------------------------------- */
  /* Foto de perfil                                                    */
  /* ---------------------------------------------------------------- */

  /**
   * A foto atual, com endereço temporário.
   *
   * Separada do `GET /identity/me` de propósito: a URL assinada expira, e
   * embuti-la no perfil obrigaria a recarregar o perfil inteiro só para
   * renovar o endereço de uma imagem.
   */
  @Get('avatar')
  avatar(@Req() request: IdentityRequest) {
    return this.avatars.view(this.actor(request));
  }

  @Post('avatar/uploads')
  reserveAvatar(
    @Req() request: IdentityRequest,
    @Body() input: ReserveAvatarUploadDto,
  ) {
    return this.avatars.reserveUpload(this.actor(request), input);
  }

  @Put('avatar')
  activateAvatar(
    @Req() request: IdentityRequest,
    @Body() input: ActivateAvatarDto,
  ) {
    return this.avatars.activate(this.actor(request), input.storageObjectId);
  }

  @Delete('avatar')
  @HttpCode(HttpStatus.OK)
  removeAvatar(@Req() request: IdentityRequest) {
    return this.avatars.remove(this.actor(request));
  }

  /**
   * Quem está pedindo, e por qual organização.
   *
   * A organização importa porque o arquivo é do inquilino: é ela que a RLS
   * exige para que a foto seja alcançável.
   */
  private actor(request: IdentityRequest): {
    id: string;
    organizationId: string;
  } {
    const identity = request.identity;
    if (!identity?.organizationId)
      throw new ForbiddenException('Contexto de organização obrigatório');
    return { id: identity.id, organizationId: identity.organizationId };
  }

  /**
   * Troca da própria senha.
   *
   * Revoga as demais sessões e mantém a atual — se a senha mudou, quem estava
   * com a antiga não deve continuar dentro, mas quem acabou de trocá-la não
   * deve ser expulso da tela.
   */
  @TenantRecovery('identity')
  @PlatformMfaSetup()
  @Post('password')
  @HttpCode(HttpStatus.NO_CONTENT)
  changePassword(
    @Req() request: IdentityRequest,
    @Body() input: ChangePasswordDto,
  ) {
    return this.profiles.changePassword(
      request.identity!.id,
      input,
      request.identity!.sessionId,
    );
  }

  @TenantRecovery('identity')
  @PlatformMfaSetup()
  @Get('sessions')
  async sessions(@Req() request: IdentityRequest) {
    return (await this.authentication.listSessions(request.identity!.id)).map(
      (session) => this.readModels.deviceSession(session),
    );
  }

  @TenantRecovery('identity')
  @PlatformMfaSetup()
  @Delete('sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeSession(
    @Req() request: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) sessionId: string,
  ) {
    return this.authentication.revokeSession(request.identity!.id, sessionId);
  }

  @TenantRecovery('identity')
  @PlatformMfaSetup()
  @Post('security-confirmation')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  confirmSecurityChange(
    @Req() request: IdentityRequest,
    @Body() input: SecurityConfirmationDto,
  ) {
    const identity = request.identity!;
    return this.confirmation.issue(
      {
        audience: 'team',
        userId: identity.id,
        sessionId: identity.sessionId,
        origin: requestClientIp(request),
      },
      input,
      () =>
        this.authentication.confirmSecurityChange(
          identity.id,
          input.currentPassword,
          input.mfaCode,
        ),
    );
  }

  @TenantRecovery('identity')
  @PlatformMfaSetup()
  @Post('mfa/enrollment')
  @Header('Cache-Control', 'no-store')
  beginMfa(@Req() request: IdentityRequest) {
    return this.profiles
      .email(request.identity!.id)
      .then((email) => this.mfa.beginEnrollment(request.identity!.id, email));
  }

  @TenantRecovery('identity')
  @PlatformMfaSetup()
  @Post('mfa/enable')
  @Header('Cache-Control', 'no-store')
  async enableMfa(
    @Req() request: IdentityRequest,
    @Body() input: EnableMfaDto,
  ) {
    await this.confirmation.consume(
      'team',
      request.identity!.sessionId,
      'MFA_ENABLE',
      request.header(SECURITY_CONFIRMATION_HEADER),
    );
    return this.mfa.enable(request.identity!.id, input.factorId, input.code);
  }

  @TenantRecovery('identity')
  @Delete('mfa')
  @HttpCode(HttpStatus.NO_CONTENT)
  async disableMfa(@Req() request: IdentityRequest) {
    await this.confirmation.consume(
      'team',
      request.identity!.sessionId,
      'MFA_DISABLE',
      request.header(SECURITY_CONFIRMATION_HEADER),
    );
    return this.mfa.disable(request.identity!.id);
  }
}
