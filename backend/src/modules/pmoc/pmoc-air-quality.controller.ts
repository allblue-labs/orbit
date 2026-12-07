/**
 * API da qualidade do ar interior do PMOC — `/api/v1/pmoc/...air-quality...`.
 *
 * - leitura: `pmoc.read`;
 * - registrar, anular, anexar e tratar ações corretivas: `pmoc.manage`;
 * - definir limite: `pmoc.read` **e** ser o responsável técnico atual do
 *   plano (conferido no serviço), como a aprovação técnica do relatório.
 *
 * O upload do laudo é multipart e só pela Web; o app do proprietário lê,
 * registra medições, define limites (RT) e trata ações.
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { MobileManagement } from '../../common/mobile-management';
import { Permissions, Surfaces } from '../../decorators';
import { ForbiddenException, ValidationException } from '../../exceptions';
import { ParseUUIDv7Pipe } from '../../pipes';
import type { IdentityRequest } from '../identity/infrastructure/jwt-authentication.guard';
import {
  FileObjectService,
  STORAGE_NAMESPACES,
} from '../storage/file-object.service';
import { StorageFileMapper } from '../storage/file-object.mapper';
import { detectImageMime } from '../storage/image-signature';
import { UploadLimitsInterceptor } from '../storage/upload-limits.interceptor';
import { UPLOAD_LIMITS } from '../storage/upload-budget.service';
import {
  Capabilities,
  RequiresActivePlan,
} from '../subscription-plans/plan-access';
import {
  CreatePmocAirQualityActionDto,
  CreatePmocAirQualityAssessmentDto,
  PmocAirQualityLimitDto,
  PmocAirQualityReportOpinionDto,
  ResolvePmocAirQualityActionDto,
  UploadPmocAirQualityAttachmentDto,
  VoidPmocAirQualityAssessmentDto,
} from './pmoc-air-quality.dto';
import {
  PmocAirQualityService,
  type PmocAirQualityActor,
} from './pmoc-air-quality.service';
import { PmocResponsibleScopeInterceptor } from './pmoc-responsible-scope';
import { ArtifactRenderService } from '../artifact-rendering/artifact-render.service';

const ACCEPTED = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

@ApiTags('PMOC')
@Controller('pmoc')
@UseInterceptors(PmocResponsibleScopeInterceptor)
@RequiresActivePlan()
export class PmocAirQualityController {
  constructor(
    private readonly airQuality: PmocAirQualityService,
    private readonly files: FileObjectService,
    private readonly mapper: StorageFileMapper,
    private readonly rendering: ArtifactRenderService,
  ) {}

  @Get('plans/:planId/air-quality')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.read')
  @Permissions('pmoc.read')
  @ApiOperation({ summary: 'Avaliações de qualidade do ar do plano' })
  overview(
    @Param('planId', ParseUUIDv7Pipe) planId: string,
    @Req() request: IdentityRequest,
  ) {
    return this.airQuality.overview(planId, this.actor(request));
  }

  @Post('plans/:planId/air-quality/assessments')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.manage')
  @Permissions('pmoc.manage')
  @ApiOperation({ summary: 'Registra uma coleta e suas medições' })
  record(
    @Param('planId', ParseUUIDv7Pipe) planId: string,
    @Req() request: IdentityRequest,
    @Body() input: CreatePmocAirQualityAssessmentDto,
  ) {
    return this.airQuality.record(planId, this.actor(request), input);
  }

  @Put('air-quality/measurements/:measurementId/limit')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.read')
  @Permissions('pmoc.read')
  @ApiOperation({ summary: 'Limite declarado pelo responsável técnico' })
  defineLimit(
    @Param('measurementId', ParseUUIDv7Pipe) measurementId: string,
    @Req() request: IdentityRequest,
    @Body() input: PmocAirQualityLimitDto,
  ) {
    return this.airQuality.defineLimit(
      measurementId,
      this.actor(request),
      input,
    );
  }

  @Post('air-quality/assessments/:assessmentId/void')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.manage')
  @Permissions('pmoc.manage')
  @ApiOperation({ summary: 'Anula uma avaliação (com motivo)' })
  void(
    @Param('assessmentId', ParseUUIDv7Pipe) assessmentId: string,
    @Req() request: IdentityRequest,
    @Body() input: VoidPmocAirQualityAssessmentDto,
  ) {
    return this.airQuality.void(assessmentId, this.actor(request), input);
  }

  /**
   * O laudo da avaliação. Exige também poder criar documentos: é um documento
   * como qualquer outro, só que nascido da avaliação. `?refresh=true` refaz
   * um laudo ainda não aprovado com a avaliação como está agora.
   */
  @Post('air-quality/assessments/:assessmentId/report')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.manage', 'artifact_executions.manage')
  @Permissions('pmoc.manage', 'artifact_executions.create')
  @ApiOperation({
    summary: 'Prepara (ou reabre, ou atualiza) o laudo de qualidade do ar',
  })
  issueReport(
    @Param('assessmentId', ParseUUIDv7Pipe) assessmentId: string,
    @Req() request: IdentityRequest,
    @Query('refresh') refresh?: string,
  ) {
    return this.airQuality.issueReport(assessmentId, this.actor(request), {
      refresh: refresh === 'true',
    });
  }

  /**
   * O laudo no aplicativo: etapa, parecer, quem aprova e o PDF emitido. O
   * painel lê o mesmo pelas rotas de documento, que o aplicativo não tem.
   */
  @Get('air-quality/assessments/:assessmentId/report')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.read')
  @Permissions('pmoc.read')
  @ApiOperation({ summary: 'Estado do laudo de qualidade do ar' })
  reportState(
    @Param('assessmentId', ParseUUIDv7Pipe) assessmentId: string,
    @Req() request: IdentityRequest,
  ) {
    return this.airQuality.reportState(assessmentId, this.actor(request));
  }

  /** Parecer e recomendações do laudo, antes da aprovação. */
  @Put('air-quality/assessments/:assessmentId/report/opinion')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.manage', 'artifact_executions.manage')
  @Permissions('pmoc.manage', 'artifact_executions.update')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Parecer do laudo de qualidade do ar' })
  saveReportOpinion(
    @Param('assessmentId', ParseUUIDv7Pipe) assessmentId: string,
    @Req() request: IdentityRequest,
    @Body() input: PmocAirQualityReportOpinionDto,
  ) {
    return this.airQuality.saveReportOpinion(
      assessmentId,
      this.actor(request),
      input,
    );
  }

  /** O PDF do laudo aprovado: aceito agora, pronto quando o worker termina. */
  @Post('air-quality/assessments/:assessmentId/report/render')
  @MobileManagement('pmoc')
  @HttpCode(HttpStatus.ACCEPTED)
  @Capabilities('artifact_rendering.render')
  @Permissions('artifact_rendering.render')
  @ApiOperation({ summary: 'Emite o PDF do laudo de qualidade do ar' })
  async renderReport(
    @Param('assessmentId', ParseUUIDv7Pipe) assessmentId: string,
    @Req() request: IdentityRequest,
  ) {
    const actor = this.actor(request);
    const id = await this.airQuality.approvedReportId(assessmentId, actor);
    return this.rendering.request(id, actor, { metadata: {} });
  }

  /** O RT do plano aprova e assina o laudo; depois disso ele é emitido. */
  @Post('air-quality/assessments/:assessmentId/report/approve')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.manage')
  @Permissions('pmoc.manage')
  @ApiOperation({ summary: 'O RT aprova e assina o laudo de qualidade do ar' })
  approveReport(
    @Param('assessmentId', ParseUUIDv7Pipe) assessmentId: string,
    @Req() request: IdentityRequest,
  ) {
    return this.airQuality.approveReport(assessmentId, this.actor(request));
  }

  @Post('air-quality/measurements/:measurementId/corrective-actions')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.manage')
  @Permissions('pmoc.manage')
  @ApiOperation({ summary: 'Abre uma ação corretiva para a medição' })
  openAction(
    @Param('measurementId', ParseUUIDv7Pipe) measurementId: string,
    @Req() request: IdentityRequest,
    @Body() input: CreatePmocAirQualityActionDto,
  ) {
    return this.airQuality.openAction(
      measurementId,
      this.actor(request),
      input,
    );
  }

  @Post('air-quality/corrective-actions/:actionId/resolve')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.manage')
  @Permissions('pmoc.manage')
  @ApiOperation({ summary: 'Encerra uma ação corretiva com a resolução' })
  resolveAction(
    @Param('actionId', ParseUUIDv7Pipe) actionId: string,
    @Req() request: IdentityRequest,
    @Body() input: ResolvePmocAirQualityActionDto,
  ) {
    return this.airQuality.resolveAction(actionId, this.actor(request), input);
  }

  @Post('air-quality/assessments/:assessmentId/attachments')
  @Surfaces('WEB', 'API')
  @Capabilities('pmoc.manage')
  @Permissions('pmoc.manage')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Anexa o laudo (PDF) ou foto da coleta' })
  @UseInterceptors(
    UploadLimitsInterceptor,
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: {
        fileSize: UPLOAD_LIMITS.maxBytes,
        files: 1,
        fields: 2,
        parts: 4,
        headerPairs: 30,
        fieldNameSize: 100,
      },
      fileFilter: (_request, file, callback) => {
        const valid = ACCEPTED.includes(file.mimetype);
        callback(
          valid
            ? null
            : new ValidationException('Envie o laudo em PDF ou uma imagem.'),
          valid,
        );
      },
    }),
  )
  async attach(
    @Param('assessmentId', ParseUUIDv7Pipe) assessmentId: string,
    @Req() request: IdentityRequest,
    @Body() input: UploadPmocAirQualityAttachmentDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    const actor = this.actor(request);
    if (!file?.buffer.length)
      throw new ValidationException(
        'Arquivo obrigatório.',
        undefined,
        'FILE_INVALID',
      );
    /* O tipo vem dos bytes, não do que o navegador declarou. */
    const mimeType =
      file.buffer.subarray(0, 5).toString('latin1') === '%PDF-'
        ? 'application/pdf'
        : detectImageMime(file.buffer);
    if (!mimeType || !ACCEPTED.includes(mimeType))
      throw new ValidationException(
        'Envie o laudo em PDF ou uma imagem.',
        undefined,
        'FILE_INVALID',
      );
    return this.airQuality.attach(assessmentId, actor, {
      kind: input.kind ?? (mimeType === 'application/pdf' ? 'REPORT' : 'PHOTO'),
      caption: input.caption,
      store: (tx, businessUnitId) =>
        this.files.storeWith(tx, {
          organizationId: actor.organizationId,
          businessUnitId,
          namespace: STORAGE_NAMESPACES.attachment,
          fileName: file.originalname.replace(/[\\/\r\n]/g, '_').slice(0, 255),
          mimeType,
          body: file.buffer,
          createdById: actor.actorId,
          metadata: { source: 'PMOC_AIR_QUALITY', assessmentId },
        }),
    });
  }

  @Get('air-quality/attachments/:attachmentId/url')
  @MobileManagement('pmoc')
  @Capabilities('pmoc.read')
  @Permissions('pmoc.read')
  @ApiOperation({ summary: 'URL assinada e temporária do anexo' })
  async attachmentUrl(
    @Param('attachmentId', ParseUUIDv7Pipe) attachmentId: string,
    @Req() request: IdentityRequest,
    @Query('operation') operation?: string,
  ) {
    const file = await this.airQuality.attachmentFile(
      attachmentId,
      this.actor(request),
    );
    const signed = await this.files.sign(
      file,
      operation === 'preview' ? 'preview' : 'download',
    );
    return this.mapper.signedUrl(signed);
  }

  private actor(request: IdentityRequest): PmocAirQualityActor {
    const organizationId = request.identity?.organizationId;
    const actorId = request.identity?.id;
    if (!organizationId || !actorId)
      throw new ForbiddenException('Organization context is required');
    return { organizationId, actorId };
  }
}
