# Geospatial stack, operations and cost projections

Status: approved stack (CN-00.A, ADR-014). Operational steps below are a
**plan**; nothing was installed or changed in CN-00.A.

## 1. Approved stack and exclusions

| Layer | Approved | Not used |
|---|---|---|
| Mobile map | Mapbox Maps SDK for Flutter (`mapbox_maps_flutter`) | MapLibre, Mapbox GL JS, any web map SDK |
| Styles | Mapbox Studio styles **Orbit Light** and **Orbit Dark**, owned by the Orbit Mapbox account | Self-hosted tiles, third-party styles |
| Address search | Mapbox Geocoding API, **temporary** mode, optional, through the Orbit API proxy | Permanent geocoding, Search Box API, Geoapify |
| Spatial engine | PostgreSQL 17 + PostGIS | Application-side geometry, external spatial services |
| Cache | Existing Redis hot path | Caching of any Mapbox response |
| Interchange | GeoJSON (RFC 7946, `[lng, lat]`, WGS 84) | Proprietary formats |
| Routing/POI | — | Directions, Matrix, Isochrone, POI datasets, any external business data for discovery |

## 2. Owned geodata rules

| Data | Origin | Stored |
|---|---|---|
| Business base location | Company member places a pin on the mobile map, or uses device GPS with OS permission and accuracy ≤ 100 m | `geography(Point,4326)` + `source` + who/when |
| Business coverage | Drawn on the mobile map: radius around a centre, or polygon | `geography(Polygon,4326)` |
| Business address text | Typed by the company | Text, never geocoded |
| Consumer service site | Typed address + pin confirmed by the user on the map (or authorized GPS) | Encrypted address text + `geography(Point,4326)` |
| Approximate locations (L1, approximate profiles) | Derived in PostGIS from Orbit's own points | `geography(Point,4326)` |
| Geocoding candidates | Temporary Mapbox response used only to move the camera | **Never** stored, cached, logged or exported |

The persisted coordinate is the map centre (or GPS fix) at the moment the user
taps "Confirmar local". When geocoding moved the camera, the app requires a
deliberate confirmation step ("Ajuste o pino no local exato") before saving.
Whether a pin confirmed immediately after a geocoding jump is acceptable
under Mapbox's temporary-geocoding terms is a **legal check (B-12)**; until
cleared, the app requires the user to move or explicitly confirm the pin and
records `MAP_PIN` only.

CEP: the web BFF's ViaCEP proxy [OBSERVED] is web-only. Mobile address entry
may call ViaCEP through a new API proxy to fill street/district/city text
(no coordinates involved), keeping the same privacy rules.

## 3. Mapbox account, tokens and telemetry

| Token | Type / scopes | Where | Rotation |
|---|---|---|---|
| Mobile Android — per environment | Public (`pk.`), scopes `styles:read`, `styles:tiles`, `fonts:read` only | Build-time define (`--dart-define`), not in repository | On leak or yearly |
| Mobile iOS — per environment | Same as Android, separate token | Build-time | Same |
| SDK download | Secret (`sk.`), `DOWNLOADS:READ` | CI secret / developer machine `~/.netrc` and Gradle properties; never committed | Yearly |
| Geocoding proxy — per environment | Dedicated token used server-side only, no style scopes | Backend secret (`docs/release/secrets-runbook.md` [OBSERVED doc]) | Yearly |
| Studio / admin | Personal accounts with MFA | Mapbox account | — |

Separate tokens per platform and environment make usage attributable and let
a leaked token be revoked without affecting others. Mobile tokens cannot be
URL-restricted, so monitoring and rotation are the controls.

**Attribution:** the Mapbox logo and attribution button stay visible on every
map. Because the bottom sheet and floating navigation cover the bottom edge,
ornaments are repositioned with explicit margins above the collapsed sheet,
and moved to the top-left under the search bar when the sheet is Expanded
(05 §3.3).

**Telemetry:** the attribution dialog keeps Mapbox's telemetry opt-out entry;
Conta → Privacidade adds a switch "Compartilhar dados anônimos de uso do mapa
com a Mapbox" that calls the SDK's telemetry setting and persists the choice
locally. Default follows the SDK default; the privacy notice discloses it
(B-06).

**Usage alerts:** backend counters for geocoding proxy calls (per day, per
environment) with alerts at 50 %, 80 % and 100 % of the free monthly volume;
weekly review of Mapbox per-token statistics for MAU; account-level billing
notifications configured if the account offers them (verify in B-13).

