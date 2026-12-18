import { Type } from 'class-transformer';
import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  Param,
  Header,
  Query,
  DefaultValuePipe,
  ParseIntPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiTags,
  OmitType,
  ApiConsumes,
  ApiBody,
  ApiProperty,
  ApiHeader,
} from '@nestjs/swagger';
import {
  IsInt,
  IsArray,
  ValidateNested,
  Min,
  Max,
  IsIn,
  Matches,
  MaxLength,
  IsUUID,
  ArrayUnique,
  ArrayMinSize,
  ArrayMaxSize,
} from 'class-validator';
import { Permissions, Roles } from '../../../decorators';
import { ParseUUIDv7Pipe } from '../../../pipes';
import type { IdentityRequest } from '../../identity/infrastructure/jwt-authentication.guard';
import { ToolkitAccess } from '../toolkit.access';
import { ReasonDto, RevisionDto } from '../toolkit.dto';
import { ProcessingService, processingEnabled } from './processing.service';
import { AcquisitionService } from '../acquisition/acquisition.service';
import { ValidationException } from '../../../exceptions';
import { digest } from '../acquisition/adapters';
class Binding {
  @ApiProperty() @Matches(/^[a-zA-Z]+$/) @MaxLength(48) field!: string;
  @ApiProperty() @IsInt() @Min(0) index!: number;
}
export class ForwardDto extends OmitType(RevisionDto, ['assertions'] as const) {
  @ApiProperty({ type: [Binding] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => Binding)
  bindings!: Binding[];
}
class Review extends ReasonDto {
  @ApiProperty() @IsIn(['APPROVED', 'REJECTED']) action!:
    'APPROVED' | 'REJECTED';
}
class Correction extends ReasonDto {
  @ApiProperty() @IsInt() @Min(0) index!: number;
  @ApiProperty() @Matches(/\S/) @MaxLength(120) key!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(4000) value!: string;
}
class ObjectDto extends ReasonDto {
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) sha256!: string;
  @ApiProperty({ type: [String] })
  @ArrayUnique()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsUUID('all', { each: true })
  grants!: string[];
}
class Upload {
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) sha256!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(140) edition!: string;
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  @Min(1)
  @Max(67108864)
  bytes!: number;
}
@ApiBearerAuth()
@ApiTags('Toolkit — processamento editorial')
@Roles('PLATFORM_ADMIN')
@Permissions('platform.admin')
@Controller({ path: 'toolkit/admin/processing', version: '1' })
export class ProcessingController {
  constructor(
    private readonly access: ToolkitAccess,
    private readonly service: ProcessingService,
    private readonly intake: AcquisitionService,
  ) {}
  @Post('sources/:id/upload')
  @ApiConsumes('application/octet-stream')
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ApiHeader({ name: 'Idempotency-Key' })
  async upload(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Query() data: Upload,
  ) {
    processingEnabled();
    if (
      !req.is('application/octet-stream') ||
      Number(req.header('content-length')) !== data.bytes
    )
      throw new ValidationException('TK_SIZE');
    await this.access.run(
      req,
      true,
      (tx) => this.intake.preflight(tx, id, data.bytes),
      true,
    );
    const body = Buffer.alloc(data.bytes);
    let bytes = 0;
    for await (const part of req) {
      const chunk = part as Buffer;
      bytes += chunk.length;
      if (bytes > data.bytes) throw new ValidationException('TK_SIZE');
      chunk.copy(body, bytes - chunk.length);
    }

    if (bytes !== data.bytes || digest(body) !== data.sha256)
      throw new ValidationException('TK_HASH');
    req.body = { ...data };
    return this.access.run(req, true, (tx, actor) =>
      this.intake.start(
        tx,
        actor,
        id,
        {
          edition: data.edition,
          custody: 'binary:' + actor,
          reason: 'binary upload',
        },
        body,
      ),
    );
  }
  @Post('sources/:id/reconcile')
  @ApiHeader({ name: 'Idempotency-Key' })
  reconcile(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() data: ObjectDto,
  ) {
    processingEnabled();
    return this.access.run(req, true, (tx, actor) =>
      this.intake.reconcile(tx, actor, id, data),
    );
  }
  @Post('manifests/:id/process')
  @ApiHeader({ name: 'Idempotency-Key' })
  start(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: ReasonDto,
  ) {
    processingEnabled();
    return this.access.run(req, true, (tx, actor) =>
      this.service.start(tx, actor, id, input.reason),
    );
  }
  @Get('batches/:id')
  @Header('Cache-Control', 'private, no-store')
  list(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Query('after', new DefaultValuePipe(-1), ParseIntPipe) after: number,
  ) {
    return this.access.run(req, true, (tx) => this.service.list(tx, id, after));
  }
  @Get('candidates/:id')
  @Header('Cache-Control', 'private, no-store')
  inspect(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
  ) {
    return this.access.run(req, true, (tx) => this.service.inspect(tx, id));
  }
  @Post('candidates/:id/review')
  @ApiHeader({ name: 'Idempotency-Key' })
  review(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: Review,
  ) {
    return this.access.run(req, true, (tx, actor) =>
      this.service.decide(tx, actor, id, input.action, input.reason),
    );
  }
  @Post('candidates/:id/correct')
  @ApiHeader({ name: 'Idempotency-Key' })
  correct(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: Correction,
  ) {
    return this.access.run(req, true, (tx, actor) =>
      this.service.decide(tx, actor, id, 'SUPERSEDED', input.reason, input),
    );
  }
  @Post('candidates/:id/forward')
  @ApiHeader({ name: 'Idempotency-Key' })
  forward(
    @Req() req: IdentityRequest,
    @Param('id', ParseUUIDv7Pipe) id: string,
    @Body() input: ForwardDto,
  ) {
    return this.access.run(req, true, (tx, actor) =>
      this.service.forward(tx, actor, id, input),
    );
  }
}
