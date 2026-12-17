# CN-00 — Orbit Connect architecture specification

Status: proposed · Baseline: `staging` @ `660931fc` · Date: 2026-12-17

## 1. Purpose and boundaries

Orbit Connect lets a member of the public find HVAC-R companies on a map, ask
one company (direct request) or a bounded set of companies (regional request)
for a quotation, compare and negotiate private offers, and confirm one of them.
The confirmed engagement becomes ordinary Orbit ERP work (customer, quote,
service order) in the company's tenant.

Hard boundaries for every CN PR:

- Existing professional authentication, tenant isolation, RLS and enterprise
  routes keep working unchanged when every Connect flag is off.
- Orbit does not take payments, hold funds, run public price auctions, or ship
  a separate consumer app. Prices in Connect are offers between two parties;
  payment happens outside the platform.
- Commercial records live in PostgreSQL. Redis is never their only store.
- No Nexus change. Connect does not consume or emit federated contracts.
- Toolkit (Codex) owns its own backend and content. Connect owns the public
  shell that hosts the Toolkit tab. Shared decisions are in
  [07](07-shared-integration-decisions-and-blockers.md).

## 2. Repository audit (observed)

### 2.1 Platform and data

| Area | Observation | Evidence |
|---|---|---|
| Backend | NestJS 11, Prisma, PostgreSQL 17, 181 Prisma models, 186 migrations | `backend/prisma/schema.prisma`, `backend/prisma/migrations/` |
| IDs | UUIDv7 everywhere (`@default(uuid(7))`) | `schema.prisma` |
| Tenancy | `Organization` → `BusinessUnit`; almost every tenant table carries `organization_id`, many also `business_unit_id` | `schema.prisma` |
| RLS | `ENABLE` + `FORCE ROW LEVEL SECURITY` on 161 of 164 tables; context set per transaction with `set_config(…, true)` in one round trip | `docs/release/rls-pgbouncer.md`, `backend/src/database/rls/rls-transaction.ts` |
| RLS context keys | `app.actor_type, app.user_id, app.portal_identity_id, app.organization_id, app.customer_id, app.business_unit_id, app.business_unit_ids, app.roles, app.permissions, app.is_platform_admin` | `rls-transaction.ts` (`CONTEXT_KEYS`) |
| Actor types | `INTERNAL_USER`, `CUSTOMER_PORTAL`, `SYSTEM`, `ANONYMOUS` | `backend/src/context/request-context.ts`, grep of `actorType` |
| Narrow privileged access | Public/token flows use `SECURITY DEFINER` functions with fixed `search_path` (portal identity, quote acceptance signature, PMOC public contract, biometric login) | `prisma/migrations/*pr32_customer_portal_identity_boundary*`, `*signature_evidence*`, `*pmoc_public_signed_contract*` |
| DB roles | Separate `orbit_app`, worker and documents roles via PgBouncer; queue consumption restricted to `orbit_queue_worker` | `docs/release/rls-pgbouncer.md` |
| Geospatial | **No PostGIS, no `earthdistance`.** Production image is CloudNativePG `postgresql:17.12-…-standard-trixie`; local image `postgres:17.11-alpine` | `deploy/production/k8s/apps/orbit/database.yaml`, `docker-compose.yml` |
| Redis | Optional hot path only (`REDIS_HOTPATH_ENABLED`): rate limits and session snapshots, 150 ms budget, circuit breaker with PostgreSQL fallback, `allkeys-lru` | `backend/src/common/hotpath/hotpath-redis.ts`, `docs/release/hotpath-cloudflare.md` |
| Jobs | `BackgroundJobQueue` on PostgreSQL; `background_jobs.organization_id` is **NOT NULL** | `backend/src/modules/jobs/background-job.queue.ts`, `schema.prisma` |
| Org-less durable queue precedent | `PublicContactSubmission`: request key hash, encrypted payload, lease, retry, no organization | `backend/src/modules/public-contact/` |
| HTTP idempotency | `@Idempotent` interceptor works only for `INTERNAL_USER` with an organization; stores encrypted response with RLS | `backend/src/common/hotpath/idempotency.interceptor.ts` |
| Domain events | `domain_events` with `payload_version`, `correlation_id`; `organization_id` **NOT NULL** | `schema.prisma` |
| Audit | `audit_logs` with nullable `organization_id`/`user_id` | `schema.prisma` |
| Rate limiting | `AuthRateLimitService` + `SensitiveEndpointRateLimitMiddleware` (Redis with PostgreSQL fallback); Cloudflare WAF rules for auth and public proposal routes | `backend/src/common/sensitive-endpoint-rate-limit.middleware.ts`, `docs/release/hotpath-cloudflare.md` |
| Realtime | `socket.io` and `@nestjs/websockets` are dependencies, but **no gateway exists in `backend/src`** | `backend/package.json`, grep |

