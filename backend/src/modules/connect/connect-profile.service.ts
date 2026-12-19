import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  BaseException,
  BusinessException,
  ConflictException,
  EntityNotFoundException,
  ForbiddenException,
  ValidationException,
} from '../../exceptions';
import { generateUuidV7 } from '../../utils';
import { BrandImageService } from '../storage/brand-image.service';
import { FileObjectService } from '../storage/file-object.service';
import {
  ConnectEligibilityService,
  type ConnectEligibility,
} from './connect-eligibility.service';
import {
  CONNECT_LIMITS,
  type ConnectCoverageInputDto,
  type ConnectLocationInputDto,
  type ReplaceConnectCertificationsDto,
  type ReplaceConnectServicesDto,
  type UpdateConnectProfileDto,
} from './connect-profile.dto';
import {
  ConnectProfileRepository,
  type CoverageRow,
  type CoverageWrite,
  type LocationRow,
  type ProfileScope,
  type Tx,
} from './connect-profile.repository';
import {
  buildPublicSnapshot,
  logoRefOf,
  normalizeHours,
  publicProfileBody,
  publicSummary,
} from './connect-public-projection';
import {
  CONNECT_TAXONOMY,
  CONNECT_TAXONOMY_VERSION,
  taxonomySelectable,
} from './connect-taxonomy';

export interface ConnectActor {
  organizationId: string;
  userId: string;
  businessUnitIds: readonly string[];
}

export type ConnectProfileStatus =
  'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'UNPUBLISHED';
export type ConnectTransitionAction =
  'publish' | 'pause' | 'resume' | 'unpublish';

/** Território brasileiro (mesma caixa da constraint do banco). */
const BRAZIL = { minLng: -74.5, maxLng: -28.0, minLat: -34.5, maxLat: 6.0 };
const MAX_POLYGON_KM2 = 20_000;
const MAX_VIEWPORT_SPAN_DEG = 25;
const EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;

type DraftProfile = NonNullable<
  Awaited<ReturnType<ConnectProfileRepository['profileByUnit']>>
>;

const inBrazil = (latitude: number, longitude: number) =>
  longitude >= BRAZIL.minLng &&
  longitude <= BRAZIL.maxLng &&
  latitude >= BRAZIL.minLat &&
  latitude <= BRAZIL.maxLat;

const locationInvalid = (message: string, field?: string) =>
  new ValidationException(
    message,
    field ? { field } : undefined,
    'CONNECT_LOCATION_INVALID',
  );

function slugify(value: string): string {
  const base = value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return base.length >= 3 ? base : `empresa-${base || 'orbit'}`;
}

@Injectable()
export class ConnectProfileService {
  constructor(
    private readonly repository: ConnectProfileRepository,
    private readonly eligibility: ConnectEligibilityService,
    private readonly brand: BrandImageService,
    private readonly files: FileObjectService,
  ) {}

  /* ------------------------------------------------------------------ */
  /* Escopo                                                              */
  /* ------------------------------------------------------------------ */

  /**
   * Unidade alvo: a pedida (se a pessoa tem acesso a ela) ou a principal
   * entre as dela. Pedir uma unidade fora do escopo é 403 — e o RLS
   * recusaria de qualquer forma.
   */
  async scope(actor: ConnectActor, requested?: string): Promise<ProfileScope> {
    if (requested && !actor.businessUnitIds.includes(requested))
      throw new ForbiddenException(
        'Você não tem acesso a esta unidade.',
        'CONNECT_UNIT_FORBIDDEN',
      );
    const units = await this.repository.transaction((tx) =>
      this.repository.units(
        tx,
        actor.organizationId,
        requested ? [requested] : actor.businessUnitIds,
      ),
    );
    const unit = units[0];
    if (!unit)
      throw new ForbiddenException(
        'Nenhuma unidade disponível para o Connect.',
        'CONNECT_UNIT_FORBIDDEN',
      );
    return { organizationId: actor.organizationId, businessUnitId: unit.id };
  }

  /* ------------------------------------------------------------------ */
  /* Leitura do rascunho                                                 */
  /* ------------------------------------------------------------------ */

  async eligibilityFor(actor: ConnectActor, requested?: string) {
    const scope = await this.scope(actor, requested);
    const [eligibility, profile] = await Promise.all([
      this.eligibility.evaluate(scope.organizationId, scope.businessUnitId),
      this.repository.transaction((tx) =>
        this.repository.profileByUnit(tx, scope),
      ),
    ]);
    return {
      businessUnitId: scope.businessUnitId,
      ...this.eligibilityView(eligibility),
      profile: profile
        ? { id: profile.id, status: profile.status, version: profile.version }
        : null,
    };
  }

  async get(actor: ConnectActor, requested?: string) {
    const scope = await this.scope(actor, requested);
    const eligibility = await this.eligibility.evaluate(
      scope.organizationId,
      scope.businessUnitId,
    );
    return this.repository.transaction(async (tx) => {
      const profile = await this.requireProfile(tx, scope);
      return this.view(tx, profile, eligibility);
    });
  }

