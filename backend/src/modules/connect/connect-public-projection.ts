/**
 * Projeção pública do perfil comercial — LISTA POSITIVA.
 *
 * Nada aqui copia objetos inteiros: cada campo público é nomeado. Um campo
 * novo no rascunho (ou no banco) não vaza por omissão; precisa ser
 * acrescentado de propósito aqui, com teste. Nunca entram: ids internos,
 * organização/unidade, CNPJ, contatos, endereço de base de atendimento,
 * coordenadas de base, evidências de certificação, identificadores de
 * registro, usuários, versões internas e elegibilidade.
 */
import type { Prisma } from '@prisma/client';
import {
  CONNECT_TAXONOMY_VERSION,
  taxonomyLabel,
  taxonomyService,
} from './connect-taxonomy';

export const PUBLIC_SNAPSHOT_SCHEMA = 1;

interface DraftForSnapshot {
  displayName: string;
  headline: string | null;
  description: string | null;
  logoRef: string | null;
  brandColor: string | null;
  segments: readonly string[];
  specialties: readonly string[];
  serviceMode: string;
  acceptingRequests: boolean;
  businessHours: Prisma.JsonValue;
  services: readonly {
    serviceCode: string;
    equipmentTypes: readonly string[];
    description: string | null;
    conditions: string | null;
    commercialMode: string;
    priceFromCents: number | null;
  }[];
  certifications: readonly {
    kind: string;
    title: string;
    issuer: string | null;
    validUntil: Date | null;
    verificationStatus: string;
  }[];
  locations: readonly {
    kind: string;
    label: string;
    addressText: string | null;
  }[];
  coverage: readonly {
    kind: string;
    label: string;
    radiusM: number | null;
    regionName: string | null;
  }[];
}

export interface PublicHours {
  weekly: { day: string; opens: string; closes: string }[];
  emergency24h: boolean;
  note: string | null;
}

export function normalizeHours(value: Prisma.JsonValue): PublicHours {
  const raw = (
    value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  ) as Record<string, unknown>;
  const weekly = Array.isArray(raw.weekly) ? raw.weekly : [];
  return {
    weekly: weekly
      .filter(
        (entry): entry is Record<string, unknown> =>
          Boolean(entry) && typeof entry === 'object',
      )
      .map((entry) => ({
        day: String(entry.day),
        opens: String(entry.opens),
        closes: String(entry.closes),
      })),
    emergency24h: raw.emergency24h === true,
    note: typeof raw.note === 'string' ? raw.note : null,
  };
}

/** Rascunho → snapshot gravado na publicação. */
export function buildPublicSnapshot(
  draft: DraftForSnapshot,
  profileVersion: number,
): Prisma.InputJsonObject {
  const services = draft.services.map((service) => ({
    serviceCode: service.serviceCode,
    category: taxonomyService(service.serviceCode)?.category ?? null,
    equipmentTypes: [...service.equipmentTypes],
    description: service.description,
    conditions: service.conditions,
    commercialMode: service.commercialMode,
    priceFromCents: service.priceFromCents,
  }));
  const hours = normalizeHours(draft.businessHours);
  return {
    schema: PUBLIC_SNAPSHOT_SCHEMA,
    taxonomyVersion: CONNECT_TAXONOMY_VERSION,
    profileVersion,
    displayName: draft.displayName,
    headline: draft.headline,
    description: draft.description,
    logoRef: draft.logoRef,
    brandColor: draft.brandColor,
    segments: [...draft.segments],
    specialties: [...draft.specialties],
    serviceMode: draft.serviceMode,
    acceptingRequests: draft.acceptingRequests,
    businessHours: hours as unknown as Prisma.InputJsonObject,
    services,
    certifications: draft.certifications.map((certification) => ({
      kind: certification.kind,
      title: certification.title,
      issuer: certification.issuer,
      validUntil: certification.validUntil
        ? certification.validUntil.toISOString().slice(0, 10)
        : null,
      // Só o Orbit verifica; o que a empresa enviou é sempre declaração.
      verification:
        certification.verificationStatus === 'VERIFIED'
          ? 'VERIFIED'
          : 'DECLARED',
    })),
    // Endereço só de estabelecimento aberto ao público.
    storefronts: draft.locations
      .filter((location) => location.kind === 'STOREFRONT')
      .map((location) => ({
        label: location.label,
        address: location.addressText,
      })),
    areas: draft.coverage.map((area) => ({
      kind: area.kind,
      label: area.label,
      radiusKm:
        area.kind === 'RADIUS' && area.radiusM !== null
          ? Math.round(area.radiusM / 100) / 10
          : null,
      regionName: area.kind === 'REGION' ? area.regionName : null,
    })),
    summary: {
      headline: draft.headline,
      logoRef: draft.logoRef,
      brandColor: draft.brandColor,
      specialties: draft.specialties.slice(0, 3),
      serviceCount: services.length,
      acceptingRequests: draft.acceptingRequests,
      hasStorefront: draft.locations.some(
        (location) => location.kind === 'STOREFRONT',
      ),
    },
  };
}

