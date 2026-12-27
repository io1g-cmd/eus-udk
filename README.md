# EUS — UDK (United Development Kit)

**EUS (Electronic United System)** is an identity-first runtime: your identity is
derived from what you remember and lives only on your devices. Every program is
**signed text at a LineTree path** under `/hub`; the same body runs unchanged on
every host — browser, native WebView, Node, and later UDP boards. There is no
package manager and no server-side app store: a program *is* a path, and you
install exactly the signed closure you ask for.

This **UDK** is the lean working tree branched for development (decentralised
games, new Bitcoin work, and the `ConSense` launcher). It merges cleanly back
into the mainline `linetree` history.

> **Notice / 声明**
>
> This GitHub repository is a **backup and distribution mirror only**. It is not the
> primary maintenance channel and should not be treated as the source of truth.
>
> - **Formal changes** should be submitted through the future official consensus
>   standard, as **real-name** contributions that require **no review**.
> - **GitHub is kept open for anonymous collaboration.** Anything merged here will be
>   **AI-reviewed** and then submitted to consensus **under the Foundation's name**.
> - All of the above is **temporary**, because the Foundation handshake services are
>   not yet finished or released.
>
> 本 GitHub 倉庫僅作**備份與發佈**用途，並非主力維護渠道，亦非唯一事實來源。
> 正式變更請透過日後**正式的共識標準**以**實名**提交（**不需審查**）；此 GitHub
> 保留作**匿名協作**，其內容將交由 **AI 審查**後以**基金會名義**提交共識。以上皆為
> **臨時性質**，因 Foundation 握手相關服務尚未完善及發佈。

---

## Quick start

No build step. Serve the repo over HTTP and open `index.html`.

```sh
# from the repo root
python3 -m http.server 8080
# then open http://localhost:8080/
```

Create an identity on first boot (it is derived from answers you choose, and
stays on the device). The shell, Hub, and seed apps load from the signed tree.

For app-authoring details, see **[sdk.md](sdk.md)**.

## Tests

One honest entry point. It runs every suite in `test/` in its own process and
classifies each as **pass / skip / fail** — suites that need an optional browser
(Playwright), the `ws` module, a local `private/` identity, or the large
`packs/knowledge-full` are **skipped**, not failed, on a lean clone. Only a real
assertion failure exits non-zero.

```sh
npm test          # core suites, no browser deps (what CI gates on)

# to also exercise the browser/UI suites:
npm --prefix foundation install
npm --prefix tools install
npx --prefix tools playwright install --with-deps chromium
npm test
```

CI (`.github/workflows/ci.yml`) runs the core gate on every push/PR, plus a
best-effort full-browser job.

## Layout

| Path | What it is |
|---|---|
| `index.html` | Browser host: loads the runtime and boots the shell |
| `kernel.js`, `linetree.js` | Kernel boot and the LineTree core |
| `core/` | Runtime modules — identity, ledger, pathdb, gate/sandbox, pkg, port, mi, ui … |
| `sys/` | Seeds, path/namespace constants (`BOOT_ABI`, app shelves), theme |
| `hub/` | Apps as signed programs: `hub/hub.js` (Store), `hub/engine/` (system tools), `hub/poc/` (proofs of concept, incl. `consense`) |
| `net/` | Port scheduler, P2P, greeting |
| `foundation/` | EUSS signaling/bridge server, headless host, KYC procedures, push service |
| `packs/` | Cold seed packs (lean `knowledge` kept; full packs are gitignored) |
| `test/` | Node test suites; `test/run-all.mjs` is the entry point |
| `tools/` | Dev tooling (CAR importers, UI checks, browser harness) |

## Node Law in one paragraph

Tree paths are namespaces, not package boundaries. Installing a node brings only
its **signed closure** — itself, its icon, and the relative paths declared in
`meta.need`. Children are independent units: deeper levels and sub-programs do
not download with the parent unless asked. A read on a missing body schedules an
on-demand fetch; keeping a whole subtree is an explicit, size-disclosed action.
Prefetch is governed by a device-aware storage/network budget, so a phone never
pulls a multi-gigabyte wiki it did not ask for.

## Deploy a service node

See **[foundation/README.md](foundation/README.md)** for the headless EUSS host,
systemd unit, and loopback-proxy notes. To replace a running node in place, keep
only `/etc/eus` (identity, `keys/`, `foundation.env`), wipe `/opt/eus/current`
and `/var/lib/eus/data`, then run `sudo foundation/deploy/replace.sh` followed by
`healthcheck.sh`. No rollback.

## License

Apache-2.0 — see [LICENSE](LICENSE). Copyright 2026 EUS Foundation. This is a
provisional default for a development mirror and may be revisited through the
consensus process noted above.
