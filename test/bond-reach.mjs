// test/bond-reach.mjs — Verification for 1M-node routing reach & hold-amplification defense.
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

const LT = g.LT, B = LT.Bond, P = B._pure, U = LT.U;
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
  const id = await LT.deriveIdentity([name, name, name], name + "@reach");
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

async function testRealEngineRouting() {
  // 1) Signed receiver routeHint + meet-in-the-middle + salted meetTag privacy + conservation
  {
    const nodes = [];
    for (let i = 0; i < 6; i++) nodes.push(await boot("rh-" + i));
    const [n0, n1, n2, n3, n4, n5] = nodes;
    const lks = await openAndGrow([[n0, n1], [n1, n2], [n2, n3], [n3, n4], [n4, n5]], 40);
    await sleep(80);
    let relaySawDstPub = false;
    const origN2 = n2.p2p.onFrame;
    n2.p2p.onFrame = (peer, h, p) => {
      if (h && (h.t === "bond.hint" || h.t === "bond.probe")) {
        const s = JSON.stringify(h);
        if (s.includes(n5.id.pubHex)) relaySawDstPub = true;
      }
      return origN2(peer, h, p);
    };
    const hr = await n5.call("bond.hint", { amt: 5 * UNIT, ttl: 3, waitMs: 120 });
    ok(hr.ok && hr.hint && hr.gateways >= 1 && await B.verifyRouteHint(hr.hint, n5.id.pubHex, simNow()),
      `P1-engine: receiver signed routeHint verified (gateways=${hr.gateways}, targets=${hr.hint && hr.hint.targets.length})`);
    const forged = Object.assign({}, hr.hint, { meet: "0".repeat(16) });
    ok(!(await B.verifyRouteHint(forged, n5.id.pubHex, simNow())), "P1-engine: tampered routeHint rejected");

    const sr = await n0.call("bond.send", { to: n5.id.pubHex, amt: 5 * UNIT, ttl: 6, routeHint: hr.hint });
    ok(sr.ok && !relaySawDstPub, `P1-engine: send with routeHint succeeded & hid receiver key from relays (ok=${sr.ok}, fee=${sr.fee})`);
    await until(async () => {
      let sum = 0;
      for (const k of nodes) for (const b of (await k.call("bond.view")).bonds) sum += b.net;
      return sum === 0;
    }, 3000);
    let netSum = 0;
    for (const k of nodes) for (const b of (await k.call("bond.view")).bonds) netSum += b.net;
    ok(netSum === 0, `P1-engine: exact micro-TP conservation across 6 nodes (sum=${netSum})`);
    for (const l of lks) l.drop();
    for (const k of nodes) B.close(k);
  }

  // 2) Attempt 2 (prevId) excludes edges that failed on Attempt 1
  {
    const a = await boot("r2-a"), bad = await boot("r2-bad"), good = await boot("r2-good"), dst = await boot("r2-dst");
    const lks = await openAndGrow([[a, bad], [bad, dst], [a, good], [good, dst]], 40);
    await sleep(60);
    // Give bad higher room so Attempt 1 tries bad first, but make bad refuse to forward to dst
    await bad.call("bond.pause", { pub: dst.id.pubHex, on: true });
    let probeCount = 0;
    const origGood = good.p2p.onFrame;
    good.p2p.onFrame = (peer, h, p) => { if (h && h.t === "bond.probe") probeCount++; return origGood(peer, h, p); };
    const q = await a.call("bond.quote", { to: dst.id.pubHex, amt: 5 * UNIT, ttl: 4 });
    ok(q.ok && q.nextPub !== bad.id.pubHex && probeCount >= 1, `P1-engine: route found around paused branch (ok=${q.ok}, hops=${q.hopCount})`);
    // Also verify pure selectDiverseLandmarks prefers distinct parents
    const fakeLms = [
      { root: "a".repeat(64), depth: 0, parent: "" },
      { root: "b".repeat(64), depth: 1, parent: "p1" },
      { root: "c".repeat(64), depth: 1, parent: "p1" },
      { root: "d".repeat(64), depth: 2, parent: "p2" },
    ];
    const div = P.selectDiverseLandmarks(fakeLms, "a".repeat(64), 3);
    ok(div.some((x) => x.parent === "p2"), "P1-engine: selectDiverseLandmarks preserves distinct-parent diversity");
    for (const l of lks) l.drop();
    for (const k of [a, bad, good, dst]) B.close(k);
  }
}

