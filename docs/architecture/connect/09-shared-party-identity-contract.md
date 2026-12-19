# Party identity contract (Orbit Connect)

Contract version: **party-identity 2.0.0 (implemented in CN-01)**
Owner: Opus. Consumer: Orbit Connect only.
Decision record: [ADR-013](../../adr/ADR-013-party-public-identity.md) (revised in CN-01).

> **Change from 1.0.0 (CN-00.A).** Party is no longer a shared identity for
> Toolkit. The Toolkit is a professional feature: it serves authorized users
> of companies with a valid 15-day trial or a subscription that grants it
> (Essencial included), through the existing authentication, organization
> context, RBAC and entitlements. Toolkit does **not** use Party. The
> participant registry, product-scoped consents, `party_jobs`,
> `party_notifications`, `party_installations` and `party_idempotency_records`
> designed for a second consumer were removed from the contract. They are
> added only when a Connect feature needs them (CN-03+), as Connect tables.

## 1. What Party is

A **Party** is the identity of a member of the public using the Orbit mobile
app in the Connect experience. It is:

- not an internal `User` (no tenant, role, membership, permission);
- not a `CustomerPortalIdentity` (not bound to an organization or customer);
- one `partyId` that goes from `GUEST` to `ACCOUNT` without changing ID when
  the e-mail is new, or is absorbed (`MERGED`) into the existing account when
  the e-mail already has one;
- **mobile-only** (ADR-015): no web session, no cookie.

Public navigation never requires a Party session. A session is created only
when the app needs to persist a choice or an interaction.

## 2. Boundaries

| Item | Rule |
|---|---|
| Module | `backend/src/modules/party/` (Party), `backend/src/modules/connect/` (Connect) |
| Professional auth | Untouched. Different JWT key, issuer and audience; no guard accepts the other's token |
| Tenant data | Party tables have no `organization_id`; no policy exists for `INTERNAL_USER`, `CUSTOMER_PORTAL` or `ANONYMOUS` |
| Product data | Future Connect tables reference `parties(id)` and use `party_id = app_current_party_id()` |
| Abstractions | None for hypothetical consumers. A second consumer would require a new ADR and a major version |

## 3. Data model (migration `20261217120000_cn01_party_identity_foundation`)

| Table | Purpose | Key columns |
|---|---|---|
| `parties` | The identity | `id`, `kind` (`GUEST`/`ACCOUNT`), `status` (`ACTIVE`/`MERGED`/`DELETED`), `display_name?`, `merged_into_id?`, `deleted_at?` |
| `party_accounts` | Verified e-mail of an account | `party_id pk`, `normalized_email unique`, `email_verified_at` |
| `party_sessions` | Refresh sessions | `id`, `party_id`, `family_id`, `refresh_token_hash unique`, `previous_refresh_hash?`, `previous_valid_until?`, `platform`, `assurance` (`LOW`/`ATTESTED`), `attestation_provider?`, `idle_expires_at`, `absolute_expires_at`, `upgraded_at?`, `revoked_at?`, `revoke_reason?` |
| `party_challenges` | Attestation nonces and e-mail codes | `id`, `purpose` (`ATTESTATION`/`ACCOUNT_EMAIL`), `party_id?`, `secret_hash` (SHA-256 / HMAC), `normalized_email?`, `attempts`, `expires_at`, `consumed_at?` |
| `party_account_conversions` | Idempotency ledger of guest → account | `challenge_id pk`, `source_party_id`, `target_party_id`, `outcome` (`ATTACHED`/`MERGED`/`SIGNED_IN`) |
| `party_consents` | Terms/Privacy acceptance | `party_id`, `document` (`TERMS`/`PRIVACY`), `version` — unique triple |
| `party_audit_events` | Pseudonymous trail | `party_id`, `action`, `details jsonb` (no PII), `occurred_at` |
| `connect_party_preferences` | Connect choices | `party_id pk`, `map_theme` (`SYSTEM`/`LIGHT`/`DARK`), `home_area_code?` |

