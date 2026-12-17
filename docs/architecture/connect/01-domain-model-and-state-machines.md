# Connect domain model and state machines

Status: proposed. Every table here is **[PROPOSED]**. Conventions follow the
existing schema [OBSERVED]: UUIDv7 primary keys, `snake_case` table and column
names via `@map`, `timestamptz(3)`, status as `varchar` validated by code
literals, `version int` for optimistic concurrency, money as `decimal(14,2)` in
BRL.

## 1. Entity map

```mermaid
erDiagram
  connect_parties ||--o{ connect_sessions : authenticates
  connect_parties ||--o| connect_accounts : "upgrades to"
  connect_parties ||--o{ connect_saved_providers : saves
  connect_parties ||--o{ connect_requests : owns
  connect_requests ||--|| connect_request_sites : "has site"
  connect_requests ||--o{ connect_request_recipients : "fans out to"
  connect_request_recipients ||--o{ connect_quotes : "answered by"
  connect_quotes ||--|{ connect_quote_revisions : "versioned as"
  connect_quote_revisions ||--o{ connect_counteroffers : "countered by"
  connect_request_recipients ||--|| connect_threads : "talks in"
  connect_threads ||--o{ connect_messages : contains
  connect_messages ||--o{ connect_media : attaches
  connect_requests ||--o| connect_engagements : "awarded as"
  connect_engagements ||--o| connect_reviews : "reviewed by"
  organizations ||--o{ connect_business_profiles : publishes
  connect_business_profiles ||--o{ connect_profile_services : offers
  connect_business_profiles ||--o{ connect_coverage_areas : covers
  connect_business_profiles ||--o{ connect_profile_publications : "snapshots as"
```

## 2. Identity (party zone)

| Table | Key columns | Invariants |
|---|---|---|
| `connect_parties` | `id`, `status` (`ACTIVE`, `MERGED`, `RESTRICTED`, `ERASED`), `assurance` (`GUEST`, `ACCOUNT`), `account_id?`, `merged_into_party_id?`, `display_name?`, `verified_email?`, `email_verified_at?`, `preferred_region` (JSON: city IBGE code, label, approximate centre), `preferred_categories text[]`, `last_active_at`, `expires_at?`, `version` | `assurance = ACCOUNT ⇔ account_id IS NOT NULL`; `MERGED ⇒ merged_into_party_id IS NOT NULL`; a merged party has no live session |
| `connect_sessions` | `id`, `party_id`, `assurance`, `refresh_token_hash char(64) unique`, `previous_refresh_token_hash unique?`, `rotation_grace_until?`, `family_id`, `client` (`MOBILE`, `WEB`), `installation_id?`, `user_agent`, `ip inet`, `idle_expires_at`, `absolute_expires_at`, `revoked_at?`, `revoke_reason?` | Mirrors observed `sessions` rotation fields; reuse of a rotated token outside grace revokes the whole `family_id` |
| `connect_accounts` | `id`, `email`, `normalized_email unique`, `email_verified_at`, `password_hash?` (Argon2, optional), `status`, `failed_attempts`, `locked_until?`, `created_at` | One account ↔ at most one live party |
| `connect_contact_challenges` | `id`, `party_id?`, `purpose` (`VERIFY_CONTACT`, `RECOVER`, `SIGN_IN`, `SIGN_UP`), `channel` (`EMAIL`), `destination_hash`, `code_hash`, `attempts`, `expires_at`, `consumed_at?` | Code: 6 digits, 10 min, 5 attempts, single use |
| `connect_party_merges` | `id`, `source_party_id`, `target_party_id`, `idempotency_key unique`, `summary jsonb`, `created_at` | Immutable; one merge per source |
| `connect_saved_providers` | `party_id`, `profile_id`, `created_at` | PK (`party_id`, `profile_id`) |
| `connect_party_installations` | `id`, `party_id`, `device_instance_id`, `platform`, `push_token_hash`, `push_token`, `enabled`, `revoked_at?` | Unique (`device_instance_id`) among active rows; rebinding to a new party revokes the old binding (same rule as `app_register_mobile_installation` [OBSERVED]) |
| `connect_party_notifications` | `id`, `party_id`, `type`, `dedupe_key unique per party`, `title`, `body`, `payload jsonb`, `read_at?`, `expires_at` | Payload contains IDs only; clients re-read the API |
| `connect_idempotency_records` | `scope_hash pk`, `party_id`, `route`, `payload_hash`, `response_ciphertext`, `expires_at` | Same semantics as observed HTTP idempotency (409 on key reuse with a different body) |

