# Connect API and event contracts

Status: proposed. **No endpoint in this document exists today.** Observed
conventions that Connect adopts are marked [OBSERVED].

## 1. Conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v1/connect/...` (URI versioning with default `1` [OBSERVED `backend/src/configure-api.ts`]) |
| Envelope | `{ success, data, requestId, timestamp }` / `{ success: false, error: { code, message, status, details } }` [OBSERVED `docs/orbit-contracts-manifest.md`]. `message` is public pt-BR; `code` is the stable authority |
| Read models | Each context ships `*.read-models.ts` + explicit mappers; web syncs via `contracts:sync`, mobile mirrors in `mobile/lib/core/contracts/connect_contracts.dart` [OBSERVED pattern] |
| Auth headers | Party: `Authorization: Bearer <connect access JWT>` (mobile) or BFF cookie → bearer (web). Company: existing internal JWT [OBSERVED]. A party token on an internal route, or the reverse, is `401` |
| Idempotency | Every state-changing `POST` requires `Idempotency-Key` (8–160 chars [OBSERVED limits]). Party routes use `connect_idempotency_records`; company routes use the existing `@Idempotent` interceptor |
| Concurrency | Mutations on versioned aggregates take `expectedVersion` (or `expectedRevision`) in the body |
| Pagination | Cursor based: `?cursor=&limit=` (≤ 50), response `{ items, nextCursor }` |
| Caching | Public GETs: `Cache-Control: public, max-age=60, stale-while-revalidate=300`. All other: `private, no-store` |
| IDs | UUIDv7 in paths. Public profile pages use `slug`. **No ID or slug authorizes anything by itself** |
| Surfaces | Company routes declare `@Surfaces('WEB', 'MOBILE', 'API')` like existing modules [OBSERVED] |
| Flags | Endpoints behind a disabled flag return `404 CONNECT_DISABLED` (public) or `503 CONNECT_WRITES_PAUSED` (writes) |

## 2. Configuration and taxonomy (public)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/connect/config` | none | Flags, min app version, map style URL, limits (max images, audio seconds), legal document versions |
| GET | `/connect/taxonomy` | none | Categories and equipment types with pt-BR labels, taxonomy version |
| GET | `/connect/regions/resolve?cep=` or `?lat=&lng=` | none | Normalized region `{ ibgeCode, city, state, district?, centre }`; rate limited |

`GET /connect/config` response:

```jsonc
{
  "configVersion": 3,
  "features": { "public": true, "guestWrites": true, "requests": true, "messaging": true,
                "audio": false, "quotes": true, "regional": false, "reviews": false },
  "map": { "styleUrlLight": "https://…/light.json", "styleUrlDark": "https://…/dark.json",
           "attribution": "© OpenStreetMap" },
  "limits": { "requestImages": 6, "audioSeconds": 120, "messageChars": 2000 },
  "legal": { "consumerTermsVersion": "2027-01", "privacyVersion": "2027-01" },
  "minAppVersion": { "android": "3.4.0", "ios": "3.4.0" }
}
```

## 3. Identity (party)

Details and sequences in [04](04-guest-session-lifecycle.md).

| Method | Path | Auth | Body → Result |
|---|---|---|---|
| POST | `/connect/sessions/guest` | none + abuse check (attestation token or Turnstile) | `{ client, installationId?, acceptedTermsVersion, attestation }` → `{ partyId, accessToken, accessExpiresAt, refreshToken, refreshExpiresAt }` |
| POST | `/connect/sessions/refresh` | refresh token | `{ refreshToken }` → rotated pair |
| POST | `/connect/sessions/logout` | party | revokes current session |
| GET | `/connect/me` | party | `{ partyId, assurance, verifiedEmail?, displayName?, preferredRegion, preferredCategories, counts }` |
| PATCH | `/connect/me` | party | `{ expectedVersion, displayName?, preferredRegion?, preferredCategories? }` |
| POST | `/connect/me/contact/challenges` | party | `{ email }` → `{ challengeId, expiresAt }` (always 202-shaped, no enumeration) |
| POST | `/connect/me/contact/verify` | party | `{ challengeId, code }` → `{ verifiedEmail }` |
| POST | `/connect/recovery/challenges` | none | `{ email }` → `{ challengeId }` (no enumeration) |
| POST | `/connect/recovery/complete` | none | `{ challengeId, code, client, installationId? }` → new session for the recovered party; other sessions optionally revoked |
| POST | `/connect/accounts/challenges` | party | `{ email, purpose: SIGN_UP \| SIGN_IN }` |
| POST | `/connect/accounts/complete` | party | `{ challengeId, code, resumeToken? }` → upgraded session (`assurance: ACCOUNT`), `{ mergedFromPartyId? }` |
| DELETE | `/connect/me` | party (account: recent re-auth) | LGPD erasure request → `202` |
| PUT | `/connect/me/installations/{deviceInstanceId}` | party | push token registration |
| GET | `/connect/me/notifications` · POST `/connect/me/notifications/{id}/read` | party | Party inbox |
| GET/PUT/DELETE | `/connect/me/saved-providers[/{profileId}]` | party | Saved providers |

