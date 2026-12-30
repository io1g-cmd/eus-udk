#!/bin/sh
# Wipe and replace. No release directories and no rollback.
# Keeps /etc/eus (identity, keys/, foundation.env).
#   sudo foundation/deploy/replace.sh
#   EUS_ROOT=/tmp/eus-root foundation/deploy/replace.sh --dry-run
set -eu

DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

HERE=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
KIT=$(CDPATH= cd -- "$HERE/../.." && pwd)
BASE=${EUS_ROOT:-}
if [ "$DRY" = 1 ] && [ -z "$BASE" ]; then
  echo "dry-run needs EUS_ROOT" >&2
  exit 2
fi

OPT="$BASE/opt/eus"
CUR="$OPT/current"
ETC="$BASE/etc/eus"
DATA="$BASE/var/lib/eus/data"
UNIT_DIR="$BASE/etc/systemd/system"

say() { printf '%s\n' "$*"; }

stop_unit() {
  if [ "$DRY" = 1 ] || [ -n "$BASE" ]; then
    say "skip systemctl stop"
    return 0
  fi
  if command -v systemctl >/dev/null 2>&1 && systemctl cat eus-foundation.service >/dev/null 2>&1; then
    systemctl stop eus-foundation || true
  fi
}

copy_tree() {
  rm -rf "$CUR" "$DATA"
  mkdir -p "$CUR" "$DATA" "$ETC/keys"
  tar -C "$KIT" \
    --exclude '.git' \
    --exclude 'node_modules' \
    --exclude 'dist' \
    --exclude 'test' \
    --exclude 'packs/knowledge-full' \
    --exclude 'foundation/data' \
    --exclude 'private' \
    -cf - . | tar -C "$CUR" -xf -
}

place_env() {
  if [ ! -f "$ETC/foundation.env" ]; then
    cp "$KIT/foundation/deploy/foundation.env.example" "$ETC/foundation.env"
  fi
  chmod 0700 "$ETC/keys" 2>/dev/null || true
  chmod 0640 "$ETC/foundation.env" 2>/dev/null || true
}

write_unit() {
  mkdir -p "$UNIT_DIR"
  dest="$UNIT_DIR/eus-foundation.service"
  if [ -f "$dest" ]; then
    return 0
  fi
  sed \
    -e "s#/opt/eus/current#$CUR#g" \
    -e "s#/etc/eus/foundation.env#$ETC/foundation.env#g" \
    -e "s#/var/lib/eus#$BASE/var/lib/eus#g" \
    "$KIT/foundation/deploy/eus-foundation.service" > "$dest"
  say "wrote $dest"
  if [ "$DRY" = 1 ] || [ -n "$BASE" ]; then
    return 0
  fi
  if command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload
    systemctl enable eus-foundation
  fi
}

npm_ci() {
  if [ "$DRY" = 1 ]; then
    say "skip npm ci (dry-run): $CUR/foundation/host"
    return 0
  fi
  (cd "$CUR/foundation/host" && npm ci --omit=dev --no-fund --no-audit)
}

start_unit() {
  if [ "$DRY" = 1 ] || [ -n "$BASE" ]; then
    say "skip systemctl start"
    return 0
  fi
  if command -v systemctl >/dev/null 2>&1 && systemctl cat eus-foundation.service >/dev/null 2>&1; then
    systemctl start eus-foundation
  fi
}

stop_unit
copy_tree
place_env
write_unit
npm_ci
start_unit
if [ "$DRY" = 1 ]; then
  EUS_ROOT="$BASE" EUS_ETC="$ETC" "$CUR/foundation/deploy/healthcheck.sh" --dry-run
else
  "$CUR/foundation/deploy/healthcheck.sh"
fi
say "replaced $CUR"
