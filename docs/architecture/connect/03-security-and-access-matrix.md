# Connect security and cross-tenant access matrix

Status: approved direction (CN-00.A). Party identity controls are normative in
[09](09-shared-party-identity-contract.md); this document covers Connect.

## 1. Security invariants

1. **Identifiers never authorize.** Profile slugs, request IDs, quote IDs,
   thread IDs and media IDs are lookup keys. Every read and write resolves the
   caller's principal from a verified credential, then checks ownership in the
   database under RLS.
2. **One organization per shared row.** Recipient, quote, revision,
   counteroffer, thread, message, engagement and review rows each carry exactly
   one `organization_id` (00 §6). A company can never select a row that names
   another company.
3. **Principals do not cross.** Internal `User`, portal identity and Connect
   party tokens use distinct issuer/audience/`typ` and signing keys. A token of
   one kind is rejected on every route of another kind.
4. **PostgreSQL is authoritative.** Sessions, requests, quotes, messages and
   engagements live in PostgreSQL. Redis holds only rate-limit counters and
   disposable snapshots [OBSERVED hot path design].
5. **Live eligibility.** Provider entitlement, organization status and
   moderation state are evaluated in the database at the moment of
   distribution, quote submission and acceptance (D-13).
6. **Minimal disclosure.** Address levels L0/L1/L2 (01 §8); pseudonymous
   consumer before engagement; uniform `404` for "not yours" and "does not
   exist".
7. **Existing behaviour is untouched when flags are off.** No existing table
   policy, route guard or token is modified, except appending two keys to the
   RLS context (D-04), which default to empty.

## 2. Threat model (STRIDE, condensed)

| Threat | Example | Control |
|---|---|---|
| Spoofing a party | Guessing or replaying a guest credential | 256-bit opaque secret, hash at rest, rotation with reuse detection, short-lived access JWT, optional installation binding (04) |
| Spoofing a company | Consumer token hitting company routes | Separate guards and audiences; company routes require existing JWT + `connect.*` permissions + `CONNECT_MARKETPLACE` |
| Tampering with prices | Client sends totals that differ from items | Server recomputes; `TOTAL_MISMATCH` error; revisions are insert-only |
| Tampering with acceptance | Accepting a stale or withdrawn revision | `expectedRevision`, `FOR UPDATE`, partial unique engagement index |
| Repudiation | Company denies sending a quote | Revisions store `submitted_by_user_id`, validation result, policy version; `audit_logs` entries |
| Information disclosure — competitors | Company enumerates quote IDs of a request | Quotes are single-org rows; RLS filters by `organization_id`; API never returns other recipients |
| Information disclosure — consumer PII | Recipient reads exact address before engagement | `connect_request_sites` readable only by owning party and engaged org (§4); encrypted at rest |
| Information disclosure — enumeration | Recovery reveals whether an email exists | Uniform responses and timing; rate limits |
| DoS / spam | Bot creates thousands of guest requests | Mobile attestation at Party session issuance, per-party/IP/installation quotas, verified contact for regional, bounded fan-out (§6) |
| Elevation | Guest reaches account-only action | `assurance` claim **and** party row re-read inside the transaction |
| Malicious media | Polyglot image, oversized audio | Signature sniffing, re-encode images to WebP, audio container/codec probe, size and duration limits, quarantine status until checked [OBSERVED image pipeline; audio PROPOSED] |
| Harassment | Abusive messages or reviews | Reporting, hide, restrict party, suspend profile; message rate limits |
| Moderator abuse | Platform staff reading private threads | Moderators see reported content only, through a definer function that logs every access |

## 3. RLS strategy

### 3.1 New context keys

Appended to `CONTEXT_KEYS` in `backend/src/database/rls/rls-transaction.ts`
[OBSERVED file], keeping existing order:

| Key | Value |
|---|---|
| `app.party_id` | Party UUID for `PARTY`, empty otherwise |
| `app.party_assurance` | `GUEST` / `ACCOUNT` / empty |

Helper SQL functions (`STABLE`, `PARALLEL SAFE`) mirror the observed
`app_current_*` functions: `app_party_id()`, `app_party_assurance()`.

