# 17 — CN-03 service requests: implemented contract

Status: **implemented on `feat/cn-03-solicitacoes-diretas`** (2026-12-18),
on top of `integration/connect` (`171b39c9`). This document records what
CN-03 actually ships. Where it differs from the CN-00 proposals (docs 01, 02,
03, 05, 06), this document wins for CN-03 and the difference is listed in §11.

## 1. Scope

A consumer, signed in or not (a Party guest session is enough), sends a
**direct request** to one published company from its public profile. The
company receives it as an **opportunity** in a professional inbox (web and
mobile owner area), views details and protected photos, and either
acknowledges it or declines it with a reason. The consumer follows the request
in the **Pedidos** tab and can cancel it.

A request is not a quote, a contract or a work order: no ERP table is touched
and no proposal, acceptance or execution state exists. Not in CN-03: chat,
quotes, regional matching/distribution (CN-07), advanced discovery, reviews,
AI, Toolkit frontend.

## 2. Data model (migration `20261219100000_cn03_connect_service_requests`)

Additive only. All ids are UUIDv7. Every table has `ENABLE` + `FORCE ROW LEVEL
SECURITY`.

| Table | Zone | Content |
|---|---|---|
| `connect_requests` | consumer (`app.party_id`) + recipient read | protocol `code` (`CN-AAAA-NNNNNN`, sequence), `mode` (`DIRECT`/`REGIONAL`), target profile, service/equipment/count, description, structured `details` (jsonb) + `form_version`, `taxonomy_version`, `locality_label`, approximate cell (`approx_lat/lng`), status, `close_reason`, timestamps, `version`, create idempotency key + payload hash |
| `connect_request_sites` | **consumer only** | exact point (PostGIS geography), `source` (`MAP_PIN`/`DEVICE_GPS`), GPS accuracy. No company policy exists on it |
| `connect_request_recipients` | shared with the target unit | one row per company: organization, unit, profile, status, `respond_by`, `viewed_at`, decline reason/note, `version` |
| `connect_request_events` | both, per row | append-only history: `seq bigserial` (total order), actor kind (`PARTY`/`USER`/`SYSTEM`), action, from/to, reason, recipient, idempotency key (unique per request+action) |
| `connect_request_attachments` | consumer; recipient read while active | private object key (WebP), size, dimensions |
| `connect_request_outbox` | definer only | `REQUEST_DELIVERED` / `REQUEST_CANCELLED` notices to deliver |
| `connect_storage_tombstones` | definer only | storage objects to delete (photo removal, decline, erasure) |

Triggers `app_connect_request_guard` and `app_connect_recipient_guard` make
identity columns immutable and reject any transition outside §3 with SQLSTATE
`23514`, even for a buggy service.

Optimistic concurrency: every mutating call carries `expectedVersion`; a
stale version answers `CONNECT_REQUEST_VERSION_CONFLICT` (409).

## 3. State machines

Request (`connect_requests.status`):

```
DRAFT ──submit──▶ SUBMITTED ──(all recipients closed)──▶ CLOSED
  │                  │
  ├─cancel─▶ CANCELLED ◀─cancel─┤
  └─expire─▶ EXPIRED  ◀─ttl─────┘
```

Close reasons: `CONSUMER_CANCELLED`, `RECIPIENT_DECLINED`, `NO_RESPONSE`,
`REQUEST_EXPIRED`, `DRAFT_ABANDONED`, `PARTY_ERASED`.

Recipient (`connect_request_recipients.status`):

```
DELIVERED ──acknowledge──▶ ACKNOWLEDGED
    │                          │
    ├─decline / expire / cancel┤
    ▼                          ▼
 DECLINED · EXPIRED · CANCELLED (final)
```

The consumer's displayed status combines both (`RequestDelivery`): a request
is shown as delivered only when a recipient row exists. A `REGIONAL` draft has
no recipient and is never shown as delivered.

