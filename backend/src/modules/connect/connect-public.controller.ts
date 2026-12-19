import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import {
  ApiNotModifiedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ApiPublicErrors } from '../../common/public-errors';
import { Public } from '../../decorators';
import { ConnectViewportQueryDto } from './connect-profile.dto';
import {
  ConnectPublicProfileReadModel,
  ConnectRegionReadModel,
  ConnectTaxonomyReadModel,
  ConnectViewportReadModel,
} from './connect-profile.read-models';
import { ConnectProfileService } from './connect-profile.service';

/**
 * Leitura pública do Connect — sem cadastro, sem sessão.
 *
 * Visibilidade é decidida no banco em cada leitura (perfil publicado,
 * publicação viva, elegibilidade dentro da validade, organização ativa).
 * Não há cache no servidor; o cliente pode guardar por até 30 s e
 * revalidar por ETag. Assim um perfil despublicado ou que perdeu a
 * elegibilidade some do mapa em no máximo 30 s.
 */
@Public()
@ApiPublicErrors()
@ApiTags('Connect — Público')
@Controller({ path: 'connect', version: '1' })
export class ConnectPublicController {
  constructor(private readonly connect: ConnectProfileService) {}

  @Get('taxonomy')
  @ApiOperation({ summary: 'Taxonomia HVAC-R versionada' })
  @ApiOkResponse({ type: ConnectTaxonomyReadModel })
  taxonomy(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.cached(req, res, this.connect.taxonomy(), 3600);
  }

  @Get('regions')
  @ApiOkResponse({ type: [ConnectRegionReadModel] })
  async regions(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.cached(req, res, await this.connect.regions(), 3600);
  }

  @Get('discovery/viewport')
  @ApiOperation({
    summary:
      'Marcadores publicados na área visível (GeoJSON). Só perfis publicados e elegíveis.',
  })
  @ApiOkResponse({ type: ConnectViewportReadModel })
  @ApiNotModifiedResponse()
  async viewport(
    @Query() query: ConnectViewportQueryDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.cached(
      req,
      res,
      await this.connect.viewport(query.bbox, query.service),
      30,
    );
  }

  @Get('profiles/:slug')
  @ApiOperation({ summary: 'Perfil comercial publicado' })
  @ApiOkResponse({ type: ConnectPublicProfileReadModel })
  @ApiNotModifiedResponse()
  async profile(
    @Param('slug') slug: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.cached(req, res, await this.connect.publicProfile(slug), 30);
  }

  private cached<T>(req: Request, res: Response, body: T, maxAge: number) {
    const etag = ConnectProfileService.etag(body);
    res.setHeader('ETag', etag);
    // Sem s-maxage: nenhum intermediário guarda além do que o cliente guarda.
    res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
    res.setHeader('Vary', 'Accept-Encoding');
    if (req.headers['if-none-match'] === etag) {
      res.status(304);
      return undefined;
    }
    return body;
  }
}
