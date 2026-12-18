# Integration line and independent releases (Toolkit, Connect)

Status: **adopted on 2026-12-18**, after CN-02. Orbit is in production, and
the Toolkit may ship before Connect. Connect code and migrations must never
enter the Toolkit release cycle automatically.

Nothing in this document was deployed. Nothing was merged into `staging` or
`main`, and no shared environment was touched. All evidence comes from
disposable local containers.

## 1. Branch topology

```text
origin/main 4b9b626c (production)
origin/staging 83f9f44f (ERP + Toolkit TK-01…TK-05, PR #118)
 ├─ infra/postgres-imagem-compartilhada
 │    9caff754 shared image, extensions, grants, backup, CI
 │    e52a772d Toolkit FKs in the relational inventory
 │
 ├─ fix/portal-primeiros-passos
 │    2ce23e67 / 87afd165 / dca7d0ca  uncommitted ERP work, recovered
 │    aee1890a merge origin/staging
 │
 └─ (merged into) integration/connect
       52bbc8c8 CN-02 tip (feat/cn-02-presenca-comercial)
       ea6fc608 merge origin/staging
       0cb37f8e fix: CN-02 e2e typing
       726b8d18 merge infra/postgres-imagem-compartilhada
       80e30b69 docs: this document
       171b39c9 merge fix/portal-primeiros-passos
            │
            └─ feat/cn-03-solicitacoes-diretas (CN-03, PR → integration/connect)
                 ef3f11d7 backend · eb30c283 web · d2edff91 mobile
                 + evidence, docs (report 18)

feat/cn-01-party-public-shell 43e6a637  ┐ published, preserved,
feat/cn-01a-infra-homologacao 47e9a24a  │ never rewritten
feat/cn-02-presenca-comercial 52bbc8c8  ┘
```

CN-03 follows the rule below: it branched from `integration/connect`
(`171b39c9`) and goes back to it by PR; CN-04 starts from the integration line
after that merge (or from the CN-03 tip, if the merge is still pending).

The rules:

- **Merge only.** No rebase, no history rewrite and no force push. CN-01,
  CN-01.A and CN-02 keep their published histories.
- **`integration/connect` is the base of every next CN PR.** Branch from
  it (CN-03 → CN-04 …), and open each PR against it.
- **Shared-base updates flow one way: `staging` → `integration/connect`.**
  - Merge `origin/staging`, and any `infra/*` branch, into the integration
    line when they move.
  - Never merge in the opposite direction.
- **Connect reaches `staging` once, as a release.** It is a single PR from
  `integration/connect`, opened only when the Connect release is approved
  (§3.2).
- **ERP fixes found outside a branch go on `fix/*` branches based on
  `staging`.** Example: `fix/portal-primeiros-passos`, recovered from the
  main checkout on 2026-12-18. They are released through `staging` by their
  own PR, and merged into the integration line so the next CN contains them.
- **General infra lives on `infra/*` branches based on `staging`.** Those
  branches carry no Party or Connect code, so they can go to `staging`
  without Connect. They reach the integration line by merge, just like
  `staging`.

### Conflicts resolved

**`ea6fc608`: Connect line + `origin/staging`**

| File | Resolution |
|---|---|
| `backend/prisma/schema.prisma` | Both sides appended models at the end of the file. Kept the 17 Party/Connect models and all Toolkit enums and models. `prisma validate` passes. Checked against both parents: no line from `52bbc8c8` or from `origin/staging` is missing. |
| auto-merged | Reviewed:<br>• `plan-catalog*.ts` (`CATALOG_VERSION=2`, `TOOLKIT` + `CONNECT_MARKETPLACE`);<br>• `app.module.ts` (`ToolkitModule` + `ConnectModule`);<br>• `provision-database-roles.ts` (Toolkit `tk_` skip + Connect extension grants). |

**`726b8d18`: integration line + infra**