| Timer | Value |
|---|---|
| Request TTL after submit | 14 days (`expires_at`) |
| Company response window | 72 h (`respond_by`); past it the recipient becomes `EXPIRED` and, if none is active, the request `CLOSED/NO_RESPONSE` |
| Abandoned draft | 30 days without edits → `EXPIRED/DRAFT_ABANDONED` (worker) |

## 4. Direct submission (`app_connect_request_submit`, `SECURITY DEFINER`)

In one transaction, with the request row locked:

1. Ownership, `DRAFT` status and `expectedVersion`; replay with the same
   `Idempotency-Key` returns the stored outcome (`replayed: true`).
2. Completeness: service, equipment (when the service has types), required
   form fields of the category, description ≥ 20 chars, site and locality.
3. Live revalidation of the target: profile `PUBLISHED`, publication `LIVE`,
   organization **eligible** (CN-02 rules, same function as the map),
   `acceptingRequests = true`, service present in the published catalog,
   site **inside the published coverage** (PostGIS `ST_Covers`).
4. No other open request from the same party to the same profile
   (`CONNECT_REQUEST_DUPLICATE_OPEN`).
5. Writes `SUBMITTED`, the recipient (`DELIVERED`), events `SUBMITTED` +
   `DELIVERED` and an outbox `REQUEST_DELIVERED`.

`REGIONAL` submission is refused before reaching the function while
`CONNECT_REGIONAL_REQUESTS_ENABLED` is off (`CONNECT_REGIONAL_UNAVAILABLE`,
403) — and the flag is only allowed on after CN-07 ships matching.

## 5. Privacy

| Data | Consumer | Company (active opportunity) | Company (inactive) |
|---|---|---|---|
| Exact point | ✔ (own) | ✘ never | ✘ |
| Approximate location | ✔ | grid cell centre, 0.01° (~1.1 km), `precisionM: 1100` | ✘ |
| Locality text (no street/number) | ✔ | ✔ | ✘ |
| Description and details | ✔ | ✔ | ✘ |
| Photos | ✔ | ✔ (authenticated stream) | ✘ (`404`) |
| Identity | ✔ | `"Consumidor do Orbit Connect"` only | idem |
| Contacts, address, e-mail | not collected in CN-03 | ✘ | ✘ |

- Photos: JPEG/PNG/WebP/HEIC data URI, magic bytes must match the declared
  type, reprocessed server-side (EXIF/GPS stripped, ≤ 1920 px, WebP), max 4
  per request, stored in the private bucket under
  `connect/requests/<id>/<attachment>.webp`, served with
  `Cache-Control: private, no-store` and `nosniff`. Mobile also reduces
  before upload (≤ 700 KB JPEG).
- No geocoding: locality is typed by the consumer; GPS is accepted only with
  accuracy ≤ 100 m, otherwise the map pin is required.
- The form shows a privacy notice (no names, phones, addresses, documents).
- Only the owner party and the target unit (RLS + unit scope) can read a
  request; a declined/expired/cancelled opportunity loses description,
  locality, location and photos for the company.

## 6. Visitor lifecycle

- Create/resume/track/cancel with a guest session (`PartyGuard`).
- **Conversion/merge** (`app_party_complete_account`, redefined here): when a
  guest merges into an existing account, its requests, sites, recipients,
  attachments and events move to the account in the same transaction, once;
  colliding idempotency keys get a suffix; an `OWNERSHIP_MERGED` event is
  appended. `ATTACHED` keeps the same party id, so nothing moves.
- **Erasure** (`app_party_erase`, redefined here): drafts deleted; open
  requests cancelled (`PARTY_ERASED`) and their recipients closed; content
  blanked (description, details, locality, approximate cell); sites and
  attachments deleted and photo objects tombstoned for storage removal.
- Abuse limits (per party): 5 drafts, 10 open requests, submissions per day
  5 (`ATTESTED`) / 3 (`LOW`) → `CONNECT_REQUEST_LIMIT_REACHED` (429). HTTP
  rate limit on create/submit/cancel/attachments by IP + bearer
  (`SensitiveEndpointRateLimitMiddleware`, key `connect/requests`).

## 7. API (`/api/v1`, OpenAPI `openapi/party-connect-v1.openapi.json`)

