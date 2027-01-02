#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[EUS] Node.js not found."
  if command -v brew >/dev/null 2>&1; then
    echo "[EUS] Installing Node.js via Homebrew..."
    brew install node
  else
    echo "[EUS] Opening https://nodejs.org/ — please install Node.js LTS and double-click Start-EUS.command again."
    open "https://nodejs.org/"
    exit 1
  fi
fi

exec node "$(dirname "$0")/eus-launcher.mjs" "$@"
