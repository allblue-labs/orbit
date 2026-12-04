import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Surfaces } from '../../decorators';
import { ForbiddenException } from '../../exceptions';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';
import { CreateProductFeedbackDto } from './product-feedback.dto';
import { ProductFeedbackRepository } from './product-feedback.repository';

/**
 * Feedback da operação.
 *
 * Qualquer pessoa da organização pode enviar — inclusive quem está com o plano
 * suspenso: é justamente quando algo dá errado que o canal precisa funcionar.
 * Cada um vê só os próprios envios.
 */
@ApiTags('Feedback')
@ApiBearerAuth()
@Controller('feedback')
@Surfaces('WEB', 'MOBILE', 'API')
export class ProductFeedbackController {
  constructor(private readonly feedback: ProductFeedbackRepository) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Envia um feedback (problema, sugestão, dúvida, elogio)',
  })
  create(@Req() req: IdentityRequest, @Body() input: CreateProductFeedbackDto) {
    return this.feedback.create(
      this.actor(req),
      input,
      req.header('user-agent'),
    );
  }

  @Get('mine')
  @ApiOperation({
    summary: 'Lista os feedbacks enviados pela pessoa autenticada',
  })
  async mine(@Req() req: IdentityRequest) {
    return { data: await this.feedback.listMine(this.actor(req)) };
  }

  private actor(req: IdentityRequest) {
    if (!req.identity?.organizationId)
      throw new ForbiddenException('Organization context is required');
    return {
      organizationId: req.identity.organizationId,
      userId: req.identity.id,
    };
  }
}
