# Shared PostgreSQL image contract (Connect + Toolkit)

Status: **defined and validated locally in CN-01.A** (2026-12-17). Owner of
the image: Opus. Consumers: Orbit Connect (PostGIS), Toolkit (pgvector,
pg_trgm), backup/restore. Codex uses this same image in the Toolkit; any
change to versions, schemas or grants is a change to this contract and is
made in one PR reviewed by both.

Nothing here was published to a registry or applied to staging or
production. §7 is the procedure for doing so.

> 2026-12-18: the general part of this contract (image, extensions, grants,
> backup, CI) was separated from Connect into
> `infra/postgres-imagem-compartilhada`, based on `staging`, because the
> Toolkit already depends on it. The neutral contract is
> [platform/postgresql-shared-image.md](../platform/postgresql-shared-image.md);
> this document keeps the Connect-specific parts (Party RLS checks, function
> grants). See [16](16-integration-and-independent-releases.md).

## 1. Image

| Item | Value |
|---|---|
| Definition | `backend/Dockerfile`, stage **`orbit-postgres`** (the `pg-tools` and `backup` stages derive from it) |
| Tag | `orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1` |
| Publish reference (manual, not done) | `docker.io/allbluelabs/orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1` |
| **Index digest (linux/amd64 + linux/arm64)** | `sha256:d24b3a05449f2a678ec2ae20f87385a323a802dc5e4715d9f65b890ca261c52e` |
| linux/amd64 manifest | `sha256:5b35908294ca5403d36015fb4efa5e6b86fef8491967ec3c99ef641879f25d9f` |
| linux/arm64 manifest | `sha256:cfab26d1e1a9cb21d2857e7f195ad9c4b8ed964d31bd1a39b2bdbdb16029b6ea` (equals the local `--load` image ID on arm64) |
| Size | ≈ 1.23 GB (base 933 MB) |

### 1.1 Base and pinned inputs

