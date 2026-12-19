# 14 — CN-02 business profiles: implemented contract

Status: **implemented on `feat/cn-02-presenca-comercial`** (2026-12-17).
This document records what CN-02 actually ships. Where it differs from the
CN-00 proposals (docs 01, 02, 03, 05, 06), this document wins for CN-02 and
the difference is listed in §10.

## 1. Scope

A business unit of an eligible organization voluntarily joins Orbit Connect,
edits a commercial profile (draft), sets commercial locations and service
areas on mobile, and publishes. Published profiles of eligible units appear on
the public mobile map and profile screen, without sign-up. Nothing in CN-02
creates requests, chat, quotes, contracting, regional distribution, ranking,
reviews or AI agents.

## 2. Data model (migration `20261218100000_cn02_connect_business_profiles`)

All tables: `FORCE ROW LEVEL SECURITY`, tenant policy
`app_is_platform_admin() OR (organization_id = app_current_organization_id()
AND business_unit_id = ANY(app_current_business_unit_ids()))`, composite FK
`(business_unit_id, organization_id) → business_units` with `ON DELETE
CASCADE`.

| Table | Purpose | Notes |
|---|---|---|
| `connect_business_profiles` | One draft per business unit | `status` DRAFT/PUBLISHED/PAUSED/UNPUBLISHED; `version` (optimistic concurrency); `slug` (unique, locked on first publish); display data, `segments[]`, `specialties[]`, `service_mode` ON_SITE/STOREFRONT/BOTH, `accepting_requests`, `business_hours` jsonb, `taxonomy_version`; eligibility cache columns `eligible_until`, `eligibility_checked_at`, `eligibility_reason` |
| `connect_profile_services` | Catalog | `service_code` (taxonomy), `equipment_types[]`, description, conditions, `commercial_mode` ON_QUOTE/VISIT_FEE/STARTING_AT/CONTRACT, `price_from_cents` required only for VISIT_FEE/STARTING_AT |
| `connect_profile_certifications` | Declared certifications | `verification_status` forced to `DECLARED` by trigger unless platform admin; optional evidence → `storage_files` (`SET NULL`) |
| `connect_profile_locations` | Commercial points | `STOREFRONT` (public display EXACT, address required) or `SERVICE_BASE` (APPROXIMATE/HIDDEN, address never stored); `point geography(Point,4326)`; `source` MAP_PIN or DEVICE_GPS (`accuracy_m ≤ 100` required); Brazil bbox check |
| `connect_coverage_areas` | Service areas | RADIUS (center + 1–150 km), POLYGON (3–200 vertices) or REGION (FK `connect_regions`); `area geography(MultiPolygon,4326)`; `ST_IsValid`, area ≤ 20 000 km² |
| `connect_regions` | Reference regions | 27 capitals + Brasília as **approximate** circles (`geometry_precision = 'APPROXIMATE'`, 8–25 km); owned data, no external boundaries |
| `connect_profile_publications` | Immutable published snapshots | `LIVE`/`SUPERSEDED`/`WITHDRAWN` (one LIVE per profile); positive-list `snapshot` jsonb; `coverage` (exact union, never served) and `public_coverage` (radius centres snapped to a 0.02° grid, simplified); GiST/GIN indexes |
| `connect_publication_points` | Public markers | `EXACT` (storefront), `APPROXIMATE` (base snapped to 0.01°), `AREA` (`ST_PointOnSurface(public_coverage)` when there is no point) |
| `connect_profile_transitions` | Audit trail | CREATED/PUBLISHED/REPUBLISHED/PAUSED/RESUMED/UNPUBLISHED, actor, reason, `idempotency_key` (unique per profile); SELECT/INSERT policies only (append-only) |

Spatial: SRID 4326 geography everywhere, metres for distances, GiST on every
geography column. PostGIS lives in schema `postgis` (contract 12); all calls
are schema-qualified.

## 3. State machine

```
           publish (eligible + complete)
  DRAFT ───────────────────────────────▶ PUBLISHED ◀──── resume (eligible)
    ▲                                      │   │              │
    │                               pause  │   │ publish      │
    │                                      ▼   │ (republish)  │
    │                                   PAUSED ┴──────────────┘
    │              unpublish (from PUBLISHED or PAUSED)
    └──────────── UNPUBLISHED ── publish ──▶ PUBLISHED
```