### 2.2 Identity, RBAC and entitlement

| Area | Observation | Evidence |
|---|---|---|
| Internal identity | Global `User` (unique normalized email), `Credential`, `MfaFactor`, `Session` with refresh rotation and grace (`previous_refresh_token_hash`, `rotation_grace_until`), passkeys/biometrics, Argon2 | `schema.prisma`, `backend/src/modules/identity/` |
| Customer Portal | Separate aggregate: `CustomerPortalIdentity` bound to **one** organization and **one** customer; own sessions, JWT audience and derived key; login requires `organizationSlug` | `docs/adr/ADR-005-customer-portal-identity-boundary.md`, `backend/src/modules/customer-portal/` |
| RBAC | Permissions in `plans.capabilities` + `@Capabilities` / `@Permissions` (304 controller points); surfaces `WEB`, `MOBILE`, `API` via `@Surfaces` | `docs/adr/ADR-006-…`, `backend/src/guards/foundation.guards.ts` |
| Commercial entitlement | `EntitlementService` + code catalog `PlanCapability` (15 values, includes `CUSTOMER_SERVICE_REQUESTS`); subscription snapshot is the authority | `backend/src/modules/subscription-plans/catalog/plan-catalog.types.ts`, `docs/adr/ADR-007-…` |
| Product feature availability | Code constant `FEATURE_AVAILABILITY` in `ProductAccessService` | `backend/src/modules/subscription-plans/product-access.ts` |
| Operational suspension | `TenantOperationPolicy` global guard reads org status live from PostgreSQL, no cross-request cache; public links keep read but block writes | `docs/release/orb-nx-03-operational-suspension.md` |
| Feature flags | No flag service. Convention is environment booleans `*_ENABLED` | grep of `process.env.*_ENABLED` |

### 2.3 Commercial and operational domains

| Area | Observation | Evidence |
|---|---|---|
| Customers | `Customer` (tenant-scoped, JSON `address` plus `CustomerAddress` rows), `Contact` | `schema.prisma` |
| Service catalog | `Product` with `kind ∈ {PRODUCT, SERVICE, PART}`, `salePrice`, `costPrice`, optional business unit; `ProductCategory` tree | `backend/src/contracts/literals/index.ts`, `backend/src/modules/technical-catalogs/` |
| Quotes | `Quote` status `DRAFT → SENT → APPROVED / REJECTED / EXPIRED / CANCELLED`, `QuoteItem`, `convert-to-operation`, `from-operation` | `backend/src/modules/quotes/quote.controller.ts`, `literals/index.ts` |
| Public quote acceptance | `QuoteAcceptanceLink`: hashed token, frozen JSON snapshot + PDF, expiry, revocation, signature evidence; `public/quotes/proposals/:token` | `backend/src/modules/quotes/quote-acceptance.controller.ts` |
| Customer service requests | Portal-only requests: statuses `OPEN, IN_TRIAGE, IN_PROGRESS, WAITING_CUSTOMER, RESOLVED, REJECTED, CANCELLED`; public/internal event visibility; `create-operation` with idempotency key and payload hash | `backend/src/modules/customer-service-requests/` |
| Scheduling | `SchedulingCalendar`, `SchedulingEvent`, `SchedulingAvailability` (per unit/user/resource, weekday or date, minutes) | `schema.prisma` |
| Service orders | `Operation` with service items, history, assignment, mobile command sync (ADR-001) | `backend/src/modules/operations/`, `docs/adr/ADR-001-…` |
| Notifications | `Notification` requires `recipient_user_id` (internal `User`); `MobileDeviceInstallation` bound to user + organization; FCM through native `MethodChannel('orbit/push')`; "push is not authorization" | `schema.prisma`, `docs/adr/ADR-004-…`, `mobile/lib/core/push/push_channel.dart` |
| Email | SES with durable outbox, feedback and suppression | `backend/src/modules/email/` |
| Storage | `StorageFile` requires `organization_id`; upload admission, size limits (images 10 MB, WebP re-encode, HEIC decode), signature sniffing, create-only R2/S3 | `backend/src/modules/storage/`, `docs/release/pr-09-upload-integrity.md` |
| Audio | No audio handling found in storage or mobile | grep |