## 4. Profiles and discovery

### 4.1 Public

| Method | Path | Purpose |
|---|---|---|
| GET | `/connect/discovery/map?bbox=minLng,minLat,maxLng,maxLat&category=&equipment=&openNow=` | Compact markers `[{ profileId, slug, lat, lng, precision, ratingAvg?, ratingCount, primaryCategory }]` ≤ 200, `truncated` flag |
| GET | `/connect/discovery/search?q=&regionIbge=&lat=&lng=&category=&equipment=&cursor=` | Ranked list cards |
| GET | `/connect/profiles/{slug}` | Publication snapshot: name, headline, description, services, coverage summary (municipality names / radius), availability summary, rating aggregate, recent published reviews (5), public contact options, `acceptsDirect` |
| GET | `/connect/profiles/{slug}/reviews?cursor=` | Published reviews |

Precision rule: `precision = APPROXIMATE` markers are snapped server-side;
clients never receive the exact base of an approximate profile.

### 4.2 Company (internal user)

Permissions [PROPOSED]: `connect.profile.read`, `connect.profile.manage`.
Commercial capability: `CONNECT_MARKETPLACE`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/connect/company/profiles` | Profiles of the business units the member can see |
| POST | `/connect/company/profiles` | Create draft for a business unit `{ businessUnitId }` (prefilled from `BusinessUnit`) |
| PATCH | `/connect/company/profiles/{id}` | Edit draft fields, `expectedVersion` |
| PUT | `/connect/company/profiles/{id}/services` | Replace service list (validates catalog references belong to the org) |
| PUT | `/connect/company/profiles/{id}/coverage` | Replace coverage areas |
| POST | `/connect/company/profiles/{id}/publish` · `/pause` · `/resume` | State transitions (01 §7.1); `publish` returns `{ publicationId, sequence, checklist }` |
| GET | `/connect/company/profiles/{id}/preview` | Exactly what the public endpoint would return |

## 5. Requests

### 5.1 Party

| Method | Path | Body / notes |
|---|---|---|
| POST | `/connect/media/uploads` | `{ scope: REQUEST \| THREAD, mimeType, sizeBytes, sha256 }` → `{ mediaId, uploadUrl, headers, expiresAt }`. Upload goes through the API's bounded upload path (no direct presigned PUT, consistent with PR-09 [OBSERVED]) |
| POST | `/connect/requests` | see below |
| GET | `/connect/requests?status=` | Party's requests, newest first |
| GET | `/connect/requests/{id}` | Request + recipients summary (company name, recipient status, latest quote summary) |
| PATCH | `/connect/requests/{id}` | Revise details while no quote exists |
| POST | `/connect/requests/{id}/cancel` | `{ expectedVersion, reason }` |

```jsonc
// POST /connect/requests  (Idempotency-Key required)
{
  "mode": "DIRECT",                       // or "REGIONAL"
  "targetProfileId": "0193…",             // DIRECT only
  "categoryCode": "PREVENTIVE_MAINTENANCE",
  "equipmentType": "SPLIT_WALL",
  "equipmentCount": 3,
  "title": "Manutenção preventiva",
  "description": "Três splits de 12.000 BTUs…",
  "propertyType": "RESIDENTIAL",
  "urgency": "NORMAL",
  "desiredWindow": { "earliest": "2027-01-27", "latest": "2027-01-31", "period": "MORNING" },
  "site": { "postalCode": "05415-000", "street": "…", "number": "…", "complement": "…",
            "district": "Pinheiros", "city": "São Paulo", "state": "SP", "accessNotes": "…",
            "lat": -23.56, "lng": -46.68 },
  "contact": { "name": "…", "phone": "+55…", "shareFirstName": true },
  "mediaIds": ["0193…"],
  "acceptedTermsVersion": "2027-01"
}
// 201 → { id, code, status: "OPEN", recipients: [{ id, profile: { slug, name }, status, responseDueAt }] }
```

### 5.2 Company

Permissions [PROPOSED]: `connect.opportunities.read`,
`connect.opportunities.respond`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/connect/company/opportunities?status=&businessUnitId=&cursor=` | Inbox: recipient rows for the member's units, with L0/L1 request projection |
| GET | `/connect/company/opportunities/{recipientId}` | Detail; first read marks `VIEWED` |
| POST | `/connect/company/opportunities/{recipientId}/decline` | `{ reason: OUT_OF_AREA \| NO_CAPACITY \| NOT_OUR_SERVICE \| OTHER, note? }` |