  private async requireProfile(tx: Tx, scope: ProfileScope) {
    const profile = await this.repository.profileByUnit(tx, scope);
    if (!profile)
      throw new BaseNotFound('Esta unidade ainda não aderiu ao Orbit Connect.');
    return profile;
  }

  private eligibilityView(eligibility: ConnectEligibility) {
    return {
      eligible: eligibility.eligible,
      reasons: eligibility.reasons,
      planKey: eligibility.planKey,
      subscriptionStatus: eligibility.subscriptionStatus,
      validUntil: eligibility.validUntil?.toISOString() ?? null,
    };
  }

  private async view(
    tx: Tx,
    profile: DraftProfile,
    eligibility: ConnectEligibility,
  ) {
    const [locations, coverage, publication] = await Promise.all([
      this.repository.locations(tx, profile.id),
      this.repository.coverage(tx, profile.id),
      this.repository.livePublication(tx, profile.id),
    ]);
    const completeness = this.completeness(profile, locations, coverage);
    const visible =
      profile.status === 'PUBLISHED' &&
      Boolean(publication) &&
      Boolean(profile.eligibleUntil && profile.eligibleUntil > new Date());
    return {
      id: profile.id,
      businessUnitId: profile.businessUnitId,
      slug: profile.slug,
      slugLocked: profile.slugLocked,
      status: profile.status as ConnectProfileStatus,
      version: profile.version,
      taxonomyVersion: profile.taxonomyVersion,
      displayName: profile.displayName,
      headline: profile.headline,
      description: profile.description,
      logoUrl: await this.brand.url(profile.logoRef),
      brandColor: profile.brandColor,
      segments: profile.segments,
      specialties: profile.specialties,
      serviceMode: profile.serviceMode,
      acceptingRequests: profile.acceptingRequests,
      businessHours: normalizeHours(profile.businessHours),
      services: profile.services.map((service) => ({
        serviceCode: service.serviceCode,
        equipmentTypes: service.equipmentTypes,
        description: service.description,
        conditions: service.conditions,
        commercialMode: service.commercialMode,
        priceFromCents: service.priceFromCents,
      })),
      certifications: profile.certifications.map((certification) => ({
        id: certification.id,
        kind: certification.kind,
        title: certification.title,
        issuer: certification.issuer,
        identifier: certification.identifier,
        validUntil:
          certification.validUntil?.toISOString().slice(0, 10) ?? null,
        verificationStatus: certification.verificationStatus,
        hasEvidence: Boolean(certification.evidenceFileId),
      })),
      locations: locations.map((location) => this.locationView(location)),
      coverage: coverage.map((area) => this.coverageView(area)),
      coverageSummary: this.coverageSummary(coverage),
      publication: publication
        ? {
            sequence: publication.sequence,
            profileVersion: publication.profileVersion,
            publishedAt: publication.publishedAt.toISOString(),
          }
        : null,
      hasUnpublishedChanges: publication
        ? publication.profileVersion !== profile.version
        : profile.status !== 'DRAFT',
      visibility: {
        visible,
        reason: visible
          ? 'VISIBLE'
          : profile.status === 'PAUSED'
            ? 'PAUSED'
            : profile.status !== 'PUBLISHED'
              ? 'NOT_PUBLISHED'
              : 'INELIGIBLE',
      },
      completeness,
      eligibility: this.eligibilityView(eligibility),
      updatedAt: profile.updatedAt.toISOString(),
      publishedAt: profile.publishedAt?.toISOString() ?? null,
      pausedAt: profile.pausedAt?.toISOString() ?? null,
      unpublishedAt: profile.unpublishedAt?.toISOString() ?? null,
    };
  }

  private locationView(location: LocationRow) {
    return {
      id: location.id,
      kind: location.kind,
      label: location.label,
      publicDisplay: location.publicDisplay,
      latitude: Number(location.latitude),
      longitude: Number(location.longitude),
      source: location.source,
      accuracyM:
        location.accuracyM === null ? null : Number(location.accuracyM),
      addressText: location.addressText,
      setAt: location.setAt.toISOString(),
    };
  }

  private coverageView(area: CoverageRow) {
    return {
      id: area.id,
      kind: area.kind,
      label: area.label,
      center:
        area.centerLatitude === null || area.centerLongitude === null
          ? null
          : {
              latitude: Number(area.centerLatitude),
              longitude: Number(area.centerLongitude),
            },
      radiusKm: area.radiusM === null ? null : area.radiusM / 1000,
      regionCode: area.regionCode,
      regionName: area.regionName,
      areaKm2: Number(area.areaKm2),
      geometry: safeGeometry(area.geojson),
    };
  }

