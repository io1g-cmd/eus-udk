# EUS app SDK

For anyone writing a program that runs on EUS. One LineTree, every host (browser, native WebView, Node, later UDP boards) executes the same `hub/` body. A native shell is a disposable host, not a second OS.

## What an app is

A runnable program is text at a LineTree path under `/hub`. `kernel.run(path, container, target)` evals that **signed** text as:

```js
function (kernel, container, LT, target) { /* your body */ }
```

Every program except the shell runs in its **own sandboxed frame** (opaque origin). It has no IndexedDB, no user key, no access to other apps or the host page. Its `kernel` is a client: each call goes to the OS gate, which knows which app sent it. Apps hold no key and request nothing up front.

Cold disk files exist only to **seed** an empty (or ABI-behind) tree. After unlock, IDB signed-tree wins. Editing a `.js` on disk does nothing to an identity that already seeded at the current `BOOT_ABI`.

`LT.registerApp("foo", fn)` stores **only the function body** at cold key `hub/foo.js` (see `sys/seed.js`). It is not the running copy.

## Two ways to ship

**A. Seed (newbie pack)** — first boot / ABI bump writes it for every new identity.

1. `hub/foo.js` with `LT.registerApp("foo", …)`
2. `<script src="hub/foo.js">` in `index.html`
3. Name in `SEED_APPS` (`core/boot.js`) and `BASE_APP_NAMES` (`sys/paths.js`)
4. Integer `BOOT_ABI += 1` in `sys/paths.js`

**B. Live `/hub` program** — you sign it into the tree like any other file (Hub install, editor “Save & sign”, `kernel.db.write`). Friends restore it through Port. No ABI bump. Do not fork EUS to ship this.

**C. Local pack (`inject.js`)** — bootrom, not seeded. After unlock seed, if cold files differ from this key, a gate sheet lists them. Apply self-signs onto **this** identity (no `BOOT_ABI` bump). Skip keeps the signed tree. Same pack is not asked again until a file changes. New keys already match seed, so they never see it. Default emphasis: Apply on `file:` / native host, Skip on http(s). This is how you iterate a hub app until the ABI should actually move.

Hackers cannot write another person's IDB without that person's secrets. A hostile **page** you already typed answers into can write your tree anyway — the sheet is consent UX, not a new security boundary. Hub programs you apply can sync to friends; treat Apply like Hub install.

## App body

```js
LT.registerApp("foo", function (kernel, container, LT, target) {
  const { PATHS } = LT;
  if (target && target.service) return; // background open; no UI
  container.textContent = "foo";
  // kernel.db / kernel.call / kernel.id — same as every other hub program
});
```

| Arg | Meaning |
|---|---|
| `kernel` | Sandbox client of the unlocked session (below) |
| `container` | Your DOM root inside your frame. Fill it; overlays may use `document.body` |
| `LT` | Pure libraries (`PATHS`, `U`, `ui`, `QR.parseCard`, `Sign`, `PathDB.stem`, …) — no stores |
| `target` | Path you were opened *on*, or `{ service: true }` |

### Guest kernel

Everything that touches data, peers or devices is **async**. Results are plain data (no live objects).

| Surface | Notes |
|---|---|
| `kernel.id` · `kernel.app` · `kernel.config` · `kernel.env` | Snapshots, kept fresh by the OS. `app = { path, name, hash }`. `env = { kb, native, phone, gpu }` · `gpu = { webgl2, webgpu }` |
| `kernel.call(ref, params)` | Any published service (`people.*`, `net.*`, `shell.*`, `notify.*`, other apps …) |
| `kernel.call("relation.open", { who?, circle?, at?, title? })` | The system's own panel for people, circles and what they may exchange — like a file picker, for relations. `who` = `{ tid, pub }` or a list, `at` = the realms your app is about. The person signs or closes it; you get `{ changed, batch }` |
| `kernel.call("relation.pick", { title?, many?, circle? })` | The system's list of people → `[{ tid, pub, name }]` or `null`. Your app sees only who was chosen |
| `relation.circle` · `relation.preview` · `relation.apply` · `relation.undo` | The same acts without a screen (ops, MI, any helper). An app that is not part of the system asks for *People & circles* once |
| `kernel.db.*` | `resolve*`, `write*`, `remove`, `list`, `meta`, `inspect`, … · `db.watch(path, cb)` → `off()` |
| `kernel.on(ev, cb)` → `off()` | `post` (`{ claim, msg, notify, from }`), `identity`, `install`, `bg`, `svc`, `config`, `geo.pos`, `keyboard` (`{ kb }`) |
| `kernel.svc(name, api, docs)` | Publish **one** namespace = your app name (`hub/foo` → `foo`). Others reach it with `kernel.call("foo.x")`. Handlers receive `(params, ctx)` with host-stamped `ctx = { caller, key, chain, callId, role, kernel }` |
| `kernel.use(role, { v?, timeoutMs?, idleMs? })` | Bind a versioned capability role (e.g. `kernel.use("map", { v: 1 })`). Starts the user's default provider on demand, stops when idle, falls back to built-in (`LT.MapKit` for `map@1`) when absent, incompatible or slow. Call `handle.release()` when done |
| `kernel.module(role \| path, { v?, minor?, fresh? })` | Load a signed shared module (single or multi-file via `meta.need`) running inside the caller for speed. Pinned by hash per session, cached by hash, checks contract & ABI, gains zero extra power |
| `kernel.view(el, { role?, v?, path?, props?, timeoutMs? })` | Mount another app's live view inside `el` (OS-owned, isolated both ways, clipped to `el`, cannot cover system sheets). Returns `{ id, provider, fallback, send, on, sync, focus, remount, close }` |
| `kernel.compartment(el, { html \| src, props? })` | Zero-power isolated frame for untrusted content: no network, no kernel RPCs, stamped `{ untrusted: true }` view messages only |
| `kernel.drop(caps \| { caps?, reach? })` | Monotonically drop capabilities or narrow reach for this frame; cannot be regained until restart |
| `kernel.onBeforeUpdate(cb)` | Briefly veto an idle background reload while unsaved work is open (returns `off()`; capped so a veto cannot block forever) |
| `kernel.caller` | Active frozen caller context during synchronous `svc` dispatch (`null` outside a served call) |
| `kernel.local.get/set/del/keys` | Device-local KV **private to your app** (secrets, layout). Never signed, never synced |
| `kernel.peer.send(pub, frame, bytes?, { tid, live })` | Live frame to a peer (`live: true` = only an open session, never dial). `frame.t` must start with `"<name>."` · `peer.on(cb(from, frame, bytes))` · `peer.online(pub)` |
| `kernel.post(path, text, to)` · `kernel.pushClaim(path, to)` | Signed post (+ live push); re-push my claim. `to` = `pub` or `{ pub, tid }` |
| `kernel.trust.*` · `blobs.*` · `ledger.at/childrenOf` · `feed` · `install` … | Same names as the kernel, async. `trust.home()` / `trust.profileHome()` / `appStatePath()` / `looksLikeHubProgram()` stay sync |
| `kernel.cameraOpen(opts)` · `kernel.reload()` | OS camera sheet · remount this app with its latest signed body |

