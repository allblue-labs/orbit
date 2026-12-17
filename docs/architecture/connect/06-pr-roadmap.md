# Connect PR roadmap — CN-01 to CN-09

Status: proposed. Each PR is a vertical slice: migration (additive), backend,
and the web/mobile surface that makes it verifiable. Every PR ships behind
flags that default to off and leaves existing behaviour byte-identical when
they are off.

## 0. Rules for every CN PR

| Rule | Detail |
|---|---|
| Branching | From `staging`, one branch per PR, no merge without review; no deploy from CN branches |
| Migrations | Additive only: new tables, functions, policies, enum-like literals. No change to existing columns or policies except D-04 (append RLS keys). Each migration has a preflight comment and `lock_timeout` like observed migrations |
| RLS | Every new table `ENABLE` + `FORCE`; added to the existing cross-tenant E2E suite (one Connect matrix spec extended per PR, not a new suite per PR) |
| Contracts | Read models + mappers; `contracts:sync` for web; hand mirror in `mobile/lib/core/contracts/connect_contracts.dart`; `contracts:guard` and `lint:public-errors` pass [OBSERVED scripts] |
| Tests | Focused: domain/state unit tests, one repository RLS spec per table group, one HTTP spec per controller, Flutter widget tests for new screens, Playwright only for the end-to-end journey added by the PR |
| Rollback | Turn the PR's flag off → redeploy previous image if needed. Tables stay (forward-only migrations per `docs/release/migration-runbook.md` [OBSERVED doc]); data preserved |
| Docs | Each PR updates the relevant file in this folder and adds a release note under `docs/release/` following the existing PR-note style |

## Dependency graph

```mermaid
flowchart LR
  CN01[CN-01 Identity + public shell] --> CN02[CN-02 Business profiles]
  CN02 --> CN03[CN-03 Direct requests]
  CN03 --> CN04[CN-04 Communication]
  CN03 --> CN05[CN-05 Quotations + conversion]
  CN04 --> CN05
  CN02 --> CN06[CN-06 Geospatial discovery]
  CN05 --> CN07[CN-07 Regional marketplace]
  CN06 --> CN07
  CN05 --> CN08[CN-08 Reputation]
  CN07 --> CN09[CN-09 Production readiness]
  CN08 --> CN09
```

Blockers per PR refer to [07](07-shared-integration-decisions-and-blockers.md).

---

## CN-01 — Identity and public shell

**Goal.** A visitor opens the app or `/explorar`, sees the map shell, chooses
a region, gets a durable guest party on first write, can verify an email,
create/sign in to a consumer account with atomic migration, and still reaches
professional login in one tap.

**Depends on.** T-01, T-02 decided; B-02 (map tiles) decided; B-04
(attestation) decided or soft-fail accepted; B-06 consumer terms draft.

| Layer | Scope |
|---|---|
| DB | `connect_parties`, `connect_sessions`, `connect_accounts`, `connect_contact_challenges`, `connect_party_merges`, `connect_idempotency_records`, `connect_events`; RLS keys + helper functions; definer functions for refresh, challenge, account lookup, merge |
| Backend | `connect/identity` module; `CONNECT_PARTY` actor in `RequestContext` and JWT guard (separate guard, separate key derivation); party idempotency interceptor; `/connect/config`, `/connect/taxonomy`, `/connect/regions/resolve`, `/connect/sessions/*`, `/connect/me*`, `/connect/recovery/*`, `/connect/accounts/*`; `connect_events` worker skeleton (lease, retry, purge job) |
| Web | `/explorar` shell with map (empty state), region selector, `/conta`; BFF `/api/connect/[...path]` + cookie; CSP for tiles; landing CTA behind flag |
| Mobile | Router changes (05 §2.1), `StatefulShellRoute` with four tabs, `ConnectRuntime`, map with styles, location permission flow, region selection, Conta tab with professional access card and workspace shortcut; Toolkit tab placeholder per T-01 |

**Contracts.** 02 §2, §3; error codes `CONNECT_DISABLED`,
`CONNECT_WRITES_PAUSED`, `CONNECT_SESSION_*`, `CONNECT_CHALLENGE_INVALID`,
`CONNECT_RATE_LIMITED`.

**Acceptance criteria.**
- Flags off: mobile unauthenticated launch lands on `/login`; web `/` and all
  routes unchanged; existing E2E and widget suites pass unchanged.
- Flags on: unauthenticated launch lands on `/explorar`; professional session
  still lands on `/inicio`; portal session on `/cliente`.
- Guest session created only on first write; refresh rotation and reuse
  detection behave per 04 §3.2.
- Saving a preferred region persists server-side and survives reinstall only
  after email verification + recovery.
- Account sign-up attaches to the current party (no row moves); sign-in to an
  existing account merges atomically; replaying the merge is a no-op.