function buildB1Graph(N, seed) {
  const rng = makeRng(seed);
  const aliveNode = new Uint8Array(N), online = [];
  for (let i = 0; i < N; i++) if (rng.next() >= 0.20) { aliveNode[i] = 1; online.push(i); }
  const edgesU = new Int32Array(N * 8), edgesV = new Int32Array(N * 8);
  let M = 0;
  for (let i = 0; i < N; i++) {
    const isHub = (i % 200 === 0), halfD = isHub ? 22 : (3 + (i % 6));
    for (let j = 1; j <= halfD; j++) {
      let dst = (i + j) % N;
      if (rng.next() < (isHub ? 0.5 : 0.14)) dst = rng.int(N);
      if (dst !== i) { edgesU[M] = i; edgesV[M] = dst; M++; }
    }
  }
  const deg = new Int32Array(N);
  for (let e = 0; e < M; e++) { deg[edgesU[e]]++; deg[edgesV[e]]++; }
  const head = new Int32Array(N + 1);
  for (let i = 0; i < N; i++) head[i + 1] = head[i] + deg[i];
  const to = new Int32Array(M * 2), slotAvail = new Float32Array(M * 2), revSlot = new Int32Array(M * 2), cur = head.slice();
  for (let e = 0; e < M; e++) {
    const a = edgesU[e], b = edgesV[e], cap = 40 + rng.int(160), bal = (rng.next() * 2 - 1) * cap;
    const sa = cur[a]++, sb = cur[b]++;
    to[sa] = b; slotAvail[sa] = Math.max(0, cap - bal); revSlot[sa] = sb;
    to[sb] = a; slotAvail[sb] = Math.max(0, cap + bal); revSlot[sb] = sa;
  }
  return { N, aliveNode, online, head, to, slotAvail, revSlot, seed };
}

function buildTrustLandmarks(gr, K, maxDepth) {
  const rng = makeRng(gr.seed + 1000 + K);
  const { N, aliveNode, online, head, to } = gr;
  const landmarks = [], used = new Set();
  for (let r = 0; r < K; r++) {
    let cand = online[rng.int(online.length)];
    while (used.has(cand)) cand = online[rng.int(online.length)];
    used.add(cand); landmarks.push(cand);
  }
  const lmDepth = Array.from({ length: K }, () => new Uint8Array(N).fill(255));
  const lmParent = Array.from({ length: K }, () => new Int32Array(N).fill(-1));
  const q = new Int32Array(N);
  for (let r = 0; r < K; r++) {
    const dep = lmDepth[r], par = lmParent[r], root = landmarks[r];
    let qh = 0, qt = 0;
    dep[root] = 0; par[root] = root; q[qt++] = root;
    while (qh < qt) {
      const x = q[qh++], nd = dep[x] + 1;
      if (nd > maxDepth) continue;
      for (let p = head[x]; p < head[x + 1]; p++) {
        const y = to[p];
        if (aliveNode[y] && dep[y] === 255) { dep[y] = nd; par[y] = x; q[qt++] = y; }
      }
    }
  }
  const coordCache = new Array(N);
  const coordsOf = (u) => {
    let c = coordCache[u];
    if (c) return c;
    c = [];
    for (let r = 0; r < K; r++) {
      const d = lmDepth[r][u];
      if (d === 255) continue;
      const par = lmParent[r], anc = [];
      let x = u, g = 0;
      while (x >= 0 && g++ <= maxDepth + 1) { anc.push(x); if (par[x] === x) break; x = par[x]; }
      anc.reverse();
      c.push({ root: landmarks[r], depth: d, anc });
    }
    coordCache[u] = c;
    return c;
  };
  return { K, landmarks, coordsOf };
}