## 3. Business profiles (tenant + public zones)

| Table | Key columns | Invariants |
|---|---|---|
| `connect_business_profiles` | `id`, `organization_id`, `business_unit_id unique`, `slug unique` (global), `status` (§7.1), `display_name`, `headline`, `description`, `logo_file_id?` (`storage_files`), `cover_file_id?`, `public_phone?`, `public_whatsapp?`, `website?`, `base_lat`, `base_lng`, `base_precision` (`EXACT`, `APPROXIMATE`), `base_location geography(Point,4326)?` (PostGIS only), `service_mode` (`ON_SITE`, `STOREFRONT`, `BOTH`), `accepts_direct bool`, `accepts_regional bool`, `max_open_opportunities int`, `response_target_hours int`, `availability jsonb` (weekdays, lead time days, typical windows), `discoverable bool` (denormalized), `version` | One profile per business unit; slug immutable after first publication (redirect table not needed in this cycle) |
| `connect_profile_services` | `id`, `profile_id`, `organization_id`, `category_code` (taxonomy §4), `equipment_types text[]`, `catalog_product_id?` (`products`, kind `SERVICE`), `public_name`, `price_display` (`HIDDEN`, `FROM`, `RANGE`), `price_from?`, `price_to?`, `inspection_fee?`, `active` | `price_display = HIDDEN` is the default; displayed prices are indicative, never binding |
| `connect_coverage_areas` | `id`, `profile_id`, `organization_id`, `kind` (`RADIUS`, `MUNICIPALITY`), `radius_km?` (≤ 150), `ibge_municipality_code?`, `bbox_min_lat/lng`, `bbox_max_lat/lng` | Bounding box precomputed for both kinds; at least one area to publish |
| `connect_profile_publications` | `id`, `profile_id`, `organization_id`, `sequence`, `snapshot jsonb` (public fields only), `state` (`LIVE`, `SUPERSEDED`, `WITHDRAWN`), `published_by`, `published_at` | Exactly one `LIVE` per profile (partial unique index). Public reads use only this table |

## 4. Service taxonomy (code)

Kept in code, versioned like `PlanCapability` [OBSERVED pattern], exposed by
`GET /connect/taxonomy`:

- Categories: `INSTALLATION`, `PREVENTIVE_MAINTENANCE`, `CORRECTIVE_REPAIR`,
  `CLEANING_SANITIZATION`, `PMOC`, `INSPECTION_DIAGNOSIS`, `REFRIGERATION`,
  `DUCTWORK_VENTILATION`, `UNINSTALL_RELOCATION`.
- Equipment types: `SPLIT_WALL`, `SPLIT_CASSETTE`, `SPLIT_FLOOR_CEILING`,
  `MULTI_SPLIT`, `VRF`, `WINDOW`, `PORTABLE`, `CHILLER`, `FAN_COIL`,
  `COLD_ROOM`, `COMMERCIAL_REFRIGERATION`, `OTHER`.

Toolkit may own a richer equipment knowledge model; aligning the equipment
vocabulary is decision T-04 in [07](07-shared-integration-decisions-and-blockers.md).

## 5. Requests, quotes and engagements (party + shared zones)

