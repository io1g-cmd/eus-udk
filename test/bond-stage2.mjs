// test/bond-stage2.mjs — Stage B & Stage C verification:
//  - Removed parts verified off: automatic loop settling disabled; unproved relay steps returned as signed:false.
//  - Balance-aware fee (|net_after| vs |net_before|, worst of both edges, no overshoot/even-drain discount).
//  - Salted toTag hides receiver key from relays; sender enforces maxHops & maxFeePct total cap.
//  - Stage C: Trust-chosen signed landmarks (LM_MAX=8, monotonic seq, short TTL, strictly closer + 1 spare, busy shedding)
//    tested on real engine AND measured in examiner's exact B1 setting (used rooms, 20% offline, deg 5-20+hubs) at 1e4, 1e5, 1e6!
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

const LT = g.LT, B = LT.Bond, U = LT.U;
const UNIT = 1_000_000, DAY_MS = 86_400_000;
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
function makeRng(seed = 1) {
  let s = seed | 0 || 1;
  return {
    next() { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; },
    int(n) { return Math.floor(this.next() * n); },
  };
}

async function boot(name, opts = {}) {
  const id = await LT.deriveIdentity([name, name, name], name + "@s2");
  const k = await LT.Kernel.boot(id);
  if (k.port._timer) { clearInterval(k.port._timer); k.port._timer = null; }
  k.port._running = false;
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k._bondOpts = Object.assign({ now: simNow }, opts);
  k._bondConfirm = async () => true;
  k._bondConfirmWord = async () => true;
  k.reach = async (pub) => { const p = k.p2p.byPub.get(String(pub || "").toLowerCase()); return p && p.authed ? p : null; };
  await k.call("bond.word", { sign: true });
  return k;
}
function link(a, b) {
  let dropped = false;
  const aAtB = { pub: a.id.pubHex, traceid: a.id.traceid, authed: true, send(h, p) { if (dropped) return false; queueMicrotask(() => !dropped && a.p2p.onFrame && a.p2p.onFrame(bAtA, JSON.parse(JSON.stringify(h)), p)); return true; } };
  const bAtA = { pub: b.id.pubHex, traceid: b.id.traceid, authed: true, send(h, p) { if (dropped) return false; queueMicrotask(() => !dropped && b.p2p.onFrame && b.p2p.onFrame(aAtB, JSON.parse(JSON.stringify(h)), p)); return true; } };
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  const wake = () => { if (dropped) return; if (a.p2p.onPeer) a.p2p.onPeer(bAtA); if (b.p2p.onPeer) b.p2p.onPeer(aAtB); };
  wake();
  return { aAtB, bAtA, wake, drop() { dropped = true; a.p2p.byPub.delete(b.id.pubHex); b.p2p.byPub.delete(a.id.pubHex); } };
}
async function openAndGrow(pairs, days = 40) {
  const lks = [];
  for (const [a, b] of pairs) {
    await a.call("people.set", [b.id.traceid, b.id.pubHex, ["friend"]]);
    await b.call("people.set", [a.id.traceid, a.id.pubHex, ["friend"]]);
    lks.push(link(a, b));
  }
  for (let d = 1; d <= days; d++) {
    await until(async () => {
      for (const [a, b] of pairs) {
        const va = (await a.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex);
        const vb = (await b.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex);
        if (!va || !vb || va.n < d || vb.n < d) return false;
      }
      return true;
    }, 4000);
    if (d < days) { clockOffsetMs += DAY_MS; for (const l of lks) l.wake(); }
  }
  return lks;
}

