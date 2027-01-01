// node test/mine.mjs — multi-device own-identity mesh, granted things, scale, loops, privacy, restart.
import { readFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};
for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js",
  "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js", "core/vault.js", "core/restore.js", "core/ui.js",
  "core/camera.js", "core/sign.js", "vendor/qrcodegen.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js",
  "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/matter.js", "core/round.js", "core/relation.js",
  "core/sense.js", "core/like.js", "core/devices.js", "core/mine.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
]) if (existsSync(join(root, f))) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT, LineTree } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) return false; await sleep(20); }
  return true;
};

let seqSid = 0;

/** Boot a real Kernel backed by isolated in-memory LineTree stores (like other suites). */
async function bootDevice(id, opts = {}) {
  const ledger = new LT.Ledger(await LineTree.open({ backend: "memory" }));
  const blobs = new LT.BlobStore(await LineTree.open({ backend: "memory" }));
  const local = new LT.Local(await LineTree.open({ backend: "memory" }));
  const trust = new LT.Trust(ledger, blobs, id);
  const db = new LT.PathDB(ledger, blobs, trust, id);
  const k = await LT.Kernel.boot(id, { ledger, blobs, local, trust, db });
  if (opts.label) k._deviceLabel = opts.label;
  if (opts.deviceId) {
    k._deviceId = opts.deviceId;
    await k.local.set(["os", "device-id"], opts.deviceId);
  }
  if (opts.preset) {
    // Set per-device preset on this kernel instance without colliding in shared Node localStorage.
    k._preset = opts.preset;
    k._localWire = { device: opts.preset };
    k.config = await k.resolveConfig();
  }
  if (opts.stopPort) k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  try { if (k.p2p._helloTimer) clearInterval(k.p2p._helloTimer); } catch {}
  k.reach = async (pub) => {
    const p = k.p2p.byPub.get(String(pub || "").toLowerCase());
    return p && p.authed ? p : null;
  };
  return k;
}

/** Snapshot stores and reboot a device kernel on the exact same persisted stores. */
async function restartDevice(oldK, opts = {}) {
  const id = oldK.id;
  const stores = { ledger: oldK.ledger, blobs: oldK.blobs, local: oldK.local };
  const label = oldK._deviceLabel;
  const preset = oldK._preset;
  try { oldK.port.live && oldK.port.live.stop(); } catch {}
  try { oldK.port.stop(); } catch {}
  try { LT.Activity.stop(oldK); } catch {}
  try { LT.Like && LT.Like.stop && LT.Like.stop(oldK); } catch {}
  try { clearInterval(oldK._gcTimer); } catch {}
  try { if (oldK._cfgWatchOffs) for (const u of oldK._cfgWatchOffs) u(); } catch {}
  try { oldK.p2p.close(); } catch {}
  // Re-open fresh Ledger/BlobStore wrappers over the same underlying LineTree backends (clears RAM caches/epochs).
  const ledger = new LT.Ledger(stores.ledger.tree);
  const blobs = new LT.BlobStore(stores.blobs.tree);
  const local = stores.local;
  const trust = new LT.Trust(ledger, blobs, id);
  const db = new LT.PathDB(ledger, blobs, trust, id);
  const k = await LT.Kernel.boot(id, { ledger, blobs, local, trust, db });
  if (label) k._deviceLabel = label;
  if (preset) { k._preset = preset; k._localWire = { device: preset }; k.config = await k.resolveConfig(); }
  if (opts.stopPort) k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  try { if (k.p2p._helloTimer) clearInterval(k.p2p._helloTimer); } catch {}
  k.reach = async (pub) => {
    const p = k.p2p.byPub.get(String(pub || "").toLowerCase());
    return p && p.authed ? p : null;
  };
  return k;
}

/** Instrumented loopback link between two real kernels (real framing + optional real Ed25519 auth1/auth2). */
function linkDevices(a, b, opts = {}) {
  const sidBAtA = "s" + (++seqSid) + "-" + (b._deviceId || "b");
  const sidAAtB = "s" + (++seqSid) + "-" + (a._deviceId || "a");
  let open = true;
  const stats = { frames: 0, bytes: 0, liveFrames: 0, claimFrames: 0, blobFrames: 0, hiFrames: 0, dupLiveSigs: 0, _seen: new Set() };

  const deliver = (dir, target, fromPeer, h, p) => {
    if (!open) return false;
    const json = JSON.stringify(h);
    const bytes = p ? new Uint8Array(p) : undefined;
    stats.frames++;
    stats.bytes += json.length + (bytes ? bytes.length : 0);
    if (h.t === "port.live") {
      stats.liveFrames++;
      for (const c of h.claims || []) {
        if (!c || !c.sig) continue;
        const k = dir + "\0" + c.sig;
        if (stats._seen.has(k)) stats.dupLiveSigs++;
        else stats._seen.add(k);
      }
    } else if (h.t === "port.claims") stats.claimFrames++;
    else if (h.t === "port.blob") stats.blobFrames++;
    else if (h.t === "mine.hi") stats.hiFrames++;
    const wireH = JSON.parse(json);
    setTimeout(() => { if (open && target.id) target.p2p.onFrame(fromPeer, wireH, bytes); }, opts.delay || 0);
    return true;
  };

  const bAtA = {
    sid: sidBAtA, pub: b.id.pubHex, traceid: b.id.traceid, authed: true,
    send(h, p) { return deliver("ab", b, aAtB, h, p); },
    close() { open = false; },
  };
  const aAtB = {
    sid: sidAAtB, pub: a.id.pubHex, traceid: a.id.traceid, authed: true,
    send(h, p) { return deliver("ba", a, bAtA, h, p); },
    close() { open = false; },
  };
  a.p2p.peers.set(sidBAtA, bAtA);
  b.p2p.peers.set(sidAAtB, aAtB);
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  a.p2p.presence.set(sidBAtA, { pub: b.id.pubHex, traceid: b.id.traceid, ts: U.now() });
  b.p2p.presence.set(sidAAtB, { pub: a.id.pubHex, traceid: a.id.traceid, ts: U.now() });
  a.p2p.onPeer(bAtA);
  b.p2p.onPeer(aAtB);

  return {
    bAtA, aAtB, stats,
    drop() {
      open = false;
      bAtA.authed = false;
      aAtB.authed = false;
      a.p2p.peers.delete(sidBAtA);
      b.p2p.peers.delete(sidAAtB);
      a.p2p.presence.delete(sidBAtA);
      b.p2p.presence.delete(sidAAtB);
      if (a.p2p.byPub.get(b.id.pubHex) === bAtA) {
        a.p2p.byPub.delete(b.id.pubHex);
        for (const alt of a.p2p.peers.values()) if (alt.authed && alt.pub === b.id.pubHex) { a.p2p.byPub.set(b.id.pubHex, alt); break; }
      }
      if (b.p2p.byPub.get(a.id.pubHex) === aAtB) {
        b.p2p.byPub.delete(a.id.pubHex);
        for (const alt of b.p2p.peers.values()) if (alt.authed && alt.pub === a.id.pubHex) { b.p2p.byPub.set(a.id.pubHex, alt); break; }
      }
    },
  };
}