## 6. Quotes and negotiation

### 6.1 Company

Permissions [PROPOSED]: `connect.quotes.manage` (draft), `connect.quotes.submit`
(send to consumer). Owners hold both.

| Method | Path | Purpose |
|---|---|---|
| POST | `/connect/company/opportunities/{recipientId}/quote` | Create draft `{ kind }` |
| PUT | `/connect/company/quotes/{id}/draft` | Replace draft content (items, terms, message) |
| POST | `/connect/company/quotes/{id}/validate` | Deterministic validation (§9.4) → `{ valid, findings[] }`; no side effects |
| POST | `/connect/company/quotes/{id}/submit` | `{ expectedRevision }` → new revision; runs validation, fails with `422 CONNECT_QUOTE_INVALID` + findings |
| POST | `/connect/company/quotes/{id}/withdraw` | `{ expectedRevision, reason }` |
| POST | `/connect/company/counteroffers/{id}/decline` | `{ note }` |
| GET/PUT | `/connect/company/pricing-policy` | Versioned pricing policy (§9.1) |

### 6.2 Party

| Method | Path | Purpose |
|---|---|---|
| GET | `/connect/requests/{id}/quotes` | Latest revision per company; side-by-side comparison model |
| GET | `/connect/quotes/{id}/revisions/{n}` | Full revision |
| POST | `/connect/quotes/{id}/counteroffers` | `{ revision, proposedTotal?, proposedDates?, comment }` |
| POST | `/connect/quotes/{id}/decline` | `{ revision, reason? }` |
| POST | `/connect/quotes/{id}/accept` | `{ revision, expectedRequestVersion, acceptedTermsVersion }` — requires `assurance = ACCOUNT` |

Comparison payload never includes other companies' names in a quote object; the
consumer list is assembled per recipient and only for the owning party.

## 7. Messaging

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/connect/threads/{id}/messages?afterSeq=&limit=` | party | Poll; `ETag` = last seq; `304` when unchanged |
| POST | `/connect/threads/{id}/messages` | party | `{ clientMessageId, kind, body?, mediaId? }` |
| POST | `/connect/threads/{id}/read` | party | `{ seq }` |
| GET/POST | `/connect/company/threads/{id}/messages[...]` | member, `connect.messages.reply` | Same shape |
| POST | `/connect/reports` | party or member | `{ targetKind, targetId, reason, details }` |

Poll cadence: 5 s while a thread is on screen and the app is foregrounded,
backing off to 30 s after 2 minutes without new messages; push nudges trigger
an immediate poll.

## 8. Engagements, conversion, reviews

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/connect/engagements/{id}` | party | Status, company contact, accepted snapshot, ERP progress projection (scheduled date, technician first name, completion) |
| POST | `/connect/engagements/{id}/cancel` | party | `{ expectedVersion, reason }`; allowed until the ERP operation starts |
| GET | `/connect/company/engagements?status=` | member | Engaged work |
| GET | `/connect/company/engagements/{id}` | member | Includes L2 site and contact |
| GET | `/connect/company/engagements/{id}/conversion-preview` | member, `connect.engagements.convert` | Suggested customer matches **within the member's own tenant** (normalized email, phone, document), proposed ERP quote and operation |
| POST | `/connect/company/engagements/{id}/convert` | same + `customers.create` or `customers.update`, `quotes.manage`, `operations.create` [OBSERVED permission names] | `{ customer: { mode: CREATE \| LINK, customerId? }, createOperation: bool, schedule? }` → `{ customerId, erpQuoteId?, operationId? }` |
| POST | `/connect/company/engagements/{id}/cancel` | member | `{ expectedVersion, reason }` |
| POST | `/connect/engagements/{id}/review` | party, account | `{ rating, aspects, comment }` |
| POST | `/connect/company/reviews/{id}/reply` | member, `connect.reviews.reply` | `{ body }` |

