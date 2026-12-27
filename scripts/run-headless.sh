#!/bin/sh
# Headless EUS host.
# Linux with no DISPLAY: xvfb-run (the production default). Otherwise NW --headless=new.
#   EUS_HEADLESS=gui  or  ./scripts/run-headless.sh --gui    show a window
#   EUS_IDENTITY=/etc/eus/foundation.eus-identity.json EUS_DATA=/var/lib/eus/data ./scripts/run-headless.sh
set -e
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
HOST="$ROOT/foundation/host"
export EUS_HOST_DIR="$HOST"
export EUS_REMOTE_CTL=1
if [ -z "$EUS_DATA" ]; then export EUS_DATA="$ROOT/foundation/data/host"; fi
mkdir -p "$EUS_DATA"
if [ ! -x "$HOST/node_modules/.bin/nw" ]; then
  (cd "$HOST" && npm install --no-fund --no-audit)
fi
NW="$HOST/node_modules/.bin/nw"
MODE="${EUS_HEADLESS:-auto}"
if [ "${1:-}" = "--gui" ]; then MODE=gui; shift; fi
cd "$HOST"
# Own-window capture for a headless host. Not applied to --gui.
CAP=""
run() {
  # user-data-dir is the Chromium profile (IndexedDB). Extra flags after the app path.
  dbg=""
  if [ -n "$EUS_DEVTOOLS" ]; then dbg="--remote-debugging-port=$EUS_DEVTOOLS --remote-debugging-address=127.0.0.1 --remote-allow-origins=*"; fi
  # shellcheck disable=SC2086
  exec "$NW" "$HOST" --user-data-dir="$EUS_DATA" $dbg $CAP "$@"
}
if [ "$MODE" = "0" ] || [ "$MODE" = "gui" ]; then
  run
fi
CAP="--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --auto-select-desktop-capture-source=EUS --autoplay-policy=no-user-gesture-required"
if [ "$(uname)" = "Linux" ] && [ -z "$DISPLAY" ] && command -v xvfb-run >/dev/null 2>&1; then
  dbg=""
  if [ -n "$EUS_DEVTOOLS" ]; then dbg="--remote-debugging-port=$EUS_DEVTOOLS --remote-debugging-address=127.0.0.1 --remote-allow-origins=*"; fi
  # shellcheck disable=SC2086
  exec xvfb-run -a "$NW" "$HOST" --user-data-dir="$EUS_DATA" --disable-gpu $dbg $CAP
fi
run --headless=new --disable-gpu
