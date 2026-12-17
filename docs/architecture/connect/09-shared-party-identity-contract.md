# Shared Party identity contract (for Toolkit and Connect)

Contract version: **party-identity 1.0.0 (proposed, frozen for CN-01)**
Owner: Opus (implements in CN-01). Consumers: Connect (Opus), Toolkit backend
(Codex). Decision record: [ADR-013](../../adr/ADR-013-party-public-identity.md).

This document is the interface Codex builds against. Nothing here exists
before CN-01 merges. Changes after 1.0.0 follow §10.

## 1. What Party is

A **Party** is an Orbit-wide identity for a member of the public using the
Orbit mobile app outside any company workspace. It is:

- not an internal `User` (no tenant, role, membership or RBAC);
- not a `CustomerPortalIdentity` (not bound to an organization);
- one stable `partyId` that upgrades from `GUEST` to `ACCOUNT` assurance
  without changing ID;
- **mobile-only** in this cycle (ADR-015): no web session, no cookie.

Professional authentication, RBAC, RLS and business links are unchanged.
Toolkit features for professionals keep using the existing internal JWT;
Party is only for the public side.

Anonymous reads do **not** require a Party session. A product must not force
session creation for content that can be served anonymously.

## 2. Module and ownership boundaries

| Item | Owner | Location |
|---|---|---|
| Party tables, functions, guards, decorators, endpoints, jobs queue | Party module (Opus) | `backend/src/modules/party/` |
| Product data referencing a party | Each product | `connect_*`, `toolkit_*` tables |
| Merge and erase of product data | Each product, via participant interface (§6) | Product module |
| Party consent per product | Each product declares its document; Party records acceptance | §5 |

Toolkit **must not** write to `party_*` tables directly, mint party tokens,
or read party sessions. It uses the guard, decorators and services exported
by `PartyModule`.

## 3. Data model (owned by Party)

| Table | Purpose | Key columns |
|---|---|---|
| `parties` | The identity | `id uuid v7`, `status` (`ACTIVE`, `RESTRICTED`, `MERGED`, `ERASED`), `assurance` (`GUEST`, `ACCOUNT`), `account_id?`, `merged_into_party_id?`, `display_name?`, `verified_email?`, `email_verified_at?`, `low_trust bool`, `last_active_at`, `created_at`, `version` |
| `party_sessions` | Refresh sessions | `id`, `party_id`, `family_id`, `assurance`, `refresh_token_hash char(64) unique`, `previous_refresh_token_hash?`, `rotation_grace_until?`, `installation_id?`, `user_agent`, `ip inet`, `idle_expires_at`, `absolute_expires_at`, `revoked_at?`, `revoke_reason?` |
| `party_accounts` | Verified account | `id`, `email`, `normalized_email unique`, `email_verified_at`, `password_hash?`, `status`, `failed_attempts`, `locked_until?` |
| `party_challenges` | Email codes | `id`, `party_id?`, `purpose` (`VERIFY_CONTACT`, `RECOVER`, `SIGN_IN`, `SIGN_UP`), `destination_hash`, `code_hash`, `attempts`, `expires_at`, `consumed_at?`, `resume_action_hash?` |
| `party_merges` | Merge ledger | `id`, `source_party_id`, `target_party_id`, `idempotency_key unique`, `summary jsonb` (per participant counts), `created_at` |
| `party_consents` | Product terms acceptance | `party_id`, `product` (`CONNECT`, `TOOLKIT`), `document` (`TERMS`, `PRIVACY`), `version`, `accepted_at`, `ip`, `installation_id?` |
| `party_installations` | Push devices | `id`, `party_id`, `device_instance_id`, `platform`, `push_token_hash`, `push_token`, `enabled`, `revoked_at?` |
| `party_notifications` | Party inbox | `id`, `party_id`, `product`, `type`, `dedupe_key`, `title`, `body`, `payload jsonb` (IDs only), `read_at?`, `expires_at` — unique (`party_id`, `product`, `dedupe_key`) |
| `party_idempotency_records` | HTTP idempotency | `scope_hash pk` (= hash(partyId, route, key)), `party_id`, `payload_hash`, `response_ciphertext`, `expires_at` |
| `party_jobs` | Org-less async queue | `id`, `queue` (e.g. `connect.distribution`, `toolkit.*`), `type`, `payload_version`, `payload jsonb`, `party_id?`, `organization_id?`, `correlation_id`, `status`, `attempts`, `available_at`, `lease_id?`, `locked_at?`, `last_error_code?` |

All tables: `ENABLE` + `FORCE ROW LEVEL SECURITY`.

Foreign keys from product tables: `party_id uuid NOT NULL REFERENCES
parties(id) ON DELETE RESTRICT`. Parties are never hard-deleted while product
rows exist; erasure is a state (§6).

## 4. Runtime contract

### 4.1 Request context and RLS

