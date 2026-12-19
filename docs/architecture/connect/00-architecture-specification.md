# CN-00 — Orbit Connect architecture specification

Status: **approved direction (CN-00.A, 2026-12-17)**, documentation only.
Audit baseline: `staging` @ `660931fc` (see §2.5 for its relation to
`origin/staging` and `origin/main`).

> **CN-01 revision (2026-12-17).** Superseding items in this document:
> Party serves **Connect only** (ADR-013 revised; Toolkit uses professional
> auth, RBAC and entitlements); no shared `party_jobs`,
> `party_notifications`, `party_installations`, idempotency records or
> participant registry exist — Connect adds what it needs as its own tables;
> **no geocoding of any kind** (ADR-014 revised); `@Surfaces` is routing
> metadata, never proof of origin; the Toolkit tab shows benefits and CTAs
> only. Flags actually implemented are in §9.

## 1. Purpose and boundaries

Orbit Connect lets a member of the public, **in the Orbit mobile app**, find
HVAC-R companies on a map, ask one company (direct request) or a bounded set
of companies (regional request) for a quotation, compare and negotiate
private offers, and confirm one of them. The confirmed engagement becomes
ordinary ERP work (customer, quote, service order) in the company's tenant.
Companies manage their Connect presence and commercial pipeline in the
**professional web portal**, and set their map location and coverage in the
**mobile app** under professional permissions.

Hard boundaries for every CN PR:

- Professional authentication, RBAC, RLS, business links (memberships,
  units, portal identities) and enterprise routes keep working unchanged when
  every Connect flag is off.
- **Web is the professional management portal only.** No public discovery,
  consumer journeys, interactive maps or map SDK on web.
- Orbit does not take payments, hold funds, run public price auctions, or
  ship a separate consumer app.
- Commercial records live in PostgreSQL. Redis is a hot-path cache, never the
  only store.
- Geospatial stack is fixed (ADR-014): Mapbox Maps SDK for Flutter, Mapbox
  Studio styles *Orbit Light* / *Orbit Dark*, PostgreSQL + PostGIS, Redis,
  GeoJSON. Not used: Geocoding API (temporary or permanent), Search Box,
  Directions, Matrix, external POI data, MapLibre, Geoapify, Mapbox GL JS,
  self-hosted tiles.
- No Nexus change. No infrastructure change in CN-00.

### 1.1 Ownership (approved)

| Area | Owner |
|---|---|
| Shared public identity (**Party**), Connect backend | Opus (Claude Code) |
| **All** frontend: Orbit Web and Orbit Mobile (Flutter), including Toolkit screens and the Public App Shell | Opus (Claude Code) |
| Toolkit backend and technical knowledge platform | Codex, consuming the Party contract ([09](09-shared-party-identity-contract.md)) |

## 2. Repository audit (observed)

Evidence paths refer to the baseline commit unless marked `origin/staging`.

### 2.1 Platform and data