### 3.2 Policy patterns

All new tables get `ENABLE` + `FORCE ROW LEVEL SECURITY` and grants
conditioned on forced RLS, as the provisioning script requires
[OBSERVED `docs/release/rls-pgbouncer.md`].

| Pattern | Predicate | Used by |
|---|---|---|
| P-PARTY | `party_id = app_party_id()` | parties (on `id`), sessions (via definer only), saved providers, requests, sites (owner), attachments, party notifications, installations, idempotency |
| P-ORG | `organization_id = app_current_organization_id() AND (business_unit_id IS NULL OR business_unit_id = ANY(app_current_business_unit_ids()))` | profiles, services, coverage, pricing policies, drafts |
| P-SHARED | P-PARTY **OR** P-ORG | recipients, quotes, revisions, counteroffers, threads, messages, engagements, reviews |
| P-PUBLIC | `state = 'LIVE'` for `SELECT` by any actor; writes P-ORG | profile publications |
| P-SITE | P-PARTY **OR** (`EXISTS` engagement with `request_id` = row and P-ORG and engagement `status <> 'CANCELLED'`) | request sites |
| P-SYSTEM | `app.actor_type = 'SYSTEM'` and a dedicated worker setting, like the observed `app.public_contact_worker` | `party_jobs` lease/claim (Party module), expiry jobs |

