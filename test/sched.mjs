// node test/sched.mjs — download scheduler: class order, preemption, aging, quota, stall resistance
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
for (const f of ["sys/seed.js", "linetree.js", "sys/paths.js", "core/util.js", "core/ed25519.js", "core/identity.js",
    "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "net/greet.js", "net/p2p.js", "net/port.js"])
  (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT, LineTree } = globalThis;
const { U, Sched } = LT;
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : (fail++, console.error("FAIL:", name)); };
const hx = (n) => n.toString(16).padStart(64, "0");
const CHUNK = 16 * 1024;

/** Bare scheduler on a fake clock: hub/inst/** is installed (1), other hub (2), the rest dynamic (0). */
function bench(o = {}) {
  let t = 1e9;
  const need = new Map();
  const cls = (p) => (!p.startsWith("hub/") ? 0 : p.startsWith("hub/inst/") ? 1 : 2);
  const S = new Sched({
    has: (h) => need.has(h),
    classOf: (h, path) => cls(path || need.get(h) || ""),
    rank: (h) => (o.rank ? o.rank(h) : 0),
    laneOf: (h) => (need.get(h) || "").split("/").slice(0, 2).join("/"),
    quota: () => (o.quota == null ? Infinity : o.quota),
    now: () => t,
  });
  return { S, need, tick: (ms) => { t += ms; }, add: (h, path) => need.set(h, path) };
}

class Frames {
  constructor() { this.h = new Map(); }
  on(prefix, fn) {
    let set = this.h.get(prefix);
    if (!set) { set = new Set(); this.h.set(prefix, set); }
    set.add(fn);
    return () => set.delete(fn);
  }
  dispatch(peer, header, payload) {
    const set = this.h.get(String(header.t || "").split(".")[0]);
    if (set) for (const fn of set) fn(peer, header, payload);
  }
}

async function mkNode(seed, opts = {}) {
  const id = await LT.deriveIdentity([seed, seed, seed], seed + "@x");
  const ledger = new LT.Ledger(await LineTree.open({ backend: "memory" }), { rateLimit: { windowMs: 2000, max: 500 } });
  const blobs = new LT.BlobStore(await LineTree.open({ backend: "memory", memoryCap: opts.memoryCap || 512 * 1024 * 1024 }));
  const trust = new LT.Trust(ledger, blobs, id);
  const db = new LT.PathDB(ledger, blobs, trust, id);
  const byPub = new Map();
  const k = {
    id, ledger, blobs, trust, db, frames: new Frames(),
    config: Object.assign({ dwellMs: 4000, portThreads: 1, portSendThreads: "auto", freqGraceMs: 5000, needParallel: 1 }, opts.config),
    p2p: {
      byPub, _denyDirect: new Set(),
      listPresence() { return [...byPub.values()].map((p) => ({ sid: p.sid, pub: p.pub, traceid: p.traceid })); },
      reachOf(pub) { return byPub.get(pub)?.authed ? "nat" : "offline"; },
    },
  };
  k.local = await LT.Local.open("lt-local-sched-" + id.pubHex.slice(0, 12));
  k.port = new LT.Port(k);
  return k;
}

function link(a, b, tap = {}) {
  const peerB = {
    sid: "b", pub: b.id.pubHex, traceid: b.id.traceid, authed: true,
    send(header, payload) { if (tap.aOut) tap.aOut(header); setTimeout(() => b.frames.dispatch(peerA, header, payload), 0); return true; },
  };
  const peerA = {
    sid: "a", pub: a.id.pubHex, traceid: a.id.traceid, authed: true,
    send(header, payload) { if (tap.bOut) tap.bOut(header); setTimeout(() => a.frames.dispatch(peerB, header, payload), 0); return true; },
  };
  if (tap.slowMs) peerA.sendAsync = async (header, payload) => { await U.sleep(tap.slowMs); return peerA.send(header, payload); };
  a.p2p.byPub.set(b.id.pubHex, peerB);
  b.p2p.byPub.set(a.id.pubHex, peerA);
  return { peerA, peerB };
}

async function friends(a, b, paths) {
  await a.trust.tagUser("friend", b.id.pubHex, { traceid: b.id.traceid });
  await b.trust.tagUser("friend", a.id.pubHex, { traceid: a.id.traceid });
  for (const p of paths) {
    await a.trust.setPathTags([p], ["E:0:L:O:friend"]);
    await b.trust.setPathTags([p], ["E:0:L:O:friend"]);
  }
}

async function until(fn, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await U.sleep(20); }
  return false;
}