| Area | Observation | Evidence |
|---|---|---|
| Backend | NestJS 11, Prisma, PostgreSQL 17, 181 models, 186 migrations | `backend/prisma/schema.prisma`, `backend/prisma/migrations/` |
| IDs | UUIDv7 | `schema.prisma` |
| RLS | `ENABLE` + `FORCE` on 161 of 164 tables; context via one `set_config(…, true)` projection per transaction | `docs/release/rls-pgbouncer.md`, `backend/src/database/rls/rls-transaction.ts` |
| RLS keys | `app.actor_type, app.user_id, app.portal_identity_id, app.organization_id, app.customer_id, app.business_unit_id, app.business_unit_ids, app.roles, app.permissions, app.is_platform_admin` | `rls-transaction.ts` |
| Actor types | `INTERNAL_USER`, `CUSTOMER_PORTAL`, `SYSTEM`, `ANONYMOUS` | `backend/src/context/request-context.ts` |
| Privileged narrow access | `SECURITY DEFINER` functions with fixed `search_path` for portal identity, public quote acceptance, PMOC public contract, biometrics | `prisma/migrations/*pr32_customer_portal_identity_boundary*`, `*signature_evidence*` |
| Geospatial | **No PostGIS.** Production: CloudNativePG `ghcr.io/cloudnative-pg/postgresql:17.12-…-standard-trixie`, single instance. Local/staging compose: `postgres:17.11-alpine3.24`. Backup and restore-verify image: `postgres:17.12-trixie` stage inside `backend/Dockerfile` (restore DB runs from it) | `deploy/production/k8s/apps/orbit/database.yaml`, `docker-compose.yml`, `backend/Dockerfile` (`pg-tools`), `deploy/production/k8s/apps/orbit/backup.yaml` |
| Redis | Optional hot path (`REDIS_HOTPATH_ENABLED`), 128 MiB `allkeys-lru`, 150 ms budget, circuit breaker with PostgreSQL fallback; used for rate limits, session snapshots, idempotency prefixes | `backend/src/common/hotpath/`, `docs/release/hotpath-cloudflare.md` |
| Jobs | `BackgroundJobQueue`; `background_jobs.organization_id` NOT NULL | `backend/src/modules/jobs/` |
| Org-less queue precedent | `public_contact_submissions` (key hash, encrypted payload, lease, retry) | `backend/src/modules/public-contact/` |
| HTTP idempotency | `@Idempotent` only for `INTERNAL_USER` with organization | `backend/src/common/hotpath/idempotency.interceptor.ts` |
| Domain events | `domain_events.organization_id` NOT NULL | `schema.prisma` |
| Rate limiting | `AuthRateLimitService` + `SensitiveEndpointRateLimitMiddleware`; Cloudflare WAF rules | `backend/src/common/`, `docs/release/hotpath-cloudflare.md` |
| Bot protection | Cloudflare Turnstile for web self-registration (`RegistrationProtectionService`, `TURNSTILE_*` env) | `origin/staging`: `backend/src/modules/identity/application/registration-protection.service.ts` |
| Realtime | `socket.io` dependency, no gateway in `src` | `backend/package.json`, grep |

### 2.2 Identity, RBAC, entitlement

| Area | Observation | Evidence |
|---|---|---|
| Internal identity | Global `User`, `Session` with rotation + grace, MFA, passkeys/biometrics, Argon2 | `schema.prisma`, `backend/src/modules/identity/` |
| Customer Portal | Separate aggregate bound to one organization and one customer (ADR-005) | `docs/adr/ADR-005-customer-portal-identity-boundary.md` |
| RBAC | `plans.capabilities` permissions + `@Capabilities`/`@Permissions`; `@Surfaces('WEB','MOBILE','API')` | `docs/adr/ADR-006-…`, `backend/src/guards/foundation.guards.ts` |
| Entitlement | `EntitlementService`, code catalog `PlanCapability` (15 values) | `backend/src/modules/subscription-plans/catalog/plan-catalog.types.ts`, ADR-007 |
| Suspension | `TenantOperationPolicy` reads org status live, no cross-request cache | `docs/release/orb-nx-03-operational-suspension.md` |
| Feature flags | Env booleans `*_ENABLED`; `FEATURE_AVAILABILITY` constant | grep, `product-access.ts` |

### 2.3 Commercial and operational domains