Consumer (`@Public` + `PartyGuard`, Party bearer):

| Method | Path | Notes |
|---|---|---|
| GET | `/connect/request-forms` | public, cached 1 h; category forms, privacy notice, `maxAttachments` |
| GET | `/connect/requests` | own requests, cursor paging |
| POST | `/connect/requests` | create draft; **`Idempotency-Key` required** (8–100 chars); same key + different payload → `IDEMPOTENCY_MISMATCH` 409 |
| GET/PATCH | `/connect/requests/:id` | read / edit draft (`expectedVersion`) |
| PUT | `/connect/requests/:id/site` | set site |
| POST | `/connect/requests/:id/attachments` | add photo (`dataUri`) |
| DELETE | `/connect/requests/:id/attachments/:aid?expectedVersion=` | remove photo |
| GET | `/connect/requests/:id/attachments/:aid` | own photo stream |
| POST | `/connect/requests/:id/submit` | `Idempotency-Key` required |
| POST | `/connect/requests/:id/cancel` | `Idempotency-Key` required; idempotent |

Company (`@MobileManagement('connect')`, organization bearer, unit scope):

| Method | Path | Permission |
|---|---|---|
| GET | `/connect/company/opportunities?status&serviceCode&businessUnitId&cursor` | `connect.request.read` |
| GET | `/connect/company/opportunities/:id` | `connect.request.read` (marks viewed) |
| GET | `/connect/company/opportunities/:id/attachments/:aid` | `connect.request.read` |
| POST | `/connect/company/opportunities/:id/acknowledge` | `connect.request.respond` + plan capability; re-checks eligibility (`CONNECT_NOT_ELIGIBLE` 403) |
| POST | `/connect/company/opportunities/:id/decline` | idem; `reason` ∈ `OUTSIDE_AREA`, `NO_CAPACITY`, `SERVICE_NOT_PROVIDED`, `INSUFFICIENT_INFORMATION`, `OTHER`; optional `note` ≤ 500 |

Error codes. The public mapper sends `code` plus the catalog message, never
the exception text, stack or internal `details`. Two typed `details` shapes
are allowlisted (CN-03 closing):

- **field issues** for `CONNECT_REQUEST_INCOMPLETE` (`REQUIRED`),
  `CONNECT_TAXONOMY_INVALID` and `CONNECT_LOCATION_INVALID`
  (`INVALID_VALUE`): `[{field, code, message}]`, the same shape as DTO
  validation. Only contract field paths (`^[A-Za-z][A-Za-z0-9_.-]{0,79}$`,
  max 20) are kept; values are never echoed.
- **`{retryAfterSeconds}`** for any 429 with an integer wait of 1 s to 1 day,
  plus the `Retry-After` header (`CONNECT_REQUEST_LIMIT_REACHED`: 3600).

A 503 that carries a registered domain code (`PARTY_ACCOUNT_UNAVAILABLE`)
keeps that code. Any other 5xx stays generic. A spec scans the connect and
party modules and fails if a thrown `CONNECT_*` / `PARTY_*` code is missing
from the catalog. Codes: `CONNECT_REQUEST_NOT_FOUND` 404, `CONNECT_REQUEST_INCOMPLETE` 400,
`CONNECT_REQUEST_VERSION_CONFLICT` 409, `CONNECT_REQUEST_TRANSITION_INVALID`
409, `CONNECT_REQUEST_DUPLICATE_OPEN` 409, `CONNECT_REQUEST_NOT_ACCEPTING`
422, `CONNECT_REQUEST_SERVICE_NOT_OFFERED` 422,
`CONNECT_REQUEST_OUTSIDE_COVERAGE` 422, `CONNECT_PROFILE_UNAVAILABLE` 403,
`CONNECT_REQUEST_ATTACHMENT_INVALID` 400, `CONNECT_REQUEST_LIMIT_REACHED`
429 (`retryAfterSeconds`), `CONNECT_REGIONAL_UNAVAILABLE` 403,
`CONNECT_LOCATION_INVALID` 400, `CONNECT_TAXONOMY_INVALID` 400,
`CONNECT_NOT_ELIGIBLE` 403, `CONNECT_UNIT_FORBIDDEN` 403,
`IDEMPOTENCY_MISMATCH` 409.