| Table | Zone | Key columns | Invariants |
|---|---|---|---|
| `connect_requests` | party | `id`, `party_id`, `code` (`CN-YYYY-NNNNNN`), `mode` (`DIRECT`, `REGIONAL`), `status` (§7.2), `category_code`, `equipment_type`, `equipment_count`, `title`, `description`, `desired_window` (JSON: earliest, latest, period), `urgency` (`NORMAL`, `SOON`, `URGENT`), `property_type` (`RESIDENTIAL`, `COMMERCIAL`), `approx_lat`, `approx_lng`, `approx_label` (district, city), `city_ibge_code`, `quote_deadline_at`, `expires_at`, `awarded_engagement_id?`, `create_idempotency_key`, `create_payload_hash`, `version` | Unique (`party_id`, `create_idempotency_key`); `DIRECT ⇒ exactly one recipient` |
| `connect_request_sites` | party | `request_id pk`, `party_id`, encrypted `address_ciphertext` (street, number, complement, district, city, state, postal code, access notes), encrypted `contact_ciphertext` (name, phone, email) | Never readable by a company before engagement (§8) |
| `connect_request_attachments` | party | `request_id`, `media_id`, `position` | ≤ 6 images per request |
| `connect_request_recipients` | shared | `id`, `request_id`, `party_id`, `organization_id`, `business_unit_id`, `profile_id`, `wave` (1, 2), `rank_score`, `rank_explanation jsonb`, `status` (§7.3), `response_due_at`, `viewed_at?`, `declined_reason?`, `withdrawn_reason?`, `version` | Unique (`request_id`, `organization_id`); ≤ 5 per request |
| `connect_quotes` | shared | `id`, `recipient_id unique`, `request_id`, `party_id`, `organization_id`, `business_unit_id`, `kind` (`FIXED_PRICE`, `ESTIMATE`, `INSPECTION`), `status` (§7.4), `current_revision`, `valid_until`, `version` | One quote per recipient; immutable `kind` once submitted |
| `connect_quote_revisions` | shared | `quote_id`, `revision` (1…), `organization_id`, `party_id`, `total`, `total_min?`, `total_max?`, `inspection_fee?`, `inspection_fee_credited bool`, `items jsonb`, `terms` (JSON: warranty days, included, excluded, payment terms text, availability date options), `message`, `validation` (JSON result of §6 in 02), `submitted_by_user_id`, `submitted_at`, `source` (`HUMAN`, `AGENT_DRAFT_APPROVED`), `draft_id?` | Insert-only; PK (`quote_id`, `revision`) |
| `connect_counteroffers` | shared | `id`, `quote_id`, `revision`, `party_id`, `organization_id`, `proposed_total?`, `proposed_dates jsonb?`, `comment`, `status` (`OPEN`, `ANSWERED_WITH_REVISION`, `DECLINED`, `LAPSED`), `answered_revision?` | At most one `OPEN` per quote |
| `connect_engagements` | shared | `id`, `request_id unique`, `quote_id unique`, `accepted_revision`, `party_id`, `account_id`, `organization_id`, `business_unit_id`, `status` (§7.5), `accepted_snapshot jsonb`, `accepted_at`, `accept_idempotency_key`, `customer_id?`, `erp_quote_id?`, `operation_id?`, `converted_at?`, `conversion_idempotency_key?`, `cancelled_by?`, `cancel_reason?`, `completed_at?`, `version` | One live engagement per request (partial unique index on `request_id` where `status <> 'CANCELLED'`) |

Line item shape inside `items`: `{ position, catalogProductId?, description,
unit, quantity, unitPrice, discount, total, policyRef? }`. Totals are
recomputed and validated server-side; client-sent totals are only compared.

## 6. Messaging and reputation (shared zone)

| Table | Key columns | Invariants |
|---|---|---|
| `connect_threads` | `id`, `recipient_id unique`, `request_id`, `party_id`, `organization_id`, `state` (§7.6), `last_message_at`, `party_last_read_seq`, `org_last_read_seq` | One thread per recipient |
| `connect_messages` | `id`, `thread_id`, `seq` (per-thread monotonic), `author_kind` (`PARTY`, `MEMBER`, `SYSTEM`), `author_user_id?`, `kind` (`TEXT`, `IMAGE`, `AUDIO`, `QUOTE_EVENT`, `COUNTEROFFER_EVENT`), `body?` (≤ 2 000 chars), `media_id?`, `client_message_id`, `created_at`, `hidden_at?` | Unique (`thread_id`, `seq`), unique (`thread_id`, `author_kind`, `client_message_id`) for idempotent sends |
| `connect_media` | `id`, `owner_kind` (`PARTY`, `ORGANIZATION`), `party_id?`, `organization_id?`, `scope` (`REQUEST`, `THREAD`), `scope_id`, `bucket`, `object_key`, `mime_type`, `size_bytes`, `sha256`, `duration_ms?`, `status` (`PENDING`, `READY`, `REJECTED`, `DELETED`) | Images: JPEG/PNG/HEIC/WebP in, WebP out, ≤ 10 MB (reuse observed limits); audio: AAC/M4A or Opus, ≤ 120 s, ≤ 3 MB |
| `connect_reviews` | `id`, `engagement_id unique`, `party_id`, `organization_id`, `profile_id`, `rating` (1–5), `aspects jsonb` (punctuality, quality, communication), `comment ≤ 1 000`, `status` (§7.7), `submitted_at`, `published_at?`, `company_reply?`, `company_replied_at?` | Only for `COMPLETED` engagements, within 30 days |
| `connect_reports` | `id`, `reporter_kind`, `reporter_party_id?`, `reporter_user_id?`, `target_kind` (`PROFILE`, `REVIEW`, `MESSAGE`, `REQUEST`, `MEDIA`), `target_id`, `reason`, `details`, `status` (`OPEN`, `ACTIONED`, `DISMISSED`), `resolution?`, `resolved_by?` | Moderation actions are also written to `audit_logs` [OBSERVED] |
| `connect_events` | `id`, `type`, `payload_version`, `payload jsonb`, `party_id?`, `organization_id?`, `correlation_id`, `status`, `attempts`, `available_at`, `lease_id?`, `locked_at?` | Outbox written in the same transaction as the state change |

