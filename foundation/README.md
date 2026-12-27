# Foundation

Keep only `/etc/eus` (identity, `keys/`, `foundation.env`). Everything else is replaced by the zip.

```sh
sudo foundation/deploy/replace.sh
```

## Running a node

A node is the headless EUS host (`scripts/run-headless.sh`, NW.js under xvfb) run by the `eus-foundation` systemd unit as user `eus`, from `/opt/eus/current`, with data in `/var/lib/eus`. Signal and Push are hub programs under `/hub/engine/port/foundation`; the operator dashboard is `/hub/engine/port/foundation`.

- Signal listens on `EUSS_HOST:EUSS_PORT` (default `127.0.0.1:3793`). A reverse proxy or tunnel on the same machine forwards `wss://` to it; it must pass WebSocket upgrades over HTTP/1.1. `GET /health` answers JSON; any other plain request gets 426.
- `foundation/deploy/healthcheck.sh` checks the identity file, the port, and the unit.
- A node only does discovery (signal) and the rate-limited bridge (`EUSS_BRIDGE_BPS`). It is not a media peer: outbound UDP may stay closed, and traffic between people goes peer to peer.
