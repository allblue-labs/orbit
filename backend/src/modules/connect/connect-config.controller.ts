import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ApiPublicErrors } from '../../common/public-errors';
import { LEGAL_DOCUMENT_VERSION } from '../../contracts/modules/legal/legal.read-models';
import { Public } from '../../decorators';
import {
  connectDiscoveryEnabled,
  connectConversationsEnabled,
  connectProposalsEnabled,
  connectRegionalRequestsEnabled,
  connectRequestsEnabled,
} from './connect-flags';

class ConnectMapStylesSchema {
  @ApiProperty({ example: 'mapbox://styles/mapbox/light-v11' }) light!: string;
  @ApiProperty({ example: 'mapbox://styles/mapbox/dark-v11' }) dark!: string;
}

class ConnectMapSchema {
  @ApiProperty({ enum: ['mapbox'] }) provider!: 'mapbox';
  @ApiProperty({ type: ConnectMapStylesSchema })
  styles!: ConnectMapStylesSchema;
}

class ConnectFeaturesSchema {
  @ApiProperty({ description: 'Sessão de visitante e conta do Connect.' })
  identity!: boolean;
  @ApiProperty({ description: 'Perfis comerciais no mapa (CN-02).' })
  discovery!: boolean;
  @ApiProperty({
    description: 'Solicitações diretas a uma empresa e a aba Pedidos (CN-03).',
  })
  requests!: boolean;
  @ApiProperty({
    description:
      'Envio de solicitação regional (várias empresas). Falso até o CN-07.',
  })
  regionalRequests!: boolean;
  @ApiProperty({
    description:
      'Conversas por solicitação e empresa, e o registro do aparelho para avisos (CN-04).',
  })
  conversations!: boolean;
  @ApiProperty({
    description:
      'Propostas, negociação e contratação (CN-05). Exige conversas.',
  })
  proposals!: boolean;
}

class ConnectLegalSchema {
  @ApiProperty() termsVersion!: string;
  @ApiProperty() privacyVersion!: string;
}

export class ConnectConfigReadModel {
  @ApiProperty({ example: 1 }) version!: 1;
  @ApiProperty({ type: ConnectMapSchema }) map!: ConnectMapSchema;
  @ApiProperty({ type: ConnectFeaturesSchema })
  features!: ConnectFeaturesSchema;
  @ApiProperty({ type: ConnectLegalSchema }) legal!: ConnectLegalSchema;
}

const STYLE_URI = /^mapbox:\/\/styles\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/;

export function connectConfig(
  environment: NodeJS.ProcessEnv,
): ConnectConfigReadModel {
  const style = (value: string | undefined, fallback: string) =>
    value && STYLE_URI.test(value.trim()) ? value.trim() : fallback;
  return {
    version: 1,
    map: {
      provider: 'mapbox',
      styles: {
        light: style(
          environment.CONNECT_MAPBOX_STYLE_LIGHT,
          'mapbox://styles/mapbox/light-v11',
        ),
        dark: style(
          environment.CONNECT_MAPBOX_STYLE_DARK,
          'mapbox://styles/mapbox/dark-v11',
        ),
      },
    },
    features: {
      identity:
        (environment.PARTY_IDENTITY_ENABLED ?? 'false').trim() === 'true',
      discovery: connectDiscoveryEnabled(environment),
      requests: connectRequestsEnabled(environment),
      regionalRequests: connectRegionalRequestsEnabled(environment),
      conversations: connectConversationsEnabled(environment),
      proposals: connectProposalsEnabled(environment),
    },
    legal: {
      termsVersion: LEGAL_DOCUMENT_VERSION,
      privacyVersion: LEGAL_DOCUMENT_VERSION,
    },
  };
}

/**
 * Configuração pública do shell do Connect. Sem token de mapa: o token
 * público (pk.*) de cada ambiente é embutido no app em build e restrito por
 * URL/bundle no painel da Mapbox; nenhum segredo trafega por aqui.
 */
@Public()
@ApiPublicErrors()
@ApiTags('Connect')
@Controller({ path: 'connect', version: '1' })
export class ConnectConfigController {
  @Get('config')
  @Header('Cache-Control', 'public, max-age=300')
  @ApiOkResponse({ type: ConnectConfigReadModel })
  config(): ConnectConfigReadModel {
    return connectConfig(process.env);
  }
}