- Professional login from Conta works with biometrics as today; workspace
  shortcut opens `/inicio` without re-login.
- Party token rejected on internal routes and vice versa.

**Failure states.** Attestation unavailable (soft-fail → `low_trust`); email
provider down (challenge queued, UI says "Enviamos assim que possível");
map style unreachable (list-only mode); Redis down (PostgreSQL rate limits).

**Focused tests.** Session rotation/reuse unit + HTTP; merge function E2E
across all identity tables; RLS: party cannot read another party; router
widget tests for the five redirect rules (extend
`mobile/test/security/router_boots_test.dart` [OBSERVED]); web Playwright:
explore → set region → reload keeps region.

**Flags.** `CONNECT_PUBLIC_ENABLED`, `CONNECT_GUEST_WRITE_ENABLED`.

**Rollback.** Flags off; mobile falls back to `/login` from server config,
so no app release is required to disable.

---

## CN-02 — Business profiles

**Goal.** A company with `CONNECT_MARKETPLACE` publishes a profile per
business unit; visitors see it as a marker and as a public page.

**Depends on.** CN-01; B-05 (which plans include Connect); B-06 provider terms;
T-04 taxonomy alignment (can proceed with Connect taxonomy v1).

| Layer | Scope |
|---|---|
| DB | `connect_business_profiles`, `connect_profile_services`, `connect_coverage_areas`, `connect_profile_publications`, `connect_saved_providers`; `PlanCapability.CONNECT_MARKETPLACE`; `connect.profile.*` permissions + role migration |
| Backend | `connect/profiles` (draft, publish/pause/resume, preview, live eligibility function); simple bbox discovery on `base_lat/lng` (D-09 fallback) for the map; public profile endpoint; saved providers |
| Web | `/connect/perfil` editor with checklist and preview; `/empresas/[slug]` SSR; markers on `/explorar` |
| Mobile | Markers, company summary sheet, profile screen, save provider |

**Acceptance criteria.**
- Publishing fails with `CONNECT_PROFILE_INCOMPLETE` listing missing items.
- Public endpoint returns only publication snapshot fields; approximate
  profiles never expose exact coordinates.
- Suspending the org (ORB-NX-03 command) hides the profile on the next query
  without waiting for any job.
- Losing the capability hides the profile; restoring shows it again.
- A member of unit B cannot edit unit A's profile.

**Failure states.** Logo upload rejected (existing upload errors);
slug collision (suggest alternative); publication while suspended (refused).

**Focused tests.** Publication snapshot mapper test (no private field leaks);
eligibility function E2E with suspended org and expired subscription; RLS for
profile drafts across orgs/units; SSR page renders without party cookie.

**Flags.** `CONNECT_PUBLIC_ENABLED` (reads), company editor visible only with
capability.

**Rollback.** Flag off hides public pages; company editor hidden; data kept.

---

## CN-03 — Direct requests

**Goal.** A guest sends a request to one company; the company sees it in its
opportunity inbox with L1 data and can decline; the consumer follows status.

**Depends on.** CN-02; B-06 consumer terms final; encryption helper confirmed.

| Layer | Scope |
|---|---|
| DB | `connect_requests`, `connect_request_sites`, `connect_request_attachments`, `connect_request_recipients`, `connect_media` (images), `connect_party_notifications`, `connect_party_installations` |
| Backend | `connect/requests` (submit, revise, cancel, expire), recipient lifecycle (view, decline, expire), media upload for images (reuse image optimization), company notifications via existing `Notification`, party notifications + push |
| Web | Request wizard (`/explorar` → dialog/drawer), `/pedidos`, `/pedidos/[id]`; company `/connect/oportunidades` inbox + detail |
| Mobile | Request wizard, Pedidos tab, request detail; owner-area Oportunidades list/detail |

**Acceptance criteria.**
- Submission is idempotent; per-party and per-IP quotas enforced.
- Recipient sees L1 only; site table unreadable by the company (RLS test).
- Decline and expiry update the consumer view and send a notification.
- Cancel by consumer moves recipients to `CANCELLED`.
- Company without `connect.opportunities.read` sees nothing; technician
  roles see nothing by default.

**Failure states.** Target profile became ineligible during the wizard
(`CONNECT_PROVIDER_INELIGIBLE`, suggest others); image rejected; push token
invalid (inbox still updated).

**Focused tests.** Request state machine unit tests; X-02, X-04, X-05, X-09
RLS cases; expiry job idempotency; wizard widget test; Playwright: guest sends
direct request, company declines, consumer sees "Recusado".

**Flags.** `CONNECT_REQUESTS_ENABLED`.

**Rollback.** Flag off: no new requests, inbox read-only.

---