Conversion runs in one RLS transaction in the company's tenant context and
calls existing services in order: customer create/link → customer address →
ERP `Quote` (status `APPROVED`, items copied from the accepted revision,
`metadata.connect = { engagementId, revision }`) → optional `Operation` via the
existing convert path. ERP permission checks apply unchanged.

## 9. Commercial automation contracts (prepared, not executed)

No agent runs in this cycle. These schemas exist so that humans use the same
guardrails now and a future agent can only produce **drafts** that pass the
same deterministic validator.

### 9.1 `connect.pricing-policy.v1` (per business unit, versioned)

```jsonc
{
  "schema": "connect.pricing-policy.v1",
  "policyVersion": 7,
  "businessUnitId": "…",
  "currency": "BRL",
  "items": [
    { "catalogProductId": "…", "categoryCode": "PREVENTIVE_MAINTENANCE",
      "equipmentTypes": ["SPLIT_WALL"], "unit": "UN",
      "listPrice": "180.00", "floorPrice": "150.00", "maxQuantity": 20 }
  ],
  "fees": { "inspection": { "amount": "90.00", "creditable": true },
            "travel": { "freeRadiusKm": 15, "perKm": "2.50", "max": "120.00" } },
  "discounts": { "maxPercentWithoutApproval": 10, "maxPercentWithApproval": 20,
                 "approverPermission": "connect.quotes.approve_discount" },
  "minMarginPercent": 25,           // uses Product.costPrice when present
  "validityDays": { "default": 7, "max": 30 },
  "customItems": { "allowed": true, "requiresApproval": true },
  "updatedBy": "…", "updatedAt": "…"
}
```

### 9.2 `connect.quote-draft.v1`

```jsonc
{
  "schema": "connect.quote-draft.v1",
  "draftId": "…", "quoteId": "…", "source": "HUMAN",   // future: "AGENT"
  "agent": null,                     // future: { id, model, promptHash, runId }
  "policyVersion": 7, "taxonomyVersion": 2, "requestVersion": 4,
  "kind": "FIXED_PRICE",
  "items": [{ "catalogProductId": "…", "description": "…", "quantity": "3",
              "unitPrice": "180.00", "discount": "0.00" }],
  "terms": { "warrantyDays": 90, "validUntil": "2027-02-03",
             "availabilityOptions": ["2027-01-28T09:00-03:00"] },
  "message": "…",
  "evidence": [{ "field": "items[0].unitPrice", "source": "policy.items[0].listPrice" }]
}
```

### 9.3 Approval policy

| Condition | Who may submit |
|---|---|
| Valid, no findings | Member with `connect.quotes.submit` |
| Discount above `maxPercentWithoutApproval` or custom item or margin warning | Member with `connect.quotes.approve_discount` |
| `source = AGENT` (future) | Always requires a human with `connect.quotes.submit`; auto-submit is **not** offered in this cycle and requires a separate decision |

### 9.4 Deterministic validator `connect.quote-validation.v1`

Pure function of `(draft, policy snapshot, request snapshot, catalog
snapshot, clock)`; same inputs give the same findings. Findings carry
`{ code, severity: ERROR | REQUIRES_APPROVAL | WARNING, path }`.

| Code | Severity | Rule |
|---|---|---|
| `ITEM_NOT_IN_CATALOG` | ERROR | `catalogProductId` must belong to the org and be `ACTIVE` |
| `CUSTOM_ITEM` | REQUIRES_APPROVAL | Item without catalog reference |
| `PRICE_BELOW_FLOOR` | ERROR | `unitPrice < floorPrice` |
| `DISCOUNT_ABOVE_LIMIT` | REQUIRES_APPROVAL / ERROR | Between the two thresholds / above the max |
| `MARGIN_BELOW_MIN` | REQUIRES_APPROVAL | Uses `costPrice` when known |
| `TOTAL_MISMATCH` | ERROR | Server recomputation differs from sent totals |
| `VALIDITY_OUT_OF_RANGE` | ERROR | `validUntil` beyond policy max or in the past |
| `SCOPE_MISMATCH` | WARNING | Category/equipment differ from the request |
| `STALE_REQUEST` | ERROR | `requestVersion` older than current |
| `RANGE_INVALID` | ERROR | `ESTIMATE` with `min > max` or missing bounds |
| `UNSUPPORTED_FIELD` | ERROR | Any value not traceable to policy, catalog, request or explicit human input |

Audit: each submit stores `validation` on the revision, `policyVersion`, and
`draftId`; drafts are kept for 1 year. A future agent submission uses the same
`submit` endpoint with the draft ID and is idempotent on `(draftId)`.