| Area | Observation | Evidence |
|---|---|---|
| Customers | `Customer`, `CustomerAddress`, `Contact` (tenant-scoped) | `schema.prisma` |
| Catalog | `Product.kind ∈ {PRODUCT, SERVICE, PART}`, `salePrice`, `costPrice` | `backend/src/contracts/literals/index.ts` |
| Quotes | `Quote` `DRAFT→SENT→APPROVED/REJECTED/EXPIRED/CANCELLED`, items, `convert-to-operation` | `backend/src/modules/quotes/` |
| Public acceptance | `QuoteAcceptanceLink`: hashed token, frozen snapshot, expiry, revocation | `quote-acceptance.controller.ts` |
| Service requests | Portal requests with idempotent create and `create-operation` | `backend/src/modules/customer-service-requests/` |
| Scheduling, operations | `SchedulingAvailability`, `Operation`, ADR-001 command sync | `schema.prisma`, `docs/adr/ADR-001-…` |
| Notifications | `Notification.recipient_user_id` required; `MobileDeviceInstallation` user + org; FCM via native channel; push is not authorization | `schema.prisma`, `docs/adr/ADR-004-…` |
| Storage | `StorageFile.organization_id` NOT NULL; upload admission, image limits, WebP, HEIC | `backend/src/modules/storage/`, `docs/release/pr-09-upload-integrity.md` |
| CEP lookup | Web BFF proxies ViaCEP (`/api/cep/[cep]`) | `frontend/app/api/cep/[cep]/route.ts` |

### 2.4 Clients

| Area | Observation | Evidence |
|---|---|---|
| Web | Next.js 16, React 19, Tailwind 4, shadcn/Radix, BFF `/api/orbit/**`, strict CSP | `frontend/` |
| Mobile | Flutter, Riverpod, go_router, Dio, secure storage, geolocator, geocoding, image_picker | `mobile/pubspec.yaml` |
| Mobile routing | Unauthenticated → `/login`; portal `/cliente`; professional shell `/inicio`… | `mobile/lib/core/routing/orbit_router.dart` |
| Mobile session isolation | Per-session `SessionRuntime` | `mobile/docs/session-isolation.md` |
| Mobile theme | `OrbitColors`, Inter + Space Grotesk; `ThemeMode.light` only | `mobile/lib/core/theme/orbit_theme.dart`, `mobile/lib/main.dart` |
| Maps | No map SDK in either client | `pubspec.yaml`, `frontend/package.json` |
| Toolkit | No Toolkit code or docs in the repository | `git branch -a`, grep |

### 2.5 Git relationship (no merge or rebase performed)

| Ref | Commit | Relation |
|---|---|---|
| local `staging` (audit baseline) | `660931fc` | Ancestor of both remotes below; 0 own commits |
| `origin/staging` | `57962e98` | 68 commits ahead of `660931fc` (254 files, includes Turnstile registration protection, 5 migrations up to `20261216140000_*`) |
| `origin/main` | `4b9b626c` | 65 commits ahead of `660931fc`. `origin/main` and `origin/staging` have diverged: main has 6 commits not in staging, staging 9 not in main; merge-base `4a84cd8a` |
| `docs/cn-00-connect-architecture` | `978718f1` | `660931fc` + CN-00 docs |
| `docs/cn-00a-consolidacao-arquitetural` | — | CN-00 branch + this consolidation |

Integration base for CN branches: **`origin/staging`**. The documentation
branches only add files under `docs/architecture/connect/` and new ADRs
`ADR-013`–`ADR-015`, which do not exist on either remote, so they integrate
without textual conflict. CN-01 must start from the CN-00.A tip **after** it
has been brought up to `origin/staging` by the integrator (merge or rebase is
not performed here).

## 3. Gaps the audit exposes

| ID | Gap | Resolution |
|---|---|---|
| G-01 | No principal acts across tenants as a member of the public | Shared **Party** identity (ADR-013, [09](09-shared-party-identity-contract.md)) |
| G-02 | Jobs, events, idempotency, notifications, storage, devices require an org or user | Party-scoped equivalents owned once by the Party module and reused by Connect and Toolkit (§6.2) |
| G-03 | No PostGIS anywhere | PostGIS foundation in CN-01 on the same PG major (ADR-014, [10](10-geospatial-stack-operations-and-costs.md)) |
| G-04 | No map SDK | Mapbox Maps SDK for Flutter in CN-01; no web SDK |
| G-05 | No realtime | Polling with cursors + push nudges |
| G-06 | No audio pipeline or malware scanning | Audio flag-gated (CN-04) |
| G-07 | Mobile light-only | Dark tokens for Public App Shell; map styles follow theme |
| G-08 | No flag service | Server-driven `GET /connect/config` over env flags |
| G-09 | Backup/restore image lacks PostGIS | Must gain PostGIS packages before the extension exists (10 §4) |

