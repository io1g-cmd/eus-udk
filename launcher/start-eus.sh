#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[EUS] Node.js not found. Trying system package manager..."
  if command -v apt-get >/dev/null 2>&1; then
    sudo apt-get update && sudo apt-get install -y nodejs
  elif command -v dnf >/dev/null 2>&1; then
    sudo dnf install -y nodejs
  elif command -v pacman >/dev/null 2>&1; then
    sudo pacman -S --noconfirm nodejs
  else
    echo "[EUS] Please install Node.js 18+ from https://nodejs.org/ and re-run start-eus.sh"
    exit 1
  fi
fi

exec node "$(dirname "$0")/eus-launcher.mjs" "$@"
