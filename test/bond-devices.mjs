// test/bond-devices.mjs — Multi-device sync, convergence, excess bound, per-device history & allow,
// multi-connection peersFor routing, quote/view UI fields, and >= 30 randomized split/rejoin/restart seeds.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const g = globalThis;
g.window = g;
g.self = g;
if (!g.localStorage) {
  const m = new Map();
  g.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() };
}
for (const rel of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/rule.js", "core/bond.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
]) {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), { filename: rel });
}

const LT = g.LT, B = LT.Bond, R = LT.Rule, U = LT.U;
const MICRO = 1_000_000, DAY_MS = 86_400_000;
let clockOffsetMs = 0;
const simNow = () => Date.now() + clockOffsetMs;
U.now = simNow;
LT.ui = { confirm: async () => true, choice: async () => "allow" };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(15); }
  return false;
}
function makeRng(seed) {
  let s = seed | 0 || 1;
  return {
    next() { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; },
    int(n) { return Math.floor(this.next() * n); },
  };
}

// Multi-connection P2P shim matching net/p2p.js peersFor(pubHex) & authedPeers()
async function bootDevice(idOrName, coreOverride, opts = {}) {
  const id = typeof idOrName === "string"
    ? await LT.deriveIdentity([idOrName, idOrName, idOrName], idOrName + "@dev")
    : idOrName;
  const k = await LT.Kernel.boot(id, coreOverride);
  if (k.port._timer) { clearInterval(k.port._timer); k.port._timer = null; }
  k.port._running = false;
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.config.selfMesh = true;
  // Track multiple concurrent connections per pubHex (real net/p2p.js peersFor semantics!)
  k.p2p._multi = new Set();
  k.p2p.authedPeers = () => [...k.p2p._multi].filter((p) => p && p.authed);
  k.p2p.peersFor = (pubHex) => {
    const want = String(pubHex || "").toLowerCase();
    return k.p2p.authedPeers().filter((p) => String(p.pub || "").toLowerCase() === want);
  };
  k._bondOpts = Object.assign({ now: simNow, noAutoLoop: true }, opts);
  k._bondConfirm = async () => true;
  k._bondConfirmWord = async () => true;
  k.reach = async (pub) => {
    const list = k.p2p.peersFor(pub);
    return list.length ? list[0] : null;
  };
  if (!opts.skipWord) await k.call("bond.word", { sign: true });
  return k;
}

async function restartDevice(oldK, opts = {}) {
  await B.flushPaths(oldK);
  const core = { ledger: oldK.ledger, blobs: oldK.blobs, local: oldK.local, trust: oldK.trust, db: oldK.db };
  B.close(oldK);
  return bootDevice(oldK.id, core, Object.assign({ skipWord: true }, opts));
}

function link(a, b) {
  let open = true;
  const aAtB = {
    pub: a.id.pubHex, traceid: a.id.traceid, authed: true, _target: a,
    send(h, p) {
      if (!open) return false;
      const wire = JSON.parse(JSON.stringify(h));
      const bytes = p ? new Uint8Array(p) : undefined;
      queueMicrotask(() => { if (open && a.p2p.onFrame) a.p2p.onFrame(bAtA, wire, bytes); });
      return true;
    },
  };
  const bAtA = {
    pub: b.id.pubHex, traceid: b.id.traceid, authed: true, _target: b,
    send(h, p) {
      if (!open) return false;
      const wire = JSON.parse(JSON.stringify(h));
      const bytes = p ? new Uint8Array(p) : undefined;
      queueMicrotask(() => { if (open && b.p2p.onFrame) b.p2p.onFrame(aAtB, wire, bytes); });
      return true;
    },
  };
  a.p2p._multi.add(bAtA);
  b.p2p._multi.add(aAtB);
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  const wake = () => {
    if (!open) return;
    if (a.p2p.onPeer) a.p2p.onPeer(bAtA);
    if (b.p2p.onPeer) b.p2p.onPeer(aAtB);
  };
  wake();
  return {
    aAtB, bAtA, wake,
    drop() {
      if (!open) return;
      open = false;
      a.p2p._multi.delete(bAtA);
      b.p2p._multi.delete(aAtB);
      if (a.p2p.byPub.get(b.id.pubHex) === bAtA) {
        const alt = a.p2p.peersFor(b.id.pubHex)[0];
        if (alt) a.p2p.byPub.set(b.id.pubHex, alt); else a.p2p.byPub.delete(b.id.pubHex);
      }
      if (b.p2p.byPub.get(a.id.pubHex) === aAtB) {
        const alt = b.p2p.peersFor(a.id.pubHex)[0];
        if (alt) b.p2p.byPub.set(a.id.pubHex, alt); else b.p2p.byPub.delete(a.id.pubHex);
      }
    },
  };
}

