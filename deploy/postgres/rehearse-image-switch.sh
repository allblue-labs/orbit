#!/usr/bin/env bash
# Ensaio ISOLADO da troca de imagem de produção no mesmo volume de dados:
# CNPG atual (sem PostGIS) -> orbit-postgres, antes e depois da migration
# obrigatória 20261217122000. Só usa volume e contêiner descartáveis locais;
# nunca aponta para um banco existente. Requer a imagem local
# (deploy/postgres/build-image.sh --load) e backend/node_modules.
#
# Independente de produto: os dados sintéticos ficam numa tabela própria do
# ensaio, e o passo 2 aplica só as migrations anteriores à obrigatória (as
# posteriores, como as do Toolkit, já exigem as extensões).
#
#   deploy/postgres/rehearse-image-switch.sh
set -euo pipefail
W="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
S="$(mktemp -d)"
OLD=ghcr.io/cloudnative-pg/postgresql:17.12-202611300810-standard-trixie@sha256:1c5cf41945f978ab5d0147b48f73f5b39baa06c6c7e369726a25645c69db834f
NEW=orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1
REQUIRED=20261217122000_cn01a_require_shared_extensions
VOL=orbit-shared-image-rehearsal; C=orbit-shared-image-rehearsal
cleanup() { docker rm -f $C >/dev/null 2>&1 || true; docker volume rm -f $VOL >/dev/null 2>&1 || true; rm -rf "$S"; }
trap cleanup EXIT
docker rm -f $C >/dev/null 2>&1 || true; docker volume rm -f $VOL >/dev/null 2>&1 || true
mkdir -p $S/app && cp -R $W/backend/prisma $S/app/prisma && cp $W/backend/prisma.config.ts $S/app/
# Só o que já roda na imagem atual: tudo antes da migration obrigatória.
for m in $S/app/prisma/migrations/*/; do
  name=$(basename "$m"); [[ "$name" < "$REQUIRED" ]] || rm -rf "$m"
done
ln -s $W/backend/node_modules $S/app/node_modules

start() { # image
  docker run -d --name $C --user 26 -v $VOL:/data -e PGDATA=/data/pgdata -p 127.0.0.1::5432 --entrypoint postgres "$1" \
    -D /data/pgdata -c listen_addresses='*' >/dev/null
  for i in $(seq 1 60); do docker exec $C pg_isready -h 127.0.0.1 -U orbit -d postgres >/dev/null 2>&1 && break; sleep 0.5; done
  PORT=$(docker port $C 5432/tcp | cut -d: -f2); URL="postgresql://orbit@127.0.0.1:$PORT/orbit"
}
stop() { docker stop -t 30 $C >/dev/null; docker rm $C >/dev/null; }
provision() { (cd $W/backend && DATABASE_ROLE_BOOTSTRAP_ONLY="${BOOT:-}" DIRECT_DATABASE_URL="$URL" DATABASE_URL="$URL" APP_DATABASE_USER=orbit_app APP_DATABASE_PASSWORD="$(openssl rand -hex 16)" DATABASE_ALLOW_COMBINED_ROLE=true \
   npx ts-node src/scripts/provision-database-roles.ts 2>&1 | tail -1); }
sql() { docker exec $C psql -XqAt -U orbit -d orbit -v ON_ERROR_STOP=1 -c "$1"; }
# Ordena por uuid: a ordem de texto muda com a collation (musl -> glibc).
FINGERPRINT="SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r')
  ||'/'||(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relforcerowsecurity)
  ||'/'||(SELECT count(*) FROM pg_policies)
  ||'/'||(SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL)
  ||'/'||(SELECT md5(string_agg(id::text||label, ',' ORDER BY id)) FROM orbit_image_rehearsal)
  ||'/'||encode(digest('orbit','sha256'),'hex')"

echo "== 1. Banco criado pela imagem ATUAL de produção (CNPG), como no initdb do cluster"
docker run --rm --user root -v $VOL:/data --entrypoint sh $OLD -c 'install -d -o 26 -g 26 -m 700 /data/pgdata'
docker run --rm --user 26 -v $VOL:/data --entrypoint initdb $OLD -D /data/pgdata --encoding=UTF8 --locale=C.UTF-8 -U orbit --auth=trust >/dev/null
docker run --rm --user 26 -v $VOL:/data --entrypoint sh $OLD -c "echo 'host all all all trust' >> /data/pgdata/pg_hba.conf"
start $OLD
docker exec $C psql -XqAt -U orbit -d postgres -c 'CREATE DATABASE orbit'
echo "== 2. Migrations anteriores à $REQUIRED"
BOOT=true provision
(cd $S/app && DIRECT_DATABASE_URL="$URL" npx prisma migrate deploy 2>&1 | grep -E "migrations? (have been|found)|applied|Error" | tail -3)
provision
echo "== 3. Dados sintéticos do ensaio (texto indexado)"
sql "CREATE TABLE orbit_image_rehearsal (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), label text NOT NULL);
     CREATE INDEX orbit_image_rehearsal_label ON orbit_image_rehearsal (label);
     INSERT INTO orbit_image_rehearsal (label) SELECT 'registro-' || g || '-ação' FROM generate_series(1,200) g;"
BEFORE=$(sql "$FINGERPRINT"); echo "impressão digital: $BEFORE"
stop

echo "== 4. Mesmo volume, imagem NOVA, antes da migration (ponto reversível)"
start $NEW
AFTER_SWITCH=$(sql "$FINGERPRINT"); [ "$AFTER_SWITCH" = "$BEFORE" ] && echo "dados idênticos após troca de imagem"
sql "SELECT version()"
stop
echo "== 4b. Reversão para a imagem ATUAL ainda é possível"
start $OLD; [ "$(sql "$FINGERPRINT")" = "$BEFORE" ] && echo "reversão OK: dados idênticos"; stop

echo "== 5. Imagem NOVA + migration obrigatória (e posteriores) + provisionamento"
start $NEW
(cd $W/backend && DIRECT_DATABASE_URL="$URL" npx prisma migrate deploy 2>&1 | grep -E "Applying|applied|Error" | tail -3)
provision
sql "SELECT 'extensions_ready=' || app_database_extensions_ready()"
sql "SELECT string_agg(extname||'@'||extnamespace::regnamespace||'='||extversion, ',' ORDER BY extname) FROM pg_extension"
sql "SELECT 'runtime usage postgis=' || has_schema_privilege('orbit_app','postgis','USAGE') || ' extensions=' || has_schema_privilege('orbit_app','extensions','USAGE') || ' create=' || has_schema_privilege('orbit_app','extensions','CREATE')"
FINAL=$(sql "$FINGERPRINT"); echo "impressão digital: $FINAL"
# Campos 5 e 6: dados do ensaio e pgcrypto (o resto muda com as migrations).
[ "$(echo "$FINAL" | cut -d/ -f5-6)" = "$(echo "$BEFORE" | cut -d/ -f5-6)" ] && echo "dados do ensaio preservados"
stop

echo "== 6. Depois da extensão criada, voltar à imagem ATUAL quebra o uso espacial (ponto sem retorno)"
start $OLD
sql "SELECT postgis.postgis_full_version()" 2>&1 | head -1 || true
stop
echo "== Ensaio concluído"
