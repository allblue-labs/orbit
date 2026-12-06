#!/usr/bin/env bash
# Executar no Mac/CI; nunca no servidor. Um repositório privado. A imagem de backup é opcional.
set -Eeuo pipefail
# O Docker Hub às vezes perde um envio ("blob upload unknown") ou demora a
# expor a assinatura recém-anexada à imagem. O envio é repetido, e a
# assinatura só é aceita depois de verificada com a chave pública.
retry_push() {
    local attempt
    for attempt in 1 2 3; do
        "$@" && return 0
        [[ $attempt == 3 ]] && break
        echo "Envio ao registro falhou; nova tentativa ($attempt/3) em 15 s." >&2
        sleep 15
    done
    return 1
}
sign_verified() {
    local reference=$1 out=$2 attempt wait
    for attempt in 1 2 3; do
        cosign sign --yes --use-signing-config=false --tlog-upload=false --key "$signing_key" "$reference"
        for wait in 0 5 10 20 30 60; do
            sleep "$wait"
            if cosign verify --key "$public_key" --insecure-ignore-tlog "$reference" > "$out" 2>/dev/null; then
                return 0
            fi
        done
        echo "Assinatura de $reference não apareceu no registro; assinando de novo ($attempt/3)." >&2
    done
    echo "Não foi possível publicar a assinatura de $reference." >&2
    return 1
}
cd "$(dirname "$0")/../../.."
[[ -z $(git -c core.fsmonitor=false status --porcelain) ]] || { echo 'Faça commit das alterações antes de gerar imagens.' >&2; exit 1; }
sha=$(git rev-parse HEAD)
deployment=${ORBIT_RELEASE_DEPLOYMENT:-staging}
case "$deployment" in staging|production) ;; *) echo 'Ambiente de release inválido.' >&2; exit 1 ;; esac
# Staging sai somente da branch staging; produção, somente da main. Em ambos
# os casos o HEAD local precisa ser exatamente o commit publicado no GitHub.
source_branch=staging
[[ $deployment == staging ]] || source_branch=main
branch=$(git symbolic-ref --quiet --short HEAD || true)
[[ $branch == "$source_branch" ]] || { echo "Use a branch $source_branch para releases de $deployment." >&2; exit 1; }
remote=${ORBIT_RELEASE_GIT_REMOTE:-${ORBIT_STAGING_GIT_REMOTE:-git@github.com:allblue-labs/orbit.git}}
published=$(git ls-remote --exit-code "$remote" "refs/heads/$source_branch")
[[ ${published%%[[:space:]]*} == "$sha" ]] || { echo "HEAD diverge da $source_branch publicada." >&2; exit 1; }
if [[ -n ${NEXT_PUBLIC_SENTRY_DSN:-} && ${NEXT_PUBLIC_SENTRY_ENVIRONMENT:-} != "$deployment" ]]; then
    echo 'NEXT_PUBLIC_SENTRY_ENVIRONMENT deve corresponder ao ambiente da release.' >&2
    exit 1
fi
tag="$deployment-${sha:0:12}"
created=$(date -u +%Y-%m-%dT%H:%M:%SZ)
repository=docker.io/allbluelabs/orbit-api
output=${ORBIT_RELEASE_OUTPUT:?Informe ORBIT_RELEASE_OUTPUT fora do repositório}
mkdir -p "$output"
if [[ $deployment == production ]]; then
    command -v trivy >/dev/null || { echo 'Instale o Trivy no executor de produção.' >&2; exit 1; }
    command -v cosign >/dev/null || { echo 'Instale o Cosign no executor de produção.' >&2; exit 1; }
    signing_key=${ORBIT_RELEASE_SIGNING_KEY:?Informe a referência da chave privada de release}
    public_key=${ORBIT_RELEASE_PUBLIC_KEY:?Informe o caminho da chave pública confiável de release}
    [[ -r $public_key ]] || { echo 'Chave pública de release indisponível.' >&2; exit 1; }
    if [[ -e $output/release.json || -e $output/docker-compose.lock.yml ]]; then
        echo 'Use um diretório de saída novo para cada release de produção.' >&2
        exit 1
    fi
fi
# O driver docker clássico não suporta atestações em todos os Docker Desktop.
# Um builder dedicado evita mudar o builder selecionado de outros projetos.
builder=${ORBIT_BUILDX_BUILDER:-orbit-staging}
if ! docker buildx inspect "$builder" >/dev/null 2>&1; then
    docker buildx create --name "$builder" --driver docker-container >/dev/null