  /** Resumo textual das áreas — o que o portal web mostra (sem mapa). */
  private coverageSummary(coverage: CoverageRow[]): string[] {
    return coverage.map((area) => {
      if (area.kind === 'RADIUS')
        return `${area.label}: raio de ${(area.radiusM ?? 0) / 1000} km`;
      if (area.kind === 'REGION')
        return `${area.label}: ${area.regionName ?? area.regionCode} (região de referência)`;
      return `${area.label}: área desenhada no mapa (${Number(area.areaKm2).toLocaleString('pt-BR')} km²)`;
    });
  }

  private completeness(
    profile: DraftProfile,
    locations: LocationRow[],
    coverage: CoverageRow[],
  ) {
    const missing: string[] = [];
    if (profile.displayName.trim().length < 2) missing.push('displayName');
    if ((profile.description ?? '').trim().length < 30)
      missing.push('description');
    if (!profile.specialties.length) missing.push('specialties');
    if (!profile.services.length) missing.push('services');
    const hours = normalizeHours(profile.businessHours);
    if (!hours.weekly.length && !hours.emergency24h)
      missing.push('businessHours');
    const storefront = locations.some((l) => l.kind === 'STOREFRONT');
    if (profile.serviceMode !== 'STOREFRONT' && !coverage.length)
      missing.push('coverage');
    if (profile.serviceMode !== 'ON_SITE' && !storefront)
      missing.push('storefront');
    return { ready: missing.length === 0, missing };
  }

