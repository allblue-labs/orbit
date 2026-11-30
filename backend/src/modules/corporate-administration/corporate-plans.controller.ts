import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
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
  CreatePlanDto,
  PLAN_CODE,
  PlanVersionDto,
  UpdatePlanDto,
} from './corporate-plans.dto';
import { CorporatePlansService } from './corporate-plans.service';
import {
  PLANS_ARCHIVE,
  PLANS_MANAGE,
  PLANS_READ,
} from './technical-credential.service';

const planCode = (value: string) => {
  const code = value.toUpperCase();
  if (!PLAN_CODE.test(code))
    throw new BadRequestException('Código de plano inválido.');
  return code;
};

/** ADM-11: the public commercial catalog managed by the Nexus. */
@Public()
@UseGuards(TechnicalAuthenticationGuard, CorporateCapabilityGuard)
@Controller({ path: 'corporate-admin/plan-management', version: '1' })
export class CorporatePlansController {
  constructor(private readonly plans: CorporatePlansService) {}

  @Get()
  @RequiresCorporateCapability(PLANS_READ)
  list(
    @CorporateCaller() call: CorporateCall,
    @Headers('x-nexus-administrator-id') reference: unknown,
  ) {
    return this.plans.management(call, reference);
  }

  @Post()
  @RequiresCorporateCapability(PLANS_MANAGE)
  create(
    @CorporateCaller() call: CorporateCall,
    @Headers('x-nexus-administrator-id') reference: unknown,
    @Headers('idempotency-key') key: unknown,
    @Body(corporateValidation) input: CreatePlanDto,
  ) {
    return this.plans.write(call, reference, key, {
      operation: 'CREATE',
      input,
    });
  }

  @Patch(':code')
  @RequiresCorporateCapability(PLANS_MANAGE)
  update(
    @CorporateCaller() call: CorporateCall,
    @Headers('x-nexus-administrator-id') reference: unknown,
    @Headers('idempotency-key') key: unknown,
    @Param('code') code: string,
    @Body(corporateValidation) input: UpdatePlanDto,
  ) {
    return this.plans.write(call, reference, key, {
      operation: 'UPDATE',
      code: planCode(code),
      input,
    });
  }

  @Post(':code/activate')
  @HttpCode(200)
  @RequiresCorporateCapability(PLANS_MANAGE)
  activate(
    @CorporateCaller() call: CorporateCall,
    @Headers('x-nexus-administrator-id') reference: unknown,
    @Headers('idempotency-key') key: unknown,
    @Param('code') code: string,
    @Body(corporateValidation) input: PlanVersionDto,
  ) {
    return this.plans.write(call, reference, key, {
      operation: 'ACTIVATE',
      code: planCode(code),
      input,
    });
  }

  @Post(':code/deactivate')
  @HttpCode(200)
  @RequiresCorporateCapability(PLANS_MANAGE)
  deactivate(
    @CorporateCaller() call: CorporateCall,
    @Headers('x-nexus-administrator-id') reference: unknown,
    @Headers('idempotency-key') key: unknown,
    @Param('code') code: string,
    @Body(corporateValidation) input: PlanVersionDto,
  ) {
    return this.plans.write(call, reference, key, {
      operation: 'DEACTIVATE',
      code: planCode(code),
      input,
    });
  }

  @Post(':code/archive')
  @HttpCode(200)
  @RequiresCorporateCapability(PLANS_ARCHIVE)
  archive(
    @CorporateCaller() call: CorporateCall,
    @Headers('x-nexus-administrator-id') reference: unknown,
    @Headers('idempotency-key') key: unknown,
    @Param('code') code: string,
    @Body(corporateValidation) input: PlanVersionDto,
  ) {
    return this.plans.write(call, reference, key, {
      operation: 'ARCHIVE',
      code: planCode(code),
      input,
    });
  }

  /** Deletion carries a body (version and reason), so it is a POST action. */
  @Post(':code/delete')
  @HttpCode(200)
  @RequiresCorporateCapability(PLANS_ARCHIVE)
  remove(
    @CorporateCaller() call: CorporateCall,
    @Headers('x-nexus-administrator-id') reference: unknown,
    @Headers('idempotency-key') key: unknown,
    @Param('code') code: string,
    @Body(corporateValidation) input: PlanVersionDto,
  ) {
    return this.plans.write(call, reference, key, {
      operation: 'DELETE',
      code: planCode(code),
      input,
    });
  }
}