### 2.4 Clients

| Area | Observation | Evidence |
|---|---|---|
| Web | Next.js 16 App Router, React 19, Tailwind 4, shadcn/Radix, TanStack Query, BFF `/api/orbit/[...path]` and `/api/portal/[...path]`, session cookies, strict CSP with nonce | `frontend/package.json`, `frontend/proxy.ts`, `frontend/src/server/content-security-policy.ts` |
| Web routes | Public: `/`, `/planos`, `/login`, `/cadastro`, `/proposta/[token]`, `/contrato/[token]`, `/portal/*`. Protected list in `PROTECTED_PREFIXES` | `frontend/src/lib/routes.ts` |
| Web design tokens | oklch tokens in `:root` and `.dark`; primary `oklch(0.55 0.19 258)`, radius `0.75rem`; Inter, Space Grotesk, IBM Plex Mono; reduced-motion media query | `frontend/app/globals.css` |
| Mobile | Flutter (Dart ≥ 3.9), Riverpod, go_router, Dio, secure storage, geolocator, geocoding, image_picker, Sentry | `mobile/pubspec.yaml` |
| Mobile routing | Unauthenticated users are redirected to `/login`; Customer Portal lives under `/cliente`; professional shell under `/inicio`, `/trabalho`, `/agenda`… | `mobile/lib/core/routing/orbit_router.dart` |
| Mobile session isolation | Per-session `SessionRuntime`; logout discards caches, queues and providers of that identity | `mobile/docs/session-isolation.md` |
| Mobile theme | `OrbitColors` (brand `#156CDD`, ink `#171F30`), Inter + Space Grotesk; **app runs `ThemeMode.light` only** | `mobile/lib/core/theme/orbit_theme.dart`, `mobile/lib/main.dart` |
| Maps | **No map SDK in mobile or web.** Web CSP allows no tile origin | `pubspec.yaml`, `frontend/package.json`, CSP |
| Toolkit | **No Toolkit code, branch, or document exists in the repository** | `git branch -a`, grep |

## 3. Gaps the audit exposes

| ID | Gap | Consequence for Connect |
|---|---|---|
| G-01 | No principal can act across tenants as a consumer | A new consumer principal is required (§5) |
| G-02 | Jobs, domain events, idempotency, notifications, storage and devices all require an organization or internal user | Consumer-owned rows need their own outbox, idempotency, notification, media and installation tables |
| G-03 | No PostGIS in any environment | Geospatial discovery needs an image change, or a fallback (D-09) |
| G-04 | No map SDK; CSP has no tile origin | New mobile dependency and CSP change (B-02) |
| G-05 | No realtime transport | Messaging uses polling with cursors plus push nudges |
| G-06 | No audio pipeline or malware scanning | Audio is new; constrained and flag-gated (CN-04) |
| G-07 | Mobile is light-only | Dark tokens must be completed for the Connect shell |
| G-08 | No feature-flag service | Server-driven config endpoint built on `*_ENABLED` env flags |
| G-09 | No Toolkit artifacts | Shell/tab contract and identity sharing are open decisions (07) |

## 4. Architecture overview

```mermaid
flowchart LR
  subgraph Clients
    M["Flutter app<br/>public shell + professional workspace"]
    W["Next.js web<br/>public pages + ERP"]
  end
  subgraph Backend["NestJS API"]
    CI["connect/identity"]
    CP["connect/profiles"]
    CD["connect/discovery"]
    CR["connect/requests"]
    CQ["connect/quotes"]
    CM["connect/messaging"]
    CE["connect/engagements"]
    CRep["connect/reputation"]
    CMod["connect/moderation"]
    ERP[("existing modules:<br/>customers, quotes, operations,<br/>scheduling, notifications, storage")]
    TK["toolkit — owned by Codex"]
  end
  DB[("PostgreSQL + RLS<br/>PostGIS when approved")]
  R[("Redis hot path<br/>rate limits only")]
  O["connect_events outbox → workers"]
  M -- "Bearer: party token or user token" --> Backend
  W -- "BFF /api/connect" --> Backend
  CE -- conversion via services --> ERP
  Backend --> DB
  Backend -. budgets .-> R
  CR & CQ & CM & CE --> O
```

