#!/bin/sh
# Grant, list, or revoke a remote-desktop key on the host running on this machine.
# Talks only to the local control channel (unix socket, else 127.0.0.1). No GUI.
#   EUS_DATA=/var/lib/eus/data ./scripts/eus-remote.sh grant <tid>/<pub> [--control] [--ttl 1h]
#   ./scripts/eus-remote.sh list
#   ./scripts/eus-remote.sh revoke <tid>/<pub>
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
if [ -z "${EUS_DATA:-}" ]; then
  export EUS_DATA="$ROOT/foundation/data/host"
fi
if [ ! -f "$EUS_DATA/remote.token" ]; then
  echo "host control channel is not up" >&2
  exit 1
fi
exec node "$ROOT/foundation/host/remote-ctl.js" "$@"
