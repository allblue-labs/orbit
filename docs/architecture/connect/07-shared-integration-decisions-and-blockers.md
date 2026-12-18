# Shared integration decisions and blockers

Status: revised in CN-01 (2026-12-17). Codex works on the Toolkit in its own
worktree; nothing of it is integrated in this branch.

## 1. Decisions with Toolkit (revised)

| ID | Topic | Decision | Status |
|---|---|---|---|
| T-01 | Shell ownership | Connect owns the mobile public shell (router, tabs). Opus builds all frontend; Codex builds only the Toolkit backend | **Approved** |
| T-02 | Public identity | **Toolkit does not use Party.** Party is Connect-only (contract `party-identity 2.0.0`, ADR-013 revised) | **Approved (CN-01)** — replaces the CN-00.A decision |
| T-03 | Access to Toolkit | Authorized professionals of companies with a valid 15-day trial or a subscription that grants the feature (Essencial included), through existing auth, organization context, RBAC and entitlements | **Approved (CN-01)** |
| T-04 | Taxonomy | One code-owned taxonomy module; Connect owns service categories; Toolkit may extend equipment types | Proposed — *Codex* |
| T-05 | RLS context keys | CN-01 appended `app.party_id` as the **last** entry of `CONTEXT_KEYS`. Any Toolkit key is appended after it in a coordinated PR | **Needs Codex check** at integration |
| T-06 | Migrations | Prefix `party_`/`connect_`/`toolkit_`; never edit the other owner's migration. Order: `20261217120000`, `20261217121000`, **`20261217122000_cn01a_require_shared_extensions`** (Opus), then Codex's `20261217173000_toolkit_foundation` (TK-01) and `20261217190000_toolkit_acquisition` (TK-02). Toolkit migrations never `CREATE EXTENSION` ([12 §3](12-postgresql-shared-image-contract.md)) | **Approved**; order validated locally in CN-01.A |
| T-07 / T-09 / T-12 | Shared `party_jobs`, `party_installations`/`party_notifications`, `@PartyRoute({ optional })` for Toolkit | **Withdrawn** — no shared abstraction for a hypothetical consumer | Removed |
| T-08 | Media | Shared storage providers; separate tables per product | Proposed — *Codex* |
| T-10 | Deep links | Opus owns `.well-known` files; Toolkit paths through reviewed PRs | **Approved** |
| T-11 | Toolkit backend → frontend contract | Codex publishes read models and endpoints in the repository's contract style | **Needed** — *Codex* |
| T-13 | Toolkit geodata | If needed, same PostGIS schema and owned-data rules (ADR-014) | **Approved** |
| T-14 | Toolkit tab in the public shell | Benefits + "Experimentar grátis por 15 dias" (existing sign-up flow) + "Já sou cliente Orbit" (existing login). No Toolkit feature, backend or frontend in CN-01 | **Delivered (CN-01)** |
| T-15 | Database image and extensions | One image `orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1` for database, restore, backup, staging, local and CI; schemas `postgis` and `extensions`; qualified usage ([12](12-postgresql-shared-image-contract.md)) | **Decided (CN-01.A)** — Codex uses the same image; acknowledgement pending |

## 2. Blockers and prerequisites