async function main() {
  // ---- class ordering ----------------------------------------------------------------------
  {
    const { S, add } = bench();
    add(hx(1), "hub/other/x");
    add(hx(2), "hub/inst/app");
    add(hx(3), "contact/me/chat");
    add(hx(4), "hub/inst/app/.pkg/a");
    const all = () => [hx(1), hx(2), hx(3), hx(4)];
    const o = S.order(all());
    ok(o[0] === hx(3) && o.slice(1).every((h) => h !== hx(1)), "dynamic first, prefetch held back while 0/1 are ready");
    ok(o.indexOf(hx(2)) > 0 && o.indexOf(hx(4)) > 0, "installed app code and .pkg payload ride class 1");
    S.fail(hx(2), "store"); S.fail(hx(3), "store"); S.fail(hx(4), "store");
    ok(S.order(all()).join() === hx(1), "prefetch runs once 0/1 have nothing ready");
    const { S: S2, add: add2 } = bench();
    add2(hx(1), "hub/other/x"); add2(hx(3), "contact/me/chat");
    S2.start([hx(3)], "peerQ");
    ok(!S2.order([hx(1), hx(3)], { peer: "peerP", accept: (h) => h === hx(1) }).length,
      "prefetch waits while 0/1 work is in flight elsewhere");
    S2.settle([hx(3)], "peerQ", 0, true);
    ok(S2.order([hx(1), hx(3)], { peer: "peerQ" })[0] === hx(3), "settled work is ready again");
    S2.full();
    S2.fail(hx(3), "full");
    ok(!S2.order([hx(1), hx(3)]).length, "device full: prefetch stops");
    const { S: S3, add: add3 } = bench({ quota: 100 });
    add3(hx(9), "hub/other/y");
    S3.done(hx(8), 200, "hub/other/z");
    ok(!S3.order([hx(9)]).length && !S3.status([hx(9)]).prefetch.open, "prefetch quota reached: class 2 pauses");
  }

  // ---- starvation-freedom: lanes take turns, waiting raises an item ------------------------
  {
    const { S, add, tick } = bench({ rank: (h) => (h === hx(500) ? 0 : 1e6) });
    for (let i = 0; i < 100; i++) add(hx(i), "contact/flood/" + i);
    add(hx(200), "topic/quiet/1");
    const first = S.order([...Array(100).keys()].map(hx).concat(hx(200)), { limit: 2 });
    ok(first.includes(hx(200)), "a one-item lane gets a turn beside a 100-item lane");
    S.start(first, "p");
    S.settle(first, "p", 0, true);
    add(hx(500), "contact/flood/old");
    tick(1000);
    const live = new Set([...Array(100).keys()].map(hx).concat(hx(500)));
    ok(S.order([...live], { limit: 5 }).indexOf(hx(500)) === -1, "a low-rank item starts behind fresh high-rank ones");
    // Every minute 3 fresh high-rank items arrive and 4 are served.
    let rose = false;
    for (let m = 0; m < 600 && !rose; m++) {
      tick(60000);
      for (let i = 0; i < 3; i++) { const h = hx(1000 + m * 3 + i); add(h, "contact/flood/new" + h); live.add(h); }
      const top = S.order([...live], { limit: 4 });
      rose = top.includes(hx(500));
      for (const h of top) { live.delete(h); S.drop(h); }
    }
    ok(rose, "aging: an old low-rank item is served despite a steady flood of new ones");
  }

  // ---- stall resistance: silent peers back off, other peers keep the item -----------------
  {
    const { S, add, tick } = bench();
    add(hx(1), "contact/a/x");
    S.start([hx(1)], "slow");
    S.settle([hx(1)], "slow", 1, false);
    ok(!S.order([hx(1)], { peer: "slow" }).length, "silent peer: item backs off for that peer");
    ok(S.order([hx(1)], { peer: "fast" })[0] === hx(1), "another holder can take it at once");
    const until1 = S.items.get(hx(1)).miss.get("slow").until;
    tick(2001);
    S.start([hx(1)], "slow");
    S.settle([hx(1)], "slow", Infinity, false);
    const until2 = S.items.get(hx(1)).miss.get("slow").until;
    ok(until2 - (until1 + 2001) >= 1999, "backoff doubles");
    tick(5000);
    S.start([hx(1)], "slow");
    S.settle([hx(1)], "slow", Infinity, false);
    const st = S.status([hx(1)]);
    ok(st.classes[0].stalled === 1 && st.stalled[0].why === "silent", "three silent rounds mark it stalled in status");
    S.got(hx(1), 100, "slow");
    ok(!S.status([hx(1)]).classes[0].stalled, "bytes from that peer clear its stall");
    for (let i = 0; i < 30; i++) S.fail(hx(1), "store");
    ok(S.items.get(hx(1)).nextAt - 1e9 <= 10 * 60 * 1000 + 1e7, "backoff is capped");
  }

  // ---- quota: LRU eviction of prefetch, never of 0/1 ---------------------------------------
  {
    const { S, need } = bench({ quota: 3000 });
    S.done(hx(1), 1000, "hub/other/a");
    S.done(hx(2), 1000, "hub/other/b");
    S.done(hx(3), 1000, "contact/me/c");
    S.done(hx(4), 1000, "hub/inst/d");
    ok(S.pfBytes === 2000 && S.pf.size === 2, "only class 2 joins the evictable pool");
    S.now = (() => { let t = 2e9; return () => (t += 61000); })();
    S.touch(hx(1));
    S.done(hx(5), 1500, "hub/other/e");
    const out = S.evict(3000);
    ok(out.join() === hx(2), "LRU: the untouched prefetch goes first");
    ok(S.pf.has(hx(1)) && S.pf.has(hx(5)), "recently used prefetch stays");
    S.done(hx(6), 1000, "hub/inst/later");
    S.pf.set(hx(7), { size: 900, at: 0, path: "hub/inst/now" });
    S.pfBytes += 900;
    const out2 = S.evict(0);
    ok(!out2.includes(hx(7)) && !S.pf.has(hx(7)), "installed since prefetch: leaves the pool, never deleted");
    ok(need.size === 0 && S.pfBytes === 0, "pool drained to the limit");
  }

  // ---- Port: huge body cannot own a round; budget bounds bytes per tick --------------------
  {
    const A = await mkNode("sa", { config: { portSendThreads: 4 } });
    const B = await mkNode("sb");
    link(A, B);
    const huge = hx(0xbeef);
    A.port._registerNeedHash(huge, "contact\nx\nhuge");
    await A.blobs.putPart(huge, 0, 10000, new Uint8Array(8));
    const small = [];
    for (let i = 0; i < 20; i++) { small.push(hx(0x100 + i)); A.port._registerNeedHash(small[i], "profile\nx\ns" + i); }
    const wants = await A.port._buildWants(B.id.pubHex, [...A.port._needHashes.keys()]);
    const hw = wants.find((w) => w.hash === huge);
    const chunks = wants.reduce((n, w) => n + w.only.length, 0);
    ok(hw && hw.only.length <= 64 && !hw.only.includes(0), "huge body: ≤ 1 MB of one round, resumes after what it holds");
    ok(small.every((h) => wants.some((w) => w.hash === h)), "small bodies share the same round");
    ok(chunks <= 256, "round stays inside the 4 MB budget");
    ok(wants.every((w) => Array.isArray(w.only) && w.only.length), "every ask names its chunks");
  }

  // ---- Port: preemption at chunk boundaries -------------------------------------------------
  {
    const A = await mkNode("pa", { config: { dwellMs: 8000 } });
    const B = await mkNode("pb", { config: { dwellMs: 8000 } });
    const aOut = [], bOut = [];
    link(A, B, { slowMs: 4, aOut: (h) => aOut.push(h), bOut: (h) => bOut.push(h) });
    await friends(A, B, ["hub", "profile"]);
    const big = new Uint8Array(200 * CHUNK).map((_, i) => i & 255);
    const bigClaim = await B.db.write(["hub", "game", ".pkg", "level.bin"], big);
    const small = await B.db.writeText(["profile", "pb@x", B.id.pubHex, "status"], "online");
    A.port._noteHashPeer(bigClaim.hash, B.id.pubHex, "hub\ngame\n.pkg\nlevel.bin");
    A.port._registerNeedHash(bigClaim.hash, "hub\ngame\n.pkg\nlevel.bin");
    ok(A.port.sched.clsOf(bigClaim.hash) === 2, "uninstalled hub payload is prefetch");
    const visit = A.port._runVisit({ pub: B.id.pubHex, sid: "b" }, null, 0);
    const bigSent = () => bOut.filter((h) => h.t === "port.blob" && h.hash === bigClaim.hash).length;
    ok(await until(() => {
      const s = A.port._sessions.get(B.id.pubHex);
      return s && s.wanting && s.wanting.includes(bigClaim.hash) && bigSent() >= 8;
    }), "prefetch flows when nothing else is ready");
    A.port._noteHashPeer(small.hash, B.id.pubHex, ["profile", "pb@x", B.id.pubHex, "status"].join("\n"));
    A.port._registerNeedHash(small.hash, ["profile", "pb@x", B.id.pubHex, "status"].join("\n"));
    ok(aOut.some((h) => h.t === "port.halt") && A.port.sched.stats.preempted === 1, "dynamic work arriving halts the prefetch round");
    ok(await until(() => bOut.some((h) => h.t === "port.wantdone" && h.cut)), "server stops at the next chunk boundary");
    ok(bigSent() < 4 + 64, "halted inside the round, before its quota of the big body");
    ok(await until(() => A.blobs.has(small.hash)), "dynamic body lands right after the halt");
    const next = aOut.slice(aOut.findIndex((h) => h.t === "port.halt")).find((h) => h.t === "port.want");
    ok(next && next.wants[0].hash === small.hash && !next.wants.some((w) => w.hash === bigClaim.hash),
      "next round asks dynamic first and leaves prefetch out");
    await visit;
    for (let i = 0; i < 4 && !(await A.blobs.has(bigClaim.hash)); i++) {
      for (const j of A.port._jobs.values()) j.nextDue = 0;
      A.port._lastPull.clear();
      await A.port._runVisit({ pub: B.id.pubHex, sid: "b" }, null, 0);
    }
    ok(await A.blobs.has(bigClaim.hash), "prefetch resumes and completes once idle");
    ok(A.port.sched.pf.has(bigClaim.hash) && A.port.sched.pfBytes >= big.length, "landed prefetch joins the quota pool");
    const snap = A.port.snapshot().sched;
    ok(snap.classes.length === 3 && snap.classes[2].done >= 1 && snap.classes[0].done >= 1 && snap.preempted === 1,
      "status reports per-class counts and preemptions");
  }

  // ---- Port: device full — prefetch yields room, dynamic keeps going ----------------------
  {
    const A = await mkNode("fa", { memoryCap: 3 * 1024 * 1024, config: { prefetchMb: 64 } });
    const B = await mkNode("fb");
    const { peerB } = link(A, B);
    const pf = [];
    for (let i = 0; i < 2; i++) {
      const bytes = new Uint8Array(1024 * 1024).fill(i + 1);
      const h = await A.blobs.put(bytes);
      A.port.sched.done(h, bytes.length, "hub\nother\nf" + i);
      pf.push(h);
    }
    const body = new Uint8Array(2 * CHUNK).fill(7);
    const dyn = U.hex(await U.sha256(body));
    A.port._registerNeedHash(dyn, "contact\nx\nbig");
    let threw = false;
    try { await A.blobs.putPart(dyn, 0, 2, new Uint8Array(1024 * 1024)); } catch (e) { threw = e.name === "LineTreeQuotaError"; }
    ok(threw, "store is genuinely full");
    await A.port._handleFrame(peerB, { t: "port.blob", hash: dyn, seq: 0, total: 2 }, new Uint8Array(1024 * 1024 + 1));
    await U.sleep(20);
    const st = A.port.schedStatus();
    ok(st.full && !st.prefetch.open, "full: prefetch paused and reported");
    ok(st.prefetch.evicted >= 1 && !(await A.blobs.has(pf[0])), "full: least recently used prefetch evicted for room");
    ok(A.port.sched.items.get(dyn).why === "full" && A.port.sched.items.get(dyn).nextAt > Date.now(), "full: the item backs off instead of spinning");
    A.port.sched.items.get(dyn).nextAt = 0;
    await A.port._handleFrame(peerB, { t: "port.blob", hash: dyn, seq: 0, total: 2 }, body.subarray(0, CHUNK));
    await A.port._handleFrame(peerB, { t: "port.blob", hash: dyn, seq: 1, total: 2 }, body.subarray(CHUNK));
    ok(await A.blobs.has(dyn), "dynamic body lands in the room prefetch gave back");
    const pfHash = hx(0xf00d);
    A.port._registerNeedHash(pfHash, "hub\nother\nlate");
    await A.port._handleFrame(peerB, { t: "port.blob", hash: pfHash, seq: 0, total: 1 }, new Uint8Array(10));
    ok(!(await A.blobs.progress(pfHash)).total, "full hold: prefetch chunks are not written");
    ok(!A.port.sched.order([pfHash]).length, "full hold: prefetch is not scheduled");
  }

  // ---- Port: corrupt body or unasked bytes cannot loop or fill the disk --------------------
  {
    const A = await mkNode("ca");
    const B = await mkNode("cb");
    const { peerB } = link(A, B);
    const h = hx(0xbad);
    A.port._registerNeedHash(h, "contact\nx\nbad");
    await A.port._handleFrame(peerB, { t: "port.blob", hash: h, seq: 0, total: 1 }, new Uint8Array([1, 2, 3]));
    const it = A.port.sched.items.get(h);
    ok(it && it.why === "corrupt" && !A.port.sched.order([h], { peer: B.id.pubHex }).length,
      "corrupt body: item backs off for that holder instead of re-asking at once");
    const stray = hx(0x5ad);
    await A.port._handleFrame(peerB, { t: "port.blob", hash: stray, seq: 0, total: 1 }, new Uint8Array(100));
    ok(!(await A.blobs.progress(stray)).total, "bytes nobody asked for are not stored");
  }

  // ---- Port: installed and asked-for hub content is class 1 --------------------------------
  {
    const A = await mkNode("ia", { config: { install: [{ name: "game", path: ["hub", "game"] }] } });
    await A.db.writeText(["hub", "game"], "x", { kind: "app", need: [".pkg/**", "../shared/tiles"] });
    const P = A.port;
    P._schedEpoch();
    await P._refreshInstClosure([["hub", "game"]]);
    ok(P._schedClass("", "hub\ngame\n.pkg\nl1") === 1 && P._schedClass("", "hub\ngame") === 1 && P._schedClass("", "hub\ngame\n.icon") === 1,
      "install covers the closure: body, icon, the payload its version declares");
    ok(P._schedClass("", "hub\nshared\ntiles") === 1, "a declared need may reach a sibling node");
    ok(P._schedClass("", "hub\ngame\nlevel\n9") === 2 && P._schedClass("", "hub\ngame\nminimap") === 2,
      "an undeclared child of an installed node is its own unit, not installed with it");
    const hD = hx(0xd1);
    ok(P.demand(hD, ["hub", "game", "level", "9"]) && P._schedClass(hD, "hub\ngame\nlevel\n9") === 1, "reading a missing body demands it at class 1");
    ok(!P.demand(hD, ["hub", "game", "level", "9"]), "a repeated read does not ask again within a minute");
    ok(P._schedClass("", "hub\nother\nx") === 2, "uninstalled hub content is prefetch");
    ok(P._schedClass("", "hub\nsys\nkernel.js") === 1, "system code is never prefetch");
    ok(P._schedClass("", "topic\nmars\npost") === 0 && P._schedClass("", "key\nme\ngrant") === 0, "dynamic roots are class 0");
    P._needs.set("hub\nlibrary\npack1", { path: "hub\nlibrary\npack1", subtree: true });
    P._clsEpoch++;
    ok(P._schedClass("", "hub\nlibrary\npack1\nch01.txt") === 1, "a pack being fetched on request is class 1");
    A.config = Object.assign({}, A.config, { install: [] });
    ok(P._schedClass("", "hub\ngame\n.pkg\nl1") === 2, "uninstalling drops it back to prefetch");
  }

  console.log(`\nsched: ${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
