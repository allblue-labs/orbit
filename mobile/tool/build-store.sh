#!/usr/bin/env bash
# Gera os artefatos das LOJAS (Google Play e App Store) do app Orbit.
#
#   bash mobile/tool/build-store.sh            # Android e iOS
#   bash mobile/tool/build-store.sh android    # só o AAB
#   bash mobile/tool/build-store.sh ios        # só o IPA
#
# Regras (as mesmas das imagens do servidor):
# - Só a partir da branch main, árvore limpa e igual à main publicada.
# - Ambiente de produção versionado: config/store-production.json
#   (API https://portal-orbit.com.br). Staging é só para instalação local.
# - Arquivos privados vêm de ORBIT_MOBILE_PRIVATE_DIR (padrão
#   ~/allblue-releases/mobile): google-services.json, GoogleService-Info.plist
#   e key.properties (que aponta para a chave de upload). Nada disso é versionado.
# - Push em produção (APNs production) e App Links no iOS, sem depender de
#   arquivos locais de desenvolvimento.
set -Eeuo pipefail
alvo=${1:-todos}
case "$alvo" in todos|android|ios) ;; *) echo "Use: $0 [android|ios]" >&2; exit 1 ;; esac
cd "$(dirname "$0")/.."
raiz=$(git rev-parse --show-toplevel)
[[ $(git -C "$raiz" symbolic-ref --quiet --short HEAD || true) == main ]] \
    || { echo 'Builds de loja saem somente da branch main.' >&2; exit 1; }
[[ -z $(git -C "$raiz" -c core.fsmonitor=false status --porcelain) ]] \
    || { echo 'Faça commit das alterações antes de gerar os apps.' >&2; exit 1; }
remoto=${ORBIT_RELEASE_GIT_REMOTE:-git@github.com:allblue-labs/orbit.git}
publicado=$(git ls-remote --exit-code "$remoto" refs/heads/main)
sha=$(git -C "$raiz" rev-parse HEAD)
[[ ${publicado%%[[:space:]]*} == "$sha" ]] || { echo 'HEAD diverge da main publicada.' >&2; exit 1; }

privado=${ORBIT_MOBILE_PRIVATE_DIR:-$HOME/allblue-releases/mobile}
config=config/store-production.json
versao=$(sed -nE 's/^version:[[:space:]]*([^[:space:]]+).*/\1/p' pubspec.yaml)
saida=${ORBIT_MOBILE_OUTPUT:-$HOME/allblue-releases/out/mobile-$versao-${sha:0:12}}
[[ ! -e $saida ]] || { echo "Já existe $saida. Aumente a versão em pubspec.yaml (o número após + sobe a cada envio)." >&2; exit 1; }

copia() { # origem destino
    [[ -r "$privado/$1" ]] || { echo "Falta $privado/$1 (veja docs/store-release.md)." >&2; exit 1; }
    install -m 600 "$privado/$1" "$2"
}
limpa() { rm -f android/app/google-services.json android/key.properties ios/Runner/GoogleService-Info.plist ios/Flutter/Push.local.xcconfig ios/Flutter/AppLinks.local.xcconfig ios/Flutter/Variant.local.xcconfig; }
# O app das lojas usa sempre o identificador oficial: nenhuma variante local.
limpa
trap limpa EXIT

echo "==> Orbit $versao (${sha:0:12}) para as lojas — API $(python3 -c 'import json;print(json.load(open("config/store-production.json"))["ORBIT_API_URL"])')"
mkdir -p "$saida"
flutter pub get >/dev/null

if [[ $alvo != ios ]]; then
    echo "==> Android (AAB para o Google Play)"
    copia google-services.json android/app/google-services.json
    copia key.properties android/key.properties
    flutter build appbundle --release --obfuscate \
        --split-debug-info="$saida/simbolos/android" --dart-define-from-file="$config"
    cp build/app/outputs/bundle/release/app-release.aab "$saida/orbit-$versao.aab"
    if [[ -f build/app/outputs/mapping/release/mapping.txt ]]; then
        cp build/app/outputs/mapping/release/mapping.txt "$saida/android-mapping.txt"
    fi
    jarsigner -verify "$saida/orbit-$versao.aab" >/dev/null \
        && echo "    AAB assinado com a chave de upload."
fi

if [[ $alvo != android ]]; then
    echo "==> iOS (IPA para a App Store)"
    copia GoogleService-Info.plist ios/Runner/GoogleService-Info.plist
    # Push em produção + App Links (portal-orbit.com.br). Gerado só durante a build.
    cat > ios/Flutter/Push.local.xcconfig <<XC
ORBIT_PUSH_ENTITLEMENTS = Runner/Runner.PushAndAppLinks.entitlements
ORBIT_PUSH_ENABLED = YES
ORBIT_ALLOW_NO_PUSH = NO
ORBIT_APNS_ENVIRONMENT = production
XC
    # Exportações anteriores (ex.: outro nome de app) ficariam ao lado do IPA novo.
    rm -rf build/ios/ipa build/ios/archive
    # geolocator_apple via SwiftPM: compile apenas a autorização durante o uso.
    BYPASS_PERMISSION_LOCATION_ALWAYS=1 flutter build ipa --release --obfuscate \
        --split-debug-info="$saida/simbolos/ios" --dart-define-from-file="$config" \
        --export-method app-store
    ipas=(build/ios/ipa/*.ipa)
    [[ ${#ipas[@]} -eq 1 && -f ${ipas[0]} ]] || { echo "Esperado um único IPA em build/ios/ipa; encontrado: ${#ipas[@]}." >&2; exit 1; }
    # Confere o app DENTRO do IPA: o archive é assinado para desenvolvimento e
    # a exportação para a App Store assina de novo com distribuição/produção.
    ipa_tmp=$(mktemp -d)
    unzip -q "${ipas[0]}" -d "$ipa_tmp"
    app=$(ls -d "$ipa_tmp"/Payload/*.app)
    executable=$(plutil -extract CFBundleExecutable raw -o - "$app/Info.plist")
    if LC_ALL=C grep -aqF requestAlwaysAuthorization "$app/$executable"; then
        rm -rf "$ipa_tmp"
        echo "O binário iOS ainda contém a solicitação de localização Sempre." >&2
        exit 1
    fi
    ent=$(codesign -d --entitlements - --xml "$app" 2>/dev/null)
    aps=$(plutil -extract aps-environment raw -o - - <<<"$ent" 2>/dev/null || true)
    tarefa=$(plutil -extract get-task-allow raw -o - - <<<"$ent" 2>/dev/null || true)
    rm -rf "$ipa_tmp"
    [[ $aps == production ]] || { echo "IPA com aps-environment=$aps; esperado production." >&2; exit 1; }
    [[ $tarefa == false ]] || { echo "IPA com get-task-allow=$tarefa; esperado false (distribuição)." >&2; exit 1; }
    cp "${ipas[0]}" "$saida/Orbit-$versao.ipa"
    ditto -c -k --keepParent build/ios/archive/Runner.xcarchive "$saida/Runner-$versao.xcarchive.zip"
    echo "    IPA assinado para distribuição, push em produção."
fi

(cd "$saida" && shasum -a 256 ./*.aab ./*.ipa 2>/dev/null > SHA256SUMS || true)
echo
echo "Artefatos em: $saida"
ls -1 "$saida"