| Element | Value |
|---|---|
| `actorType` | `PARTY` (new literal, alongside `INTERNAL_USER`, `CUSTOMER_PORTAL`, `SYSTEM`, `ANONYMOUS` [OBSERVED]) |
| `RequestContext` additions | `partyId: string \| null`, `partyAssurance: 'GUEST' \| 'ACCOUNT' \| null` |
| RLS keys (appended to `CONTEXT_KEYS`, order fixed) | `app.party_id`, `app.party_assurance` |
| SQL helpers | `app_party_id() → uuid`, `app_party_assurance() → text` (`STABLE`, `PARALLEL SAFE`, same style as `app_current_user_id()` [OBSERVED]) |
| Product policy pattern | `USING (party_id = app_party_id())` for party-owned rows |

For any non-party request both keys are empty, so existing policies and
behaviour are unaffected.

### 4.2 Tokens

| Token | Format | Notes |
|---|---|---|
| Access | JWT, `iss=orbit`, `aud=orbit-party`, `typ=party+jwt`, `sub=partyId`, `sid`, `asr` (`GUEST`/`ACCOUNT`), `exp` = 15 min; HMAC key derived for Party (distinct from internal and portal keys, as ADR-005 did for the portal) | Mobile sends `Authorization: Bearer` |
| Refresh | `pr_` + base64url(32 random bytes); SHA-256 stored | Rotated on every refresh; 30 s grace; reuse after grace revokes the family |

Internal and portal guards reject `aud=orbit-party`; the Party guard rejects
any other audience.

### 4.3 NestJS API exported by `PartyModule`

```ts
// Route-level
@PartyRoute()                         // authenticates party token; sets actorType PARTY + RLS keys
@PartyRoute({ optional: true })       // anonymous allowed; party context if a valid token is present
@RequiresAssurance('ACCOUNT')         // 401 PARTY_ACCOUNT_REQUIRED (with resume token) otherwise
@RequiresVerifiedContact()            // 403 PARTY_CONTACT_VERIFICATION_REQUIRED
@RequiresConsent('TOOLKIT', 'TERMS')  // 403 PARTY_CONSENT_REQUIRED with document + version
@PartyIdempotent({ route: 'toolkit.saved-items.create' }) // uses party_idempotency_records

// Parameter
@CurrentParty() party: { id: string; assurance: 'GUEST' | 'ACCOUNT'; verifiedEmail: string | null }

// Services
PartyNotifications.notify(tx, { partyId, product: 'TOOLKIT', type, dedupeKey, title, body, payload })
PartyJobs.enqueue(tx, { queue: 'toolkit.<name>', type, payload, partyId?, correlationId })
PartyJobs.registerProcessor('toolkit.<name>', processor)   // lease/retry/backoff handled by Party
PartyParticipants.register(participant: PartyDataParticipant) // §6
```

Every write by a product happens inside `RlsTransaction.run` [OBSERVED], which
already carries the party context; products never call `set_config`
themselves.

Rate limiting: products declare budgets through the existing
`AuthRateLimitService` [OBSERVED] using scope keys
`party:{product}:{action}:{partyId}` and `ip:{product}:{action}:{ip}`.

## 5. HTTP endpoints (`/api/v1/party/...`)

| Method | Path | Auth | Body → Result |
|---|---|---|---|
| POST | `/party/sessions/guest` | none + attestation | `{ installationId, attestation, consents: [{ product, document, version }] }` → `{ partyId, accessToken, accessExpiresAt, refreshToken, refreshExpiresAt }` |
| POST | `/party/sessions/refresh` | refresh token | rotated pair |
| POST | `/party/sessions/logout` | party | revoke current session |
| GET | `/party/me` | party | `{ partyId, assurance, verifiedEmail?, displayName?, consents[], lowTrust }` |
| PATCH | `/party/me` | party | `{ expectedVersion, displayName? }` |
| POST | `/party/me/consents` | party | `{ product, document, version }` |
| POST | `/party/me/contact/challenges` · `/party/me/contact/verify` | party | email verification |
| POST | `/party/recovery/challenges` · `/party/recovery/complete` | none | recovery on a new device (uniform responses) |
| POST | `/party/accounts/challenges` · `/party/accounts/complete` | party | sign-up / sign-in; attach or merge; returns account session and `mergedFromPartyId?` |
| PUT/DELETE | `/party/me/installations/{deviceInstanceId}` | party | push registration |
| GET | `/party/me/notifications?product=` · POST `/party/me/notifications/{id}/read` | party | inbox |
| DELETE | `/party/me` | party (account: re-auth within 10 min) | erasure request → `202` |
| GET | `/party/me/export` | party | LGPD export assembled from all participants (CN-09) |

Lifecycle details (expiry, recovery, merge algorithm, abuse) are in
[04](04-guest-session-lifecycle.md).

## 6. Data participants (merge and erasure)

A product that stores party-owned rows **must** register a participant. The
Party module calls every participant inside the **same transaction** as the
merge or erasure, in registration order, after locking both parties.

```ts
interface PartyDataParticipant {
  readonly product: 'CONNECT' | 'TOOLKIT';
  /** Move rows from source to target. Must be idempotent and conflict-safe. */
  merge(tx: PartyPrivilegedTx, sourcePartyId: string, targetPartyId: string): Promise<{ moved: number }>;
  /** Remove or anonymize personal data of the party. Must be idempotent. */
  erase(tx: PartyPrivilegedTx, partyId: string): Promise<{ affected: number }>;
  /** Contribute to LGPD export. */
  export(tx: PartyReadTx, partyId: string): Promise<Record<string, unknown>>;
}
```