For games and graphics use WebGL2 or WebGPU; every host (browser, NW.js, iOS WKWebView) runs them on the GPU (Metal on Apple). No EUS-specific graphics API. `kernel.env.gpu` is probed once (`navigator.gpu.requestAdapter` for WebGPU). iOS 26 WebKit ships WebGPU; WKWebView has no public preference for it, so the view uses the system default and `gpu.webgpu` reports whatever this host actually exposes.

OS services instead of browser APIs (the frame has no camera, mic, location, clipboard):

| Need | Call |
|---|---|
| Location | `geo.once()` · `geo.watch(true\|false)` + `on("geo.pos")` |
| Microphone | `mic.start({ maxMs })` · `mic.stop()` → `{ bytes, mime, ms }` · `mic.cancel()` |
| QR image | `qr.svg(text, px)` → SVG string (`LT.QR.parseCard` stays local) |
| Device | `device.info()` · `device.notify({ id, title, body })` · `device.settings()` · `device.copy(text)` · `device.openUrl(url)` |
| Session | `session.quit()` · `session.drop()` |

### Access (OS, per app)

Default is **monitor**: allowed and recorded. Camera, location and microphone **ask once** (OS sheet, remembered). The user changes it in Hub › Installed › **Access** / **Records** (or Start-menu ⚙). Apps cannot change it; `perm.panel(path)` only opens the sheet.

| Switch | Off means |
|---|---|
| Write data | Signed writes rejected (`PermissionDenied`) |
| Network | No internet from the frame (CSP, next open) and no live peer frames |
| Camera · Location · Microphone | Ask / Allow / Deny |
| Read reach · Write reach | Path roots the app may touch (`*` everything, `@workspace` its own folder). Outside = `PermissionDenied`. A limited write reach also refuses path-less writes (config, trust links) |

Records = writes, network, device and denials (who · what · path · ok). Reads are counted per session. Denied calls reject with `err.name === "PermissionDenied"` and the OS shows a notice — apps need no extra code.

### Shared parts (caller identity, pass-through, roles, views, self-restraint)

- **Caller identity**: the gate stamps unforgeable `ctx = { caller, key, chain, callId, role, kernel }` on every app-to-app call and strips any caller-supplied `_caller`/`_ctx`. Call cycles and depth ≥ 16 are rejected.
- **No added power by passing through**: while B serves A (or renders inside A via `kernel.view`), sensitive capabilities (`camera`, `geo`, `mic`, `key`, `bond`, `outer`, `hw`, `clip`, `ties`, `write`, `net`, reach-limited reads/writes, civic speak/voice) require both A and B to allow them, or a user-approved revocable expiring edge (`A` via `B` for capability, 14 days by default, stored in `pol.edges` and shown in **Access**). Use `ctx.kernel` inside async `svc` handlers for exact per-call attribution; unattributed sensitive calls while B is actively serving default safely to checking all active callers. B's own background work when idle is unaffected.
- **Roles & contracts**: contracts live as signed JSON at `/hub/contract/<role>/v<major>` (`v: "eus.contract/1"`, `methods`, `events`, `view: { in, out }`). Providers declare `meta.provides: [{ role, v, minor?, view?, methods? }]` (or `"map@1"`). User defaults live in `desk.roles` (`parts.contract` · `parts.providers` · `parts.defaults` · `parts.setDefault` · `parts.resolve`). Role calls dispatch by full signed path, not leaf name.
- **Shared modules**: `kernel.module(role | path, { v? })` loads signed code (and its `meta.need` files via `require(...)`) directly inside the caller's realm, hash-pinned per session, hash-cached, with only the caller's own power.
- **Embedded views**: `kernel.view(el, { role | path, props })` mounts an OS-owned opaque iframe clipped inside `el` (`overflow: hidden; contain: strict`), below all OS sheets. Only contract-checked, host-stamped messages cross via `handle.send`/`on` and `kernel.viewHost.send`/`on` (`target.view`).
- **Self-restraint**: signed `meta.limits` (`"none"` or `{ deny: [...], reach?: { read, write } }`) is an immutable ceiling no policy or edge can exceed. `kernel.drop([...])` drops power until restart. `kernel.compartment(el, { html | src })` runs untrusted content with zero kernel power and `connect-src 'none'`.

### Identity file

`identity.export` and `identity.import` move an identity (keypair + TraceID) as `eus.identity/1`. They are host-only: the gate refuses them from sandboxed apps, and Ops plus the ops bridge refuse them so no RPC can read the secret. Shell › Settings › Identity writes `<traceid>.eus-identity.json` (optional password: PBKDF2-SHA256, 600k, AES-256-GCM). The sign-in screen imports it. A headless host calls `LT.bootIdentityFile(json, password?)`, or `LT.bootIdentityEnv()` which reads `EUS_IDENTITY` and optional `EUS_IDENTITY_PASS`.

Two different ideas — never one verb for both:

| Call | When | Effect |
|---|---|---|
| `shell.fullscreen()` | Read | `{ on, fab, kiosk }` for the calling app. `kiosk` is whether Services has Kiosk on. |
| `shell.fullscreen(true\|false)` | This session | Hide / show the **shell taskbar**. Any app, no prompt. |
| `shell.fullscreen(true, { fab: false })` | Ask once | If Kiosk is on, ask to hide the multitask button. Allow → hide. Deny → **Kiosk stays on**, button stays (so the user can reach Services). Not in Kiosk → request ignored, no prompt. |
| `shell.desktop()` | This session | Leave full screen → show taskbar. Same as WorldTalk **Meta Space**. Keeps Kiosk. |

If the user says no to hiding the button, the app still runs in Kiosk. Turning Kiosk off in Services forgets that answer; the next time Kiosk is on and the app asks, they are asked again. A host `prefer.kiosk` pre-registers Kiosk and “hide button” without asking. Esc ×5 / pull-from-edge leaves this session only.

**Kiosk** is a service stance on the install row, controlled only in Shell › **Services** (⛶): the app opens in full screen. Apps cannot set it (`app.kiosk/autostart/background/running` are shell-only; apps use `app.ask`). Kiosk + Autostart = that app takes focus at sign-in.

### People, vouch and tags

A tag is a roster; its laws (path · mode · clock) decide whose data I take and whose votes count there. Relations stay fenced to their own peer; `contact/<me>/vouch` is the one place I say aloud whom I trust — only tags I share, only my own word.

