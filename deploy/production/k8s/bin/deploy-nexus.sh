#!/usr/bin/env bash
# Implanta uma release de produção do Nexus/site (allblue-labs.com).
#   bash deploy/production/k8s/bin/deploy-nexus.sh ~/allblue-releases/out/nexus-production-<sha12>/release.json
# Recusa releases que não sejam de produção, da main e com todas as imagens
# assinadas pela chave de release (deploy/production/release-signing.pub).
set -Eeuo pipefail
release=${1:?Informe o release.json da release de produção do Nexus}
here=$(cd "$(dirname "$0")" && pwd)
base="$here/../apps/nexus"
pub="$here/../../release-signing.pub"
export KUBECONFIG=${KUBECONFIG:-$HOME/.kube/allblue-prod.yaml}
kubectl get ns nexus >/dev/null 2>&1 || ssh -fN -o ExitOnForwardFailure=yes -L 127.0.0.1:16443:127.0.0.1:6443 allblue-prod

eval "$(python3 -I - "$release" <<'PY'
import json, re, shlex, sys
m = json.load(open(sys.argv[1]))
if m.get("deployment") != "production" or m.get("sourceBranch") != "main" or not m.get("tag", "").startswith("nexus-production-"):
    sys.exit("Release não é do Nexus em produção a partir da main.")
ref = lambda k: m["images"][k]["digest"]
pat = r"docker\.io/allbluelabs/orbit-api@sha256:[a-f0-9]{64}"
imgs = {"API": ref("api"), "WEB": ref("web"), "MIGRATOR": ref("migrate")}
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
for img in "$IMG_API" "$IMG_WEB" "$IMG_MIGRATOR"; do
    cosign verify --key "$pub" --insecure-ignore-tlog "$img" >/dev/null 2>&1 \
        || { echo "Assinatura inválida ou ausente: $img" >&2; exit 1; }
done
echo "    3 imagens assinadas pela chave de release."
digest() { echo "${1#*@}"; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT

echo "==> 1/4 Infra (banco, borda, rotas, Services, políticas)"
cp "$base"/*.yaml "$work"/
kubectl apply -k "$work"
kubectl -n nexus wait cluster/nexus-db --for=condition=Ready --timeout=300s

echo "==> 2/4 Migração"
mkdir "$work/migrate"
sed "s/RELEASE_TAG/$TAG/" "$base/migrate-job.yaml" > "$work/migrate/job.yaml"
cat > "$work/migrate/kustomization.yaml" <<YAML
resources: [job.yaml]
images:
  - {name: nexus-migrator, newName: docker.io/allbluelabs/orbit-api, digest: $(digest "$IMG_MIGRATOR")}
YAML
job="nexus-migrate-$TAG"
if kubectl -n nexus get job "$job" >/dev/null 2>&1; then
    kubectl -n nexus get job "$job" -o jsonpath='{.status.succeeded}' | grep -q 1 \
        || { echo "Job $job já existe e não concluiu; investigue antes de repetir." >&2; exit 1; }
    echo "    Migração desta release já concluída."
else
    kubectl apply -k "$work/migrate"
    if ! kubectl -n nexus wait "job/$job" --for=condition=Complete --timeout=600s; then
        kubectl -n nexus logs "job/$job" --tail=50 >&2 || true
        echo "Migração falhou; a aplicação não foi atualizada." >&2
        exit 1
    fi
fi

echo "==> 3/4 Aplicação"
mkdir "$work/app"
cp "$base/app.yaml" "$work/app/app.yaml"
cat > "$work/app/kustomization.yaml" <<YAML
resources: [app.yaml]
images:
  - {name: nexus-api, newName: docker.io/allbluelabs/orbit-api, digest: $(digest "$IMG_API")}
  - {name: nexus-web, newName: docker.io/allbluelabs/orbit-api, digest: $(digest "$IMG_WEB")}
YAML
kubectl apply -k "$work/app"
kubectl -n nexus annotate deploy nexus-api nexus-web allblue.io/release="$TAG" --overwrite >/dev/null

echo "==> 4/4 Rollout"
for d in nexus-api nexus-web nexus-edge; do
    kubectl -n nexus rollout status "deploy/$d" --timeout=600s
done
echo "Nexus $TAG implantado."
