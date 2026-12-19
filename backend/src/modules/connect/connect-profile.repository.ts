import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  PrismaService,
  RlsTransaction,
  type PrismaTransactionClient,
} from '../../database';
import { generateUuidV7 } from '../../utils';

export type Tx = PrismaTransactionClient;

export interface ProfileScope {
  organizationId: string;
  businessUnitId: string;
}

export interface LocationRow {
  id: string;
  kind: 'STOREFRONT' | 'SERVICE_BASE';
  label: string;
  publicDisplay: 'EXACT' | 'APPROXIMATE' | 'HIDDEN';
  latitude: number;
  longitude: number;
  source: 'MAP_PIN' | 'DEVICE_GPS';
  accuracyM: number | null;
  addressText: string | null;
  setAt: Date;
}

export interface CoverageRow {
  id: string;
  kind: 'RADIUS' | 'POLYGON' | 'REGION';
  label: string;
  centerLatitude: number | null;
  centerLongitude: number | null;
  radiusM: number | null;
  regionCode: string | null;
  regionName: string | null;
  areaKm2: number;
  geojson: string;
}

export interface CoverageWrite {
  kind: 'RADIUS' | 'POLYGON' | 'REGION';
  label: string;
  center?: { latitude: number; longitude: number };
  radiusM?: number;
  regionCode?: string;
  polygon?: { latitude: number; longitude: number }[];
}

export interface LocationWrite {
  kind: 'STOREFRONT' | 'SERVICE_BASE';
  label: string;
  publicDisplay: 'EXACT' | 'APPROXIMATE' | 'HIDDEN';
  latitude: number;
  longitude: number;
  source: 'MAP_PIN' | 'DEVICE_GPS';
  accuracyM: number | null;
  addressText: string | null;
}

export interface PublicMarkerRow {
  profileId: string;
  slug: string;
  name: string;
  display: 'EXACT' | 'APPROXIMATE' | 'AREA';
  longitude: number;
  latitude: number;
  summary: Prisma.JsonValue;
}

export interface PublicProfileRow {
  profileId: string;
  publicationId: string;
  sequence: number;
  snapshot: Prisma.JsonValue;
  publishedAt: Date;
  coverage: string | null;
  points: Prisma.JsonValue;
}

export interface RegionRow {
  code: string;
  name: string;
  stateCode: string;
  latitude: number;
  longitude: number;
  geometryPrecision: string;
}

/** Grade das bases aproximadas (~1,1 km) e dos centros de raio públicos (~2,2 km). */
const BASE_GRID_DEG = 0.01;
const RADIUS_CENTER_GRID_DEG = 0.02;

const point = (latitude: number, longitude: number) =>
  Prisma.sql`postgis.ST_SetSRID(postgis.ST_MakePoint(${longitude}::float8, ${latitude}::float8), 4326)::postgis.geography`;

function polygonWkt(vertices: { latitude: number; longitude: number }[]) {
  const ring = [...vertices, vertices[0]!].map(
    (vertex) => `${vertex.longitude} ${vertex.latitude}`,
  );
  return `POLYGON((${ring.join(',')}))`;
}

/**
 * Acesso a dados do Connect. Tudo que é da empresa passa por
 * `RlsTransaction` (tenant + unidade no Postgres); tudo que é público passa
 * pelas funções `app_connect_public_*`, que conferem visibilidade ao vivo.
 */
