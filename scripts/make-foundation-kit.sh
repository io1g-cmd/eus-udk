#!/bin/sh
# Zip the full EUS tree for wipe-and-replace. Output: /Users/f/Project/eus.zip
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
OUT="${EUS_ZIP_OUT:-/Users/f/Project/eus.zip}"
rm -f "$OUT"
(
  cd "$ROOT"
  zip -r "$OUT" . \
    -x '*.git*' \
    -x '*/.git/*' \
    -x 'node_modules/*' \
    -x '*/node_modules/*' \
    -x 'dist/*' \
    -x 'test/*' \
    -x 'packs/knowledge-full/*' \
    -x 'foundation/data/*' \
    -x 'private/*' \
    -x '*.p8' \
    -x 'secrets.env' \
    -x '*.eus-identity.json'
)
ls -lh "$OUT"
echo "$OUT"