Permission checks (`connect.*`) stay in NestJS guards and services, as for the
rest of Orbit [OBSERVED: "a autorização de negócio continua vinculada à
identidade estabelecida no NestJS"]. RLS guarantees tenancy and ownership;
services guarantee role and state.

### 3.3 Privileged functions (`SECURITY DEFINER`, fixed `search_path`)

Each one does a single narrow thing and is granted only to `orbit_app`:

| Function | Why it must bypass RLS |
|---|---|
| `app_party_session_by_refresh_hash(hash)` | Refresh happens before a party context exists (same reason identity bootstrap tables are special-cased today) |
| `app_party_challenge_consume(id, code_hash)` | Recovery/sign-in before context |
| `app_party_account_by_email(normalized)` | Sign-in lookup |
| `app_connect_org_is_eligible(org_id)` | Reads `organizations.status` and the subscription snapshot for an org the caller does not belong to |
| `app_connect_party_label(party_id, org_id)` | Returns the pseudonym/first name a recipient may see |
| `app_party_merge(source, target, key)` | Party-owned orchestration; calls each product's `app_<product>_merge_party` in the same transaction (09 §6) |
| `app_connect_merge_party(source, target)` / `app_connect_erase_party(party)` | Connect's participant functions; touch only `connect_*` tables |
| `app_connect_match_candidates(request_id)` | Distribution reads `site_location` of a request the worker does not own as a party, returns eligible profile IDs only |
| `app_connect_moderation_read(target_kind, target_id, moderator_id)` | Reported content only; writes an audit row |

## 4. Access matrix

Legend: **R** read · **W** write/command · **—** no access · *L1/L2* address
level · `perm` = required `connect.*` permission in addition to
`CONNECT_MARKETPLACE` and org `ACTIVE`.

### 4.1 Consumer-facing data

| Resource | Visitor | Guest party (owner) | Account party (owner) | Other party | Recipient company (member + perm) | Non-recipient company | Platform moderator |
|---|---|---|---|---|---|---|---|
| Profile publication | R | R | R | R | R (own: W via profile) | R | R; W suspend |
| Party profile and preferences | — | R/W | R/W | — | pseudonym only | — | reported only |
| Saved providers | — | R/W | R/W | — | — (no counts per party) | — | — |
| Request (core) | — | R/W | R/W | — | R (L0/L1) while active; title + outcome after | — | reported only |
| Request site + contact | — | R/W | R/W | — | — before engagement; **R (L2) engaged company only** | — | — |
| Request media | — | R/W | R/W | — | R while active | — | reported only |
| Recipient row | — | R (summary) | R (summary) | — | R own row; W decline | — | — |
| Quote + revisions | — | R; W counter/decline | R; W counter/decline/**accept** | — | R/W **own** (`connect.quotes.*`) | — | reported only |
| Other companies' quotes | — | R (own request) | R (own request) | — | **— never** | — | — |
| Thread + messages | — | R/W own threads | R/W own threads | — | R/W own thread (`connect.messages.reply`) | — | reported only |
| Engagement | — | R | R/W cancel | — | R/W engaged company (`connect.engagements.convert` to convert) | — | — |
| Review | R (published) | — | W (completed engagement) | R (published) | R; W reply (`connect.reviews.reply`) | R (published) | R/W moderate |
| Reports | — | W | W | — | W | W | R/W |

### 4.2 Company-side data

| Resource | Member without `connect.*` | Member with `connect.profile.manage` | Owner | Other org |
|---|---|---|---|---|
| Profile texts and services (web or mobile) | — | R/W (own units) | R/W | — |
| Base location and coverage | — | R; W only with `connect.profile.location.manage` from `MOBILE` | R/W from `MOBILE` | — |
| Pricing policy | — | R (`connect.quotes.manage`) / W (`connect.profile.manage`) | R/W | — |
| Quote drafts | — | R/W with `connect.quotes.manage` | R/W | — |
| Distribution metrics of own org | — | R | R | — |

Business-unit scoping follows `app_current_business_unit_ids()` [OBSERVED]: a
member of unit A never sees opportunities routed to unit B's profile.

### 4.3 Proposed RBAC permissions

| Permission | Default roles (proposal; persisted roles need a migration or `reconcile:team-roles` [OBSERVED script]) |
|---|---|
| `connect.profile.read` | Owner, Manager |
| `connect.profile.manage` | Owner |
| `connect.profile.location.manage` | Owner (mobile surface only) |
| `connect.opportunities.read` | Owner, Manager, Commercial |
| `connect.opportunities.respond` | Owner, Manager, Commercial |
| `connect.quotes.manage` | Owner, Manager, Commercial |
| `connect.quotes.submit` | Owner, Manager |
| `connect.quotes.approve_discount` | Owner |
| `connect.messages.reply` | Owner, Manager, Commercial |
| `connect.engagements.convert` | Owner, Manager |
| `connect.reviews.reply` | Owner |

Exact role names to map are an implementation detail of CN-02 (the audit did
not enumerate seeded role names); technicians get no Connect permission by
default.

## 5. Cross-tenant scenarios (must be tests)

| # | Scenario | Expected |
|---|---|---|
| X-01 | Company A member reads a quote ID belonging to company B on the same request | `404`; RLS returns zero rows |
| X-02 | Company A lists opportunities; request was sent to A and B | Only A's recipient row; no count of other recipients |
| X-03 | Company B (not selected) reads the site after A is engaged | `404` |
| X-04 | Company A reads the site before engagement | `404` |
| X-05 | Party P2 requests P1's request ID | `404` |
| X-06 | Guest token on `/connect/company/*` | `401` |
| X-07 | Internal token on party routes | `401` |
| X-08 | Portal token on any Connect route | `401` |
| X-09 | Member of unit B reads opportunity routed to unit A of the same org | `404` |
| X-10 | Two parties accept two quotes of the same request concurrently | Exactly one engagement; other gets `409 CONNECT_REQUEST_ALREADY_AWARDED` |
| X-11 | Company suspended between quote submit and acceptance | Acceptance `409 CONNECT_PROVIDER_INELIGIBLE` |
| X-12 | Guest attempts accept | `401 PARTY_ACCOUNT_REQUIRED`; no state change |
| X-13 | Merged (source) party's old refresh token | `401 PARTY_SESSION_INVALID` |
| X-14 | Conversion links a customer ID from another tenant | Rejected by existing tenant integrity triggers [OBSERVED `pr12_check_scope`] and RLS |
| X-15 | Moderator reads unreported thread | Function refuses; nothing logged as success |

## 6. Abuse prevention

Counters use the existing `AuthRateLimitService` (Redis with PostgreSQL
fallback) [OBSERVED]; durable quotas are counted in PostgreSQL inside the write
transaction.

| Control | Default |
|---|---|
| Guest session issuance | 5/h per IP, 3/day per installation; attestation (Play Integrity / App Attest) on mobile (B-04); no web issuance exists |
| Requests per party | 3 open direct requests, 1 open regional request, 5 submissions per 24 h |
| Regional requests | Require verified email; 1 per category per 7 days |
| Requests per IP | 10 per 24 h across parties |
| Messages | 30 per 10 min per party per thread; 5 media per hour |
| Contact challenges | 3 per 15 min per destination, 10 per day per IP; 5 attempts per code |
| Quote submissions | 60 per hour per org (protects consumers from automated spam) |
| Company opportunity capacity | `max_open_opportunities` per profile |
| Restriction | Party with ≥ 3 upheld reports → `RESTRICTED`; moderator review required to lift |
| Content checks | URLs and phone numbers in messages before engagement are allowed but flagged in moderation metrics (no silent blocking in this cycle) |
| Edge | Add `/api/v1/party/sessions/*`, `/party/recovery/*`, `/party/accounts/*` and `/connect/requests` to the WAF rate-limit rule [OBSERVED rule set in `docs/release/hotpath-cloudflare.md`] |

## 7. Privacy and LGPD

- Legal basis: execution of pre-contractual steps at the consumer's request
  (quotes) and legitimate interest for abuse prevention. Consumer terms and
  privacy notice are new documents (B-06).
- Consent captured with document version on guest issuance and on request
  submission (`acceptedTermsVersion`), reusing the observed legal document
  versioning approach.
- Site and contact encrypted at rest with the same mechanism as
  `public_contact_submissions.encrypted_payload` (helper to be confirmed in
  CN-03).
- Erasure: party erasure removes PII, anonymizes shared rows (pseudonym
  "Cliente removido"), deletes media, and leaves ERP copies to the company's
  own controller obligations (the ERP customer record is the company's data
  once converted).
- Data export: `GET /party/me/export`, assembled from all participants (CN-09).
- Logs: no address, phone, email, message body or price in logs or metrics.

## 8. Surface controls (ADR-015)

- **Web**: professional portal only. No Party token, cookie, BFF route, public
  page or CSP change for maps. Connect management calls go through the
  existing BFF `/api/orbit/**` with the internal session [OBSERVED].
- **Location and coverage writes** are protected by permission
  (`connect.profile.location.manage`), validation, audit and RLS.
  `@Surfaces`, headers and parameters only select the client experience and
  are **never** treated as proof that a request came from the mobile app.
- **Mobile**: Party token in secure storage (09 §9); professional token
  handling unchanged.

## 9. Geospatial and Mapbox controls (ADR-014)

> **CN-02:** the implemented subset of this section is specified in
> [14-cn02-business-profiles-contract.md](14-cn02-business-profiles-contract.md).

| Risk | Control |
|---|---|
| Token leak from app binary | Public tokens with minimal scopes (`styles:read`, `styles:tiles`, `fonts:read`), one per platform and environment, rotation runbook, usage monitoring |
| SDK download token leak | Secret token only in CI secrets / developer `~/.netrc`, never in the repository |
| Geocoding results stored or billed | Not possible: no geocoding, search or routing API is called (ADR-014 revised) |
| Spoofed client origin | Abuse controls rely on rate limits, Party credentials and verified attestation; never on `MOBILE` headers or parameters |
| Location spoofing by a company | Location writes require `connect.profile.location.manage`, are audited (`audit_logs` with before/after point), and moderation can suspend profiles; GPS fixes above 100 m accuracy refused |
| Malicious geometry | Server-side `ST_IsValid`, vertex and area limits, Brazil bounding check; GeoJSON parsed with strict schema |
| Exposure of exact company base | `display_location` only in public responses for approximate profiles |
| Exposure of consumer site | `site_location` readable only by the owner Party, the engaged company, and the distribution definer; L1 derived by snapping |
| PostGIS objects outside RLS | Extension in schema `postgis`; `spatial_ref_sys` read-only for runtime roles |
