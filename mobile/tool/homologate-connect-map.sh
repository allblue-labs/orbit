#!/usr/bin/env bash
# Homologação do mapa real do Connect em simulador iOS ou emulador Android
# (CN-01.A).
#
#   MAPBOX_ACCESS_TOKEN=pk.… CONNECT_MAPBOX_STYLE_LIGHT=mapbox://styles/… \
#   CONNECT_MAPBOX_STYLE_DARK=mapbox://styles/… \
#   mobile/tool/homologate-connect-map.sh <udid-ou-serial-adb> <pasta-de-saída>
#
# O token vai só por --dart-define; nunca é impresso nem gravado. O
# /connect/config é servido localmente pela mesma função do backend
# (connectConfig), com os estilos de homologação; nada fala com produção.
set -euo pipefail

SIM=${1:?udid do simulador iOS ou serial adb}
OUT=${2:?pasta de saída}
: "${MAPBOX_ACCESS_TOKEN:?defina MAPBOX_ACCESS_TOKEN (pk.)}"
: "${CONNECT_MAPBOX_STYLE_LIGHT:?defina CONNECT_MAPBOX_STYLE_LIGHT}"
: "${CONNECT_MAPBOX_STYLE_DARK:?defina CONNECT_MAPBOX_STYLE_DARK}"
PORT=${ORBIT_HOMOLOGATION_PORT:-48731}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
CONFIG_JS="$ROOT/backend/dist/src/modules/connect/connect-config.controller.js"
[[ -f "$CONFIG_JS" ]] || npm --prefix "$ROOT/backend" run build >/dev/null
mkdir -p "$OUT"

CONFIG_JS="$CONFIG_JS" PORT="$PORT" node -e '
const http = require("http");
const { connectConfig } = require(process.env.CONFIG_JS);
const env = { ...process.env, CONNECT_PUBLIC_ENABLED: "true", PARTY_IDENTITY_ENABLED: "false" };
http.createServer((req, res) => {
  const ok = req.url.startsWith("/api/v1/connect/config");
  res.writeHead(ok ? 200 : 404, { "content-type": "application/json" });
  res.end(JSON.stringify(ok
    ? { success: true, data: connectConfig(env), requestId: "local", timestamp: new Date().toISOString() }
    : { success: false, error: { code: "NOT_FOUND", message: "Não encontrado", status: 404 } }));
}).listen(Number(process.env.PORT), "127.0.0.1");
' &
SERVER=$!
if adb devices 2>/dev/null | grep -q "^$SIM[[:space:]]"; then
  ADB=(adb -s "$SIM")
  shot() { "${ADB[@]}" exec-out screencap -p >"$1"; }
  appearance() { "${ADB[@]}" shell cmd uimode night "$([[ $1 == dark ]] && echo yes || echo no)" >/dev/null; }
  trap 'kill $SERVER 2>/dev/null; appearance light || true; "${ADB[@]}" reverse --remove tcp:$PORT >/dev/null 2>&1 || true' EXIT
  # O emulador alcança o servidor local pelo mesmo 127.0.0.1 do app.
  "${ADB[@]}" reverse tcp:$PORT tcp:$PORT >/dev/null
  "${ADB[@]}" uninstall com.allbluelabs.orbit >/dev/null 2>&1 || true
  "${ADB[@]}" emu geo fix -34.8711 -8.0631 >/dev/null # Recife Antigo (lon lat)
else
  shot() { xcrun simctl io "$SIM" screenshot "$1" >/dev/null 2>&1; }
  appearance() { xcrun simctl ui "$SIM" appearance "$1"; }
  trap 'kill $SERVER 2>/dev/null; appearance light >/dev/null 2>&1 || true' EXIT
  # Reinstala do zero: permissão de localização "ainda não perguntada".
  xcrun simctl uninstall "$SIM" com.allbluelabs.orbit >/dev/null 2>&1 || true
  xcrun simctl location "$SIM" set -8.0631,-34.8711 # Recife Antigo
fi
appearance light

cd "$ROOT/mobile"
flutter test integration_test/connect_map_homologation_test.dart -d "$SIM" \
  --dart-define=MAPBOX_ACCESS_TOKEN="$MAPBOX_ACCESS_TOKEN" \
  --dart-define=ORBIT_CONNECT_SHELL=true \
  --dart-define=CONNECT_MAPBOX_STYLE_LIGHT="$CONNECT_MAPBOX_STYLE_LIGHT" \
  --dart-define=CONNECT_MAPBOX_STYLE_DARK="$CONNECT_MAPBOX_STYLE_DARK" \
  --dart-define=ORBIT_API_URL="http://127.0.0.1:$PORT/api/v1" 2>&1 |
  while IFS= read -r line; do
    case "$line" in
      *SHOT:*) shot "$OUT/${line##*SHOT:}.png" ;;
      *APPEARANCE:*) appearance "${line##*APPEARANCE:}" ;;
    esac
    printf '%s\n' "${line//$MAPBOX_ACCESS_TOKEN/pk.***}"
  done
exit "${PIPESTATUS[0]}"
