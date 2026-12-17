# CN-00 completion report

Date: 2026-12-17 · Baseline: `staging` @ `660931fc` · Worktree:
`orbit.worktrees/cn-00-connect-architecture`, branch
`docs/cn-00-connect-architecture` (local only).

## Delivered

Nine Markdown files under `docs/architecture/connect/`:

| File | Content |
|---|---|
| `README.md` | Index, conventions, ownership |
| `00-architecture-specification.md` | Repository audit with evidence, gaps G-01…G-09, bounded contexts, principals, data zones, decisions D-01…D-18, entitlement and suspension matrix, flags, NFRs |
| `01-domain-model-and-state-machines.md` | ~30 proposed tables, 8 state machines, quote kinds, address levels L0–L2, ranking formula, retention, concurrency table |
| `02-api-and-event-contracts.md` | Endpoints by audience, request/response shapes, error codes, outbox events, AI-ready pricing policy, draft, approval and validator contracts |
| `03-security-and-access-matrix.md` | Invariants, threat model, RLS patterns and definer functions, per-actor matrix, 15 cross-tenant test scenarios, abuse limits, LGPD, web controls |
| `04-guest-session-lifecycle.md` | Credential formats, issuance, rotation, expiry, verified recovery, account step-up, atomic merge algorithm, tests |
| `05-ux-flows-and-visual-spec.md` | Reference interpretation, mobile/web IA and router rules, sheet detents, map spec, consumer and company journeys, tokens incl. dark scheme, responsive layouts, accessibility, copy |
| `06-pr-roadmap.md` | CN-01…CN-09 with dependencies, scope per layer, acceptance criteria, failure states, focused tests, flags, rollback |
| `07-shared-integration-decisions-and-blockers.md` | Toolkit decisions T-01…T-11, blockers B-01…B-11, defaults for open questions |

## Most consequential findings

1. Every piece of async, idempotency, notification, storage and device
   infrastructure is tied to an organization or internal user. Connect needs
   party-scoped equivalents (D-08, D-14, D-15). This is the main source of new
   tables.
2. No PostGIS in any environment and no map SDK in either client. Both are
   infrastructure decisions (B-02, B-03); the design works without PostGIS.
3. RLS already carries an actor type and a portal identity; adding two keys is
   enough to express party ownership without touching existing policies.
4. Toolkit has no artifacts in the repository; shell, identity and taxonomy
   sharing are unresolved (T-01, T-02, T-04) and gate CN-01/CN-02.

## Constraints honoured

- Documentation only: no application code, migration, dependency or
  configuration changed.
- No Nexus files touched. No production access, deployment, commit, merge or
  push.
- Work isolated in a new worktree; the main checkout's uncommitted changes
  were not touched.
- Observed facts cite file paths; everything else is marked proposed. No
  current API was described as existing unless found in code.

## Not done (by design)

- CN-01 not started.
- No prototype screens or images; the reference image was interpreted, not
  copied into the repository.
- Diagrams not rendered locally; they use standard Mermaid syntax.

## Verification limits

- Seeded role names were not enumerated; permission-to-role mapping in 03 §4.3
  uses generic role labels to be resolved in CN-02.
- The encryption helper behind `public_contact_submissions.encrypted_payload`
  and the motion durations in `orbit_motion.dart` were located but not read;
  CN-03 and CN-01 confirm them.
- Performance targets are proposals, not measurements.

## Next step

Close T-01, T-02, B-02, B-04 and B-06 (consumer terms), then start CN-01.
