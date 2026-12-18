# Shared PostgreSQL image (Orbit platform)

Status: **separated from Orbit Connect on branch
`infra/postgres-imagem-compartilhada`** (2026-12-18). First defined and
validated in CN-01.A; this is the product-neutral contract. Consumers: the
Toolkit (pgvector, pg_trgm), Orbit Connect (PostGIS), backup/restore and
every e2e suite. "CN-01.A" in Toolkit documents (`TK-01-infra.md`,
`TK-05.md`) means this infrastructure.

Nothing here was published to a registry or applied to staging or
production. §6 is the procedure for doing so.

## 1. Why it is a separate release

The Toolkit already depends on it: migration
`20261218020000_toolkit_retrieval` and the search code use
`extensions.vector` and `extensions.gin_trgm_ops`, and the `extensions`
schema is created by migration `20261217122000` (below). `staging` at
`83f9f44f` has the Toolkit but not this infrastructure, so on its own image
(`postgres:17.11-alpine`) `migrate deploy` stops at the Toolkit retrieval
migration. Shipping this branch first unblocks the Toolkit without any
Connect code.

## 2. What this branch contains

| Area | Artifact |
|---|---|
| Image | `backend/Dockerfile`, stage `orbit-postgres` (`pg-tools` and `backup` derive from it); `deploy/postgres/build-image.sh` (reproducible amd64+arm64 build, `--load`, `--push`) |
| Extensions | Migration `20261217122000_cn01a_require_shared_extensions`: fails without the shared image, creates `postgis` (PostGIS) and `extensions` (pgvector, pg_trgm), checks schema and version, exposes `app_database_extensions_ready()` |
| Privileges | `provision-database-roles.ts`: `USAGE` (never `CREATE`) on `postgis` and `extensions` for the runtime and `orbit_backup`; `SELECT` on `postgis.spatial_ref_sys` |
| Backup/restore | `orbit-backup` dumps and checks the extensions in the manifest; `verify-orbit-backup.mjs` restores with them |
| CI and e2e | `scripts/lib/integration-environment.mjs` uses the shared image (builds it with `--load` when absent); suite `backend/test/shared-postgres-image.e2e-spec.ts` |
| Readiness | `app_database_extensions_ready()`; rehearsals `deploy/postgres/rehearse-image-switch.sh` (production, CNPG) and `rehearse-staging-switch.sh` (compose) |

Not included, on purpose: Party, Connect tables, functions, grants, flags or
UI. PostGIS is created as an extension of the shared image (it is part of
the image contract), but no table uses it until Connect ships.

The migration is byte-identical to the one on the Connect line, with the
same name. An environment that applies it here and later receives Connect
sees it as already applied.

## 3. Image

| Item | Value |
|---|---|
| Tag | `orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1` |
| Index digest (linux/amd64 + linux/arm64) | `sha256:d24b3a05449f2a678ec2ae20f87385a323a802dc5e4715d9f65b890ca261c52e` |
| Base | Production's CNPG image `ghcr.io/cloudnative-pg/postgresql:17.12-202611300810-standard-trixie` (same PostgreSQL 17.12 bits, uid 26) |
| Added | PostGIS `3.6.4+dfsg-2.pgdg13+1` (PGDG permanent archive), Debian snapshot `20261123T000000Z`, `libnss-wrapper`, official entrypoint |
| Kept | pgvector `0.8.7` (already in production), pg_trgm `1.6` (contrib) |

Every input is pinned in the Dockerfile; the full rationale (rejected
alternatives, reproducibility check) was recorded with CN-01.A, commit
`47e9a24a`. A rebuild must print the same index digest; if it does not, a
pinned input moved: stop and investigate.

## 4. Rules for every product

1. Nothing of PostGIS, pgvector or pg_trgm lives in `public`; session
   `search_path` does not change; use is always schema-qualified
   (`postgis.ST_…`, `extensions.vector`, `OPERATOR(extensions.<=>)`).
2. Runtime roles get `USAGE`, never `CREATE`, on the extension schemas.
3. Products do not create or alter these extensions in their own
   migrations; a version or schema change is a change to this contract.
4. Product migrations that use the extensions are ordered after
   `20261217122000`.

## 5. Local and CI use

- CI (`verify-integrations`, `verify-pgbouncer`, `verify-orbit-backup`) runs
  on the shared image; `ORBIT_E2E_POSTGRES_IMAGE` overrides it explicitly.
- `docker-compose.yml` keeps the alpine default on purpose (it is also the
  staging definition); it changes only in the staging switch (§6, B-17).

## 6. Rollout (B-17 — not executed, release owner)

1. Publish the image and confirm the registry digest equals §3.
2. Rebuild and publish `orbit-backup` from this branch.
3. Staging (compose): `rehearse-staging-switch.sh` procedure — backup,
   `chown 26:26`, new image, `REINDEX DATABASE` (musl → glibc), deploy.
4. Production (CNPG): `rehearse-image-switch.sh` procedure — maintenance
   window, backup, `imageName` to the published digest, deploy.
5. Then the Toolkit migrations; Connect migrations only in a later Connect
   release.

Returning to an image without the extensions is safe until migration
`20261217122000` runs; after the first table uses an extension it is
forbidden (forward fix only).