All tables: `ENABLE` + `FORCE ROW LEVEL SECURITY`. Self-read policies exist
for `parties`, `party_accounts`, `party_sessions`, `party_consents`; full
self policy for `connect_party_preferences`; **no policy** for
`party_challenges`, `party_account_conversions`, `party_audit_events` (only
the definer functions below touch them).

## 4. Runtime contract

### 4.1 Request context and RLS

| Element | Value |
|---|---|
| `actorType` | `PARTY` (added to `ActorType`) |
| `RequestContext` | `partyId: UUID \| null` |
| RLS key | `app.party_id`, appended to `CONTEXT_KEYS` (last position) |
| Projection rule | `RlsContextProvider` fills `app.party_id` **only** when `actorType = PARTY`; any other actor gets `''` |
| SQL helper | `app_current_party_id() → uuid` (`STABLE`, `PARALLEL SAFE`) |

### 4.2 Tokens

| Token | Format |
|---|---|
| Access | JWT HS256, key = HMAC(root, `orbit/party/access/v1`), `iss=<JWT_ISSUER>:party`, `aud=<JWT_AUDIENCE>:party`, claims `sub=partyId`, `sid`, `actorType=PARTY`, `type=party_access`, `kind`, `assurance`; 15 min |
| Refresh | `pr_` + base64url(48 random bytes); only SHA-256 stored; rotated on every use |

Rotation rules (function `app_party_rotate_session`):

- current hash → rotate; the presented hash becomes `previous` for 30 s;
- previous hash within the 30 s grace → rotate again (lost response);
- previous hash after the grace → **reuse**: whole family revoked
  (`REFRESH_REUSE`) and audited.

Session windows: guest idle 30 d / absolute 180 d; account idle 60 d /
absolute 365 d (extended on conversion).

### 4.3 Definer functions (fixed `search_path = pg_catalog, public`, `REVOKE … FROM PUBLIC`, granted to the runtime role by `provision-database-roles`)

`app_party_create_attestation_challenge`, `app_party_consume_attestation_challenge`,
`app_party_create_guest`, `app_party_find_refresh`, `app_party_rotate_session`,
`app_party_revoke_family`, `app_party_resolve_session`, `app_party_revoke_session`,
`app_party_create_account_challenge`, `app_party_complete_account`,
`app_party_erase`.

## 5. HTTP endpoints (`/api/v1`, registered only with `PARTY_IDENTITY_ENABLED=true`)

| Method | Path | Auth | Body → Result |
|---|---|---|---|
| POST | `/party/attestation/challenges` | none | `{ platform }` → `{ challengeId, nonce, expiresAt, attestationAvailable }` |
| POST | `/party/sessions/guest` | none (+ optional attestation) | `{ platform, challengeId?, nonce?, attestation?: { provider, token, keyId? } }` → `PartySession` |
| POST | `/party/sessions/refresh` | refresh token | `{ refreshToken }` → `PartySession` |
| POST | `/party/sessions/logout` | party | 204 |
| GET | `/party/me` | party | `{ actorType, party: { id, kind, email?, createdAt }, session: { id, assurance }, preferences: { mapTheme, homeAreaCode? } }` |
| PUT | `/party/me/preferences` | party | `{ mapTheme, homeAreaCode? }` → `/party/me` |
| DELETE | `/party/me` | party | 204 — erasure |
| POST | `/party/accounts/challenges` | party | `{ email }` → 202 `{ challengeId, expiresAt }` (uniform response) |
| POST | `/party/accounts/complete` | party | `{ challengeId, code, termsVersion, privacyVersion }` → `{ outcome, replayed, partyId, accessToken, expiresIn, tokenType }` |
| GET | `/connect/config` | none (`CONNECT_PUBLIC_ENABLED=true`) | `{ version, map: { provider, styles }, features: { identity, discovery, requests }, legal }` |

`PartySession` = `{ accessToken, refreshToken, tokenType, expiresIn, refreshExpiresAt, party: { id, kind }, assurance }`.

OpenAPI: generated from the decorators — `docs/architecture/connect/openapi/party-connect-v1.openapi.json`.

