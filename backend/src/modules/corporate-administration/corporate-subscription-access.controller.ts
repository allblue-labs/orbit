import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Public } from '../../decorators';
import {
  CorporateCaller,
  CorporateCapabilityGuard,
  RequiresCorporateCapability,
  TechnicalAuthenticationGuard,
  type CorporateCall,
} from './corporate-access.guard';
import { corporateValidation } from './corporate-request';
import {
  CheckoutLinkDto,
  GrantAccessDto,
} from './corporate-subscription-access.dto';
import { CorporateSubscriptionAccessService } from './corporate-subscription-access.service';
import {
  SUBSCRIPTIONS_CHECKOUT_LINK,
  SUBSCRIPTIONS_GRANT_ACCESS,
  SUBSCRIPTIONS_READ,
} from './technical-credential.service';

/** ADM-11 phase 2: subscriptions assigned by a corporate administrator. */
@Public()
@UseGuards(TechnicalAuthenticationGuard, CorporateCapabilityGuard)
@Controller({ path: 'corporate-admin/organizations', version: '1' })
export class CorporateSubscriptionAccessController {
  constructor(private readonly access: CorporateSubscriptionAccessService) {}

  @Get(':id/subscription/access')
  @RequiresCorporateCapability(SUBSCRIPTIONS_READ)
  read(
    @CorporateCaller() call: CorporateCall,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-nexus-administrator-id') reference: unknown,
  ) {
    return this.access.access(call, reference, id.toLowerCase());
  }

  @Post(':id/subscription/access')
  @HttpCode(200)
  @RequiresCorporateCapability(SUBSCRIPTIONS_GRANT_ACCESS)
  grant(
    @CorporateCaller() call: CorporateCall,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-nexus-administrator-id') reference: unknown,
    @Headers('idempotency-key') key: unknown,
    @Body(corporateValidation) input: GrantAccessDto,
  ) {
    return this.access.grant(call, reference, id.toLowerCase(), key, input);
  }

  @Post(':id/subscription/checkout-link')
  @HttpCode(200)
  @RequiresCorporateCapability(SUBSCRIPTIONS_CHECKOUT_LINK)
  checkoutLink(
    @CorporateCaller() call: CorporateCall,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-nexus-administrator-id') reference: unknown,
    @Headers('idempotency-key') key: unknown,
    @Body(corporateValidation) input: CheckoutLinkDto,
  ) {
    return this.access.checkoutLink(
      call,
      reference,
      id.toLowerCase(),
      key,
      input,
    );
  }
}