### 4.1 Bounded contexts (proposed)

All new code lives under `backend/src/modules/connect/`, one Nest module per
context, each with controller, service, policy, repository and read models,
following the layout of `customer-service-requests/`.

| Context | Owns | Talks to |
|---|---|---|
| `connect/identity` | Parties, sessions, accounts, contact verification, merges, party installations, party notifications, party idempotency | `identity` (only to detect professional sessions on the device, never to share tokens) |
| `connect/profiles` | Business profiles, services offered, coverage, publication snapshots | `organizations`, `technical-catalogs` (read), `subscription-plans` (entitlement) |
| `connect/discovery` | Search, map queries, ranking, eligibility | `profiles`, `reputation` (read) |
| `connect/requests` | Requests, sites, recipients, distribution | `discovery`, `notifications` (company side) |
| `connect/quotes` | Quotes, revisions, counteroffers, pricing policies, drafts, validation | `technical-catalogs` (read) |
| `connect/messaging` | Threads, messages, media | `storage` providers (not `StorageFile`) |
| `connect/engagements` | Acceptance, cancellation, ERP conversion, progress projection | `customers`, `quotes`, `operations`, `scheduling` services |
| `connect/reputation` | Verified reviews, replies, aggregates | `engagements` |
| `connect/moderation` | Reports, actions, profile/review suspension | `platform-administration` authority |

## 5. Principals

| Principal | `actorType` | Identified by | Can do |
|---|---|---|---|
| Visitor | `ANONYMOUS` [OBSERVED] | nothing | Read published profiles, search, view map |
| Guest party | `CONNECT_PARTY` [PROPOSED], assurance `GUEST` | opaque guest session (04) | Save providers and preferences, submit requests, receive and negotiate quotes, message |
| Verified guest | `CONNECT_PARTY`, assurance `GUEST` + verified contact | same, plus verified email | Everything a guest can, plus regional requests and recovery on a new device |
| Consumer account | `CONNECT_PARTY`, assurance `ACCOUNT` | account session | Everything above, plus **accept a quotation** (confirm engagement) and review |
| Company member | `INTERNAL_USER` [OBSERVED] | existing JWT | Manage profile, opportunities, quotes, messages, conversion, under new `connect.*` permissions |
| Portal customer | `CUSTOMER_PORTAL` [OBSERVED] | existing portal JWT | Unchanged; no Connect access through portal tokens |
| Platform moderator | `INTERNAL_USER` with verified platform authority [OBSERVED] | existing | Moderation commands only |
| Workers | `SYSTEM` [OBSERVED] | — | Distribution, expiry, notifications, aggregates |

A consumer account is **not** a `User` and **not** a `CustomerPortalIdentity`.
ADR-005 already rejected reusing internal identity for external actors; the
portal identity is single-tenant by design. The same email may exist in all
three stores. Tokens are not interchangeable (distinct issuer, audience, `typ`,
and derived signing key, as the portal does).

## 6. Data zones

Connect introduces records shared between one consumer and one or more
tenants. Each table belongs to exactly one zone, and the zone defines its RLS
pattern.

| Zone | Contents | Row owner | RLS pattern |
|---|---|---|---|
| **Public** | Profile publications, aggregate ratings, service taxonomy (code) | organization (writer), everyone (reader) | `SELECT` allowed when publication is `LIVE`; writes only in the owning org context |
| **Party** | Parties, sessions, saved providers, requests, sites, party notifications, media uploaded by the party | consumer party | `party_id = app_connect_party_id()` |
| **Shared** | Recipients, quotes, revisions, counteroffers, threads, messages, engagements, reviews | one party **and** one organization per row | party match **or** (`organization_id = app_current_organization_id()` and business-unit and permission checks) |
| **Tenant** | Existing ERP tables; Connect-specific tenant tables (profiles drafts, pricing policies, quote drafts) | organization | existing tenant policies, unchanged |

