# Shared integration decisions and blockers

Status: updated by CN-00.A (2026-12-17). Toolkit (Codex) still has no code
or documents in the repository; items marked *Codex* need its confirmation
against the delivered contract ([09](09-shared-party-identity-contract.md)).

## 1. Decisions with Toolkit

| ID | Topic | Decision | Status |
|---|---|---|---|
| T-01 | Shell ownership | Connect owns the mobile Public App Shell (router, tabs, `PartyRuntime`). Opus builds **all** frontend, including Toolkit screens in Flutter and any Toolkit web screens; Codex builds only the Toolkit backend | **Approved** |
| T-02 | Public identity | Party is the Orbit-wide public identity, implemented in CN-01; Toolkit consumes contract `party-identity 1.0.0` | **Approved** — Codex to review 09 before CN-01 |
| T-03 | Professional access to Toolkit | Existing internal JWT + a Toolkit-owned `PlanCapability`/permissions (ADR-006 two gates) | Proposed — *Codex* |
| T-04 | Taxonomy | One code-owned taxonomy module (`backend/src/contracts/taxonomy/`): Connect owns service categories; Toolkit may extend equipment types; shared IDs | Proposed — *Codex* |
| T-05 | RLS context keys | Party keys are appended in CN-01. Toolkit keys, if any, are appended after them in a coordinated PR; existing order never changes | Proposed — *Codex* |
| T-06 | Migrations | Prefix `party_`/`connect_`/`toolkit_`; never edit the other owner's migration; PostGIS schema/extension created once in CN-01 | **Approved** |
| T-07 | Async without organization | Shared `party_jobs` queue (09 §3), queue names per product | **Approved** |
| T-08 | Media | Shared storage providers and image pipeline; separate tables per product | Proposed — *Codex* |
| T-09 | Push for the public | Shared `party_installations` and `party_notifications` (`product` column) | **Approved** |
| T-10 | Deep links | Connect/Opus owns `.well-known` association files; Toolkit paths added through reviewed PRs | **Approved** |
| T-11 | Toolkit backend → frontend contract | Codex publishes Toolkit read models and endpoints in the repository's contract style (read models + mappers, public error codes) so Opus can build Toolkit screens; mobile mirror in `toolkit_contracts.dart` | **Needed** — *Codex* |
| T-12 | Toolkit anonymous reads | Toolkit public content served with `@PartyRoute({ optional: true })`, no forced session | **Approved** (contract rule) |
| T-13 | Toolkit geodata | If Toolkit needs location, it uses the same PostGIS schema and owned-data rules (ADR-014); no external POI | **Approved** |

## 2. Blockers and prerequisites

| ID | Blocker | Needed by | Recommended resolution |
|---|---|---|---|
| B-01 | Codex review of contract 09 | CN-01 start | Written sign-off recorded in this table |
| B-02 | Mapbox account, Studio styles *Orbit Light*/*Orbit Dark*, tokens per platform and environment, CI download token | CN-01 | Account owned by AllBlue Labs with MFA; styles reviewed for contrast; tokens per 10 §3 |
| B-03 | PostGIS image for CNPG **17.12** with PostGIS 3.6.x in a variant compatible with today's `standard` image; Debian PostGIS image for compose; PGDG package for the backup image | CN-01 | Verify tag and digest in `ghcr.io/cloudnative-pg/postgis`; if 17.12 is not yet published, use the nearest 17.x minor (minor update, no major change) and record it |
| B-04 | App attestation (Play Integrity, App Attest) | CN-01 (soft-fail), CN-09 (enforced) | Native setup; soft-fail as `low_trust`. The existing Turnstile service (`origin/staging`) protects web registration only and does not apply to the mobile Party |
| B-05 | Commercial packaging of `CONNECT_MARKETPLACE` and regional distribution | CN-02 / CN-07 | Proposal: Professional+ includes direct; regional in Professional+ |
| B-06 | Legal: public terms, privacy notice (including Mapbox telemetry and location), provider terms, review policy, DPIA, retention | Drafts for staging in CN-01; **published versions are a production release gate (D-23)** | Legal owner |
| B-07 | Phone/SMS verification | — | Deferred; email only |
| B-08 | Audio pipeline and scanning | CN-04 | Native AAC/M4A, server validation; audio stays flagged until scanning decision |
| B-09 | Moderation operations | CN-08 | Platform admins in `/plataforma`; SLA 2 business days |
| B-10 | Dark theme scope | CN-01 | Public App Shell first |
| B-11 | Store privacy labels | CN-09 | Update before first production flag-on |
| B-12 | Mapbox temporary-geocoding terms vs. persisting a user-confirmed pin after a geocoding camera jump | CN-03 (if geocoding enabled) | Legal review of Mapbox ToS; until then require explicit pin adjustment/confirmation and keep `CONNECT_GEOCODING_ENABLED` off in production |
| B-13 | Mapbox pricing above 25 000 MAU and when an MAU is counted (app open vs. SDK init) | Before production launch | Confirm with Mapbox; update 10 §7 |
| B-14 | Integration base | CN-01 start | Integrator brings the CN-00.A tip up to `origin/staging` (68 commits ahead of the audit baseline); no merge or rebase done here |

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
| Professionals using Toolkit through the public shell | Allowed read-only; professional Toolkit features use the internal JWT (T-03) |