## 7. State machines

Notation: every transition is a command with an idempotency key; guards run
inside the transaction that writes; `version` must match.

### 7.1 Business profile

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> LIVE: publish (complete + entitled)
  LIVE --> LIVE: republish (new publication)
  LIVE --> PAUSED: pause (company)
  PAUSED --> LIVE: resume (re-validated)
  LIVE --> SUSPENDED: moderate
  PAUSED --> SUSPENDED: moderate
  SUSPENDED --> PAUSED: reinstate (moderator)
  DRAFT --> ARCHIVED: archive
  PAUSED --> ARCHIVED: archive
```

Publish guard: org `ACTIVE`, `CONNECT_MARKETPLACE` entitled, ≥ 1 active
service, ≥ 1 coverage area, legal terms for providers accepted (B-06), display
name and logo present. Discoverable ⇔ `LIVE` ∧ entitled ∧ org `ACTIVE` ∧ not
suspended (re-checked live, D-13).

### 7.2 Request

```mermaid
stateDiagram-v2
  [*] --> OPEN: submit
  OPEN --> OPEN: wave 2 / revise details
  OPEN --> AWARDED: accept quote (account)
  OPEN --> CANCELLED: cancel (party)
  OPEN --> EXPIRED: deadline passed, nothing accepted
  OPEN --> UNSERVED: no eligible or responsive provider
  AWARDED --> FULFILLED: engagement COMPLETED
  AWARDED --> CANCELLED: engagement CANCELLED
  FULFILLED --> [*]
```

| Transition | Actor | Guard | Effects |
|---|---|---|---|
| submit | party | flags on; per-party limits (03 §6); `REGIONAL` requires verified contact; `DIRECT` requires target profile discoverable and `accepts_direct` | Insert request, site, recipients; outbox `connect.request.submitted.v1` |
| revise details | party | `OPEN`, no quote submitted yet by any recipient | New `version`; recipients notified |
| accept quote | party, assurance `ACCOUNT` | see §7.4 accept | `AWARDED`; all other recipients `NOT_SELECTED`; other quotes `VOID` |
| cancel | party | `OPEN`, or `AWARDED` while engagement `CONFIRMED` | Recipients `CANCELLED`; quotes `VOID`; threads `READ_ONLY` |
| expire | system | `now ≥ expires_at` (default 14 days after submit) | Same effects as cancel with reason `EXPIRED` |
| unserved | system | regional: both waves produced zero quotes; direct: recipient declined/expired | Consumer offered "Pedir a outras empresas" (creates a new request prefilled) |

### 7.3 Recipient (per company)

```mermaid
stateDiagram-v2
  [*] --> DELIVERED
  DELIVERED --> VIEWED: open
  DELIVERED --> QUOTED: submit quote
  VIEWED --> QUOTED: submit quote
  DELIVERED --> DECLINED: decline
  VIEWED --> DECLINED: decline
  DELIVERED --> EXPIRED: response_due_at passed
  VIEWED --> EXPIRED: response_due_at passed
  DELIVERED --> WITHDRAWN: provider ineligible
  VIEWED --> WITHDRAWN: provider ineligible
  QUOTED --> SELECTED: consumer accepts this quote
  QUOTED --> NOT_SELECTED: another quote accepted
  DELIVERED --> CANCELLED: request cancelled/expired
  VIEWED --> CANCELLED: request cancelled/expired
  QUOTED --> CANCELLED: request cancelled/expired
