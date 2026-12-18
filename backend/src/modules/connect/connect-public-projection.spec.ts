import {
  buildPublicSnapshot,
  publicProfileBody,
  publicSummary,
} from './connect-public-projection';
import {
  CONNECT_TAXONOMY,
  taxonomyHas,
  taxonomySelectable,
} from './connect-taxonomy';
import { connectControllers } from './connect.module';
import { connectConfig } from './connect-config.controller';

const draft = {
  displayName: 'Clima Norte',
  headline: 'Climatização em Recife',
  description: 'Instalação e manutenção de ar-condicionado.',
  logoRef: 'r2-object:logos/org/logo.webp',
  brandColor: '#0F6CBD',
  segments: ['RESIDENTIAL'],
  specialties: ['RESIDENTIAL_AC'],
  serviceMode: 'BOTH',
  acceptingRequests: true,
  businessHours: {
    weekly: [{ day: 'MON', opens: '08:00', closes: '18:00' }],
    emergency24h: false,
    internalNote: 'não publicar',
  },
  services: [
    {
      serviceCode: 'AC_CLEANING',
      equipmentTypes: ['SPLIT_HI_WALL'],
      description: null,
      conditions: null,
      commercialMode: 'STARTING_AT',
      priceFromCents: 18000,
    },
  ],
  certifications: [
    {
      kind: 'NR35',
      title: 'NR-35',
      issuer: 'SENAI',
      validUntil: new Date('2027-06-30T00:00:00Z'),
      verificationStatus: 'REJECTED',
      identifier: 'SEGREDO-1',
      evidenceFileId: 'file-1',
    },
  ],
  locations: [
    { kind: 'SERVICE_BASE', label: 'Casa do sócio', addressText: 'Rua X, 1' },
    { kind: 'STOREFRONT', label: 'Loja', addressText: 'Av. Y, 2' },
  ],
  coverage: [
    {
      kind: 'RADIUS',
      label: 'Grande Recife',
      radiusM: 15_000,
      regionName: null,
    },
  ],
  // Campos internos que nunca podem vazar, mesmo que cheguem ao mapper.
  organizationId: 'org-1',
  businessUnitId: 'unit-1',
  eligibleUntil: new Date(),
  createdByUserId: 'user-1',
};

describe('Connect — projeção pública (lista positiva)', () => {
  it('congela só os campos públicos e nunca o que é interno', () => {
    const snapshot = buildPublicSnapshot(draft, 7);
    const text = JSON.stringify(snapshot);
    for (const secret of [
      'org-1',
      'unit-1',
      'user-1',
      'SEGREDO-1',
      'file-1',
      'Casa do sócio',
      'Rua X, 1',
      'internalNote',
      'eligibleUntil',
    ])
      expect(text).not.toContain(secret);
    expect(snapshot.storefronts).toEqual([
      { label: 'Loja', address: 'Av. Y, 2' },
    ]);
    expect(snapshot.profileVersion).toBe(7);
    expect(snapshot.areas).toEqual([
      {
        kind: 'RADIUS',
        label: 'Grande Recife',
        radiusKm: 15,
        regionName: null,
      },
    ]);
  });

  it('certificação só é VERIFIED quando o Orbit verificou', () => {
    const snapshot = buildPublicSnapshot(draft, 1) as {
      certifications: { verification: string }[];
    };
    expect(snapshot.certifications[0]!.verification).toBe('DECLARED');
  });

  it('a leitura pública filtra de novo campos estranhos do snapshot', () => {
    const snapshot = {
      ...buildPublicSnapshot(draft, 1),
      organizationId: 'org-1',
      services: [
        { serviceCode: 'AC_CLEANING', secret: 'x', commercialMode: 'ON_QUOTE' },
      ],
    };
    const body = publicProfileBody({
      slug: 'clima-norte',
      snapshot,
      logoUrl: null,
      publishedAt: new Date('2026-12-18T10:00:00Z'),
      coverage: '{"type":"MultiPolygon","coordinates":[],"crs":"x"}',
      points: [
        {
          display: 'APPROXIMATE',
          label: 'Casa',
          latitude: -8.065,
          longitude: -34.875,
        },
      ],
    });
    const text = JSON.stringify(body);
    expect(text).not.toContain('org-1');
    expect(text).not.toContain('secret');
    expect(text).not.toContain('crs');
    // Rótulo só em ponto exato (estabelecimento).
    expect(body.points[0]).toEqual({
      display: 'APPROXIMATE',
      label: null,
      latitude: -8.065,
      longitude: -34.875,
    });
    expect(body.services[0]!.label).toBe('Higienização de ar-condicionado');
  });

  it('resumo do marcador usa rótulos da taxonomia', () => {
    expect(
      publicSummary({ specialties: ['RESIDENTIAL_AC'], serviceCount: 2 }, null)
        .specialties,
    ).toEqual([{ code: 'RESIDENTIAL_AC', label: 'Climatização residencial' }]);
  });
});

