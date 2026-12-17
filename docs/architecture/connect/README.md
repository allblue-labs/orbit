# Orbit Connect — CN-00 architecture package

Status: **proposed** (documentation only, 2026-12-17). Nothing in this folder is
implemented. CN-01 has not started.

Orbit Connect adds public discovery of HVAC-R companies, guest-first quote
requests, private competing quotations, and conversion into the existing Orbit
ERP, without changing how professional users, tenants and the Customer Portal
work today.

## Documents

| # | Document | Answers |
|---|---|---|
| 00 | [Architecture specification](00-architecture-specification.md) | Repository audit, bounded contexts, data zones, key decisions, entitlement, flags |
| 01 | [Domain model and state machines](01-domain-model-and-state-machines.md) | Entities, invariants, state machines, idempotency, concurrency, ranking, address visibility |
| 02 | [API and event contracts](02-api-and-event-contracts.md) | HTTP endpoints by audience, error codes, outbox events, commercial automation contracts |
| 03 | [Security and cross-tenant access matrix](03-security-and-access-matrix.md) | Threat model, RLS strategy, per-actor access matrix, abuse controls, LGPD |
| 04 | [Guest-session lifecycle](04-guest-session-lifecycle.md) | Opaque guest credentials, rotation, expiry, recovery, guest-to-account migration |
| 05 | [Web/mobile UX flows and visual specification](05-ux-flows-and-visual-spec.md) | Map-first shell, bottom sheets, journeys, tokens, accessibility, responsive web |
| 06 | [PR roadmap CN-01…CN-09](06-pr-roadmap.md) | Vertical slices, dependencies, acceptance criteria, tests, flags, rollback |
| 07 | [Shared integration decisions and blockers](07-shared-integration-decisions-and-blockers.md) | Toolkit coordination, infrastructure, legal and commercial blockers |
| 08 | [Completion report](08-completion-report.md) | What CN-00 delivered and what it did not |

## Reading conventions

- **[OBSERVED]** marks something that exists in the repository at `staging`
  `660931fc`, with a file path as evidence.
- **[PROPOSED]** marks new design. Proposed names (tables, routes, permissions,
  error codes) are reserved for Connect but none exists yet.
- Where the audit could not confirm something, the text says **unverified**.
- UI copy is written in pt-BR because the product language is pt-BR
  ([OBSERVED] `docs/orbit-contracts-manifest.md`, PR-35). Specs are in English.

## Ownership

| Area | Owner |
|---|---|
| Connect backend, web, mobile (this package) | Claude Code |
| Toolkit backend and technical knowledge platform | Codex |
| Shared identity, infrastructure and migration decisions | Both, see [07](07-shared-integration-decisions-and-blockers.md) |
