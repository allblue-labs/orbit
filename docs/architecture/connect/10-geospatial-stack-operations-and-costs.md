# Geospatial stack, operations and cost projections

Status: revised in CN-01 and **CN-01.A** (2026-12-17). The PostgreSQL image
strategy of §4 is now decided and specified in
[12 — shared PostgreSQL image contract](12-postgresql-shared-image-contract.md);
Mapbox prices in §7 use the official tiers. Everything was validated **only
in local, isolated containers and the iOS simulator**; nothing was changed
in staging or production infrastructure.

## 1. Approved stack and exclusions

| Layer | Approved | Not used |
|---|---|---|
| Mobile map | Official Mapbox Maps SDK for Flutter (`mapbox_maps_flutter` ^3.37), iOS and Android, initialized only when Explorar opens | MapLibre, Mapbox GL JS, any web map SDK |
| Styles | Mapbox Studio styles **Orbit Light** and **Orbit Dark**, owned by the Orbit Mapbox account, served to the app by `GET /connect/config` | Self-hosted tiles, third-party styles |
| Place navigation | Orbit's own list of cities (27 capitals in CN-01, `connect_areas.dart`), moves the camera only | **Geocoding API (temporary or permanent)**, Search Box API, Geoapify |
| Spatial engine | PostgreSQL 17 + PostGIS (schema `postgis`) | Application-side geometry, external spatial services |
| Cache | Existing Redis hot path (CN-02+) | Caching of any Mapbox response |
| Interchange | GeoJSON (RFC 7946, `[lng, lat]`, WGS 84); clustered `GeoJsonSource` in the app | Proprietary formats |
| Routing/POI | — | Directions, Matrix, Isochrone, POI datasets, any external business data for discovery |

Mapbox is used **only to display and interact with the map**. Telemetry and
billing follow the SDK's standard behaviour; Orbit does not disable, alter or
work around them. Logo and attribution stay visible.

## 2. Owned geodata rules

| Data | Origin | Stored |
|---|---|---|
| Business base location | Company member places a pin on the mobile map, or uses device GPS with OS permission and accuracy ≤ 100 m | `postgis.geography(Point,4326)` + `source` + who/when |
| Business coverage | Drawn on the mobile map: radius around a centre, or polygon | `postgis.geography(Polygon,4326)` |
| Business address text | Typed by the company | Text, never geocoded |
| Consumer service site | Typed address + pin positioned explicitly by the user on the map (or authorized GPS) | Encrypted address text + `postgis.geography(Point,4326)` |
| Visitor's area in CN-01 | Chosen from Orbit's city list | Only the city code (`home_area_code`), never coordinates |
| Device position in CN-01 | GPS with OS permission, only to centre the camera | **Not stored** anywhere |

A coordinate is persisted only when it comes from authorized GPS or from an
explicit, independent positioning by the user on the map ("Confirmar
local"). No provider result can become a persisted coordinate because no
geocoding provider is called. The former B-12 question (temporary geocoding
terms) is therefore closed.

CEP: the web BFF's ViaCEP proxy [OBSERVED] is web-only. A mobile CEP helper
(text only, no coordinates) may be added in CN-03 through the API, keeping
the same privacy rules.

## 3. Mapbox account, tokens and telemetry

| Token | Type / scopes | Where | Rotation |
|---|---|---|---|
| Mobile Android — per environment | Public (`pk.`), scopes `styles:read`, `styles:tiles`, `fonts:read` only; restricted to the Android package name when the account allows | `--dart-define=MAPBOX_ACCESS_TOKEN=pk…` at build, never in the repository | On leak or yearly |
| Mobile iOS — per environment | Same scopes, separate token, restricted to the bundle ID when allowed | Build-time define | Same |
| Secret tokens (`sk.`) | **Not needed**: `mapbox_maps_flutter` 3.x downloads from public Maven/SPM; no secret goes into the app or the repository | — | — |
| Studio / admin | Personal accounts with MFA | Mapbox account | — |

The app refuses any token that does not start with `pk.` and shows the
"Mapa indisponível" state instead (`hasUsableMapboxToken`). Style URIs come
from the backend (`CONNECT_MAPBOX_STYLE_LIGHT`, `CONNECT_MAPBOX_STYLE_DARK`,
validated as `mapbox://styles/…`), so styles change without an app release.

**Attribution:** the Mapbox logo and attribution button stay visible; their
bottom margin follows the sheet and the floating navigation.

**Telemetry:** the SDK default is kept. The attribution dialog provides
Mapbox's own opt-out; the public privacy notice must disclose it (legal gate
B-06). No custom switch that changes SDK telemetry is shipped.