@Injectable()
export class ConnectProfileRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rls: RlsTransaction,
  ) {}

  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.rls.run(work, { timeout: 20_000, maxWait: 5_000 });
  }

  /* ------------------------------------------------------------------ */
  /* Escopo da empresa                                                    */
  /* ------------------------------------------------------------------ */

  units(tx: Tx, organizationId: string, ids: readonly string[]) {
    return tx.businessUnit.findMany({
      where: {
        organizationId,
        id: { in: [...ids] },
        deletedAt: null,
      },
      select: {
        id: true,
        isPrimary: true,
        status: true,
        tradeName: true,
        legalName: true,
        logoUrl: true,
      },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });
  }

  organization(tx: Tx, organizationId: string) {
    return tx.organization.findUnique({
      where: { id: organizationId },
      select: {
        id: true,
        displayName: true,
        slug: true,
        status: true,
        logoUrl: true,
        deletedAt: true,
        dataPurgeStartedAt: true,
      },
    });
  }

  profileByUnit(tx: Tx, scope: ProfileScope) {
    return tx.connectBusinessProfile.findFirst({
      where: {
        organizationId: scope.organizationId,
        businessUnitId: scope.businessUnitId,
      },
      include: {
        services: { orderBy: { position: 'asc' } },
        certifications: { orderBy: { position: 'asc' } },
      },
    });
  }

  /**
   * O slug é único entre todos os tenants: a checagem atravessa o RLS por
   * uma função definer que só responde sim/não. O índice único continua
   * sendo o árbitro final (corrida entre duas empresas).
   */
  async slugAvailable(tx: Tx, slug: string, exceptProfileId: string | null) {
    const rows = await tx.$queryRaw<{ available: boolean }[]>`
      SELECT app_connect_slug_available(${slug}, ${exceptProfileId}::uuid) AS available`;
    return rows[0]?.available ?? false;
  }

  createProfile(
    tx: Tx,
    data: Prisma.ConnectBusinessProfileUncheckedCreateInput,
  ) {
    return tx.connectBusinessProfile.create({ data });
  }

  /**
   * Concorrência otimista: só grava se a versão lida ainda é a atual, e
   * avança a versão na mesma instrução.
   */
  async bump(
    tx: Tx,
    profileId: string,
    expectedVersion: number,
    data: Prisma.ConnectBusinessProfileUncheckedUpdateManyInput,
  ): Promise<boolean> {
    const result = await tx.connectBusinessProfile.updateMany({
      where: { id: profileId, version: expectedVersion },
      data: {
        ...data,
        version: { increment: 1 },
        updatedAt: new Date(),
      },
    });
    return result.count === 1;
  }

  /* ------------------------------------------------------------------ */
  /* Catálogo e certificações                                             */
  /* ------------------------------------------------------------------ */

  async replaceServices(
    tx: Tx,
    profile: { id: string } & ProfileScope,
    services: Omit<
      Prisma.ConnectProfileServiceUncheckedCreateInput,
      'id' | 'profileId' | 'organizationId' | 'businessUnitId'
    >[],
  ) {
    await tx.connectProfileService.deleteMany({
      where: { profileId: profile.id },
    });
    if (!services.length) return;
    await tx.connectProfileService.createMany({
      data: services.map((service, position) => ({
        ...service,
        id: generateUuidV7(),
        profileId: profile.id,
        organizationId: profile.organizationId,
        businessUnitId: profile.businessUnitId,
        position,
      })),
    });
  }

  certifications(tx: Tx, profileId: string) {
    return tx.connectProfileCertification.findMany({
      where: { profileId },
      orderBy: { position: 'asc' },
    });
  }

  async replaceCertifications(
    tx: Tx,
    profile: { id: string } & ProfileScope,
    rows: (Omit<
      Prisma.ConnectProfileCertificationUncheckedCreateInput,
      'profileId' | 'organizationId' | 'businessUnitId'
    > & { id: string })[],
  ) {
    await tx.connectProfileCertification.deleteMany({
      where: { profileId: profile.id, id: { notIn: rows.map((r) => r.id) } },
    });
    for (const [position, row] of rows.entries()) {
      const data = {
        kind: row.kind,
        title: row.title,
        issuer: row.issuer ?? null,
        identifier: row.identifier ?? null,
        validUntil: row.validUntil ?? null,
        position,
      };
      await tx.connectProfileCertification.upsert({
        where: { id: row.id },
        create: {
          ...data,
          id: row.id,
          profileId: profile.id,
          organizationId: profile.organizationId,
          businessUnitId: profile.businessUnitId,
        },
        update: data,
      });
    }
  }

  setEvidence(tx: Tx, certificationId: string, fileId: string | null) {
    return tx.connectProfileCertification.update({
      where: { id: certificationId },
      data: { evidenceFileId: fileId },
    });
  }

  /* ------------------------------------------------------------------ */
  /* Geografia (PostGIS é a fonte de verdade)                             */
  /* ------------------------------------------------------------------ */

  locations(tx: Tx, profileId: string) {
    return tx.$queryRaw<LocationRow[]>`
      SELECT id, kind, label, public_display AS "publicDisplay",
             postgis.ST_Y(point::postgis.geometry) AS latitude,
             postgis.ST_X(point::postgis.geometry) AS longitude,
             source, accuracy_m::float8 AS "accuracyM",
             address_text AS "addressText", set_at AS "setAt"
        FROM connect_profile_locations
       WHERE profile_id = ${profileId}::uuid
       ORDER BY position, id`;
  }

  async replaceLocations(
    tx: Tx,
    profile: { id: string } & ProfileScope,
    actorUserId: string,
    rows: LocationWrite[],
  ) {
    await tx.$executeRaw`DELETE FROM connect_profile_locations WHERE profile_id = ${profile.id}::uuid`;
    for (const [position, row] of rows.entries()) {
      await tx.$executeRaw`
        INSERT INTO connect_profile_locations
          (id, profile_id, organization_id, business_unit_id, kind, label,
           public_display, point, source, accuracy_m, address_text,
           set_by_user_id, position)
        VALUES (${generateUuidV7()}::uuid, ${profile.id}::uuid,
                ${profile.organizationId}::uuid, ${profile.businessUnitId}::uuid,
                ${row.kind}, ${row.label}, ${row.publicDisplay},
                ${point(row.latitude, row.longitude)}, ${row.source},
                ${row.accuracyM}::numeric, ${row.addressText},
                ${actorUserId}::uuid, ${position})`;
    }
  }

  coverage(tx: Tx, profileId: string) {
    return tx.$queryRaw<CoverageRow[]>`
      SELECT c.id, c.kind, c.label,
             postgis.ST_Y(c.center::postgis.geometry) AS "centerLatitude",
             postgis.ST_X(c.center::postgis.geometry) AS "centerLongitude",
             c.radius_m AS "radiusM", c.region_code AS "regionCode",
             r.name AS "regionName",
             round((postgis.ST_Area(c.area) / 1e6)::numeric, 1)::float8 AS "areaKm2",
             postgis.ST_AsGeoJSON(postgis.ST_SimplifyPreserveTopology(c.area::postgis.geometry, 0.0003), 5) AS geojson
        FROM connect_coverage_areas c
        LEFT JOIN connect_regions r ON r.code = c.region_code
       WHERE c.profile_id = ${profileId}::uuid
       ORDER BY c.position, c.id`;
  }

  /** Geometria candidata, calculada pelo PostGIS antes de gravar. */
  private areaSql(row: CoverageWrite): Prisma.Sql {
    if (row.kind === 'RADIUS')
      return Prisma.sql`postgis.ST_Multi(postgis.ST_Buffer(${point(row.center!.latitude, row.center!.longitude)}, ${row.radiusM!}::float8, 'quad_segs=16')::postgis.geometry)::postgis.geography`;
    if (row.kind === 'POLYGON')
      return Prisma.sql`postgis.ST_Multi(postgis.ST_GeomFromText(${polygonWkt(row.polygon!)}, 4326))::postgis.geography`;
    return Prisma.sql`(SELECT area FROM connect_regions WHERE code = ${row.regionCode!} AND active)`;
  }

  /** Validade e área de uma geometria candidata (null = região inexistente). */
  async inspectArea(
    tx: Tx,
    row: CoverageWrite,
  ): Promise<{ valid: boolean; areaKm2: number; reason: string } | null> {
    const area = this.areaSql(row);
    const [result] = await tx.$queryRaw<
      { valid: boolean | null; areaKm2: number | null; reason: string | null }[]
    >`
      WITH g AS (SELECT ${area} AS area)
      SELECT postgis.ST_IsValid(area::postgis.geometry) AS valid,
             (postgis.ST_Area(area) / 1e6)::float8 AS "areaKm2",
             postgis.ST_IsValidReason(area::postgis.geometry) AS reason
        FROM g`;
    if (!result || result.valid === null) return null;
    return {
      valid: result.valid,
      areaKm2: result.areaKm2 ?? 0,
      reason: result.reason ?? '',
    };
  }

  async replaceCoverage(
    tx: Tx,
    profile: { id: string } & ProfileScope,
    rows: CoverageWrite[],
  ) {
    await tx.$executeRaw`DELETE FROM connect_coverage_areas WHERE profile_id = ${profile.id}::uuid`;
    for (const [position, row] of rows.entries()) {
      const center =
        row.kind === 'RADIUS'
          ? point(row.center!.latitude, row.center!.longitude)
          : Prisma.sql`NULL`;
      await tx.$executeRaw`
        INSERT INTO connect_coverage_areas
          (id, profile_id, organization_id, business_unit_id, kind, label,
           center, radius_m, region_code, area, position)
        VALUES (${generateUuidV7()}::uuid, ${profile.id}::uuid,
                ${profile.organizationId}::uuid, ${profile.businessUnitId}::uuid,
                ${row.kind}, ${row.label}, ${center},
                ${row.kind === 'RADIUS' ? row.radiusM! : null}::int,
                ${row.kind === 'REGION' ? row.regionCode! : null},
                ${this.areaSql(row)}, ${position})`;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Publicação                                                           */
  /* ------------------------------------------------------------------ */

  livePublication(tx: Tx, profileId: string) {
    return tx.connectProfilePublication.findFirst({
      where: { profileId, state: 'LIVE' },
      select: {
        id: true,
        sequence: true,
        profileVersion: true,
        publishedAt: true,
        slug: true,
      },
    });
  }

  /**
   * Congela o rascunho atual como projeção pública: snapshot (lista
   * positiva, montado no serviço), cobertura exata e pública, e os pontos
   * do mapa. A publicação anterior vira SUPERSEDED na mesma transação.
   */
  async publish(
    tx: Tx,
    input: {
      profile: { id: string; slug: string; version: number } & ProfileScope;
      snapshot: Prisma.InputJsonObject;
      serviceCodes: string[];
      actorUserId: string;
    },
  ): Promise<{ id: string; sequence: number }> {
    const { profile } = input;
    await tx.$executeRaw`
      UPDATE connect_profile_publications
         SET state = 'SUPERSEDED', withdrawn_at = now()
       WHERE profile_id = ${profile.id}::uuid AND state = 'LIVE'`;
    const [last] = await tx.$queryRaw<{ sequence: number | null }[]>`
      SELECT max(sequence) AS sequence FROM connect_profile_publications
       WHERE profile_id = ${profile.id}::uuid`;
    const sequence = (last?.sequence ?? 0) + 1;
    const id = generateUuidV7();
    const empty = Prisma.sql`postgis.ST_GeomFromText('MULTIPOLYGON EMPTY', 4326)::postgis.geography`;
    await tx.$executeRaw`
      INSERT INTO connect_profile_publications
        (id, profile_id, organization_id, business_unit_id, sequence,
         profile_version, state, slug, snapshot, service_codes, coverage,
         public_coverage, published_by_user_id)
      SELECT ${id}::uuid, ${profile.id}::uuid, ${profile.organizationId}::uuid,
             ${profile.businessUnitId}::uuid, ${sequence}, ${profile.version},
             'LIVE', ${profile.slug}, ${JSON.stringify(input.snapshot)}::jsonb,
             ${input.serviceCodes}::varchar[],
             coalesce((SELECT postgis.ST_Multi(postgis.ST_CollectionExtract(
                        postgis.ST_Union(area::postgis.geometry), 3))::postgis.geography
                         FROM connect_coverage_areas WHERE profile_id = ${profile.id}::uuid), ${empty}),
             coalesce((SELECT postgis.ST_Multi(postgis.ST_CollectionExtract(
                        postgis.ST_Union(CASE WHEN kind = 'RADIUS'
                          THEN postgis.ST_Buffer(app_connect_snap(center, ${RADIUS_CENTER_GRID_DEG}::float8),
                                                 radius_m::float8, 'quad_segs=16')::postgis.geometry
                          ELSE area::postgis.geometry END), 3))::postgis.geography
                         FROM connect_coverage_areas WHERE profile_id = ${profile.id}::uuid), ${empty}),
             ${input.actorUserId}::uuid`;
    // Estabelecimentos: ponto exato. Bases: célula de ~1 km ou nada.
    await tx.$executeRaw`
      INSERT INTO connect_publication_points
        (id, publication_id, profile_id, organization_id, business_unit_id,
         display, label, point)
      SELECT gen_random_uuid(), ${id}::uuid, profile_id, organization_id,
             business_unit_id,
             CASE WHEN kind = 'STOREFRONT' THEN 'EXACT' ELSE 'APPROXIMATE' END,
             CASE WHEN kind = 'STOREFRONT' THEN label ELSE NULL END,
             CASE WHEN kind = 'STOREFRONT' THEN point
                  ELSE app_connect_snap(point, ${BASE_GRID_DEG}::float8) END
        FROM connect_profile_locations
       WHERE profile_id = ${profile.id}::uuid AND public_display <> 'HIDDEN'`;
    // Sem ponto público: um marcador de área, no centro (aproximado) da
    // cobertura pública — nunca na base privada.
    await tx.$executeRaw`
      INSERT INTO connect_publication_points
        (id, publication_id, profile_id, organization_id, business_unit_id,
         display, label, point)
      SELECT gen_random_uuid(), pub.id, pub.profile_id, pub.organization_id,
             pub.business_unit_id, 'AREA', NULL,
             app_connect_snap(postgis.ST_PointOnSurface(pub.public_coverage::postgis.geometry)::postgis.geography,
                              ${BASE_GRID_DEG}::float8)
        FROM connect_profile_publications pub
       WHERE pub.id = ${id}::uuid
         AND NOT postgis.ST_IsEmpty(pub.public_coverage::postgis.geometry)
         AND NOT EXISTS (SELECT 1 FROM connect_publication_points p WHERE p.publication_id = pub.id)`;
    return { id, sequence };
  }

  withdraw(tx: Tx, profileId: string) {
    return tx.$executeRaw`
      UPDATE connect_profile_publications
         SET state = 'WITHDRAWN', withdrawn_at = now()
       WHERE profile_id = ${profileId}::uuid AND state = 'LIVE'`;
  }

  transitionByKey(tx: Tx, profileId: string, idempotencyKey: string) {
    return tx.connectProfileTransition.findFirst({
      where: { profileId, idempotencyKey },
    });
  }

  recordTransition(
    tx: Tx,
    data: Omit<Prisma.ConnectProfileTransitionUncheckedCreateInput, 'id'>,
  ) {
    return tx.connectProfileTransition.create({
      data: { ...data, id: generateUuidV7() },
    });
  }

  history(tx: Tx, profileId: string, take = 50) {
    return tx.connectProfileTransition.findMany({
      where: { profileId },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }

  /* ------------------------------------------------------------------ */
  /* Elegibilidade                                                        */
  /* ------------------------------------------------------------------ */

  setEligibility(
    tx: Tx,
    profileId: string,
    value: { until: Date | null; reason: string | null },
  ) {
    return tx.connectBusinessProfile.update({
      where: { id: profileId },
      data: {
        eligibleUntil: value.until,
        eligibilityReason: value.reason,
        eligibilityCheckedAt: new Date(),
      },
    });
  }

  /** Fila do worker — via função definer (atravessa tenants, só ids). */
  eligibilityDue(limit: number) {
    return this.prisma.$queryRaw<
      { profileId: string; organizationId: string; businessUnitId: string }[]
    >`SELECT * FROM app_connect_eligibility_due(${limit}::int)`;
  }

  /* ------------------------------------------------------------------ */
  /* Leitura pública (sem tenant)                                         */
  /* ------------------------------------------------------------------ */

  viewport(input: {
    minLng: number;
    minLat: number;
    maxLng: number;
    maxLat: number;
    service: string | null;
    limit: number;
  }) {
    return this.prisma.$queryRaw<PublicMarkerRow[]>`
      SELECT * FROM app_connect_public_viewport(
        ${input.minLng}::float8, ${input.minLat}::float8,
        ${input.maxLng}::float8, ${input.maxLat}::float8,
        ${input.service}::text, ${input.limit}::int)`;
  }

  async publicProfile(slug: string): Promise<PublicProfileRow | null> {
    const rows = await this.prisma.$queryRaw<PublicProfileRow[]>`
      SELECT * FROM app_connect_public_profile(${slug})`;
    return rows[0] ?? null;
  }

  async discoverable(profileId: string): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<{ visible: boolean }[]>`
      SELECT app_connect_profile_discoverable(${profileId}::uuid) AS visible`;
    return rows[0]?.visible ?? false;
  }

  publicRegions() {
    return this.prisma.$queryRaw<RegionRow[]>`
      SELECT code, name, state_code AS "stateCode",
             postgis.ST_Y(centroid::postgis.geometry) AS latitude,
             postgis.ST_X(centroid::postgis.geometry) AS longitude,
             geometry_precision AS "geometryPrecision"
        FROM connect_regions WHERE active ORDER BY name`;
  }
}
