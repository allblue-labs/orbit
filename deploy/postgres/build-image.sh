#!/usr/bin/env bash
# Build reprodutível da imagem PostgreSQL compartilhada do Orbit.
#
#   deploy/postgres/build-image.sh                 # OCI multiplataforma em ./dist
#   deploy/postgres/build-image.sh --load          # só a plataforma local, no Docker
#   deploy/postgres/build-image.sh --push <ref>    # publica (ação manual, fora do CI)
#
# O estágio "orbit-postgres" de backend/Dockerfile é a única definição. Com o
# mesmo SOURCE_DATE_EPOCH, as mesmas bases (por digest) e os mesmos pacotes
# (snapshot Debian + arquivo PGDG), o digest do índice OCI se repete.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# 2026-11-23T00:00:00Z: o mesmo instante do snapshot Debian da base.
export SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH:-1795392000}"
PLATFORMS="${ORBIT_POSTGRES_PLATFORMS:-linux/amd64,linux/arm64}"
TAG="orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1"

common=(
  --file "$ROOT/backend/Dockerfile"
  --target orbit-postgres
  --build-arg SOURCE_DATE_EPOCH
  --provenance=false --sbom=false
)
# Prova de reprodutibilidade: ORBIT_POSTGRES_NO_CACHE=1 refaz tudo do zero.
[[ "${ORBIT_POSTGRES_NO_CACHE:-}" == 1 ]] && common+=(--no-cache)

case "${1:-}" in
  --load)
    docker buildx build "${common[@]}" \
      --output "type=docker,name=$TAG,rewrite-timestamp=true,oci-mediatypes=true" \
      "$ROOT/backend"
    ;;
  --push)
    ref="${2:?informe a referência de destino, ex.: docker.io/allbluelabs/orbit-postgres}"
    docker buildx build "${common[@]}" --platform "$PLATFORMS" \
      --output "type=image,name=${ref}:${TAG#*:},push=true,rewrite-timestamp=true,oci-mediatypes=true" \
      "$ROOT/backend"
    ;;
  *)
    out="${ORBIT_POSTGRES_OUT:-$ROOT/deploy/postgres/dist}"
    rm -rf "$out" && mkdir -p "$out"
    docker buildx build "${common[@]}" --platform "$PLATFORMS" \
      --output "type=oci,dest=$out/orbit-postgres.tar,tar=true,rewrite-timestamp=true,oci-mediatypes=true" \
      "$ROOT/backend"
    tar -xOf "$out/orbit-postgres.tar" index.json \
      | python3 -c 'import json,sys; [print(m["digest"]) for m in json.load(sys.stdin)["manifests"]]'
    ;;
esac
