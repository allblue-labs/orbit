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
| T-06 | Migrations | Prefix `party_`/`connect_`/`toolkit_`; never edit the other owner's migration. CN-01: `20261217120000`, `20261217121000`; Codex's local `20261217173000_toolkit_foundation` sorts after | **Approved**; Prisma schema blocks merged at integration |
| T-07 / T-09 / T-12 | Shared `party_jobs`, `party_installations`/`party_notifications`, `@PartyRoute({ optional })` for Toolkit | **Withdrawn** — no shared abstraction for a hypothetical consumer | Removed |
| T-08 | Media | Shared storage providers; separate tables per product | Proposed — *Codex* |
| T-10 | Deep links | Opus owns `.well-known` files; Toolkit paths through reviewed PRs | **Approved** |
| T-11 | Toolkit backend → frontend contract | Codex publishes read models and endpoints in the repository's contract style | **Needed** — *Codex* |
| T-13 | Toolkit geodata | If needed, same PostGIS schema and owned-data rules (ADR-014) | **Approved** |
| T-14 | Toolkit tab in the public shell | Benefits + "Experimentar grátis por 15 dias" (existing sign-up flow) + "Já sou cliente Orbit" (existing login). No Toolkit feature, backend or frontend in CN-01 | **Delivered (CN-01)** |
| T-15 | Database image and extensions | One strategy for PostGIS + pgvector + pg_trgm across database, restore and backup images ([10 §4.4](10-geospatial-stack-operations-and-costs.md)) | **Paused — shared decision** |

## 2. Blockers and prerequisites

| ID | Blocker | Needed by | Recommended resolution |
|---|---|---|---|
| B-01 | Codex review of contract 09 | — | **Closed**: Toolkit no longer consumes Party |
| B-02 | Mapbox account, Studio styles *Orbit Light*/*Orbit Dark*, tokens per platform and environment, CI download token | CN-01 | Account owned by AllBlue Labs with MFA; styles reviewed for contrast; tokens per 10 §3 |
| B-03 | One image strategy for PostGIS/pgvector/pg_trgm (T-15) | Before PostGIS in staging/production | CN-01 ships a conditional migration; version matrix to sign with Codex (10 §4.4) |
| B-04 | App attestation (Play Integrity, App Attest) | Before public activation | Backend verifiers delivered (`observe` mode, sessions `LOW`); native app integration, Google Cloud project/service account and Apple root CA configuration pending |
| B-05 | Commercial packaging of `CONNECT_MARKETPLACE` and regional distribution | CN-02 / CN-07 | Proposal: Professional+ includes direct; regional in Professional+ |
| B-06 | Legal: public terms, privacy notice (including Mapbox telemetry and location), provider terms, review policy, DPIA, retention | Drafts for staging in CN-01; **published versions are a production release gate (D-23)** | Legal owner |
| B-07 | Phone/SMS verification | — | Deferred; email only |
| B-08 | Audio pipeline and scanning | CN-04 | Native AAC/M4A, server validation; audio stays flagged until scanning decision |
| B-09 | Moderation operations | CN-08 | Platform admins in `/plataforma`; SLA 2 business days |
| B-10 | Dark theme scope | CN-01 | Public App Shell first |
| B-11 | Store privacy labels | CN-09 | Update before first production flag-on |
| B-12 | Temporary geocoding terms | — | **Closed**: geocoding is not used (ADR-014 revised) |
| B-13 | Mapbox pricing above 25 000 MAU and when an MAU is counted (app open vs. SDK init) | Before production launch | Confirm with Mapbox; update 10 §7 |
| B-14 | Integration base | CN-01 start | **Closed**: CN-01 branch merged `origin/staging` (`57962e98`) cleanly |
| B-15 | Mapbox homologation | Before any map is declared validated | Real `pk.` tokens and published styles; until then the app shows "Mapa indisponível" and the real map is **not** validated |
| B-16 | E-mail delivery for Party account codes | Before enabling accounts | Without a configured provider the API answers `503` and the app keeps the visitor session |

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
