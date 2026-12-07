import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { signatureRequestOrigin } from '../../common/signature-evidence';
import { ApiPublicErrors } from '../../common/public-errors';
import { Public } from '../../decorators';
import { UnauthorizedException } from '../../exceptions';
import { ParseUUIDv7Pipe } from '../../pipes';
import {
  CustomerPortalGuard,
  type CustomerPortalRequest,
} from '../customer-portal/customer-portal.guard';
import { decodePng } from './pmoc-public-contract.controller';
import { SignPortalPmocContractDto } from './pmoc.dto';
import { PmocPortalContractService } from './pmoc-portal-contract.service';

/**
 * Contratos de PMOC na área do cliente: as solicitações de assinatura e os
 * contratos assinados, disponíveis para baixar.
 */
@Public()
@ApiPublicErrors()
@UseGuards(CustomerPortalGuard)
@ApiBearerAuth('customer-portal')
@ApiTags('Customer Portal PMOC Contracts')
@ApiUnauthorizedResponse({ description: 'Sessão Portal inválida ou expirada' })
@Controller({ path: 'portal/me/contracts', version: '1' })
export class PmocPortalContractController {
  constructor(private readonly contracts: PmocPortalContractService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Contratos aguardando assinatura e contratos assinados',
  })
  list(@Req() request: CustomerPortalRequest) {
    return this.contracts.list(this.actor(request));
  }

  @Get(':id/document')
  @ApiOperation({ summary: 'PDF do contrato (com o aceite, se assinado)' })
  @ApiNotFoundResponse({ description: 'Ausente ou de outro cliente' })
  async document(
    @Req() request: CustomerPortalRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const document = await this.contracts.document(this.actor(request), id);
    response.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${document.fileName}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(document.bytes);
  }

  @Post(':id/signature')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Assina o contrato pela área do cliente' })
  @ApiNotFoundResponse({ description: 'Ausente ou de outro cliente' })
  sign(
    @Req() request: CustomerPortalRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: SignPortalPmocContractDto,
  ) {
    const origin = signatureRequestOrigin(request);
    return this.contracts.sign(this.actor(request), id, {
      signerName: input.signerName,
      signerDocument: input.signerDocument,
      signature: decodePng(input.signatureBase64),
      ip: origin.ip ?? undefined,
      userAgent: origin.userAgent ?? undefined,
      evidence: { channel: 'CUSTOMER_APP', origin, declared: input.evidence },
    });
  }

  private actor(request: CustomerPortalRequest) {
    if (!request.portalActor) throw new UnauthorizedException();
    return request.portalActor;
  }
}