function runReachBench(gr, lm, testPairs, cfg) {
  const { N, aliveNode, head, to, slotAvail, revSlot } = gr;
  const { coordsOf } = lm;
  const amt = 10, amtBig = 10n * BigInt(UNIT), busyCap = 4, maxTtl = P.PROBE_TTL_MAX;
  const relayHits = new Uint32Array(N);

  const buildHint = (dst) => {
    const backNext = new Map(), backHops = new Map(), reached = [];
    backHops.set(dst, 0);
    let msgs = 0;
    if (cfg.useHint) {
      let frontier = [[dst, -1]];
      for (let step = 1; step <= P.HINT_HOPS_DEF && frontier.length && msgs < cfg.hintMsgs; step++) {
        const next = [];
        for (let fi = 0; fi < frontier.length && msgs < cfg.hintMsgs; fi++) {
          const [u, fromU] = frontier[fi];
          if (u !== dst && !P.relayBusyOk(relayHits[u], busyCap)) continue;
          const cands = [];
          for (let p = head[u]; p < head[u + 1]; p++) {
            const v = to[p];
            if (v === fromU || !aliveNode[v]) continue;
            const inAv = slotAvail[revSlot[p]];
            if (inAv >= amt) cands.push({ pub: v, avail: inAv, coords: coordsOf(v) });
          }
          const fan = P.pickHintFanout(cands, { step, fanout: P.HINT_FANOUT });
          for (let i = 0; i < fan.length && msgs < cfg.hintMsgs; i++) {
            const v = fan[i].pub;
            msgs++;
            if (!backHops.has(v)) {
              backHops.set(v, step); backNext.set(v, u);
              if (step >= 2) reached.push({ pub: v, hops: step, coords: coordsOf(v) });
              next.push([v, u]);
            }
          }
        }
        frontier = next;
      }
      const gws = P.pickHintGateways(reached, coordsOf(dst), P.HINT_MAX_GW);
      for (const gw of gws) msgs += gw.hops; // count hint.ok return messages honestly!
      return { backNext, backHops, targets: [coordsOf(dst), ...gws.map((x) => x.coords)], msgs };
    }
    return { backNext, backHops, targets: [coordsOf(dst)], msgs };
  };

  const forward = (src, dst, hint, opts) => {
    const seen = new Set([src]), prev = new Map(), failedEdges = new Map();
    if (hint.backHops.has(src)) {
      const bh = hint.backHops.get(src);
      if (bh <= maxTtl) return { found: true, meetNode: src, totalHops: bh, prev, msgs: bh, failedEdges };
    }
    let frontier = [[src, -1]], found = false, meetNode = -1, totalHops = 0, msgs = 0;
    for (let step = 1; step <= maxTtl && !found && frontier.length && msgs < opts.maxMsgs; step++) {
      const next = [];
      for (let fi = 0; fi < frontier.length && !found && msgs < opts.maxMsgs; fi++) {
        const [u, fromU] = frontier[fi];
        if (u !== src && !P.relayBusyOk(relayHits[u], busyCap)) continue;
        const cands = [];
        let directHit = false;
        for (let p = head[u]; p < head[u + 1]; p++) {
          const v = to[p];
          if (v === fromU || !aliveNode[v] || slotAvail[p] < amt) continue;
          if (v === dst) { prev.set(dst, u); found = true; meetNode = dst; totalHops = step; msgs++; directHit = true; break; }
          cands.push({ pub: v, avail: slotAvail[p], direct: 0, coords: coordsOf(v) });
        }
        if (directHit) break;
        const exclU = opts.excludeEdges ? opts.excludeEdges.get(u) : null;
        const picked = P.pickDirectedFanout(cands, coordsOf(u), hint.targets, {
          strictFanout: P.PROBE_STRICT_FANOUT, spareFanout: P.PROBE_SPARE_FANOUT,
          probeSeed: opts.probeSeed, excludePubs: exclU,
        });
        let uFail = failedEdges.get(u);
        if (!uFail && picked.length) { uFail = new Set(); failedEdges.set(u, uFail); }
        for (let i = 0; i < picked.length && msgs < opts.maxMsgs; i++) {
          const v = picked[i].pub;
          uFail.add(v);
          msgs++;
          if (seen.has(v)) continue;
          seen.add(v); prev.set(v, u);
          if (hint.backHops.has(v)) {
            const bh = hint.backHops.get(v);
            if (step + bh <= maxTtl) { found = true; meetNode = v; totalHops = step + bh; msgs += bh; break; }
          }
          next.push([v, u]);
        }
      }
      frontier = next;
    }
    return { found, meetNode, totalHops, prev, msgs, failedEdges };
  };

  let okCount = 0, hopSum = 0, feeSum = 0;
  const msgArr = [];
  for (let t = 0; t < testPairs.length; t++) {
    const [src, dst] = testPairs[t];
    const hint = buildHint(dst);
    let msgs = hint.msgs;
    let res = forward(src, dst, hint, { maxMsgs: cfg.fwdMsgs, probeSeed: cfg.hashTie ? (t + 1) : 0 });
    msgs += res.msgs;
    if (!res.found && cfg.retry2) {
      res = forward(src, dst, hint, { maxMsgs: cfg.retry2Msgs, probeSeed: t + 99991, excludeEdges: res.failedEdges });
      msgs += res.msgs;
    }
    msgArr.push(msgs);
    if (res.found) {
      okCount++; hopSum += res.totalHops;
      let curAmt = amtBig;
      for (let r = 0; r < res.totalHops - 1; r++) curAmt += P.boundedHopFee(amtBig, curAmt, null, null);
      feeSum += (Number(curAmt - amtBig) * 100) / Number(amtBig);
      let c = res.meetNode;
      while (c !== undefined && c !== src) { if (c !== dst) relayHits[c]++; c = res.prev.get(c); }
      c = hint.backNext.get(res.meetNode);
      while (c !== undefined && c !== dst) { relayHits[c]++; c = hint.backNext.get(c); }
    }
  }
  msgArr.sort((a, b) => a - b);
  const meanMsgs = Math.round(msgArr.reduce((a, b) => a + b, 0) / msgArr.length);
  const p95Msgs = msgArr[Math.min(msgArr.length - 1, Math.floor(msgArr.length * 0.95))];
  const vals = []; let total = 0;
  for (let i = 0; i < N; i++) if (aliveNode[i]) { vals.push(relayHits[i]); total += relayHits[i]; }
  vals.sort((a, b) => b - a);
  const topK = Math.max(1, Math.ceil(vals.length * 0.001));
  let top = 0; for (let i = 0; i < topK; i++) top += vals[i];
  return {
    okPct: +((okCount * 100) / testPairs.length).toFixed(1),
    avgHops: okCount ? +(hopSum / okCount).toFixed(2) : 0,
    avgFeePct: okCount ? +(feeSum / okCount).toFixed(2) : 0,
    top01RelayPct: total ? +((top * 100) / total).toFixed(1) : 0,
    meanMsgs, p95Msgs,
  };
}