/* -------------------------------------------------------------------- */
/* Leitura pública: snapshot → resposta (lista positiva de novo)          */
/* -------------------------------------------------------------------- */

type Json = Record<string, unknown>;
const obj = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {};
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;
const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const strings = (value: unknown): string[] =>
  arr(value).filter((entry): entry is string => typeof entry === 'string');

export interface PublicMarkerSummary {
  headline: string | null;
  logoUrl: string | null;
  brandColor: string | null;
  specialties: { code: string; label: string }[];
  serviceCount: number;
  acceptingRequests: boolean;
  hasStorefront: boolean;
}

export function publicSummary(
  summary: unknown,
  logoUrl: string | null,
): PublicMarkerSummary {
  const value = obj(summary);
  return {
    headline: str(value.headline),
    logoUrl,
    brandColor: str(value.brandColor),
    specialties: strings(value.specialties).map((code) => ({
      code,
      label: taxonomyLabel('specialty', code),
    })),
    serviceCount: num(value.serviceCount) ?? 0,
    acceptingRequests: value.acceptingRequests === true,
    hasStorefront: value.hasStorefront === true,
  };
}

export function logoRefOf(snapshotOrSummary: unknown): string | null {
  return str(obj(snapshotOrSummary).logoRef);
}

export function publicProfileBody(input: {
  slug: string;
  snapshot: unknown;
  logoUrl: string | null;
  publishedAt: Date;
  coverage: string | null;
  points: unknown;
}) {
  const snapshot = obj(input.snapshot);
  const coded = (axis: Parameters<typeof taxonomyLabel>[0], value: unknown) =>
    strings(value).map((code) => ({ code, label: taxonomyLabel(axis, code) }));
  return {
    slug: input.slug,
    displayName: str(snapshot.displayName) ?? '',
    headline: str(snapshot.headline),
    description: str(snapshot.description),
    logoUrl: input.logoUrl,
    brandColor: str(snapshot.brandColor),
    taxonomyVersion: str(snapshot.taxonomyVersion),
    segments: coded('segment', snapshot.segments),
    specialties: coded('specialty', snapshot.specialties),
    serviceMode: str(snapshot.serviceMode) ?? 'ON_SITE',
    acceptingRequests: snapshot.acceptingRequests === true,
    businessHours: normalizeHours(snapshot.businessHours ?? null),
    services: arr(snapshot.services).map((entry) => {
      const service = obj(entry);
      const code = str(service.serviceCode) ?? '';
      const category = str(service.category);
      return {
        serviceCode: code,
        label: taxonomyLabel('service', code),
        category: category
          ? { code: category, label: taxonomyLabel('category', category) }
          : null,
        equipmentTypes: coded('equipment', service.equipmentTypes),
        description: str(service.description),
        conditions: str(service.conditions),
        commercialMode: {
          code: str(service.commercialMode) ?? 'ON_QUOTE',
          label: taxonomyLabel(
            'commercialMode',
            str(service.commercialMode) ?? 'ON_QUOTE',
          ),
        },
        priceFromCents: num(service.priceFromCents),
      };
    }),
    certifications: arr(snapshot.certifications).map((entry) => {
      const certification = obj(entry);
      const kind = str(certification.kind) ?? 'OTHER';
      return {
        kind: { code: kind, label: taxonomyLabel('certification', kind) },
        title: str(certification.title) ?? '',
        issuer: str(certification.issuer),
        validUntil: str(certification.validUntil),
        verification:
          certification.verification === 'VERIFIED' ? 'VERIFIED' : 'DECLARED',
      };
    }),
    storefronts: arr(snapshot.storefronts).map((entry) => {
      const storefront = obj(entry);
      return {
        label: str(storefront.label) ?? '',
        address: str(storefront.address),
      };
    }),
    areas: arr(snapshot.areas).map((entry) => {
      const area = obj(entry);
      return {
        kind: str(area.kind) ?? 'POLYGON',
        label: str(area.label) ?? '',
        radiusKm: num(area.radiusKm),
        regionName: str(area.regionName),
      };
    }),
    points: arr(input.points).map((entry) => {
      const point = obj(entry);
      return {
        display: str(point.display) ?? 'AREA',
        label: point.display === 'EXACT' ? str(point.label) : null,
        latitude: Number(point.latitude),
        longitude: Number(point.longitude),
      };
    }),
    coverage: parseGeometry(input.coverage),
    publishedAt: input.publishedAt.toISOString(),
  };
}

function parseGeometry(value: string | null): Json | null {
  if (!value) return null;
  try {
    const geometry = obj(JSON.parse(value));
    return geometry.type === 'MultiPolygon' || geometry.type === 'Polygon'
      ? { type: geometry.type, coordinates: geometry.coordinates }
      : null;
  } catch {
    return null;
  }
}