## 4. PostGIS installation plan (same major version)

### 4.1 Current state [OBSERVED]

| Environment | Image | PostGIS available |
|---|---|---|
| Production | CNPG `ghcr.io/cloudnative-pg/postgresql:17.12-…-standard-trixie`, `instances: 1` | No |
| Local / staging (compose) | `postgres:17.11-alpine3.24` via `POSTGRES_IMAGE` | No |
| Backup + restore verification | `backend/Dockerfile` stage `pg-tools` = `postgres:17.12-trixie`; the weekly verify job starts a restore DB from this image | No |
| Extensions in use | `pgcrypto` only | — |

### 4.2 Target

| Environment | Target image | Notes |
|---|---|---|
| Production | CNPG PostGIS image for **PostgreSQL 17.12** and **PostGIS 3.6.x**, trixie, pinned by digest (repository `ghcr.io/cloudnative-pg/postgis`; tag family `17.12-3.6.x-<timestamp>-<type>-trixie`) | No major upgrade. Verify that the published variant matches today's `standard` type; if only `minimal`/`system` exist for 17.12, choose the one whose extension set is a superset of what is used (`pgcrypto`) — B-03 |
| Local / staging | `postgis/postgis:17-3.6` (Debian) via `POSTGRES_IMAGE`, pinned by digest | Alpine PostGIS builds differ from production's Debian builds; prefer Debian for parity |
| Backup / restore | Same `postgres:17.12-trixie` base + `postgresql-17-postgis-3` from PGDG apt (same PostGIS minor as production) | Without it, restore verification fails as soon as the extension exists |

PostGIS minor version must be identical across production, staging, local
and backup images (3.6.x), and the PostgreSQL major stays 17.

### 4.3 Schema placement

PostGIS creates `spatial_ref_sys` and functions. Installing it in `public`
would add a table without forced RLS and break the provisioning invariant
(161/164 tables with forced RLS, grants conditioned on it [OBSERVED]).

Decision: `CREATE SCHEMA postgis; CREATE EXTENSION postgis WITH SCHEMA
postgis VERSION '3.6.x';` executed by the migration owner (already superuser
in CNPG bootstrap [OBSERVED `database.yaml` postInitSQL]).

- Runtime roles get `USAGE` on schema `postgis` and `SELECT` on
  `postgis.spatial_ref_sys` (read-only catalog, same treatment as the observed
  global catalogs `modules` and `pmoc_plan_name_options`).
- Column types and functions are schema-qualified in migrations and
  definer functions (`postgis.geography`, `postgis.ST_Covers`); `SECURITY
  DEFINER` functions set `search_path = pg_catalog, public, postgis`.
- The provisioning script and `integrity:check` [OBSERVED scripts] are
  updated in CN-01 to recognize the `postgis` schema.

### 4.4 Rollout sequence (CN-01, each step with its own verification)

| Step | Action | Verify | Reversible? |
|---|---|---|---|
| 1 | Backup image gains PostGIS packages | Build; run restore verification against current backups | Yes |
| 2 | Local/staging compose switch to PostGIS image | Full E2E suite and `verify-pgbouncer` [OBSERVED script] on fresh DB; restore staging snapshot | Yes |
| 3 | Production CNPG `imageName` → PostGIS image (same 17.12) in a maintenance window (single instance ⇒ restart) | `SELECT version()`; `SELECT * FROM pg_available_extensions WHERE name = 'postgis'`; health checks; PgBouncer reconnect | Yes, while the extension is not created |
| 4 | Release containing the migration `CREATE EXTENSION postgis` + Connect geo tables (flags off) | `SELECT postgis_full_version()`; RLS invariant checks; app health | **No image rollback after this point** |
| 5 | Immediately run backup + restore verification | Restored DB has extension and geo columns; spot query | — |
| 6 | Enable flags in staging, homologate (§6), then production | §6 | Flags off |

### 4.5 Backup, restore, rollback

- Logical dumps include `CREATE SCHEMA postgis` / `CREATE EXTENSION postgis`;
  restore targets must have the same or newer PostGIS minor installed.
- The restore runbook (`docs/release/backup-restore.md` [OBSERVED]) gains a
  pre-check: `pg_available_extensions` contains `postgis` on the target.