**Usage control:** weekly review of per-token MAU in the Mapbox account;
account billing alerts configured before production (B-13).

## 4. PostgreSQL 17 + PostGIS + pgvector + pg_trgm — one image

**Decided in CN-01.A; the definitive contract is
[12](12-postgresql-shared-image-contract.md)** (Dockerfile stage, versions,
digests, schemas, grants, migration order with TK-01/TK-02, backup/restore,
staging and production switch procedures with rehearsals).

| Environment | Before CN-01.A [OBSERVED] | Contract |
|---|---|---|
| Production (CNPG) | `postgresql:17.12-…-standard-trixie`: no PostGIS, vector 0.8.7, pg_trgm | `orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1` (built **on** that exact base) |
| Staging / local (compose) | `postgres:17.11-alpine3.24`: no PostGIS, no vector | Same image, through `POSTGRES_IMAGE` (procedure 12 §7.2) |
| Backup + restore verification | `postgres:17.12-trixie`: no PostGIS, no vector; dumps omitted every extension | Derived from the same image; dumps carry extensions and verify them |
| e2e / CI harness | alpine | Same image |

What changed relative to CN-01:

- Migration `20261217121000` (conditional) stays as published; the new
  `20261217122000_cn01a_require_shared_extensions` **fails** on an image
  without the extensions, so geo infrastructure is never recorded as ready
  when PostGIS is absent.
- Schemas: `postgis` (PostGIS), `extensions` (vector, pg_trgm); runtime and
  backup roles get `USAGE` only; `search_path` unchanged; qualified calls.
- `app_postgis_available()` remains for compatibility;
  `app_database_extensions_ready()` is the readiness check.

## 5. Performance design

> **CN-02:** the implemented subset of this section is specified in
> [14-cn02-business-profiles-contract.md](14-cn02-business-profiles-contract.md).

| Concern | Design |
|---|---|
| Indexes | GiST on `display_location`, `base_location`, `coverage_areas.area`, `request_sites.site_location`; B-tree on publication state and profile flags |
| Viewport query | `ST_Intersects(display_location, ST_MakeEnvelope(…, 4326)::geography)` limited to 300 rows, ordered by score; bbox clamped to 2° × 2° |
| Coverage query | `ST_Covers(area, point)` with GiST; polygons simplified on write for display only, original kept for matching |
| Plans | `EXPLAIN (ANALYZE, BUFFERS)` as the restricted role on 10 000 synthetic profiles and 50 000 areas, per the observed qualification method |
| Redis | Tile-quantized discovery cache, TTL 60 s, versioned keys (02 §4.4); budget ≤ 16 MiB of the existing 128 MiB instance; LRU eviction acceptable |
| Payload | GeoJSON with short property names; gzip; ≤ 300 features |
| Client source | One `GeoJsonSource` with `cluster: true`, `clusterRadius` 48, `clusterMaxZoom` 14; updates via data replacement, never annotation recreation. Own layers use `circleEmissiveStrength`/`textEmissiveStrength` = 1 so 3D-lit styles (Orbit Dark) do not darken them (found in CN-01.A homologation) |
| Map instance | One `MapWidget` kept alive in the Explorar branch of `StatefulShellRoute.indexedStack`; theme change calls `loadStyleURI` (the SDK widget reads `styleUri` only at creation — fixed in CN-01.A), the style-loaded callback reinstalls the GeoJSON source |
| Requests | Camera-idle debounce 350 ms; in-flight request cancelled (Dio `CancelToken`) when a newer viewport is issued; at most 1 concurrent viewport request; responses older than the latest sequence number discarded |
| Search | Only Orbit's own database (companies, services, Orbit city list). No Mapbox search or geocoding call exists in the app or backend |
| SDK initialization | Access token set and `MapWidget` created only when a map screen opens (cost control, §7) |

