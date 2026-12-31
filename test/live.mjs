// node test/live.mjs — a new claim is announced to connected peers at once.
// Law frequency stays the catch-up clock; this file never waits on it.
import { readFileSync } from "fs";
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
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/pace.js", "net/live.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT, LineTree } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const until = async (fn, ms = 2000) => {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) return false; await U.sleep(20); }
  return true;
};

async function mkNode(answers, tid) {
  const id = await LT.deriveIdentity(answers, tid);
  const ledger = new LT.Ledger(await LineTree.open({ backend: "memory" }));
  const blobs = new LT.BlobStore(await LineTree.open({ backend: "memory" }));
  const trust = new LT.Trust(ledger, blobs, id);
  const db = new LT.PathDB(ledger, blobs, trust, id);
  const bus = { h: new Map() };
  bus.on = (prefix, fn) => {
    let set = bus.h.get(prefix);
    if (!set) { set = new Set(); bus.h.set(prefix, set); }
    set.add(fn);
    return () => set.delete(fn);
  };
  bus.dispatch = (peer, header, payload) => {
    const set = bus.h.get(String(header.t || "").split(".")[0]);
    if (set) for (const fn of set) fn(peer, header, payload);
  };
  const byPub = new Map();
  const k = {
    id, ledger, blobs, trust, db, frames: bus,
    config: { dwellMs: 3000, portThreads: 1, portSendThreads: 1, freqGraceMs: 5000, live: 240 },
    p2p: {
      byPub,
      _denyDirect: new Set(),
      listPresence() { return [...byPub.values()].map((p) => ({ sid: p.sid, pub: p.pub, traceid: p.traceid })); },
      reachOf(pub) { return byPub.get(pub)?.authed ? "nat" : "offline"; },
    },
  };
  k.local = await LT.Local.open("lt-local-" + id.pubHex.slice(0, 12));
  k.port = new LT.Port(k);
  return k;
}

function link(a, b) {
  const sent = [];
  const toB = {
    sid: "b", pub: b.id.pubHex, traceid: b.id.traceid, authed: true,
    send(h, p) { sent.push(h); setTimeout(() => b.frames.dispatch(toA, h, p), 0); return true; },
  };
  const toA = {
    sid: "a", pub: a.id.pubHex, traceid: a.id.traceid, authed: true,
    send(h, p) { setTimeout(() => a.frames.dispatch(toB, h, p), 0); return true; },
  };
  a.p2p.byPub.set(b.id.pubHex, toB);
  b.p2p.byPub.set(a.id.pubHex, toA);
  return { toA, toB, sent };
}

async function covenant(a, b, laws) {
  await a.trust.tagUser("friend", b.id.pubHex, { traceid: b.id.traceid });
  await b.trust.tagUser("friend", a.id.pubHex, { traceid: a.id.traceid });
  for (const [path, law] of laws) {
    await a.trust.setPathTags(path, [law]);
    await b.trust.setPathTags(path, [law]);
  }
  const ap = await a.trust.policyFor(b.id.pubHex, { dwellMs: 3000 });
  const bp = await b.trust.policyFor(a.id.pubHex, { dwellMs: 3000 });
  ap.live = a.port.live.advertise();
  bp.live = b.port.live.advertise();
  await a.port._applyPeerPolicy({ pub: b.id.pubHex }, bp);
  await b.port._applyPeerPolicy({ pub: a.id.pubHex }, ap);
  const far = Date.now() + 1e12;
  for (const j of a.port._jobs.values()) j.nextDue = far;
  for (const j of b.port._jobs.values()) j.nextDue = far;
}

async function hasClaim(k, path, hash) {
  const rows = await k.ledger.at(path);
  return rows.some((c) => !hash || c.hash === hash);
}