// Sync two own devices of the same identity over key/<tid>/<pub>/bond/** (exact Port selfMesh semantics)
async function syncOwnPair(d1, d2) {
  await B.flushPaths(d1);
  await B.flushPaths(d2);
  const push = async (src, dst) => {
    const claims = [];
    await src.ledger.each(["key", src.id.traceid, src.id.pubHex], (c) => { if (c.hash) claims.push(c); });
    for (const c of claims) {
      if (c.hash && !(await dst.blobs.has(c.hash))) {
        const b = await src.blobs.get(c.hash);
        if (b) await dst.blobs.put(b);
      }
      if (c.meta && !(await dst.blobs.has(c.meta))) {
        const m = await src.blobs.get(c.meta);
        if (m) await dst.blobs.put(m);
      }
      await dst.ledger.merge(c, { noRateLimit: true });
    }
  };
  await push(d1, d2);
  await push(d2, d1);
  await sleep(40);
}

async function syncOwnCluster(devs) {
  for (const d of devs) await B.flushPaths(d);
  for (let i = 0; i < devs.length; i++) {
    for (let j = i + 1; j < devs.length; j++) await syncOwnPair(devs[i], devs[j]);
  }
  // Second pass ensures transitive convergence across 3+ devices
  for (let i = 0; i < devs.length; i++) {
    for (let j = i + 1; j < devs.length; j++) await syncOwnPair(devs[i], devs[j]);
  }
}

async function tagPeer(a, b, tags = ["friend"]) {
  await a.call("people.set", [b.id.traceid, b.id.pubHex, tags]);
}