## CN-04 — Communication

**Goal.** Consumer and each recipient company talk in a private thread with
text, images and (flagged) audio; both sides get notified.

**Depends on.** CN-03; B-08 (audio recorder dependency and transcoding
decision).

| Layer | Scope |
|---|---|
| DB | `connect_threads`, `connect_messages`, `connect_reports`; audio fields on `connect_media` |
| Backend | `connect/messaging` (send idempotent by `client_message_id`, cursor polling with ETag, read markers), media audio validation (container/codec/duration), reports intake, message rate limits, thread state transitions on request events |
| Web | Thread panel on consumer request detail and company opportunity |
| Mobile | Thread screen (consumer and owner area), image send, audio record/playback behind flag, report action |

**Acceptance criteria.**
- One thread per recipient; non-selected companies become read-only after
  award; X-01-style test for threads.
- Duplicate sends with the same `client_message_id` produce one message.
- Polling returns `304` when nothing changed.
- Audio > 120 s or > 3 MB rejected with `CONNECT_MEDIA_REJECTED`.
- Reported message visible to moderator through the audited function only.

**Failure states.** Offline send (queued locally per thread, retried with the
same `client_message_id`); media upload interrupted (resumable from
`PENDING`); push nudge lost (polling still converges).

**Focused tests.** Thread RLS matrix; idempotent send; audio validator unit
tests with fixtures; widget test for composer states.

**Flags.** `CONNECT_MESSAGING_ENABLED`, `CONNECT_AUDIO_ENABLED`.

**Rollback.** Flags off: threads read-only, audio upload refused.

---

## CN-05 — Quotations and conversion

**Goal.** Companies send typed, validated quotations with revisions;
consumers compare, counteroffer, and accept exclusively after the account
step; the company converts the engagement into ERP customer, quote and
service order.

**Depends on.** CN-03 (CN-04 for negotiation messages); T-02 account decision
applied (CN-01).

| Layer | Scope |
|---|---|
| DB | `connect_quotes`, `connect_quote_revisions`, `connect_counteroffers`, `connect_engagements`, pricing policy and quote draft tables (tenant zone); `connect.quotes.*`, `connect.engagements.convert` permissions |
| Backend | `connect/quotes` (draft, validate, submit, revise, withdraw, counteroffer), deterministic validator `connect.quote-validation.v1`, pricing policy CRUD, `connect/engagements` (accept with exclusivity, cancel, conversion preview, convert using existing customer/quote/operation services, ERP progress projection) |
| Web | Quote composer with validation panel; consumer comparison, proposal detail, counteroffer, accept with account step; company engagement + conversion wizard; pricing policy page |
| Mobile | Consumer comparison, proposal detail, counteroffer, accept + account step, engagement tracking; owner-area simple quote (inspection / fixed price from catalog) |

**Acceptance criteria.**
- Validator is pure: same input → same findings (property test).
- Guest accept returns `CONNECT_ACCOUNT_REQUIRED` and changes nothing; after
  upgrade the same key creates exactly one engagement.
- Concurrent accepts on two quotes of one request → one engagement (X-10).
- Accepting a stale revision → `CONNECT_QUOTE_REVISION_STALE`.
- Provider suspended before accept → `CONNECT_PROVIDER_INELIGIBLE` (X-11).
- Non-selected companies see `NOT_SELECTED`, lose L1, keep their own quote.
- Conversion creates customer (or links within own tenant), ERP quote
  `APPROVED` with copied items, optional operation; replay returns the same
  IDs; partial failure leaves nothing.
- ERP operation status changes appear in the consumer tracking screen.

**Failure states.** Customer match ambiguous (operator must choose);
operation creation blocked by plan limit (`SERVICE_ORDERS_CREATED` ceiling
[OBSERVED resource]) → conversion stops before any write and reports the
limit; company cancels after acceptance (consumer notified, request
`CANCELLED`, consumer can create a new request prefilled).

**Focused tests.** Quote state machine; validator table tests per finding
code; acceptance concurrency E2E; conversion E2E inside RLS with existing
services; Playwright: full journey request → quote → counteroffer → revision →
accept with sign-up → convert.

**Flags.** `CONNECT_QUOTES_ENABLED`.

**Rollback.** Flag off: quotes read-only; confirmed engagements and ERP
records remain valid.

---

## CN-06 — Geospatial discovery

**Goal.** Coverage-aware, ranked discovery with clustering, filters and
"atende meu endereço".

**Depends on.** CN-02; **B-03** (PostGIS image) for the `postgis` backend;
the `bbox` backend ships regardless.