Because RLS would hide the source party's rows from the target context, each
participant implements `merge`/`erase` as a product-owned
`SECURITY DEFINER` function with fixed `search_path` and a fixed signature,
granted only to `orbit_app`:

```sql
app_<product>_merge_party(source uuid, target uuid) RETURNS integer
app_<product>_erase_party(party uuid) RETURNS integer
```

The function may only touch that product's tables. `PartyPrivilegedTx`
exposes exactly `callFunction(name, args)` for these two functions.

Rules: unique conflicts resolved with `ON CONFLICT DO NOTHING` + delete of the
source row; no business logic beyond ownership; no network calls; must finish
within the merge transaction timeout (5 s target).

## 7. Events emitted by Party (`party_jobs`, payload version 1)

| Event | Payload | Typical consumer reaction |
|---|---|---|
| `party.created.v1` | `{ partyId, lowTrust }` | none required |
| `party.upgraded.v1` | `{ partyId, accountId }` | enable account-only features |
| `party.merged.v1` | `{ sourcePartyId, targetPartyId, mergeId }` | invalidate caches keyed by source |
| `party.restricted.v1` / `party.reinstated.v1` | `{ partyId, reason }` | stop/resume product writes |
| `party.erased.v1` | `{ partyId }` | confirm erasure done (participants already ran) |

Events carry no PII. Consumers re-read with their own authorization.

## 8. Errors

| Code | HTTP | Meaning |
|---|---|---|
| `PARTY_WRITES_PAUSED` | 503 | `PARTY_IDENTITY_ENABLED` off |
| `PARTY_SESSION_INVALID` | 401 | Missing, expired, revoked or merged-source session |
| `PARTY_SESSION_REUSED` | 401 | Refresh reuse; family revoked |
| `PARTY_ACCOUNT_REQUIRED` | 401 | Needs `ACCOUNT`; `details.resumeToken` |
| `PARTY_CONTACT_VERIFICATION_REQUIRED` | 403 | Needs verified email |
| `PARTY_CONSENT_REQUIRED` | 403 | `details: { product, document, version }` |
| `PARTY_CHALLENGE_INVALID` | 400 | Wrong/expired/exhausted code (uniform) |
| `PARTY_RESTRICTED` | 403 | Abuse restriction |
| `PARTY_RATE_LIMITED` | 429 | With `Retry-After` |
| `IDEMPOTENCY_KEY_REUSED` | 409 | Existing semantics [OBSERVED] |

Messages are public pt-BR and added to the public error catalog
(`lint:public-errors` [OBSERVED script]).

## 9. Mobile client contract (implemented by Opus)

| Element | Rule |
|---|---|
| Runtime | `PartyRuntime` provider scope created at app start, independent of the professional `SessionRuntime`; hosts the Party HTTP client used by Connect **and** Toolkit public screens |
| Storage | Refresh token in `flutter_secure_storage` under `orbit.party.refresh.<env>` |
| Lazy issuance | Session created at the first write intent; anonymous reads never create one |
| Coexistence | A professional session and a Party session may coexist; logging out of one never clears the other |
| Contracts | Mirror in `mobile/lib/core/contracts/party_contracts.dart` |

## 10. Versioning and change policy

- Semantic versioning of this contract. Additive changes (new optional
  fields, new events, new error codes) are minor. Renames, removals, token
  claim changes and RLS key changes are major and require sign-off from
  both owners.
- `party_jobs` payloads carry `payload_version`; consumers must ignore
  unknown fields.
- The contract file is the single source; `backend/src/modules/party/party.read-models.ts`
  will mirror it in CN-01 and `contracts:sync` publishes it to web types even
  though web does not use Party at runtime (keeps types consistent).

## 11. Integration acceptance checklist for Toolkit

- [ ] Toolkit tables reference `parties(id)` with `ON DELETE RESTRICT` and
      RLS `party_id = app_party_id()`.
- [ ] Toolkit registers a `PartyDataParticipant` with merge/erase/export and
      ships `app_toolkit_merge_party` / `app_toolkit_erase_party`.
- [ ] Toolkit public reads work with `@PartyRoute({ optional: true })` and
      without a session.
- [ ] Toolkit writes use `@PartyIdempotent` and declare rate-limit budgets.
- [ ] Toolkit declares its consent documents and uses
      `@RequiresConsent('TOOLKIT', …)` where required.
- [ ] Cross-check tests: party A cannot read party B's Toolkit rows; a
      merged source token is rejected; erasure leaves no Toolkit PII.
- [ ] No Toolkit code reads or writes `party_*` tables directly.

## 12. Timeline

| Step | When |
|---|---|
| Contract 1.0.0 review by Codex | Before CN-01 starts |
| Party module, tables, endpoints, guards, participant registry | CN-01 |
| Connect participant | CN-01 (saved providers) and extended per PR |
| Toolkit participant | Toolkit's first party-owned feature |
