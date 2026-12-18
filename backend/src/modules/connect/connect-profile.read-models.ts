import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/* ---------------------------------------------------------------------- */
/* Taxonomia                                                               */
/* ---------------------------------------------------------------------- */

export class TaxonomyItemReadModel {
  @ApiProperty({ example: 'RESIDENTIAL_AC' }) code!: string;
  @ApiProperty() label!: string;
  @ApiPropertyOptional() description?: string;
  @ApiPropertyOptional() deprecated?: boolean;
}

export class TaxonomyServiceReadModel extends TaxonomyItemReadModel {
  @ApiProperty() category!: string;
  @ApiProperty({ type: [String] }) specialties!: string[];
  @ApiProperty({ type: [String] }) equipmentTypes!: string[];
}

export class ConnectTaxonomyReadModel {
  @ApiProperty({ example: '2026.12.1' }) version!: string;
  @ApiProperty({ type: [TaxonomyItemReadModel] })
  specialties!: TaxonomyItemReadModel[];
  @ApiProperty({ type: [TaxonomyItemReadModel] })
  segments!: TaxonomyItemReadModel[];
  @ApiProperty({ type: [TaxonomyItemReadModel] })
  serviceCategories!: TaxonomyItemReadModel[];
  @ApiProperty({ type: [TaxonomyItemReadModel] })
  equipmentTypes!: TaxonomyItemReadModel[];
  @ApiProperty({ type: [TaxonomyServiceReadModel] })
  services!: TaxonomyServiceReadModel[];
  @ApiProperty({ type: [TaxonomyItemReadModel] })
  commercialModes!: TaxonomyItemReadModel[];
  @ApiProperty({ type: [TaxonomyItemReadModel] })
  certificationKinds!: TaxonomyItemReadModel[];
  @ApiProperty({ type: [String] }) brandColors!: string[];
}

export class ConnectRegionReadModel {
  @ApiProperty({ example: 'recife-pe' }) code!: string;
  @ApiProperty() name!: string;
  @ApiProperty() stateCode!: string;
  @ApiProperty() latitude!: number;
  @ApiProperty() longitude!: number;
  @ApiProperty({
    enum: ['APPROXIMATE', 'OFFICIAL'],
    description: 'APPROXIMATE = círculo de referência, não o limite oficial.',
  })
  geometryPrecision!: string;
}

/* ---------------------------------------------------------------------- */
/* Empresa                                                                 */
/* ---------------------------------------------------------------------- */

class EligibilityBodyReadModel {
  @ApiProperty() eligible!: boolean;
  @ApiProperty({
    type: [String],
    enum: [
      'SUBSCRIPTION_INACTIVE',
      'PLAN_EXCLUDES_CONNECT',
      'ORGANIZATION_SUSPENDED',
      'ORGANIZATION_CLOSED',
      'UNIT_INACTIVE',
    ],
  })
  reasons!: string[];
  @ApiProperty({ nullable: true }) planKey!: string | null;
  @ApiProperty({ nullable: true }) subscriptionStatus!: string | null;
  @ApiProperty({ nullable: true, format: 'date-time' })
  validUntil!: string | null;
}

class ProfileStubReadModel {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['DRAFT', 'PUBLISHED', 'PAUSED', 'UNPUBLISHED'] })
  status!: string;
  @ApiProperty() version!: number;
}

export class ConnectEligibilityReadModel extends EligibilityBodyReadModel {
  @ApiProperty() businessUnitId!: string;
  @ApiProperty({ type: ProfileStubReadModel, nullable: true })
  profile!: ProfileStubReadModel | null;
}

class HoursIntervalReadModel {
  @ApiProperty({ enum: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] })
  day!: string;
  @ApiProperty({ example: '08:00' }) opens!: string;
  @ApiProperty({ example: '18:00' }) closes!: string;
}

export class BusinessHoursReadModel {
  @ApiProperty({ type: [HoursIntervalReadModel] })
  weekly!: HoursIntervalReadModel[];
  @ApiProperty() emergency24h!: boolean;
  @ApiProperty({ nullable: true }) note!: string | null;
}