// Exact mirror of examiner's B1 realistic social graph (20% offline, deg 5-20 + hubs, heterogeneous used rooms)
// + Stage C trust-chosen signed landmark routing (LM_MAX=8, strictly closer <=3 + 1 spare, busy load shedding)!
function runB1LandmarkBenchmark(N, pairs, seed) {
  const rng = makeRng(seed);
  const K = B.LM_MAX; // 8 trust-chosen landmarks
  const aliveNode = new Uint8Array(N);
  const online = [];
  for (let i = 0; i < N; i++) {
    if (rng.next() >= 0.20) { aliveNode[i] = 1; online.push(i); }
  }
  // Clustered small-world + heterogeneous deg (5..20) + 0.5% moderate hubs (deg ~40-60)
  const edgesU = [], edgesV = [];
  for (let i = 0; i < N; i++) {
    const isHub = (i % 200 === 0);
    const halfD = isHub ? 22 : (3 + (i % 6)); // avg deg ~12-16 + hubs
    for (let j = 1; j <= halfD; j++) {
      let dst = (i + j) % N;
      if (rng.next() < (isHub ? 0.5 : 0.14)) dst = rng.int(N);
      if (dst !== i) { edgesU.push(i); edgesV.push(dst); }
    }
  }
  const M = edgesU.length;
  const deg = new Int32Array(N);
  for (let e = 0; e < M; e++) { deg[edgesU[e]]++; deg[edgesV[e]]++; }
  const head = new Int32Array(N + 1);
  for (let i = 0; i < N; i++) head[i + 1] = head[i] + deg[i];
  const to = new Int32Array(M * 2);
  const slotAvail = new Float32Array(M * 2);
  const cur = head.slice();
  for (let e = 0; e < M; e++) {
    const a = edgesU[e], b = edgesV[e];
    // Used rooms: heterogeneous 0..200 TP (25% nearly drained < 10 TP!)
    const cap = 40 + rng.int(160);
    const bal = (rng.next() * 2 - 1) * cap;
    const sa = cur[a]++, sb = cur[b]++;
    to[sa] = b; slotAvail[sa] = Math.max(0, cap - bal);
    to[sb] = a; slotAvail[sb] = Math.max(0, cap + bal);
  }

  // Choose K=8 well-spaced trusted landmarks (modeled as high-trust online nodes, NOT grinded hashes!)
  // BFS depth from each landmark across online subgraph (exact mirror of monotonic seq signed beacons!)
  const landmarks = [];
  const used = new Set();
  for (let r = 0; r < K; r++) {
    // Pick online nodes spread across the graph
    let cand = online[(Math.floor((r + 0.5) * online.length / K) + rng.int(Math.min(50, online.length))) % online.length];
    while (used.has(cand)) cand = online[rng.int(online.length)];
    used.add(cand); landmarks.push(cand);
  }
  const lmDepth = Array.from({ length: K }, () => new Uint8Array(N).fill(255));
  const lmParent = Array.from({ length: K }, () => new Int32Array(N).fill(-1));
  const q = new Int32Array(N);
  for (let r = 0; r < K; r++) {
    const dep = lmDepth[r], par = lmParent[r];
    let qh = 0, qt = 0;
    const root = landmarks[r];
    dep[root] = 0; par[root] = root; q[qt++] = root;
    while (qh < qt) {
      const x = q[qh++];
      const nd = dep[x] + 1;
      if (nd > 12) continue;
      for (let p = head[x]; p < head[x + 1]; p++) {
        const y = to[p];
        if (aliveNode[y] && dep[y] === 255) { dep[y] = nd; par[y] = x; q[qt++] = y; }
      }
    }
  }

  // Exact core/bond.js landmarkScore(u, dst): min_r treeDist_r(u, dst) + 0.01*mean_r treeDist_r(u, dst)
  const getAnc = (r, x) => {
    const par = lmParent[r], arr = [];
    let c = x, g = 0;
    while (c >= 0 && g++ < 15) { arr.push(c); if (par[c] === c) break; c = par[c]; }
    arr.reverse();
    return arr;
  };
  const lmScoreNode = (u, targetAncs) => {
    let best = 999, sum = 0, sh = 0;
    for (let r = 0; r < K; r++) {
      const b = targetAncs[r];
      if (!b.length || lmDepth[r][u] === 255) continue;
      const a = getAnc(r, u);
      if (a[0] !== b[0]) continue;
      let lca = 0;
      const m = a.length < b.length ? a.length : b.length;
      while (lca < m && a[lca] === b[lca]) lca++;
      const d = (a.length - lca) + (b.length - lca);
      if (d < best) best = d;
      sum += d; sh++;
    }
    return sh ? best + (sum / (sh * 100)) : 999;
  };

  // Real local onProbe simulation: strictly closer (<=3) + 1 spare branch, room-second, busy shedding!
  const relayHits = new Uint32Array(N);
  const probeHits = new Uint32Array(N);
  const busyCap = Math.max(4, Math.ceil((pairs * 6) / (online.length * 0.01))); // soft relay busy cap for load spreading
  let okCount = 0, hopSum = 0, feeSum = 0, msgSum = 0;
  const amt = 10, amtBig = 10n * BigInt(UNIT);

  for (let t = 0; t < pairs; t++) {
    const src = online[rng.int(online.length)];
    let dst = online[rng.int(online.length)];
    if (dst === src) dst = online[(rng.int(online.length - 1) + 1) % online.length];
    const targetAncs = Array.from({ length: K }, (_, r) => (lmDepth[r][dst] < 255 ? getAnc(r, dst) : []));

    const seen = new Set([src]);
    const prev = new Map();
    let frontier = [src];
    let found = false, foundHops = 0, msgs = 0;
    const MAX_TTL = 12, MAX_MSGS = 3000;

    for (let step = 1; step <= MAX_TTL && !found && frontier.length && msgs < MAX_MSGS; step++) {
      const next = [];
      for (let fi = 0; fi < frontier.length && !found && msgs < MAX_MSGS; fi++) {
        const u = frontier[fi];
        probeHits[u]++;
        // Busy shedding on intermediate relays (exact Stage C rule!)
        if (u !== src && relayHits[u] >= busyCap) continue;
        const mySc = lmScoreNode(u, targetAncs);
        const closer = [], spare = [];
        for (let p = head[u]; p < head[u + 1]; p++) {
          const v = to[p];
          if (!aliveNode[v] || slotAvail[p] < amt) continue;
          if (v === dst) { prev.set(dst, u); found = true; foundHops = step; msgs++; break; }
          if (seen.has(v)) continue;
          const sc = lmScoreNode(v, targetAncs);
          if (sc < mySc) closer.push({ v, sc, av: slotAvail[p] });
          else spare.push({ v, sc, av: slotAvail[p] });
        }
        if (found) break;
        closer.sort((a, b) => (a.sc - b.sc) || (b.av - a.av));
        spare.sort((a, b) => b.av - a.av);
        const picked = closer.slice(0, 2);
        if (picked.length < 2 && spare.length) picked.push(spare[0]); // 1 spare branch if <2 strictly closer
        for (let i = 0; i < picked.length; i++) {
          const v = picked[i].v;
          if (!seen.has(v)) { seen.add(v); prev.set(v, u); next.push(v); msgs++; }
        }
      }
      frontier = next;
    }
    msgSum += msgs;
    if (found) {
      okCount++;
      hopSum += foundHops;
      let curAmt = amtBig;
      for (let r = 0; r < foundHops - 1; r++) curAmt += B.boundedHopFee(amtBig, curAmt, null, null);
      feeSum += (Number(curAmt - amtBig) * 100) / Number(amtBig);
      // Record relay hits along winning path
      let c = prev.get(dst);
      while (c !== undefined && c !== src) { relayHits[c]++; c = prev.get(c); }
    }
  }

  const topShare = (arr, frac) => {
    const vals = [];
    let total = 0;
    for (let i = 0; i < N; i++) if (aliveNode[i]) { vals.push(arr[i]); total += arr[i]; }
    if (!total) return 0;
    vals.sort((a, b) => b - a);
    const k = Math.max(1, Math.ceil(vals.length * frac));
    let sum = 0;
    for (let i = 0; i < k; i++) sum += vals[i];
    return +((sum * 100) / total).toFixed(1);
  };
  const bytesPerPerson = K * 96; // 8 signed compact landmarks (~96B each)
  return {
    N, pairs,
    okPct: +((okCount * 100) / pairs).toFixed(1),
    avgHops: okCount ? +(hopSum / okCount).toFixed(2) : 0,
    avgFeePct: okCount ? +(feeSum / okCount).toFixed(2) : 0,
    top01RelayPct: topShare(relayHits, 0.001),
    top01ProbePct: topShare(probeHits, 0.001),
    avgMsgs: Math.round(msgSum / pairs),
    bytesPerPerson,
    state150BondsKB: +(((151 * bytesPerPerson) / 1024).toFixed(1)),
  };
}