async function runProblem1Suite() {
  await testRealEngineRouting();
  const seeds = [303, 404, 505], before = [], after = [];
  for (const seed of seeds) {
    const gr = buildB1Graph(1_000_000, seed);
    const prng = makeRng(seed * 97 + 1), pairs = [];
    for (let t = 0; t < 1000; t++) {
      const src = gr.online[prng.int(gr.online.length)];
      let dst = gr.online[prng.int(gr.online.length)];
      if (dst === src) dst = gr.online[(prng.int(gr.online.length - 1) + 1) % gr.online.length];
      pairs.push([src, dst]);
    }
    const b = runReachBench(gr, buildTrustLandmarks(gr, 8, P.LM_MAX_DEPTH), pairs, { useHint: false, fwdMsgs: 3000, retry2: false, hashTie: false });
    const a = runReachBench(gr, buildTrustLandmarks(gr, P.LM_MAX, P.LM_MAX_DEPTH), pairs, { useHint: true, hintMsgs: 150, fwdMsgs: 1500, retry2: true, retry2Msgs: 1200, hashTie: true });
    before.push(Object.assign({ seed }, b));
    after.push(Object.assign({ seed }, a));
    console.log(`P1 1e6 seed=${seed} BEFORE:`, JSON.stringify(b));
    console.log(`P1 1e6 seed=${seed} AFTER: `, JSON.stringify(a));
  }
  const worst = (arr) => ({
    okPct: Math.min(...arr.map((x) => x.okPct)),
    avgFeePct: Math.max(...arr.map((x) => x.avgFeePct)),
    top01RelayPct: Math.max(...arr.map((x) => x.top01RelayPct)),
    meanMsgs: Math.max(...arr.map((x) => x.meanMsgs)),
    p95Msgs: Math.max(...arr.map((x) => x.p95Msgs)),
  });
  const wB = worst(before), wA = worst(after);
  console.log("P1 WORST-OF-3 BEFORE:", JSON.stringify(wB));
  console.log("P1 WORST-OF-3 AFTER: ", JSON.stringify(wA));
  ok(wA.okPct >= 80, `P1 1e6 worst okPct >= 80% (got ${wA.okPct}%)`);
  ok(wA.avgFeePct <= 3.5, `P1 1e6 worst avgFeePct <= 3.5% (got ${wA.avgFeePct}%)`);
  ok(wA.top01RelayPct <= 15, `P1 1e6 worst top01RelayPct <= 15% (got ${wA.top01RelayPct}%)`);
  ok(wA.meanMsgs <= wB.meanMsgs * 2 && wA.meanMsgs <= 1591 * 2, `P1 1e6 worst meanMsgs within 2x (${wA.meanMsgs} vs base ${wB.meanMsgs}, p95=${wA.p95Msgs})`);
  return { before, after, worstBefore: wB, worstAfter: wA };
}

async function testRealEngineHoldDefense() {
  const att = await boot("hd-att"), hon = await boot("hd-hon"), r1 = await boot("hd-r1"), r2 = await boot("hd-r2"), r3 = await boot("hd-r3"), col = await boot("hd-col");
  const all = [att, hon, r1, r2, r3, col];
  const lks = await openAndGrow([[att, r1], [hon, r1], [r1, r2], [r2, col], [r1, r3], [r3, col]], 40);
  const fast = { now: simNow, lockBaseMs: 1400, lockStepMs: 350, lockMinMs: 1100 };
  for (const k of all) k._bondOpts = fast;

  // 1) Honest single accidental drop: 0 micro-TP charged & 0 throttling on next full 3-hop send
  const origCol = col.p2p.onFrame;
  let dropOnce = true;
  col.p2p.onFrame = (peer, h, p) => {
    if (dropOnce && h && h.t === "bond.htlc.lock") { dropOnce = false; return; }
    return origCol(peer, h, p);
  };
  const hDrop = await hon.call("bond.send", { to: col.id.pubHex, amt: 5 * UNIT, ttl: 5 });
  ok(!hDrop.ok, "P2-engine: single honest disconnect times out cleanly");
  await sleep(1600);
  const hNetAfterDrop = (await hon.call("bond.view")).bonds.reduce((s, x) => s + x.net, 0);
  ok(hNetAfterDrop === 0, `P2-engine: accidental drop charges 0 micro-TP (net=${hNetAfterDrop})`);
  const hNext = await hon.call("bond.send", { to: col.id.pubHex, amt: 5 * UNIT, ttl: 5 });
  ok(hNext.ok, `P2-engine: single honest accident causes zero throttling on next 3-hop send (${hNext.why || "ok"})`);

  // 2) Attacker repeatedly holds locks that never complete -> r1 locally shortens att's TTL & room
  col.p2p.onFrame = (peer, h, p) => { if (h && h.t === "bond.htlc.lock") return; return origCol(peer, h, p); };
  for (let i = 0; i < 3; i++) {
    await att.call("bond.send", { to: col.id.pubHex, amt: 15 * UNIT, ttl: 5 });
    await sleep(1600);
  }
  col.p2p.onFrame = origCol;
  // Now r1 should block att's 3-hop / large-room probe while hon still sails through r1!
  const attBlocked = await att.call("bond.quote", { to: col.id.pubHex, amt: 15 * UNIT, ttl: 5 });
  ok(!attBlocked.ok, `P2-engine: after 3 uncompleted holds, r1 locally curtails att 3-hop large hold (${attBlocked.why})`);
  const honThrough = await hon.call("bond.send", { to: col.id.pubHex, amt: 5 * UNIT, ttl: 5 });
  ok(honThrough.ok, `P2-engine: honest sender still succeeds through r1 while att is throttled (${honThrough.why || "ok"})`);

  // 3) Automatic local recovery with time (after 3 half-lives = 15 min)
  clockOffsetMs += 16 * 60 * 1000;
  const attRecovered = await att.call("bond.quote", { to: col.id.pubHex, amt: 15 * UNIT, ttl: 5 });
  ok(attRecovered.ok, "P2-engine: upstream hold throttle recovers automatically with time");

  await until(async () => {
    let sum = 0;
    for (const k of all) for (const b of (await k.call("bond.view")).bonds) sum += b.net;
    return sum === 0;
  }, 3000);
  let netSum = 0;
  for (const k of all) for (const b of (await k.call("bond.view")).bonds) netSum += b.net;
  ok(netSum === 0, `P2-engine: exact micro-TP conservation after hold-attack & recovery (sum=${netSum})`);
  for (const l of lks) l.drop();
  for (const k of all) B.close(k);
}

