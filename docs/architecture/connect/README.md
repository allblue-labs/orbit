# Orbit Connect — CN-00 architecture package

Integration line (2026-12-18): **`integration/connect`** = CN-02 + `origin/staging`
(Toolkit) + `infra/postgres-imagem-compartilhada`. Every next CN PR starts
there; Connect reaches `staging` only as its own release, after the Toolkit.
Strategy and evidence: [16](16-integration-and-independent-releases.md).

Status: **CN-05 delivered on branch `feat/cn-05-orcamentos`** (2026-12-19,
from `integration/connect` after the CN-04 merge, awaiting review):
structured, versioned proposals (service quote or technical visit) with
totals computed by a deterministic server engine, negotiation through the
conversation, contracting by a Party account with explicit confirmation and
contact consent (one active contract per request), contact disclosed only to
the contracted company, and idempotent ERP conversion into customer,
approved quote and work order. Web portal and Flutter professional area
compose and send; the public app browses, negotiates and contracts. Payments
stay out. Contract: [22](22-cn05-proposals-contract.md); report:
[23](23-cn05-completion-report.md).

Previously: **CN-04 delivered on branch `feat/cn-04-conversas`** (2026-12-18,
from `integration/connect` after the CN-03 merge, awaiting review):
contextual conversations per request and company, with consumer and
professional screens on web and mobile, read state, unread counters,
incremental polling, content-free push, read-only after decline, cancel or
expiry, company loses Party content, retention, merge and erasure. Contract:
[20](20-cn04-conversations-contract.md); report:
[21](21-cn04-completion-report.md).

Previously: **CN-03 delivered on branch `feat/cn-03-solicitacoes-diretas`**
(2026-12-18, from `integration/connect`): direct service requests by
consumers without sign-up (guided bottom-sheet flow, protected photos,
approximate location only, Pedidos tab), company opportunity inbox on web and
mobile (view, acknowledge, decline), state machines enforced in the database,
idempotency, RLS, limits, notifications, merge and erasure. Regional
submission stays off until CN-07. Contract:
[17](17-cn03-service-requests-contract.md); report:
[18](18-cn03-completion-report.md).

Previously: **CN-02 delivered on branch `feat/cn-02-presenca-comercial`**
(2026-12-17, on top of CN-01.A): voluntary business profiles with audited
publication, HVAC-R taxonomy, PostGIS locations and coverage, live
eligibility, web management and mobile owner editor, public map and profile.
Contract: [14](14-cn02-business-profiles-contract.md); report:
[15](15-cn02-completion-report.md).

Previously: **CN-01.A delivered on branch `feat/cn-01a-infra-homologacao`**
(2026-12-17, on top of CN-01): shared PostgreSQL image (PostGIS + pgvector +
pg_trgm) with its contract for Codex ([12](12-postgresql-shared-image-contract.md)),
deterministic extension migration, backup/restore with extensions, real
Mapbox homologation on simulator/emulator, native attestation bridges and
server-side kill switch. Report: [13](13-cn01a-completion-report.md).
CN-01 report: [11](11-cn01-completion-report.md).

Orbit Connect adds, **in the Orbit mobile app**, public discovery of HVAC-R
companies on a Mapbox map, guest-first quote requests, private competing
quotations and conversion into the existing ERP. **Orbit Web** remains the
professional portal, where companies manage profiles, catalogs,
opportunities, quotations and commercial communication. The public identity,
**Party**, serves Connect only. The Toolkit is a professional feature
(existing auth, RBAC and entitlements); in the public shell it appears only as
a tab with benefits and calls to action.

## Documents