## 8. Notifications

`ConnectRequestWorker` (maintenance process) per tick: expire → drain the
outbox → purge storage tombstones. Each notice goes to the unit's owner and
members with `connect.request.read` (or `*`) and an active unit membership
(max 50): in-app notification `CONNECT_REQUEST_RECEIVED` /
`CONNECT_REQUEST_CANCELLED` plus transactional push (`connectKind`,
`connectOpportunityId`, `deepLink`).

Direct navigation (CN-03 closing):

- The in-app payload carries a resource reference: `entityType:
  "connect-opportunity"`, `entityId: <recipientId>`. The web Entity Registry
  resolves it to `/connect?oportunidade=<id>`. The app resolves it to the
  owner area route `…/area-proprietario/connect/oportunidades/<id>`.
- The push `deepLink` is `/field/connect/opportunities/<id>`, inside the
  `/field/` vocabulary that the push validation accepts. The app maps it
  only for a UUID; anything else falls back to the notice inbox.
- The link carries an id only. The screen reads the detail from the
  authenticated API, which refuses another organization, a revoked
  permission or (on mobile) a user outside the `connect` management area.
  Push taps for another user or tenant are already discarded by
  `PushTap.matches`.
- Payload and push body never contain the consumer's description, address
  or contact.
One notice per person; failures are logged per person and retried by the
outbox.

## 9. Security

- RLS by `app.party_id` (consumer) and organization + unit
  (`app_connect_request_visible_to_tenant`) — proven by e2e with the runtime
  pool, including cross-party and cross-tenant reads returning nothing.
- Cross-zone writes only through `SECURITY DEFINER` functions owned by
  `orbit_connect_definer` (`NOLOGIN NOBYPASSRLS`), `EXECUTE` revoked from
  PUBLIC; runtime grants via `runtimeDefinerFunctions` (10 functions;
  `close_recipients` is definer-only).
- RBAC: new permissions `connect.request.read` and `connect.request.respond`
  (group `connect`, granted to ADMINISTRATOR); listed in
  `plan-route-permissions`.
- Every transition is audited as an event with actor kind and idempotency key.
- Flags are server-side; the mobile app reads them from `/connect/config`.

## 10. Flags and operations

| Variable | Default | Effect |
|---|---|---|
| `CONNECT_REQUESTS_ENABLED` | `false` | request controllers and Pedidos tab; requires `CONNECT_PUBLIC_ENABLED`, `CONNECT_PROFILES_ENABLED` and `PARTY_IDENTITY_ENABLED` (`features.requests`) |
| `CONNECT_REGIONAL_REQUESTS_ENABLED` | `false` | regional submission; **keep off until CN-07** (`features.regionalRequests`) |
| `CONNECT_REQUEST_WORKER_ENABLED` | `true` (when requests are on) | worker on the maintenance process |
| `CONNECT_REQUEST_INTERVAL_MS` | `30000` | worker interval |

Rollback: turn `CONNECT_REQUESTS_ENABLED` off — endpoints, the profile action
and the Pedidos tab disappear; stored requests and history stay. The migration
is additive and depends on CN-01/CN-02; deploying it still requires B-17.

## 11. Differences from the CN-00 proposals

| Proposal | CN-03 | Reason |
|---|---|---|
| "Quote requests" with multiple quotations | Direct requests with acknowledge/decline only | Brief: quotes and chat are out of scope |
| Regional matching on submit | Regional model and contract only, submission blocked by flag | CN-07 |
| Address levels revealed progressively | Locality text + ~1.1 km cell; exact point never leaves the consumer zone | No address-sharing step exists yet |
| Push deep link to the opportunity | Push without deep link | Mobile deep-link allowlist is `/field/` only |
| Professional inbox under `/connect/oportunidades` | Tab "Oportunidades" in `/connect` | Single professional Connect area |