/** Deterministic SHA-256 hash of a kernel's entire ledger (excluding ephemeral activity/live heartbeats if asked). */
async function stateHash(k, opts = {}) {
  const rows = [];
  await k.ledger.each("", (c) => {
    if (opts.skipLive && c.path.includes("\nlive\n")) return;
    rows.push([c.path, c.pub, c.hash, c.meta || "", c.ts, c.sig]);
  });
  rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)));
  return U.hex(await U.sha256(U.utf8(U.canon(rows))));
}

async function stopAll(nodes) {
  for (const k of nodes) {
    try { k.port.live && k.port.live.stop(); } catch {}
    try { k.port.stop(); } catch {}
    try { LT.Activity.stop(k); } catch {}
    try { LT.Like && LT.Like.stop && LT.Like.stop(k); } catch {}
    try { clearInterval(k._gcTimer); } catch {}
    try { if (k._cfgWatchOffs) for (const u of k._cfgWatchOffs) u(); } catch {}
    try { k.p2p.close(); } catch {}
  }
}

async function main() {
  const metrics = {};

  // ============================================================================================
  // 1. selfMesh default ON for new + untouched legacy identities; explicit false stays false
  // ============================================================================================
  ok(LT.CONFIG_DEFAULTS.selfMesh === true, "CONFIG_DEFAULTS.selfMesh is true");
  const idA = await LT.deriveIdentity(["alpha", "beta", "Gamma!1"], "alice@home");
  const fresh = await bootDevice(idA, { label: "Fresh", deviceId: "dfresh", stopPort: true });
  ok(fresh.config.selfMesh === true, "new identity has selfMesh on by default");

  // Simulate an existing identity seeded under the old default (false at seedClaimTs, no explicit meta)
  const seedRef = await fresh.trust.bestOwn(fresh.trust.configPartPath("openwith"));
  await fresh.db.writeJSON(fresh.trust.configPartPath("selfMesh"), false, null, { claimTs: seedRef.ts });
  ok((await fresh.resolveConfig()).selfMesh === true, "existing identity with untouched legacy false seed resolves selfMesh=true");

  // Explicit false via setConfig stays false across resolveConfig AND restart
  await fresh.setConfig({ selfMesh: false });
  ok(fresh.config.selfMesh === false, "explicit setConfig({selfMesh:false}) sets selfMesh=false");
  const freshRestarted = await restartDevice(fresh, { stopPort: true });
  ok(freshRestarted.config.selfMesh === false, "explicit selfMesh=false stays false after restart");
  await stopAll([freshRestarted]);

  // ============================================================================================
  // 2. 6 own devices (mixed presets), all paths travel, < 2s live convergence, late join,
  //    offline 3 with conflicting writes -> identical state hash, per-device config preserved,
  //    matter answer seen once everywhere, storm/loop & idle traffic test, restart
  // ============================================================================================
  const idM = await LT.deriveIdentity(["mesh1", "mesh2", "Mesh3!"], "me@home");
  const idBob = await LT.deriveIdentity(["bob1", "bob2", "Bob3!"], "bob@home");
  const bob = await bootDevice(idBob, { label: "Bob", deviceId: "dbob", stopPort: true });

  const specs = [
    { label: "Phone", deviceId: "dphone", preset: "light" },
    { label: "Laptop", deviceId: "dlaptop", preset: "desktop" },
    { label: "Console", deviceId: "dconsole", preset: "light" },
    { label: "HomeHub", deviceId: "dhub", preset: "station" },
    { label: "Desktop", deviceId: "ddesk", preset: "workstation" },
  ];
  const devs = [];
  for (const sp of specs) devs.push(await bootDevice(idM, sp));
  const [phone, laptop, consoleDev, hub, desktop] = devs;

  // Device-specific config: distinct carry secret & wire preset on Phone vs Hub
  await phone._saveLaneSecrets({ "ipfs|https://gateway.pinata.cloud": { token: "phone-secret-1" } });
  await hub._saveLaneSecrets({ "ipfs|https://gateway.pinata.cloud": { token: "hub-secret-9" } });

  // Connect first 5 devices in a mesh with cycles (hub connected to all, plus phone-laptop, laptop-desktop, console-desktop)
  const links = [
    linkDevices(phone, hub),
    linkDevices(laptop, hub),
    linkDevices(consoleDev, hub),
    linkDevices(desktop, hub),
    linkDevices(phone, laptop),
    linkDevices(laptop, desktop),
    linkDevices(consoleDev, desktop),
  ];

  // Wait for initial handshake & selfMesh convergence across the 5 devices
  await sleep(600);

  // Measure live convergence < 2 s after a write on Phone -> all 4 other devices
  const tWrite = Date.now();
  const livePath = [...phone.trust.activityHome(), "sense", "mood"];
  await phone.db.writeJSON(livePath, { v: "calm", ts: tWrite });
  const convergedAll5 = await until(async () => {
    for (const d of devs) {
      const r = await d.db.resolveJSON(livePath).catch(() => null);
      if (!r || r.v !== "calm") return false;
    }
    return true;
  }, 2000);
  const convergeMs = Date.now() - tWrite;
  metrics.liveConvergeMs = convergeMs;
  ok(convergedAll5 && convergeMs < 2000, `5 own devices converged in ${convergeMs} ms (< 2000 ms)`);

  // Verify EVERY required own-device path travels:
  // (a) contact/ (own relation + third-party Bob contact card)
  await phone.call("people.set", [bob.id.traceid, bob.id.pubHex, ["friend"]]);
  const bobCardPath = ["contact", bob.id.traceid, bob.id.pubHex, "card.json"];
  const bobCardClaim = await bob.db.writeJSON(bobCardPath, { name: "Bob Card" });
  await phone.blobs.put(await bob.blobs.get(bobCardClaim.hash));
  await phone.ledger.merge(bobCardClaim);
  // (b) key/ (own mark)
  const dig = "a".repeat(64);
  await laptop.call("key.mark", { of: dig, note: "house-deed" });
  // (c) activity/<me>/{notify, mi, ways, sense, live}
  await phone.db.writeJSON([...phone.trust.activityHome(), "notify", "n-sync"], { id: "n-sync", title: "hi", body: "there", ts: Date.now() });
  await phone.db.writeJSON([...phone.trust.activityHome(), "notify", "n-sync", "seen"], { state: "read", ts: Date.now() });
  await laptop.db.writeJSON([...laptop.trust.activityHome(), "mi", "notes", "plan.txt"], { note: "private agent plan" });
  await desktop.db.writeJSON([...desktop.trust.activityHome(), "ways", "w-auto"], { id: "w-auto", match: { kind: "home.lamp" }, then: { act: "ok" } });
  await phone.call("activity.now");
  await laptop.call("activity.now");
  // (d) config (signed prefs + openwith; must NOT overwrite hub's carry secret or preset!)
  await phone.setConfig({ prefs: { pushProvider: null }, openwith: Object.assign({}, phone.config.openwith, { zzz: ["hub", "engine", "viewer"] }) });
  // (e) topic read marks (worldtalk state + topic read mark + topic touch)
  await phone.db.writeJSON(phone.appStatePath("worldtalk"), { read: { [bob.id.pubHex]: 123456 } });
  await phone.db.writeJSON([...phone.trust.activityHome(), "topic", "read"], { "topic/news": 999999 });
  // (f) hub versions (catalog claim travels; large 64 KB blob in /store NOT auto-fetched on light phone!)
  const hubVerPath = ["hub", "poc", "sample-app"];
  await hub.db.writeText(hubVerPath, "console.log('v2');", { kind: "app", version: "2.0.0", name: "Sample" });
  const bigBytes = new Uint8Array(64 * 1024);
  bigBytes[0] = 42; bigBytes[bigBytes.length - 1] = 99;
  const bigClaim = await hub.db.write(["store", "big-video.bin"], bigBytes, { mime: "application/octet-stream" });
  // (g) matter + single answer seen once everywhere
  const mat = await hub.call("matter.raise", { at: ["topic", "kitchen"], kind: "home.lamp", text: "Turn off hall lamp?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] });
  ok(await until(async () => !!(await laptop.db.resolveJSON(mat.path).catch(() => null)), 2000), "raised matter synced to laptop via live");
  await laptop.call("matter.answer", { paths: [mat.path], act: "yes", note: "done" });

  // Wait for all 5 devices to receive all small facts
  const allPathsSynced = await until(async () => {
    for (const d of devs) {
      if (!(await d.trust.tagsOf(bob.id.pubHex)).includes("friend")) return false;
      if (!(await d.db.resolveJSON(bobCardPath).catch(() => null))) return false;
      if ((await d.call("key.ownerOf", { of: dig })).owner !== idM.pubHex) return false;
      if (!(await d.db.resolveJSON([...d.trust.activityHome(), "notify", "n-sync", "seen"]).catch(() => null))) return false;
      if (!(await d.db.resolveJSON([...d.trust.activityHome(), "mi", "notes", "plan.txt"]).catch(() => null))) return false;
      if (!(await d.db.resolveJSON([...d.trust.activityHome(), "ways", "w-auto"]).catch(() => null))) return false;
      if (!(await d.db.resolveJSON(livePath).catch(() => null))) return false;
      if (!(await d.db.resolveJSON(d.appStatePath("worldtalk")).catch(() => null))) return false;
      if (!(await d.db.resolveJSON([...d.trust.activityHome(), "topic", "read"]).catch(() => null))) return false;
      if (!(await d.ledger.at(hubVerPath)).some((c) => c.pub === idM.pubHex)) return false;
      if (!(await d.ledger.at(["store", "big-video.bin"])).some((c) => c.hash === bigClaim.hash)) return false;
      const ans = await d.db.resolveJSON([...mat.path, ".r", idM.pubHex]).catch(() => null);
      if (!ans || ans.act !== "yes") return false;
    }
    return true;
  }, 5000);
  ok(allPathsSynced, "all own-device paths travel (contact+3rd-party, key, activity/{notify,mi,ways,sense,live}, config, topic read marks, hub versions, matter answer)");

  // Verify large store blob was NOT auto-fetched on light phone (Goal A: titles/claims first, large bytes on open!)
  ok(!(await phone.blobs.has(bigClaim.hash)), "light device has claim for 64KB /store file without auto-fetching large bytes");
  // Open it on demand -> fetched!
  await phone.port.need(["store", "big-video.bin"]);
  ok(await until(() => phone.blobs.has(bigClaim.hash), 4000), "large bytes fetched on demand when opened");

  // Verify matter answer is seen ONCE everywhere (deduped by path + pub)
  for (const d of devs) {
    const ansList = await d.call("mine.attribution", { path: mat.path });
    ok(ansList.length === 1 && ansList[0].act === "yes" && ansList[0].by === idM.pubHex, `matter answer seen once on ${d._deviceLabel}`);
  }

  // Verify synced config hot-reloaded on Hub WITHOUT clobbering Hub's carry secret or preset!
  ok(await until(() => !!(hub.config.openwith && hub.config.openwith.zzz), 2000), "signed config hot-reloaded on other device");
  const hubSec = await hub._readLaneSecrets();
  const phoneSec = await phone._readLaneSecrets();
  ok(hubSec["ipfs|https://gateway.pinata.cloud"]?.token === "hub-secret-9" && phoneSec["ipfs|https://gateway.pinata.cloud"]?.token === "phone-secret-1",
    "carry secrets stay per-device and never overwrite other devices");
  ok(phone.config.device === "light" && hub.config.device === "station", "device preset stays per-device");

  // ---- Device #6 joins LATE ----
  const tablet = await bootDevice(idM, { label: "Tablet", deviceId: "dtablet", preset: "desktop" });
  devs.push(tablet);
  links.push(linkDevices(tablet, hub), linkDevices(tablet, laptop));
  const lateConverged = await until(async () => {
    const r = await tablet.db.resolveJSON([...tablet.trust.activityHome(), "ways", "w-auto"]).catch(() => null);
    const a = await tablet.db.resolveJSON([...mat.path, ".r", idM.pubHex]).catch(() => null);
    const bc = await tablet.db.resolveJSON(bobCardPath).catch(() => null);
    return !!(r && a && bc);
  }, 4000);
  ok(lateConverged, "6th device joining late catches up full identity state");

  // ---- 3 devices go OFFLINE, make conflicting writes on same path + additive per-device writes, then rejoin ----
  const offlineSet = new Set([phone, consoleDev, tablet]);
  const keptLinks = [];
  for (const lk of links) {
    const involvesOff = [...offlineSet].some((d) => d.p2p.peers.has(lk.bAtA.sid) || d.p2p.peers.has(lk.aAtB.sid));
    if (involvesOff) lk.drop();
    else keptLinks.push(lk);
  }
  const conflictPath = [...phone.trust.profileHome(), "notes", "conflict.json"];
  const baseTs = Date.now() + 1000;
  // Write 3 conflicting values at distinct timestamps on the 3 offline devices (tablet is newest -> wins!)
  await phone.db.writeJSON(conflictPath, { winner: "phone" }, null, { claimTs: baseTs + 10 });
  await consoleDev.db.writeJSON(conflictPath, { winner: "console" }, null, { claimTs: baseTs + 20 });
  await tablet.db.writeJSON(conflictPath, { winner: "tablet" }, null, { claimTs: baseTs + 30 });
  // Additive per-device writes (Rule B: per device path, summed on read!)
  await phone.db.writeJSON([...phone.trust.activityHome(), "count", "dphone"], { n: 3 });
  await consoleDev.db.writeJSON([...consoleDev.trust.activityHome(), "count", "dconsole"], { n: 5 });
  await tablet.db.writeJSON([...tablet.trust.activityHome(), "count", "dtablet"], { n: 7 });

  // Rejoin all 3 offline devices to the mesh
  keptLinks.push(
    linkDevices(phone, hub), linkDevices(phone, laptop),
    linkDevices(consoleDev, hub), linkDevices(consoleDev, desktop),
    linkDevices(tablet, hub), linkDevices(tablet, laptop),
  );
  const rejoinOk = await until(async () => {
    if (devs.some((d) => d.port._needHashes.size > 0)) return false;
    const hashes = await Promise.all(devs.map((d) => stateHash(d, { skipLive: true })));
    return hashes.every((h) => h === hashes[0]);
  }, 15000);
  const finalHashes = await Promise.all(devs.map((d) => stateHash(d, { skipLive: true })));
  ok(rejoinOk && finalHashes.every((h) => h === finalHashes[0]), `all 6 devices converge to identical state hash after 3 offline conflicting writes (${finalHashes[0].slice(0, 12)}…)`);
  for (const d of devs) {
    const w = await d.db.resolveJSON(conflictPath);
    ok(w && w.winner === "tablet", `${d._deviceLabel} agrees newest signature wins (tablet)`);
    let sum = 0;
    for (const dev of await d.ledger.childrenOf([...d.trust.activityHome(), "count"])) {
      const c = await d.db.resolveJSON([...d.trust.activityHome(), "count", dev]);
      if (c && c.n) sum += c.n;
    }
    ok(sum === 15, `${d._deviceLabel} sums additive per-device paths = 15 (got ${sum})`);
  }

  // Settle initial activity & like snapshots across all 6 devices before measuring storm & idle traffic
  for (const d of devs) {
    await d.call("activity.now");
    if (LT.Like && LT.Like.flush) await LT.Like.flush(d);
  }
  await until(async () => {
    if (devs.some((d) => d.port._needHashes.size > 0)) return false;
    const hs = await Promise.all(devs.map((d) => stateHash(d)));
    return hs.every((h) => h === hs[0]);
  }, 5000);
  await sleep(350);

  // ---- Storm / loop test + idle traffic near zero + zero repeated bytes on 6 devices ----
  const resetLinkStats = () => {
    for (const lk of keptLinks) {
      lk.stats.frames = 0; lk.stats.bytes = 0; lk.stats.liveFrames = 0;
      lk.stats.claimFrames = 0; lk.stats.blobFrames = 0; lk.stats.hiFrames = 0;
      lk.stats.dupLiveSigs = 0; lk.stats._seen.clear();
    }
  };
  resetLinkStats();
  // Write W=12 claims across different devices simultaneously in the 6-device cyclic mesh (E=9 links, 2E=18 directed edges)
  const W = 12;
  const E = keptLinks.length;
  for (let i = 0; i < W; i++) {
    const d = devs[i % devs.length];
    await d.db.writeJSON([...d.trust.activityHome(), "sense", "storm-" + i], { i, by: d._deviceId });
  }
  const stormSettled = await until(async () => {
    if (devs.some((d) => d.port._needHashes.size > 0)) return false;
    const hs = await Promise.all(devs.map((d) => stateHash(d)));
    return hs.every((h) => h === hs[0]);
  }, 5000);
  await sleep(350);
  const stormFrames = keptLinks.reduce((s, lk) => s + lk.stats.frames, 0);
  const stormLive = keptLinks.reduce((s, lk) => s + lk.stats.liveFrames, 0);
  const stormClaims = keptLinks.reduce((s, lk) => s + lk.stats.claimFrames, 0);
  const stormBlobs = keptLinks.reduce((s, lk) => s + lk.stats.blobFrames, 0);
  const stormHi = keptLinks.reduce((s, lk) => s + lk.stats.hiFrames, 0);
  const stormDups = keptLinks.reduce((s, lk) => s + lk.stats.dupLiveSigs, 0);
  const stormBytes = keptLinks.reduce((s, lk) => s + lk.stats.bytes, 0);
  metrics.storm12Claims6Devs = { frames: stormFrames, live: stormLive, hi: stormHi, claims: stormClaims, blobs: stormBlobs, dups: stormDups, bytes: stormBytes };
  // Principled bound: each of W writes crosses each of 2E directed edges at most once (<= W*2E live frames, 0 dup sigs, 0 bulk claims/blobs), plus <= 2 mine.hi updates per directed edge.
  ok(stormSettled && stormLive <= W * 2 * E && stormDups === 0 && stormClaims === 0 && stormBlobs === 0 && stormFrames <= W * 2 * E + 4 * E,
    `6-device storm loop-free (W=${W}, E=${E}: live=${stormLive}<=${W * 2 * E}, hi=${stormHi}, dups=${stormDups}, bytes=${stormBytes})`);

  // Measure IDLE traffic over 2.2 seconds after delayed writers (like/mine.hi) are quiet
  for (const d of devs) if (LT.Like && LT.Like.flush) await LT.Like.flush(d);
  await until(async () => {
    if (devs.some((d) => d.port._needHashes.size > 0 || d.port._sessions.size > 0)) return false;
    const hs = await Promise.all(devs.map((d) => stateHash(d)));
    return hs.every((h) => h === hs[0]);
  }, 12000);
  await sleep(500);
  resetLinkStats();
  await sleep(2200);
  const idleFrames = keptLinks.reduce((s, lk) => s + lk.stats.frames, 0);
  const idleBytes = keptLinks.reduce((s, lk) => s + lk.stats.bytes, 0);
  metrics.idle2s = { frames: idleFrames, bytes: idleBytes };
  ok(idleFrames === 0 && idleBytes === 0, `idle traffic over 2.2s across 6 devices is zero (${idleFrames} frames, ${idleBytes} bytes)`);

  // Force a catch-up visit between converged devices -> ZERO claims and ZERO blobs re-sent!
  const outBefore = hub.port.stats.claimsOut;
  const blobBefore = hub.port.stats.blobsOut;
  const pPeer = [...phone.p2p.peers.values()].find((p) => p.pub === idM.pubHex && p.authed);
  phone.port._selfDue.set(pPeer.sid, 0);
  await phone.port._runVisit({ pub: idM.pubHex, sid: pPeer.sid }, null, 0);
  ok(hub.port.stats.claimsOut === outBefore && hub.port.stats.blobsOut === blobBefore,
    `converged catch-up visit sends 0 repeated claims and 0 repeated blobs (dClaims=${hub.port.stats.claimsOut - outBefore}, dBlobs=${hub.port.stats.blobsOut - blobBefore})`);

  // ============================================================================================
  // 3. Privacy proof: friend + wrong key with my traceid get ZERO private paths
  // ============================================================================================
  // (a) Friend Bob connects to Hub: must NEVER receive activity/<me>/*
  await bob.call("people.set", [idM.traceid, idM.pubHex, ["friend"]]);
  const bobLk = linkDevices(hub, bob);
  await bob.port._applyPeerPolicy(bobLk.aAtB, await hub.trust.policyFor(bob.id.pubHex, { dwellMs: 3000 }));
  await hub.port._applyPeerPolicy(bobLk.bAtA, await bob.trust.policyFor(hub.id.pubHex, { dwellMs: 3000 }));
  await bob.port._runVisit({ pub: hub.id.pubHex, sid: bobLk.aAtB.sid }, null, 0);
  await sleep(250);
  const bobGotPrivate =
    (await bob.ledger.at([...hub.trust.activityHome(), "notify", "n-sync"])).length > 0 ||
    (await bob.ledger.at([...hub.trust.activityHome(), "mi", "notes", "plan.txt"])).length > 0 ||
    (await bob.ledger.at([...hub.trust.activityHome(), "ways", "w-auto"])).length > 0 ||
    (await bob.ledger.at(livePath)).length > 0;
  ok(!bobGotPrivate, "tagged friend never receives private activity/{notify,mi,ways,sense,live}");
  bobLk.drop();

  // (b) Attacker with WRONG key presenting my exact traceid ("me@home")!
  const idEvil = await LT.deriveIdentity(["evil1", "evil2", "Evil3!"], idM.traceid);
  const evil = await bootDevice(idEvil, { label: "Evil", deviceId: "devil", stopPort: true });
  ok(evil.id.traceid === hub.id.traceid && evil.id.pubHex !== hub.id.pubHex, "attacker shares traceid with different key");

  // Case b1: Real P2P auth1/auth2 handshake where attacker claims my pub + my traceid without my key -> dropped!
  let evilDropped = false;
  const fakePeer = hub.p2p._peer("evil-impersonate");
  fakePeer.dc = { readyState: "open", send() {}, close() { evilDropped = true; } };
  const origDrop = hub.p2p._drop.bind(hub.p2p);
  hub.p2p._drop = (p) => { if (p === fakePeer) evilDropped = true; return origDrop(p); };
  await hub.p2p._onFrameIn(fakePeer, fakePeer._frame({ t: "auth1", pub: idM.pubHex, traceid: idM.traceid, nonce: "n1" }));
  const wrongSig = U.hex(await evil.id.sign(U.utf8("lt-auth:" + fakePeer._nonce)));
  await hub.p2p._onFrameIn(fakePeer, fakePeer._frame({ t: "auth2", sig: wrongSig }));
  hub.p2p._drop = origDrop;
  ok(evilDropped && !fakePeer.authed, "impersonator claiming my pub+traceid with wrong key fails auth2 and is dropped");

  // Case b2: Attacker authenticates honestly with attackerPub while presenting my traceid -> gets NOTHING!
  const evilLk = linkDevices(hub, evil);
  evilLk.stats.frames = 0;
  await evil.port._runVisit({ pub: hub.id.pubHex, sid: evilLk.aAtB.sid }, null, 0);
  await sleep(250);
  const evilGotAnyPrivate =
    (await evil.ledger.at([...hub.trust.activityHome(), "notify", "n-sync"])).length > 0 ||
    (await evil.ledger.at([...hub.trust.activityHome(), "mi", "notes", "plan.txt"])).length > 0 ||
    (await evil.ledger.at([...hub.trust.activityHome(), "ways", "w-auto"])).length > 0 ||
    (await evil.ledger.at(livePath)).length > 0 ||
    (await evil.ledger.at(conflictPath)).length > 0;
  const evilPol = await hub.trust.policyFor(evil.id.pubHex, { dwellMs: 3000 });
  ok(!evilGotAnyPrivate && evilPol.paths.length === 0, "wrong key presenting my traceid gets zero policy paths and zero private claims");
  evilLk.drop();
  await stopAll([evil, bob]);

  // ============================================================================================
  // 4. Service `mine`: devices(), add(), take(), matter attribution, cut(), move(), on('mine')
  // ============================================================================================
  const allBehindZero = await until(async () => {
    const list = await hub.call("mine.devices");
    return list.length === 6 && list.filter((d) => !d.here).every((d) => d.online === true && d.behind === 0);
  }, 3000);
  const devList = await hub.call("mine.devices");
  ok(devList.length === 6 && devList.filter((d) => d.kind === "self").length === 6, `mine.devices() lists all 6 self devices (got ${devList.length})`);
  const hereRow = devList.find((d) => d.here);
  ok(hereRow && hereRow.id === "dhub" && hereRow.online === true && hereRow.behind === 0 && hereRow.holds.claims > 0 && hereRow.holds.bytes > 0,
    "mine.devices() reports here, online, behind=0, holds:{claims,bytes}");
  ok(allBehindZero, "all converged online own devices report online=true and behind=0");

  // mine.move({to, open:{path, target}}) + mine.on event 'mine'
  const movedOnPhone = [];
  const movedOnConsole = [];
  const offP = phone._svc.get("mine").on((ev) => { if (ev.t === "move") movedOnPhone.push(ev); });
  const offC = consoleDev._svc.get("mine").on((ev) => { if (ev.t === "move") movedOnConsole.push(ev); });
  await laptop.call("mine.move", { to: "dphone", open: { path: ["hub", "worldtalk"], target: { thread: bob.id.pubHex } } });
  ok(await until(() => movedOnPhone.length === 1, 2000), "mine.move delivered to target device via mine.on event 'mine'");
  ok(movedOnPhone[0].from === "dlaptop" && movedOnPhone[0].open.path.join("/") === "hub/worldtalk" && movedOnPhone[0].open.target.thread === bob.id.pubHex,
    "mine.move carries from + open:{path,target}");
  await sleep(250);
  ok(movedOnConsole.length === 0, "mine.move does not fire on non-target device");
  offP(); offC();

  // mine.add -> one-time code/QR -> mine.take on Car (own separate key!)
  const idCar = await LT.deriveIdentity(["car1", "car2", "Car3!"], "car@garage");
  const car = await bootDevice(idCar, { label: "Car", deviceId: "dcar", preset: "light" });
  const idCar2 = await LT.deriveIdentity(["car2a", "car2b", "Car2!"], "car2@garage");
  const car2 = await bootDevice(idCar2, { label: "Car2", deviceId: "dcar2", stopPort: true });

  const carScope = "topic/car";
  const carMat = await hub.call("matter.raise", { at: ["topic", "car"], kind: "car.charge", text: "Start charging now?", acts: [{ id: "start", label: "Start" }, { id: "wait", label: "Wait" }] });
  const secretOutside = await hub.db.writeJSON([...hub.trust.activityHome(), "sense", "private-diary"], { secret: "only-me" });

  // mine.add must refuse missing/empty on or can (never silently mean '*')
  let errNoOn = "", errNoCan = "";
  try { await hub.call("mine.add", { label: "Bad1", can: ["read"] }); } catch (e) { errNoOn = String(e.message || e); }
  try { await hub.call("mine.add", { label: "Bad2", on: [carScope] }); } catch (e) { errNoCan = String(e.message || e); }
  ok(/on/.test(errNoOn) && /can/.test(errNoCan), "mine.add refuses missing on or can");

  const added = await hub.call("mine.add", {
    label: "Family Car",
    on: [carScope],
    can: ["read", "answer", "write"],
    until: Date.now() + 3600000,
  });
  ok(added.code.startsWith("eus-mine:") && typeof added.qr === "string" && added.qr.includes("<svg"),
    "mine.add returns one-time eus-mine: code and QR SVG");

  const carLk = linkDevices(hub, car);
  const taken = await car.call("mine.take", added.code);
  ok(taken.ok && taken.owner === idM.pubHex && taken.label === "Family Car", "car redeemed one-time code via mine.take");

  // One-time code replay must fail!
  const car2Lk = linkDevices(hub, car2);
  let replayErr = "";
  try { await car2.call("mine.take", added.code); } catch (e) { replayErr = String(e.message || e); }
  ok(/already used/.test(replayErr), `one-time code cannot be reused (${replayErr})`);
  car2Lk.drop();
  await stopAll([car2]);

  // Car sees my things within grant (topic/car) and NEVER sees things outside grant (activity/<me>/...)
  ok(await until(async () => !!(await car.db.resolveJSON(carMat.path).catch(() => null)), 3000),
    "car receives granted matter under topic/car");
  ok(!(await car.db.resolveJSON([...hub.trust.activityHome(), "sense", "private-diary"]).catch(() => null)),
    "car does not receive private paths outside grant");

  // Car appears in mine.devices() on Hub AND synced to Phone!
  ok(await until(async () => (await phone.call("mine.devices")).some((d) => d.kind === "thing" && d.id === idCar.pubHex && d.label === "Family Car"), 3000),
    "granted thing appears in mine.devices() across own devices");

  // Car answers the matter -> attributable to ME + CAR!
  const carAns = await car.call("mine.answer", { path: carMat.path, act: "start", note: "plugged in" });
  ok(carAns.ok && carAns.for === idM.pubHex && carAns.by === idCar.pubHex, "car signed matter answer with owner grant");
  // Wait for answer to sync back to Hub and Phone; matter.answers() must return verified {for, by, label}!
  ok(await until(async () => {
    const a = await phone.call("mine.attribution", { path: carMat.path, pub: idCar.pubHex });
    return !!(a && a.ok && a.kind === "thing" && a.for === idM.pubHex && a.by === idCar.pubHex && a.act === "start");
  }, 3000), "thing matter answer syncs to own devices and cryptographically attributes to me + that thing");
  const maActive = await phone.call("matter.answers", { path: carMat.path });
  const maCar = maActive.find((x) => x.pub === idCar.pubHex);
  ok(maCar && maCar.for === idM.pubHex && maCar.by === idCar.pubHex && maCar.label === "Family Car",
    "matter.answers() returns verified {for, by, label} for active thing");

  // ---- mine.cut({id}): revokes Car at once! ----
  // Confirm what Car held BEFORE revocation
  const heldBeforeCut = await car.db.resolveJSON(carMat.path);
  ok(!!heldBeforeCut, "car holds previously synced matter locally before cut");

  await hub.call("mine.cut", { id: idCar.pubHex });
  await sleep(300);

  // 1) Car can NO LONGER read NEW things written after cut
  const postCutPath = ["topic", "car", "after-cut-note"];
  await hub.db.writeJSON(postCutPath, { text: "secret after cut" });
  await car.port._runVisit({ pub: hub.id.pubHex, sid: carLk.aAtB.sid }, null, 0);
  await sleep(300);
  ok(!(await car.ledger.at(postCutPath)).length, "revoked thing cannot read new things written after cut");

  // 2) Car can NO LONGER write/sync new things to me, and attribution of its grant fails as revoked!
  const carMat2 = await hub.call("matter.raise", { at: ["topic", "car"], kind: "car.door", text: "Unlock trunk?", acts: [{ id: "open", label: "Open" }] });
  let carLocalRefused = false;
  try { await car.call("mine.answer", { path: carMat2.path, act: "open" }); } catch { carLocalRefused = true; }
  ok(carLocalRefused, "revoked thing refused locally by mine.answer");
  // Even if Car maliciously crafts a raw answer claim with the old token and tries to push it:
  const roguePath = [...carMat2.path, ".r", idCar.pubHex];
  const rogueClaim = await car.db.writeJSON(roguePath, { act: "open", ts: Date.now(), for: idM.pubHex, by: idCar.pubHex }, { key: taken.token, for: idM.pubHex, by: idCar.pubHex, label: "Family Car" });
  // Port refuses to accept claims from revoked thing
  await hub.port._runVisit({ pub: car.id.pubHex, sid: carLk.bAtA.sid }, null, 0);
  await sleep(250);
  ok(!(await hub.ledger.at(roguePath)).length, "revoked thing cannot write new claims into owner ledger via Port");
  // Even if someone manually copies that rogue claim to Hub, offline attribution STILL rejects it as revoked!
  await hub.blobs.put(await car.blobs.get(rogueClaim.hash));
  await hub.blobs.put(await car.blobs.get(rogueClaim.meta));
  await hub.ledger.merge(rogueClaim);
  const rogueAttr = await hub.call("mine.attribution", { path: carMat2.path, pub: idCar.pubHex });
  ok(rogueAttr && !rogueAttr.ok && /revoked/.test(rogueAttr.why || ""), `revoked thing attribution rejected even offline (${rogueAttr && rogueAttr.why})`);
  const maRevoked = await hub.call("matter.answers", { path: carMat2.path });
  ok(!maRevoked.some((x) => x.pub === idCar.pubHex && x.for === idM.pubHex), "matter.answers() never attributes revoked thing to me");

  // Standing way per-device cap (Rule B): cap n=3/day shared across two own devices never becomes 6!
  const wayCapId = "w-cap-shared";
  await hub.call("matter.way", { save: { id: wayCapId, match: { at: ["topic", "captest"], kind: "cap.ping" }, then: { act: "ok" }, cap: { n: 3, per: "day" } } });
  await laptop.call("matter.way", { save: { id: wayCapId, match: { at: ["topic", "captest"], kind: "cap.ping" }, then: { act: "ok" }, cap: { n: 3, per: "day" } } });
  // Raise 2 matters on hub -> hub's way answers 2 and writes activity/<me>/ways-cap/<id>/dhub
  const capMs = [];
  for (let i = 0; i < 4; i++) {
    capMs.push(await hub.call("matter.raise", { at: ["topic", "captest"], kind: "cap.ping", text: "ping " + i, acts: [{ id: "ok", label: "OK" }] }));
  }
  // Apply on hub for first 2, sync ways-cap to laptop, then check laptop sees remaining cap <= 1 (total <= 3 across both!)
  await hub.call("matter.way", { save: { id: wayCapId, match: { at: ["topic", "captest"], kind: "cap.ping" }, then: { act: "ok" }, cap: { n: 2, per: "day" } } });
  ok(await until(async () => {
    const d = await laptop.db.resolveJSON([...laptop.trust.activityHome(), "ways-cap", wayCapId, "dhub"]).catch(() => null);
    return !!(d && Array.isArray(d.ts) && d.ts.length === 2);
  }, 3000), "per-device way cap count syncs to other own device");
  const tryLaptop = await laptop.call("matter.way", { try: { id: wayCapId, match: { at: ["topic", "captest"], kind: "cap.ping" }, then: { act: "ok" }, cap: { n: 3, per: "day" } } });
  ok(tryLaptop && tryLaptop.now.n <= 1, `second device sums per-device cap across devices (remaining=${tryLaptop && tryLaptop.now.n} <= 1 for cap 3 after 2 used on hub)`);

  // 3) What revoked thing may still hold: already-downloaded local copy of pre-cut matter stays on Car's disk
  ok(!!(await car.db.resolveJSON(carMat.path, { pub: idM.pubHex })), "revoked thing still retains only what it downloaded before revocation");
  carLk.drop();
  await stopAll([car]);

  // ============================================================================================
  // 5. Restart test: reboot Phone, verify deviceId, carry secret, and catch-up of writes made while down
  // ============================================================================================
  const phoneDevIdBefore = (await phone.call("activity.device")).id;
  for (const lk of keptLinks) {
    if (phone.p2p.peers.has(lk.bAtA.sid) || phone.p2p.peers.has(lk.aAtB.sid)) lk.drop();
  }
  const whileDownPath = [...hub.trust.activityHome(), "sense", "while-phone-restarted"];
  await hub.db.writeJSON(whileDownPath, { msg: "welcome back" });
  const phone2 = await restartDevice(phone);
  ok((await phone2.call("activity.device")).id === phoneDevIdBefore, "restarted device keeps stable deviceId");
  ok((await phone2._readLaneSecrets())["ipfs|https://gateway.pinata.cloud"]?.token === "phone-secret-1", "restarted device keeps carry secret");
  const lkRe = linkDevices(phone2, hub);
  const backAt = Date.now();
  ok(await until(async () => ((await phone2.db.resolveJSON(whileDownPath).catch(() => null)) || {}).msg === "welcome back", 15000),
    `restarted device catches up writes made while offline (${Date.now() - backAt} ms)`);
  lkRe.drop();
  await stopAll([phone2, laptop, consoleDev, hub, desktop, tablet]);

  // ============================================================================================
  // 6. Scale test: First full sign-in of an identity with 100,000 claims usable < 5 s
  //    (newest and small first, with progress)
  // ============================================================================================
  const idBig = await LT.deriveIdentity(["scale1", "scale2", "Scale3!"], "scale@home");
  const srcNode = await bootDevice(idBig, { label: "Archive", deviceId: "darch", preset: "station" });

  // Build 100,000 real Ed25519-signed claims using WebCrypto PKCS8 for fast test-fixture generation;
  // incoming verification on the new device runs 100% through real Ledger.mergeBatch -> Identity.verify!
  const PKCS8_HDR = new Uint8Array([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);
  const sk = await crypto.subtle.importKey("pkcs8", U.concat(PKCS8_HDR, idBig.seed), "Ed25519", false, ["sign"]);
  const dummyHash = await srcNode.blobs.put(U.utf8('{"t":"old"}'));
  const newestHash = await srcNode.blobs.put(U.utf8('{"t":"newest"}'));
  const N_CLAIMS = 100000;
  const tGen0 = Date.now();
  const baseT = Date.now() - 200000;
  const entries = [];
  const pub = idBig.pubHex;
  const MARK = "\u0001";
  const SIGN_CHUNK = 500;
  for (let i = 0; i < N_CLAIMS; i += SIGN_CHUNK) {
    const end = Math.min(N_CLAIMS, i + SIGN_CHUNK);
    const batch = [];
    for (let j = i; j < end; j++) {
      const path = "topic\nlog\np" + String(j).padStart(6, "0");
      const ts = baseT + j;
      const hash = j === N_CLAIMS - 1 ? newestHash : dummyHash;
      const body = U.utf8(U.canon({ path, hash, meta: "", ts, pub }));
      batch.push({ path, hash, ts, body });
    }
    const sigs = await Promise.all(batch.map((x) => crypto.subtle.sign("Ed25519", sk, x.body)));
    for (let k = 0; k < batch.length; k++) {
      const x = batch[k];
      entries.push([x.path + "\n" + MARK + pub, { hash: x.hash, meta: "", ts: x.ts, sig: U.hex(new Uint8Array(sigs[k])) }]);
    }
  }
  await srcNode.ledger.tree.setMany(entries);
  srcNode.ledger._indexed = false; // re-index once cleanly
  await srcNode.ledger.ensureIndex();
  // Also add a small core fact in activity/
  const coreFactPath = [...srcNode.trust.activityHome(), "sense", "pinned"];
  await srcNode.db.writeJSON(coreFactPath, { pinned: true });
  metrics.gen100kMs = Date.now() - tGen0;
  const srcStats = await srcNode.ledger.stats();
  ok(srcStats.claims >= 100000, `source archive holds ${srcStats.claims} signed claims`);

  // Boot fresh empty device & sign in!
  const newPhone = await bootDevice(idBig, { label: "NewPhone", deviceId: "dnew", preset: "light" });
  const progEvents = [];
  let usableMs = -1;
  let firstTopicBatchTs = [];
  const tSignIn0 = Date.now();
  newPhone._svc.get("mine").on((ev) => {
    if (ev.t === "progress") {
      progEvents.push(ev);
      if (ev.usable && usableMs < 0) usableMs = Date.now() - tSignIn0;
    }
  });
  const origIngest = newPhone.port._ingestPipeClaims.bind(newPhone.port);
  newPhone.port._ingestPipeClaims = async (peer, claims, o) => {
    if (!firstTopicBatchTs.length && claims && claims.length) {
      const tcs = claims.filter((c) => c.path.startsWith("topic\nlog\n"));
      if (tcs.length) firstTopicBatchTs = tcs.map((c) => c.ts);
    }
    return origIngest(peer, claims, o);
  };

  const scaleLk = linkDevices(newPhone, srcNode);
  const becameUsable = await until(() => usableMs >= 0, 5000);
  const fullDone = await until(async () => (await newPhone.ledger.stats()).claims >= 100000 && !!(await newPhone.db.resolveJSON(coreFactPath).catch(() => null)), 30000);
  const total100kMs = Date.now() - tSignIn0;
  metrics.scale100k = { usableMs, total100kMs, progressEvents: progEvents.length, claims: (await newPhone.ledger.stats()).claims };

  ok(becameUsable && usableMs < 5000, `100k-claim first sign-in usable in ${usableMs} ms (< 5000 ms) with ${progEvents.length} progress updates`);
  ok(firstTopicBatchTs.length > 0 && firstTopicBatchTs[0] >= baseT + N_CLAIMS - 1000 && firstTopicBatchTs[0] >= firstTopicBatchTs[firstTopicBatchTs.length - 1],
    `newest claims arrive first (first topic ts=${firstTopicBatchTs[0]}, newest=${baseT + N_CLAIMS - 1})`);
  ok(fullDone && !!(await newPhone.db.resolveJSON(coreFactPath).catch(() => null)),
    `all ${(await newPhone.ledger.stats()).claims} claims + core facts verified & synced in ${total100kMs} ms`);
  // Verify large/old topic claims did NOT auto-fetch 100k blobs (topic is L on selfMesh!)
  ok(!(await newPhone.blobs.has(dummyHash)), "topic catalog (L) does not auto-fetch old bodies on light device");

  scaleLk.drop();
  await stopAll([newPhone, srcNode]);

  console.log("METRICS:", JSON.stringify(metrics));
  console.log(`mine: ${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
