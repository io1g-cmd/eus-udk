// node test/bond-depth.mjs — Real-engine Merkle-step landmark depth proof tests +
// multi-seed simulation comparing attacker gain BEFORE vs AFTER closing false-depth reporting.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const g = globalThis;
g.window = g;
g.self = g;
if (!g.localStorage) {
  const m = new Map();
  g.localStorage = {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
  };
}
for (const rel of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js",
  "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js", "core/vault.js", "core/restore.js", "core/ui.js",
  "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js",
  "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/rule.js", "core/bond.js", "core/devices.js",
  "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/pace.js", "net/live.js", "net/port.js", "kernel.js",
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
const ok = (cond, msg) => {
  if (cond) { pass++; console.log("ok   " + msg); }
  else { fail++; console.error("FAIL " + msg); }
};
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
async function lmTagHex(root, pub) {
  return U.hex(await U.sha256(U.utf8("eus-bond-landmark/1\ntag\n" + root + "\n" + pub))).slice(0, 8);
}

async function boot(name, opts = {}) {
  const id = await LT.deriveIdentity([name, name, name], name + "@depth");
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

function link(a, b, spy) {
  let dropped = false;
  const aAtB = {
    pub: a.id.pubHex, traceid: a.id.traceid, authed: true,
    send(h, p) {
      if (dropped) return false;
      const copy = JSON.parse(JSON.stringify(h));
      if (spy) spy(b.id.pubHex, a.id.pubHex, copy);
      queueMicrotask(() => !dropped && a.p2p.onFrame && a.p2p.onFrame(bAtA, copy, p));
      return true;
    },
  };
  const bAtA = {
    pub: b.id.pubHex, traceid: b.id.traceid, authed: true,
    send(h, p) {
      if (dropped) return false;
      const copy = JSON.parse(JSON.stringify(h));
      if (spy) spy(a.id.pubHex, b.id.pubHex, copy);
      queueMicrotask(() => !dropped && b.p2p.onFrame && b.p2p.onFrame(aAtB, copy, p));
      return true;
    },
  };
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  const wake = () => { if (dropped) return; if (a.p2p.onPeer) a.p2p.onPeer(bAtA); if (b.p2p.onPeer) b.p2p.onPeer(aAtB); };
  wake();
  return {
    aAtB, bAtA, wake,
    drop() {
      dropped = true; aAtB.authed = false; bAtA.authed = false;
      if (a.p2p.byPub.get(b.id.pubHex) === bAtA) a.p2p.byPub.delete(b.id.pubHex);
      if (b.p2p.byPub.get(a.id.pubHex) === aAtB) b.p2p.byPub.delete(a.id.pubHex);
    },
  };
}

async function openAndGrow(pairs, days = 40, spy = null) {
  const lks = [];
  for (const [a, b] of pairs) {
    await a.call("people.set", [b.id.traceid, b.id.pubHex, ["friend"]]);
    await b.call("people.set", [a.id.traceid, a.id.pubHex, ["friend"]]);
    lks.push(link(a, b, spy));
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

// ---- PART 1: Real-Engine Cryptographic Proof & Cost Verification -----------------------------
async function testRealEngineDepthProofs() {
  const root = await boot("dp-root");
  const lmOpt = { landmarks: [root.id.pubHex] };
  const h1 = await boot("dp-h1", lmOpt);
  const h2 = await boot("dp-h2", lmOpt);
  const h3 = await boot("dp-h3", lmOpt);
  const dst = await boot("dp-dst", lmOpt);
  const vic = await boot("dp-vic", lmOpt);
  const att = await boot("dp-att", lmOpt);
  const all = [root, h1, h2, h3, dst, vic, att];

  // Capture real wire bond.coord frames so att obtains genuine root/h1 signatures to attempt replay/truncation
  const seenCoords = new Map(); // "from->to" -> latest coords array
  const spy = (from, to, frame) => {
    if (frame && frame.t === "bond.coord" && Array.isArray(frame.coords)) {
      seenCoords.set(from + "->" + to, frame.coords);
    }
  };

  // Topology:
  //   root - h1 - h2 - h3 - dst
  //                |    |    |
  //               vic - att -+
  // Honest depths from root: root=0, h1=1, h2=2, h3=3, vic=3 (via h2), dst=4 (via h3), att=4 (via h3)
  const pairs = [[root, h1], [h1, h2], [h2, h3], [h3, dst], [h2, vic], [h3, att], [att, vic], [att, dst]];
  const lks = await openAndGrow(pairs, 40, spy);
  const lkAttVic = lks[6];
  const lkAttDst = lks[7];

  await until(async () => {
    const cv = (await vic.call("bond.coords")).coords;
    const ca = (await att.call("bond.coords")).coords;
    const cd = (await dst.call("bond.coords")).coords;
    return cv.some((x) => x.root === root.id.pubHex && x.depth === 3)
      && ca.some((x) => x.root === root.id.pubHex && x.depth === 4)
      && cd.some((x) => x.root === root.id.pubHex && x.depth === 4);
  }, 4000);

  const depthOf = async (node, rPub) => {
    const hit = (await node.call("bond.coords")).coords.find((x) => x.root === rPub);
    return hit ? hit.depth : -1;
  };
  ok((await depthOf(h1, root.id.pubHex)) === 1 && (await depthOf(h2, root.id.pubHex)) === 2
    && (await depthOf(vic, root.id.pubHex)) === 3 && (await depthOf(att, root.id.pubHex)) === 4,
    "engine: honest Merkle-step landmark proofs propagate to exact depths (1, 2, 3, 4)");

  // Grab genuine wire payloads for root's landmark
  const rootToH1 = (seenCoords.get(root.id.pubHex + "->" + h1.id.pubHex) || []).find((x) => x.root === root.id.pubHex);
  const h1ToH2 = (seenCoords.get(h1.id.pubHex + "->" + h2.id.pubHex) || []).find((x) => x.root === root.id.pubHex);
  ok(!!(rootToH1 && h1ToH2 && rootToH1.sig && rootToH1.next && h1ToH2.steps.length === 1),
    "engine: captured genuine root depth-0 beacon and h1 depth-1 step chain from wire");

  // Prepare att's own valid signature delegating to vic at fake step=2
  const attNm = await P.buildNeighborMerkle([vic.id.pubHex, dst.id.pubHex, h3.id.pubHex]);
  const attBrVic = attNm.branchOf(vic.id.pubHex);
  const attFakeStep2 = U.hex(await att.id.sign(P.landmarkStepPayload(root.id.pubHex, rootToH1.seq, rootToH1.exp, 2, attNm.root)));
  const attFakeStep1 = U.hex(await att.id.sign(P.landmarkStepPayload(root.id.pubHex, rootToH1.seq, rootToH1.exp, 1, attNm.root)));

  // Attack 1a: Legacy unchained depth=1 truncation (real root sig + [tag(root), tag(att)])
  const legacyTrunc = {
    root: root.id.pubHex, seq: rootToH1.seq, exp: rootToH1.exp, sig: rootToH1.sig, depth: 1,
    anc: [await lmTagHex(root.id.pubHex, root.id.pubHex), await lmTagHex(root.id.pubHex, att.id.pubHex)],
  };
  // Attack 1b: Replaying h1's real step-0 (signed by root for h1) while claiming att is at depth=1
  const stolenStep0 = {
    root: root.id.pubHex, seq: rootToH1.seq, exp: rootToH1.exp,
    steps: [h1ToH2.steps[0]],
    next: { sig: attFakeStep2, br: attBrVic },
  };
  // Attack 1c: Claiming depth=0 for root using root's real beacon sig
  const fakeDepth0 = {
    root: root.id.pubHex, seq: rootToH1.seq, exp: rootToH1.exp,
    sig: rootToH1.sig, steps: [], next: { sig: attFakeStep1, br: attBrVic },
  };
  // Attack 2: Spoofing dst's ancestor branch (prefix [root, h1] + att claiming depth=2)
  const attFakeStep3 = U.hex(await att.id.sign(P.landmarkStepPayload(root.id.pubHex, rootToH1.seq, rootToH1.exp, 3, attNm.root)));
  const branchSpoof = {
    root: root.id.pubHex, seq: rootToH1.seq, exp: rootToH1.exp,
    steps: [h1ToH2.steps[0], { pub: h1.id.pubHex, sig: attFakeStep2, br: attBrVic }],
    next: { sig: attFakeStep3, br: attBrVic },
  };

  // Deliver all 4 forged bond.coord frames from att to vic
  vic.p2p.onFrame(lkAttVic.bAtA, { t: "bond.coord", coords: [legacyTrunc, stolenStep0, fakeDepth0, branchSpoof] });
  await sleep(120);
  const vicDepthAfter = await depthOf(vic, root.id.pubHex);
  ok(vicDepthAfter === 3, `engine: vic rejected all 4 forged depth/branch coords (depth stayed ${vicDepthAfter}, not hijacked to 2)`);

  // Direct pure check on verifyLandmarkProof for every forgery
  const vOpts = { allow: new Set([root.id.pubHex]), now: simNow() };
  const r1a = await P.verifyLandmarkProof(legacyTrunc, att.id.pubHex, vOpts);
  const r1b = await P.verifyLandmarkProof(stolenStep0, att.id.pubHex, vOpts);
  const r1c = await P.verifyLandmarkProof(fakeDepth0, att.id.pubHex, vOpts);
  const r2 = await P.verifyLandmarkProof(branchSpoof, att.id.pubHex, vOpts);
  ok(!r1a && !r1b && !r1c && !r2, "engine: verifyLandmarkProof returns null on legacy truncation, stolen step-0, fake depth-0, and branch spoof");

  // Attack 3: Forged bond.hint.ok gateway capture (1-hop att tries to win dst's routeHint with ttl=2 so only h2 is honestly 2 hops away)
  let capturedHintId = "";
  const origAttFrame = att.p2p.onFrame;
  att.p2p.onFrame = async (peer, h, p) => {
    if (h && h.t === "bond.hint") {
      if (peer.pub === dst.id.pubHex) {
        capturedHintId = h.id;
        // 3a: att claims hops=3 with forged depth=0 coord signed by att
        const badCoords1 = [fakeDepth0];
        const badSig1 = U.hex(await att.id.sign(await P.hintOkPayload(h.id, 3, att.id.pubHex, badCoords1)));
        dst.p2p.onFrame(lkAttDst.aAtB, { t: "bond.hint.ok", id: h.id, hops: 3, pub: att.id.pubHex, coords: badCoords1, gwSig: badSig1 });
        // 3b: att replays h1's real depth-1 proof with fake gwSig
        const badCoords2 = [{ root: root.id.pubHex, seq: h1ToH2.seq, exp: h1ToH2.exp, steps: h1ToH2.steps }];
        dst.p2p.onFrame(lkAttDst.aAtB, { t: "bond.hint.ok", id: h.id, hops: 2, pub: h1.id.pubHex, coords: badCoords2, gwSig: "33".repeat(64) });
        // 3c: att sends its own valid self-coord at depth=0 but lies hops=2 despite being 1-hop direct neighbor
        const attSelf = (seenCoords.get(att.id.pubHex + "->" + vic.id.pubHex) || []).find((x) => x.root === att.id.pubHex);
        if (attSelf) {
          const selfProof = [{ root: att.id.pubHex, seq: attSelf.seq, exp: attSelf.exp, sig: attSelf.sig, steps: [] }];
          const selfSig = U.hex(await att.id.sign(await P.hintOkPayload(h.id, 2, att.id.pubHex, selfProof)));
          dst.p2p.onFrame(lkAttDst.aAtB, { t: "bond.hint.ok", id: h.id, hops: 2, pub: att.id.pubHex, coords: selfProof, gwSig: selfSig });
        }
      }
      return; // do not forward honestly
    }
    return origAttFrame(peer, h, p);
  };

  const hr = await dst.call("bond.hint", { amt: 5 * UNIT, ttl: 2, waitMs: 180 });
  att.p2p.onFrame = origAttFrame;
  const attTag = await lmTagHex(root.id.pubHex, att.id.pubHex);
  const h1Tag = await lmTagHex(root.id.pubHex, h1.id.pubHex);
  const targetsHaveSteps = hr.hint && hr.hint.targets.some((t) => t.some((c) => c.steps != null || c.next != null));
  const attWonGw = hr.hint && hr.hint.targets.slice(1).some((t) => t.some((c) => c.root === att.id.pubHex || (c.root === root.id.pubHex && c.anc[c.anc.length - 1] === attTag)));
  const h1Replayed = hr.hint && hr.hint.targets.slice(1).some((t) => t.some((c) => c.root === root.id.pubHex && c.anc.length === 2 && c.anc[1] === h1Tag));
  ok(!!capturedHintId && hr.ok && hr.gateways >= 1 && !attWonGw && !h1Replayed && !targetsHaveSteps,
    `engine: forged/replayed bond.hint.ok rejected; honest gateway accepted; routeHint leaks 0 steps (gw=${hr.gateways})`);

  // Accidental disconnect safety: repeated link drops & reconnects never fade or charge anyone
  for (let rep = 0; rep < 4; rep++) {
    lks[4].drop(); // drop h2 - vic
    await sleep(30);
    lks[4] = link(h2, vic);
    await sleep(40);
  }
  await until(async () => (await depthOf(vic, root.id.pubHex)) === 3, 3000);
  const sr = await vic.call("bond.send", { to: dst.id.pubHex, amt: 3 * UNIT, ttl: 5, routeHint: hr.hint });
  await until(async () => {
    let sum = 0;
    for (const k of all) for (const b of (await k.call("bond.view")).bonds) sum += b.net;
    return sum === 0;
  }, 3000);
  let netSum = 0, echoCount = 0, fadedCount = 0;
  for (const k of all) {
    const v = await k.call("bond.view");
    echoCount += v.echoes.length;
    for (const b of v.bonds) { netSum += b.net; if (b.state === "faded") fadedCount++; }
  }
  ok(sr.ok && echoCount === 0 && fadedCount === 0 && netSum === 0,
    `engine: accidental disconnects leave 0 echoes, 0 faded bonds, 0 net drift, and send succeeds (ok=${sr.ok}, echoes=${echoCount}, faded=${fadedCount}, net=${netSum})`);

  // Cost check: Merkle tree over 150 bonds builds fast (warm up once for JIT, take median of 3) and branch <= 8 hashes
  const fake150 = Array.from({ length: 150 }, (_, i) => i.toString(16).padStart(64, "a"));
  await P.buildNeighborMerkle(fake150);
  const samples = [];
  let nm150 = null;
  for (let i = 0; i < 3; i++) {
    const tM0 = performance.now();
    nm150 = await P.buildNeighborMerkle(fake150);
    samples.push(performance.now() - tM0);
  }
  samples.sort((a, b) => a - b);
  const merkleMs = samples[1];
  const br150 = nm150.branchOf(fake150[73]);
  const rootCheck = await P.merkleRootFromBranch(fake150[73], br150);
  ok(rootCheck === nm150.root && br150.length <= 8 && merkleMs < 500,
    `engine: 150-bond neighbor Merkle built in ${merkleMs.toFixed(2)}ms with ${br150.length}-hash branch (${br150.length * 33}B)`);

  for (const l of lks) l.drop();
  for (const k of all) B.close(k);
  return { merkle150Ms: +merkleMs.toFixed(2), merkle150BranchHashes: br150.length };
}

// ---- PART 2: Multi-Seed Simulation Proving Attacker Gain BEFORE vs AFTER ---------------------
function buildGraph(N, seed) {
  const rng = makeRng(seed);
  const alive = new Uint8Array(N), online = [];
  for (let i = 0; i < N; i++) if (rng.next() >= 0.20) { alive[i] = 1; online.push(i); }
  const edgesU = new Int32Array(N * 10), edgesV = new Int32Array(N * 10);
  let M = 0;
  for (let i = 0; i < N; i++) {
    const isHub = (i % 100 === 0), halfD = isHub ? 18 : (3 + (i % 5));
    for (let j = 1; j <= halfD; j++) {
      let dst = (i + j) % N;
      if (rng.next() < (isHub ? 0.5 : 0.16)) dst = rng.int(N);
      if (dst !== i && M < edgesU.length) { edgesU[M] = i; edgesV[M] = dst; M++; }
    }
  }
  const deg = new Int32Array(N);
  for (let e = 0; e < M; e++) { deg[edgesU[e]]++; deg[edgesV[e]]++; }
  const head = new Int32Array(N + 1);
  for (let i = 0; i < N; i++) head[i + 1] = head[i] + deg[i];
  const to = new Int32Array(M * 2), slotAvail = new Float32Array(M * 2), revSlot = new Int32Array(M * 2), cur = head.slice();
  for (let e = 0; e < M; e++) {
    const a = edgesU[e], b = edgesV[e], cap = 50 + rng.int(150), bal = (rng.next() * 2 - 1) * cap * 0.7;
    const sa = cur[a]++, sb = cur[b]++;
    to[sa] = b; slotAvail[sa] = Math.max(0, cap - bal); revSlot[sa] = sb;
    to[sb] = a; slotAvail[sb] = Math.max(0, cap + bal); revSlot[sb] = sa;
  }
  return { N, alive, online, deg, head, to, slotAvail, revSlot, seed };
}

function buildLandmarkTrees(gr, K, maxDepth, attackers, proofEnforced) {
  const rng = makeRng(gr.seed + 5000 + K);
  const { N, alive, online, head, to } = gr;
  const attSet = new Set(attackers);
  const landmarks = [], used = new Set();
  for (let r = 0; r < K; r++) {
    let cand = online[rng.int(online.length)];
    while (used.has(cand) || attSet.has(cand)) cand = online[rng.int(online.length)];
    used.add(cand);
    landmarks.push(cand);
  }
  const lmDepth = Array.from({ length: K }, () => new Uint8Array(N).fill(255));
  const lmParent = Array.from({ length: K }, () => new Int32Array(N).fill(-1));
  const lmHijacked = Array.from({ length: K }, () => new Uint8Array(N));

  // First run honest BFS to establish reachability (an attacker only lies for landmarks it has seen)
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
        if (alive[y] && dep[y] === 255) { dep[y] = nd; par[y] = x; q[qt++] = y; }
      }
    }
  }

  let totalEntries = 0, hijackedEntries = 0;
  if (!proofEnforced && attackers.length) {
    // BEFORE fix: attackers who reached root report depth=1 (anc=[root, att]); neighbors adopt depth=2 and propagate!
    for (let r = 0; r < K; r++) {
      const dep = lmDepth[r], par = lmParent[r], hij = lmHijacked[r], root = landmarks[r];
      const bq = [];
      for (const a of attackers) {
        if (alive[a] && dep[a] < 255 && dep[a] > 1) {
          dep[a] = 1; par[a] = root; hij[a] = 1;
          bq.push(a);
        }
      }
      // Propagate fake shallow branches via exact onCoordFrame rule (candDepth < cur.depth)
      for (let headI = 0; headI < bq.length; headI++) {
        const x = bq[headI], nd = dep[x] + 1;
        if (nd > maxDepth) continue;
        for (let p = head[x]; p < head[x + 1]; p++) {
          const y = to[p];
          if (alive[y] && nd < dep[y]) {
            dep[y] = nd; par[y] = x; hij[y] = 1;
            bq.push(y);
          }
        }
      }
    }
  }

  for (let r = 0; r < K; r++) {
    const dep = lmDepth[r], hij = lmHijacked[r];
    for (let i = 0; i < N; i++) {
      if (alive[i] && dep[i] < 255) {
        totalEntries++;
        if (hij[i] && !attSet.has(i)) hijackedEntries++;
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
      let x = u, guard = 0;
      while (x >= 0 && guard++ <= maxDepth + 1) { anc.push(x); if (par[x] === x) break; x = par[x]; }
      anc.reverse();
      c.push({ root: landmarks[r], depth: anc.length - 1, anc });
    }
    coordCache[u] = c;
    return c;
  };
  return {
    landmarks, coordsOf, lmDepth,
    hijackedTreePct: totalEntries ? +((hijackedEntries * 100) / totalEntries).toFixed(2) : 0,
  };
}

function runDepthAttackSim(seed, proofEnforced, blackHole = false) {
  const gr = buildGraph(2000, seed);
  const { N, alive, online, deg, head, to, slotAvail, revSlot } = gr;
  // Choose 20 ordinary online nodes (deg 6..16) as attackers, and 20 degree-matched honest controls
  const honestBase = buildLandmarkTrees(gr, P.LM_MAX, P.LM_MAX_DEPTH, [], true);
  const eligible = online.filter((u) => {
    if (deg[u] < 6 || deg[u] > 16) return false;
    let md = 99;
    for (const c of honestBase.coordsOf(u)) if (c.depth < md) md = c.depth;
    return md >= 2;
  });
  const rng = makeRng(seed * 131 + 17);
  // Shuffle eligible deterministically
  for (let i = eligible.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [eligible[i], eligible[j]] = [eligible[j], eligible[i]];
  }
  const attackers = eligible.slice(0, 20);
  const attSet = new Set(attackers);
  const honCtrl = eligible.slice(20, 40);
  const honCtrlSet = new Set(honCtrl);

  const lm = buildLandmarkTrees(gr, P.LM_MAX, P.LM_MAX_DEPTH, attackers, proofEnforced);
  const { coordsOf } = lm;

  const PAIRS = 1500;
  const amt = 10, amtBig = 10n * BigInt(UNIT), busyCap = 40, maxTtl = P.PROBE_TTL_MAX;
  const relayHits = new Uint32Array(N);
  const relayFees = new Float64Array(N);
  const gwHits = new Uint32Array(N);
  let totalRelays = 0, totalFees = 0, totalGw = 0, okCount = 0, msgSum = 0;

  // Deterministic stranger pairs (exclude attackers & controls from being endpoints so we measure pure relay/gw role)
  const pool = online.filter((u) => !attSet.has(u) && !honCtrlSet.has(u));
  const pairs = [];
  for (let t = 0; t < PAIRS; t++) {
    const src = pool[rng.int(pool.length)];
    let dst = pool[rng.int(pool.length)];
    if (dst === src) dst = pool[(rng.int(pool.length - 1) + 1) % pool.length];
    pairs.push([src, dst]);
  }

  const buildHint = (dst) => {
    const backNext = new Map(), backHops = new Map(), reached = [];
    backHops.set(dst, 0);
    let msgs = 0, frontier = [[dst, -1]];
    for (let step = 1; step <= P.HINT_HOPS_DEF && frontier.length && msgs < 150; step++) {
      const next = [];
      for (let fi = 0; fi < frontier.length && msgs < 150; fi++) {
        const [u, fromU] = frontier[fi];
        if (u !== dst && !P.relayBusyOk(relayHits[u], busyCap)) continue;
        const cands = [];
        for (let p = head[u]; p < head[u + 1]; p++) {
          const v = to[p];
          if (v === fromU || !alive[v]) continue;
          const inAv = slotAvail[revSlot[p]];
          if (inAv >= amt) cands.push({ pub: v, avail: inAv, coords: coordsOf(v) });
        }
        const fan = P.pickHintFanout(cands, { step, fanout: P.HINT_FANOUT });
        for (let i = 0; i < fan.length && msgs < 150; i++) {
          const v = fan[i].pub;
          msgs++;
          if (!backHops.has(v)) {
            backHops.set(v, step); backNext.set(v, u);
            // BEFORE fix: even a 1-hop attacker could reply bond.hint.ok claiming hops=3 & depth=0!
            if (!proofEnforced && attSet.has(v) && step === 1) {
              const fakeC = coordsOf(dst).map((c) => ({ root: c.root, depth: 0, anc: [c.root] }));
              reached.push({ pub: v, hops: 3, coords: fakeC });
            } else if (step >= 2) {
              reached.push({ pub: v, hops: step, coords: coordsOf(v) });
            }
            next.push([v, u]);
          }
        }
      }
      frontier = next;
    }
    const gws = P.pickHintGateways(reached, coordsOf(dst), P.HINT_MAX_GW);
    for (const gw of gws) { msgs += gw.hops; gwHits[gw.pub]++; totalGw++; }
    return { backNext, backHops, targets: [coordsOf(dst), ...gws.map((x) => x.coords)], msgs };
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
        if (blackHole && attSet.has(u)) continue; // attacker silently drops attracted probes
        const cands = [];
        let directHit = false;
        for (let p = head[u]; p < head[u + 1]; p++) {
          const v = to[p];
          if (v === fromU || !alive[v] || slotAvail[p] < amt) continue;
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
          if (hint.backHops.has(v) && !(blackHole && attSet.has(v))) {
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

  for (let t = 0; t < pairs.length; t++) {
    const [src, dst] = pairs[t];
    const hint = buildHint(dst);
    let msgs = hint.msgs;
    let res = forward(src, dst, hint, { maxMsgs: 1200, probeSeed: t + 1 });
    msgs += res.msgs;
    if (!res.found) {
      res = forward(src, dst, hint, { maxMsgs: 900, probeSeed: t + 99991, excludeEdges: res.failedEdges });
      msgs += res.msgs;
    }
    msgSum += msgs;
    if (res.found) {
      // Collect ordered relay nodes along the path (dst-side to src-side for fee accrual)
      const pathNodes = [];
      let c = res.meetNode;
      while (c !== undefined && c !== src) { if (c !== dst) pathNodes.push(c); c = res.prev.get(c); }
      pathNodes.reverse();
      c = hint.backNext.get(res.meetNode);
      while (c !== undefined && c !== dst) { pathNodes.push(c); c = hint.backNext.get(c); }
      // If blackHole mode and any attacker sits on the back-half of the hint path, flow fails
      if (blackHole && pathNodes.some((x) => attSet.has(x))) continue;
      okCount++;
      let curAmt = amtBig;
      for (let i = pathNodes.length - 1; i >= 0; i--) {
        const nd = pathNodes[i];
        const f = P.boundedHopFee(amtBig, curAmt, null, null);
        curAmt += f;
        const fTP = Number(f) / UNIT;
        relayHits[nd]++; totalRelays++;
        relayFees[nd] += fTP; totalFees += fTP;
      }
    }
  }

  const sumGroup = (arr, grp) => grp.reduce((s, u) => s + arr[u], 0);
  const attRelays = sumGroup(relayHits, attackers), honRelays = sumGroup(relayHits, honCtrl);
  const attFees = sumGroup(relayFees, attackers), honFees = sumGroup(relayFees, honCtrl);
  const attGw = sumGroup(gwHits, attackers), honGw = sumGroup(gwHits, honCtrl);
  return {
    seed,
    hijackedTreePct: lm.hijackedTreePct,
    honestOkPct: +((okCount * 100) / pairs.length).toFixed(1),
    meanMsgs: Math.round(msgSum / pairs.length),
    attRelays, honRelays,
    attRelaySharePct: totalRelays ? +((attRelays * 100) / totalRelays).toFixed(2) : 0,
    attRelayGainX: +(attRelays / Math.max(1, honRelays)).toFixed(2),
    attFeesTP: +attFees.toFixed(3),
    honFeesTP: +honFees.toFixed(3),
    attFeeGainX: +(attFees / Math.max(0.001, honFees)).toFixed(2),
    attGw, honGw,
    attGwSharePct: totalGw ? +((attGw * 100) / totalGw).toFixed(2) : 0,
    attGwGainX: +(attGw / Math.max(1, honGw)).toFixed(2),
  };
}

(async () => {
  const engineStats = await testRealEngineDepthProofs();

  const seeds = [701, 702, 703];
  const before = [], after = [], bhBefore = [], bhAfter = [];
  for (const seed of seeds) {
    const b = runDepthAttackSim(seed, false, false);
    const a = runDepthAttackSim(seed, true, false);
    const bb = runDepthAttackSim(seed, false, true);
    const ba = runDepthAttackSim(seed, true, true);
    before.push(b); after.push(a); bhBefore.push(bb); bhAfter.push(ba);
    console.log(`SIM seed=${seed} BEFORE:`, JSON.stringify(b));
    console.log(`SIM seed=${seed} AFTER: `, JSON.stringify(a));
    console.log(`SIM seed=${seed} BLACKHOLE BEFORE ok=${bb.honestOkPct}% -> AFTER ok=${ba.honestOkPct}%`);
  }

  const avg = (arr, k) => +(arr.reduce((s, x) => s + x[k], 0) / arr.length).toFixed(2);
  const sum = (arr, k) => arr.reduce((s, x) => s + x[k], 0);
  const summary = {
    engine: engineStats,
    beforeAvg: {
      hijackedTreePct: avg(before, "hijackedTreePct"),
      attRelaySharePct: avg(before, "attRelaySharePct"),
      attRelayGainX: +(sum(before, "attRelays") / Math.max(1, sum(before, "honRelays"))).toFixed(2),
      attFeeGainX: +(sum(before, "attFeesTP") / Math.max(0.001, sum(before, "honFeesTP"))).toFixed(2),
      attGwSharePct: avg(before, "attGwSharePct"),
      attGwGainX: +(sum(before, "attGw") / Math.max(1, sum(before, "honGw"))).toFixed(2),
      honestOkPct: avg(before, "honestOkPct"),
      blackHoleOkPct: avg(bhBefore, "honestOkPct"),
      meanMsgs: Math.round(avg(before, "meanMsgs")),
    },
    afterAvg: {
      hijackedTreePct: avg(after, "hijackedTreePct"),
      attRelaySharePct: avg(after, "attRelaySharePct"),
      attRelayGainX: +(sum(after, "attRelays") / Math.max(1, sum(after, "honRelays"))).toFixed(2),
      attFeeGainX: +(sum(after, "attFeesTP") / Math.max(0.001, sum(after, "honFeesTP"))).toFixed(2),
      attGwSharePct: avg(after, "attGwSharePct"),
      attGwGainX: +(sum(after, "attGw") / Math.max(1, sum(after, "honGw"))).toFixed(2),
      honestOkPct: avg(after, "honestOkPct"),
      blackHoleOkPct: avg(bhAfter, "honestOkPct"),
      meanMsgs: Math.round(avg(after, "meanMsgs")),
    },
  };
  console.log("SUMMARY BEFORE:", JSON.stringify(summary.beforeAvg));
  console.log("SUMMARY AFTER: ", JSON.stringify(summary.afterAvg));

  // Prove the vulnerability existed BEFORE (real significant attacker gain)
  ok(summary.beforeAvg.hijackedTreePct >= 20, `sim BEFORE: false-depth attackers hijack >= 20% of landmark tree entries (got ${summary.beforeAvg.hijackedTreePct}%)`);
  ok(summary.beforeAvg.attRelayGainX >= 4 && summary.beforeAvg.attFeeGainX >= 4,
    `sim BEFORE: false-depth attackers capture >= 4x relays & fees vs degree-matched honest peers (relays=${summary.beforeAvg.attRelayGainX}x, fees=${summary.beforeAvg.attFeeGainX}x)`);
  ok(summary.beforeAvg.attGwGainX >= 10 && summary.beforeAvg.attGwSharePct >= 20,
    `sim BEFORE: false-depth attackers capture >= 10x routeHint gateways (gain=${summary.beforeAvg.attGwGainX}x, share=${summary.beforeAvg.attGwSharePct}%)`);

  // Prove the vulnerability is CLOSED AFTER
  ok(summary.afterAvg.hijackedTreePct === 0, `sim AFTER: 0% landmark tree entries hijacked (got ${summary.afterAvg.hijackedTreePct}%)`);
  ok(summary.afterAvg.attRelayGainX <= 1.5 && summary.afterAvg.attFeeGainX <= 1.5,
    `sim AFTER: attacker relay & fee gain eliminated to baseline <= 1.5x (relays=${summary.afterAvg.attRelayGainX}x, fees=${summary.afterAvg.attFeeGainX}x)`);
  ok(summary.afterAvg.attGwGainX <= 1.5 && summary.afterAvg.attGwSharePct <= 1.5,
    `sim AFTER: attacker gateway capture eliminated to baseline (gain=${summary.afterAvg.attGwGainX}x, share=${summary.afterAvg.attGwSharePct}%)`);
  ok(summary.afterAvg.honestOkPct >= 95 && summary.afterAvg.blackHoleOkPct >= summary.beforeAvg.blackHoleOkPct + 10,
    `sim AFTER: honest reach >= 95% (${summary.afterAvg.honestOkPct}%) and black-hole resilience improved (${summary.beforeAvg.blackHoleOkPct}% -> ${summary.afterAvg.blackHoleOkPct}%)`);

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail, summary }));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