| # | Document | Answers |
|---|---|---|
| 00 | [Architecture specification](00-architecture-specification.md) | Audit, Git relationship, modules, principals, data zones, infrastructure reuse, decisions D-01…D-23, flags |
| 01 | [Domain model and state machines](01-domain-model-and-state-machines.md) | Entities with PostGIS columns, state machines, address levels, matching and ranking |
| 02 | [API and event contracts](02-api-and-event-contracts.md) | Endpoints by surface, GeoJSON discovery, errors, events, automation contracts |
| 03 | [Security and access matrix](03-security-and-access-matrix.md) | Threats, RLS, per-actor matrix, permissions, abuse limits, LGPD, Mapbox/PostGIS controls |
| 04 | [Party guest-session lifecycle](04-guest-session-lifecycle.md) | Credentials, rotation, expiry, recovery, account step-up, atomic merge |
| 05 | [UX flows and visual specification](05-ux-flows-and-visual-spec.md) | Mobile Public App Shell, map, pin picker, coverage editor, journeys, web portal screens |
| 06 | [PR roadmap CN-01…CN-09](06-pr-roadmap.md) | Vertical slices, acceptance criteria, tests, flags, rollback |
| 07 | [Shared decisions and blockers](07-shared-integration-decisions-and-blockers.md) | Toolkit decisions (T-14, T-15), blockers B-01…B-17 |
| 08 | [Relatório de conclusão (pt-BR)](08-completion-report.md) | What CN-00 and CN-00.A delivered |
| 09 | [Party identity contract](09-shared-party-identity-contract.md) | `party-identity 2.0.0`, Connect-only: tables, tokens, RLS key, functions, endpoints, conversion, erasure, attestation, errors |
| 10 | [Geospatial stack, operations and costs](10-geospatial-stack-operations-and-costs.md) | Mapbox tokens, owned geodata, PostGIS + pgvector + pg_trgm strategy (shared with Codex), window/sequence/rollback, homologation, costs |
| 11 | [Relatório do CN-01 (pt-BR)](11-cn01-completion-report.md) | What CN-01 delivered, validations, evidence, pending items |
| 12 | [Shared PostgreSQL image contract](12-postgresql-shared-image-contract.md) | Image, versions, digests, schemas, grants, migration order with Toolkit, backup/restore, staging/production switch |
| 13 | [Relatório do CN-01.A (pt-BR)](13-cn01a-completion-report.md) | Implemented, validated and externally blocked items |
| 14 | [CN-02 business profiles contract](14-cn02-business-profiles-contract.md) | Implemented tables, state machine, eligibility, taxonomy, geo/privacy rules, endpoints, errors, flags, differences from CN-00 |
| 15 | [Relatório do CN-02 (pt-BR)](15-cn02-completion-report.md) | Git, features, data, APIs, visual evidence, isolation, tests, risks, CN-03 readiness |
| 16 | [Integration line and independent releases](16-integration-and-independent-releases.md) | Branch topology, conflicts, Toolkit/Connect dependencies, release order, migration scenarios, isolated Connect homologation |
| 17 | [CN-03 service requests contract](17-cn03-service-requests-contract.md) | Tables, request/recipient state machines, direct submission checks, privacy matrix, visitor lifecycle, endpoints, errors, notifications, flags |
| 18 | [Relatório do CN-03 (pt-BR)](18-cn03-completion-report.md) | Git, features, data, APIs, visual evidence, security, tests, pending items, CN-04 readiness |
| 20 | [CN-04 conversations contract](20-cn04-conversations-contract.md) | Tables, lifecycle, sending outcomes and limits, read state, notifications, endpoints, versioned contracts, provider terms (B-06), entitlement (B-05), security |
| 21 | [Relatório do CN-04 (pt-BR)](21-cn04-completion-report.md) | Git, features, data, APIs, visual evidence, isolation, tests, pending items |
| 22 | [CN-05 proposals and contracting contract](22-cn05-proposals-contract.md) | Tables, lifecycle, negotiation, money and pricing engine, AI contracts, ERP conversion, endpoints, flags, plans and permissions, security |
| 23 | [Relatório do CN-05 (pt-BR)](23-cn05-completion-report.md) | Git, features, data, APIs, real-API validation, visual evidence, tests, pending items |
| — | [OpenAPI CN-01](openapi/party-connect-v1.openapi.json) · evidências [CN-01](evidence/cn-01/) · [CN-01.A](evidence/cn-01a/) · [CN-02](evidence/cn-02/) · [CN-03](evidence/cn-03/) · [CN-04](evidence/cn-04/) · [CN-05](evidence/cn-05/) | Generated by `backend/scripts/export-connect-openapi.ts`; simulator/emulator screenshots |

ADRs: [ADR-013 Party](../../adr/ADR-013-party-public-identity.md) ·
[ADR-014 Mapbox + PostGIS](../../adr/ADR-014-geospatial-stack-mapbox-postgis.md) ·
[ADR-015 Mobile public, web professional](../../adr/ADR-015-mobile-public-web-professional.md)

## Reading conventions

- **[OBSERVED]** — exists at the audit baseline `staging` @ `660931fc`
  (or explicitly at `origin/staging`), with a path as evidence.
- **[PROPOSED]** — new design; names are reserved but do not exist yet.
- **unverified** — could not be confirmed during the audit.
- Specs are in English; UI copy, ADRs and the completion report are in pt-BR.

## Ownership (approved)

| Area | Owner |
|---|---|
| Party identity and Connect backend | Opus (Claude Code) |
| All frontend: Orbit Web and Orbit Mobile (Flutter) | Opus (Claude Code) |
| Toolkit backend | Codex (does not use Party) |