```

`response_due_at` default: 48 h for `NORMAL`, 12 h for `URGENT`, never past
the request's `quote_deadline_at`.

### 7.4 Quote

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> SUBMITTED: submit rev 1
  SUBMITTED --> NEGOTIATING: counteroffer
  NEGOTIATING --> SUBMITTED: submit rev n+1
  NEGOTIATING --> SUBMITTED: decline counteroffer
  SUBMITTED --> SUBMITTED: revise (rev n+1)
  SUBMITTED --> ACCEPTED: accept rev n
  NEGOTIATING --> ACCEPTED: accept current rev
  SUBMITTED --> DECLINED: consumer declines
  SUBMITTED --> WITHDRAWN: company withdraws
  NEGOTIATING --> WITHDRAWN: company withdraws
  SUBMITTED --> EXPIRED: valid_until passed
  SUBMITTED --> VOID: request awarded elsewhere / cancelled
  NEGOTIATING --> VOID: request awarded elsewhere / cancelled
```

Accept (exclusive), in one transaction:

1. Require `assurance = ACCOUNT` (else `401 CONNECT_ACCOUNT_REQUIRED` with a
   resume token, see 04 §7).
2. `SELECT … FOR UPDATE` the request; require `status = OPEN` and
   `version = expectedRequestVersion`.
3. Require quote `status ∈ {SUBMITTED, NEGOTIATING}`, `current_revision =
   acceptedRevision` (else `409 CONNECT_QUOTE_REVISION_STALE`), `valid_until ≥
   today`.
4. Re-check provider eligibility live (D-13) (else `409
   CONNECT_PROVIDER_INELIGIBLE`).
5. Insert engagement (partial unique index enforces exclusivity), set request
   `AWARDED`, quote `ACCEPTED`, recipient `SELECTED`, all others `NOT_SELECTED`
   / `VOID`, other threads `READ_ONLY`, write outbox events.
6. Replays with the same idempotency key return the original engagement.

Revision rule: a new revision supersedes the previous one; the consumer always
compares the latest revision per company. Revisions after `ACCEPTED` are
impossible; changes after acceptance belong to the ERP quote.

Quote kinds:

| Kind | Meaning | Required fields | Acceptance creates |
|---|---|---|---|
| `FIXED_PRICE` | Binding price for the described scope, subject to on-site confirmation that the scope matches | `total`, items, `valid_until`, warranty | Engagement → ERP `Quote` `APPROVED` + optional `Operation` |
| `ESTIMATE` | Non-binding range; final price after visit | `total_min`, `total_max`, assumptions text | Engagement → ERP visit `Operation`; ERP `Quote` issued later by the company |
| `INSPECTION` | Diagnostic visit, fee (possibly zero) and whether it is credited against the job | `inspection_fee`, `inspection_fee_credited`, date options | Engagement → ERP inspection `Operation` |

### 7.5 Engagement

```mermaid
stateDiagram-v2
  [*] --> CONFIRMED: accept
  CONFIRMED --> CONVERTED: company converts to ERP
  CONVERTED --> IN_SERVICE: operation started (projection)
  IN_SERVICE --> COMPLETED: operation completed (projection)
  CONVERTED --> COMPLETED: operation completed (projection)
  CONFIRMED --> CANCELLED: party or company cancels
  CONVERTED --> CANCELLED: party or company cancels before start
```

`IN_SERVICE` and `COMPLETED` are projected from the linked ERP `Operation`
status by a listener on the existing operation history; Connect never writes
ERP status. Cancellation after conversion also requests cancellation of the
ERP operation through the existing `OperationCancellationRequest` flow
[OBSERVED model] rather than deleting it.

### 7.6 Thread

`OPEN` → `READ_ONLY` (request closed for this recipient) → `ARCHIVED` (30 days
after `READ_ONLY`). The engaged company's thread stays `OPEN` until the
engagement is `COMPLETED` + 30 days or `CANCELLED`.