## 6. Conversion, erasure and audit

**Conversion** (`app_party_complete_account`, one transaction, idempotent by
`challengeId`):

| Situation | Outcome | Effect |
|---|---|---|
| E-mail has no account, party is `GUEST` | `ATTACHED` | Party becomes `ACCOUNT` with the same ID |
| E-mail belongs to another account, party is `GUEST` | `MERGED` | Preferences move if the account has none; the device's sessions are re-pointed to the account; source becomes `MERGED` |
| Party already owns this e-mail | `SIGNED_IN` | No change |
| Party is an `ACCOUNT` with another e-mail | rejected | An account never absorbs another account here |

Because sessions are re-pointed (not reissued), the device's refresh token
keeps working; a lost response is recovered by refreshing and repeating the
call, which returns `replayed: true`. Wrong codes count attempts (max 5);
codes are 6 digits, 10 min, stored as HMAC with a server key.

**Erasure** (`DELETE /party/me` → `app_party_erase`): deletes account,
sessions, challenges, consents, preferences and conversions of the party and
of the guests it absorbed; keeps a `DELETED` row with no personal data and a
`PARTY_ERASED` audit event. Future Connect tables must be added to this
function (CN-03+), in the same migration that creates them.

**Connect requests (CN-03, migration `20261219100000`)** — both functions were
redefined to cover service requests ([17](17-cn03-service-requests-contract.md) §6):

- `MERGED`: the guest's requests, sites, recipients, attachments and events
  move to the target account in the same transaction, exactly once; colliding
  idempotency keys get a suffix; each request gets an `OWNERSHIP_MERGED`
  event. `ATTACHED` keeps the party id, so nothing moves.
- Erasure: drafts are deleted; open requests are cancelled with
  `PARTY_ERASED` and their company recipients closed; description, details,
  locality and approximate cell are blanked; sites and attachments are
  deleted and the photo objects are tombstoned for storage removal by the
  request worker.

**Audit actions**: `GUEST_SESSION_CREATED`, `SESSION_FAMILY_REVOKED`,
`ACCOUNT_ATTACHED`, `ACCOUNT_MERGED`, `ACCOUNT_SIGNED_IN`, `PARTY_ERASED`.

## 7. Abuse protection and attestation

| Control | Implementation |
|---|---|
| Rate limits | `SensitiveEndpointRateLimitMiddleware` covers every public Party POST (IP + credential/e-mail scope); `party/accounts/*` uses the strict budget of `AuthRateLimitService` |
| Enumeration | Account challenge answers the same for known and unknown e-mails |
| Proof of origin | Never headers, parameters or `@Surfaces('MOBILE')`. Only identity, authorization, isolation, validation and attestation |
| Attestation | `PARTY_ATTESTATION_MODE=observe` (default): missing/invalid proof → session `LOW`. `enforce`: proof required; boot fails if a platform has no configured verifier |
| Play Integrity | Classic request with single-use nonce; server-side `decodeIntegrityToken` with a dedicated service account (`PARTY_PLAY_INTEGRITY_*`); verdict requires our package, `PLAY_RECOGNIZED`, `MEETS_DEVICE_INTEGRITY`, matching nonce, freshness and optional certificate digest |
| App Attest | Attestation object verified against the Apple App Attestation Root CA supplied by configuration (`PARTY_APP_ATTEST_*`), nonce extension, key ID, RP ID hash, counter and environment AAGUID |
| No simulation | There is no test verifier in production code; nothing returns `ATTESTED` without a verified proof |

### 7.1 Client attestation flow and external configuration (CN-01.A)

