#!/usr/bin/env bash
# Instala o "Orbit Staging" no iPhone conectado por cabo, ao lado do app oficial.
#
#   make install-staging-ios            # primeiro iPhone conectado
#   make install-staging-ios DEVICE=<id> # um aparelho específico (flutter devices)
#
# - Identificador com.allbluelabs.orbit.staging e nome "Orbit Staging": não
#   substitui o Orbit da loja (com.allbluelabs.orbit) no mesmo celular.
# - API de staging: config/staging.json (orbit.allblue-labs.com).
# - Push: ligado só se existir o Firebase do app de staging em
#   $ORBIT_MOBILE_PRIVATE_DIR/staging/GoogleService-Info.plist (app iOS
#   com.allbluelabs.orbit.staging cadastrado no Firebase); sem ele, o app
#   instala sem notificações push.
# - Os arquivos locais gerados aqui são apagados no fim (o build de loja também
#   os apaga), então nada disso chega às lojas.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
config=config/staging.json
[[ -r $config ]] || { echo "Crie $config a partir de config/staging.example.json." >&2; exit 1; }
python3 - "$config" <<'PY'
import json, sys
c = json.load(open(sys.argv[1]))
if c.get("ORBIT_FLAVOR") != "staging" or "orbit.allblue-labs.com" not in c.get("ORBIT_API_URL", ""):
    sys.exit("config/staging.json precisa de ORBIT_FLAVOR=staging e da API orbit.allblue-labs.com.")
PY

bundle=com.allbluelabs.orbit.staging
privado=${ORBIT_MOBILE_PRIVATE_DIR:-$HOME/allblue-releases/mobile}
firebase="$privado/staging/GoogleService-Info.plist"
variant=ios/Flutter/Variant.local.xcconfig
push=ios/Flutter/Push.local.xcconfig
plist=ios/Runner/GoogleService-Info.plist

# Preserva arquivos locais de desenvolvimento que já existam e os devolve no fim.
backup=$(mktemp -d)
for f in "$variant" "$push" "$plist"; do [[ -e $f ]] && mv "$f" "$backup/$(basename "$f")"; done
restaura() {
    rm -f "$variant" "$push" "$plist"
    for f in "$variant" "$push" "$plist"; do
        [[ -e "$backup/$(basename "$f")" ]] && mv "$backup/$(basename "$f")" "$f"
    done
    rm -rf "$backup"
}
trap restaura EXIT

printf 'ORBIT_BUNDLE_IDENTIFIER = %s\nORBIT_DISPLAY_NAME = Orbit Staging\n' "$bundle" > "$variant"
if [[ -r $firebase ]] && [[ $(plutil -extract BUNDLE_ID raw -o - "$firebase" 2>/dev/null) == "$bundle" ]]; then
    install -m 600 "$firebase" "$plist"
    printf '%s\n' 'ORBIT_PUSH_ENTITLEMENTS = Runner/Runner.entitlements' 'ORBIT_PUSH_ENABLED = YES' \
        'ORBIT_ALLOW_NO_PUSH = NO' 'ORBIT_APNS_ENVIRONMENT = development' > "$push"
    echo "==> Push ligado (Firebase do app de staging encontrado)."
else
    printf '%s\n' 'ORBIT_PUSH_ENTITLEMENTS =' 'ORBIT_PUSH_ENABLED = NO' 'ORBIT_ALLOW_NO_PUSH = YES' > "$push"
    echo "==> Push desligado: sem $firebase para $bundle."
fi

device=${DEVICE:-}
if [[ -z $device ]]; then
    device=$(flutter devices --machine 2>/dev/null | python3 -c '
import json, sys
for d in json.load(sys.stdin):
    if d.get("targetPlatform") == "ios" and not d.get("emulator"):
        print(d["id"]); break')
fi
[[ -n $device ]] || { echo "Conecte o iPhone por cabo, desbloqueie e confie neste Mac." >&2; exit 1; }

echo "==> Orbit Staging ($bundle) para o aparelho $device — API $(python3 -c 'import json;print(json.load(open("config/staging.json"))["ORBIT_API_URL"])')"
flutter build ios --release --dart-define-from-file="$config"
xcrun devicectl device install app --device "$device" build/ios/iphoneos/Runner.app
echo "Instalado: procure \"Orbit Staging\" na tela do iPhone (o Orbit da loja continua lá)."
