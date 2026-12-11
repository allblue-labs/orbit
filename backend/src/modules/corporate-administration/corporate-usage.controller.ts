import { Controller, Get, Headers, Query, UseGuards } from '@nestjs/common';
import { Public } from '../../decorators';
import {
  CorporateCaller,
  CorporateCapabilityGuard,
  RequiresCorporateCapability,
  TechnicalAuthenticationGuard,
  type CorporateCall,
} from './corporate-access.guard';
import { corporateValidation } from './corporate-request';
import { UsageOrganizationsDto, UsagePlansDto } from './corporate-usage.dto';
import { CorporateUsageService } from './corporate-usage.service';
import { ANALYTICS_USAGE_READ } from './technical-credential.service';

@Public()
@UseGuards(TechnicalAuthenticationGuard, CorporateCapabilityGuard)
@Controller({ path: 'corporate-admin/analytics/usage', version: '1' })
export class CorporateUsageController {
  constructor(private readonly usage: CorporateUsageService) {}

  /** Uso de cada organização num mês, com limites do plano e alertas. */
  @Get('organizations')
  @RequiresCorporateCapability(ANALYTICS_USAGE_READ)
  organizations(
    @CorporateCaller() call: CorporateCall,
    @Headers('x-nexus-administrator-id') reference: unknown,
    @Query(corporateValidation) query: UsageOrganizationsDto,
  ) {
    return this.usage.organizations(call, reference, query);
  }

  /** Resumo mensal por plano: técnicos, OS, PMOC, RVT e quem está no limite. */
  @Get('plans')
  @RequiresCorporateCapability(ANALYTICS_USAGE_READ)
  plans(
    @CorporateCaller() call: CorporateCall,
    @Headers('x-nexus-administrator-id') reference: unknown,
    @Query(corporateValidation) query: UsagePlansDto,
  ) {
    return this.usage.plans(call, reference, query);
  }
}