| Step | Behaviour |
|---|---|
| 1 | `PartyClient.ensureSession` calls `POST /party/attestation/challenges { platform }` |
| 2 | If `attestationAvailable` is false, it creates the guest session with `{ platform }` only — the platform SDK is not even called |
| 3 | Otherwise `AppAttestation.attest(nonce)` (`mobile/lib/core/security/app_attestation.dart`) calls the native bridge `orbit/app_attestation`: Android `playIntegrity` (classic request, the server nonce as-is; `mobile/android/.../AppAttestationBridge.kt`), iOS `appAttest` (`DCAppAttestService.generateKey` + `attestKey` with `clientDataHash = SHA-256(nonce UTF-8)`; `mobile/ios/Runner/AppAttestationBridge.swift`) |
| 4 | Evidence → body `{ platform, challengeId, nonce, attestation: { provider, token, keyId? } }`. Any platform failure (unsupported, not configured, network) → `null` → body `{ platform }`; the server decides (`observe` ⇒ `LOW`, `enforce` ⇒ `PARTY_ATTESTATION_REQUIRED`) |
| — | The bridges validate the nonce format (43 base64url chars) and return only the platform token; nothing is evaluated or cached on the device, and nothing ever produces a proof without the platform SDK |

Local exercise (no external configuration): Android emulator with Google
Play → `UNAVAILABLE`, Google code −1 (`API_NOT_AVAILABLE`); iOS simulator →
`UNSUPPORTED`; malformed nonce → `INVALID` on both; client falls back to
`LOW` (`integration_test/app_attestation_probe_test.dart`,
`test/core/party_client_attestation_test.dart`).

External configuration required before `enforce` or any public activation
(owner: release/platform; none of it is in the repository):

| Platform | Configuration |
|---|---|
| Android | Google Cloud project with the Play Integrity API enabled and **linked in Play Console** (App integrity) to `com.allbluelabs.orbit`; app distributed by Play (internal testing track is enough); service account with permission to decode tokens → `PARTY_PLAY_INTEGRITY_SERVICE_ACCOUNT_B64`; `PARTY_PLAY_INTEGRITY_PACKAGE_NAME=com.allbluelabs.orbit`; release signing certificate SHA-256 → `PARTY_PLAY_INTEGRITY_CERT_DIGESTS`; optional build define `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` (needed only outside Play distribution) |
| iOS | App ID capability **App Attest**; entitlement `com.apple.developer.devicecheck.appattest-environment` (`development` for debug/TestFlight-dev builds, `production` for App Store/TestFlight) added to `Runner.entitlements`; `PARTY_APP_ATTEST_APP_ID=<TEAMID>.com.allbluelabs.orbit`; Apple App Attestation Root CA PEM → `PARTY_APP_ATTEST_ROOT_CA_B64`; `PARTY_APP_ATTEST_ENVIRONMENT` matching the entitlement |
| Server | `PARTY_ATTESTATION_MODE=observe` until both platforms pass real-device homologation (gate); `enforce` only afterwards |

## 8. Errors (public catalog)

| Code | HTTP |
|---|---|
| `PARTY_SESSION_INVALID` | 401 |
| `PARTY_ATTESTATION_REQUIRED` | 403 |
| `PARTY_ACCOUNT_CONFLICT` | 409 |
| `PARTY_ACCOUNT_CODE_INVALID` | 400 |
| `PARTY_ACCOUNT_CODE_EXPIRED` | 400 |
| `PARTY_LEGAL_VERSION_OUTDATED` | 400 |
| `SERVICE_UNAVAILABLE` (e-mail delivery not connected) | 503 |

## 9. Mobile client contract

| Element | Rule |
|---|---|
| Client | `PartyClient` (`mobile/lib/core/network/party_client.dart`), own Dio without the professional or portal interceptors |
| Storage | Refresh in secure storage `orbit.party.refresh.<flavor>`; access token in memory only |
| Lazy session | Created on the first write intent (preference, account); browsing never creates one |
| Single-flight refresh | Concurrent 401s share one refresh; refresh failure clears the Party session only |
| Coexistence | Professional, portal and Party sessions are independent; signing out of one never clears another |
| Contracts | `mobile/lib/core/contracts/party_contracts.dart` |

## 10. Versioning

Semantic versioning. Additive changes are minor; claim, RLS key, token or
endpoint removals are major. 2.0.0 is a major change from 1.0.0 (consumer
scope reduced to Connect).