- Every transition writes `connect_profile_transitions` in the same
  transaction and honours `Idempotency-Key` (same key → same result, no
  second row).
- `publish` requires eligibility (§4) and completeness: display name,
  description ≥ 30 chars, ≥ 1 specialty, ≥ 1 service, business hours,
  coverage (unless STOREFRONT) and a storefront (unless ON_SITE). It freezes
  a new LIVE publication and supersedes the previous one.
- `unpublish` withdraws the LIVE publication; draft and history are kept.
- Editing a published profile changes only the draft (`hasUnpublishedChanges`).

## 4. Eligibility (no parallel billing)

`ConnectEligibilityService.evaluate` reuses `SubscriptionPlanService`:
`entitlementsWithBoundary` + `grantsAccess` (trial in force or ACTIVE /
PAST_DUE / GRACE_PERIOD), the plan route capability `connect.profile.manage`
(`CONNECT_MARKETPLACE`), organization status (not deleted, not purging, not
SUSPENDED) and unit ACTIVE. Reasons: `SUBSCRIPTION_INACTIVE`,
`PLAN_EXCLUDES_CONNECT`, `ORGANIZATION_SUSPENDED`, `ORGANIZATION_CLOSED`,
`UNIT_INACTIVE`.

- Checked at publish/resume and stored as `eligible_until = min(next billing
  boundary, now + 6 h)`.
- **Public queries re-check live**: the definer functions require
  `status = PUBLISHED`, `eligible_until > now()`, organization not
  deleted/suspended/purging and unit ACTIVE on every call. No public cache.
- Triggers on `subscriptions` (status, plan, pending plan, entitlements,
  trial/period/grace/end dates) and `organizations` (status, deletion, purge,
  plan) clear `eligible_until` at once; the profile disappears from the next
  public read.
- `ConnectEligibilityWorker` (60 s, maintenance process only) re-evaluates
  due profiles and restores visibility when eligibility returns. Data and
  history are never deleted on loss of eligibility.
- **CN-03 hook:** `ConnectEligibilityService.assertDiscoverable(profileId)`
  throws `403 CONNECT_PROFILE_UNAVAILABLE`; any commercial action must call it.

## 5. HVAC-R taxonomy `2026.12.1`

Code-owned (`connect-taxonomy.ts`), versioned, stable `UPPER_SNAKE` codes,
served at `GET /connect/taxonomy`. Axes are independent: specialties (5),
segments (10), service categories (9), equipment types (15), services (15,
each with category, allowed specialties and equipment), commercial modes (4),
certification kinds (8), brand palette (8). Deprecation keeps old codes valid
for existing profiles and hides them from selection. Free text is never an
identifier.

## 6. Geospatial and privacy rules

- Coordinates come only from a map pin (`MAP_PIN`) or the device GPS with
  permission and accuracy ≤ 100 m (`DEVICE_GPS`). **No geocoding, external
  POIs, Search Box, Directions or Matrix** are called by backend, web or app.
- Location and coverage writes require a **mobile session**
  (`@Surfaces('MOBILE')` plus `sessionClient === 'MOBILE'`); the web portal
  shows coverage as text only.
- A service base never has an address and is never exact in public:
  `APPROXIMATE` snaps to a 0.01° grid (~1.1 km), `HIDDEN` produces no point.
  Radius centres in `public_coverage` snap to 0.02°.
- A company without an establishment participates with coverage only (AREA
  marker).
- Residential addresses, private positions and technician real-time location
  are not modelled here and cannot be published.
- Viewport: bbox span ≤ 25°, ≤ 300 features, `truncated` flag; uses GiST.

## 7. API (`/api/v1`, OpenAPI `openapi/party-connect-v1.openapi.json`)

