# Orbit Connect — CN-00 architecture package

Status: **CN-00.A consolidated** (documentation only, 2026-12-17). Nothing in
this folder is implemented. CN-01 has not started.

Orbit Connect adds, **in the Orbit mobile app**, public discovery of HVAC-R
companies on a Mapbox map, guest-first quote requests, private competing
quotations and conversion into the existing ERP. **Orbit Web** remains the
professional portal, where companies manage profiles, catalogs,
opportunities, quotations and commercial communication. A shared public
identity, **Party**, serves Connect and Toolkit.

## Documents

| # | Document | Answers |
|---|---|---|
| 00 | [Architecture specification](00-architecture-specification.md) | Audit, Git relationship, modules, principals, data zones, infrastructure reuse, decisions D-01…D-23, flags |
| 01 | [Domain model and state machines](01-domain-model-and-state-machines.md) | Entities with PostGIS columns, state machines, address levels, matching and ranking |
| 02 | [API and event contracts](02-api-and-event-contracts.md) | Endpoints by surface, GeoJSON discovery, geocoding proxy, errors, events, automation contracts |
| 03 | [Security and access matrix](03-security-and-access-matrix.md) | Threats, RLS, per-actor matrix, permissions, abuse limits, LGPD, Mapbox/PostGIS controls |
| 04 | [Party guest-session lifecycle](04-guest-session-lifecycle.md) | Credentials, rotation, expiry, recovery, account step-up, atomic merge |
| 05 | [UX flows and visual specification](05-ux-flows-and-visual-spec.md) | Mobile Public App Shell, map, pin picker, coverage editor, journeys, web portal screens |
| 06 | [PR roadmap CN-01…CN-09](06-pr-roadmap.md) | Vertical slices, acceptance criteria, tests, flags, rollback |
| 07 | [Shared decisions and blockers](07-shared-integration-decisions-and-blockers.md) | Toolkit decisions, blockers B-01…B-14 |
| 08 | [Relatório de conclusão (pt-BR)](08-completion-report.md) | What CN-00 and CN-00.A delivered |
| 09 | [Shared Party identity contract](09-shared-party-identity-contract.md) | **Contract for Codex/Toolkit**: tables, tokens, RLS keys, guards, endpoints, participants, events, errors |
| 10 | [Geospatial stack, operations and costs](10-geospatial-stack-operations-and-costs.md) | Mapbox tokens/telemetry, owned geodata, PostGIS install/backup/restore/rollback, homologation, cost projections |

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
| All frontend: Orbit Web and Orbit Mobile (Flutter), including Toolkit screens | Opus (Claude Code) |
| Toolkit backend | Codex, consuming [09](09-shared-party-identity-contract.md) |
