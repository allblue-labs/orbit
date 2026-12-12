#!/usr/bin/env bash
# Implanta uma release de produção do Orbit no cluster.
#   bash deploy/production/k8s/bin/deploy-orbit.sh ~/allblue-releases/out/orbit-production-<sha12>/release.json
# Recusa releases que não sejam de produção, da main e com todas as imagens
# assinadas pela chave de release (deploy/production/orbit-release-signing.pub).
set -Eeuo pipefail
release=${1:?Informe o release.json da release de produção}
here=$(cd "$(dirname "$0")" && pwd)
base="$here/../apps/orbit"
pub="$here/../../orbit-release-signing.pub"
export KUBECONFIG=${KUBECONFIG:-$HOME/.kube/allblue-prod.yaml}
kubectl get ns orbit >/dev/null 2>&1 || ssh -fN -o ExitOnForwardFailure=yes -L 127.0.0.1:16443:127.0.0.1:6443 allblue-prod

eval "$(python3 -I - "$release" <<'PY'
import json, re, shlex, sys
m = json.load(open(sys.argv[1]))
if m.get("deployment") != "production" or m.get("sourceBranch") != "main":
    sys.exit("Release não é de produção a partir da main.")
ref = lambda k: m["images"][k]["digest"]
pat = r"docker\.io/allbluelabs/orbit-api@sha256:[a-f0-9]{64}"
imgs = {"API": ref("api"), "FRONTEND": ref("frontend"), "MIGRATOR": ref("migrate"), "PGBOUNCER": ref("pgbouncer")}
for k, v in imgs.items():
    if not re.fullmatch(pat, v):
        sys.exit(f"Digest inválido para {k}.")
tag = re.sub(r"[^a-z0-9-]", "-", m["tag"].lower())[:40]
print(f"TAG={shlex.quote(tag)}")
for k, v in imgs.items():
    print(f"IMG_{k}={shlex.quote(v)}")
PY
)"
echo "==> Release $TAG: conferindo assinaturas"
for img in "$IMG_API" "$IMG_FRONTEND" "$IMG_MIGRATOR" "$IMG_PGBOUNCER"; do
    cosign verify --key "$pub" --insecure-ignore-tlog "$img" >/dev/null 2>&1 \
        || { echo "Assinatura inválida ou ausente: $img" >&2; exit 1; }
done
echo "    4 imagens assinadas pela chave de release."

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
cp "$base"/*.yaml "$work"/
digest() { echo "${1#*@}"; }
cat >> "$work/kustomization.yaml" <<YAML
images:
  - {name: orbit-api, newName: docker.io/allbluelabs/orbit-api, digest: $(digest "$IMG_API")}
  - {name: orbit-frontend, newName: docker.io/allbluelabs/orbit-api, digest: $(digest "$IMG_FRONTEND")}
  - {name: orbit-migrator, newName: docker.io/allbluelabs/orbit-api, digest: $(digest "$IMG_MIGRATOR")}
  - {name: orbit-pgbouncer, newName: docker.io/allbluelabs/orbit-api, digest: $(digest "$IMG_PGBOUNCER")}
YAML

echo "==> 1/4 Infra (banco, configuração, PgBouncer, Redis, borda, rotas, políticas)"
kubectl apply -k "$work"
kubectl -n orbit wait cluster/orbit-db --for=condition=Ready --timeout=300s

# A migração conecta direto no orbit-db e cria os papéis de runtime; o
# PgBouncer só fica saudável depois dela (a sonda autentica como orbit_app).
echo "==> 2/4 Migração"
mkdir "$work/migrate"
sed "s/RELEASE_TAG/$TAG/" "$base/migrate-job.yaml" > "$work/migrate/job.yaml"
cat > "$work/migrate/kustomization.yaml" <<YAML
resources: [job.yaml]
images:
  - {name: orbit-migrator, newName: docker.io/allbluelabs/orbit-api, digest: $(digest "$IMG_MIGRATOR")}
YAML
job="orbit-migrate-$TAG"
if kubectl -n orbit get job "$job" >/dev/null 2>&1; then
    kubectl -n orbit get job "$job" -o jsonpath='{.status.succeeded}' | grep -q 1 \
        || { echo "Job $job já existe e não concluiu; investigue antes de repetir." >&2; exit 1; }
    echo "    Migração desta release já concluída."
else
    kubectl apply -k "$work/migrate"
    if ! kubectl -n orbit wait "job/$job" --for=condition=Complete --timeout=900s; then
        kubectl -n orbit logs "job/$job" --tail=50 >&2 || true
        echo "Migração falhou; a aplicação não foi atualizada." >&2
        exit 1
    fi
fi

kubectl -n orbit rollout status deploy/pgbouncer --timeout=300s
kubectl -n orbit rollout status deploy/redis-hotpath --timeout=120s

echo "==> 3/4 Aplicação"
mkdir "$work/app"
cp "$base/app.yaml" "$work/app/app.yaml"
cat > "$work/app/kustomization.yaml" <<YAML
resources: [app.yaml]
images:
  - {name: orbit-api, newName: docker.io/allbluelabs/orbit-api, digest: $(digest "$IMG_API")}
  - {name: orbit-frontend, newName: docker.io/allbluelabs/orbit-api, digest: $(digest "$IMG_FRONTEND")}
YAML
kubectl apply -k "$work/app"
kubectl -n orbit annotate deploy orbit-api orbit-worker orbit-documents orbit-frontend \
    allblue.io/release="$TAG" --overwrite >/dev/null

echo "==> 4/4 Rollout"
for d in orbit-api orbit-worker orbit-documents orbit-frontend orbit-edge; do
    kubectl -n orbit rollout status "deploy/$d" --timeout=600s
done
echo "Orbit $TAG implantado."

# Backup no R2 com a imagem `backup` desta release. Sem os Secrets ele avisa
# e não bloqueia o deploy (a aplicação já está no ar).
echo "==> Backup"
bash "$here/apply-orbit-backup.sh" "$release" || echo "    ATENÇÃO: backup no R2 não atualizado (veja a mensagem acima)." >&2
