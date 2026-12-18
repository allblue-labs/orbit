#!/usr/bin/env bash
# Ensaio ISOLADO da troca de imagem do compose (local/staging) no mesmo
# volume: postgres alpine (uid 70, musl) -> orbit-postgres (uid 26, glibc),
# exatamente como `POSTGRES_IMAGE=orbit-postgres:… docker compose up` faria.
# Usa só volume e contêiner descartáveis; nunca toca um banco existente.
# Requer a imagem local (deploy/postgres/build-image.sh --load) e
# backend/node_modules.
#
# Independente de produto: os dados sintéticos ficam numa tabela própria do
# ensaio, e o passo 2 aplica só as migrations anteriores à obrigatória (as
# posteriores, como as do Toolkit, já exigem as extensões).
#
#   deploy/postgres/rehearse-staging-switch.sh
set -euo pipefail
W="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
S="$(mktemp -d)"
OLD=postgres:17.11-alpine3.24@sha256:e5d2edd28b1f8d40a0a6c0c9cdc545b19b56a0d5d88f94bc11a97d970d4700d0
NEW=orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1
REQUIRED=20261217122000_cn01a_require_shared_extensions
VOL=orbit-shared-image-staging-rehearsal; C=orbit-shared-image-staging-rehearsal
PASS="$(openssl rand -hex 16)"
cleanup() { docker rm -f $C >/dev/null 2>&1 || true; docker volume rm -f $VOL >/dev/null 2>&1 || true; rm -rf "$S"; }
trap cleanup EXIT
cleanup; S="$(mktemp -d)"
mkdir -p $S/app && cp -R $W/backend/prisma $S/app/prisma && cp $W/backend/prisma.config.ts $S/app/
# Só o que já roda na imagem atual: tudo antes da migration obrigatória.
for m in $S/app/prisma/migrations/*/; do
  name=$(basename "$m"); [[ "$name" < "$REQUIRED" ]] || rm -rf "$m"
done
ln -s $W/backend/node_modules $S/app/node_modules

start() { # imagem — mesmo volume e variáveis do docker-compose.yml
  docker run -d --name $C -v $VOL:/var/lib/postgresql/data -p 127.0.0.1::5432 \
    -e POSTGRES_USER=orbit -e POSTGRES_PASSWORD="$PASS" -e POSTGRES_DB=orbit "$1" >/dev/null
  for i in $(seq 1 120); do docker exec $C pg_isready -h 127.0.0.1 -U orbit -d orbit >/dev/null 2>&1 && break; sleep 0.5; done
  sleep 1; docker exec $C pg_isready -h 127.0.0.1 -U orbit -d orbit >/dev/null
  PORT=$(docker port $C 5432/tcp | cut -d: -f2); URL="postgresql://orbit:$PASS@127.0.0.1:$PORT/orbit"
}
stop() { docker stop -t 30 $C >/dev/null; docker rm $C >/dev/null; }
owner() { docker run --rm --user root -v $VOL:/var/lib/postgresql/data --entrypoint chown "$2" -R "$1" /var/lib/postgresql/data; }
provision() { (cd $W/backend && DATABASE_ROLE_BOOTSTRAP_ONLY="${BOOT:-}" DIRECT_DATABASE_URL="$URL" DATABASE_URL="$URL" APP_DATABASE_USER=orbit_app APP_DATABASE_PASSWORD="$(openssl rand -hex 16)" DATABASE_ALLOW_COMBINED_ROLE=true \
   npx ts-node src/scripts/provision-database-roles.ts 2>&1 | tail -1); }
sql() { docker exec $C psql -XqAt -U orbit -d orbit -v ON_ERROR_STOP=1 -c "$1"; }
# Ordena por uuid: a ordem de texto muda com a collation (musl -> glibc).
FINGERPRINT="SELECT (SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL)
  ||'/'||(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relforcerowsecurity)
  ||'/'||(SELECT count(*) FROM pg_policies)
  ||'/'||(SELECT md5(string_agg(id::text||label, ',' ORDER BY id)) FROM orbit_image_rehearsal)"

echo "== 1. Banco criado pela imagem ATUAL do compose (alpine)"
start $OLD
sql "SELECT 'collate=' || datcollate || ' ctype=' || datctype FROM pg_database WHERE datname = current_database()"
echo "== 2. Migrations anteriores à $REQUIRED"
BOOT=true provision
(cd $S/app && DIRECT_DATABASE_URL="$URL" npx prisma migrate deploy 2>&1 | grep -E "applied|Error" | tail -2)
provision
sql "CREATE TABLE orbit_image_rehearsal (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), label text NOT NULL);
     CREATE INDEX orbit_image_rehearsal_label ON orbit_image_rehearsal (label);
     INSERT INTO orbit_image_rehearsal (label) SELECT 'registro-' || g || '-ação' FROM generate_series(1,200) g;"
BEFORE=$(sql "$FINGERPRINT"); echo "impressão digital: $BEFORE"
stop

echo "== 3. Mesmo volume, imagem NOVA (chown 70 -> 26), antes da migration"
owner 26:26 $NEW
start $NEW
[ "$(sql "$FINGERPRINT")" = "$BEFORE" ] && echo "dados idênticos após troca de imagem"
sql "SELECT version()" | cut -c1-60
# musl -> glibc muda a ordenação de texto: índices B-tree de texto precisam
# ser reconstruídos antes de qualquer escrita.
T0=$(date +%s); sql "REINDEX DATABASE orbit"; echo "REINDEX DATABASE: $(( $(date +%s) - T0 ))s"
stop
echo "== 3b. Reversão para alpine (chown 26 -> 70) ainda é possível"
owner 70:70 $OLD; start $OLD; [ "$(sql "$FINGERPRINT")" = "$BEFORE" ] && echo "reversão OK: dados idênticos"; stop
owner 26:26 $NEW

echo "== 4. Imagem NOVA + migration obrigatória (e posteriores) + provisionamento"
start $NEW
(cd $W/backend && DIRECT_DATABASE_URL="$URL" npx prisma migrate deploy 2>&1 | grep -E "applied|Error" | tail -2)
provision
sql "SELECT 'extensions_ready=' || app_database_extensions_ready()"
FINAL=$(sql "$FINGERPRINT"); echo "impressão digital: $FINAL"
[ "${FINAL##*/}" = "${BEFORE##*/}" ] && echo "dados do ensaio preservados"
stop
echo "== Ensaio concluído"