class CompanyServiceReadModel {
  @ApiProperty() serviceCode!: string;
  @ApiProperty({ type: [String] }) equipmentTypes!: string[];
  @ApiProperty({ nullable: true }) description!: string | null;
  @ApiProperty({ nullable: true }) conditions!: string | null;
  @ApiProperty() commercialMode!: string;
  @ApiProperty({ nullable: true }) priceFromCents!: number | null;
}

class CompanyCertificationReadModel {
  @ApiProperty() id!: string;
  @ApiProperty() kind!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ nullable: true }) issuer!: string | null;
  @ApiProperty({ nullable: true }) identifier!: string | null;
  @ApiProperty({ nullable: true, format: 'date' }) validUntil!: string | null;
  @ApiProperty({ enum: ['DECLARED', 'VERIFIED', 'REJECTED'] })
  verificationStatus!: string;
  @ApiProperty() hasEvidence!: boolean;
}

class CompanyLocationReadModel {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['STOREFRONT', 'SERVICE_BASE'] }) kind!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ enum: ['EXACT', 'APPROXIMATE', 'HIDDEN'] })
  publicDisplay!: string;
  @ApiProperty() latitude!: number;
  @ApiProperty() longitude!: number;
  @ApiProperty({ enum: ['MAP_PIN', 'DEVICE_GPS'] }) source!: string;
  @ApiProperty({ nullable: true }) accuracyM!: number | null;
  @ApiProperty({ nullable: true }) addressText!: string | null;
  @ApiProperty({ format: 'date-time' }) setAt!: string;
}

class PointReadModel {
  @ApiProperty() latitude!: number;
  @ApiProperty() longitude!: number;
}

class CompanyCoverageReadModel {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['RADIUS', 'POLYGON', 'REGION'] }) kind!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ type: PointReadModel, nullable: true })
  center!: PointReadModel | null;
  @ApiProperty({ nullable: true }) radiusKm!: number | null;
  @ApiProperty({ nullable: true }) regionCode!: string | null;
  @ApiProperty({ nullable: true }) regionName!: string | null;
  @ApiProperty() areaKm2!: number;
  @ApiProperty({ description: 'GeoJSON (MultiPolygon) simplificado' })
  geometry!: object;
}

class PublicationStubReadModel {
  @ApiProperty() sequence!: number;
  @ApiProperty() profileVersion!: number;
  @ApiProperty({ format: 'date-time' }) publishedAt!: string;
}

class VisibilityReadModel {
  @ApiProperty() visible!: boolean;
  @ApiProperty({ enum: ['VISIBLE', 'PAUSED', 'NOT_PUBLISHED', 'INELIGIBLE'] })
  reason!: string;
}

class CompletenessReadModel {
  @ApiProperty() ready!: boolean;
  @ApiProperty({
    type: [String],
    example: ['description', 'services', 'coverage'],
  })
  missing!: string[];
}