| Call | Effect |
|---|---|
| `people.set(tid, pub, tags)` · `people.link(tid, pub, tag)` | Relation. A preset tag used for the first time adopts its laws (`LT.TAG_PRESETS`: friend · family · hub provider · work) |
| `people.circle(pub, tid?)` | How my contacts vouch for one person, per tag of mine: `{ people, heard, vouchers, scopes[{tag,size,heard,vouch}], tally, suggest, mutual }`. `heard` = contacts whose vouch I hold; silence ≠ distrust |
| `people.refreshCircle(pub?, tid?)` | Pull my contacts' vouch lists now |
| `people.tags()` | Every tag: members, laws, `shared`, preset label/hint |
| `people.setLaw(path, tag, { freq } \| null)` | Edit or drop one tag's law at one path; other tags there untouched |
| `people.share(tag, on)` | List a tag in my vouch |
| `relation.circle({ tag, add?, remove?, rename?, drop?, mergeInto?, merge?, into?, move?, from?, to?, contains?, rule?, share?, dry? })` | Circle operations at scale: merge circles, nested circles (`contains`/`rule`), bulk moves between circles, and dry-run previews |
| `relation.stance({ who \| circle, at?, changes? })` · `relation.set({ who \| circle, at?, mode?, freq?, body?, voice?, clear?, dry? })` | Foreign-policy read model (what they read/write/introduce, what I take, why, what-if diff) and single undoable setter (including per-person exceptions `p:<pub>` overriding circles) |
| `relation.undo({ batch? })` · `relation.redo({ batch? })` · `relation.history()` | Persistent multi-step undo/redo across reloads |
| `relation.export({ tag?, format? })` · `relation.import({ tag, members \| csv, mode?, dry? })` | Export or bulk-import circle member lists (JSON or CSV) |
| `round.roster({ at, tag \| pubs, weights? })` · `round.proof({ path \| roster, pub })` · `round.verifyProof({ pub, weight?, proof, root })` | Signed Merkle-committed electorate for tables with > 500 seats (auto-snapshotted on `round.open` for > 500 or `who.snapshot: true`), frozen at opening with offline membership proof |
| `layer.programs({ at })` · `layer.acceptProgram({ at, program, can?, until?, note? })` · `layer.revokeProgram({ at, program?, all? })` · `layer.checkProgram({ at, program, can? })` | Realm owner's signed register (`<realm>/.programs`, `speak` \| `layer`); tables opened by unaccepted programs are flagged `unaccepted: true` |
| `social.profile` · `social.setProfile` · `social.state` · `social.setState` · `social.send` · `social.markRead` · `social.ensureLaws` · `social.mute` · `social.pin` · `social.block` · `social.groups` · `social.groupCreate` · `social.groupEdit` · `social.groupJoin` · `social.groupReconcile` · `social.groupLeave` | Official core commands for unified profile (`social.json`: `name, about, avatar, work, place, langs, link`), unified state (`config/worldtalk`), DM/group messages (`/to/`, `/groups`) with live retry, read marks, thread laws, mute/pin/block, and groups (shared by WorldTalk, ConSense, ops, MI) |

### Keys (authority that travels)

A tag is first-hand: I say who you are to me. A key is second-hand: someone a node trusts (an **anchor**) signs who you are; you carry it, and nodes that never met you check it offline. Where a grant applies (rooted at an anchor, covering a place the node stands for) its holder wears the role as a people tag, so path laws decide what they sync exactly as for a friend; `key.check` answers "may they do it"; a grant naming `write` makes what they sign on the issuer's `profile/…` read as the issuer's. A grant holds as far as the node has heard: a revoke is a signed claim that counts whoever brings it. When a grant ends, the holder — and what they wrote — is back to whatever the node's own tags say.

| Call | Effect |
|---|---|
| `key.grant({ to, tid, role, on, can, depth, ttl \| exp, via, note })` · `key.revoke({ path })` | Sign or take back. `via: "auto"` stands on a grant I hold (never wider, depth − 1). `can: "*"` never includes `write` |
| `key.held()` · `key.issued()` · `key.token({ path })` · `key.verify({ token, need, anchors })` · `key.check({ pub, need })` | Mine both ways · a portable token · offline checks |
| `key.anchors()` · `key.anchor({ pub, on })` · `key.here()` · `key.setHere({ on })` · `key.roles()` · `key.open({ role, path, mode })` | Whose chains this node acts on · places it stands for · roles keys give here · what a role may sync |
| `key.write({ path, json \| text \| b64 })` · `key.whose({ path })` | Sign on the issuer's profile by their key · whose word a path reads as, and hands whose keys lapsed |
| `key.mark` · `key.give` · `key.take` · `key.ownerOf` · `key.marks` · `key.mesh` | Who holds a digest, handed on like a title · grants as a graph |

Signing needs the user's **Sign keys** access once per app; reads never ask. Events: `key` `{ t: grant · revoke · held · expired · roles · shown · own, path | pub }`.

### Wallets & Circle-to-Chain

EUS keys are always generated on the user's own device (never derived from a wallet signature). An external wallet signs a chain-independent EIP-712 (fallback EIP-191) delegation statement, and the EUS key counter-signs back. Wallet provider discovery and signing are **host-only** (never exposed to sandboxed apps via the gate); on `file:`, native hosts, or iOS without extensions, use the QR / paste fallback (`wallet.request` + `wallet.complete`).

