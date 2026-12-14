import { TenantRecovery } from '../../tenant-operations/tenant-operation.policy';
import {
  Body,
  Controller,
  HttpCode,
  Header,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  requestClientIp,
  trustedForwardedClientIp,
} from '../../../common/trusted-client-origin';
import { ApiPublicErrors } from '../../../common/public-errors';
import { Public, Surfaces } from '../../../decorators';
import { AuthenticationService } from '../application/authentication.service';
import { PasswordRecoveryService } from '../application/password-recovery.service';
import { RegistrationService } from '../application/registration.service';
import { RegistrationProtectionService } from '../application/registration-protection.service';
import type { IdentityRequest } from '../infrastructure/jwt-authentication.guard';
import { IdentityReadModelMapper } from '../identity.mapper';
import { PlatformMfaSetup } from '../platform-mfa-setup.decorator';
import {
  ForgotPasswordDto,
  LoginDto,
  LogoutDto,
  RefreshTokenDto,
  RegisterOrganizationDto,
  ResetPasswordDto,
  ResetPasswordTokenDto,
} from './dto/identity.dto';

@ApiTags('Identity')
@ApiPublicErrors()
@Controller('identity')
export class AuthController {
  constructor(
    private readonly authentication: AuthenticationService,
    private readonly recovery: PasswordRecoveryService,
    private readonly registration: RegistrationService,
    private readonly readModels: IdentityReadModelMapper,
    private readonly registrationProtection: RegistrationProtectionService,
  ) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body() input: RegisterOrganizationDto,
    @Req() request: IdentityRequest,
  ) {
    await this.registrationProtection.check(
      input.email,
      input['cf-turnstile-response'],
      trustedForwardedClientIp(request) ?? undefined,
    );
    delete input['cf-turnstile-response'];
    return this.registration.register(input, {
      client: input.client,
      deviceId: input.deviceId,
      userAgent: request.header('user-agent'),
      ipAddress: requestClientIp(request),
    });
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() input: LoginDto, @Req() request: IdentityRequest) {
    const session = await this.authentication.login(
      input.email,
      input.password,
      input.mfaCode,
      {
        client: input.client,
        deviceId: input.deviceId,
        userAgent: request.header('user-agent'),
        ipAddress: requestClientIp(request),
      },
    );
    return this.readModels.session(session);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Body() input: RefreshTokenDto) {
    return this.readModels.session(
      await this.authentication.refresh(input.refreshToken),
    );
  }

  @TenantRecovery('identity')
  @PlatformMfaSetup()
  @Post('logout')
  @Surfaces('WEB', 'MOBILE', 'API')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@Body() input: LogoutDto, @Req() request: IdentityRequest) {
    return this.authentication.logout(
      request.identity?.sessionId,
      input.refreshToken,
      request.identity?.id,
    );
  }

  @Public()
  @Post('password/forgot')
  @HttpCode(HttpStatus.ACCEPTED)
  async forgotPassword(@Body() input: ForgotPasswordDto) {
    await this.recovery.request(input.email);
    return {
      message:
        'Se a conta existir, as instruções de recuperação serão enviadas por e-mail.',
    };
  }

  @Public()
  @Post('password/reset/validate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  validateResetPassword(@Body() input: ResetPasswordTokenDto) {
    return this.recovery.validate(input.token);
  }

  @Public()
  @Post('password/reset')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  resetPassword(@Body() input: ResetPasswordDto) {
    return this.recovery.reset(input.token, input.password);
  }
}