async function main() {
  ok(!!LT.Live, "live module loaded");

  {
    const A = await mkNode(["la", "la", "la"], "la@x");
    const B = await mkNode(["lb", "lb", "lb"], "lb@x");
    link(A, B);
    await covenant(A, B, [[["topic"], "E:3600:L:O:friend"]]);
    const claim = await A.db.writeText(["topic", "p1"], "hello topic");
    ok(await until(() => hasClaim(B, ["topic", "p1"], claim.hash)), "topic claim arrives without a port round");
    ok(B.port._sessions.size === 0, "announce does not open a session");
    ok([...B.port._jobs.values()].some((j) => j.path === "topic" && j.freq === 3600),
      "law freq stays the catch-up clock");
    ok(B.port.stats.liveIn >= 1 && A.port.stats.liveOut >= 1, "liveIn / liveOut");
  }

  {
    const A = await mkNode(["na", "na", "na"], "na@x");
    const B = await mkNode(["nb", "nb", "nb"], "nb@x");
    link(A, B);
    await covenant(A, B, [[["topic"], "E:3600:L:O:friend"]]);
    const before = A.port.stats.liveOut;
    await A.db.writeText(["secret", "nope"], "hidden");
    await U.sleep(400);
    ok(!(await hasClaim(B, ["secret", "nope"])), "path outside the covenant is not announced");
    ok(A.port.stats.liveOut === before, "no live frame for an uncovered path");
  }

  {
    const A = await mkNode(["za", "za", "za"], "za@x");
    const B = await mkNode(["zb", "zb", "zb"], "zb@x");
    B.config.live = 0;
    link(A, B);
    await covenant(A, B, [[["topic"], "E:0:L:O:friend"]]);
    const claim = await A.db.writeText(["topic", "later"], "on the round");
    await U.sleep(400);
    ok(!(await hasClaim(B, ["topic", "later"])), "live 0 receives nothing early");
    ok(A.port.stats.liveSkipped >= 1, "sender skips a peer that advertises 0");
    ok(B.port.stats.liveIn === 0, "receiver liveIn stays 0");
    for (const j of B.port._jobs.values()) if (j.peer === A.id.pubHex) j.nextDue = 0;
    await B.port._runVisit({ pub: A.id.pubHex, sid: "a" }, null, 0);
    ok(await until(() => hasClaim(B, ["topic", "later"], claim.hash), 4000), "port round still delivers");
  }

  {
    const A = await mkNode(["ba", "ba", "ba"], "ba@x");
    const B = await mkNode(["bb", "bb", "bb"], "bb@x");
    A.config.live = 2;
    B.config.live = 2;
    link(A, B);
    await covenant(A, B, [[["topic"], "E:3600:L:O:friend"]]);
    for (let i = 0; i < 6; i++) await A.db.writeText(["topic", "m" + i], "m" + i);
    ok(await until(() => A.port.stats.liveOut >= 2 && A.port.stats.liveSkipped >= 4), "budget sends 2 and skips the rest");
    ok(await until(async () => (await B.ledger.childrenOf(["topic"])).length === 2), "receiver keeps the budgeted claims");
  }

  {
    const A = await mkNode(["fa", "fa", "fa"], "fa@x");
    const B = await mkNode(["fb", "fb", "fb"], "fb@x");
    A.config.live = 2;
    B.config.live = 2;
    const wires = link(A, B);
    await covenant(A, B, [[["topic"], "E:3600:L:O:friend"]]);
    A.config.live = 0;
    const claims = [];
    for (let i = 0; i < 25; i++) claims.push(await A.db.writeText(["topic", "f" + i], "f" + i));
    const before = (B.port._blacklist.get(A.id.pubHex) || {}).strikes || 0;
    await B.port._onFrame(wires.toA, { t: "port.live", claims, hop: 0 });
    ok(((B.port._blacklist.get(A.id.pubHex) || {}).strikes || 0) > before, "flood over 10× strikes");
    ok((await B.ledger.childrenOf(["topic"])).length === 4, "2× tolerance keeps 4");
    ok(B.port.stats.liveDropped >= 21, "overflow is dropped");
  }

  {
    const A = await mkNode(["sa", "sa", "sa"], "sa@x");
    const B = await mkNode(["sb", "sb", "sb"], "sb@x");
    link(A, B);
    await covenant(A, B, [
      [["fast"], "E:3600:D:O:friend"],
      [["hub"], "E:3600:L:O:friend"],
    ]);
    const small = await A.db.writeText(["fast", "note"], "tiny");
    ok(await until(() => B.blobs.has(small.hash)), "small body is stored inline");
    const big = new Uint8Array(20 * 1024 + 8);
    big[0] = 7;
    big[big.length - 1] = 9;
    const large = await A.db.write(["hub", "pkg.bin"], big);
    ok(await until(() => hasClaim(B, ["hub", "pkg.bin"], large.hash)), "large claim arrives");
    ok(!(await B.blobs.has(large.hash)), "large body is not pushed");
    for (const j of B.port._jobs.values()) if (j.peer === A.id.pubHex && j.path === "hub") j.nextDue = 0;
    await B.port.need(["hub", "pkg.bin"]);
    await B.port._runVisit({ pub: A.id.pubHex, sid: "a" }, null, 0);
    ok(await B.blobs.has(large.hash), "need fetches the large body from the holder");
    ok(U.hex(await U.sha256(await B.blobs.get(large.hash))) === large.hash, "fetched bytes match the claim");
  }

  {
    const A = await mkNode(["ra", "ra", "ra"], "ra@x");
    const B = await mkNode(["rb", "rb", "rb"], "rb@x");
    const C = await mkNode(["rc", "rc", "rc"], "rc@x");
    link(A, B);
    const bc = link(B, C);
    await covenant(A, B, [[["topic"], "E:3600:L:O:friend"]]);
    await covenant(B, C, [[["topic"], "E:3600:L:O:friend"]]);
    ok(!A.p2p.byPub.has(C.id.pubHex), "A is not dialed to C");
    const claim = await A.db.writeText(["topic", "relay"], "hop");
    ok(await until(() => hasClaim(C, ["topic", "relay"], claim.hash)), "relay reaches the third node");
    ok(bc.sent.some((h) => h.t === "port.live" && h.hop === 1), "relay frame hop is 1");
    const n = B.port.stats.relayed;
    B.port.live.noteMerged(claim, 0, A.id.pubHex);
    await U.sleep(400);
    ok(B.port.stats.relayed === n, "seen sig is not relayed twice");
    ok((await C.ledger.at(["topic", "relay"])).length === 1, "one copy on the third node");
  }

  {
    const idA = await LT.deriveIdentity(["ga", "ga", "ga"], "ga@x");
    const idB = await LT.deriveIdentity(["gb", "gb", "gb"], "gb@x");
    const A = await LT.Kernel.boot(idA);
    const B = await LT.Kernel.boot(idB);
    A.port.stop();
    B.port.stop();
    try { A.p2p.signal.close(); } catch {}
    try { B.p2p.signal.close(); } catch {}
    clearInterval(A._gcTimer);
    clearInterval(B._gcTimer);
    link(A, B);
    await A.trust.tagUser("friend", B.id.pubHex, { traceid: B.id.traceid });
    await B.trust.tagUser("friend", A.id.pubHex, { traceid: A.id.traceid });
    const ap = await A.trust.policyFor(B.id.pubHex, A.port._pipe());
    const bp = await B.trust.policyFor(A.id.pubHex, B.port._pipe());
    ap.live = A.port.live.advertise();
    bp.live = B.port.live.advertise();
    await A.port._applyPeerPolicy({ pub: B.id.pubHex }, bp);
    await B.port._applyPeerPolicy({ pub: A.id.pubHex }, ap);
    const path = ["profile", A.id.traceid, A.id.pubHex, "to", B.id.traceid, B.id.pubHex];
    const t0 = Date.now();
    const r = await A.post(path, "ping", { pub: B.id.pubHex, tid: B.id.traceid });
    ok(r.delivered === true, "post.msg still delivers");
    ok(await until(() => hasClaim(B, [...path, r.msgId]), 500), "chat claim is visible at once");
    ok(Date.now() - t0 < 500, "chat stayed under 500ms");
    const msg = await B.db.resolveJSON([...path, r.msgId]).catch(() => null);
    ok(msg && msg.text === "ping", "chat body is the posted text");
    ok(await until(() => A.port.stats.liveOut >= 1, 4000), "announce also leaves for the connected peer");
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