Rule: **no Shared row ever references more than one organization.** A regional
request fans out into one recipient row per company; everything downstream of a
recipient (quote, thread, engagement) carries that single `organization_id`.
That makes "never expose competitor quotations" a property of the row, not of
a query filter.

## 7. Key decisions

Each decision is proposed and becomes binding when CN-01 merges unless 07
lists it as blocked.

| ID | Decision | Rationale | Rejected alternative |
|---|---|---|---|
| D-01 | Separate consumer principal (`connect_parties`) with guest and account assurance levels on one stable party ID | Requests never move between owners on upgrade; migration is an attach, not a copy | Reusing `User` (ADR-005 reasoning); reusing portal identity (single-tenant) |
| D-02 | Guest credentials are opaque 256-bit secrets, stored as SHA-256 hashes in PostgreSQL, exchanged for short-lived audience-bound JWTs | Matches existing `Session` and portal patterns; revocable; no public ID authorizes anything | Device ID or request ID as bearer; Redis-only sessions |
| D-03 | Account authentication only at engagement confirmation (and review) | Guest-first conversion; binding commitment gets an accountable identity | Account at request submission |
| D-04 | New RLS keys `app.connect_party_id`, `app.connect_assurance` appended to `CONTEXT_KEYS`; `actorType = CONNECT_PARTY` | Reuses the one-round-trip context transaction; policies stay declarative | Application-only filtering for consumer data |
| D-05 | Connect quotations are their own aggregate (`connect_quotes` + immutable revisions), not ERP `Quote` | ERP `Quote` requires a tenant `Customer`; creating customers for every lead in N tenants spreads PII | Creating ERP Quotes per lead |
| D-06 | Conversion to ERP happens after acceptance through existing services (customer, quote, operation), idempotent per engagement, with operator-confirmed customer matching | Preserves ERP invariants and RLS; no duplicate customers | Automatic silent customer matching across email/phone |
| D-07 | Messages are scoped to one thread per (request, organization); no realtime in this cycle; polling with cursors + push nudges | No gateway exists; ADR-004 already treats push as a hint | Introducing Socket.IO gateway in Connect's first cycle |
| D-08 | Consumer media in `connect_media` with its own ownership, reusing storage providers, image optimization and upload admission code paths, not the `storage_files` table | `storage_files.organization_id` is NOT NULL and tenant-RLS'd | Nullable org on `storage_files` (alters a 161-table RLS invariant) |
| D-09 | Geospatial: adopt PostGIS (`geography(Point,4326)`, GiST) in CN-06 if infra approves the image change (B-03). Until then, and as permanent fallback, store `lat`/`lng` + bounding-box B-tree prefilter + exact haversine in SQL, behind a `GeoIndex` port | Discovery volume (thousands of profiles) is small; contract stays identical | Building on PostGIS before images change in three environments |
| D-10 | Regional distribution is bounded: at most 3 companies in wave 1, at most 5 total, deterministic ranking with fairness rotation, no paid placement | Prevents spam and auctions; explainable | Broadcast to all eligible companies |
| D-11 | Address precision levels L0/L1/L2 (01 §8); exact address and contact released only to the engaged company | Data minimization (LGPD) | Full address to every recipient |
| D-12 | Entitlement: new `PlanCapability.CONNECT_MARKETPLACE` plus RBAC permissions `connect.*`; profile publication is opt-in per business unit | ADR-006 two-gate rule | Gating by plan name |
| D-13 | Eligibility checked live at every boundary that matters (discovery, distribution, quote submit, acceptance); a denormalized `discoverable` flag only speeds queries and is never trusted alone | ORB-NX-03 requires live status, no cross-request cache | Cached eligibility |
| D-14 | Consumer-side async work uses a dedicated org-less outbox `connect_events` with lease and retry, modelled on `public_contact_submissions` | `background_jobs.organization_id` is NOT NULL | Fake organization for consumer jobs |
| D-15 | Company-side notifications reuse `Notification` + push delivery; consumer-side use `connect_party_notifications` + `connect_party_installations` | Recipients on each side are different principals | One notification table for both |
| D-16 | Server-driven client config `GET /connect/config` exposes flags; backend enforces flags itself | No flag service; app store builds need remote kill switches | Compile-time flags only |
| D-17 | Commercial automation is contracts-only: versioned pricing policy, draft, validation and approval schemas. Validators are deterministic and run for human quotes too | Agents later cannot invent values; humans get the same guardrails now | Shipping an agent in this cycle |
| D-18 | Connect state in the mobile app lives in its own runtime container, independent of the professional `SessionRuntime` | Professional logout must not erase a guest's requests and vice versa | Sharing the professional session runtime |

