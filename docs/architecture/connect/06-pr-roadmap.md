# Connect PR roadmap — CN-01 to CN-09

Status: approved direction (CN-00.A). Each PR is a vertical slice with
backend and the applicable surface: **mobile** for public and location
features, **web** for professional management (ADR-015). Flags default off;
with flags off, existing behaviour is unchanged.

## 0. Rules for every CN PR

| Rule | Detail |
|---|---|
| Branching | From CN-03 on, each PR branches from **`integration/connect`** (or from the previous CN branch built on it) and targets it; `origin/staging` and `infra/*` are merged into that line (merge only, no rebase or force push). Connect reaches `staging` only as its own release ([16](16-integration-and-independent-releases.md)). Commit and push at the end of each PR |
| Migrations | Additive: new tables, functions, policies, the `postgis` schema/extension (CN-01 only). No change to existing columns or policies except appending RLS keys (09 §4.1) |
| RLS | New tables `ENABLE` + `FORCE`; one cross-tenant/party matrix E2E spec, extended per PR |
| Contracts | Read models + mappers; `contracts:sync`; mobile mirrors `party_contracts.dart`, `connect_contracts.dart`; `contracts:guard`, `lint:public-errors` pass [OBSERVED scripts] |
| Tests | Focused: domain unit tests, RLS specs per table group, HTTP specs per controller, Flutter widget tests for new screens, Playwright only for new **web professional** journeys |
| Legal gate | No public flag enabled in production before terms and privacy are published (D-23) |
| Rollback | Flag off, then previous application image if needed; forward-only migrations [OBSERVED `docs/release/migration-runbook.md`]; PostGIS image never rolled back after the extension exists (10 §4.5) |
| Docs | Update this folder + release note in `docs/release/` |

```mermaid
flowchart LR
  CN01["CN-01 Party + PostGIS + real mobile map"] --> CN02["CN-02 Profiles, coordinates, coverage"]
  CN02 --> CN03["CN-03 Direct requests"]
  CN03 --> CN04["CN-04 Communication"]
  CN03 --> CN05["CN-05 Quotations + conversion"]
  CN04 --> CN05
  CN02 --> CN06["CN-06 Advanced mobile discovery"]
  CN05 --> CN07["CN-07 Regional distribution + matching"]
  CN06 --> CN07
  CN05 --> CN08["CN-08 Reputation"]
  CN07 --> CN09["CN-09 Production readiness"]
  CN08 --> CN09
```

---

## CN-01 — Public identity, PostGIS foundation and real mobile map

> **CN-01 as delivered (2026-12-17).** Scope was reduced by the CN-01
> decisions: Party is Connect-only (no participant registry, `party_jobs`,
> notifications or idempotency records); no geocoding or CEP proxy; no
> taxonomy endpoint yet; PostGIS migration is conditional and the image switch
> waits for the shared decision with Codex (10 §4.4); the shell is compiled
> only with `ORBIT_CONNECT_SHELL=true`; no custom telemetry switch. See
> [11](11-cn01-completion-report.md) for what was built and validated.

**Goal.** The Party identity exists for Connect; the
database has PostGIS on PostgreSQL 17; the mobile app shows the Public App
Shell with a real Mapbox map, theme-aware styles, region selection and
professional access.

**Depends on.** Contract 09 reviewed by Codex; Mapbox account, styles and
tokens (B-02); PostGIS image availability (B-03); attestation decision (B-04);
legal drafts for staging (B-06).

| Layer | Scope |
|---|---|
| Infra-in-repo | Backup image gains PostGIS packages; compose `POSTGRES_IMAGE` default switches to the PostGIS image; CNPG manifest updated to the PostGIS image (applied by operators in a window, 10 §4.4) |
| DB | `postgis` schema + extension; `party_*` tables (09 §3); RLS keys and helpers; definer functions (refresh lookup, challenge consume, account lookup, merge orchestration); provisioning and integrity scripts aware of `postgis` |
| Backend | `PartyModule`: guard, decorators, `RequestContext` additions, endpoints (09 §5), `party_jobs` worker, participant registry, notifications, idempotency; `/connect/config`, `/connect/taxonomy`; Connect participant (saved providers table only) |
| Mobile | Router rules (05 §2.1), `StatefulShellRoute` with four tabs, `PartyRuntime`, `mapbox_maps_flutter` with Orbit Light/Dark, lazy SDK init, ornaments, telemetry switch, location permission flow, typed region + CEP proxy, Conta tab with professional access and workspace shortcut, Toolkit tab entry |
| Web | None for consumers. Contract types synced only |

**Acceptance criteria.**
- Flags off: unauthenticated mobile launch lands on `/login`; web unchanged;
  existing suites pass.
- Flags on (staging): unauthenticated launch shows the map at `/explorar`;
  professional session lands on `/inicio`; portal session on `/cliente`.
- `SELECT postgis_full_version()` works in local, staging and the restore
  verification DB; PostgreSQL major is 17 everywhere; PostGIS minor is
  identical everywhere.