## 10. Error codes [PROPOSED]

| Code | HTTP | Meaning |
|---|---|---|
| `CONNECT_DISABLED` | 404 | Feature flag off |
| `CONNECT_WRITES_PAUSED` | 503 | Write flag off |
| `CONNECT_SESSION_INVALID` | 401 | Missing, expired or revoked party session |
| `CONNECT_SESSION_REUSED` | 401 | Rotated refresh token reused; session family revoked |
| `CONNECT_ACCOUNT_REQUIRED` | 401 | Operation needs account assurance; `details.resumeToken` |
| `CONNECT_CONTACT_VERIFICATION_REQUIRED` | 403 | e.g. regional request without verified contact |
| `CONNECT_CHALLENGE_INVALID` | 400 | Wrong, expired or exhausted code (uniform) |
| `CONNECT_PARTY_RESTRICTED` | 403 | Abuse restriction |
| `CONNECT_RATE_LIMITED` | 429 | Includes `Retry-After` |
| `CONNECT_PROFILE_NOT_FOUND` | 404 | Unknown or not discoverable (indistinguishable) |
| `CONNECT_PROFILE_INCOMPLETE` | 422 | Publish checklist failed; `details[]` |
| `CONNECT_PROVIDER_INELIGIBLE` | 409 | Provider cannot receive/accept now |
| `CONNECT_REQUEST_NOT_FOUND` | 404 | Also returned for requests of other parties |
| `CONNECT_REQUEST_STATE_INVALID` | 409 | Transition not allowed |
| `CONNECT_REQUEST_ALREADY_AWARDED` | 409 | Lost the acceptance race |
| `CONNECT_QUOTE_INVALID` | 422 | Validator errors in `details[]` |
| `CONNECT_QUOTE_REVISION_STALE` | 409 | Revision changed |
| `CONNECT_COUNTEROFFER_OPEN` | 409 | One counteroffer already open |
| `CONNECT_MEDIA_REJECTED` | 422 | Type, size, duration or signature check failed |
| `CONNECT_CONVERSION_CONFLICT` | 409 | Engagement already converted with a different payload |
| `IDEMPOTENCY_KEY_REUSED` | 409 | Same semantics as the existing interceptor [OBSERVED] |

## 11. Events (outbox `connect_events`, payload version 1)

Events carry IDs and minimal state; consumers re-read with their own
authorization. No PII in payloads.

| Event | Emitted when | Consumers |
|---|---|---|
| `connect.party.upgraded.v1` | Guest → account or merge | Notifications, analytics |
| `connect.profile.published.v1` / `.paused.v1` / `.suspended.v1` | Profile transitions | Discovery index, withdrawal job |
| `connect.request.submitted.v1` | Submit | Distribution worker |
| `connect.request.wave_dispatched.v1` | Wave created | Company notifications |
| `connect.recipient.declined.v1` / `.expired.v1` / `.withdrawn.v1` | Recipient transitions | Wave 2 evaluator, party notifications |
| `connect.quote.submitted.v1` / `.revised.v1` / `.withdrawn.v1` | Quote revisions | Party notifications, thread system message |
| `connect.counteroffer.created.v1` / `.answered.v1` | Negotiation | Company / party notifications |
| `connect.engagement.confirmed.v1` | Accept | Company notification (high priority), not-selected notifications |
| `connect.engagement.converted.v1` | Conversion | Party notification |
| `connect.engagement.progressed.v1` | ERP projection changed | Party notification |
| `connect.engagement.cancelled.v1` | Cancel | Both sides |
| `connect.message.created.v1` | Message | Push nudge to the other side |
| `connect.review.published.v1` | Review published | Aggregate recompute, company notification |
| `connect.report.created.v1` | Report | Moderation queue |

Envelope:

```jsonc
{ "id": "…", "type": "connect.quote.submitted.v1", "payloadVersion": 1,
  "occurredAt": "…", "correlationId": "…",
  "partyId": "…", "organizationId": "…",
  "payload": { "quoteId": "…", "revision": 2, "requestId": "…" } }
```

Company-side notifications are materialized into the existing
`notifications` table (`type` prefix `CONNECT_`, `dedupe_key =
event id`) so they reach the existing inbox and push delivery [OBSERVED].
Party-side notifications go to `connect_party_notifications` and
`connect_party_installations`. Email goes through the existing SES outbox only
to verified addresses.

Push payloads follow ADR-004 [OBSERVED]: neutral title, IDs only, the client
re-reads the API; push never authorizes.