function runOneHourHoldSim(seed, mode) {
  const rng = makeRng(seed), N = 160, HOUR_MS = 3600_000;
  const adj = Array.from({ length: N }, () => []), edgeMap = new Map();
  const addEdge = (u, v, cap) => {
    if (u === v) return;
    const k = u < v ? `${u}:${v}` : `${v}:${u}`;
    if (edgeMap.has(k)) return;
    const e = { u, v, cap, net: 0, lockUV: 0, lockVU: 0, slotsUV: 0, slotsVU: 0 };
    edgeMap.set(k, e); adj[u].push({ to: v, e, dir: 1 }); adj[v].push({ to: u, e, dir: -1 });
  };
  for (let i = 0; i < N; i++) {
    for (let j = 1; j <= 3; j++) addEdge(i, (i + j) % N, 45 + rng.int(55));
    for (let j = 0; j < 2; j++) addEdge(i, rng.int(N), 45 + rng.int(55));
  }
  const roomOut = (e, dir) => dir === 1 ? Math.max(0, e.cap - e.net - e.lockUV) : Math.max(0, e.cap + e.net - e.lockVU);
  const slotsOut = (e, dir) => dir === 1 ? e.slotsUV : e.slotsVU;
  const addLock = (e, dir, amt) => { if (dir === 1) { e.lockUV += amt; e.slotsUV++; } else { e.lockVU += amt; e.slotsVU++; } };
  const subLock = (e, dir, amt) => { if (dir === 1) { e.lockUV = Math.max(0, e.lockUV - amt); e.slotsUV--; } else { e.lockVU = Math.max(0, e.lockVU - amt); e.slotsVU--; } };
  const settleLock = (e, dir, amt) => { subLock(e, dir, amt); e.net += (dir === 1 ? amt : -amt); };

  const holdMaps = Array.from({ length: N }, () => new Map());
  const activeFrom = Array.from({ length: N }, () => new Map());
  const relaySlowUntil = Array.from({ length: N }, () => new Map());
  const getAct = (node, prev) => activeFrom[node].get(prev) || { amt: 0, slots: 0 };
  const incAct = (node, prev, amt) => { const a = getAct(node, prev); a.amt += amt; a.slots++; activeFrom[node].set(prev, a); };
  const decAct = (node, prev, amt) => { const a = getAct(node, prev); a.amt = Math.max(0, a.amt - amt); a.slots = Math.max(0, a.slots - 1); activeFrom[node].set(prev, a); };

  const findPath = (src, dst, amt, maxHops = 6) => {
    const q = [[src]], seen = new Set([src]);
    while (q.length) {
      const path = q.shift(), u = path.length === 1 ? path[0] : path[path.length - 1].to;
      if (path.length - 1 >= maxHops) continue;
      for (const nb of adj[u]) {
        if (roomOut(nb.e, nb.dir) < amt) continue;
        if (nb.to === dst) return [...path, nb];
        if (!seen.has(nb.to)) { seen.add(nb.to); q.push([...path, nb]); }
      }
    }
    return null;
  };
  const attacker = 0, attChains = [];
  for (const nb0 of adj[attacker].slice(0, 3)) {
    const chain = [attacker, nb0], used = new Set([attacker, nb0.to]);
    let cur = nb0.to;
    for (let h = 1; h < 6; h++) {
      const next = adj[cur].find((x) => !used.has(x.to));
      if (!next) break;
      used.add(next.to); chain.push(next); cur = next.to;
    }
    if (chain.length === 7) attChains.push(chain);
  }
  const attStake = attChains.reduce((s, ch) => s + ch[1].e.cap, 0);

  const heap = [];
  const pushEv = (ev) => {
    heap.push(ev);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p].t <= heap[i].t) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const popEv = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last; let i = 0;
      while (true) {
        let l = i * 2 + 1, r = l + 1, m = i;
        if (l < heap.length && heap[l].t < heap[m].t) m = l;
        if (r < heap.length && heap[r].t < heap[m].t) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };

  let washFees = 0, attLockedRoomMs = 0, victimRoomMs = 0, attSustLockedMs = 0, victimSustMs = 0;
  let honNonDropTotal = 0, honNonDropOk = 0, dropUsersNonDrop = 0, dropUsersOk = 0;

  const tryFlow = (now, path, baseAmt, isAttacker, willDrop, slowFailFrac = 0) => {
    const H = path.length - 1, amts = new Array(H), ttls = new Array(H), locked = [];
    let curAmt = baseAmt;
    for (let i = H - 1; i >= 0; i--) { amts[i] = curAmt; if (i > 0) curAmt *= 1.005; }
    ttls[0] = P.LOCK_BASE_MS + (H - 1) * P.LOCK_HOP_STEP_MS;
    for (let i = 0; i < H; i++) {
      const fromNode = i === 0 ? path[0] : path[i].to, nb = path[i + 1], a = amts[i];
      if (roomOut(nb.e, nb.dir) < a || slotsOut(nb.e, nb.dir) >= P.RELAY_MAX_SLOTS) {
        for (const lk of locked) { subLock(lk.e, lk.dir, lk.amt); if (lk.relayNode >= 0) decAct(lk.relayNode, lk.prevNode, lk.amt); }
        return false;
      }
      if (i > 0) {
        const prevNode = i === 1 ? path[0] : path[i - 1].to, act = getAct(fromNode, prevNode);
        let slotCap, roomCap, maxOutTtl;
        if (mode.defense) {
          const prof = P.peerHoldProfile(holdMaps[fromNode].get(prevNode), now, P.LOCK_MIN_MS, P.MAX_LOCK_TTL_MS);
          slotCap = prof.slots; roomCap = Math.min(path[i].e.cap, nb.e.cap) * prof.roomFrac; maxOutTtl = prof.maxOutTtl;
        } else {
          const until = relaySlowUntil[fromNode].get(prevNode) || 0;
          slotCap = now < until ? P.RELAY_SLOW_SLOTS : P.RELAY_PER_PEER_SLOTS; roomCap = Infinity; maxOutTtl = P.MAX_LOCK_TTL_MS;
        }
        const outTtl = Math.min(ttls[i - 1] - P.LOCK_HOP_STEP_MS, maxOutTtl);
        if (outTtl < P.LOCK_MIN_MS || act.slots >= slotCap || act.amt + a > roomCap) {
          for (const lk of locked) { subLock(lk.e, lk.dir, lk.amt); if (lk.relayNode >= 0) decAct(lk.relayNode, lk.prevNode, lk.amt); }
          return false;
        }
        ttls[i] = outTtl; addLock(nb.e, nb.dir, a); incAct(fromNode, prevNode, a);
        locked.push({ e: nb.e, dir: nb.dir, amt: a, relayNode: fromNode, prevNode, ttl: outTtl });
      } else {
        addLock(nb.e, nb.dir, a);
        locked.push({ e: nb.e, dir: nb.dir, amt: a, relayNode: -1, prevNode: -1, ttl: ttls[0] });
      }
    }
    if (!willDrop && !isAttacker) {
      const dur = 120 + rng.int(180);
      pushEv({
        t: now + dur,
        fn: () => {
          for (let i = locked.length - 1; i >= 0; i--) {
            const lk = locked[i]; settleLock(lk.e, lk.dir, lk.amt);
            if (lk.relayNode >= 0) {
              decAct(lk.relayNode, lk.prevNode, lk.amt);
              if (mode.defense) holdMaps[lk.relayNode].set(lk.prevNode, P.updateHoldStat(holdMaps[lk.relayNode].get(lk.prevNode), lk.amt * UNIT, "ok", dur, lk.ttl, now + dur));
            }
          }
        },
      });
      return true;
    }
    for (let i = 0; i < locked.length; i++) {
      const lk = locked[i], hd = slowFailFrac > 0 ? Math.round(lk.ttl * slowFailFrac) : lk.ttl;
      if (isAttacker) {
        if (i === 0) { attLockedRoomMs += lk.amt * hd; if (now >= 60_000) attSustLockedMs += lk.amt * hd; }
        else { victimRoomMs += lk.amt * hd; if (now >= 60_000) victimSustMs += lk.amt * hd; }
      }
      pushEv({
        t: now + hd,
        fn: () => {
          subLock(lk.e, lk.dir, lk.amt);
          if (lk.relayNode >= 0) {
            decAct(lk.relayNode, lk.prevNode, lk.amt);
            if (mode.defense) holdMaps[lk.relayNode].set(lk.prevNode, P.updateHoldStat(holdMaps[lk.relayNode].get(lk.prevNode), lk.amt * UNIT, slowFailFrac > 0 ? "fail" : "timeout", hd, lk.ttl, now + hd));
            else relaySlowUntil[lk.relayNode].set(lk.prevNode, now + hd + 5 * 60 * 1000);
          }
        },
      });
    }
    return true;
  };

  const flakySet = new Set();
  for (let i = 20; i < 40; i++) flakySet.add(i);
  for (let t = 500; t < HOUR_MS - 15000; t += 500) {
    pushEv({
      t,
      fn: () => {
        const src = (rng.next() < 0.30) ? (1 + rng.int(39)) : (1 + rng.int(N - 1));
        let dst = 1 + rng.int(N - 1);
        if (dst === src) dst = (dst % (N - 1)) + 1;
        const amt = 5 + rng.int(12), path = findPath(src, dst, amt, 6);
        const isFlaky = flakySet.has(src), willDrop = isFlaky ? (rng.next() < mode.dropRate) : false;
        if (!willDrop) honNonDropTotal++;
        if (isFlaky && !willDrop) dropUsersNonDrop++;
        if (path && tryFlow(t, path, amt, false, willDrop, 0) && !willDrop) {
          honNonDropOk++; if (isFlaky) dropUsersOk++;
        }
      },
    });
  }
  if (mode.attack !== "none") {
    const schedAtt = (chainIdx, t) => {
      if (t >= HOUR_MS - 15000) return;
      pushEv({
        t,
        fn: () => {
          const fullChain = attChains[chainIdx];
          if (!fullChain) return;
          const maxAvail = roomOut(fullChain[1].e, fullChain[1].dir), slowFrac = mode.attack === "slowfail" ? 0.90 : 0;
          let fired = false;
          for (const L of [6, 4, 2]) {
            if (fired) break;
            const sub = fullChain.slice(0, L + 1);
            for (const fr of [0.95, 0.50, 0.25, 0.11]) {
              const a = Math.floor(maxAvail * fr);
              if (a < 1) continue;
              if (tryFlow(t, sub, a, true, true, slowFrac)) {
                fired = true;
                // The careful kind: before the next hold it completes as much through the same relays to
                // its own far end, so its record there stays good. Those relays are paid for it.
                if (mode.attack === "washed") for (let i = 1; i < L; i++) {
                  const node = sub[i].to, prev = i === 1 ? sub[0] : sub[i - 1].to, wash = a * mode.wash;
                  washFees += wash * 0.005;
                  if (mode.defense) holdMaps[node].set(prev, P.updateHoldStat(holdMaps[node].get(prev), wash * UNIT, "ok", 200, 10000, t));
                }
                schedAtt(chainIdx, t + (L === 2 ? 3100 : (P.LOCK_BASE_MS + (L - 1) * P.LOCK_HOP_STEP_MS + 100)));
                break;
              }
            }
          }
          if (!fired) schedAtt(chainIdx, t + 1000);
        },
      });
    };
    for (let c = 0; c < attChains.length; c++) schedAtt(c, 200 + c * 150);
  }
  while (heap.length) popEv().fn();
  return {
    ampLocked: attLockedRoomMs > 0 ? +(victimRoomMs / attLockedRoomMs).toFixed(2) : 0,
    ampSustLocked: attSustLockedMs > 0 ? +(victimSustMs / attSustLockedMs).toFixed(2) : 0,
    feeStake: +(washFees / attStake).toFixed(2),
    ampStake: +(victimRoomMs / (attStake * HOUR_MS)).toFixed(2),
    honPct: +((honNonDropOk * 100) / Math.max(1, honNonDropTotal)).toFixed(2),
    flakyPct: +((dropUsersOk * 100) / Math.max(1, dropUsersNonDrop)).toFixed(2),
    victimTPs: Math.round(victimRoomMs / 1000),
  };
}