| ID | Blocker | Needed by | Recommended resolution |
|---|---|---|---|
| B-01 | Codex review of contract 09 | — | **Closed**: Toolkit no longer consumes Party |
| B-02 | Mapbox account, Studio styles *Orbit Light*/*Orbit Dark*, tokens per platform and environment | CN-01 | **Partially closed (CN-01.A):** styles published and rendered with a real `pk.` token on iOS simulator and Android emulator. Pending: tokens per platform/environment (10 §3), URL/package restrictions |
| B-03 | One image strategy for PostGIS/pgvector/pg_trgm (T-15) | Before PostGIS in staging/production | **Closed on design (CN-01.A):** contract 12, image built reproducibly and validated locally. Rollout (publish, staging, production window) is B-17 |
| B-04 | App attestation (Play Integrity, App Attest) | Before public activation | **Native integration delivered (CN-01.A)**; bridges exercised on emulator (`API_NOT_AVAILABLE`, −1) and simulator (`UNSUPPORTED`) with no simulated proof. Pending external: Google Cloud project linked in Play Console + service account (`PARTY_PLAY_INTEGRITY_*`, `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER`), Apple App Attest capability/entitlement + `PARTY_APP_ATTEST_*`, **real-device homologation (gate)** — 09 §7.1 |
| B-05 | Commercial packaging of `CONNECT_MARKETPLACE` and regional distribution | CN-02 / CN-07 | **Provisional in CN-02:** every plan in force carries `CONNECT_MARKETPLACE` (`OPERACIONAL` set in `plan-catalog.ts`; route keys `connect.profile.*`). Restricting to an offer = remove it there and from the plan routes. Product must confirm before production; regional distribution still open (CN-07) |
| B-06 | Legal: public terms, privacy notice (including Mapbox telemetry and location), provider terms, review policy, DPIA, retention | Drafts for staging in CN-01; **published versions are a production release gate (D-23)** | Legal owner |
| B-07 | Phone/SMS verification | — | Deferred; email only |
| B-08 | Audio pipeline and scanning | CN-04 | Native AAC/M4A, server validation; audio stays flagged until scanning decision |
| B-09 | Moderation operations | CN-08 | Platform admins in `/plataforma`; SLA 2 business days |
| B-10 | Dark theme scope | CN-01 | Public App Shell first |
| B-11 | Store privacy labels | CN-09 | Update before first production flag-on |
| B-12 | Temporary geocoding terms | — | **Closed**: geocoding is not used (ADR-014 revised) |
| B-13 | Mapbox pricing and when an MAU is counted | Before production launch | **Prices confirmed** (official tiers, 10 §7.1). MAU counting at SDK init verified statically in the app; confirm with Mapbox from the account dashboard after the first homologation builds |
| B-14 | Integration base | CN-01 start | **Closed**: CN-01 branch merged `origin/staging` (`57962e98`) cleanly |
| B-15 | Mapbox homologation | Before any map is declared validated | **Validated in iOS simulator and Android emulator (CN-01.A):** Orbit Light/Dark, theme switch with the tab open, GeoJSON clusters from local fixtures, manual city, on-demand location prompt, attribution ([evidence](evidence/cn-01a/)). Pending: physical devices; location dot after permission |
| B-16 | E-mail delivery for Party account codes | Before enabling accounts | Code goes through the existing `EmailService` (Amazon SES, transactional sender, suppression and outbound tracking) — verified up to the SES client. Pending: SES credentials and a test send in an authorized environment |
| B-17 | Database image rollout | **Before deploying any branch that contains `20261217122000`** to staging or production | Publish the image, rebuild `orbit-backup`, then 12 §7.2 (staging) and §7.3 (production, maintenance window). The migration fails on purpose on images without the extensions |

## 3. Removed from the CN-00 draft

| Item | Reason |
|---|---|
| Web public discovery, `/explorar` and `/empresas/[slug]` on web, party BFF and cookie, web CSP for tiles | ADR-015 |
| MapLibre + self-hosted PMTiles (old B-02) | ADR-014 |
| `bbox` geo fallback and `CONNECT_GEO_BACKEND` flag | PostGIS is definitive |
| Municipality coverage (IBGE codes) and region resolve endpoint | Requires external boundary data; coverage is drawn on mobile |
| `connect_events`, `connect_request_attachments`, Connect-specific identity tables (`connect_parties`, `connect_sessions`, …) | Replaced by shared Party infrastructure and `connect_media.scope` |
| Turnstile for web guest issuance | No web guest journey |

## 4. Open questions with defaults

| Question | Default |
|---|---|
| Business (CNPJ) consumers | Allowed; CNPJ collected at ERP conversion |
| Phone before engagement | No (L2 only after engagement) |
| Indicative prices binding | No |
| Re-open expired request | No; "Pedir novamente" prefilled |
| Portal customer sees Connect history | Not this cycle |
| Professional also a Party on the same device | Yes, two identities (D-18) |
| Profile share links | Deferred: would require a public web page (ADR-015) |
| Toolkit in the public shell | Benefits and CTAs only; Toolkit itself requires a professional session (T-03) |