## 4. Architecture overview

```mermaid
flowchart LR
  subgraph Mobile["Orbit Mobile (Flutter)"]
    PS["Public App Shell<br/>Explorar · Pedidos · Toolkit · Conta"]
    WS["Professional workspace<br/>+ location & coverage editor"]
  end
  WEB["Orbit Web<br/>professional portal only"]
  subgraph API["NestJS API"]
    PID["party (Connect public identity)"]
    CX["connect/*"]
    TKB["toolkit/* — Codex"]
    ERP[("existing ERP modules")]
  end
  DB[("PostgreSQL 17 + PostGIS<br/>RLS")]
  R[("Redis hot path")]
  MB["Mapbox: SDK tiles/styles only"]
  PS -- "party token" --> API
  WS -- "user token" --> API
  WEB -- "BFF /api/orbit" --> API
  PS -. "tiles, styles (public token)" .-> MB
  WS -. "tiles, styles" .-> MB
  CX --> ERP
  API --> DB
  API -. "cache, rate limits" .-> R
```

### 4.1 Modules (proposed)

| Module | Owns |
|---|---|
| `backend/src/modules/party/` | Parties, sessions, accounts, challenges, merges, installations, notifications, idempotency, `party_jobs` queue, merge/erase participant registry |
| `backend/src/modules/connect/profiles` | Business profiles, services, coverage (PostGIS), publications |
| `connect/discovery` | Viewport GeoJSON, search, ranking, eligibility, Redis cache |
| `connect/requests` | Requests, sites, recipients, distribution and matching |
| `connect/quotes` | Quotes, revisions, counteroffers, pricing policies, drafts, validator |
| `connect/messaging` | Threads, messages, media |
| `connect/engagements` | Acceptance, cancellation, ERP conversion, progress projection |
| `connect/reputation`, `connect/moderation` | Reviews, reports, actions |

## 5. Principals

| Principal | `actorType` | Credential | Can do |
|---|---|---|---|
| Visitor | `ANONYMOUS` | none | Discovery reads (map, search, profiles) — **no session required** |
| Guest party | `PARTY`, assurance `GUEST` | Party session ([04](04-guest-session-lifecycle.md)) | Save providers, preferences, requests, quotes, negotiation, messages |
| Verified guest | `PARTY`, `GUEST` + verified email | same | + regional requests, recovery on new device |
| Party account | `PARTY`, assurance `ACCOUNT` | account session | + accept quotation (engagement), review |
| Company member | `INTERNAL_USER` | existing JWT | Web portal management; mobile location/coverage editor and opportunity inbox, under `connect.*` permissions |
| Portal customer | `CUSTOMER_PORTAL` | existing | Unchanged; no Connect access |
| Platform moderator | `INTERNAL_USER` + verified platform authority | existing | Moderation only |
| Workers | `SYSTEM` | — | Distribution, expiry, notifications, aggregates |

Party is the **Connect** public identity (ADR-013, revised in CN-01). The
Toolkit does not use it. It is not a
`User` and not a portal identity; tokens are not interchangeable.

## 6. Data zones and infrastructure reuse

### 6.1 Zones

| Zone | Contents | RLS pattern |
|---|---|---|
| Public | Profile publications, aggregate ratings, taxonomy (code) | `SELECT` when publication `LIVE`; writes in owning org context |
| Party | Party identity tables; Connect requests, sites, saved providers, party media | `party_id = app_party_id()` |
| Shared | Recipients, quotes, revisions, counteroffers, threads, messages, engagements, reviews | party match **or** org/unit match |
| Tenant | ERP tables (unchanged); Connect drafts, pricing policies, profile drafts | existing tenant policies |