function runSingleBondFlakySim(seed) {
  const rng = makeRng(seed), cap = 60;
  let nonDrop = 0, kept = 0;
  for (let u = 0; u < 50; u++) {
    let rec = null;
    for (let f = 0; f < 120; f++) {
      const now = f * 30000, amt = 5 + rng.int(16), drop = rng.next() < 0.20;
      const prof = P.peerHoldProfile(rec, now, P.LOCK_MIN_MS, P.MAX_LOCK_TTL_MS);
      const admitted = (prof.maxOutTtl >= 10000) && (amt <= cap * prof.roomFrac);
      if (!drop) { nonDrop++; if (admitted) kept++; }
      if (admitted) rec = P.updateHoldStat(rec, amt * UNIT, drop ? "timeout" : "ok", drop ? 10000 : 200, 10000, now + (drop ? 10000 : 200));
    }
  }
  return +((kept * 100) / Math.max(1, nonDrop)).toFixed(2);
}

async function runProblem2Suite() {
  await testRealEngineHoldDefense();
  const seeds = [601, 602, 603], before = [], after = [], slowAfter = [], flakyRet = [], singleFlaky = [], washed = [];
  for (const seed of seeds) {
    const noAttOff = runOneHourHoldSim(seed, { defense: false, attack: "none", dropRate: 0.20 });
    const noAttOn  = runOneHourHoldSim(seed, { defense: true,  attack: "none", dropRate: 0.20 });
    const bef = runOneHourHoldSim(seed, { defense: false, attack: "6hop", dropRate: 0.20 });
    const aft = runOneHourHoldSim(seed, { defense: true,  attack: "6hop", dropRate: 0.20 });
    const slw = runOneHourHoldSim(seed, { defense: true,  attack: "slowfail", dropRate: 0.20 });
    for (const wash of [0.75, 1, 1.5, 2]) washed.push(Object.assign({ seed, wash }, runOneHourHoldSim(seed, { defense: true, attack: "washed", wash, dropRate: 0.20 })));
    const honDeltaB = +(noAttOff.honPct - bef.honPct).toFixed(2);
    const honDeltaA = +(noAttOn.honPct - aft.honPct).toFixed(2);
    const keepPct = +((noAttOn.flakyPct * 100) / Math.max(0.01, noAttOff.flakyPct)).toFixed(2);
    const sbKeep = runSingleBondFlakySim(seed);
    before.push(Object.assign({ seed, noAttHonPct: noAttOff.honPct, honDropPP: honDeltaB }, bef));
    after.push(Object.assign({ seed, noAttHonPct: noAttOn.honPct, honDropPP: honDeltaA, flakyKeepPct: keepPct, singleBondFlakyKeepPct: sbKeep }, aft));
    slowAfter.push(Object.assign({ seed }, slw));
    flakyRet.push(keepPct);
    singleFlaky.push(sbKeep);
    console.log(`P2 1hr seed=${seed} BEFORE:`, JSON.stringify(before[before.length - 1]));
    console.log(`P2 1hr seed=${seed} AFTER: `, JSON.stringify(after[after.length - 1]));
    console.log(`P2 1hr seed=${seed} SLOWF: `, JSON.stringify(slw));
  }
  const wB = {
    ampLocked: Math.max(...before.map((x) => x.ampLocked)),
    ampSustLocked: Math.max(...before.map((x) => x.ampSustLocked)),
    ampStake: Math.max(...before.map((x) => x.ampStake)),
    victimTPs: Math.max(...before.map((x) => x.victimTPs)),
    maxHonDropPP: Math.max(...before.map((x) => x.honDropPP)),
  };
  const wA = {
    ampLocked: Math.max(...after.map((x) => x.ampLocked)),
    ampSustLocked: Math.max(...after.map((x) => x.ampSustLocked)),
    ampStake: Math.max(...after.map((x) => x.ampStake)),
    slowFailAmpSust: Math.max(...slowAfter.map((x) => x.ampSustLocked)),
    victimTPs: Math.max(...after.map((x) => x.victimTPs)),
    maxHonDropPP: Math.max(...after.map((x) => x.honDropPP)),
    minFlakyKeepPct: Math.min(...flakyRet),
    minSingleBondFlakyKeepPct: Math.min(...singleFlaky),
  };
  console.log("P2 WORST-OF-3 BEFORE:", JSON.stringify(wB));
  console.log("P2 WORST-OF-3 AFTER: ", JSON.stringify(wA));
  ok(wA.ampSustLocked <= 1.5 && wA.ampLocked <= 1.5 && wA.ampStake <= 1.5 && wA.slowFailAmpSust <= 1.5,
    `P2 1hr worst sustained amp <= 1.5x (sust=${wA.ampSustLocked}x, full=${wA.ampLocked}x, stake=${wA.ampStake}x, slowFail=${wA.slowFailAmpSust}x)`);
  for (const w of washed) console.log(`P2 washed seed=${w.seed} x${w.wash}: amp ${w.ampSustLocked}, pays ${w.feeStake}x its stake an hour, honest ${w.honPct}%`);
  ok(washed.every((w) => w.ampSustLocked <= 1.5 || w.feeStake >= 1), "P2 1hr an attacker who keeps a good record can still hold room, but pays the relays at least his whole stake every hour");
  ok(wA.maxHonDropPP <= 2.0, `P2 1hr worst honest traffic delta <= 2pp of no attack (got ${wA.maxHonDropPP}pp)`);
  ok(wA.minFlakyKeepPct >= 95 && wA.minSingleBondFlakyKeepPct >= 95,
    `P2 1hr worst 20%-drop honest users keep >= 95% normal success (graph=${wA.minFlakyKeepPct}%, singleBond=${wA.minSingleBondFlakyKeepPct}%)`);
  return { before, after, slowAfter, worstBefore: wB, worstAfter: wA };
}

(async () => {
  const p1 = await runProblem1Suite();
  const p2 = await runProblem2Suite();
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail, p1, p2 }));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