## 6. Homologation checklist (staging, before any production flag)

- [x] Image contract signed off on Opus's side and delivered to Codex
      ([12](12-postgresql-shared-image-contract.md)); rehearsals of both
      switches pass locally. **Pending:** Codex's acknowledgement; publish
      the image; 12 §7.2 in staging with evidence under `docs/release/`.
- [x] RLS invariant check passes with the `postgis` and `extensions`
      schemas present (local).
- [x] Real Mapbox token and published Orbit Light/Dark styles render in
      the iOS simulator; GeoJSON clustering with local fixtures; manual
      city positioning; on-demand location prompt; logo and attribution
      visible above the sheet in every state
      ([evidence](evidence/cn-01a/)). **Pending:** physical Android and
      iOS devices; Android emulator not available on the workstation.
- [ ] Usage visible per token in the Mapbox account; billing alert set.
- [ ] Play Integrity and App Attest configured on the stores/clouds
      (native integration delivered in CN-01.A — see 09 §7.1),
      `PARTY_ATTESTATION_MODE` decided, real-device homologation, store
      privacy labels (B-11).
- [ ] Amazon SES credentials for the environment (the code goes through the
      existing `EmailService`; delivery proven up to the SES client only).
- [ ] Legal: public terms and privacy notice published; versions match
      `LEGAL_DOCUMENT_VERSION` and `/connect/config` (release gate D-23).

## 7. Cost projections (USD per month)

### 7.1 Price inputs

| Item | Price | Source status |
|---|---|---|
| Maps SDK for mobile, 0–25 000 MAU | **Free** | [mapbox.com/pricing](https://www.mapbox.com/pricing/) (2026-12-17) |
| 25 001–125 000 MAU | **$4.00** per 1 000 MAU | idem |
| 125 001–250 000 MAU | **$3.20** per 1 000 MAU | idem |
| 250 001–1 250 000 MAU | **$2.40** per 1 000 MAU | idem; above 1.25 M: contact Mapbox |
| Geocoding, Search Box, Directions, Matrix | **Not used — $0** | Excluded by ADR-014 |
| Web maps (GL JS loads) | Not used — $0 | Web is professional-only |
| PostGIS, pgvector, pg_trgm, Redis | No license; existing database and Redis | — |

Maps SDK MAUs include the vector/raster tile requests made by the SDK
(offline downloads excluded, not used).

### 7.2 MAU counting

A device counts as an MAU when the app initializes the Maps SDK. The app
creates the `MapWidget` and sets the token only when Explorar is shown with
the Connect shell on, so professionals who never open Explorar are not
counted (case a). Verified statically in CN-01.A: the plugin's native
registration only installs channels and the view factory (no SDK, token or
telemetry initialization), `mapbox_maps_flutter` is imported only by
`connect_map.dart` (guarded by `test/security/mapbox_isolation_test.dart`),
and the professional workspace never builds that screen. If Mapbox confirms
counting at app open (case b), the professional base is added (B-13).

### 7.3 Scenarios

| Scenario | Public MAU | Professional MAU | Maps (a) | Maps (b) |
|---|---:|---:|---:|---:|
| S1 Launch | 3 000 | 2 000 | $0 | $0 |
| S2 Growth | 20 000 | 8 000 | $0 | $12 |
| S3 Scale | 80 000 | 15 000 | $220 | $280 |
| S4 Expansion | 200 000 | 25 000 | $640 | $720 |
| S5 National | 500 000 | 40 000 | $1 400 | $1 496 |

Formula (tiered, each MAU billed at the rate of its own band):
`maps = 4.00 × min(max(M − 25 000, 0), 100 000)/1 000 + 3.20 × min(max(M − 125 000, 0), 125 000)/1 000 + 2.40 × min(max(M − 250 000, 0), 1 000 000)/1 000`,
with `M` = public MAU (a) or public + professional MAU (b). Example S4 (a):
100 000 × $4.00 + 75 000 × $3.20 = $640. The CN-01 figures for S4 (≤ $700 /
≤ $800) were upper bounds at the flat $4.00 rate; S1–S3 do not change.
There is no other variable map cost: no geocoding, search or
routing calls exist.