- RLS invariant check passes; `postgis.spatial_ref_sys` is read-only for
  runtime roles.
- Anonymous Explorar creates no Party session; the first write creates one.
- Refresh rotation and reuse detection; account attach and atomic merge with
  replay safety; merged source token rejected.
- Map: theme switch keeps the same map instance; attribution visible in all
  detents; telemetry opt-out persists.
- No Mapbox token in the repository; per-platform tokens injected at build.

**Failure states.** Mapbox style unreachable → list placeholder; attestation
unavailable → `low_trust` session; email provider down → challenge queued;
Redis down → PostgreSQL rate limits.

**Focused tests.** Party rotation/merge E2E; RLS party isolation; router
widget tests (extend `mobile/test/security/router_boots_test.dart`
[OBSERVED]); PostGIS smoke migration test on the restore image.

**Flags.** `PARTY_IDENTITY_ENABLED`, `CONNECT_PUBLIC_ENABLED`.

**Rollback.** Flags off (server-driven, no app release needed). Database
image stays on PostGIS.

---

## CN-02 — Business profiles, coordinates and service areas

> **Delivered (2026-12-17)** on `feat/cn-02-presenca-comercial`. Implemented
> contract: [14](14-cn02-business-profiles-contract.md); report:
> [15](15-cn02-completion-report.md). Differences from this plan (no Redis
> viewport cache, no saved providers, `/connect` web route, approximate
> reference regions, provisional B-05) are listed in 14 §10.

**Goal.** A company with `CONNECT_MARKETPLACE` manages its profile on web,
sets its base location and coverage on mobile, publishes, and appears on the
public map.

**Depends on.** CN-01; commercial packaging (B-05); provider terms (B-06).

| Layer | Scope |
|---|---|
| DB | `connect_business_profiles` (geography base/display), `connect_profile_services`, `connect_coverage_areas` (geography polygons), `connect_profile_publications`, `connect_saved_providers`; `PlanCapability.CONNECT_MARKETPLACE`; `connect.profile.*` permissions incl. `connect.profile.location.manage`; role migration |
| Backend | Profile draft/publish/pause/resume; location and coverage endpoints (`@Surfaces('MOBILE')`), GeoJSON validation; basic viewport GeoJSON (no ranking yet); eligibility definer; discovery version counter; Redis viewport cache |
| Web | `/connect/perfil` editor with checklist (location/coverage status as text), preview, publish |
| Mobile | Owner area: location pin picker, GPS with accuracy gate, radius and polygon coverage editor; public: markers from GeoJSON with clustering, company summary, profile screen with coverage, save provider |

**Acceptance criteria.**
- Web call to location/coverage write returns `403` (surface).
- Publish fails with `CONNECT_PROFILE_INCOMPLETE` while location or coverage is
  missing.
- Invalid polygons rejected with `CONNECT_LOCATION_INVALID`.
- Approximate profiles never expose `base_location` in any public response.
- Suspending the org or losing the capability hides the profile within one
  cache TTL (≤ 60 s) and immediately for commercial actions.
- Unit B member cannot edit unit A's profile.

**Focused tests.** Publication snapshot mapper (no private fields);
coverage validation unit tests; PostGIS viewport and coverage queries with
`EXPLAIN` as restricted role; cache key versioning test; widget tests for
pin picker and coverage editor.

**Flags.** `CONNECT_PUBLIC_ENABLED`.

**Rollback.** Flag off hides discovery; drafts kept.

---

## CN-03 — Direct requests

**Goal.** A guest sends a request to one company with a pinned site; the
company sees it on web and mobile with L1 data and can decline.

| Layer | Scope |
|---|---|
| DB | `connect_requests` (L1 geography), `connect_request_sites` (pin + encrypted text), `connect_request_recipients`, `connect_media` (images) |
| Backend | Submit/revise/cancel/expire; coverage check of the site for the target; recipient lifecycle; image upload; company `notifications`; `party_notifications` + push |
| Mobile | Wizard with address + pin picker; Pedidos tab; owner-area opportunities |
| Web | `/connect/oportunidades` inbox and detail |

**Acceptance criteria.** Idempotent submission; quotas; site table unreadable
by companies before engagement; L1 derived in PostGIS; direct request to a
company whose coverage does not include the site is refused with a clear
message; decline/expiry visible to the consumer.

**Focused tests.** State machine; X-02, X-04, X-05, X-09; Playwright (web):
company sees and declines an opportunity seeded through the API.

**Flags.** `CONNECT_REQUESTS_ENABLED`, `CONNECT_GEOCODING_ENABLED` (optional).

**Rollback.** Flags off.

---

## CN-04 — Communication

**Goal.** Private thread per recipient with text, images and (flagged) audio.

| Layer | Scope |
|---|---|
| DB | `connect_threads`, `connect_messages`, `connect_reports`; audio fields on `connect_media` |
| Backend | Idempotent send, cursor polling with ETag, read markers, audio validation, reports, rate limits |
| Mobile | Consumer and owner-area thread screens, image/audio, report |
| Web | Thread panel in opportunity and contract screens |