export class ConnectCompanyProfileReadModel {
  @ApiProperty() id!: string;
  @ApiProperty() businessUnitId!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() slugLocked!: boolean;
  @ApiProperty({ enum: ['DRAFT', 'PUBLISHED', 'PAUSED', 'UNPUBLISHED'] })
  status!: string;
  @ApiProperty({ description: 'Use como expectedVersion na próxima escrita.' })
  version!: number;
  @ApiProperty() taxonomyVersion!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty({ nullable: true }) headline!: string | null;
  @ApiProperty({ nullable: true }) description!: string | null;
  @ApiProperty({ nullable: true }) logoUrl!: string | null;
  @ApiProperty({ nullable: true }) brandColor!: string | null;
  @ApiProperty({ type: [String] }) segments!: string[];
  @ApiProperty({ type: [String] }) specialties!: string[];
  @ApiProperty({ enum: ['ON_SITE', 'STOREFRONT', 'BOTH'] })
  serviceMode!: string;
  @ApiProperty() acceptingRequests!: boolean;
  @ApiProperty({ type: BusinessHoursReadModel })
  businessHours!: BusinessHoursReadModel;
  @ApiProperty({ type: [CompanyServiceReadModel] })
  services!: CompanyServiceReadModel[];
  @ApiProperty({ type: [CompanyCertificationReadModel] })
  certifications!: CompanyCertificationReadModel[];
  @ApiProperty({ type: [CompanyLocationReadModel] })
  locations!: CompanyLocationReadModel[];
  @ApiProperty({ type: [CompanyCoverageReadModel] })
  coverage!: CompanyCoverageReadModel[];
  @ApiProperty({ type: [String], description: 'Resumo textual das áreas.' })
  coverageSummary!: string[];
  @ApiProperty({ type: PublicationStubReadModel, nullable: true })
  publication!: PublicationStubReadModel | null;
  @ApiProperty() hasUnpublishedChanges!: boolean;
  @ApiProperty({ type: VisibilityReadModel }) visibility!: VisibilityReadModel;
  @ApiProperty({ type: CompletenessReadModel })
  completeness!: CompletenessReadModel;
  @ApiProperty({ type: EligibilityBodyReadModel })
  eligibility!: EligibilityBodyReadModel;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ nullable: true, format: 'date-time' })
  publishedAt!: string | null;
  @ApiProperty({ nullable: true, format: 'date-time' })
  pausedAt!: string | null;
  @ApiProperty({ nullable: true, format: 'date-time' })
  unpublishedAt!: string | null;
  @ApiPropertyOptional({ description: 'Só na adesão (POST).' })
  created?: boolean;
}

export class ConnectTransitionReadModel {
  @ApiProperty() id!: string;
  @ApiProperty({
    enum: [
      'CREATED',
      'PUBLISHED',
      'REPUBLISHED',
      'PAUSED',
      'RESUMED',
      'UNPUBLISHED',
    ],
  })
  action!: string;
  @ApiProperty({ nullable: true }) fromStatus!: string | null;
  @ApiProperty() toStatus!: string;
  @ApiProperty({ nullable: true }) reason!: string | null;
  @ApiProperty({ nullable: true }) publicationId!: string | null;
  @ApiProperty({ nullable: true }) actorUserId!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

/* ---------------------------------------------------------------------- */
/* Público                                                                 */
/* ---------------------------------------------------------------------- */

class CodedReadModel {
  @ApiProperty() code!: string;
  @ApiProperty() label!: string;
}

class PublicServiceReadModel {
  @ApiProperty() serviceCode!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ type: CodedReadModel, nullable: true })
  category!: CodedReadModel | null;
  @ApiProperty({ type: [CodedReadModel] }) equipmentTypes!: CodedReadModel[];
  @ApiProperty({ nullable: true }) description!: string | null;
  @ApiProperty({ nullable: true }) conditions!: string | null;
  @ApiProperty({ type: CodedReadModel }) commercialMode!: CodedReadModel;
  @ApiProperty({ nullable: true }) priceFromCents!: number | null;
}

class PublicCertificationReadModel {
  @ApiProperty({ type: CodedReadModel }) kind!: CodedReadModel;
  @ApiProperty() title!: string;
  @ApiProperty({ nullable: true }) issuer!: string | null;
  @ApiProperty({ nullable: true, format: 'date' }) validUntil!: string | null;
  @ApiProperty({
    enum: ['DECLARED', 'VERIFIED'],
    description: 'DECLARED = informada pela empresa, sem conferência do Orbit.',
  })
  verification!: string;
}

class PublicStorefrontReadModel {
  @ApiProperty() label!: string;
  @ApiProperty({ nullable: true }) address!: string | null;
}

class PublicAreaReadModel {
  @ApiProperty({ enum: ['RADIUS', 'POLYGON', 'REGION'] }) kind!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ nullable: true }) radiusKm!: number | null;
  @ApiProperty({ nullable: true }) regionName!: string | null;
}