describe('Connect — taxonomia HVAC-R', () => {
  it('tem códigos estáveis, únicos e eixos separados', () => {
    const axes = [
      CONNECT_TAXONOMY.specialties,
      CONNECT_TAXONOMY.segments,
      CONNECT_TAXONOMY.serviceCategories,
      CONNECT_TAXONOMY.equipmentTypes,
      CONNECT_TAXONOMY.services,
      CONNECT_TAXONOMY.commercialModes,
      CONNECT_TAXONOMY.certificationKinds,
    ];
    for (const axis of axes) {
      const codes = axis.map((item) => item.code);
      expect(new Set(codes).size).toBe(codes.length);
      for (const code of codes) expect(code).toMatch(/^[A-Z][A-Z0-9_]{1,59}$/);
    }
  });

  it('cada serviço aponta para categoria, especialidades e equipamentos existentes', () => {
    for (const service of CONNECT_TAXONOMY.services) {
      expect(taxonomyHas('category', service.category)).toBe(true);
      for (const code of service.specialties)
        expect(taxonomyHas('specialty', code)).toBe(true);
      for (const code of service.equipmentTypes)
        expect(taxonomyHas('equipment', code)).toBe(true);
    }
  });

  it('cobre o escopo HVAC-R pedido', () => {
    const categories = CONNECT_TAXONOMY.serviceCategories.map((c) => c.code);
    expect(categories).toEqual(
      expect.arrayContaining([
        'INSTALLATION',
        'CLEANING',
        'PREVENTIVE_MAINTENANCE',
        'CORRECTIVE_MAINTENANCE',
        'DIAGNOSIS',
        'TECHNICAL_PROJECT',
        'PMOC',
        'INSPECTION_REPORT',
      ]),
    );
    expect(CONNECT_TAXONOMY.specialties.map((s) => s.code)).toEqual(
      expect.arrayContaining([
        'RESIDENTIAL_AC',
        'COMMERCIAL_AC',
        'COMMERCIAL_REFRIGERATION',
        'INDUSTRIAL_REFRIGERATION',
        'CENTRAL_SYSTEMS',
      ]),
    );
    expect(taxonomySelectable('service', 'TEXTO LIVRE')).toBe(false);
  });
});

describe('Connect — flags do backend', () => {
  it('gestão e descoberta pública só ligam com a flag exata', () => {
    expect(connectControllers({ NODE_ENV: 'production' })).toEqual([]);
    expect(
      connectControllers({
        NODE_ENV: 'production',
        CONNECT_PROFILES_ENABLED: 'true',
      }),
    ).toHaveLength(1);
    expect(
      connectControllers({
        NODE_ENV: 'production',
        CONNECT_PUBLIC_ENABLED: 'true',
        CONNECT_PROFILES_ENABLED: 'TRUE',
      }),
    ).toHaveLength(1);
    expect(
      connectControllers({
        NODE_ENV: 'production',
        CONNECT_PUBLIC_ENABLED: 'true',
        CONNECT_PROFILES_ENABLED: 'true',
      }),
    ).toHaveLength(3);
  });

  it('features.discovery reflete as duas flags', () => {
    expect(connectConfig({}).features.discovery).toBe(false);
    expect(
      connectConfig({ CONNECT_PUBLIC_ENABLED: 'true' }).features.discovery,
    ).toBe(false);
    expect(
      connectConfig({
        CONNECT_PUBLIC_ENABLED: 'true',
        CONNECT_PROFILES_ENABLED: 'true',
      }).features.discovery,
    ).toBe(true);
  });
});
