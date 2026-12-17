# Connect guest-session lifecycle

Status: proposed. Builds on observed patterns: refresh rotation with grace in
`sessions` and `customer_portal_sessions`, hashed tokens, audience-separated
JWTs (ADR-005), rate limiting with PostgreSQL fallback.

## 1. Goals

- A visitor can do everything except confirm a service without creating an
  account.
- The guest's requests, quotes and messages are durable (PostgreSQL), survive
  app restarts and token rotation, and are reachable only with the guest's own
  credential.
- A guest can optionally verify an email to recover access on another device.
- Upgrading to an account never copies commercial rows; it attaches an
  account to the same party, or merges two parties atomically.
- Nothing is authorized by a public identifier.

## 2. Credential model

| Element | Format | Storage | Lifetime |
|---|---|---|---|
| Party ID | UUIDv7 | `connect_parties.id` | Durable; **not a secret, never a credential** |
| Refresh token | `cnr_` + base64url(32 random bytes) | Server: SHA-256 hex in `connect_sessions.refresh_token_hash`. Mobile: `flutter_secure_storage` [OBSERVED dependency] under a Connect-specific key. Web: `__Host-orbit_connect` HttpOnly cookie held by the BFF | Guest: idle 30 days, absolute 180 days. Account: idle 60 days, absolute 365 days |
| Access token | JWT, `iss=orbit`, `aud=orbit-connect`, `typ=connect+jwt`, `sub=partyId`, `sid`, `asr=GUEST\|ACCOUNT`, `exp` 15 min; signed with a key derived for Connect (like the portal's derived key) | Memory only | 15 min |
| Resume token | Opaque, single use, bound to (party, pending action hash) | `connect_contact_challenges` with purpose `SIGN_IN`/`SIGN_UP` | 15 min |

The access token is a cache of the session, not an authority: every write
re-reads `connect_parties.status` and `assurance` inside the RLS transaction,
so a revoked, merged or restricted party stops at the next request.

## 3. Lifecycle

```mermaid
stateDiagram-v2
  [*] --> Anonymous
  Anonymous --> Guest: first write intent → POST /sessions/guest
  Guest --> Guest: refresh (rotate)
  Guest --> VerifiedGuest: verify email
  VerifiedGuest --> VerifiedGuest: refresh (rotate)
  Guest --> Account: sign up / sign in (attach or merge)
  VerifiedGuest --> Account: sign up / sign in (attach or merge)
  Guest --> Expired: idle/absolute timeout, no open requests
  VerifiedGuest --> Recoverable: device lost / logout
  Recoverable --> VerifiedGuest: recovery code on new device
  Account --> Account: refresh, new device sign-in
  Guest --> Revoked: reuse detected / restriction / logout
  Account --> Erased: LGPD deletion
```

### 3.1 Issuance (lazy)

The shell browses anonymously. A guest session is created at the first action
that needs ownership: save a provider, set a persistent preference, upload a
photo, submit a request.

```mermaid
sequenceDiagram
  participant App
  participant API
  participant DB
  App->>App: obtain attestation (Play Integrity / App Attest) or Turnstile token (web)
  App->>API: POST /connect/sessions/guest {client, installationId, acceptedTermsVersion, attestation}
  API->>API: rate limit IP + installation, verify attestation (soft-fail policy B-04)
  API->>DB: INSERT connect_parties (GUEST) + connect_sessions (hash) in one tx
  API-->>App: {partyId, accessToken, refreshToken, expiries}
  App->>App: store refresh in secure storage (mobile) / BFF sets cookie (web)
```

If an installation already holds a live guest session, the app reuses it; the
server does not create a second party for the same installation within 24 h
(returns `409` with instruction to refresh).

### 3.2 Refresh and rotation

- `POST /connect/sessions/refresh` looks up the hash through
  `app_connect_session_by_refresh_hash` (definer, no context yet).
- Success rotates: new hash stored, previous hash kept in
  `previous_refresh_token_hash` with `rotation_grace_until = now + 30 s`
  (absorbs parallel refreshes and lost responses, same as observed sessions).
- Presenting a previous hash after grace, or any hash of a revoked session,
  revokes the whole `family_id` and returns `CONNECT_SESSION_REUSED`.
- Idle expiry slides on refresh; absolute expiry never moves.
- Mobile serializes refresh with the existing pattern (one in flight, stale
  responses discarded) described in `mobile/docs/session-isolation.md`
  [OBSERVED].

### 3.3 Expiration and cleanup

| Party state | Rule |
|---|---|
| Guest, no requests, no saved data | Erased 90 days after last activity |
| Guest with only closed requests | Session expires at absolute limit; party kept for retention (01 §10), recoverable only with verified email |
| Guest with an `OPEN` request or confirmed engagement | Absolute session limit still applies; party is never erased while open work exists. If the session expires, recovery requires verified email; the app warns at submission time and nudges verification |
| Account | Session expiry only; account persists until deletion |

A daily `connect_events` worker job purges expired sessions and challenges and
erases eligible parties in batches with `SKIP LOCKED` (pattern observed in
ADR-001 cleanup).

## 4. Verified contact and recovery

- Verification: `POST /connect/me/contact/challenges {email}` sends a 6-digit
  code via the existing SES outbox; `verify` stores `verified_email`,
  `email_verified_at` on the party. Email is unique among **active verified
  guests and accounts**; if another party already verified it, the code
  verification succeeds but the response asks the user to sign in instead
  (`details.next = SIGN_IN`), which leads to a merge (§6).
- Recovery on a new device: `POST /connect/recovery/challenges {email}` always
  answers the same shape and timing. Completing it issues a new session for
  the party that owns the verified email. Existing sessions stay valid unless
  the user chooses "Sair dos outros aparelhos".
- Phone/SMS: no SMS provider is wired today (SNS client is used for SES
  feedback only [OBSERVED]); phone verification is deferred (B-07).

## 5. Account

- Account sign-up and sign-in are passwordless by email code in this cycle;
  an optional password (Argon2, observed dependency) and passkeys can follow
  using the existing biometric/challenge infrastructure (T-02 decides whether
  Toolkit shares this account).
- The account is a separate aggregate (`connect_accounts`), never an internal
  `User` and never a portal identity.
- A professional who is also a consumer has two identities on the device:
  the professional session in `SessionRuntime` and the Connect party in the
  Connect runtime (D-18). Logging out of one does not affect the other.

## 6. Guest-to-account migration

### 6.1 Cases

| Case | Action |
|---|---|
| A. Email has no account | Create account, attach to the **current** party: `assurance = ACCOUNT`, `account_id = new`. No row moves |
| B. Email has an account whose party is the current party | Already attached; issue account session |
| C. Email has an account bound to another party P_acc | Merge current guest party P_g **into** P_acc |

### 6.2 Atomic merge (case C)

Executed by `app_connect_merge_parties(source = P_g, target = P_acc, key)` in
one transaction:

1. Insert `connect_party_merges (idempotency_key)`; on conflict return the
   stored summary (replay-safe).
2. Lock both parties `FOR UPDATE` in UUID order (deadlock-free).
3. Require P_g `ACTIVE` + `GUEST`, P_acc `ACTIVE` + `ACCOUNT`.
4. Re-point ownership: `UPDATE … SET party_id = P_acc WHERE party_id = P_g` for
   requests, sites, attachments, recipients, quotes, revisions, counteroffers,
   threads, engagements, media, notifications, installations.
5. Saved providers: `INSERT … SELECT … ON CONFLICT DO NOTHING`, then delete
   source rows.
6. Preferences: keep the target's; copy source values only where the target is
   empty.
7. Idempotency records of the source are deleted (keys are per party).
8. Source: `status = MERGED`, `merged_into_party_id = P_acc`; revoke all its
   sessions.
9. Insert `connect_events` `connect.party.upgraded.v1` and an `audit_logs` row.
10. Commit; issue a session for P_acc with `assurance = ACCOUNT`.

There are no business conflicts to resolve: requests from both parties
coexist; open requests to the same company stay separate.

### 6.3 Concurrency

- Two devices upgrading the same guest concurrently: both carry the same
  idempotency key derived from `(P_g, account_id)`; the second replays.
- A guest action racing the merge: it either commits before the lock (and is
  moved) or fails after it with `CONNECT_SESSION_INVALID`; the client then
  refreshes into the account session and retries with its idempotency key.
- Accepting a quote during migration: acceptance requires `ACCOUNT`, so it can
  only run after the merge commit.

## 7. Step-up at engagement

```mermaid
sequenceDiagram
  participant P as Guest app
  participant API
  P->>API: POST /connect/quotes/{id}/accept {revision, expectedRequestVersion}
  API-->>P: 401 CONNECT_ACCOUNT_REQUIRED {resumeToken}
  P->>P: sheet "Confirme sua conta para contratar" (email)
  P->>API: POST /connect/accounts/challenges {email}
  P->>API: POST /connect/accounts/complete {challengeId, code, resumeToken}
  API-->>P: account session (+ merged summary)
  P->>API: POST /connect/quotes/{id}/accept (same Idempotency-Key)
  API-->>P: 201 engagement CONFIRMED (or 409 if the request changed meanwhile)
```

The resume token only restores the UI position; it grants nothing. The second
`accept` re-runs every guard.

## 8. Abuse controls specific to sessions

See [03 §6](03-security-and-access-matrix.md#6-abuse-prevention). In addition:

- A party can hold at most 5 live sessions; the oldest is revoked on overflow.
- `RESTRICTED` parties keep read access to their own data but cannot write.
- Attestation failure policy (B-04): during rollout, failed attestation still
  issues a session but marks it `low_trust`, which caps the party at 1 open
  direct request and no regional requests.

## 9. Client storage and isolation

| Client | Rule |
|---|---|
| Mobile | Connect refresh token under its own secure-storage key; Connect HTTP client, caches and providers live in a `ConnectRuntime` container separate from the professional `SessionRuntime`; uninstall loses the guest unless the email was verified |
| Web | BFF route `/api/connect/session` manages the cookie; access tokens never reach browser JavaScript; logging out of the ERP does not clear the Connect cookie and vice versa |

## 10. Tests that pin the lifecycle

- Rotation: parallel refresh within grace returns the same pair; after grace,
  reuse revokes the family.
- Merge: rows of every owned table move; saved-provider duplicates collapse;
  replay of the same key is a no-op; source tokens die.
- Expiry job: never erases a party with `OPEN` requests or live engagements.
- Recovery: uniform response for unknown email; 5 wrong codes exhaust the
  challenge.
- Step-up: guest `accept` changes nothing; post-upgrade `accept` with the same
  key creates exactly one engagement.