class PublicPointReadModel {
  @ApiProperty({
    enum: ['EXACT', 'APPROXIMATE', 'AREA'],
    description:
      'EXACT = estabelecimento; APPROXIMATE = célula de ~1 km; AREA = centro aproximado da cobertura.',
  })
  display!: string;
  @ApiProperty({ nullable: true }) label!: string | null;
  @ApiProperty() latitude!: number;
  @ApiProperty() longitude!: number;
}

export class ConnectPublicProfileReadModel {
  @ApiProperty() slug!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty({ nullable: true }) headline!: string | null;
  @ApiProperty({ nullable: true }) description!: string | null;
  @ApiProperty({ nullable: true }) logoUrl!: string | null;
  @ApiProperty({ nullable: true }) brandColor!: string | null;
  @ApiProperty({ nullable: true }) taxonomyVersion!: string | null;
  @ApiProperty({ type: [CodedReadModel] }) segments!: CodedReadModel[];
  @ApiProperty({ type: [CodedReadModel] }) specialties!: CodedReadModel[];
  @ApiProperty({ enum: ['ON_SITE', 'STOREFRONT', 'BOTH'] })
  serviceMode!: string;
  @ApiProperty() acceptingRequests!: boolean;
  @ApiProperty({ type: BusinessHoursReadModel })
  businessHours!: BusinessHoursReadModel;
  @ApiProperty({ type: [PublicServiceReadModel] })
  services!: PublicServiceReadModel[];
  @ApiProperty({ type: [PublicCertificationReadModel] })
  certifications!: PublicCertificationReadModel[];
  @ApiProperty({ type: [PublicStorefrontReadModel] })
  storefronts!: PublicStorefrontReadModel[];
  @ApiProperty({ type: [PublicAreaReadModel] }) areas!: PublicAreaReadModel[];
  @ApiProperty({ type: [PublicPointReadModel] })
  points!: PublicPointReadModel[];
  @ApiProperty({
    nullable: true,
    description:
      'Cobertura pública (GeoJSON, simplificada; centros de raio aproximados).',
  })
  coverage!: object | null;
  @ApiProperty({ format: 'date-time' }) publishedAt!: string;
}

export class ConnectPreviewReadModel {
  @ApiProperty({ type: CompletenessReadModel })
  completeness!: CompletenessReadModel;
  @ApiProperty({ type: ConnectPublicProfileReadModel })
  profile!: ConnectPublicProfileReadModel;
}

class MarkerPropertiesReadModel {
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['EXACT', 'APPROXIMATE', 'AREA'] }) display!: string;
  @ApiProperty({ nullable: true }) headline!: string | null;
  @ApiProperty({ nullable: true }) logoUrl!: string | null;
  @ApiProperty({ nullable: true }) brandColor!: string | null;
  @ApiProperty({ type: [CodedReadModel] }) specialties!: CodedReadModel[];
  @ApiProperty() serviceCount!: number;
  @ApiProperty() acceptingRequests!: boolean;
  @ApiProperty() hasStorefront!: boolean;
}

class MarkerGeometryReadModel {
  @ApiProperty({ enum: ['Point'] }) type!: 'Point';
  @ApiProperty({ type: [Number], example: [-34.877, -8.0476] })
  coordinates!: number[];
}

class MarkerFeatureReadModel {
  @ApiProperty({ enum: ['Feature'] }) type!: 'Feature';
  @ApiProperty({ type: MarkerGeometryReadModel })
  geometry!: MarkerGeometryReadModel;
  @ApiProperty({ type: MarkerPropertiesReadModel })
  properties!: MarkerPropertiesReadModel;
}

export class ConnectViewportReadModel {
  @ApiProperty({ enum: ['FeatureCollection'] }) type!: 'FeatureCollection';
  @ApiProperty({ type: [MarkerFeatureReadModel] })
  features!: MarkerFeatureReadModel[];
  @ApiProperty({ description: 'true = há mais de 300; aproxime o mapa.' })
  truncated!: boolean;
}