**One organization per shared row**: competitor quotations are isolated by
row ownership, not by query filters.

### 6.2 Infrastructure reuse review (deduplication)

| Need | Decision | Why not reuse existing as is |
|---|---|---|
| Async work without org | **One** `party_jobs` queue in the Party module, used by Connect and Toolkit (queue names per product) | `background_jobs.organization_id` NOT NULL; changing it alters a tenant invariant |
| Idempotency for party writes | **One** `party_idempotency_records` | Existing interceptor requires internal user + org |
| Party notifications | **One** `party_notifications` with `product` column | `notifications.recipient_user_id` required |
| Party push devices | **One** `party_installations` | `mobile_device_installations` bound to user + org |
| Company notifications | Reuse `notifications` + push delivery | — |
| Company audit, moderation trail | Reuse `audit_logs` (nullable org/user) | — |
| Rate limits | Reuse `AuthRateLimitService` | — |
| Images | Reuse image optimization/upload admission code; rows in `connect_media` | `storage_files.organization_id` NOT NULL |
| Bot protection | Mobile attestation (new). Turnstile service exists for web registration but there is no public web journey to protect | — |
| Removed from CN-00 | `connect_request_attachments` (folded into `connect_media.scope`), `connect_events` (replaced by `party_jobs` + existing `notifications`), web consumer BFF and cookie, municipality coverage, region resolve endpoint | Duplicates or out of approved scope |

## 7. Key decisions

| ID | Decision | Status |
|---|---|---|
| D-01 | Party identity for Connect, guest → account on one party ID or merged into the existing account (ADR-013 revised) | Approved (revised CN-01) |
| D-02 | Opaque 256-bit refresh secrets, SHA-256 at rest, short-lived audience-bound JWT; no public ID authorizes | Approved |
| D-03 | Account authentication only when confirming an engagement (and reviewing) | Approved |
| D-04 | RLS keys `app.party_id`, `app.party_assurance`; `actorType = PARTY` | Approved |
| D-05 | Connect quotations are their own aggregate until engagement | Approved |
| D-06 | Idempotent ERP conversion through existing services with operator-confirmed customer matching | Approved |
| D-07 | No realtime transport this cycle | Approved |
| D-08 | Party media in `connect_media`, reusing storage providers and image pipeline | Approved |
| D-09 | **PostGIS is the geospatial engine** (`geography(Point,4326)`, `geography(Polygon,4326)`, GiST). Installed on the current PG major 17; no bbox fallback | Approved (ADR-014) |
| D-10 | Bounded regional fan-out: ≤ 3 in wave 1, ≤ 5 total, own matching and ranking, no paid placement | Approved |
| D-11 | Address levels L0/L1/L2; exact address only to the engaged company | Approved |
| D-12 | `PlanCapability.CONNECT_MARKETPLACE` + `connect.*` permissions; opt-in profile per business unit | Approved |
| D-13 | Live eligibility at distribution, quote submit, acceptance; discovery display may be ≤ 60 s stale | Approved |
| D-14 | Party-side async: Connect-owned queue when first needed (CN-03+), no shared queue | Revised CN-01 |
| D-15 | Company notifications reuse `notifications`; party notifications in a Connect table when first needed | Revised CN-01 |
| D-16 | Server-driven `GET /connect/config` | Approved |
| D-17 | Commercial automation is contracts-only; validator applies to humans now | Approved |
| D-18 | Mobile Party state in its own runtime, independent of professional `SessionRuntime` | Approved |
| D-19 | **Web is professional-only**; consumer journeys and maps are mobile-only (ADR-015) | Approved |
| D-20 | **Owned geodata**: business location set on the map or by authorized GPS; consumer site pinned by the user; only coordinates from authorized GPS or explicit user positioning persisted; no geocoding | Approved (ADR-014) |
| D-21 | Discovery, proximity, coverage, eligibility and matching run in Orbit's backend over PostGIS; no external POI/search services | Approved |
| D-22 | Discovery responses are GeoJSON, cached in Redis by quantized viewport + publication version | Approved |
| D-23 | Terms of use and privacy notice for the public are a **release gate**: no flag that exposes public functionality may be enabled in production without the approved versions published | Approved |

