import { connectControllers } from '../connect/connect.module';
import { connectConfig } from '../connect/connect-config.controller';
import { partyControllers } from './party.module';

describe('Connect/Party release exposure (CN-01)', () => {
  it('registers no Party or Connect route by default, including production', () => {
    for (const environment of [
      { NODE_ENV: 'production' },
      {
        NODE_ENV: 'production',
        PARTY_IDENTITY_ENABLED: 'false',
        CONNECT_PUBLIC_ENABLED: 'false',
      },
      { NODE_ENV: 'development' },
    ]) {
      expect(partyControllers(environment)).toEqual([]);
      expect(connectControllers(environment)).toEqual([]);
    }
  });

  it('turns each surface on independently and only with the exact value', () => {
    expect(
      partyControllers({
        NODE_ENV: 'production',
        PARTY_IDENTITY_ENABLED: 'true',
      }),
    ).toHaveLength(3);
    expect(
      partyControllers({
        NODE_ENV: 'production',
        PARTY_IDENTITY_ENABLED: 'TRUE',
      }),
    ).toEqual([]);
    expect(
      connectControllers({
        NODE_ENV: 'production',
        CONNECT_PUBLIC_ENABLED: 'true',
      }),
    ).toHaveLength(1);
    expect(
      connectControllers({
        NODE_ENV: 'production',
        PARTY_IDENTITY_ENABLED: 'true',
      }),
    ).toEqual([]);
  });

  it('serves only public style URIs and refuses anything else from the environment', () => {
    const config = connectConfig({
      CONNECT_MAPBOX_STYLE_LIGHT: 'https://evil.example/style.json',
      CONNECT_MAPBOX_STYLE_DARK: 'mapbox://styles/allbluelabs/orbit-dark',
      PARTY_IDENTITY_ENABLED: 'true',
    });
    expect(config.map.styles).toEqual({
      light: 'mapbox://styles/mapbox/light-v11',
      dark: 'mapbox://styles/allbluelabs/orbit-dark',
    });
    expect(config.features).toEqual({
      identity: true,
      discovery: false,
      requests: false,
      regionalRequests: false,
      conversations: false,
      proposals: false,
    });
  });
});
