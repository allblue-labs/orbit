import { Body, Controller, Post, Req, Header, HttpCode } from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiResponse,
  ApiHeader,
  ApiOperation,
} from '@nestjs/swagger';
import { Roles, Permissions } from '../../../decorators';
import type { IdentityRequest } from '../../identity/infrastructure/jwt-authentication.guard';
import { ConflictException } from '../../../exceptions';
import { ToolkitAccess } from '../toolkit.access';
import { ReasonDto } from '../toolkit.dto';
import { SearchService } from './search.service';
import { QueryDto } from './contracts';
import { SearchIndexer } from './indexer';

@ApiTags('Toolkit — recuperação')
@ApiBearerAuth()
@Controller({ path: 'toolkit', version: '1' })
export class SearchController {
  constructor(
    private readonly engine: SearchService,
    private readonly access: ToolkitAccess,
    private readonly indexer: SearchIndexer,
  ) {}
  @Post('search')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Permissions('assets.read')
  @ApiOperation({
    summary:
      'Recuperar revisões vigentes com evidências; sugestões não são diagnóstico',
  })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      properties: {
        state: {
          type: 'string',
          enum: ['RESOLVED', 'NEEDS_INPUT', 'CONFLICT', 'ABSTAIN'],
        },
        traceId: { type: 'string', format: 'uuid' },
        release: { type: 'object', nullable: true },
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              revision: {
                type: 'object',
                properties: {
                  entity: { type: 'object' },
                  assertions: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        source: { type: 'object' },
                        edition: { type: 'object' },
                        span: { type: 'object' },
                      },
                    },
                  },
                },
              },
              channels: { type: 'array', items: { type: 'string' } },
              applicability: { type: 'object' },
            },
          },
        },
        missing: { type: 'array', items: { type: 'string' } },
        divergences: { type: 'array', items: { type: 'string' } },
        degraded: { type: 'boolean' },
        next: { type: 'string', nullable: true },
      },
    },
  })
  @ApiResponse({ status: 409, description: 'Cursor ou release obsoletos' })
  @ApiResponse({ status: 429, description: 'Limite de concorrência' })
  @ApiResponse({
    status: 503,
    description: 'Elegibilidade ou dependência indisponível',
  })
  search(@Req() req: IdentityRequest, @Body() query: QueryDto) {
    return this.engine.search(req, query);
  }
  @Post('admin/search/reindex')
  @Permissions('platform.admin')
  @Roles('PLATFORM_ADMIN')
  @ApiHeader({ name: 'Idempotency-Key' })
  @ApiOperation({
    summary: 'Reconciliar a release atual com o modelo configurado',
  })
  reindex(@Req() req: IdentityRequest, @Body() body: ReasonDto) {
    return this.access.run(req, true, async (tx, actorId) => {
      const r = await tx.tkRelease.findFirst({
        orderBy: { generation: 'desc' },
      });
      if (!r || process.env.ORBIT_TOOLKIT_SEARCH_ENABLED !== 'true')
        throw new ConflictException('TK_INDEX_UNAVAILABLE');
      await tx.$queryRaw`SELECT 1 FROM tk_index_release(${r.id}::uuid)`;
      await tx.tkEvent.create({
        data: {
          actorId,
          subjectId: r.id,
          topic: 'toolkit.index.requested',
          reason: body.reason,
        },
      });
      await this.indexer.schedule(tx, r.id);
      return { releaseId: r.id };
    });
  }
}