| Input | Pin |
|---|---|
| Base | Production's CNPG image `ghcr.io/cloudnative-pg/postgresql:17.12-202611300810-standard-trixie@sha256:1c5cf41945f978ab5d0147b48f73f5b39baa06c6c7e369726a25645c69db834f` — same PostgreSQL bits, same `postgres` uid **26**/gid 102 as the production volume |
| PostgreSQL | `postgresql-17 17.12-1.pgdg13+1` (asserted at build; **no major/minor change**) |
| PostGIS | `postgresql-17-postgis-3` + `-scripts` **`3.6.4+dfsg-2.pgdg13+1`**, from the PGDG permanent archive (`apt-archive.postgresql.org`, `trixie-pgdg-archive`), signed by the PGDG key already in the base |
| pgvector | `postgresql-17-pgvector` **`0.8.7-2.pgdg13+1`** — the one already in production (asserted, then `apt-mark hold`) |
| pg_trgm | contrib of PostgreSQL 17.12 (extension version 1.6) |
| Debian dependencies (GEOS 3.13.1, PROJ 9.6.0, GDAL, …) | `snapshot.debian.org` at **`20261123T000000Z`** (the base's own snapshot) |
| `libnss-wrapper` | `1.1.16-1` (lets the entrypoint run as an arbitrary uid, as the official image does) |
| Entrypoint | `docker-entrypoint.sh` copied from `postgres:17.12-trixie@sha256:97fb53376be3e4fb1a8a61421daa69dcc3bf2fa39bda3259f5245f9a455af1a9` |

Rejected, with reason: PostGIS 3.7.0 and pgvector 1.0.0 (current PGDG
`trixie` heads: new majors/minors not yet run anywhere in Orbit);
the CNPG `postgis` image (PG 17.11, below production); the official
`postgis/postgis` image (amd64 only, uid 999 ≠ production volume owner 26).

### 1.2 Runtime behaviour

- `ENTRYPOINT ["docker-entrypoint.sh"]`, `CMD ["postgres"]`, `USER 26`,
  `PGDATA=/var/lib/postgresql/data`, `LANG=C.UTF-8`, `STOPSIGNAL SIGINT`.
  Same interface as the official `postgres` image (`POSTGRES_USER`,
  `POSTGRES_PASSWORD`, `POSTGRES_DB`, `/docker-entrypoint-initdb.d`), so it
  drops into `docker-compose.yml` through `POSTGRES_IMAGE`.
- CNPG ignores `ENTRYPOINT`/`CMD` (it injects its own instance manager), so
  the same image is valid as `imageName`.
- `listen_addresses = '*'` in `postgresql.conf.sample` (the CNPG base ships
  `localhost`, which broke container networking).
- `/var/lib/postgresql/data` mode 1777 (tmpfs-friendly) and
  `/var/run/postgresql` mode 3777 (the backup-verify sidecar runs as uid 1001).
- Locales: `C.UTF-8` plus the full glibc set from the base (`en_US.utf8`,
  `pt_BR.utf8`, …).

### 1.3 Reproducibility

`SOURCE_DATE_EPOCH=1795392000`, `rewrite-timestamp=true`, OCI media types,
no provenance/SBOM attestations, apt lists/logs/caches removed. Two
multi-platform builds, the second with `--no-cache`, produced byte-identical
OCI archives and the digests above.

```bash
deploy/postgres/build-image.sh                 # OCI archive (amd64+arm64) in deploy/postgres/dist, prints the index digest
deploy/postgres/build-image.sh --load          # local image for the e2e harness (current platform)
deploy/postgres/build-image.sh --push docker.io/allbluelabs/orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1   # manual, release owner only
ORBIT_POSTGRES_NO_CACHE=1 deploy/postgres/build-image.sh   # reproducibility check
```

A rebuild must print the same index digest. If it does not, a pinned input
moved: stop and investigate; never "refresh" the digest silently.

## 2. Extensions, schemas and privileges

| Extension | Version | Schema | Created by |
|---|---|---|---|
| `postgis` | 3.6.4 | `postgis` | migration `20261217122000` |
| `vector` | 0.8.7 | `extensions` | migration `20261217122000` |
| `pg_trgm` | 1.6 | `extensions` | migration `20261217122000` |
| `pgcrypto` | 1.3 | `public` | pre-existing Orbit migration (unchanged) |

Rules (both owners):

1. Nothing of PostGIS, pgvector or pg_trgm lives in `public`. `public` keeps
   the forced-RLS invariant untouched.
2. The runtime `search_path` stays as it is today. Code uses **qualified**
   names: `postgis.ST_DWithin(...)`, `::postgis.geography`,
   `extensions.vector(1536)`, `OPERATOR(extensions.<=>)`,
   `extensions.gin_trgm_ops`, `extensions.similarity(...)`,
   `OPERATOR(extensions.%)`.
3. Grants (applied by `backend/src/scripts/provision-database-roles.ts`, to
   the runtime role and `orbit_backup`): `USAGE` on `postgis` and
   `extensions`; `SELECT` on `postgis.spatial_ref_sys`. **No `CREATE`** on
   either schema; `PUBLIC` has nothing on them.
4. `app_database_extensions_ready()` (STABLE, `search_path = pg_catalog`)
   returns true only when the three extensions are installed in the schemas
   above. Health checks and Toolkit/Connect migrations may rely on it.
5. Codex's earlier proposal `toolkit_ext` is **superseded** by `extensions`
   (one schema for both products, owned by neither).

## 3. Migrations — deterministic and ordered

| Order | Migration | Owner | Behaviour |
|---|---|---|---|
| 1 | `20261217120000_cn01_party_identity_foundation` | Opus | Published; unchanged |
| 2 | `20261217121000_cn01_postgis_foundation` | Opus | Published; unchanged. Conditional (creates PostGIS only if available) — kept for history |
| 3 | **`20261217122000_cn01a_require_shared_extensions`** | Opus | **Fails** with `Imagem PostgreSQL sem as extensões obrigatórias: …` when the image lacks any of the three; otherwise creates schemas and extensions, asserts schema and version prefix (`postgis 3.6.`, `vector 0.8.`, `pg_trgm 1.6`), defines `app_database_extensions_ready()` |
| 4 | `20261217173000_toolkit_foundation` (TK-01) | Codex | Runs after 3: may depend on `extensions.vector`/`extensions.gin_trgm_ops` **without** creating extensions |
| 5 | `20261217190000_toolkit_acquisition` (TK-02) | Codex | Same rule |

Codex rules: no `CREATE EXTENSION` in Toolkit migrations; reference the
`extensions` schema qualified; timestamps after `20261217122000`.
Validated: Codex's two migrations (copied read-only from his branch) apply
after 1–3 on this image with `app_database_extensions_ready() = true`.
Their provisioning/RLS content remains Codex's to homologate.

Why 3 fails instead of skipping: geo/vector infrastructure must never be
recorded as ready on an image without the extensions. Because the check is
the first statement and raises before any change, a failed attempt leaves
the database untouched; recovery is: switch the image (§7), then
`npx prisma migrate resolve --rolled-back 20261217122000_cn01a_require_shared_extensions`,
then `prisma migrate deploy`.

**Consequence for merges:** a branch containing migration 3 must not be
deployed to an environment before that environment runs this image.

## 4. Backup and restore

| Change | Why |
|---|---|
| `backup` image derives from `orbit-postgres` (via `pg-tools`) | `pg_dump`/`pg_restore` and the restore-verify sidecar have the same extensions as the source |
| `orbit-backup.ts` dumps `public` **plus** the extension schemas and `--extension=` for each installed extension | Before, `--schema=public` silently dropped every extension (including `pgcrypto`) from the archive |
| Manifest records `extensions: [{name, version, schema}]`; verification compares it with the restored database | A restore missing or changing an extension fails (`restored_extensions_mismatch`) |
| Unexpected extension schema aborts the dump (`unexpected_extension_schema`) | No silent partial backups |
| `scripts/verify-orbit-backup.mjs` restores into the backup image itself (uid 1001, like the weekly `orbit-backup-verify` job) and compares extensions, forced-RLS count and policy count between source and restore | End-to-end proof |

Validated result: 193 migrations, 4 extensions; source and restore shape
identical: `pg_trgm@extensions=1.6, pgcrypto@public=1.3,
postgis@postgis=3.6.4, vector@extensions=0.8.7`, 187 forced-RLS tables,
336 policies.

## 5. PgBouncer, Prisma and RLS

- PgBouncer (`deploy/pgbouncer`): no change; extensions are server-side.
  `verify-pgbouncer` (RLS, queue and the new extension suite) passes through
  PgBouncer in transaction mode with no context leak across 40 pooled
  clients.
- Prisma 7: `migrate deploy` applies all 193 migrations from scratch on the
  image; the Prisma schema does not need `postgresqlExtensions` (extensions
  are managed in SQL migrations).
- RLS: geography, vector and trigram columns and GiST/GIN/HNSW indexes
  under `FORCE ROW LEVEL SECURITY` behave as before; the runtime role sees
  only its own rows (`backend/test/database-extensions.e2e-spec.ts`).

## 6. Local and CI use

- `scripts/lib/integration-environment.mjs` (used by `verify-integrations`,
  `verify-pgbouncer`, `verify-orbit-backup`, and therefore by CI) uses
  `orbit-postgres:…-r1`, building it with `build-image.sh --load` when
  absent. `ORBIT_E2E_POSTGRES_IMAGE` overrides it explicitly.
- `docker-compose.yml` default is **unchanged** (alpine) on purpose: it is
  also the staging definition. Developers set
  `POSTGRES_IMAGE=orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1` (after
  `build-image.sh --load`) and switch existing volumes with the staging
  procedure below. The default changes only in the staging switch PR (§7).

## 7. Rollout (not executed — requires the release owner)

### 7.1 Order

1. Publish the image (`build-image.sh --push …`) and record the registry
   digest; it must equal §1.
2. Rebuild and publish `orbit-backup` from this branch; the weekly verify
   job now restores with extensions.
3. **Staging** (compose): procedure 7.2, then deploy the branch.
4. **Production** (CNPG): procedure 7.3, then deploy the branch.
5. Toolkit migrations (TK-01/TK-02) only after step 4 in each environment.

### 7.2 Staging (compose, alpine → orbit-postgres) — rehearsed by `deploy/postgres/rehearse-staging-switch.sh`

| Step | Action | Verify | Rollback |
|---|---|---|---|
| 1 | Fresh backup | Backup verified | — |
| 2 | `docker compose stop postgres pgbouncer` (and app) | — | — |
| 3 | `chown -R 26:26` on the `postgres_data` volume (alpine owns it as uid 70) | — | `chown -R 70:70` |
| 4 | `POSTGRES_IMAGE=<published ref@digest>`; start postgres | `SELECT version()` = 17.12; data intact | Previous image + step 3 rollback |
| 5 | `REINDEX DATABASE orbit` (musl → glibc changes text collation; the cluster keeps `en_US.utf8`, which exists in the image) | No errors | — |
| 6 | Deploy the branch (migrate job applies `20261217122000`), provisioning | `app_database_extensions_ready() = true`; e2e smoke; `verify-pgbouncer` | Before step 6 only |

Rehearsal result: identical data after switch, 17.11 → 17.12 on the same
volume, rollback to alpine before the migration works, migration and
provisioning succeed, Party data preserved.

### 7.3 Production (CNPG) — rehearsed by `deploy/postgres/rehearse-image-switch.sh`

| Step | Action | Verify | Rollback |
|---|---|---|---|
| 1 | Maintenance window announced (single instance ⇒ restart, ~5–10 min, off-peak); fresh backup + restore verification | Verified backup | — |
| 2 | `database.yaml` `imageName` → published ref@digest (same PG 17.12, same uid 26) | `SELECT version()`; `pg_available_extensions` lists postgis 3.6.4, vector 0.8.7, pg_trgm 1.6; health checks; PgBouncer reconnects | Revert `imageName` — safe while migration 3 has not run |
| 3 | Deploy (migrate job applies `20261217122000`), provisioning | `app_database_extensions_ready() = true`; RLS invariant; app health | `DROP EXTENSION postgis; DROP SCHEMA postgis` while no table uses it; the old image can no longer load `$libdir/postgis-3` (proven) |
| 4 | Immediate backup + restore verification | Restored extensions match the manifest | — |
| 5 | After the first geography/vector column: returning to an image without the extensions is **forbidden**; rollback = flags off + previous application image | — | Forward fix only |

Rehearsal result (same volume, synthetic data): data identical after
switching to the new image; switching back still works before migration 3;
after it, the runtime has `USAGE` and no `CREATE` on both schemas; the old
image fails on `postgis` objects.

## 8. Validation evidence (local, isolated containers)

| Check | Result |
|---|---|
| Fresh init via entrypoint as uid 26 | `C.UTF-8`/UTF8; three extensions created in their schemas; PostGIS 3.6.4 (GEOS 3.13.1, PROJ 9.6.0) |
| All 193 migrations from scratch + `database-extensions` + Party e2e | 14/14 |
| Through PgBouncer: `database-extensions`, `pgbouncer-rls`, `pgbouncer-queue` | 9/9 (the 256-client `pgbouncer-rls` case showed an intermittent `ECONNRESET` on the Docker Desktop published port in earlier runs — environmental, independent of the image) |
| Backup → restore (`verify-orbit-backup`) | Passed; extension list, forced-RLS and policy counts identical |
| Image without extensions (alpine) | Migration 3 stops with `EP0001`; later migrations blocked |
| Production and staging switch rehearsals | Passed (§7) |
| Reproducible build | Two builds, one `--no-cache`: identical digests |