| File | Resolution |
|---|---|
| `backend/Dockerfile` | One comment line. Kept the infra version, which points to the platform contract. |
| `deploy/postgres/rehearse-*.sh` (add/add) | Kept the generic infra versions, which use their own synthetic data and no Party. The Party-specific extension checks remain in `database-extensions.e2e-spec.ts`. |
| `backend/test/relational-integrity.e2e-spec.ts` | Kept both FK inventory additions: CN-01/CN-02 and Toolkit. |

## 2. Dependencies between the features

| Direction | Finding |
|---|---|
| **Toolkit → shared infra** | **Hard dependency.**<br>• `20261218020000_toolkit_retrieval` uses `extensions.vector(384)` and `extensions.gin_trgm_ops`.<br>• The search code uses `extensions.vector` and `OPERATOR(extensions.<=>)`.<br>• The `extensions` schema is created only by `20261217122000_cn01a_require_shared_extensions`.<br>Current `staging` lacks both that migration and the image (its harness and compose use `postgres:17.11-alpine`). On any database, `prisma migrate deploy` stops at `toolkit_retrieval` (scenario N, §4). |
| **Toolkit → Connect** | **None.** A search of the Toolkit module, its migrations and its docs found no reference to Party, Connect tables, `app_party_*` / `app_connect_*` functions, `orbit_connect_definer` or `CONNECT_MARKETPLACE`. |
| **Connect → Toolkit** | **None functional.** The mobile public shell has a static "Toolkit" showcase tab. It shows benefits and calls to action only, with no Toolkit API calls. |
| Plan capabilities | Each feature adds its own capability to the stored plans through its own idempotent migration:<br>• `toolkit_foundation` adds `TOOLKIT`;<br>• `cn02_connect_business_profiles` adds `CONNECT_MARKETPLACE` and the `connect.profile.*` route capabilities.<br>A Toolkit-only release therefore leaves `CONNECT_MARKETPLACE` out of every plan. |
| `CATALOG_VERSION` | `staging` set it to 2 for the Toolkit. It only stamps the bootstrap and repair scripts, and the stored plans are what count. When the Connect release reaches `staging`, bump it in that PR (to 3, or to `staging`'s value + 1) so repaired catalogs show they include Connect. |

The shared infra was therefore separated from CN-01.A into
`infra/postgres-imagem-compartilhada`, based on `staging`. Contract:
[platform/postgresql-shared-image.md](../platform/postgresql-shared-image.md).

| Infra content | CN-01.A origin |
|---|---|
| `backend/Dockerfile`, stage `orbit-postgres` (and `pg-tools` / `backup`) | identical |
| `20261217122000_cn01a_require_shared_extensions` | **byte-identical**: same name, same checksum, never re-applied |
| `provision-database-roles.ts`: USAGE without CREATE on `postgis` / `extensions` | identical |
| `orbit-backup.ts`, `verify-orbit-backup.mjs` | identical |
| `scripts/lib/integration-environment.mjs`, `deploy/postgres/build-image.sh` | identical |
| `shared-postgres-image.e2e-spec.ts` | rewritten: organization RLS, no Party |
| `rehearse-image-switch.sh`, `rehearse-staging-switch.sh` | rewritten: synthetic data, no Party |

These stay on the Connect line only:

- `database-function-grants.ts`;
- `database-extensions.e2e-spec.ts` (Party RLS);
- contract [12](12-postgresql-shared-image-contract.md);
- every Party/Connect module, migration, screen and document.

## 3. Release strategy

### 3.1 Toolkit only (first)

1. **PR `infra/postgres-imagem-compartilhada` → `staging`.**
   - Expected CI: the harness builds the shared image and applies all 196
     migrations, including the Toolkit ones.
2. **B-17 on staging** (release owner).
   - Publish the image and pin its digest.
   - Switch the staging volume (`rehearse-staging-switch.sh` is the
     rehearsal), then `migrate deploy` + `provision-database-roles`.
   - The Toolkit migrations apply after `20261217122000`.
3. **Toolkit homologation on staging**, as today. Connect is absent: no
   tables, no routes (the module is not in `staging`) and no capability.
4. **Promote to production** through the normal `staging` → `main`
   release.
   - B-17 in production first (`rehearse-image-switch.sh` is the
     rehearsal).
   - After the extension migration has run, only forward fixes are
     possible.

### 3.2 Connect later

1. Keep `integration/connect` current: merge `origin/staging` after each
   Toolkit or ERP release, and before opening the release PR.
2. When Connect is approved, open one PR `integration/connect` → `staging`,
   which carries:
   - the CN-01 / CN-02 / CN-xx migrations;
   - the modules and screens;
   - the `CATALOG_VERSION` bump.
3. The CN-01 migrations (`20261217120000`, `20261217121000`) are older
   than the Toolkit ones by name. `prisma migrate deploy` applies pending
   migrations out of order without complaint, and scenario B shows the
   result equals a from-scratch database.
4. The flags (`CONNECT_PUBLIC_ENABLED`, `CONNECT_PROFILES_ENABLED`,
   `PARTY_IDENTITY_ENABLED`) stay off in `staging` and production until the
   go-live decision. The code can ship dark.

### 3.3 Updating Connect from the shared base

Any change to `staging` (ERP, Toolkit, infra) reaches Connect by merging
`origin/staging` into `integration/connect`. Then run, on the integration
line:

- `npm run typecheck`;
- `node scripts/verify-integrations.mjs backend "shared-postgres-image|database-extensions|connect-profiles|party-identity|plans-entitlements|runtime-role|relational-integrity"`.

Changes to the image itself (versions, schemas, grants) are made once, on
an `infra/*` branch, and follow the platform contract.

### 3.4 Independent homologations

- Toolkit is homologated on `staging`.
- Connect is homologated in the isolated environment of §5, built from
  `integration/connect`.
- Neither shares a database, Redis, storage or credentials with the other,
  so a Connect migration or test never touches Toolkit data or `staging`.

## 4. Migration evidence (disposable containers)

Each scenario starts from a CNPG-style `initdb` on a fresh volume.

- Steps run in order:
  1. `provision-database-roles` (bootstrap + full);
  2. incremental `prisma migrate deploy`;
  3. inventory queries;
  4. `pg_dump -s` / privilege comparison against a from-scratch database.
- Migration trees:
  - `main` (187);
  - `staging` (195);
  - infra (196);
  - `integration/connect` (199).

| Scenario | Result |
|---|---|
| **N — current `staging` on the production CNPG image** | `migrate deploy` fails at `20261218020000_toolkit_retrieval`.<br>193 applied, 1 failed; no extensions; 19 of 23 `tk_` tables. |
| **A — production base → image switch on the same volume → infra + Toolkit, without Connect** | rc 0: 196 applied, 0 failed.<br>• Extensions: `pg_trgm@extensions 1.6`, `postgis@postgis 3.6.4`, `vector@extensions 0.8.7`; `extensions_ready=true`.<br>• 23 `tk_` tables. **Connect absent:** 0 Party/Connect tables, 0 `app_party_*` / `app_connect_*` functions, no `orbit_connect_definer`; `CONNECT_MARKETPLACE` in 0 of 5 plans; `TOOLKIT` in 4 of 5.<br>• Forced RLS on 202/206 tables (base: 179/183).<br>• Base data preserved.<br>• Privileges are equal to a from-scratch database. The schema differs only by the scenario's own marker table. |
| **B — the same database → Connect later** | rc 0: 199 applied. The 3 Connect migrations ran last, after `toolkit_lookup`.<br>• 17 Party/Connect tables; 19 functions; definer role present; `CONNECT_MARKETPLACE` in 4 of 5 plans.<br>• Forced RLS on 219/223 tables.<br>• Data preserved; a second deploy finds nothing pending.<br>• Schema and privileges are **identical** to a from-scratch database. |

Image-switch rehearsals (infra branch, disposable volumes):

- **Production (CNPG → `orbit-postgres`).**
  - Data is identical after the switch.
  - Rolling back before the extension migration works.
  - After `20261217122000`, the runtime has USAGE on `postgis` and
    `extensions`, without CREATE, and synthetic data is preserved
    (fingerprint `183/179/331/190 → 206/202/362/196`, same hashes).
  - Returning to the old image then fails with
    `could not access file "$libdir/postgis-3"`: the point of no return.
- **Staging compose (alpine → `orbit-postgres`).**
  - Data is identical after the switch and after rolling back.
  - The fingerprint is ordered by uuid, so the musl→glibc collation change
    does not affect it.
  - `REINDEX DATABASE` passes.
  - After the extension migration: `extensions_ready=true` and data
    preserved.

Focused tests:

- Integration line: `npm run typecheck` passes. The e2e run (199
  migrations) passes 7 suites, 84/84 tests: `shared-postgres-image`,
  `database-extensions`, `connect-profiles`, `party-identity`,
  `plans-entitlements`, `runtime-role` and `relational-integrity`.
  `global-privilege-provenance` and `tenant-suspension` pass, 43/43.
- Infra branch: `npm run typecheck` passes. `shared-postgres-image` and
  `relational-integrity` pass, 16/16 (196 migrations).

No migration ran against a shared database. B-17 remains the release
owner's step.

## 5. Isolated Connect homologation (proposal, not provisioned)

| Resource | Proposal |
|---|---|
| Source | Built from `integration/connect`. Never from `staging` or `main`. |
| PostgreSQL | Its own instance on the shared image `orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1` (digest-pinned).<br>• Its own volume and roles (`orbit_app`, `orbit_migrator`, `orbit_connect_definer`).<br>• Separate `DATABASE_URL` / `DIRECT_DATABASE_URL`.<br>• Never a schema inside the `staging` database. |
| Redis | A separate instance, or at least a separate logical DB and key prefix.<br>• Hot-path rate limits, sessions and queues must not mix with `staging`.<br>• Separate `REDIS_HOTPATH_PASSWORD`. |
| Object storage | A separate bucket, or a dedicated prefix with its own credentials (`STORAGE_PROVIDER`, `STORAGE_PUBLIC_API_URL`).<br>• Certification evidence and profile media stay out of `staging`. |
| Flags | Only here: `CONNECT_PUBLIC_ENABLED=true`, `CONNECT_PROFILES_ENABLED=true`, `PARTY_IDENTITY_ENABLED=true`, `CONNECT_ELIGIBILITY_WORKER_ENABLED=true`.<br>All stay off in `staging` and production. |
| Party attestation | `PARTY_ATTESTATION_MODE` for homologation, with its own App Attest / Play Integrity values (`PARTY_APP_ATTEST_*`, `PARTY_PLAY_INTEGRITY_*`). Development app IDs only. |
| Mapbox | A homologation-only public token (URL-restricted) and its own styles (`CONNECT_MAPBOX_STYLE_LIGHT` / `_DARK`).<br>• The mobile app gets it only through `--dart-define=MAPBOX_ACCESS_TOKEN`, never committed.<br>• The production token is never used there. |
| Mobile / web | A mobile build with `ORBIT_CONNECT_SHELL=true` and `ORBIT_API_URL` pointing to this environment.<br>A separate web origin or subdomain. |
| Data | Synthetic organizations and units only. No copy of production or `staging` data. |
| Secrets | Separate JWT/session secrets and SMTP/code delivery (sandbox). Nothing shared with `staging`. |
| Lifecycle | Re-creatable from scratch: the shared image + `migrate deploy` + `provision-database-roles` + seed. Disposable after each CN cycle. |

Provisioning this environment needs the release owner's approval and
budget. Nothing was created.

## 6. Pending items

- **B-17** (release owner):
  - publish the image and pin its digest;
  - switch `staging`, then production.
  - This is now a prerequisite for the **Toolkit**, not only for Connect.
- Open the `infra/postgres-imagem-compartilhada` PR into `staging`; it was
  not opened here.
- Provision the §5 environment.
- Connect release PR: bump `CATALOG_VERSION`.
- B-05 / B-06 remain open (see [07](07-shared-integration-decisions-and-blockers.md)).