fi
components=(api migrator frontend pgbouncer)
if [[ ${ORBIT_BUILD_BACKUP_IMAGE:-false} == true ]]; then components+=(backup); fi
for component in "${components[@]}"; do
    case "$component" in
        backup) context=backend; target=backup ;;
        api) context=backend; target=runner ;;
        migrator) context=backend; target=migrator ;;
        frontend) context=frontend; target=runner ;;
        pgbouncer) context=deploy/pgbouncer; target=runner ;;
    esac
    image="$repository:$tag-$component"
    build_args=(--target "$target")
    if [[ $deployment == production ]]; then
        # Sem cache: as bases são fixadas por digest, então uma camada de
        # apt-get upgrade em cache nunca receberia correções novas (o OpenSSL
        # 3.5.9 de uma build antiga barrou a release em 04/12).
        build_args+=(--sbom=true --no-cache)
    fi
    if [[ $component == frontend ]]; then
        build_args+=(--build-arg NEXT_PUBLIC_SENTRY_DSN --build-arg NEXT_PUBLIC_SENTRY_ENVIRONMENT)
    fi
    # Digest é obtido do próprio resultado do push, não de uma tag mutável.
    retry_push docker buildx build "${build_args[@]}" --builder "$builder" --platform linux/amd64 --pull --provenance=mode=min \
        --build-arg "ORBIT_COMMIT_SHA=$sha" \
        --build-arg "ORBIT_BUILD_TIME=$created" --tag "$image" \
        --metadata-file "$output/$component.json" --push "$context" || exit 1
done
if [[ $deployment == production ]]; then
    references=()
    for component in "${components[@]}"; do
        digest=$(python3 - "$output/$component.json" <<'PY'
import json, pathlib, re, sys
digest = json.loads(pathlib.Path(sys.argv[1]).read_text())['containerimage.digest']
if not re.fullmatch(r'sha256:[a-f0-9]{64}', digest):
    raise SystemExit('Digest inválido.')
print(digest)
PY
)
        reference="$repository@$digest"
        references+=("$reference")
        docker buildx imagetools inspect "$reference" \
            --format '{{ if .SBOM.SPDX }}{{ json .SBOM.SPDX }}{{ else }}{{ json (index .SBOM "linux/amd64").SPDX }}{{ end }}' \
            > "$output/$component.spdx.json"
        python3 - "$output/$component.spdx.json" <<'PY'
import json, pathlib, sys
inventory = json.loads(pathlib.Path(sys.argv[1]).read_text())
if not isinstance(inventory, dict) or 'spdxVersion' not in inventory or not inventory.get('packages'):
    raise SystemExit('SBOM SPDX ausente ou sem inventário de pacotes.')
PY
        # Relatório completo (inclui o que ainda não tem correção publicada) e
        # gate: bloqueia a release se houver HIGH/CRITICAL com correção disponível.
        trivy image --image-src remote --platform linux/amd64 --scanners vuln \
            --severity HIGH,CRITICAL --exit-code 0 --format json \
            --output "$output/$component.scan-all.json" "$reference"
        trivy image --image-src remote --platform linux/amd64 --scanners vuln \
            --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 --format json \
            --output "$output/$component.scan.json" "$reference"
    done
    for index in "${!references[@]}"; do
        reference=${references[$index]}
        component=${components[$index]}
        sign_verified "$reference" "$output/$component.signature.json" || exit 1
    done
fi
python3 - "$output" "$repository" "$tag" "$sha" "$created" "${ORBIT_BUILD_BACKUP_IMAGE:-false}" "$deployment" <<'PY'
import json, pathlib, re, sys
p=pathlib.Path(sys.argv[1]); repository, tag, sha, created, include_backup, deployment=sys.argv[2:]
services={'api':'api', 'worker':'api', 'documents':'api', 'migrate':'migrator', 'bootstrap-admin':'migrator', 'storage-migration':'migrator', 'frontend':'frontend', 'pgbouncer':'pgbouncer'}
lock=['# Referências imutáveis publicadas no Docker Hub privado.', 'services:']
manifest={'commit': sha, 'created': created, 'tag': tag, 'deployment': deployment, 'images': {}}
manifest['sourceBranch']='staging' if deployment == 'staging' else 'main'
for service, component in services.items():
    digest=json.loads((p/(component+'.json')).read_text())['containerimage.digest']
    if not re.fullmatch(r'sha256:[a-f0-9]{64}',digest): raise SystemExit('Digest inválido.')
    reference=repository+'@'+digest
    lock += ['  '+service+':', '    image: '+reference]
    if service == 'storage-migration':
        lock += ['    profiles: [storage-migration]']
    manifest['images'][service]={'tag': repository+':'+tag+'-'+component, 'digest': reference}
if include_backup == 'true':
    backup_digest=json.loads((p/'backup.json').read_text())['containerimage.digest']
    if not re.fullmatch(r'sha256:[a-f0-9]{64}', backup_digest): raise SystemExit('Digest inválido para backup.')
    manifest['images']['backup']={'tag': repository+':'+tag+'-backup', 'digest': repository+'@'+backup_digest}
(p/'docker-compose.lock.yml').write_text('\n'.join(lock)+'\n')
(p/'release.json').write_text(json.dumps(manifest,indent=2)+'\n')
print('Release publicada:', tag, '\nLock:', p/'docker-compose.lock.yml')
PY