**Acceptance criteria.** One thread per recipient; non-selected threads
read-only after award; duplicate `client_message_id` → one message; `304` when
unchanged; audio limits enforced.

**Flags.** `CONNECT_MESSAGING_ENABLED`, `CONNECT_AUDIO_ENABLED`.

**Rollback.** Flags off → read-only.

---

## CN-05 — Quotations and conversion

**Goal.** Typed, validated quotations with revisions and counteroffers;
exclusive acceptance after the account step; ERP conversion.

| Layer | Scope |
|---|---|
| DB | `connect_quotes`, `connect_quote_revisions`, `connect_counteroffers`, `connect_engagements`, pricing policy and draft tables |
| Backend | Quote lifecycle, validator `connect.quote-validation.v1`, pricing policy, acceptance with exclusivity, cancellation, conversion via existing services, ERP progress projection |
| Web | Quote composer + validation panel, pricing policy, engagement + conversion wizard |
| Mobile | Consumer comparison, counteroffer, accept + account step, tracking; owner-area quick quote |

**Acceptance criteria.** Validator purity; guest accept changes nothing and
returns `PARTY_ACCOUNT_REQUIRED`; same key after upgrade creates one
engagement; concurrent accepts → one engagement; stale revision refused;
ineligible provider refused; conversion idempotent and atomic; plan limits on
service orders respected [OBSERVED `SERVICE_ORDERS_CREATED`].

**Focused tests.** Quote state machine; validator table tests; acceptance
concurrency E2E; conversion E2E; Playwright (web): composer → submit →
conversion after an API-driven acceptance.

**Flags.** `CONNECT_QUOTES_ENABLED`.

**Rollback.** Flag off → read-only; ERP records remain.

---

## CN-06 — Advanced geospatial discovery (mobile only)

**Goal.** Ranked, coverage-aware discovery with filters, "Atende meu
endereço", list/map sync and search over Orbit data.

| Layer | Scope |
|---|---|
| Backend | Ranking (01 §9) in discovery, `covers` filter, full-text search on profiles/services, `rank_explanation`, cache tuning |
| Mobile | Filters sheet, sort, list ↔ map sync, coverage badge, "Ver como lista", performance work (source updates, cancellation) |
| Web | None |

**Acceptance criteria.** p95 ≤ 250 ms on cache miss with 10 000 profiles /
50 000 areas; ≤ 30 ms on hit; ranking reproducible from stored inputs; no
external search or POI call (verified by outbound allow-list test).

**Flags.** `CONNECT_PUBLIC_ENABLED`.

**Rollback.** Revert to CN-02 viewport behaviour via config.

---

## CN-07 — Regional distribution and own matching

**Goal.** A verified Party sends one request that reaches a bounded set of
eligible companies chosen by Orbit's PostGIS matching.

| Layer | Scope |
|---|---|
| Backend | `party_jobs` distribution worker: eligibility query (coverage `ST_Covers` site), ranking, waves (≤ 3, then ≤ 5 total), capacity, `UNSERVED`, per-category limits, `accepts_regional` |
| Mobile | Regional entry, consent copy, recipients appearing as dispatched |
| Web | "Regional" badge, opt-in setting in profile |

**Acceptance criteria.** ≤ 5 recipients; no duplicates; wave 2 only when < 2
quotes; skipped companies recorded with reason; regional without verified
email → `PARTY_CONTACT_VERIFICATION_REQUIRED`; competitors cannot infer other
recipients.

**Focused tests.** Deterministic matching fixtures (including points on
polygon borders and polygons with holes); worker idempotency on
`(request_id, wave)`.

**Flags.** `CONNECT_REGIONAL_ENABLED`.

**Rollback.** Flag off; in-flight regional requests complete.

---

## CN-08 — Reputation

Verified reviews from completed engagements, company replies on web,
moderation in the existing `/plataforma` area, review prompt and display on
mobile. Acceptance: one review per engagement within 30 days; hidden reviews
leave aggregates within one job cycle; erasure anonymizes authors (Party
participant). Flag `CONNECT_REVIEWS_ENABLED`.

---

## CN-09 — Production readiness

| Area | Deliverable |
|---|---|
| Load | Discovery and submission load test at 10× launch traffic; PgBouncer review [OBSERVED `operacao-etapa-04.md`] |
| Security | AppSec review; WAF rules for `/api/v1/party/*` and `/api/v1/connect/*` write routes; attestation enforced |
| Privacy | Export and erasure verified across Connect and Toolkit participants; retention jobs |
| Geospatial ops | Restore drill with PostGIS; Mapbox usage alerts live; token rotation runbook |
| Cost | Confirm MAU counting (B-13) and update 10 §7 with real usage |
| Store | Privacy labels for location and contact; review notes for guest mode |
| Release gate | Terms and privacy published (D-23) before enabling public flags in production |