  /* ------------------------------------------------------------------ */
  /* Adesão e edição                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * Adesão: cria o rascunho com dados da unidade/organização como ponto de
   * partida. Nada é publicado; contatos, documento e endereço da empresa
   * não são copiados. Repetir a adesão devolve o rascunho existente.
   */
  async create(actor: ConnectActor, requested?: string) {
    const scope = await this.scope(actor, requested);
    const eligibility = await this.eligibility.evaluate(
      scope.organizationId,
      scope.businessUnitId,
    );
    if (
      eligibility.reasons.includes('ORGANIZATION_CLOSED') ||
      eligibility.reasons.includes('ORGANIZATION_SUSPENDED')
    )
      throw new ForbiddenException(
        'A organização não pode aderir ao Orbit Connect agora.',
        'CONNECT_NOT_ELIGIBLE',
      );
    return this.repository.transaction(async (tx) => {
      const existing = await this.repository.profileByUnit(tx, scope);
      if (existing)
        return {
          created: false,
          ...(await this.view(tx, existing, eligibility)),
        };
      const [organization, unit] = await Promise.all([
        this.repository.organization(tx, scope.organizationId),
        this.repository
          .units(tx, scope.organizationId, [scope.businessUnitId])
          .then((units) => units[0]),
      ]);
      const displayName = (
        unit?.tradeName ||
        organization?.displayName ||
        unit?.legalName ||
        'Minha empresa'
      ).slice(0, 120);
      let slug = slugify(displayName);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        if (await this.repository.slugAvailable(tx, slug, null)) break;
        slug = `${slugify(displayName).slice(0, 70)}-${generateUuidV7().slice(-6)}`;
      }
      const id = generateUuidV7();
      await this.repository.createProfile(tx, {
        id,
        organizationId: scope.organizationId,
        businessUnitId: scope.businessUnitId,
        slug,
        displayName,
        logoRef: unit?.logoUrl ?? organization?.logoUrl ?? null,
        taxonomyVersion: CONNECT_TAXONOMY_VERSION,
        createdByUserId: actor.userId,
        updatedByUserId: actor.userId,
      });
      await this.repository.recordTransition(tx, {
        profileId: id,
        organizationId: scope.organizationId,
        businessUnitId: scope.businessUnitId,
        action: 'CREATED',
        fromStatus: null,
        toStatus: 'DRAFT',
        actorUserId: actor.userId,
      });
      const profile = await this.requireProfile(tx, scope);
      return { created: true, ...(await this.view(tx, profile, eligibility)) };
    });
  }

  async update(
    actor: ConnectActor,
    requested: string | undefined,
    input: UpdateConnectProfileDto,
  ) {
    const scope = await this.scope(actor, requested);
    return this.mutate(
      actor,
      scope,
      input.expectedVersion,
      async (tx, profile) => {
        const data: Prisma.ConnectBusinessProfileUncheckedUpdateManyInput = {};
        if (input.displayName !== undefined)
          data.displayName = input.displayName.trim();
        if (input.headline !== undefined)
          data.headline = input.headline?.trim() || null;
        if (input.description !== undefined)
          data.description = input.description?.trim() || null;
        if (input.brandColor !== undefined) data.brandColor = input.brandColor;
        if (input.segments !== undefined)
          data.segments = this.selectable('segment', input.segments);
        if (input.specialties !== undefined)
          data.specialties = this.selectable('specialty', input.specialties);
        if (input.serviceMode !== undefined)
          data.serviceMode = input.serviceMode;
        if (input.acceptingRequests !== undefined)
          data.acceptingRequests = input.acceptingRequests;
        if (input.businessHours !== undefined)
          data.businessHours = this.hours(input.businessHours);
        if (input.slug !== undefined && input.slug !== profile.slug) {
          if (profile.slugLocked)
            throw new BusinessException(
              'O endereço público não muda depois da primeira publicação.',
              'CONNECT_SLUG_LOCKED',
            );
          if (
            !(await this.repository.slugAvailable(tx, input.slug, profile.id))
          )
            throw new ConflictException(
              'Este endereço público já está em uso.',
              'CONNECT_SLUG_TAKEN',
            );
          data.slug = input.slug;
        }
        return data;
      },
    );
  }

  private selectable(
    axis: 'segment' | 'specialty',
    values: readonly string[],
  ): string[] {
    const unique = [...new Set(values)];
    const invalid = unique.filter((code) => !taxonomySelectable(axis, code));
    if (invalid.length)
      throw new ValidationException(
        'Código fora da taxonomia vigente.',
        {
          invalid,
        },
        'CONNECT_TAXONOMY_INVALID',
      );
    return unique;
  }

  private hours(input: NonNullable<UpdateConnectProfileDto['businessHours']>) {
    const perDay = new Map<string, number>();
    for (const interval of input.weekly) {
      if (interval.closes <= interval.opens)
        throw new ValidationException(
          'O horário de fechamento precisa ser depois da abertura.',
          { day: interval.day },
        );
      const count = (perDay.get(interval.day) ?? 0) + 1;
      if (count > CONNECT_LIMITS.hoursPerDay)
        throw new ValidationException('No máximo dois turnos por dia.', {
          day: interval.day,
        });
      perDay.set(interval.day, count);
    }
    return {
      weekly: input.weekly.map(({ day, opens, closes }) => ({
        day,
        opens,
        closes,
      })),
      emergency24h: input.emergency24h,
      note: input.note?.trim() || null,
    };
  }

  async setLogo(
    actor: ConnectActor,
    requested: string | undefined,
    expectedVersion: number,
    dataUri: string | null,
  ) {
    const scope = await this.scope(actor, requested);
    const stored = dataUri
      ? await this.brand.store(
          scope.organizationId,
          scope.businessUnitId,
          dataUri,
        )
      : null;
    return this.mutate(actor, scope, expectedVersion, () =>
      Promise.resolve({ logoRef: stored }),
    );
  }

  async replaceServices(
    actor: ConnectActor,
    requested: string | undefined,
    input: ReplaceConnectServicesDto,
  ) {
    const scope = await this.scope(actor, requested);
    const seen = new Set<string>();
    for (const service of input.services) {
      if (seen.has(service.serviceCode))
        throw new ValidationException('Serviço repetido no catálogo.', {
          serviceCode: service.serviceCode,
        });
      seen.add(service.serviceCode);
      if (!taxonomySelectable('service', service.serviceCode))
        throw new ValidationException(
          'Serviço fora da taxonomia vigente.',
          { serviceCode: service.serviceCode },
          'CONNECT_TAXONOMY_INVALID',
        );
      const priced = ['VISIT_FEE', 'STARTING_AT'].includes(
        service.commercialMode,
      );
      if (priced !== (service.priceFromCents != null))
        throw new ValidationException(
          priced
            ? 'Informe o valor para esta modalidade.'
            : 'Esta modalidade não tem valor informado.',
          { serviceCode: service.serviceCode },
        );
    }
    return this.mutate(
      actor,
      scope,
      input.expectedVersion,
      async (tx, profile) => {
        await this.repository.replaceServices(
          tx,
          profile,
          input.services.map((service) => ({
            serviceCode: service.serviceCode,
            equipmentTypes: [...new Set(service.equipmentTypes)],
            description: service.description?.trim() || null,
            conditions: service.conditions?.trim() || null,
            commercialMode: service.commercialMode,
            priceFromCents: service.priceFromCents ?? null,
          })),
        );
        return {};
      },
    );
  }

  async replaceCertifications(
    actor: ConnectActor,
    requested: string | undefined,
    input: ReplaceConnectCertificationsDto,
  ) {
    const scope = await this.scope(actor, requested);
    return this.mutate(
      actor,
      scope,
      input.expectedVersion,
      async (tx, profile) => {
        const current = new Set(profile.certifications.map((c) => c.id));
        const rows = input.certifications.map((certification) => {
          if (certification.id && !current.has(certification.id))
            throw new EntityNotFoundException(
              'Certification',
              certification.id,
            );
          return {
            id: certification.id ?? generateUuidV7(),
            kind: certification.kind,
            title: certification.title.trim(),
            issuer: certification.issuer?.trim() || null,
            identifier: certification.identifier?.trim() || null,
            validUntil: certification.validUntil
              ? new Date(`${certification.validUntil.slice(0, 10)}T00:00:00Z`)
              : null,
          };
        });
        await this.repository.replaceCertifications(tx, profile, rows);
        return {};
      },
    );
  }

  /**
   * Evidência de certificação: arquivo privado da empresa (imagem ou PDF,
   * ≤ 5 MB), guardado no storage do tenant. Nunca entra na projeção
   * pública; a verificação continua sendo do Orbit.
   */
  async setEvidence(
    actor: ConnectActor,
    requested: string | undefined,
    certificationId: string,
    dataUri: string,
  ) {
    const scope = await this.scope(actor, requested);
    const match =
      /^data:(image\/png|image\/jpeg|image\/webp|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(
        dataUri,
      );
    if (!match)
      throw new ValidationException(
        'Envie uma imagem (PNG, JPEG, WebP) ou um PDF.',
      );
    const body = Buffer.from(match[2]!, 'base64');
    if (!body.length || body.length > EVIDENCE_MAX_BYTES)
      throw new ValidationException('A evidência precisa ter até 5 MB.');
    if (
      match[1] === 'application/pdf' &&
      !body.subarray(0, 5).equals(Buffer.from('%PDF-'))
    )
      throw new ValidationException('O arquivo enviado não é um PDF válido.');
    return this.repository.transaction(async (tx) => {
      const profile = await this.requireProfile(tx, scope);
      if (!profile.certifications.some((c) => c.id === certificationId))
        throw new EntityNotFoundException('Certification', certificationId);
      const file = await this.files.storeWith(tx, {
        organizationId: scope.organizationId,
        businessUnitId: scope.businessUnitId,
        namespace: 'attachments',
        fileName:
          match[1] === 'application/pdf' ? 'certificacao.pdf' : 'certificacao',
        mimeType: match[1]!,
        body,
        metadata: {
          purpose: 'CONNECT_CERTIFICATION_EVIDENCE',
          certificationId,
        },
        createdById: actor.userId,
      });
      await this.repository.setEvidence(tx, certificationId, file.id);
      return { certificationId, hasEvidence: true };
    });
  }

  /* ------------------------------------------------------------------ */
  /* Geografia — só pelo app (MOBILE), validada aqui e no PostGIS         */
  /* ------------------------------------------------------------------ */

  async replaceLocations(
    actor: ConnectActor,
    requested: string | undefined,
    expectedVersion: number,
    locations: ConnectLocationInputDto[],
  ) {
    const scope = await this.scope(actor, requested);
    for (const [index, location] of locations.entries()) {
      const field = `locations[${index}]`;
      if (!inBrazil(location.latitude, location.longitude))
        throw locationInvalid('O ponto precisa estar no Brasil.', field);
      if (location.kind === 'STOREFRONT') {
        if (location.publicDisplay !== 'EXACT')
          throw locationInvalid(
            'Um estabelecimento aberto ao público aparece no ponto exato.',
            field,
          );
        if ((location.addressText ?? '').trim().length < 5)
          throw locationInvalid(
            'Informe o endereço do estabelecimento.',
            field,
          );
      } else if (location.publicDisplay === 'EXACT')
        throw locationInvalid(
          'Uma base de atendimento só aparece de forma aproximada ou oculta.',
          field,
        );
      if (
        location.source === 'DEVICE_GPS' &&
        (location.accuracyM == null || location.accuracyM > 100)
      )
        throw locationInvalid(
          'A posição do GPS está imprecisa (mais de 100 m). Ajuste o pino no mapa.',
          field,
        );
    }
    return this.mutate(actor, scope, expectedVersion, async (tx, profile) => {
      await this.repository.replaceLocations(
        tx,
        profile,
        actor.userId,
        locations.map((location) => ({
          kind: location.kind,
          label: location.label.trim(),
          publicDisplay: location.publicDisplay,
          latitude: location.latitude,
          longitude: location.longitude,
          source: location.source,
          accuracyM:
            location.source === 'DEVICE_GPS'
              ? (location.accuracyM ?? null)
              : null,
          // Base de atendimento: endereço nunca é guardado — só o ponto.
          addressText:
            location.kind === 'STOREFRONT'
              ? (location.addressText?.trim() ?? null)
              : null,
        })),
      );
      return {};
    });
  }

  async replaceCoverage(
    actor: ConnectActor,
    requested: string | undefined,
    expectedVersion: number,
    areas: ConnectCoverageInputDto[],
  ) {
    const scope = await this.scope(actor, requested);
    const rows: CoverageWrite[] = areas.map((area, index) =>
      this.coverageWrite(area, `areas[${index}]`),
    );
    return this.mutate(actor, scope, expectedVersion, async (tx, profile) => {
      for (const [index, row] of rows.entries()) {
        const inspected = await this.repository.inspectArea(tx, row);
        const field = `areas[${index}]`;
        if (!inspected)
          throw locationInvalid('Região de referência desconhecida.', field);
        if (!inspected.valid)
          throw locationInvalid(
            'O polígono se cruza ou não fecha uma área válida.',
            field,
          );
        if (inspected.areaKm2 > MAX_POLYGON_KM2)
          throw locationInvalid(
            `Cada área pode ter até ${MAX_POLYGON_KM2.toLocaleString('pt-BR')} km².`,
            field,
          );
      }
      await this.repository.replaceCoverage(tx, profile, rows);
      return {};
    });
  }

  private coverageWrite(
    area: ConnectCoverageInputDto,
    field: string,
  ): CoverageWrite {
    const label = area.label.trim();
    if (area.kind === 'RADIUS') {
      if (!area.center || area.radiusKm == null)
        throw locationInvalid('Informe o centro e o raio.', field);
      if (!inBrazil(area.center.latitude, area.center.longitude))
        throw locationInvalid('O centro precisa estar no Brasil.', field);
      return {
        kind: 'RADIUS',
        label,
        center: area.center,
        radiusM: Math.round(area.radiusKm * 1000),
      };
    }
    if (area.kind === 'REGION') {
      if (!area.regionCode)
        throw locationInvalid('Escolha a região de referência.', field);
      return { kind: 'REGION', label, regionCode: area.regionCode };
    }
    const polygon = area.polygon ?? [];
    if (polygon.length < 3 || polygon.length > CONNECT_LIMITS.polygonVertices)
      throw locationInvalid('O polígono precisa de 3 a 200 vértices.', field);
    if (polygon.some((vertex) => !inBrazil(vertex.latitude, vertex.longitude)))
      throw locationInvalid(
        'Todos os vértices precisam estar no Brasil.',
        field,
      );
    return { kind: 'POLYGON', label, polygon };
  }

  async regions() {
    return this.repository.publicRegions();
  }

  /* ------------------------------------------------------------------ */
  /* Concorrência otimista                                               */
  /* ------------------------------------------------------------------ */

  private async mutate(
    actor: ConnectActor,
    scope: ProfileScope,
    expectedVersion: number,
    change: (
      tx: Tx,
      profile: DraftProfile,
    ) => Promise<Prisma.ConnectBusinessProfileUncheckedUpdateManyInput>,
  ) {
    const eligibility = await this.eligibility.evaluate(
      scope.organizationId,
      scope.businessUnitId,
    );
    return this.repository.transaction(async (tx) => {
      const profile = await this.requireProfile(tx, scope);
      if (profile.version !== expectedVersion)
        throw versionConflict(profile.version);
      const data = await change(tx, profile);
      const ok = await this.repository.bump(tx, profile.id, expectedVersion, {
        ...data,
        updatedByUserId: actor.userId,
      });
      if (!ok) throw versionConflict(profile.version);
      return this.view(tx, await this.requireProfile(tx, scope), eligibility);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Máquina de estados                                                  */
  /* ------------------------------------------------------------------ */

  async transition(
    actor: ConnectActor,
    requested: string | undefined,
    action: ConnectTransitionAction,
    input: { expectedVersion: number; reason?: string },
    idempotencyKey?: string,
  ) {
    if (
      idempotencyKey !== undefined &&
      !/^[a-zA-Z0-9._:-]{8,160}$/.test(idempotencyKey)
    )
      throw new ValidationException('A chave de idempotência é inválida.');
    const scope = await this.scope(actor, requested);
    const eligibility = await this.eligibility.evaluate(
      scope.organizationId,
      scope.businessUnitId,
    );
    try {
      return await this.repository.transaction(async (tx) => {
        const profile = await this.requireProfile(tx, scope);
        if (idempotencyKey) {
          const done = await this.repository.transitionByKey(
            tx,
            profile.id,
            idempotencyKey,
          );
          if (done) return this.view(tx, profile, eligibility);
        }
        if (profile.version !== input.expectedVersion)
          throw versionConflict(profile.version);
        const from = profile.status as ConnectProfileStatus;
        const plan = this.plan(action, from);
        if (plan.needsEligibility && !eligibility.eligible)
          throw new ForbiddenException(
            'A assinatura atual não permite publicar no Orbit Connect.',
            'CONNECT_NOT_ELIGIBLE',
          );
        const now = new Date();
        const data: Prisma.ConnectBusinessProfileUncheckedUpdateManyInput = {
          status: plan.to,
          updatedByUserId: actor.userId,
        };
        let publicationId: string | null = null;
        if (plan.publish) {
          const [locations, coverage] = await Promise.all([
            this.repository.locations(tx, profile.id),
            this.repository.coverage(tx, profile.id),
          ]);
          const completeness = this.completeness(profile, locations, coverage);
          if (!completeness.ready)
            throw new ValidationException(
              'Complete o perfil antes de publicar.',
              { missing: completeness.missing },
              'CONNECT_PROFILE_INCOMPLETE',
            );
          const nextVersion = profile.version + 1;
          const snapshot = buildPublicSnapshot(
            {
              ...profile,
              locations,
              coverage: coverage.map((area) => ({
                kind: area.kind,
                label: area.label,
                radiusM: area.radiusM,
                regionName: area.regionName,
              })),
            },
            nextVersion,
          );
          const publication = await this.repository.publish(tx, {
            profile: {
              id: profile.id,
              slug: profile.slug,
              version: nextVersion,
              organizationId: profile.organizationId,
              businessUnitId: profile.businessUnitId,
            },
            snapshot,
            serviceCodes: profile.services.map((s) => s.serviceCode),
            actorUserId: actor.userId,
          });
          publicationId = publication.id;
          data.publishedAt = now;
          data.slugLocked = true;
          data.pausedAt = null;
          data.unpublishedAt = null;
        }
        if (plan.needsEligibility) {
          data.eligibleUntil = eligibility.validUntil;
          data.eligibilityCheckedAt = now;
          data.eligibilityReason = null;
        }
        if (action === 'pause') data.pausedAt = now;
        if (action === 'resume') data.pausedAt = null;
        if (action === 'unpublish') {
          await this.repository.withdraw(tx, profile.id);
          data.unpublishedAt = now;
          data.pausedAt = null;
        }
        const ok = await this.repository.bump(
          tx,
          profile.id,
          input.expectedVersion,
          data,
        );
        if (!ok) throw versionConflict(profile.version);
        await this.repository.recordTransition(tx, {
          profileId: profile.id,
          organizationId: profile.organizationId,
          businessUnitId: profile.businessUnitId,
          action: plan.audit,
          fromStatus: from,
          toStatus: plan.to,
          publicationId,
          actorUserId: actor.userId,
          reason: input.reason?.trim() || null,
          idempotencyKey: idempotencyKey ?? null,
        });
        return this.view(tx, await this.requireProfile(tx, scope), eligibility);
      });
    } catch (error) {
      // Duas requisições com a mesma chave em paralelo: a segunda perde no
      // índice único e devolve o estado já gravado pela primeira.
      if (
        idempotencyKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        return this.get(actor, requested);
      throw error;
    }
  }

  private plan(action: ConnectTransitionAction, from: ConnectProfileStatus) {
    const invalid = () =>
      new ConflictException(
        `Não é possível ${ACTION_LABEL[action]} um perfil ${STATUS_LABEL[from]}.`,
        'CONNECT_TRANSITION_INVALID',
      );
    switch (action) {
      case 'publish':
        // Publicar também serve para publicar alterações de um perfil no ar
        // ou pausado (nova publicação substitui a anterior).
        return {
          to: 'PUBLISHED' as const,
          publish: true,
          needsEligibility: true,
          audit:
            from === 'PUBLISHED' || from === 'PAUSED'
              ? 'REPUBLISHED'
              : 'PUBLISHED',
        };
      case 'pause':
        if (from !== 'PUBLISHED') throw invalid();
        return {
          to: 'PAUSED' as const,
          publish: false,
          needsEligibility: false,
          audit: 'PAUSED',
        };
      case 'resume':
        if (from !== 'PAUSED') throw invalid();
        return {
          to: 'PUBLISHED' as const,
          publish: false,
          needsEligibility: true,
          audit: 'RESUMED',
        };
      case 'unpublish':
        if (from !== 'PUBLISHED' && from !== 'PAUSED') throw invalid();
        return {
          to: 'UNPUBLISHED' as const,
          publish: false,
          needsEligibility: false,
          audit: 'UNPUBLISHED',
        };
    }
  }

  async history(actor: ConnectActor, requested?: string) {
    const scope = await this.scope(actor, requested);
    return this.repository.transaction(async (tx) => {
      const profile = await this.requireProfile(tx, scope);
      const rows = await this.repository.history(tx, profile.id);
      return rows.map((row) => ({
        id: row.id,
        action: row.action,
        fromStatus: row.fromStatus,
        toStatus: row.toStatus,
        reason: row.reason,
        publicationId: row.publicationId,
        actorUserId: row.actorUserId,
        createdAt: row.createdAt.toISOString(),
      }));
    });
  }

  /** Como o perfil ficaria no mapa se publicado agora (rascunho atual). */
  async preview(actor: ConnectActor, requested?: string) {
    const scope = await this.scope(actor, requested);
    return this.repository.transaction(async (tx) => {
      const profile = await this.requireProfile(tx, scope);
      const [locations, coverage] = await Promise.all([
        this.repository.locations(tx, profile.id),
        this.repository.coverage(tx, profile.id),
      ]);
      const snapshot = buildPublicSnapshot(
        {
          ...profile,
          locations,
          coverage: coverage.map((area) => ({
            kind: area.kind,
            label: area.label,
            radiusM: area.radiusM,
            regionName: area.regionName,
          })),
        },
        profile.version,
      );
      return {
        completeness: this.completeness(profile, locations, coverage),
        profile: publicProfileBody({
          slug: profile.slug,
          snapshot,
          logoUrl: await this.brand.url(profile.logoRef),
          publishedAt: new Date(),
          coverage: null,
          points: [],
        }),
      };
    });
  }

  /* ------------------------------------------------------------------ */
  /* Leitura pública                                                     */
  /* ------------------------------------------------------------------ */

  taxonomy() {
    return CONNECT_TAXONOMY;
  }

  async viewport(bbox: string, service?: string) {
    const [minLng, minLat, maxLng, maxLat] = bbox.split(',').map(Number) as [
      number,
      number,
      number,
      number,
    ];
    if (
      ![minLng, minLat, maxLng, maxLat].every(Number.isFinite) ||
      minLng >= maxLng ||
      minLat >= maxLat ||
      Math.abs(minLat) > 90 ||
      Math.abs(maxLat) > 90 ||
      Math.abs(minLng) > 180 ||
      Math.abs(maxLng) > 180
    )
      throw new ValidationException(
        'Área do mapa inválida.',
        undefined,
        'CONNECT_VIEWPORT_INVALID',
      );
    if (
      maxLng - minLng > MAX_VIEWPORT_SPAN_DEG ||
      maxLat - minLat > MAX_VIEWPORT_SPAN_DEG
    )
      throw new ValidationException(
        'Aproxime o mapa para ver as empresas.',
        undefined,
        'CONNECT_VIEWPORT_TOO_LARGE',
      );
    if (service !== undefined && !taxonomySelectable('service', service))
      throw new ValidationException(
        'Serviço fora da taxonomia vigente.',
        undefined,
        'CONNECT_TAXONOMY_INVALID',
      );
    const rows = await this.repository.viewport({
      minLng,
      minLat,
      maxLng,
      maxLat,
      service: service ?? null,
      limit: 300,
    });
    const features = await Promise.all(
      rows.map(async (row) => ({
        type: 'Feature' as const,
        geometry: {
          type: 'Point' as const,
          coordinates: [
            round6(Number(row.longitude)),
            round6(Number(row.latitude)),
          ],
        },
        properties: {
          slug: row.slug,
          name: row.name,
          display: row.display,
          ...publicSummary(
            row.summary,
            await this.brand.url(logoRefOf(row.summary)),
          ),
        },
      })),
    );
    return {
      type: 'FeatureCollection' as const,
      features,
      truncated: rows.length >= 300,
    };
  }

  async publicProfile(slug: string) {
    if (!/^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])$/.test(slug))
      throw new BaseNotFound('Perfil não encontrado.');
    const row = await this.repository.publicProfile(slug);
    // Não publicado, pausado, inelegível ou inexistente: a mesma resposta.
    if (!row) throw new BaseNotFound('Perfil não encontrado.');
    return publicProfileBody({
      slug,
      snapshot: row.snapshot,
      logoUrl: await this.brand.url(logoRefOf(row.snapshot)),
      publishedAt: row.publishedAt,
      coverage: row.coverage,
      points: row.points,
    });
  }

  /** ETag fraco do corpo — mesma resposta, mesmo ETag, sem cache no servidor. */
  static etag(body: unknown): string {
    return `W/"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 27)}"`;
  }

  /* ------------------------------------------------------------------ */
  /* Revalidação de elegibilidade (worker)                               */
  /* ------------------------------------------------------------------ */

  async revalidate(scope: ProfileScope & { profileId: string }) {
    const eligibility = await this.eligibility.evaluate(
      scope.organizationId,
      scope.businessUnitId,
    );
    await this.repository.transaction((tx) =>
      this.repository.setEligibility(tx, scope.profileId, {
        until: eligibility.validUntil,
        reason: eligibility.eligible ? null : eligibility.reasons[0]!,
      }),
    );
    return eligibility.eligible;
  }
}

const ACTION_LABEL: Record<ConnectTransitionAction, string> = {
  publish: 'publicar',
  pause: 'pausar',
  resume: 'retomar',
  unpublish: 'despublicar',
};
const STATUS_LABEL: Record<ConnectProfileStatus, string> = {
  DRAFT: 'em rascunho',
  PUBLISHED: 'publicado',
  PAUSED: 'pausado',
  UNPUBLISHED: 'despublicado',
};

function versionConflict(current: number) {
  return new ConflictException(
    `O perfil mudou desde a sua última leitura (versão atual ${current}). Recarregue e tente de novo.`,
    'CONNECT_VERSION_CONFLICT',
  );
}

const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

function safeGeometry(value: string | null) {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

/** 404 com código próprio do Connect. */
class BaseNotFound extends BaseException {
  constructor(message: string) {
    super({ code: 'CONNECT_PROFILE_NOT_FOUND', message }, HttpStatus.NOT_FOUND);
  }
}
