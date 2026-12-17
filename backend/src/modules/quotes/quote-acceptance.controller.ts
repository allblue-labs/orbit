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
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { signatureRequestOrigin } from '../../common/signature-evidence';
import { MobileManagement } from '../../common/mobile-management';
import { Permissions, Public } from '../../decorators';
import { ParseUUIDv7Pipe } from '../../pipes';
import { ForbiddenException, UnauthorizedException } from '../../exceptions';
import {
  CustomerPortalGuard,
  type CustomerPortalRequest,
} from '../customer-portal/customer-portal.guard';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';
import {
  Capabilities,
  RequiresActivePlan,
} from '../subscription-plans/plan-access';
import { QuoteAcceptanceService } from './quote-acceptance.service';
import { QuoteDocumentExports } from './quote-document-exports';
import {
  QuoteAcceptanceResponseDto,
  QuotePortalSignatureDto,
  QuotePortalResponseDto,
} from './quote-acceptance.dto';

@Public()
@UseGuards(CustomerPortalGuard)
@Controller({ path: 'portal/me/quotes', version: '1' })
export class QuotePortalAcceptanceController {
  constructor(private readonly acceptance: QuoteAcceptanceService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() request: CustomerPortalRequest) {
    return this.acceptance.listForPortal(this.actor(request));
  }

  @Get(':id/document')
  @Header('Cache-Control', 'no-store')
  async document(
    @Req() request: CustomerPortalRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const document = await this.acceptance.documentForPortal(
      this.actor(request),
      id,
    );
    response.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${document.fileName}"`,
    });
    return new StreamableFile(document.bytes);
  }

  @Post(':id/signature')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  sign(
    @Req() request: CustomerPortalRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: QuotePortalSignatureDto,
  ) {
    return this.acceptance.approveForPortal(
      this.actor(request),
      id,
      input,
      signatureRequestOrigin(request),
    );
  }

  @Post(':id/response')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  respond(
    @Req() request: CustomerPortalRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: QuotePortalResponseDto,
  ) {
    return this.acceptance.respondForPortal(
      this.actor(request),
      id,
      input,
      signatureRequestOrigin(request),
    );
  }

  private actor(request: CustomerPortalRequest) {
    if (!request.portalActor) throw new UnauthorizedException();
    return request.portalActor;
  }
}

@Controller('quotes')
@RequiresActivePlan()
export class QuoteAcceptanceController {
  constructor(private readonly acceptance: QuoteAcceptanceService) {}
  @Post(':id/acceptance-link')
  @Capabilities('quotes.manage')
  @Permissions('quotes.send')
  create(
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Req() request: IdentityRequest,
  ) {
    const identity = request.identity;
    if (!identity?.organizationId)
      throw new ForbiddenException('Selecione uma organização.');
    return this.acceptance.create(id, identity.organizationId, identity.id);
  }

  @Post(':id/signature-request')
  @MobileManagement('quotes')
  @Capabilities('quotes.manage')
  @Permissions('quotes.send')
  requestInApp(
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Req() request: IdentityRequest,
  ) {
    const identity = request.identity;
    if (!identity?.organizationId)
      throw new ForbiddenException('Selecione uma organização.');
    return this.acceptance.requestInApp(
      id,
      identity.organizationId,
      identity.id,
    );
  }
  @Get(':id/customer-response')
  @MobileManagement('quotes')
  @Capabilities('quotes.read')
  @Permissions('quotes.read')
  latest(
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Req() request: IdentityRequest,
  ) {
    const organizationId = request.identity?.organizationId;
    if (!organizationId)
      throw new ForbiddenException('Selecione uma organização.');
    return this.acceptance.latest(id, organizationId);
  }
}

@Controller('public/quotes/proposals')
export class QuotePublicAcceptanceController {
  constructor(
    private readonly acceptance: QuoteAcceptanceService,
    private readonly documentExports: QuoteDocumentExports,
  ) {}
  @Get(':token')
  @Public()
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  read(@Param('token') token: string) {
    return this.acceptance.read(token);
  }
  @Post(':token/response')
  @Public()
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  respond(
    @Param('token') token: string,
    @Body() input: QuoteAcceptanceResponseDto,
    @Req() request: Request,
  ) {
    /* O IP vem do cabeçalho que só o proxy interno atesta: `@Ip()` aqui era
       o endereço do proxy, não o do cliente. */
    const origin = signatureRequestOrigin(request);
    return this.acceptance.respond(token, input, {
      ip: origin.ip ?? undefined,
      userAgent: origin.userAgent ?? undefined,
      origin,
    });
  }
  /**
   * Exportação assíncrona do documento do link (202). O token abre o
   * contexto do tenant, como na rota síncrona; a consulta abaixo só enxerga
   * exportações deste mesmo link.
   */
  @Post(':token/document/exports')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  exportDocument(@Param('token') token: string) {
    return this.documentExports.requestAccepted(token);
  }

  @Get(':token/document/exports/:exportId')
  @Public()
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  exportStatus(
    @Param('token') token: string,
    @Param('exportId', ParseUUIDv7Pipe) exportId: string,
  ) {
    return this.documentExports.acceptedStatus(token, exportId);
  }

  @Get(':token/document')
  @Public()
  async document(
    @Param('token') token: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const document = await this.acceptance.document(token);
    response.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${document.fileName}"`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    return new StreamableFile(document.bytes);
  }
}