Professional (`connect/company`, JWT; reads `connect.profile.read`, writes
plan capability + `connect.profile.manage`; all `@MobileManagement('connect')`;
optional `?businessUnitId=` must be one of the actor's units):

| Method | Path | Notes |
|---|---|---|
| GET | `/connect/company/eligibility` | eligibility + profile summary or null |
| GET/POST/PATCH | `/connect/company/profile` | read view · join (idempotent) · edit with `expectedVersion` |
| PUT/DELETE | `/connect/company/profile/logo` | data URI image |
| PUT | `/connect/company/profile/services` | replace catalog |
| PUT | `/connect/company/profile/certifications` | replace; verification stays DECLARED |
| PUT | `/connect/company/profile/certifications/{id}/evidence` | PDF/image ≤ 5 MB, magic-byte check |
| PUT | `/connect/company/profile/locations` | **mobile only**, `connect.profile.location.manage` |
| PUT | `/connect/company/profile/coverage` | **mobile only**, PostGIS-validated |
| GET | `/connect/company/regions` | reference regions |
| GET | `/connect/company/profile/preview` | draft rendered as the public profile |
| GET | `/connect/company/profile/history` | transitions |
| POST | `/connect/company/profile/{publish|pause|resume|unpublish}` | `Idempotency-Key` |

Public (`@Public`, no credentials):

| Method | Path | Cache |
|---|---|---|
| GET | `/connect/taxonomy` | `max-age=3600` |
| GET | `/connect/regions` | `max-age=3600` |
| GET | `/connect/discovery/viewport?bbox=&service=` | `max-age=30`, ETag/304, GeoJSON FeatureCollection |
| GET | `/connect/profiles/{slug}` | `max-age=30`, ETag/304; 404 for unpublished, paused, ineligible or unknown alike |

Errors (public catalog, fixed pt-BR messages): `CONNECT_PROFILE_NOT_FOUND`
404, `CONNECT_PROFILE_UNAVAILABLE` 403, `CONNECT_PROFILE_INCOMPLETE` 400,
`CONNECT_VERSION_CONFLICT` 409, `CONNECT_NOT_ELIGIBLE` 403,
`CONNECT_UNIT_FORBIDDEN` 403, `CONNECT_LOCATION_INVALID` 400,
`CONNECT_TAXONOMY_INVALID` 400, `CONNECT_SLUG_TAKEN` 409,
`CONNECT_SLUG_LOCKED` 422, `CONNECT_TRANSITION_INVALID` 409,
`CONNECT_VIEWPORT_INVALID` 400, `CONNECT_VIEWPORT_TOO_LARGE` 400.

## 8. Security

- Public reads go only through `SECURITY DEFINER` functions owned by
  `orbit_connect_definer` (`NOLOGIN NOBYPASSRLS`), `EXECUTE` revoked from
  PUBLIC and granted to the runtime role via `runtimeDefinerFunctions`:
  `app_connect_profile_discoverable`, `app_connect_public_viewport`,
  `app_connect_public_profile`, `app_connect_slug_available`,
  `app_connect_eligibility_due`. The definer sees only LIVE publications,
  their points and the columns it needs.
- Public payloads are positive lists built twice (snapshot at publish,
  re-filtered on read): no document, contacts, base address, exact coverage,
  internal ids or ERP data.
- Organization and unit isolation are enforced by RLS and by `scope()`
  (`CONNECT_UNIT_FORBIDDEN`); proven by e2e with the runtime pool.
- Flags are server-side; the app never caches directory results, so a local
  cache cannot keep a hidden profile visible or grant access.

## 9. Flags and operations

| Variable | Default | Effect |
|---|---|---|
| `CONNECT_PUBLIC_ENABLED` | `false` | `/connect/config` and public controllers |
| `CONNECT_PROFILES_ENABLED` | `false` | company controllers, `connect` owner area on mobile; with the public flag, `features.discovery = true` |
| `CONNECT_ELIGIBILITY_WORKER_ENABLED` | `true` (when profiles are on) | revalidation worker on the maintenance process |
| `CONNECT_ELIGIBILITY_INTERVAL_MS` | `60000` | worker interval |

Rollback: turn `CONNECT_PROFILES_ENABLED` off (company area and discovery
disappear; drafts, publications and history stay). The migration is additive.
Deploying it still requires B-17 (shared image) first.

## 10. Differences from the CN-00 proposals

| Proposal | CN-02 | Reason |
|---|---|---|
| Redis viewport cache + discovery version counter | Live definer query, ETag + `max-age=30` | Brief requires no stale cache; eligibility is re-checked on every read |
| `connect_saved_providers` / save provider | Not implemented | Needs a Party session flow; moved to a later PR |
| Web route `/connect/perfil` | `/connect` (tabs) | Single professional area in the workspace |
| Municipality/region polygons | 28 approximate reference circles | No external boundary data; owned and labelled approximate |
| Provider terms acceptance at adhesion (B-06) | Not implemented | Legal text pending (B-06) |
| B-05 Professional+ only | All plans in force (`OPERACIONAL` set) | Provisional; product must confirm (see report 15 §8) |