### 7.7 Review

`SUBMITTED` → `PUBLISHED` (automatic after 24 h hold, or immediately when
automated checks pass) → `HIDDEN` (moderation) / `REMOVED` (moderation or
party erasure). Company reply: once, editable for 24 h.

### 7.8 Party

`ACTIVE` (guest) → `ACTIVE` (account, after upgrade) → `MERGED` (absorbed into
another party) · `ACTIVE` → `RESTRICTED` (abuse; writes blocked) · any →
`ERASED` (LGPD deletion: PII removed, shared rows anonymized).

## 8. Address and contact visibility

| Level | Contents | Who sees it | When |
|---|---|---|---|
| L0 | City, state | Any recipient; aggregate analytics | Always |
| L1 | District + approximate point snapped to a ~500 m grid with a per-request deterministic offset | Recipients (`DELIVERED`…`QUOTED`) | Until recipient leaves the active set |
| L2 | Full address, access notes, contact name, phone, email | Engaged company only | From `CONFIRMED` until engagement closes + retention period; copied into ERP `Customer`/`CustomerAddress` on conversion |

Before engagement, the company sees the party as a pseudonym
("Cliente em Pinheiros") plus the party's first name only if the party chose
to share it. Companies that were not selected lose L1 access when they leave
the active set; they keep their own quote, the request title and the outcome.

## 9. Ranking

Ranking runs only over **eligible** profiles: discoverable, service match
(category and equipment type), coverage contains the request point,
`accepts_regional` (for regional), open opportunities below
`max_open_opportunities`, no active moderation restriction, not blocked by
the party.

`score = 0.35·relevance + 0.25·proximity + 0.20·responsiveness + 0.15·reputation + 0.05·completeness`

| Signal | Definition (each normalized to 0–1) |
|---|---|
| relevance | Exact category + equipment match = 1; category only = 0.6 |
| proximity | `1 − min(distance_km / coverage_radius_km, 1)`; municipality coverage uses distance to base |
| responsiveness | Share of the last 90 days' recipients answered before `response_due_at`, with a neutral prior of 0.5 for < 5 samples |
| reputation | Bayesian average rating `(C·m + Σr)/(C + n)` with `m = 4.0`, `C = 5`, scaled to 0–1 |
| completeness | Profile completeness checklist ratio |

Fairness: ties within 0.02 are ordered by `hash(request_id ∥ organization_id)`,
which rotates order between requests without randomness that cannot be
replayed. Wave 1 takes the top 3; wave 2 (after 24 h, or 6 h for `URGENT`, if
fewer than 2 quotes exist) adds up to 2 more. `rank_explanation` stores inputs
for audit. The **map** orders by distance then score; price is never a ranking
input.

## 10. Retention (proposed defaults, pending legal B-06)

| Data | Retention |
|---|---|
| Inactive guest party with no requests | 90 days after last activity, then erased |
| Party with closed requests | Requests 2 years after closure; site L2 data erased 180 days after closure unless converted into ERP (then ERP retention governs) |
| Messages and media | 1 year after thread `ARCHIVED`; audio 180 days |
| Non-selected company view of request | Title, outcome and own quote only, indefinitely while the org exists |
| Reviews | While profile exists; author anonymized on party erasure |
| Sessions, challenges | Purged 30 days after expiry |

## 11. Concurrency and idempotency summary

| Operation | Key | Conflict handling |
|---|---|---|
| Submit request | `Idempotency-Key` per party | Same key + same payload hash → original; different payload → `409 IDEMPOTENCY_KEY_REUSED` |
| Submit / revise quote | key per member + quote | `expectedRevision` mismatch → `409 CONNECT_QUOTE_REVISION_STALE` |
| Counteroffer | key per party | Second `OPEN` counteroffer → `409 CONNECT_COUNTEROFFER_OPEN` |
| Accept | key per party | Exclusive (§7.4); loser → `409 CONNECT_REQUEST_ALREADY_AWARDED` |
| Send message | `client_message_id` | Unique index; replay returns the stored message |
| Convert to ERP | key per engagement | Stored `conversion_idempotency_key`; partial failure rolls back the whole conversion transaction |
| Distribution wave | `(request_id, wave)` unique | Worker re-run is a no-op |
| Merge parties | key per upgrade | 04 §6 |