## 8. Entitlement and suspension behaviour

Two gates (ADR-006): the organization has `CONNECT_MARKETPLACE` **and** the
member has the relevant `connect.*` permission. Operational suspension
(ORB-NX-03) is a third, independent gate.

| Situation | Discovery | New opportunities | Draft / sent quotes | Acceptance | Confirmed engagements | Messages |
|---|---|---|---|---|---|---|
| Capability lost or org `SUSPENDED` | Hidden on the next query | Not distributed; pending recipients become `WITHDRAWN` with reason `PROVIDER_UNAVAILABLE` | Remain visible to the consumer, labelled "Empresa indisponível no momento"; cannot be revised | **Refused** (`CONNECT_PROVIDER_INELIGIBLE`) | Unchanged in Connect; ERP side follows existing suspension rules | Consumer can read; company cannot write while suspended (existing guard) |
| Profile paused by company | Hidden | Not distributed | Unaffected | Allowed | Unaffected | Unaffected |
| Profile suspended by moderation | Hidden | Not distributed; pending recipients `WITHDRAWN` | Hidden from consumer comparison with reason | Refused | Unchanged; moderation may freeze messaging | Moderation decides |
| Capability restored | Visible after next publication check | Eligible for new requests only | Withdrawn items stay withdrawn | — | — | — |

The consumer is told the outcome without the internal reason
("Esta empresa não está recebendo pedidos no momento").

## 9. Feature flags

Backend env flags (default `false`), surfaced through `GET /connect/config`:

| Flag | Gates | Off behaviour |
|---|---|---|
| `CONNECT_PUBLIC_ENABLED` | Public shell, discovery, profile pages | Public endpoints return `404 CONNECT_DISABLED`; clients keep today's behaviour (mobile → `/login`, web `/` unchanged) |
| `CONNECT_GUEST_WRITE_ENABLED` | Guest session issuance and all party writes | Reads continue; writes `503 CONNECT_WRITES_PAUSED` |
| `CONNECT_REQUESTS_ENABLED` | Direct requests | New requests refused; existing ones readable |
| `CONNECT_MESSAGING_ENABLED` / `CONNECT_AUDIO_ENABLED` | Messages / audio attachments | Threads read-only / audio upload refused |
| `CONNECT_QUOTES_ENABLED` | Quote submit and acceptance | Read-only |
| `CONNECT_GEO_BACKEND` = `bbox` \| `postgis` | Geo implementation | `bbox` |
| `CONNECT_REGIONAL_ENABLED` | Regional distribution | Only direct requests |
| `CONNECT_REVIEWS_ENABLED` | Review submission and display | Hidden; stored reviews kept |

Per-organization enablement is not a flag: it is entitlement + opt-in
publication.

## 10. Non-functional requirements

| Concern | Target |
|---|---|
| Discovery latency | p95 ≤ 300 ms for a map viewport query of ≤ 200 markers at origin |
| Public read caching | Profile pages cacheable at the edge for 60 s with `stale-while-revalidate`; never cache party or company responses (`Cache-Control: private, no-store`) |
| Map payload | Markers as compact array; clustering on the client above 50 markers |
| Availability | Discovery degrades to list-only if the geo index fails; Redis outage never blocks writes |
| Observability | Structured logs with `correlationId`, metrics per flag, distribution funnel counters (delivered, viewed, quoted, accepted) without PII |
| Accessibility | WCAG 2.2 AA; every map action has a list equivalent (05 §9) |
| Retention | 01 §10 |
| Localisation | pt-BR copy, BRL, `America/*` timezones from business unit |

## 11. Out of scope for this cycle

Payments and escrow; public auctions or price ranking as the default order;
paid placement; a separate consumer app; realtime chat transport; AI agents
(contracts only); Nexus integration; multi-language UI; video attachments;
consumer-to-consumer interaction.