| Layer | Scope |
|---|---|
| DB | If approved: `CREATE EXTENSION postgis`, `geography` columns, GiST indexes on profile base and coverage. Otherwise: B-tree on `(base_lat, base_lng)` and coverage bbox columns |
| Backend | `GeoIndex` port with `BboxGeoIndex` and `PostgisGeoIndex`; coverage containment; ranking (01 §9) with `rank_explanation`; viewport query limits and `truncated` |
| Web | Filters, clustering, list/map sync, desktop split layout |
| Mobile | Filters sheet, clustering, "Ver como lista", coverage badge on summary |

**Acceptance criteria.**
- Both backends return the same result set on a fixture of 2 000 profiles
  (parity test), within p95 300 ms at origin.
- Profiles whose coverage does not contain the point are excluded from
  "Atende meu endereço".
- Ranking is reproducible from stored inputs.

**Failure states.** Geo backend error → list-only fallback ordered by city
match; oversized viewport → `truncated`.

**Focused tests.** Parity test; ranking unit tests; EXPLAIN check as
restricted role (pattern from `rls-pgbouncer.md` [OBSERVED]).

**Flags.** `CONNECT_GEO_BACKEND=bbox|postgis`.

**Rollback.** Switch to `bbox`; PostGIS columns unused.

---

## CN-07 — Regional marketplace

**Goal.** A verified consumer sends one request that reaches a bounded set of
eligible companies in waves.

**Depends on.** CN-05, CN-06; commercial decision on regional eligibility per
plan (B-05).

| Layer | Scope |
|---|---|
| Backend | Distribution worker on `connect_events`: eligibility, ranking, wave 1 (≤ 3), wave 2 (≤ 5 total), capacity checks, `UNSERVED` handling; per-category regional limits; company opt-in `accepts_regional` |
| Web/Mobile | Regional entry from collapsed sheet; consent copy; recipients appear as they are dispatched; company inbox "Regional" badge |

**Acceptance criteria.**
- Never more than 5 recipients; no company receives the same request twice.
- Wave 2 only when fewer than 2 quotes after the window.
- Suspended or capped companies are skipped and the skip reason is recorded.
- Regional request without verified email → `CONNECT_CONTACT_VERIFICATION_REQUIRED`.
- Competitors cannot learn the number or identity of other recipients.

**Failure states.** No eligible companies → `UNSERVED` immediately with
guidance; worker crash mid-wave → `(request_id, wave)` uniqueness makes rerun
safe.

**Focused tests.** Distribution unit tests with deterministic fixtures;
worker idempotency E2E; X-02 for regional.

**Flags.** `CONNECT_REGIONAL_ENABLED`.

**Rollback.** Flag off: regional entry hidden; in-flight regional requests
continue to completion.

---

## CN-08 — Reputation

**Goal.** Verified reviews from completed engagements, company replies,
reporting and moderation.

**Depends on.** CN-05 (completed engagements); moderation operating model
(B-09).

| Layer | Scope |
|---|---|
| DB | `connect_reviews`; aggregate columns on publications (refreshed by event) |
| Backend | Review submission window, publication hold, aggregates (Bayesian), reply, moderation commands via platform authority, `audit_logs` entries |
| Web | Profile reviews, company `/connect/avaliacoes`, platform moderation queue in existing `/plataforma` area |
| Mobile | Review prompt after completion, reviews on profile |

**Acceptance criteria.**
- Only the engaged account party can review, once, within 30 days.
- Hidden reviews leave aggregates within one event cycle.
- Party erasure anonymizes the review author.

**Focused tests.** Eligibility rules; aggregate recompute; moderation access
audit (X-15).

**Flags.** `CONNECT_REVIEWS_ENABLED`.

**Rollback.** Flag off hides reviews and aggregates; data kept.

---

## CN-09 — Production readiness

**Goal.** Make Connect operable in production.

| Area | Deliverable |
|---|---|
| Load | Discovery and request submission load test at 10× expected launch traffic; PgBouncer pool review (`docs/release/operacao-etapa-04.md` gate [OBSERVED]) |
| Security | AppSec review of Connect (format of `docs/release/appsec-review-2026-11-25.md` [OBSERVED]); WAF rules for Connect routes; attestation enforced (leave soft-fail) |
| Privacy | Data export endpoint; erasure job verified; retention jobs live; DPIA sign-off |
| Observability | Funnel dashboards (no PII), alerts on distribution backlog, outbox age, session reuse spikes |
| Runbooks | Release, rollback, flag matrix, moderation SOP, incident playbook for abuse waves |
| Store | Store listing updates (privacy labels for location and contact), app review notes for guest mode |
| Backup/restore | Restore drill including Connect tables; Redis snapshot discard rule [OBSERVED hot path note] |

**Acceptance criteria.** All CN flags can be flipped independently in staging
with the documented effects; restore drill passes; AppSec findings at
High/Critical closed.

**Rollback.** Not applicable (operational PR).