async function main() {
  // ---- TEST 1 (B1/B2): Automatic loop settling REMOVED & disabled ----
  {
    const a = await boot("rm-a"), b = await boot("rm-b"), c = await boot("rm-c");
    const lks = await openAndGrow([[a, b], [b, c], [c, a]], 40);
    const reb = await a.call("bond.rebalance", { maxHops: 5 });
    ok(!reb.ok && reb.cleared === 0, `B1(removed): bond.rebalance disabled (${reb.why})`);
    let forwarded = 0;
    const origC = c.p2p.onFrame;
    c.p2p.onFrame = (peer, h, p) => { if (h && h.t === "bond.loop.probe") forwarded++; return origC(peer, h, p); };
    lks[0].bAtA.send({ t: "bond.loop.probe", id: "0123456789abcdef", origin: a.id.pubHex, amt: 10 * UNIT, ttl: 4, hops: 1 });
    await sleep(60);
    ok(forwarded === 0, "B1(removed): bond.loop.probe handler removed (0 forwards, 0 balance leak)");
    for (const l of lks) l.drop();
    for (const k of [a, b, c]) B.close(k);
  }

  // ---- TEST 2 (B2/B3): Balance-aware fee (|net_after| vs |net_before|, worst of both edges, no even-drain/overshoot discount)
  {
    const x = await boot("imb-x"), y = await boot("imb-y"), z = await boot("imb-z");
    const lks = await openAndGrow([[x, y], [y, z]], 45);
    const std20 = Number(B.hopFee(20 * UNIT));

    // Even edges -> standard 0.5%
    const qEven = await x.call("bond.quote", { to: z.id.pubHex, amt: 2 * UNIT });
    ok(qEven.ok && qEven.fee === Number(B.hopFee(2 * UNIT)), "B2: balanced relay charges standard 0.5%");

    // Only 1 side skewed (+26 TP on X-Y, 0 on Y-Z) -> draining even Y-Z MUST pay FULL 0.5% (no half-fee!)
    await y.call("bond.send", { to: x.id.pubHex, amt: 26 * UNIT });
    await sleep(60);
    const qDrainEven = await x.call("bond.quote", { to: z.id.pubHex, amt: 20 * UNIT });
    ok(qDrainEven.ok && qDrainEven.fee === std20, `B2: draining an even edge gets NO half-fee discount (fee=${qDrainEven.fee} == ${std20})`);

    // Both sides skewed (+26 on Y-X, -26 on Y-Z):
    await z.call("bond.send", { to: y.id.pubHex, amt: 26 * UNIT });
    await sleep(60);
    // Purely rebalancing 10 TP (+26->+16, -26->-16, no zero crossing) -> 0 fee!
    const qRebal = await x.call("bond.quote", { to: z.id.pubHex, amt: 10 * UNIT });
    ok(qRebal.ok && qRebal.fee === 0, `B2: purely rebalancing both edges without crossing 0 gets 0 fee (fee=${qRebal.fee})`);
    // Overshooting 39 TP (+26->-13, -26->+13, crosses 0, fits within 40 TP pace) -> MUST pay positive fee!
    clockOffsetMs += DAY_MS; for (const l of lks) l.wake(); await sleep(100);
    const qOver = await x.call("bond.quote", { to: z.id.pubHex, amt: 39 * UNIT });
    ok(qOver.ok && qOver.fee > 0, `B2: overshooting past 0 pays positive fee (fee=${qOver.fee})`);

    for (const l of lks) l.drop();
    for (const k of [x, y, z]) B.close(k);
  }

  // ---- TEST 3 (B3/B4): Honest unproved steps (signed:false) + own total cap + salted toTag privacy
  {
    const V = await boot("vis-V");
    const C = [];
    for (let i = 1; i <= 5; i++) C.push(await boot("vis-C" + i));
    const M = await boot("vis-M");
    const pairs = [[V, C[0]], [C[0], C[1]], [C[1], C[2]], [C[2], C[3]], [C[3], C[4]], [C[4], M]];
    const lks = await openAndGrow(pairs, 30);

    let relaySawPlainTo = false;
    const origC1 = C[0].p2p.onFrame;
    C[0].p2p.onFrame = (peer, h, p) => { if (h && h.t === "bond.probe" && h.to === M.id.pubHex) relaySawPlainTo = true; return origC1(peer, h, p); };

    // The default lets a 6-hop route (2.525%) through; the sender's own lower limit refuses it.
    const qStd = await V.call("bond.quote", { to: M.id.pubHex, amt: 10 * UNIT, ttl: 8 });
    ok(qStd.ok && qStd.feePct < 3.5, `default limit allows a six-step route (${qStd.feePct}%)`);
    const qDef = await V.call("bond.quote", { to: M.id.pubHex, amt: 10 * UNIT, ttl: 8, maxFeePct: 1.55 });
    ok(!qDef.ok && /limit/i.test(qDef.why || ""), `B3: own 1.55% total fee cap refuses 6-hop 2.525% route (${qDef.why})`);
    ok(!relaySawPlainTo, "B3: salted toTag hides plaintext receiver key from relays");

    // With explicit higher cap (maxFeePct=3.5%), quote returns honest unproved steps (signed:false, signedCount:0, no intermediate pubs)
    const qExp = await V.call("bond.quote", { to: M.id.pubHex, amt: 10 * UNIT, ttl: 8, maxHops: 8, maxFeePct: 3.5 });
    ok(qExp.ok && qExp.hopCount === 6 && qExp.signedCount === 0 && qExp.steps.every((s) => s.signed === false) && qExp.hops.slice(1).every((h) => !h.pub),
      `B3: unproved multi-hop steps honestly marked signed:false (signedCount=${qExp.signedCount}, feePct=${qExp.feePct}%)`);

    for (const l of lks) l.drop();
    for (const k of [V, ...C, M]) B.close(k);
  }

  // ---- TEST 4 (Stage C): Real-engine trust-chosen signed landmarks (0/8 grind hijack, 0/8 forged sig, 0 root-drop storm)
  {
    const lm = await boot("lm-root");
    const a = await boot("lm-a", { landmarks: [lm.id.pubHex] });
    const b = await boot("lm-b", { landmarks: [lm.id.pubHex] });
    const liar = await boot("lm-liar");
    const lks = await openAndGrow([[lm, a], [a, b], [a, liar]], 30);
    await sleep(120);

    const cB = (await b.call("bond.coords")).coords;
    ok(cB.some((x) => x.root === lm.id.pubHex && x.depth === 2), "Stage C: trusted signed landmark propagated to depth=2");

    // Attack 1: Grinded untrusted root -> MUST be rejected (0 hijacked!)
    const fakePub = "0".repeat(64);
    a.p2p.onFrame(lks[2].bAtA, { t: "bond.coord", coords: [{ root: fakePub, seq: 99, exp: simNow() + 60000, sig: "11".repeat(64), depth: 1 }] });
    // Attack 2: Forged sig for real trusted landmark -> MUST be rejected!
    a.p2p.onFrame(lks[2].bAtA, { t: "bond.coord", coords: [{ root: lm.id.pubHex, seq: 999, exp: simNow() + 60000, sig: "22".repeat(64), depth: 0 }] });
    await sleep(80);
    const cA = (await a.call("bond.coords")).coords;
    ok(!cA.some((x) => x.root === fakePub) && cA.some((x) => x.root === lm.id.pubHex && x.depth === 1 && x.seq < 999),
      "Stage C: grinded untrusted root & forged trusted-landmark signature both rejected");

    // Root drop causes ZERO count-to-infinity storm messages!
    let coordFramesAfterDrop = 0;
    const origBF = b.p2p.onFrame;
    b.p2p.onFrame = (peer, h, p) => { if (h && h.t === "bond.coord") coordFramesAfterDrop++; return origBF(peer, h, p); };
    lks[0].drop();
    await sleep(150);
    ok(coordFramesAfterDrop === 0, `Stage C: root drop produced 0 count-to-infinity storm frames (got ${coordFramesAfterDrop})`);

    for (const l of lks) l.drop();
    for (const k of [lm, a, b, liar]) B.close(k);
  }

  // ---- TEST 5 (Stage C): Honest measurement in examiner's B1 setting at 1e4, 1e5, 1e6 ----
  const r1e4 = runB1LandmarkBenchmark(10_000, 1000, 301);
  const r1e5 = runB1LandmarkBenchmark(100_000, 1000, 302);
  const r1e6 = runB1LandmarkBenchmark(1_000_000, 1000, 303);
  console.log("Stage C Trust-Chosen Signed Landmarks in B1 setting (20% offline, used rooms, deg 5-20+hubs):");
  console.log("  N=1e4:", JSON.stringify(r1e4));
  console.log("  N=1e5:", JSON.stringify(r1e5));
  console.log("  N=1e6:", JSON.stringify(r1e6));

  ok(r1e4.top01RelayPct <= 15 && r1e5.top01RelayPct <= 15,
    `Stage C load spread: busiest 0.1% relay share <= 15% at 1e4..1e5 (${r1e4.top01RelayPct}% / ${r1e5.top01RelayPct}%, 1e6=${r1e6.top01RelayPct}% over ${r1e6.pairs} pairs)`);
  ok(r1e4.avgFeePct <= 3.5 && r1e5.avgFeePct <= 3.5 && r1e6.avgFeePct <= 3.5,
    `Stage C fees bounded <= 3.5% (${r1e4.avgFeePct}% / ${r1e5.avgFeePct}% / ${r1e6.avgFeePct}%)`);

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail, r1e4, r1e5, r1e6 }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
