# EUS — UDK (United Development Kit)

<img width="1600" height="888" alt="image" src="https://github.com/user-attachments/assets/cf4b72dd-ffad-464b-8fa1-3d7daeb3b04f" />

[Stable [Web](https://myeus.com/index.html)] (lacks P2P transfer capabilities)

You can access it via a web browser for hands-on experience, development, and testing.
It is recommended to use an Agent or manually deploy a local version with full communication capabilities to enable normal high-speed communication.

---

**EUS (Electronic United System)** is a system that starts from people, not from servers.
Your identity is made from what you remember and lives only on your devices. Every program,
book and rule is **signed text at a path**, and the same body runs in a browser, a native
shell, Node, and later on small boards. No centre has to approve anything.


<img width="530" height="282" alt="image" src="site/media/readme-gate-en.png" />

## How trust works here

Two people who know each other sign one line together each day. That is all. From the number
of days they share, each can lean on the other a little further:

$$R(n) \;=\; n \times \min\!\left(1,\ \tfrac{n}{40}\right) \times \left(1 + \tfrac{n}{43830}\right)$$

*n* is days shared. 40 days is how long it takes to stop being strangers; 43,830 is the number
of days in 120 years.

![Trust opens with days shared; a crowd is only its real ties; it always adds up to zero](site/brand/trust-law.svg)

| Days shared | 1 | 10 | 40 | 1 year | 10 years | 120 years |
|---|---|---|---|---|---|---|
| **R** | 0.03 | 2.5 | 40 | 368 | 3,957 | 87,660 |

**Why it is safe to live with**

- **Nobody hands it out.** There is no issuer and no central list. It exists only between two
  people who both signed.
- **A crowd is only its real ties.** Invent 100,000 people and they reach exactly as far as the
  few real people who trusted you, and never past the limit each of them set.
- **It adds up to zero.** What one side leans, the other side carries. No one can add to the whole.
- **It stops at the edge.** If a community fails, the most its neighbours can lose is what they
  had chosen to extend to it.
- **Accidents are not meant to count.** What counts is a signed line that contradicts another, or
  a rule that person accepted, and anyone can check it alone.

It sits beside the law of each place and does not replace it. Every person and every region
chooses whom to rely on, including which foundation, or none.

> **Where it stands.** The arithmetic is checked for every day of 120 years, and repeated attempts
> to break it have led to repairs; a few weaknesses are still open. In simulation, finding a way between two strangers succeeds
> almost always among 100,000 people and about 83% of the time among a million.
> Until then, do not rely on it for anything you cannot afford to lose.

## What you will meet in PoC 2.2

- **ConSense**: where people run their trust. What needs your word, who stands behind it, who may
  see what, and tables where matters are settled together, for a family or for millions.
- **Promises**: one sentence signed beforehand, "once 2 of these 3 sign, it is done", kept by every
  device that recognises it. The same sentence opens a door, settles a law or changes a lost key.
- **People you have not met**: how many of those you trust know them, place by place, before you decide.
- **Hub**: everything signed: programs, books, media.
- **Your devices**: one identity on phone, computer, car or robot, each with exactly the reach you
  give it.

This **UDK** is the working tree for developers. It merges back into the mainline `linetree` history.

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

## Run it with real peer-to-peer

A web page (`myeus.com` or any static host) is **for preview and development only** — browsers do
not grant raw sockets. The sole reason to run EUS locally is to give it **native, high-speed
peer-to-peer** (TCP + UDP, or any custom P2P plugin), so ConSense, WorldTalk, and games/apps you
download inside EUS from Hub can communicate directly without servers.

```sh
git clone https://github.com/io1g-cmd/eus-udk && cd eus-udk
npm start              # Windows, macOS, Linux — 0 extra downloads, opens EUS in its own window
```

`npm start` (`scripts/launch.mjs`) runs a tiny local daemon that injects `window.EUSNative` over
a binary WebSocket **in memory only** — `index.html` and the EUS core stay 100% pure-web (even
plain local HTTP without HTTPS works identically). App and game developers only publish to their
EUS Hub; users run this one standard launcher and never need per-app native wrappers.

```
   phone (native app) ──── TCP / UDP, straight ──── computer (npm start)
            │                                              │
            └──────── EUSS: only says where they are ──────┘
```

| How it runs | Direct TCP + UDP | Good for |
|---|---|---|
| `npm start` | yes, `foundation/native-host.js` (0 extra downloads) | daily use, games, UDK development |
| `npm start -- --p2p ./your-p2p.mjs` | yes, your custom P2P engine (e.g. Rust QUIC / iroh) | high-concurrency / custom transports |
| `npm start -- --headless` | yes | a node that is always on |
| `npm run desktop` | yes (NW.js standalone runtime, ~150 MB once) | bundled desktop shell |
| Native phone app | yes, the app fills the same contract, as the iOS app does | daily use |
| Any static web server | no, only the browser's own channels and a small relay | preview, demos, UI work |

**Building a phone app.** Bundle this repository as it is in a WebView and give the page one object,
`window.EUSNative`. `net/native.js` finds it, and everything above it (identity, bonds, sync) runs
unchanged:

```
EUSNative.on(type, fn)                       p2p.open {conn, inbound} · p2p.msg {conn, b64|bin}
                                             p2p.close {conn} · p2p.drain {conn, pending}
EUSNative.p2p.listen()                    →  { ok, port, addrs, udp: { port, addrs } }
EUSNative.p2p.dial(conn, host, port, proto)  "tcp" | "udp"
EUSNative.p2p.send(conn, b64) · sendBin(conn, bytes) · close(conn)
```

`foundation/native-host.js` is that contract in about 330 lines of Node and the reference to port
from: a TCP message carries a 4-byte length, a UDP datagram (up to 1,200 bytes) a 7-byte header. A
host whose WebView cannot take raw bytes leaves out `sendBin` and uses `send` with base64.
`node tools/nativeprobe.mjs` measures the channel between three nodes on your own machine.

### Just a look, or a website

No build step. Serve the folder over HTTPS and open `index.html`.

```sh
python3 -m http.server 8080     # then http://localhost:8080/
```

For a public site, deploy a **[tagged version](https://github.com/io1g-cmd/eus-udk/tags)**, not
`main`: a tag never changes, `main` moves every day.

Create an identity on first boot. It is made from three things you remember and stays on the
device; making it is slow on purpose, so that guessing them is expensive.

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
| `hub/` | Apps as signed programs: `hub/consense`, `hub/worldtalk`, `hub/hub.js` (Store), `hub/engine/` (system tools), `hub/poc/` (proofs of concept) |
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

## How to publish and share UDK works

Anything built with UDK — an app, a book, a dataset, or media — is published through
the consensus tree as a **signed claim at a path**, not uploaded to a central store.

1. **Keep large bodies out of the repo.** Store large files (e.g. multi-megabyte book
   packs, media, CAR archives) on any content-addressed or static host you control:
   - **IPFS pinning**: Pinata, Filebase (S3-compatible IPFS, supported natively via `s3ipfs`),
     Storacha, or your own node (`ipfs://CID`).
   - **HTTPS static hosting**: GitHub Releases / Pages, Cloudflare R2 / Pages, or any HTTPS server
     (`https://…`).
   `core/carry.js` verifies every downloaded byte against the claim's **SHA-256 hash**, so the
   host is only a carrier, never a trust root.

2. **Register the source in a signed claim.** Attach the `ipfs://CID` or `https://…` source
   via `carry.addSource` (or publish through Hub). The link travels inside the signed `meta`
   along with the content hash and size.

3. **When does it actually download? (No background flood.)**
   - `/hub` (including Knowledge / books) defaults to **`L` (catalog / claims only)**, not `D`
     (full bodies) — even across your own devices.
   - Syncing a claim only exchanges a few hundred bytes of metadata and source pointers.
   - **Bodies are fetched strictly on demand** when a user opens that app, book, or chapter
     (via `db.resolve` / `port.need`), racing P2P peers and configured IPFS/HTTPS gateways.

4. **Share through consensus.** Once signed, anyone whose circle syncs that path sees the
   catalog entry, can discuss, rate, or back a version, and fetches the content only when
   they choose to open it.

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
