#!/usr/bin/env bash
# Cria os Secrets do backup do Orbit no R2. Rode no SEU terminal do Mac:
#   bash deploy/production/k8s/bin/configure-backup-secrets.sh
# As chaves dos tokens R2 são digitadas sem eco e vão direto para o cluster;
# nada é gravado em disco nem impresso. Secrets que já existem não são
# tocados (trocar a senha de cifra deixaria os backups antigos ilegíveis).
set -Eeuo pipefail
export KUBECONFIG=${KUBECONFIG:-$HOME/.kube/allblue-prod.yaml}
kubectl get ns orbit >/dev/null 2>&1 || ssh -fN -o ExitOnForwardFailure=yes -L 127.0.0.1:16443:127.0.0.1:6443 allblue-prod
existe() { kubectl -n orbit get secret "$1" >/dev/null 2>&1; }

# Mesma conta Cloudflare do storage do Orbit (Secret orbit-external).
conta=$(kubectl -n orbit get secret orbit-external -o jsonpath='{.data.R2_ACCOUNT_ID}' | base64 -d)
[[ $conta =~ ^[a-f0-9]{32}$ ]] || { echo 'R2_ACCOUNT_ID ausente ou inválido em orbit-external.' >&2; exit 1; }
endpoint="https://$conta.r2.cloudflarestorage.com"
unset conta

token_r2() { # nome, descrição
    local nome=$1 desc=$2 id segredo
    if existe "$nome"; then echo "  $nome já existe — mantido."; return; fi
    read -rp "Access Key ID do token $desc: " id
    read -rsp "Secret Access Key do token $desc: " segredo; echo
    [[ $id =~ ^[a-f0-9]{32}$ && $segredo =~ ^[a-f0-9]{64}$ ]] \
        || { echo "  Formato inesperado (R2 usa 32 e 64 caracteres hexadecimais); nada criado." >&2; exit 1; }
    kubectl -n orbit create secret generic "$nome" --from-env-file=<(
        printf 'ORBIT_BACKUP_R2_ENDPOINT=%s\nORBIT_BACKUP_R2_ACCESS_KEY_ID=%s\nORBIT_BACKUP_R2_SECRET_ACCESS_KEY=%s\n' \
            "$endpoint" "$id" "$segredo") >/dev/null
    unset id segredo
    echo "  $nome criado."
}

echo '==> Tokens R2 do bucket orbit-production-backups'
token_r2 orbit-backup-r2-write 'de ESCRITA (Object Read & Write)'
token_r2 orbit-backup-r2-read 'de LEITURA (Object Read only)'

echo '==> Senha de cifra dos backups'
if existe orbit-backup-passphrase; then
    echo '  orbit-backup-passphrase já existe — mantida.'
else
    kubectl -n orbit create secret generic orbit-backup-passphrase \
        --from-file=passphrase=<(openssl rand -hex 32 | tr -d "\n") >/dev/null
    echo '  Gerada e guardada no cluster. Ela é a ÚNICA forma de abrir os backups:'
    echo '  guarde uma cópia no seu cofre de senhas (fora do servidor).'
    kubectl -n orbit get secret orbit-backup-passphrase -o jsonpath='{.data.passphrase}' | base64 -d | pbcopy
    read -rp '  Copiada para a área de transferência. Cole no cofre e tecle Enter… ' _
    printf '' | pbcopy
    echo '  Área de transferência limpa.'
fi

if existe orbit-backup-restore-db; then
    echo '  orbit-backup-restore-db já existe — mantido.'
else
    kubectl -n orbit create secret generic orbit-backup-restore-db \
        --from-file=password=<(openssl rand -hex 32 | tr -d "\n") >/dev/null
    echo '  orbit-backup-restore-db criado (Postgres descartável do ensaio de restore).'
fi
echo 'Pronto. Avise o Claude para ativar e testar o backup.'
