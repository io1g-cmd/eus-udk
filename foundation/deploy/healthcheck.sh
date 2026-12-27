#!/bin/sh
# Probe the signal port, and check FOUNDATION_ENABLE plus the identity file.
# Does not print the identity.
#   foundation/deploy/healthcheck.sh
#   EUS_ROOT=/tmp/eus-root foundation/deploy/healthcheck.sh --dry-run
set -eu

DRY=0
if [ "${1:-}" = "--dry-run" ]; then
  DRY=1
fi

BASE=${EUS_ROOT:-}
ETC="${EUS_ETC:-$BASE/etc/eus}"
ENV="$ETC/foundation.env"
ID="$ETC/foundation.eus-identity.json"

if [ ! -f "$ENV" ]; then
  echo "foundation.env missing" >&2
  exit 1
fi
en=$(awk -F= '$1=="FOUNDATION_ENABLE" { gsub(/[ \r]/, "", $2); print $2; exit }' "$ENV")
if [ "$en" != "1" ]; then
  echo "FOUNDATION_ENABLE is not 1" >&2
  exit 1
fi
echo "FOUNDATION_ENABLE=1"
if [ ! -f "$ID" ]; then
  echo "identity file missing" >&2
  exit 1
fi
echo "identity file present"

if [ "$DRY" = 1 ]; then
  echo "dry-run: skip port probe"
  exit 0
fi

PORT="${EUSS_PORT:-3793}"
HOST="${EUS_HEALTH_HOST:-127.0.0.1}"
if [ -z "${EUSS_PORT:-}" ]; then
  got=$(awk -F= '$1=="EUSS_PORT" { print $2; exit }' "$ENV")
  if [ -n "$got" ]; then PORT=$got; fi
fi

if ! command -v node >/dev/null 2>&1; then
  echo "node is required for the port probe" >&2
  exit 1
fi

node - "$HOST" "$PORT" <<'JS'
const net = require("net");
const host = process.argv[2];
const port = Number(process.argv[3]);
const s = net.connect({ host, port });
const timer = setTimeout(() => { console.error("timeout"); process.exit(1); }, 5000);
s.on("error", (e) => { console.error(e.message); process.exit(1); });
s.on("connect", () => {
  s.write(
    "GET / HTTP/1.1\r\n" +
    "Host: " + host + ":" + port + "\r\n" +
    "Upgrade: websocket\r\n" +
    "Connection: Upgrade\r\n" +
    "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
    "Sec-WebSocket-Version: 13\r\n\r\n"
  );
});
let buf = Buffer.alloc(0);
s.on("data", (c) => {
  buf = Buffer.concat([buf, c]);
  const line = buf.toString("latin1").split("\r\n", 1)[0];
  if (!buf.includes(10)) return;
  clearTimeout(timer);
  s.end();
  if (!line.startsWith("HTTP/1.1 101") && !line.startsWith("HTTP/1.0 101")) {
    console.error("upgrade failed: " + line);
    process.exit(1);
  }
  console.log("ws " + host + ":" + port + " upgrade ok");
});
JS

if command -v systemctl >/dev/null 2>&1 && systemctl cat eus-foundation.service >/dev/null 2>&1; then
  if ! systemctl is-active --quiet eus-foundation; then
    echo "eus-foundation is not active" >&2
    exit 1
  fi
  echo "systemd eus-foundation active"
else
  echo "systemd unit not installed; port probe only"
fi