| Call | Scope | Effect |
|---|---|---|
| `wallet.providers()` | host-only | List EIP-6963 / EIP-1193 providers and QR/paste fallback availability |
| `wallet.link({ provider?, address?, sigType?, expiresInMs? })` | host-only | Connect a wallet and sign an initial delegation (`address -> EUS key`), stored compacted |
| `wallet.request(...)` · `wallet.complete({ request, signature, ... })` | host-only | Offline QR / paste signing fallback for `file:`, native hosts, and iOS |
| `wallet.rotate({ mode?, provider?, address?, oldPub?, prev?, sigOld? })` | host-only | Linked rotation (`prev` + `seq = prev.seq + 1`): immediate with unrevoked old-key `sigOld`, otherwise waits from local `firstSeen`; `mode: "kin"` reuses `bond.renew` / `bond.kin` |
| `wallet.revoke({ address?, hash?, provider?, by? })` | host-only | Revoke a delegation (valid only from the target claim's own wallet address or own EUS key) |
| `wallet.object({ claim \| hash, reason? })` | host-only | Predecessor EUS key signs an objection during the wait; after objection only proven bonded kin majority can decide |
| `wallet.confirm({ claim \| hash })` · `wallet.bondEvidence({ pub? })` | host-only | Sign a bonded-kin confirmation · export pre-loss ripe `{ genesis, base }` bond proofs from `core/bond.js` |
| `wallet.view({ address?, pub? })` · `wallet.verify({ address \| claim \| claims, revocations?, objections?, kinConfirmations?, bondEvidence?, check1271? })` | read-only | Inspect or verify linked chains offline (per-device settled claim persisted in `k.local` only on default kernel checks; app time/wait overrides ignored; partial history flagged; rival un-cosigned rotations stay on prior key without clock/hash tie-break; EIP-1271 flagged `needsChainRead: true`) |
| `lock.*` (`status`, `strength`, `deviceCode`, `confirmDevice`, `set`, `change`, `remove`, `rotate`, `makeKeyFile`, `ingestPairing`, `shareWith`, `syncPeers`, `applyOwnRotation`, `move.plan`, `move.start`, `move.status`, `move.cancel`, `requestReset`, `receiveReset`, `confirmReset`, `objectReset`, `verifyReset`, `receiveRecovery`, `items`, `journal`, `reseal`) | host-only (read-only: `strength`, `deviceCode`) | Optional L1+L2 mechanical lock on the ONE `wallet` chain; device transport keys pinned on first sight with short SAS code for recent/changed keys; `lock.move.*` crash-safe across all swap windows, storage-full & 2nd tab (Web Locks when browser has `navigator.locks`, `localStorage` lease fallback); drops old store only after new store proven readable |
| `cosign.*` (`rule`, `start`, `sign`, `signPile`, `status`, `summary`, `waiting`, `allow`, `cancel`) | host-only (writes/signs) | Self-restraint shared signing on `core/rule.js`: a public rule binds ONLY keys that signed it (all named keys sign `seq=1`, no `ownerPub`, exact `base` hashes, no clocks, all active rules enforced via ONE `claimCounts`/`filterClaims` across `trust`, `pathdb`, `about`, `pkg` versions/rising/updates/status); `.cosign` co-ships with claims & late rules quietly revert with 1 journal line; private realms keep explicit owner rules; `allow` bound to ONE device by default (or divided across `all-devices` offline) |
| `chain.enable({ on, contracts? })` · `chain.view()` · `chain.setContracts({ at, contracts, byRound?, byItem? })` | host-only / read / owner | Local toggle (off by default) and circle-administered contract register (`<realm>/.chain` guarded; realm owner or passed governing round only) |
| `chain.propose({ round, item?, tx? })` | read-only | Build an **unsigned** EIP-1559 package strictly bound to the voted `matter.tx` on a specific passed item (tally recomputed from signed answers + Merkle roster proof; `nonce` left unset until chain read); never signs or sends |

UI hooks: `LT.Wallet.hooks` (`providers`, `onProviders`, `onWallet`, `onChain`, `WHAT_MOVES`). Events: `wallet`, `chain`.

### Languages (data-only JSON, per-program `.lang/`)

Language files are strict JSON (`{ "v": 1, "lang": "<bcp47>", "strings": { ... } }`, max 512 KB / 10,000 entries, string values only, BiDi stripped, never evaluated). System files live at `hub/sys/lang/<bcp47>.json`; every program, shared part, or game pack carries its own signed nodes at `<nodePath>/.lang/<bcp47>.json` (lookup: program -> system -> source; only the active language is fetched on demand). Any valid BCP 47 tag with a file appears automatically (`Intl.DisplayNames`, `Intl.Locale` direction, BCP 47 fallback chain).

- `LT.Lang.t(en, hant?, hans?, opts?)` / `t(en, { ctx })` · `LT.Lang.f(en, vars, hant?, hans?, opts?)`: existing calls unchanged; optional context (`"@ctx:key"`), `Intl.PluralRules` (`"key#one"`, `"key#other"`), `{n:num}` / `{d:date}` / `{xs:list}`, plus `LT.Lang.num`, `date`, `fmtList`, `plural`, `forPath(path)`.
- Trust-sensitive prompts (permission, signing, voting, wallet) use `LT.Lang.sysT` / `sysF` (system words only) and `LT.Lang.quote(text)`.
- Service calls for ops/MI: `lang.get()`, `lang.set(code)`, `lang.list({ path? })`, `lang.missing({ path? })`, `lang.offer({ path?, lang, strings, note? })`.
- `pkg.updates` exposes authoritative `askCodes` (`[{ code, kind, value }]`) beside system-word `asks`.
- Coherent Hub API: `pkg.status({ path? | paths? | q?, filter?, sort?, limit?, after? })` (codes-only single row per program, paged for thousands, `listed` vs `installed` per-device files, `openable` via ordered `meta.start`, truthful `startBytes`/`bytesSoFar`/`totalBytes`), `pkg.plan({ path, action })`, `pkg.act({ path | paths, action })` (`install`, `open-ready`, `get-now`, `keep-offline`, `pause`, `resume`, `cancel`, `switch`, `back`, `unback`, `pin`, `unpin`, `rollback`, `remove`, `remove-data`, `undo`; apps may read only their own row and never `back`/`unback`), `pkg.activity({ since?, limit? })`, `pkg.settings({ ... })` (device-local token-bucket `downCapBps`/`upCapBps`, `maxConcurrent`, `sources`, `allowedHours`, `metered`, LRU disk budget, `keepOld` enforced in `net/port.js`, `core/carry.js`, and `core/github.js`; `port.transferStats()`), throttled `pkg.status` event, and `LT.Pkg.registerSource(id, provider)` (wired by `core/github.js`: single-source fetch with single-file stall hedge + per-device source memory, phased `start`->openable / background `need` (one-timer auto-resume on hours/metered/restart) / on-demand `net.need` verified against hash-pinned manifest, peer serve by hash, and `keepOld` `rollback`).

### Where bytes come from

A newly signed claim is announced at once (`port.live`) to peers already connected whose covenant covers that path. The law frequency stays the catch-up rhythm. A body of 16 KB or less may ride along; anything larger is the claim alone, and the receiver fetches it by need. `net.setLive(n)` is how many live claims per minute this device accepts (`0` turns it off).

A claim names a hash; anything that hands over bytes with that hash is a valid source. A source is a standard address in the claim's signed meta (`https:`, `ipfs:`, `magnet:`, or a kind nobody has yet). A device that cannot speak a kind keeps and forwards the entry, and fetches the day a carrier for it appears — a page lane, or a host carrier (nwjs, iOS, a Linux box) listed under capability `carry`.

| Call | Effect |
|---|---|
| `carry.import({ url, path? })` · `carry.refresh(path)` | Web → EUS: sign a URL's bytes at a path; the URL stays a source. Refresh re-fetches; a new hash signs a new version |
| `carry.publish(path \| {path, via})` · `carry.addSource({ path, uri })` · `carry.sources(path)` | EUS → web. `via`: `peers` (no upload), `ipfs` (your pinning service only), `both`, or omit for every lane with push on. `LT.Carry.cidOf(sha256)` is the CIDv1 raw block for a body ≤ 1 MiB |
| `marks.list()` · `marks.add({ ref \| path, title })` · `marks.remove(ref)` | One bookmark list (paths and URLs) for every app and every device I own |

A single `.js` or `.html` file under `/hub` is a program: install one from any URL with `carry.import` and it runs in the sandbox (`window.kernel` for HTML).

A tag may hold two rows at one path: a claims row (`L`) and a bodies row (`D`). `E:1800:L:O:friend` + `E:86400:D:O:friend` = the catalog every 30 min, bodies daily (`people.setLaw(path, tag, { row: "D", freq })`). What someone opened always comes first; Port orders the rest by meta, then newest.

### Devices

Port registers hardware the host reaches (Bluetooth, LoRa radio, serial) and gives each a role: **apps** (lent to apps, asked once like the camera) or **link** (Port's own pipe: P2P runs over it, claims only — bodies come by their sources). Reference device: a Meshtastic node over BLE.

| Call | Who | Effect |
|---|---|---|
| `hw.list()` · `hw.open(id)` · `hw.send({ id, to, b64 })` · `hw.close(id)` | Apps (Devices access) | Devices lent to apps; frames arrive as event `hw.msg` |
| `hw.scan()` · `hw.register({ id, role })` · `hw.forget(id)` · `hw.registry()` · `hw.links()` | Port | Find, keep, lend, link |
| `net.self()` | Any | How this device reaches the network: `green` direct · `blue` direct and relaying · `yellow` NAT or relay · `red` offline; `radio` = links up |

Host contract (`EUSNative.invoke`): `hw.list · hw.scan · hw.open · hw.send · hw.close`, events `hw.msg {id, from, b64}` · `hw.state`; `carry.kinds` · `carry.fetch {kind, ref, hash, size} → {b64}`.

A service host (the headless NW host) also advertises capability `svc` and `svc.ws.listen {port}` · `svc.ws.send` · `svc.ws.close`, events `svc.ws` `{event:open|msg|close, id, conn, data|ip}`; `svc.http2.request {url, method, headers, body}`; `svc.file.read|write` jailed to that service's data dir; `svc.env {keys}` for `APNS_*`, `FCM_*`, `EUSS_*`, `EUS_DATA`. The gate allows `svc.*` only for hub programs the operator allowlisted in the device service config (`["os","svc"]` rows `{path, enabled, port, manager?}`) on a host with capability `svc`. The manager (`row.manager`, or the parent path) may start, stop, and read status. A namespace registered for that set is callable only by those programs, that manager, and this node's own MI agents. `svc.start` and `svc.stop` take `{path}` or a legacy `{name}`. On any other device the same page still renders: each section says what it does and who it is for. A device with no `svc` shows **This device** — services run on a service host. If another device of the same identity is a service host (`hw.same`, device registry), the operator manages that host remotely.

Big bodies are not hosted by Foundation. A single block ≤ 1 MiB (library chunks are ~64 KB) is IPFS CIDv1 raw codec `0x55`, multihash sha2-256, derived by `LT.Carry.cidOf(sha256hex)`. Readers fetch `{gateway}/ipfs/{cid}?format=raw` with `Accept: application/vnd.ipld.raw` and check sha256. No `meta.carry` entry is required for that size. Larger bodies need `meta.carry` `{kind:"ipfs", ref:CID}` from the publisher's own pin. Default gateways (`carry.gateways`) are the ones that answered `?format=raw` with the raw block: `https://gateway.pinata.cloud`, `https://ipfs.4everland.io`, `https://ipfs.filebase.io`. `ipfs.io`, `dweb.link`, and `w3s.link` redirect or rate-limit and are not in the default list. They are raced only when the scheduler says the need is due. Edit the list in Port › Services. Publish uses the user's IPFS Pinning Service API (`POST {endpoint}/pins`, `Authorization: Bearer`, body `{cid, name}` for a block ≤ 1 MiB). The token is a lane secret. Route policy `carry.route.prefer` is `auto` (large public → IPFS, small or private or an online peer → p2p; cellular or low battery avoids upload from this device), or `ipfs`, or `peer`, and each publish or download can override it. Share public content (`sharePublic`, off on phones, on for desktop and servers) lets any peer fetch `/hub` public bytes this device already holds, inside the upload cap, advertised as relay and `serve`.

`pkg.keep({path})` is Keep offline for apps, packages, and content nodes (same as `pkg.get`). Also `pkg.pause` · `pkg.resume` · `pkg.cancel` · `pkg.remove` · `pkg.progress` · `pkg.storage` · `pkg.wifi({on, min?})`. Size comes from the signed meta. Items over 50 MB wait for Wi-Fi when `navigator.connection` says the link is not Wi-Fi. `progress.from` is `peer`, `ipfs`, or `http`. Library publish pins with `kernel.call("carry.publish", { path, via: "ipfs" })`. Readers of a chunk ≤ 1 MiB call nothing extra: `cidOf` plus a gateway. Keep offline is `kernel.call("pkg.keep", { path })`.

### Topic (the public square)

`/topic/<subject>/<post>/<reply>/…` — every level is its own signed post; `<post>` = `<ts14>-<pub12>-<rand4>` names its author, so only the author's claim is content. The same subject from many people lands on one path. A heart is an endorse (another signature on the same hash). Sync carries the catalog (`L`); bodies and media are pulled when looked at, and a body carries its own previews (photo `thumb`/`w`/`h`, voice `peaks`, link `title`/`desc`/`image`) so a card shows before anything heavy arrives.

Two ways to answer anything: **along** = same parent as the post you answer (`parent` = its parent, `follows` = its seg) · **deeper** = under it (`parent` = its path). New topics are only for subjects.

Index: one `db.watch` on `/topic` keeps four caches true — children per parent (ids are time-ordered), per-post stats (author, hearts, touches, replies; no body read), cards, and activity rippling up to every ancestor. Ranking scores stats over the newest 300 ids plus that level's last 60 leaders and opens bodies only for the page asked for. Changes leave batched as event `topic`: `{ changes: [{ t: post | gone | heart | touch | ready, path }] }` (`ready` = a missing body arrived).

| Call | Effect |
|---|---|
| `topic.list({ path, scope, sort, limit, after })` | One level ranked; `next` is an opaque cursor for `after` (newest-first walks by id, ranked pages read one 30 s snapshot). scope `circle` (tagged + me) · `world` (untagged) · `mine` · `all`; sort `smart` · `hearts` · `trust` · `new`. Heart weight: tagged 4, vouched 1 + ½ per voucher (≤ 4), stranger 1; smart divides by age^1.15 |
| `topic.post({ kind, subject \| parent, follows, text, link{url,title,desc,image,site}, media[{mime,bytes,dur,name,thumb,w,h,peaks}], poll \| event{title,at,place,geo} \| place \| echo \| portal })` | `follows` must be a sibling. Kinds: `note` · `photo` · `voice` · `link` · `question` · `poll` · `event` · `place` · `echo` (quotes a post) · `portal` (opens onto a subject) · `file`. A new kind = one entry in `KINDS` (core/topic.js) + one renderer in the app |
| `topic.touch({ path, vote \| rsvp \| emoji \| accept })` | Light touch, one record per person at `<post>/.r/<pub>`: poll vote, event RSVP, emoji toggle, the asker's accepted answer. Not replies; folded into `card.touch` |
| `topic.scan({ scope, sort, limit })` · `topic.trail({ path, limit })` | Mixed live signals: the most active subjects' newest posts and replies plus everything since boot (≤ 3 per subject, no kind three in a row) · nearest ancestors of a post, with `depth` |
| `topic.thread({ path, depth })` · `topic.get({ path })` · `topic.many({ paths })` · `topic.media({ path, i })` | Subtree · one card (`kids {n,last,dots}`, `follows`, `answer`, `live`) · cards after a change event · media bytes |
| `topic.heart({ path, on })` · `topic.remove({ path })` | Endorse / unendorse · author deletes |
| `topic.person({ pub })` · `topic.search({ q })` | Everything local data says about one person · subjects and words |
| `topic.audience()` · `topic.setAudience({ public })` | Friends (default) or public: adds a passive `S:…:everyone` law |
| `people.impressions(pubs)` | The glance beside a name: `{ mine, vouch, level 0–5 }` |

### MI (agents)

An agent is an app identity at `/hub/mi/<id>` running the `/hub/mi` program, so Access, Reach, Records and Services apply to it like any app. It works in `activity/<me>/mi/<id>` (private; cut from friend sync) and publishes `<id>.chat · threads · thread · restore · stop · run`, plus `<id>.ask({ text })` when the user lets other apps message it.

| Call | Who | Effect |
|---|---|---|
| `mi.packages()` | Any | Community packages: `/hub/mi/<name>.json` = `{ name, description, instructions, access, reach, routines, expose }`. Packages may not pre-allow camera, location or microphone |
| `mi.create({ from })` · `mi.create({ name, instructions, … })` | User · agent | Install a package or start blank. Called by an agent = spawn a child with at most the parent's access and reach |
| `mi.update({ id?, name, description, instructions, endpointId, expose, routines })` | User · agent (self, children) | Profile edits; agents rewrite their own instructions and routines |
| `mi.start({ id, background })` · `mi.remove({ id, workspace })` | User · agent (children) | Run now / ask once for Background (routines while away) · remove with children |
| `mi.prompt({ messages, tools })` | Agents | Model call through the user's endpoint. Counts as **Network**, except **On-device** (`kind: device`): text only, no Network switch, still recorded. Images or tools throw `On-device model is text-only` so the caller can fall back. Keys never leave the host |
| `mi.revert({ writes })` · `mi.log()` | Agents | Chat checkpoint restore (own claims, inside write reach) · own Records |
| `mi.publish({ id })` · `mi.endpoints()` · `mi.setEndpoints()` · `mi.setKey()` | User | Share an agent as a package · model endpoints. First load seeds official OpenRouter as the default. A host that lists capability `ai` also lists **On-device** — selectable, not the default |

Other apps may call `mi.create` only after the user confirms. Calls are stamped with the caller by the gate; apps never pass identity.

### Foundation

A Foundation is an ordinary identity. The core client keeps `LT.FOUNDATION` (the official contact) and preloads that contact as `chat` and `hub`. It does not seed or run foundation engines. Those load only on a service host, as programs under `/hub/engine/port/foundation`.

Verified people get the `voter` tag on that node. One person, one vote. Voters endorse procedure packages at `/hub/port/foundation/procedures/<name>.json`. The endorsed version is the one the node runs. KYC documents and the person index stay in private host files, not in those packages, and not in profile. The portable result of a pass is a key grant for role `voter`, signed by the foundation identity. Another foundation anchors that identity and accepts the grant; it does not repeat the check. The default procedure has no free-form assistant.

The procedure runner is generic. A package is data. Step types are `form` (send a form v3 and wait), `schedule` (one live call at a time, timeouts and cooldowns from the package), `live-capture` (the existing call, prompts from the package, still frames from the incoming video track on the service host), `ai-judge` (package prompt and model, JSON verdict, fallback model), `manual-approve` (operator queue), `grant` (key grant role from the package), and `notify` (a chat message). The conductor is either the package steps or an optional agent named by the package. `foundation/procedures/eus-kyc.json` is the EUS identity check: consent, a queue, up to 7 random spoken prompts, document frames, and on a pass the `voter` grant. Install with `foundation.procedures.install` `{ name: "eus-kyc", package }`, voters endorse, then turn the schedule on. Evidence, the person index, sessions, and the queue stay in the node's private `svc.file`. `LT.ChatTakeover.register(appId, handler, kernel)` delivers only direct chats to the one registered app; the app replies with WorldTalk's normal send. An optional desk handler is off until the node sets `services.help`. Submissions wait for manual approve unless `autoPull` is on.

`foundation.rpc` is a p2p frame (`t: "foundation.rpc"`) accepted only from an authed peer whose pub is this identity and whose device id is in the same-identity registry (`devices.link`, `LT.Devices.verifySame`). The node audits every call. KYC evidence is returned on demand for that view and is not stored on the calling device.

### Chat actions

Everywhere people talk (ConSense, WorldTalk, a game's own chat) the **+** panel comes from `action.list` (`core/action.js`), so an app says once what it offers and appears in all of them. Built-ins stay the flat tiles Album, Camera, File, Location, Contact card, Share screen, Remote help, and Form. Share screen and Remote help are direct only. A group chat hides any action whose scope is `direct`. When this device holds a `remote` key grant from the person in that chat, the same Remote help tile views and controls that node. It does not add another tile, and the contact page does not offer it.

An installed app adds tiles with signed meta `chatAction` (one, or a list of up to six): `{ id, label, icon, scope: 'direct'|'group'|'both', open: { path, cmd } }`. `label` is a word, or one per language `{ en, 'zh-TW', … }`. While running it may add one with `kernel.call('action.register', { id, label, icon, scope, open, app })`; one that is not already the app's signed `chatAction` asks the user first (`worldtalk.registerAction` is the same call). Ids of the built-ins (`media`, `camera`, `file`, `loc`, `card`, `form`, `share`, `help`) are reserved, and so are `album` and `location`. An app that is not installed, or whose body is unsigned, is ignored.

The app is opened with `target = { cmd, arg: { to, arg } }`: `to` is `{ tid, pub }` or `{ gid, name, n }`, the conversation it was opened from, so it can begin with the right people. It may answer with one card: `kernel.call('action.card', { title, text?, cmd?, arg? })`. The person sees it first; if they agree it goes into that conversation, and pressing it there opens the app on the other side with the same `arg`.

### Forms

A form is one round trip: `{wt:'form', id, v:3, title, intro, fields[], consent?, submitLabel, expires?, chat: 'direct'|'group', audience: 'sender'|'group', closed?}`. Only v3 validates. Field types are `text` (short), `long`, `number`, `date`, `choice`, `multi`, `check`, `signature`, `photo`, and `guided`. Each field may set `scope`. Guided capture, and a photo with `identity: true`, are direct only and do not appear in a group composer. Labels are plain text. No HTML.

The reply is `{wt:'form.reply', id, v:3, values, files:[{k, path, mime, size, sha256}], consentAt, ts}`, a signed message to the sender only. Opening sends `{wt:'form.progress', v:3, id, phase:'opened', ts}` to that same person. Photos and files are written under the sender's chat thread at `<thread>/forms/<id>/<k>-<n>` and are not posted as their own messages. Only that sender can read them. Other people in a group do not see the answers unless the form says `audience:'group'`. Nothing submits by itself. The sender's own card never shows a non-contact warning. That warning is only when the sender is not a contact and is not me, and only then does the card stay closed. Each other sender is rate limited. The sender's card counts sent, opened, and submitted, and opens the answers, a choice summary, and a CSV export. The sender can close the form or send a reminder.

Send one with `kernel.call('worldtalk.sendForm', { to:{pub, tid}, form })` or `{ gid, form }` while WorldTalk is open. Foundation KYC and intake send direct forms this way. The desk routes `form.reply` to the engine that owns the id and does not hand form replies, form files, progress, or any message during a pending form to the help model. A photo sent outside a form gets a fixed line, not a model reply. The Foundation dashboard Forms card edits the KYC and intake wording (`foundation.desk.config`, also over `foundation.rpc`).

KYC chat also still accepts `desk.menu`, `kyc.start`, `kyc.challenge`, `kyc.submit`, `kyc.progress`, and `kyc.result`. A submit frame is `{ step, path, ts }`. The desk calls `net.need` and waits until the attachment claim (author is the submitting pub, `ts` inside the challenge window) and its blob are local, then judges. Inline image data is an optional fast path. Bytes that never arrive are a gentle retry. Intake progress polls `ledger.each` plus `blobs.has` and the signed `meta.size` every few seconds. `foundation.desk.receive` remains an optional push. The review card lists sessions, evidence, and intake diffs. Evidence is AES-GCM in `svc.file`. Vision calls send OpenAI image parts. The model id defaults to `openrouter/free` and falls back to `google/gemma-4-31b-it:free` when the reply shows no image understanding (`foundation.desk.config`). `mi.prompt({ messages, model })` may override the model for that call. A service host with help enabled installs mi4 once (`foundation.desk.ensureAgent`) and assigns it to public and kyc. `foundation.desk.tick|sessions|session|revoke|ban|unban|review|approve|deny|intake|intakeDiff|revokeEndorse|receive|ensureAgent` are the desk calls.

`kernel.canRun(path)` = under `/hub`, not a dir, not a data extension, not content. `kind:app` is seed metadata only.

Use `kernel.db.write` / `resolve` on paths you own. Sync is Port jobs + tags, not a server.

## Publish and try versions

Hub › **Publish** signs a program from your private workspace (`activity/<me>/…`) onto `/hub`. It is the same call anyone can make: `kernel.call("pkg.publish", { path, from | source, name, version, description?, notes?, shelf?, icon?, payload? })`. `from`, `icon` and `payload` must be in your workspace. The source must parse as a program body. Signed meta is `{ kind: "app", name, description, version, notes, shelf, base, mime }`, where `base` is the main version's hash at publish time. `icon` lands at `<path>/.icon` and every file under `payload` at `<path>/.pkg/…`. Called by any app other than Hub (an MI agent, for example) it shows the user one confirm with source and target.

Publishing to a path someone else already signed adds a version beside theirs. Nothing replaces the main version: each signature is a vote, and the version the user's circle backs most is the one that runs.

Hub › **Updates** is the open early-access lane. `pkg.rising({ days: 40, limit?, under?, fresh? })` lists versions with signatures in the last 40 days that are not the main one, most backed first, with `pioneers` (signers whose versions others backed). **Back this** is `db.endorse(path, hash, meta)`. **Try this version** is `pkg.track({ path, hash, pub })`: this identity runs that version (and the signer's payload) while consensus stays as it is. `pkg.track({ path, pub })` follows one signer's latest, `pkg.track({ path, off: true })` goes back to main, and `pkg.track({})` lists what you are trying. The choice is device-local and is never signed.

### Automatic updates

Installed programs and content follow community consensus straight to the newest version (never stepping through intermediates), coalescing rapid bursts until quiet, downloading in the background via Port, verifying SHA-256 over the full `meta.need` closure before switching atomically, and rolling back to the last working version (remembering the bad hash and notifying once) on boot failure or repeated early crashes. Core (`/hub/sys`, `BOOT_ABI`) is never auto-switched; programs declaring `meta.minAbi > BOOT_ABI` wait until the core catches up. Versions that ask for more power (loosened `meta.limits`, new `provides`, or new sensitive caps) never switch silently. Running apps are never interrupted while active; they swap on close, on user request, or when idle and hidden (with `meta.restorable: true` or reload-on-return; `kernel.onBeforeUpdate` may veto briefly).

| Call | Effect |
|---|---|
| `pkg.updates({ path? })` | Per-app `{ path, from:{version,hash}, to:{version,hash,votes,notes}, behind, bytes, got, state, sources, needsAbi, morePower, policy, running, pinned, bad }` (read-only) |
| `pkg.update({ path, now \| later \| useOld \| skip })` | Promote to demand download & switch now, defer, run old now, or skip this hash |
| `pkg.updatePolicy({ path?, auto \| ask \| off })` | Read or set global or per-app update policy (device-local) |
| `pkg.launchCheck({ path })` | Launcher check when opening an outdated app: `{ outdated, canRunOld, from, to, behind, bytes, got, state, needsAbi, morePower }` |

Progress and state changes emit event `pkg.update`.

## Content nodes

A hub node is **content** when its signed meta has `opener` (a hub program path) or `kind` of `shelf`, `work`, or `edition`. It is not a program: `canRun` is false, and a missing tail under it is a deep link (same opener, full path as `target`). Hub shows a tile with the name, description, icon, and kind. **Open** runs the opener on that path. **Keep offline** pins the node and downloads its `.pkg` subtree (resumable, with progress). A shelf with children drills in as a Set.

Every node is its own unit (`core/node.js`). Installing or keeping a node brings its closure only: the body, `<node>/.icon`, and whatever this version's signed `meta.need` lists (paths relative to the node; a trailing `**` takes a subtree; `..` may reach a sibling, never out of `/hub`). `publish` with a payload adds `.pkg/**`. Children that are not dotfiles are more nodes: they install on their own, and a body arrives when it is read (`PathDB.onMiss` → `port.demand`, class 1). Keeping everything under a node is an explicit `pkg.keep {path, tree: true}`. Prefetch (class 2) stays inside what the device can spare: the preset's `prefetchMb`, at most a quarter of free storage, and nothing on a metered link or low battery (`net.capacity`).

A host may ship bytes for a hub prefix (`LT.BUNDLED_SOURCES`: `{ prefix, dir }`). `manifest.json` in that dir maps a relative path to `{ file, sha256, size, seed, meta }`. ABI seeding writes `seed` entries with the device key. When `net.need` is still missing after a short wait, the need path reads the bundle, checks sha256, and signs the same bytes (an endorsement). No bundle means it keeps waiting on peers. `/hub` stays a catalog (`L`); bodies are not turned into a bodies row for this.

## Knowledge (eus.knowledge/1)

`/hub/knowledge` is the reader. Packs still use `eus.library/3`. Under the root, any depth of shelves (`{ name, description, order? }`), then a work (title, description, `scheme`, structure), then editions (lang, title, abbrev, license, size, chunk list of sha256+size). Text is `<edition>/.pkg/toc` and `<edition>/.pkg/c/<n>` (signed JSON, `kind: "data"`). Paths have no extensions. Marks stay private under `activity/<me>/knowledge`.

Every entry key can carry community layers. A note, suggested edit, or cross-work link is a signed claim at `<work>/.overlays/<reader-pub>` (`scope: "community"`, `entries[key]`). Weight follows the reader's trust: own claims and people with `trust.impressions` level above zero show; strangers stay out. Recent changes lists those overlays. A link key may be an entry in the same work, or `work/rel|entry.key` for another work.

Search is per work, not one file that grows with the number of works. `<work>/.pkg/ix/<shard>` maps a term to entry keys (256 shards, fetched on demand like chunks). The home pages by shelf: Explore, Shelves, On this device.

iOS `bundle.read` allows any `packs/…` path. Catalog dot names are `.body`, `.pkg`, `.orders`, `.maps`, `.layers`. Index shards live under `.pkg/ix`, which that whitelist already allows. Swift does not need a change for `packs/knowledge`. A new top-level dot directory would.

## Update a seed app

1. Edit `hub/<name>.js` (and EUS modules if the ABI itself changes).
2. **Bump `BOOT_ABI`.** `seedSysIfNeeded` rewrites seed files only when `treeAbi < pageAbi` (or kernel missing).
3. Reload the host that bundles this tree (browser: new page bytes; native: rsync this repo into the bundle, then reinstall).

Skip the bump and every existing identity keeps the old signed body. During iteration, use **Apply local pack** instead.

## Native hosts

Hosts bundle **this** repo as the cold web root (rsync, no second tree, no file-hash pin). Equal ABI: browser `file://` / `http(s)`, WebView, Node `native-host`.

- Optional `window.EUSNative.invoke` / `.on`. Feature-detect; never require a vendor.
- `EUSNative.info().prefer = { kiosk: ["hub","foo"], name: "Foo" }` is a **host pre-registration**. `shell` fills Autostart + Kiosk only where the user has never set them. Do not hardcode kiosk inside EUS web.
- Do not inject `hub/*.js` from the host. That writes a second copy into the tree and bypasses seed/ABI.
- Host-only: transport sockets, notifications, sensors, keep-awake, and (service host only) `svc.*`. Apps call through EUS / `EUSNative`, not `#ifdef ios`.
- `config.signals` is the ordered EUSS list (default `[wss://euss.myeus.com]`). `signalUrl` stays the first entry. The client logs into the first server that accepts it, keeps trying the primary, and fans `people.search` / `list` across the ones that are up.
- Caps roles: `relay.offer` (also accepted as `relay: true`) is Relay, `signal: [urls]` is Signal, `push: {topic}` is Push. `pushVia: {tid, pub}` is the provider this node registered with. Old peers that only set `relay.offer` still read as Relay. The carry lane kind stays `station` on the wire; the UI says Relay.

## Push

The host app chooses the push provider. Push is not locked to one operator or to iOS.

`EUSNative` info may report `pushProvider: { tid, pub }`, `platform` (`ios` or `android`), and `topic` or `appId`. The kernel registers the device token with that provider. If the host declares none, `config.pushProvider` is next. If that is empty too, the kernel uses `LT.FOUNDATION`, so a host that declares nothing keeps registering there.

After a registration, the node advertises `caps.pushVia: { tid, pub }` — the provider it registered with. A wake (a post nobody acked, or a ring nobody answered) reads the recipient's `pushVia` and sends `push.wake` to that provider. If the recipient advertised nothing, the wake goes to `LT.FOUNDATION`. Allow-lists and abuse limits stay inside the provider that holds the registration.

Anyone can run that provider. The program is `/hub/engine/port/foundation/push` (engine `foundation/push-svc.js`) on their own service host, with their own keys. `APNS_*` and `FCM_*` are optional. Apple uses the APNs key. Android uses `FCM_PROJECT_ID` and `FCM_SA_PATH` (service-account JSON, FCM HTTP v1). One service can send either or both. Registration carries `platform`; tokens are kept per platform.

## UI

You own `container`. The OS copies the host's resolved `--lt-sat` / `--lt-sab` / `--lt-sal` / `--lt-sar` and `--lt-kb` (keyboard) into your frame; `env(safe-area-inset-*)` is 0 inside a frame. Do not double-count insets.

Nested screens in *your* app are not extra hub programs: hide your own chrome, back pops one level. Inputs ≥ 16px on WebView. Prefer tokens already on the page (`--lt-*`) unless you namespace your own.

## Do not

- Copy EUS or hub apps into a host repo and edit those copies.
- Maintain `apps/` mirrors — canonical is `hub/`.
- Special-case one host inside EUS.
- Reach for `window.EUSNative`, `navigator.geolocation`, `getUserMedia`, `localStorage` or `indexedDB` from an app — the frame has none; use the OS services above.
- Treat bundle / website bytes as the program after unlock.
- Empty a relation (`people.set([])`) unless you mean to revoke it.

## Media session

One call is the only live picture and sound between two people. The microphone, the camera, and the screen are three tracks on that call. Turning the camera or the screen on or off leaves the microphone running. Hanging up stops all three.

A device can host one stage at a time: a call, or a LIVE you are presenting. Starting the other asks you to end the one you are in. Watching someone else's LIVE is not that stage — a call turns its sound down and turns it back up when the call ends. Only one screen share is on at a time.

Remote help is not a second video connection. It is permission, plus pointer and control messages, on the call you already have with that person. They see your screen only after you allow it, and they can click or type only after you allow control.

A headless host can skip that prompt for one key. On the server, `scripts/eus-remote.sh grant <tid>/<pub> [--control] [--ttl 1h]` talks to the running host over a local socket (or `127.0.0.1`) and the node signs a `remote` grant, `can: ["view"]` or `["view","control"]`. `list` and `revoke` use the same channel. A holder opens that chat and taps **Remote help**. The contact page does not offer it. **Remote desktop** on the Foundation dashboard is the same call. The host answers, puts its own window on the one screen track, and injects pointer and control on the same ctl channel. The banner still shows on the host. The session stops after 30 minutes idle, and revoke ends it at once. The viewer can pinch-zoom, switch Pointer and Control, and send text from Keyboard.

## Loop

```text
iterate:  edit hub/<name>.js → reload host → unlock → Apply local pack
seed:     when the newbie pack should change for everyone → BOOT_ABI++
live:     sign body to /hub/<name> → Hub install → friends carry it
```
