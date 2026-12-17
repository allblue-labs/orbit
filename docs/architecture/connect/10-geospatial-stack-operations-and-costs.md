# Geospatial stack, operations and cost projections

Status: revised in CN-01 (2026-12-17, ADR-014 revised). §4 records what was
validated **only in local, isolated containers**; nothing was changed in
staging or production infrastructure.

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

## 4. PostgreSQL 17 + PostGIS — unified infrastructure strategy

### 4.1 Current state [OBSERVED, re-verified in CN-01]

| Environment | Image | PostGIS | pgvector | pg_trgm |
|---|---|---|---|---|
| Production | CNPG `ghcr.io/cloudnative-pg/postgresql:17.12-…-standard-trixie` (`deploy/production/k8s/apps/orbit/database.yaml`) | **No** | 0.8.7 | yes (contrib) |
| Local / staging (compose) | `postgres:17.11-alpine3.24` (`POSTGRES_IMAGE`) | No | No | yes |
| Backup + restore verification | `backend/Dockerfile` stage `pg-tools` = `postgres:17.12-trixie@sha256:97fb5337…` | **No** — restoring a dump with PostGIS fails with `extension "postgis" is not available` (proven locally) | No | yes |
| CNPG PostGIS image | `ghcr.io/cloudnative-pg/postgis:17-3.6-standard-trixie` (`sha256:73593f14…`) | 3.6.4 (PG 17.11) | 0.8.7 | yes |
| PGDG apt today (trixie) | `postgresql-17-postgis-3`, `postgresql-17-pgvector` | **3.7.0** | **1.0.0** | — |

The official `postgis/postgis` images are amd64-only; developers on arm64
need the CNPG image or a locally built one.

### 4.2 What CN-01 ships (safe on every current image)

- Migration `20261217121000_cn01_postgis_foundation`: creates schema
  `postgis` and `CREATE EXTENSION postgis WITH SCHEMA postgis` **only when**
  `pg_available_extensions` lists it; otherwise a `NOTICE` and nothing else.
  `app_postgis_available()` reports the state. No table depends on PostGIS
  in CN-01.
- `provision-database-roles`: when schema `postgis` exists, grants `USAGE`
  on it and `SELECT` on `postgis.spatial_ref_sys` to the runtime role and
  `orbit_backup`. `public` gets no PostGIS object, so the forced-RLS
  invariant is untouched.
- Runtime `search_path` stays `public`; code uses qualified names
  (`postgis.ST_DWithin`, `::postgis.geography`).
- `scripts/lib/integration-environment.mjs` accepts
  `ORBIT_E2E_POSTGRES_IMAGE` to run the e2e suite on a PostGIS image.

### 4.3 Local validation evidence (isolated containers only)

| Check | Result |
|---|---|
| Party e2e on the default compose image (no PostGIS) | 9/9; migration logs the notice; `app_postgis_available() = false` |
| Party e2e on a PostGIS image (`postgres:17.12-trixie` + PGDG `postgresql-17-postgis-3` + `postgresql-17-pgvector`, built locally) | 9/9; extension in schema `postgis`; runtime role (non-superuser, `search_path=public`) runs `ST_DWithin`, `ST_Distance`, `ST_Covers`, `ST_Transform`; reads `spatial_ref_sys` (8 500 rows) |
| RLS with a `geography` column and GiST index, as runtime role | Isolation holds; index used |
| `pg_dump` → restore into a PostGIS image | Schema, data, extension and `FORCE ROW LEVEL SECURITY` preserved |
| Same dump → restore into the current backup image | **Fails** (`extension "postgis" is not available`) |
| CNPG PostGIS image | PostGIS 3.6.4, vector 0.8.7, pg_trgm present (image has no entrypoint; initdb run manually) |

### 4.4 Shared decision with Codex (Toolkit uses pgvector/pg_trgm) — **step paused**

One strategy for PostGIS, pgvector and pg_trgm, applied to database, restore
and backup images together. Proposal:

| Item | Proposal |
|---|---|
| Database image | CNPG `postgis` **standard** variant for PG 17, pinned by digest (keeps pgvector and pg_trgm of today's `standard` image) |
| Restore / backup image | Same CNPG image (or a trixie image with **exactly** the same PostGIS and pgvector versions), pinned by digest |
| Versions | Identical extension versions across database, restore, backup, staging and local. Today they diverge (CNPG: PostGIS 3.6.4 / vector 0.8.7; PGDG apt: 3.7.0 / 1.0.0) — **this is the decision Codex must share** |
| Minor PostgreSQL | CNPG PostGIS 17 tags currently carry 17.11 while production runs 17.12: confirm a 17.12 tag or accept the nearest available minor (no major change) |
| Schemas | `postgis` for PostGIS; Codex decides the schema for `vector` and `pg_trgm` (recommendation: dedicated schema per extension, qualified calls, same grant pattern) |
| Staging compose | Debian (glibc) image instead of alpine (musl) to match production collation; requires a reindex check of text indexes when switching |
| PgBouncer | No change: extensions are server-side; `verify-pgbouncer` rerun after the switch |
| Migration order | Opus: `20261217120000`, `20261217121000`. Codex's local `20261217173000_toolkit_foundation` sorts after them; any extension migration created by Codex must also be conditional or must run only after the image switch |
| Permissions / RLS | Extension objects outside `public`; runtime gets `USAGE` + read-only catalog grants; RLS invariant check unchanged |

Not changed in CN-01: CNPG manifest, compose default image,
`backend/Dockerfile` `pg-tools` stage. Codex's TK-05 note "não substituir
imagem isoladamente" is respected.

### 4.5 Rollout sequence, maintenance window and rollback (proposed)

| Step | Action | Verify | Rollback |
|---|---|---|---|
| 0 | Codex + Opus sign the version matrix (§4.4) | Recorded in 07 | — |
| 1 | Backup/restore image switched to the agreed image | Weekly restore verification against a current backup | Previous image |
| 2 | Staging compose switched to the agreed Debian image; reindex check | Full e2e, `verify-pgbouncer`, staging snapshot restore | Previous image |
| 3 | **Maintenance window** (production, single instance ⇒ restart, ~5–10 min, off-peak, announced): fresh backup; CNPG `imageName` → agreed image (same PG 17 minor or nearest) | `SELECT version()`; `pg_available_extensions` has postgis, vector, pg_trgm; health checks; PgBouncer reconnects | Revert `imageName` (safe: no PostGIS object exists yet) |
| 4 | Run the idempotent block of `20261217121000` (or the CN-02 geo migration, which requires the extension) | `app_postgis_available()`; `postgis_full_version()`; RLS invariant; app health | `DROP EXTENSION postgis; DROP SCHEMA postgis` while no table uses it |
| 5 | Immediate backup + restore verification | Restored DB has the extension | — |
| 6 | After the first geography column (CN-02): image rollback to a non-PostGIS image is **forbidden**; rollback = flags off + previous application image | — | Forward fix only |

## 5. Performance design

| Concern | Design |
|---|---|
| Indexes | GiST on `display_location`, `base_location`, `coverage_areas.area`, `request_sites.site_location`; B-tree on publication state and profile flags |
| Viewport query | `ST_Intersects(display_location, ST_MakeEnvelope(…, 4326)::geography)` limited to 300 rows, ordered by score; bbox clamped to 2° × 2° |
| Coverage query | `ST_Covers(area, point)` with GiST; polygons simplified on write for display only, original kept for matching |
| Plans | `EXPLAIN (ANALYZE, BUFFERS)` as the restricted role on 10 000 synthetic profiles and 50 000 areas, per the observed qualification method |
| Redis | Tile-quantized discovery cache, TTL 60 s, versioned keys (02 §4.4); budget ≤ 16 MiB of the existing 128 MiB instance; LRU eviction acceptable |
| Payload | GeoJSON with short property names; gzip; ≤ 300 features |
| Client source | One `GeoJsonSource` with `cluster: true`, `clusterRadius` 50, `clusterMaxZoom` 14; updates via `setStyleSourceProperty`/data replacement, never annotation recreation |
| Map instance | One `MapWidget` kept alive in the Explorar branch of `StatefulShellRoute.indexedStack`; theme change swaps the style URI, does not recreate the map |
| Requests | Camera-idle debounce 350 ms; in-flight request cancelled (Dio `CancelToken`) when a newer viewport is issued; at most 1 concurrent viewport request; responses older than the latest sequence number discarded |
| Search | Only Orbit's own database (companies, services, Orbit city list). No Mapbox search or geocoding call exists in the app or backend |
| SDK initialization | Access token set and `MapWidget` created only when a map screen opens (cost control, §7) |

## 6. Homologation checklist (staging, before any production flag)

- [ ] §4.4 matrix signed by Codex and Opus; §4.5 steps 1–5 in staging with
      evidence under `docs/release/`.
- [ ] RLS invariant check passes with the `postgis` schema present.
- [ ] Real Mapbox tokens (`pk.`, per platform and environment) and published
      Orbit Light/Dark styles; map rendered on a physical Android and iOS
      device; logo and attribution visible in all sheet states.
- [ ] Usage visible per token in the Mapbox account; billing alert set.
- [ ] Play Integrity and App Attest configured (`PARTY_ATTESTATION_MODE`
      decided), native integration in the app, store privacy labels (B-11).
- [ ] E-mail provider configured for account codes.
- [ ] Legal: public terms and privacy notice published; versions match
      `LEGAL_DOCUMENT_VERSION` and `/connect/config` (release gate D-23).

## 7. Cost projections (USD per month)

### 7.1 Price inputs

| Item | Price | Source status |
|---|---|---|
| Maps SDK for mobile | First **25 000 MAU free** per month | Verified on Mapbox pricing documentation (2026-12-17) |
| Maps SDK above 25 000 MAU | `P_mau` per 1 000 MAU; **planning value $4.00** for every paid MAU (upper bound) | Paid-tier rate **not confirmed** in public docs during CN-01; confirm in the account (B-13) |
| Geocoding, Search Box, Directions, Matrix | **Not used — $0** | Excluded by ADR-014 |
| Web maps (GL JS loads) | Not used — $0 | Web is professional-only |
| PostGIS, pgvector, pg_trgm, Redis | No license; existing database and Redis | — |

Maps SDK MAUs include the vector/raster tile requests made by the SDK
(offline downloads excluded, not used).

### 7.2 MAU counting

A device counts as an MAU when the app initializes the Maps SDK. The app
creates the `MapWidget` and sets the token only when Explorar is shown with
the Connect shell on, so professionals who never open Explorar are not
counted (case a). If Mapbox confirms counting at app open (case b), the
professional base is added (B-13).

### 7.3 Scenarios

| Scenario | Public MAU | Professional MAU | Maps (a) | Maps (b) |
|---|---:|---:|---:|---:|
| S1 Launch | 3 000 | 2 000 | $0 | $0 |
| S2 Growth | 20 000 | 8 000 | $0 | $12 |
| S3 Scale | 80 000 | 15 000 | $220 | $280 |
| S4 Expansion | 200 000 | 25 000 | ≤ $700 | ≤ $800 |

Formula: `maps = max(0, MAU − 25 000) / 1 000 × P_mau`. S3/S4 use the
planning value for every paid MAU, so they are upper bounds (higher tiers are
cheaper). There is no other variable map cost: no geocoding, search or
routing calls exist.