## 8. Entitlement and suspension behaviour

| Situation | Discovery | New opportunities | Sent quotes | Acceptance | Confirmed engagements | Messages |
|---|---|---|---|---|---|---|
| Capability lost or org `SUSPENDED` | Hidden on next cache miss (≤ 60 s; suspension also bumps the discovery version) | Not distributed; pending recipients `WITHDRAWN` (`PROVIDER_UNAVAILABLE`) | Visible to party, labelled unavailable, not revisable | Refused `CONNECT_PROVIDER_INELIGIBLE` | Unchanged; ERP follows existing suspension rules | Party reads; company writes blocked by existing guard |
| Profile paused | Hidden | Not distributed | Unaffected | Allowed | Unaffected | Unaffected |
| Profile suspended (moderation) | Hidden | Not distributed; pending `WITHDRAWN` | Hidden from comparison | Refused | Unchanged; moderation may freeze messaging | Moderation decides |
| Capability restored | Visible after next publication check | New requests only | Withdrawn stay withdrawn | — | — | — |

## 9. Feature flags

| Flag | Gates | Off behaviour |
|---|---|---|
| `PARTY_IDENTITY_ENABLED` (backend, CN-01) | Registers every `/party/**` route | Routes do not exist (`404`) |
| `CONNECT_PUBLIC_ENABLED` (backend, CN-01) | Registers `GET /connect/config` (and later discovery) | `404`; the app keeps today's `/login` landing |
| `ORBIT_CONNECT_SHELL` (app build define, CN-01) | Compiles the public shell into the app; **false by default** | Shell unreachable regardless of the server |
| `PARTY_ATTESTATION_MODE` (backend, CN-01) | `observe` (default) or `enforce` | — |
| `CONNECT_REQUESTS_ENABLED` | Direct requests | New requests refused |
| `CONNECT_MESSAGING_ENABLED` / `CONNECT_AUDIO_ENABLED` | Messages / audio | Read-only / audio refused |
| `CONNECT_QUOTES_ENABLED` | Quote submit and acceptance | Read-only |
| `CONNECT_REGIONAL_ENABLED` | Regional distribution | Direct only |
| `CONNECT_REVIEWS_ENABLED` | Reviews | Hidden; stored |

Production enablement of `PARTY_IDENTITY_ENABLED` or `CONNECT_PUBLIC_ENABLED`
is blocked by D-23 (legal gate) and by the homologation checklist in
[10 §6](10-geospatial-stack-operations-and-costs.md).

## 10. Non-functional requirements

| Concern | Target |
|---|---|
| Viewport discovery | p95 ≤ 250 ms at origin on cache miss, ≤ 30 ms on Redis hit; ≤ 300 features per response |
| Caching | Discovery: Redis 60 s keyed by quantized viewport + filters + publication version. Party and company responses: `private, no-store` |
| Map cost | Mapbox SDK initialized only when a map screen opens (10 §7) |
| Availability | Redis outage → PostGIS direct; Mapbox outage → list mode |
| Observability | Funnel metrics without PII; Mapbox per-token usage review |
| Accessibility | WCAG 2.2 AA; every map action has a list equivalent |
| Localisation | pt-BR, BRL |

## 11. Out of scope

Payments; auctions; paid placement; separate consumer app; web consumer
journeys and web maps; realtime chat; AI agents; Nexus; any geocoding;
external POI data; video; offline map downloads.