- Rollback after step 4: disable Connect flags and roll back the application
  image; **keep** the PostGIS image and extension. Dropping the extension
  requires dropping all Connect geography columns first and is treated as a
  forward migration, not a rollback.
- Rolling the database image back to a non-PostGIS image after step 4 is
  forbidden (server fails to load objects depending on the extension).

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
| Geocoding | Search on submit only (no keystroke autocomplete), minimum 4 characters, max 1 call per submit, `limit=5`, `country=BR`, `proximity` = current camera |
| SDK initialization | Access token set and `MapWidget` created only when a map screen opens (cost control, §7) |

## 6. Homologation checklist (staging, before any production flag)

- [ ] Steps 1–5 of §4.4 executed in staging; evidence recorded under
      `docs/release/`.
- [ ] RLS invariant check passes with the `postgis` schema present.
- [ ] Viewport p95 targets met with synthetic data; cache hit rate observed.
- [ ] Mapbox styles Light/Dark reviewed for contrast (05 §9); attribution
      visible in all sheet states on small and large phones.
- [ ] Telemetry opt-out works and persists.
- [ ] Geocoding proxy: no query text in logs, `no-store` headers, Redis has
      no geocoding keys, alerts fire in a test.
- [ ] Location editor: GPS accuracy gate, polygon validation errors,
      `MOBILE`-only surface enforced (web call returns `403`).
- [ ] Backup + restore verification green after extension creation.
- [ ] Legal: public terms and privacy notice published with versions in
      `/connect/config` (release gate D-23).

## 7. Cost projections (USD per month)

### 7.1 Price inputs

| Item | Price | Source status |
|---|---|---|
| Maps SDK for mobile | First 25 000 MAU free | Verified on mapbox.com/pricing (2026-12-17) |
| Maps SDK above 25 000 MAU | `P_mau` per 1 000 MAU; **planning value $4.00** for 25 001–125 000 | **Not verified** in this session; confirm on the pricing page (B-13) |
| Temporary geocoding | 100 000 requests free; then $0.75 per 1 000 (volume discounts above) | Verified on Mapbox geocoding pages (2026-12-17) |
| Permanent geocoding | Not used | — |
| Web maps (GL JS loads) | Not used — $0 | Web is professional-only |
| PostGIS, Redis | No license; runs on existing database and Redis | — |

### 7.2 MAU counting risk

Mapbox documents that a user counts as an MAU when they open an app that uses
the Maps SDK. The Orbit app is also used daily by technicians. Two cases are
projected:

- **(a) map viewers only** — achieved if MAU counting starts at SDK
  initialization and the app initializes the SDK lazily (§5);
- **(b) every app user** — if counting happens at app open regardless.

Which case applies must be confirmed with Mapbox before launch (B-13). If (b)
applies, the alternative is to keep counting under control by isolating the
SDK initialization, not by adding a second map provider.

### 7.3 Scenarios

Assumptions: geocoding used only for address entry (≈ 1.5 calls per request
wizard, 3 per profile setup) and only when the flag is on.

| Scenario | Public MAU | Professional MAU | Requests / month | Maps (a) | Maps (b) | Geocoding calls | Geocoding cost | Total (a) / (b) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| S1 Launch | 3 000 | 2 000 | 1 000 | $0 | $0 | ≈ 2 000 | $0 | **$0 / $0** |
| S2 Growth | 20 000 | 8 000 | 8 000 | $0 | $12 | ≈ 13 000 | $0 | **$0 / $12** |
| S3 Scale | 80 000 | 15 000 | 30 000 | $220 | $280 | ≈ 47 000 | $0 | **$220 / $280** |
| S4 Expansion | 200 000 | 25 000 | 100 000 | ≤ $700 | ≤ $800 | ≈ 155 000 | ≈ $41 | **≤ $741 / ≤ $841** |

Maps figures above 25 000 MAU use the unverified planning value $4.00 per
1 000 for every paid MAU, so S4 is an upper bound (tiers above 125 000 are
cheaper). Formula: `maps = max(0, MAU − 25 000) / 1 000 × P_mau`;
`geocoding = max(0, calls − 100 000) / 1 000 × 0.75`.

Compared with the CN-00 draft: no web map loads, no tile hosting, and no
permanent geocoding, so the only variable costs are mobile MAU and optional
temporary geocoding. Disabling `CONNECT_GEOCODING_ENABLED` brings geocoding
cost to zero at any scale (manual pin only).
