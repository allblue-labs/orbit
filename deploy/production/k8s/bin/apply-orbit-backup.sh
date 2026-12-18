#!/usr/bin/env bash
# Aplica o backup do Orbit no R2 (apps/orbit/backup.yaml) com a imagem
# `backup` da release assinada. Chamado pelo deploy-orbit.sh; pode rodar
# sozinho para ativar o backup sem reimplantar a aplicação:
#   bash deploy/production/k8s/bin/apply-orbit-backup.sh <release.json>
# Sem os Secrets (bin/configure-backup-secrets.sh) não aplica nada.
set -Eeuo pipefail
release=${1:?Informe o release.json da release de produção}
here=$(cd "$(dirname "$0")" && pwd)
base="$here/../apps/orbit"
pub="$here/../../orbit-release-signing.pub"
export KUBECONFIG=${KUBECONFIG:-$HOME/.kube/allblue-prod.yaml}
kubectl get ns orbit >/dev/null 2>&1 || ssh -fN -o ExitOnForwardFailure=yes -L 127.0.0.1:16443:127.0.0.1:6443 allblue-prod

faltando=()
for s in orbit-backup-r2-write orbit-backup-r2-read orbit-backup-passphrase orbit-backup-restore-db orbit-db-roles; do
    kubectl -n orbit get secret "$s" >/dev/null 2>&1 || faltando+=("$s")
done
if (( ${#faltando[@]} )); then
    echo "Backup NÃO ativado: faltam os Secrets ${faltando[*]} (rode bin/configure-backup-secrets.sh)." >&2
    exit 3
fi

img=$(python3 -I - "$release" <<'PY'
import json, re, sys
m = json.load(open(sys.argv[1]))
if m.get("deployment") != "production" or m.get("sourceBranch") != "main":
    sys.exit("Release não é de produção a partir da main.")
ref = m.get("images", {}).get("backup", {}).get("digest", "")
if not re.fullmatch(r"docker\.io/allbluelabs/orbit-api@sha256:[a-f0-9]{64}", ref):
    sys.exit("A release não tem imagem de backup (gere com ORBIT_BUILD_BACKUP_IMAGE=true).")
print(ref)
PY
)
cosign verify --key "$pub" --insecure-ignore-tlog "$img" >/dev/null 2>&1 \
    || { echo "Assinatura inválida ou ausente: $img" >&2; exit 1; }

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
cp "$base/backup.yaml" "$work/backup.yaml"
cat > "$work/kustomization.yaml" <<YAML
resources: [backup.yaml]
images:
  - {name: orbit-backup, newName: docker.io/allbluelabs/orbit-api, digest: ${img#*@}}
YAML
kubectl apply -k "$work"
echo "Backup no R2 ativo: orbit-backup (diário 03:15 UTC; domingo = semanal) e orbit-backup-verify (domingo 05:15 UTC)."
