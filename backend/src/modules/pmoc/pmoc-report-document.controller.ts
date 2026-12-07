/**
 * O arquivo do relatório PMOC para quem atende — inclusive no app de campo.
 *
 * Mesmo transporte das rotas de manifesto (URL assinada e curta), com o acesso
 * conferido contra o atendimento. Ver `PmocReportDocumentService`.
 */
import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions, Surfaces } from '../../decorators';
import { ForbiddenException } from '../../exceptions';
import { ParseUUIDv7Pipe } from '../../pipes';
import { ArtifactManifestDownloadQueryDto } from '../artifact-manifests/dto/artifact-manifest.dto';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';
import {
  Capabilities,
  RequiresActivePlan,
} from '../subscription-plans/plan-access';
import { PmocReportDocumentService } from './pmoc-report-document.service';
import type { PmocActor } from './pmoc.service';
import { isResponsibleScoped } from './pmoc-responsible-scope';

@ApiTags('PMOC')
@Controller('pmoc/report-documents')
@RequiresActivePlan()
@Surfaces('MOBILE', 'WEB', 'API')
@Capabilities('pmoc.read')
@Permissions('pmoc.read')
export class PmocReportDocumentController {
  constructor(private readonly documents: PmocReportDocumentService) {}

  @Get(':artifactExecutionId/manifests')
  @ApiOperation({ summary: 'Issued revisions of a PMOC report' })
  revisions(
    @Param('artifactExecutionId', ParseUUIDv7Pipe) artifactExecutionId: string,
    @Req() request: IdentityRequest,
  ) {
    return this.documents.revisions(artifactExecutionId, this.actor(request));
  }

  @Get('manifests/:manifestId/download')
  @ApiOperation({
    summary: 'Short-lived signed URL for a PMOC report revision',
  })
  download(
    @Param('manifestId', ParseUUIDv7Pipe) manifestId: string,
    @Req() request: IdentityRequest,
    @Query() query: ArtifactManifestDownloadQueryDto,
  ) {
    return this.documents.download(
      manifestId,
      this.actor(request),
      query.operation,
    );
  }

  private actor(request: IdentityRequest): PmocActor {
    const organizationId = request.identity?.organizationId;
    const actorId = request.identity?.id;
    if (!organizationId || !actorId)
      throw new ForbiddenException('Organization context is required');
    return {
      organizationId,
      actorId,
      mobile: request.sessionClient === 'MOBILE',
      permissions: request.identity?.permissions ?? [],
      businessUnitIds: request.identity?.businessUnitIds ?? [],
      isOrganizationOwner: request.identity?.isOrganizationOwner ?? false,
      responsibleScope: isResponsibleScoped(request.identity),
    };
  }
}