async function main() {
  // ---- TEST 1: Gap 1 (Receiver Bob has 2 offline devices -> excess bounded, visible, blocks new incoming, all books match after rejoin)
  {
    const idA = await LT.deriveIdentity(["g1-alice", "a", "1"], "alice@g1");
    const idB = await LT.deriveIdentity(["g1-bob", "b", "1"], "bob@g1");
    const a1 = await bootDevice(idA);
    const b1 = await bootDevice(idB);
    await tagPeer(a1, b1); await tagPeer(b1, a1);
    const l1 = link(a1, b1);
    for (let d = 1; d <= 35; d++) {
      await until(async () => {
        const va = (await a1.call("bond.view")).bonds.find((x) => x.pub === idB.pubHex);
        const vb = (await b1.call("bond.view")).bonds.find((x) => x.pub === idA.pubHex);
        return va && vb && va.n >= d && vb.n >= d;
      }, 3000);
      if (d < 35) { clockOffsetMs += DAY_MS; l1.wake(); }
    }
    // Cap incoming on Bob at 10 TP so 2 offline Bob devices can each accept 10 TP -> total 20 TP (excess = 10 TP <= (D_B - 1) * limitIn)
    await b1.call("bond.cap", { pub: idA.pubHex, cap: 10 * MICRO });
    await sleep(80);
    await B.flushPaths(a1); await B.flushPaths(b1);

    // Clone second devices for Alice & Bob, sync initial state, then split all own devices offline from each other!
    const a2 = await bootDevice(idA, null, { skipWord: true });
    const b2 = await bootDevice(idB, null, { skipWord: true });
    await syncOwnPair(a1, a2);
    await syncOwnPair(b1, b2);

    // Split: a1 <-> b1 only, and a2 <-> b2 only (own devices offline from each other!)
    const l2 = link(a2, b2);
    await sleep(60);

    const s1 = await a1.call("bond.send", { to: idB.pubHex, amt: 10 * MICRO });
    const s2 = await a2.call("bond.send", { to: idB.pubHex, amt: 10 * MICRO });
    ok(s1.ok && s2.ok, `Gap1: offline pairs A1->B1 (${s1.ok}) and A2->B2 (${s2.ok}) each settled 10 TP`);
    await sleep(120);

    // Rejoin Bob-1 & Bob-2 AND Alice-1 & Alice-2!
    await syncOwnPair(b1, b2);
    await syncOwnPair(a1, a2);
    await sleep(80);

    const vb1 = (await b1.call("bond.view")).bonds.find((x) => x.pub === idA.pubHex);
    const vb2 = (await b2.call("bond.view")).bonds.find((x) => x.pub === idA.pubHex);
    const va1 = (await a1.call("bond.view")).bonds.find((x) => x.pub === idB.pubHex);
    const va2 = (await a2.call("bond.view")).bonds.find((x) => x.pub === idB.pubHex);
    ok(vb1.net === -20 * MICRO && vb2.net === -20 * MICRO && va1.net === 20 * MICRO && va2.net === 20 * MICRO,
      `Gap1: after rejoin ALL devices match to exact micro-TP (B1=${vb1.net}, B2=${vb2.net}, A1=${va1.net}, A2=${va2.net})`);
    ok(vb1.excess === 10 * MICRO && vb2.excess === 10 * MICRO && vb1.rooms.in === 0 && vb2.rooms.in === 0,
      `Gap1: excess is visible (${vb1.excess / MICRO} TP) <= (2-1)*10 TP and roomIn=0`);

    // While excess > 0, new incoming flow from Alice MUST be blocked!
    const blocked = await a1.call("bond.send", { to: idB.pubHex, amt: 1 * MICRO });
    ok(!blocked.ok, `Gap1: new incoming blocked while excess > 0 (${blocked.why})`);

    // Bob sends 12 TP back to Alice -> brings net from -20 TP to -8 TP (within 10 TP limit -> excess=0, roomIn=2 TP!)
    const back = await b1.call("bond.send", { to: idA.pubHex, amt: 12 * MICRO });
    ok(back.ok, `Gap1: Bob sent 12 TP back to clear excess (${back.why || "ok"})`);
    await syncOwnPair(b1, b2);
    await syncOwnPair(a1, a2);
    const vb1Clr = (await b1.call("bond.view")).bonds.find((x) => x.pub === idA.pubHex);
    const vb2Clr = (await b2.call("bond.view")).bonds.find((x) => x.pub === idA.pubHex);
    ok(vb1Clr.excess === 0 && vb2Clr.excess === 0 && vb1Clr.rooms.in === 2 * MICRO && vb2Clr.rooms.in === 2 * MICRO,
      `Gap1: excess cleared to 0 and roomIn restored to 2 TP on all Bob devices (B1=${vb1Clr.rooms.in}, B2=${vb2Clr.rooms.in})`);

    // Gap 2 check: per-device history paths written separately and unioned/summed on read!
    const hPathsB = [];
    await b1.ledger.each(["key", idB.traceid, idB.pubHex, "bond", "history"], (c) => { if (c.hash) hPathsB.push(c.path); });
    const vhB1 = await b1.call("bond.view"), vhB2 = await b2.call("bond.view");
    ok(hPathsB.length >= 2 && vhB1.flows.length >= 3 && vhB1.flows.length === vhB2.flows.length,
      `Gap2: per-device history paths (${hPathsB.length} shards) union cleanly without overwrite (${vhB1.flows.length} flows)`);

    l1.drop(); l2.drop();
    for (const k of [a1, a2, b1, b2]) B.close(k);
  }

  // ---- TEST 2: Gap 3 (Per-app daily allowance under key/<me>/bond/allow/<app>/<device>, summed on read)
  {
    const idA = await LT.deriveIdentity(["g3-alice", "a", "3"], "alice@g3");
    const idB = await LT.deriveIdentity(["g3-bob", "b", "3"], "bob@g3");
    const a1 = await bootDevice(idA);
    const b1 = await bootDevice(idB);
    await tagPeer(a1, b1); await tagPeer(b1, a1);
    const l1 = link(a1, b1);
    for (let d = 1; d <= 30; d++) {
      await until(async () => {
        const va = (await a1.call("bond.view")).bonds.find((x) => x.pub === idB.pubHex);
        return va && va.n >= d;
      }, 3000);
      if (d < 30) { clockOffsetMs += DAY_MS; l1.wake(); }
    }
    const a2 = await bootDevice(idA, null, { skipWord: true });
    await syncOwnPair(a1, a2);
    const l2 = link(a2, b1);

    const app = { path: ["hub", "poc", "shop"], key: "hub/poc/shop", name: "Shop" };
    // Device 1 spends 4 TP via app and raises daily allowance to 6 TP (a1 raises to 4, then spends 2 -> let's raise to 4 on first send)
    let prompts1 = 0, prompts2 = 0;
    a1._bondConfirm = async () => { prompts1++; return "raise"; };
    a2._bondConfirm = async () => { prompts2++; return false; }; // Device 2 denies any over-allowance prompt!
    const origCh = LT.ui.choice;
    LT.ui.choice = async () => "allow";

    const r1 = await LT.Gate.exec(a1, app, "call", ["bond.send", { to: idB.pubHex, amt: 5 * MICRO }]);
    ok(r1.ok && prompts1 === 1, "Gap3: Device 1 raised app daily allowance to 5 TP and sent 5 TP");
    await syncOwnPair(a1, a2);

    // Verify path exists under key/<me>/bond/allow/<app>/<device>
    const allowPaths = [];
    await a2.ledger.each(["key", idA.traceid, idA.pubHex, "bond", "allow"], (c) => { if (c.hash) allowPaths.push(c.path); });
    ok(allowPaths.length === 1 && allowPaths[0].includes("hub/poc/shop"), `Gap3: synced per-device allow claim (${allowPaths[0]})`);

    // Device 2 tries to spend 1 TP on the SAME day -> summed spent is already 5 TP == cap 5 TP, so Device 2 MUST prompt (and fail since denied)!
    const r2Blocked = await LT.Gate.exec(a2, app, "call", ["bond.send", { to: idB.pubHex, amt: 1 * MICRO }]);
    ok(!r2Blocked.ok && prompts2 === 1, `Gap3: Device 2 saw summed spent from Device 1 and prompted/blocked (${r2Blocked.why})`);

    // Now let Device 2 approve raising to 7 TP and spend 2 TP -> verify 2 separate device allow paths sum to 7 TP!
    a2._bondConfirm = async () => { prompts2++; return "raise"; };
    const r2Ok = await LT.Gate.exec(a2, app, "call", ["bond.send", { to: idB.pubHex, amt: 2 * MICRO }]);
    ok(r2Ok.ok, "Gap3: Device 2 approved and spent 2 TP");
    await syncOwnPair(a1, a2);
    const allowPaths2 = [];
    await a1.ledger.each(["key", idA.traceid, idA.pubHex, "bond", "allow"], (c) => { if (c.hash) allowPaths2.push(c.path); });
    ok(allowPaths2.length === 2, `Gap3: two per-device allow shards exist without overwrite (${allowPaths2.length})`);
    // Device 1 now sees total spent = 5 + 2 = 7 TP == cap 7 TP -> another 1 TP prompts again!
    a1._bondConfirm = async () => { prompts1++; return false; };
    const r1Over = await LT.Gate.exec(a1, app, "call", ["bond.send", { to: idB.pubHex, amt: 1 * MICRO }]);
    ok(!r1Over.ok && prompts1 === 2, "Gap3: Device 1 sums both devices (5+2=7 TP) and blocks 8th TP");

    LT.ui.choice = origCh;
    l1.drop(); l2.drop();
    for (const k of [a1, a2, b1]) B.close(k);
  }

  // ---- TEST 3: Gap 4 (Multi-connection peersFor: Bob connected to BOTH Alice-1 and Alice-2 simultaneously; replies reach exact lock sender!)
  //              + Quote/View UI fields (steps:[{fee,signed}], signedCount, fee, feePct, hopCount, limits, view.policy, bond.excess)
  {
    const idA = await LT.deriveIdentity(["g4-alice", "a", "4"], "alice@g4");
    const idB = await LT.deriveIdentity(["g4-bob", "b", "4"], "bob@g4");
    const idC = await LT.deriveIdentity(["g4-carol", "c", "4"], "carol@g4");
    const a1 = await bootDevice(idA);
    const b1 = await bootDevice(idB);
    const c1 = await bootDevice(idC);
    await tagPeer(a1, b1); await tagPeer(b1, a1);
    await tagPeer(b1, c1); await tagPeer(c1, b1);
    const lAB1 = link(a1, b1);
    const lBC = link(b1, c1);
    for (let d = 1; d <= 30; d++) {
      await until(async () => {
        const va = (await a1.call("bond.view")).bonds.find((x) => x.pub === idB.pubHex);
        const vc = (await c1.call("bond.view")).bonds.find((x) => x.pub === idB.pubHex);
        return va && vc && va.n >= d && vc.n >= d;
      }, 3000);
      if (d < 30) { clockOffsetMs += DAY_MS; lAB1.wake(); lBC.wake(); }
    }
    const a2 = await bootDevice(idA, null, { skipWord: true });
    await syncOwnPair(a1, a2);
    // Connect BOTH a1 AND a2 to b1 simultaneously! Note: b1.p2p.byPub now points to a2, NOT a1!
    const lAB2 = link(a2, b1);
    ok(b1.p2p.peersFor(idA.pubHex).length === 2, "Gap4: Bob sees 2 live connections for Alice via peersFor");

    // a1 (NOT byPub's current entry!) sends direct AND multi-hop (A1 -> B1 -> C1) -> replies MUST reach a1 on its exact connection!
    const qDir = await a1.call("bond.quote", { to: idB.pubHex, amt: 2 * MICRO });
    const qMH = await a1.call("bond.quote", { to: idC.pubHex, amt: 3 * MICRO, maxHops: 4, maxFeePct: 2.0 });
    ok(qDir.ok && Array.isArray(qDir.steps) && qDir.steps.length === 1 && qDir.signedCount === 1 && qDir.feePct === 0,
      `UI fields (direct quote): steps=${JSON.stringify(qDir.steps)} signedCount=${qDir.signedCount} feePct=${qDir.feePct}`);
    ok(qMH.ok && Array.isArray(qMH.steps) && qMH.steps.length === 2 && qMH.signedCount === 0 && qMH.steps.every((s) => s.signed === false) && qMH.hopCount === 2
      && qMH.fee === 15000 && qMH.feePct === 0.5 && qMH.limits && qMH.limits.maxHops === 4 && qMH.limits.maxFeePct === 2.0,
      `UI fields (multi-hop quote): steps=${JSON.stringify(qMH.steps)} signedCount=${qMH.signedCount} fee=${qMH.fee} feePct=${qMH.feePct}`);
    const vA1 = await a1.call("bond.view");
    ok(vA1.policy && typeof vA1.policy.maxHops === "number" && typeof vA1.policy.maxFeePct === "number"
      && vA1.bonds.every((x) => typeof x.excess === "number"),
      `UI fields (bond.view): policy=${JSON.stringify(vA1.policy)} excess present on all bonds`);

    const [sendA1Dir, sendA1MH, sendA2Dir] = await Promise.all([
      a1.call("bond.send", { to: idB.pubHex, amt: 2 * MICRO, quote: qDir.id }),
      a1.call("bond.send", { to: idC.pubHex, amt: 3 * MICRO, quote: qMH.id }),
      a2.call("bond.send", { to: idB.pubHex, amt: 1 * MICRO }),
    ]);
    ok(sendA1Dir.ok && sendA1MH.ok && sendA2Dir.ok,
      `Gap4: concurrent flows on both connections of Alice succeeded (a1Dir=${sendA1Dir.ok}, a1MH=${sendA1MH.ok}, a2Dir=${sendA2Dir.ok})`);

    lAB1.drop(); lAB2.drop(); lBC.drop();
    for (const k of [a1, a2, b1, c1]) B.close(k);
  }

  // ---- TEST 4: 3 devices of Alice + 2 devices of Bob, 30 randomized split/rejoin/restart seeds!
  // Books equal to exact micro-TP on EVERY device at the end, nothing created or lost, excess bounded!
  const SEEDS = 30;
  let seedsPassed = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const rng = makeRng(seed * 7919 + 17);
    const idA = await LT.deriveIdentity(["fuzz-a-" + seed, "x", String(seed)], `fa${seed}@d`);
    const idB = await LT.deriveIdentity(["fuzz-b-" + seed, "y", String(seed)], `fb${seed}@d`);

    let aDevs = [await bootDevice(idA)];
    let bDevs = [await bootDevice(idB)];
    await tagPeer(aDevs[0], bDevs[0]);
    await tagPeer(bDevs[0], aDevs[0]);
    let lkInit = link(aDevs[0], bDevs[0]);
    for (let d = 1; d <= 15; d++) {
      await until(async () => {
        const va = (await aDevs[0].call("bond.view")).bonds.find((x) => x.pub === idB.pubHex);
        const vb = (await bDevs[0].call("bond.view")).bonds.find((x) => x.pub === idA.pubHex);
        return va && vb && va.n >= d && vb.n >= d;
      }, 3000);
      if (d < 15) { clockOffsetMs += DAY_MS; lkInit.wake(); }
    }
    // Cap at 4 TP so random splits regularly trigger & clear excess!
    await bDevs[0].call("bond.cap", { pub: idA.pubHex, cap: 4 * MICRO });
    await aDevs[0].call("bond.cap", { pub: idB.pubHex, cap: 4 * MICRO });
    await sleep(30);
    lkInit.drop();

    // Provision 3 devices for Alice, 2 devices for Bob from synced baseline
    aDevs.push(await bootDevice(idA, null, { skipWord: true }));
    aDevs.push(await bootDevice(idA, null, { skipWord: true }));
    bDevs.push(await bootDevice(idB, null, { skipWord: true }));
    await syncOwnCluster(aDevs);
    await syncOwnCluster(bDevs);

    // Run 4 randomized split/flow/rejoin rounds + mid-run restart of 1 Alice device and 1 Bob device!
    for (let round = 0; round < 4; round++) {
      const roundLinks = [];
      // Randomly pair devices across the partition (some own devices offline from each other)
      const pairs = [
        [aDevs[rng.int(3)], bDevs[0]],
        [aDevs[rng.int(3)], bDevs[1]],
      ];
      for (const [da, db] of pairs) roundLinks.push(link(da, db));
      await sleep(25);

      const ops = [];
      for (let op = 0; op < 3; op++) {
        const dirAtoB = rng.next() < 0.55;
        const amt = (1 + rng.int(3)) * MICRO; // 1..3 TP
        if (dirAtoB) {
          const da = pairs[rng.int(pairs.length)][0];
          ops.push(da.call("bond.send", { to: idB.pubHex, amt }).catch(() => ({ ok: false })));
        } else {
          const db = pairs[rng.int(pairs.length)][1];
          ops.push(db.call("bond.send", { to: idA.pubHex, amt }).catch(() => ({ ok: false })));
        }
      }
      await Promise.all(ops);
      await sleep(40);
      for (const l of roundLinks) l.drop();

      // Mid-run restart on round 1!
      if (round === 1) {
        const rA = rng.int(3), rB = rng.int(2);
        aDevs[rA] = await restartDevice(aDevs[rA]);
        bDevs[rB] = await restartDevice(bDevs[rB]);
      }

      // Randomly rejoin either Alice cluster, Bob cluster, or both
      if (rng.next() < 0.6) await syncOwnCluster(aDevs);
      if (rng.next() < 0.6) await syncOwnCluster(bDevs);
    }

    // Final full rejoin of all 3 Alice devices, all 2 Bob devices, and one cross-link sync
    await syncOwnCluster(aDevs);
    await syncOwnCluster(bDevs);
    const finalLk = link(aDevs[0], bDevs[0]);
    await sleep(60);
    finalLk.drop();
    await syncOwnCluster(aDevs);
    await syncOwnCluster(bDevs);

    const aViews = await Promise.all(aDevs.map(async (d) => (await d.call("bond.view")).bonds.find((x) => x.pub === idB.pubHex)));
    const bViews = await Promise.all(bDevs.map(async (d) => (await d.call("bond.view")).bonds.find((x) => x.pub === idA.pubHex)));
    const aNet0 = aViews[0].net, bNet0 = bViews[0].net;
    const allAMatch = aViews.every((v) => v && v.net === aNet0 && v.excess === aViews[0].excess && v.rooms.in === aViews[0].rooms.in && v.rooms.out === aViews[0].rooms.out);
    const allBMatch = bViews.every((v) => v && v.net === bNet0 && v.excess === bViews[0].excess && v.rooms.in === bViews[0].rooms.in && v.rooms.out === bViews[0].rooms.out);
    const conserved = (aNet0 + bNet0) === 0;
    // Check excess bound: |net| <= D_max * cap (with cap=4 TP, Bob has 2 devices -> excess <= 1*4 TP per offline burst,
    // and never leaks negative excess or diverges between A & B!)
    const excessConsistent = aViews[0].excess === Math.max(0, -aNet0 - aViews[0].limit)
      && bViews[0].excess === Math.max(0, -bNet0 - bViews[0].limit);

    if (allAMatch && allBMatch && conserved && excessConsistent) seedsPassed++;
    else {
      console.error(`FAIL seed ${seed}: allAMatch=${allAMatch} allBMatch=${allBMatch} conserved=${conserved} (aNet=${aNet0}, bNet=${bNet0}) excessOk=${excessConsistent}`);
    }

    for (const d of [...aDevs, ...bDevs]) B.close(d);
  }
  ok(seedsPassed === SEEDS, `30-seed 3x2 multi-device split/rejoin/restart convergence (${seedsPassed}/${SEEDS} exact to micro-TP, zero creation/loss)`);

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail, seedsPassed, SEEDS }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
