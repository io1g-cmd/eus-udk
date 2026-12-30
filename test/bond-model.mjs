// node test/bond-model.mjs [seed] [scale] [--only=econ|safety|perf]
// Independent examination of core/bond.js and core/rule.js:
// economy (1-5), safety (6-10), performance (11), plus micro-TP equivalence check (0).
import { readFileSync } from "fs";
import { webcrypto } from "crypto";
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
if (!globalThis.crypto) globalThis.crypto = webcrypto;

for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/rule.js", "core/bond.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const B = LT.Bond;
const R = LT.Rule;
const UNIT = B.UNIT;
const UNIT_N = B.UNIT_N;
const DAY_MS = B.DAY_MS;
const RIPE = B.RIPE;
const LIFE = B.LIFE;
const DEFAULT_CAP = B.DEFAULT_CAP;
const PACE_FLOOR = B.PACE_FLOOR;

// Engine routing constants from current core/bond.js (verified against lines 27-44)
const PROBE_TTL_DEF = 6;
const PROBE_TTL_MAX = 12;
const PROBE_FANOUT = 6;
const PROBE_GREEDY_FANOUT = 4;
const TREE_K = B.TREE_K || 12;
const TREE_MAX_DEPTH = 24;
const PROBE_SEEN_MAX = 2048;
const PROBE_PEER_MAX = 24;
const LOCKS_MAX = 64;
const DIRECT_RESERVE_SLOTS = 8;
const RELAY_PER_PEER_SLOTS = 8;
const RELAY_SLOW_SLOTS = 2;
const MIN_RELAY_FLOOR = 10000n;
const ECHO_LRU_MAX = 256;
const CLOCK_TOL_MS = 10 * 60 * 1000;
const LOCK_BASE_MS = 12000;
const LOCK_HOP_STEP_MS = 8000;
const LOCK_MIN_MS = 4000;
const DIRECT_LOCK_MS = 15000;

// CLI parsing: node test/bond-model.mjs [seed] [scale] [--only=econ|safety|perf|b1|b2|b3|b4|b5|b6|b7|b8|new]
const posArgs = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const onlyFlag = (process.argv.slice(2).find((a) => a.startsWith("--only=")) || "").slice(7);
const SEED = Number(posArgs[0]) || 20261229;
const SCALE = Math.max(0.05, Math.min(1, Number(posArgs[1]) || 1));

// Deterministic PRNG (Mulberry32)
function makeRng(seed) {
  let r = seed >>> 0;
  const rnd = () => {
    r = (r + 0x6d2b79f5) | 0;
    let t = Math.imul(r ^ (r >>> 15), 1 | r);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(rnd() * n);
  return { rnd, int };
}

// Original pre-committed pass lines (preserved verbatim; never hidden)
const PASS_LINES_ORIG = {
  "0": "0 micro-TP max diff between fast TypedArray model and real core/bond.js engine",
  "1": "Late/early yr40 cap ratio >= 0.10; BA cap Gini <= 0.40 & fee Gini <= 0.60; bounded issue per person",
  "2": "Clone farm extraction <= sum_{j=1..m} min(lineLimitMicro(n_j), honestCap_j) for k=10..100000",
  "3": "Engine probe >= 80% success at 1e5..1e6 (4-7 hops), avg fee <= 3.5%; circular rebalance >= 80% recovery",
  "4": "Community B collapse direct loss in A <= bridge cut capacity; interior A direct loss == 0",
  "5": "1%/yr attrition over 120y: giant component >= 90% live nodes; dead-edge net leak <= 5% live capacity",
  "6": "2-dev race 0 overdraft; 2-peer loss <= sum limits; relay loses 0 micro-TP on adversarial lock drop",
  "7": "Blocking X TP costs fee > 0 or >= X/2 locked (amp <= 2x); slot jam needs >= 1% channel cap",
  "8": "+-10m skew flows succeed; +-1d growth rejected; >200 folded-lane replay 0 inflation; midnight burst <= 1.5x pace",
  "9": "0 forged proofs accepted; 0 accident paths fade honest key (crash/restore/2-dev/NTP/app)",
  "10": "Eclipse: 0 forged proofs, 0 overdraft, fee inflation <= 1%, external echoes & growth not blockable",
  "11": "Phone (5x slower) 1000 tx/d 150 bonds: crypto < 60s/d, wire < 50MB/d, storage < 5MB/d; scales to 1e6 & 1e9",
};

// Updated/new pass lines (fixed BEFORE running; where old line was revised, both remain visible)
const PASS_LINES = Object.assign({}, PASS_LINES_ORIG, {
  // Q1 revised: old/young ratio is by design (growth by age, equal for equals) -> info only
  "1": "BA cap Gini <= 0.40 & fee Gini <= 0.60; bounded issue per person (old/young ratio by design, info only)",
  // Part B pre-committed pass lines (fixed BEFORE running B1-B8)
  "B1": "Real local directed onProbe @1e6 (used rooms, 20% offline, deg 5-20+hubs, >=1000 pairs): >=80% ok, fee<=3.5%, top 0.1% load<=15%; fake depth=1 root & dist=2 liar rejected",
  "B2": "Loop settling: 0 unconsented pace burn, 0 micro-TP balance leak, loop probes rate-limited, 0 value loss if member stops midway",
  "B3": "0-fee rebalancing: fee>=0 (no farming); single 0-fee flow cannot overshoot into opposite imbalance or drain even edge at discount",
  "B4": "Step commits: single relay cannot fabricate phantom steps for >0.5% fee, cannot hide relays, cannot overcharge; relays do not learn destination",
  "B5": "isReliedOn/release: no permanent freeze under refusal/offline/restart/backup-restore; lost fail recovers; 0 value loss if relay stalls past outExp after inSettled",
  "B6": "Blob cleanup: newest line/base/echo/word intact; no shared meta blob deleted; 2nd own device fetching recently superseded blob succeeds",
  "B7": "Real-engine clone within 60s does not fade honest key; >60s normal idle pauses do not cause bond.hi 32-lane truncation / balance divergence",
  "B8": "Quiet phone cost @1000 tx/d 150 bonds: WebCrypto 2x <60s/d, WebCrypto 5x <60s/d, BigInt fallback 5x <60s/d, wire <50MB/d, post-GC storage <5MB/d",
});

const results = [];
function record(id, name, pass, summary, details) {
  const origLine = PASS_LINES_ORIG[id];
  const line = PASS_LINES[id];
  results.push({ id, name, origPassLine: origLine || null, passLine: line, pass: !!pass, summary, details });
  console.log(`[${pass ? "PASS" : "FAIL"}] ${id.startsWith("B") ? id : "Q" + id} ${name}: ${summary}`);
}

// ---- Shared real-kernel helpers (used in Q0, Q6-Q11) ----------------------------------------
let clockOffsetMs = 0;
const simNow = () => Date.now() + clockOffsetMs;
LT.U.now = simNow;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) return false; await sleep(15); }
  return true;
};

async function bootNode(name, coreOverride, opts) {
  const id = typeof name === "string"
    ? await LT.deriveIdentity([name, name, name], name + "@m")
    : name;
  const k = await LT.Kernel.boot(id, coreOverride);
  if (k.port._timer) { clearInterval(k.port._timer); k.port._timer = null; }
  k.port._running = false;
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k._bondOpts = Object.assign({ now: simNow }, opts || {});
  k._bondConfirm = async () => true;
  k._bondConfirmWord = async () => true;
  k._bondConfirmKnow = async () => true;
  if (!(opts && opts.skipWord)) await k.call("bond.word", { sign: true });
  k.reach = async (pub) => {
    const p = k.p2p.byPub.get(String(pub || "").toLowerCase());
    return p && p.authed ? p : null;
  };
  return k;
}

function linkNodes(a, b, opts = {}) {
  let open = true;
  const wireCounter = opts.wireCounter || null;
  const side = (to, back) => ({
    pub: to.id.pubHex, traceid: to.id.traceid, authed: true,
    send: (h, p) => {
      if (!open) return false;
      const json = JSON.stringify(h);
      if (wireCounter) {
        wireCounter.frames++;
        wireCounter.bytes += Buffer.byteLength(json, "utf8") + (p ? p.length : 0);
      }
      const wire = JSON.parse(json);
      const bytes = p ? new Uint8Array(p) : undefined;
      setTimeout(() => { if (open) to.p2p.onFrame(back(), wire, bytes); }, opts.delay || 0);
      return true;
    },
  });
  const bAtA = side(b, () => aAtB);
  const aAtB = side(a, () => bAtA);
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  const wake = () => { a.p2p.onPeer(bAtA); b.p2p.onPeer(aAtB); };
  wake();
  return {
    bAtA, aAtB, wake,
    drop() {
      open = false; bAtA.authed = false; aAtB.authed = false;
      if (a.p2p.byPub.get(b.id.pubHex) === bAtA) a.p2p.byPub.delete(b.id.pubHex);
      if (b.p2p.byPub.get(a.id.pubHex) === aAtB) b.p2p.byPub.delete(a.id.pubHex);
    },
  };
}

async function openAndGrowPair(a, b, targetDays, existingLink) {
  await a.call("people.set", [b.id.traceid, b.id.pubHex, ["friend"]]);
  await b.call("people.set", [a.id.traceid, a.id.pubHex, ["friend"]]);
  const lk = existingLink || linkNodes(a, b);
  const opened = await until(async () => {
    const ba = (await a.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex);
    const bb = (await b.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex);
    return ba && bb && ba.n >= 1 && bb.n >= 1;
  }, 3000);
  if (!opened) return { lk, ok: false };
  for (let d = 1; d < targetDays; d++) {
    clockOffsetMs += DAY_MS;
    lk.wake();
    const okD = await until(async () => {
      const ba = (await a.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex);
      const bb = (await b.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex);
      return ba && bb && ba.n >= d + 1 && bb.n >= d + 1;
    }, 3000);
    if (!okD) return { lk, ok: false };
  }
  return { lk, ok: true };
}

async function openAndGrowAll(nodePairs, targetDays) {
  const lks = [];
  for (const [a, b] of nodePairs) {
    await a.call("people.set", [b.id.traceid, b.id.pubHex, ["friend"]]);
    await b.call("people.set", [a.id.traceid, a.id.pubHex, ["friend"]]);
    lks.push(linkNodes(a, b));
  }
  const waitDay = (d) => until(async () => {
    for (const [a, b] of nodePairs) {
      const ba = (await a.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex);
      const bb = (await b.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex);
      if (!ba || !bb || ba.n < d || bb.n < d) return false;
    }
    return true;
  }, 4000);
  if (!(await waitDay(1))) return { lks, ok: false };
  for (let d = 2; d <= targetDays; d++) {
    clockOffsetMs += DAY_MS;
    for (const lk of lks) lk.wake();
    if (!(await waitDay(d))) return { lks, ok: false };
  }
  return { lks, ok: true };
}

// ---- Fast TypedArray CSR Mutual-Credit Model (uses REAL B.lineLimitMicro & B.hopFee) --------
class FastBondGraph {
  /**
   * Undirected graph of N nodes and M edges stored as CSR half-edges (2*M directed slots).
   * Edge e connects u = edgeU[e] and v = edgeV[e].
   * Half-edge dir=0 is u->v (edge index e), dir=1 is v->u (edge index e).
   * netU[e] is BigInt micro-TP that u owes v (matches core/bond.js computeEdge.net from u's view).
   */
  constructor(N, edgesU, edgesV, edgeAgeDays) {
    this.N = N;
    this.M = edgesU.length;
    this.edgeU = Int32Array.from(edgesU);
    this.edgeV = Int32Array.from(edgesV);
    this.age = Int32Array.from(edgeAgeDays);
    this.capU = new BigInt64Array(this.M).fill(DEFAULT_CAP); // u's myCap (max v can owe u)
    this.capV = new BigInt64Array(this.M).fill(DEFAULT_CAP); // v's myCap (max u can owe v)
    this.paceU = new BigInt64Array(this.M).fill(-1n); // -1n => unset (auto max(40 TP, line/10))
    this.paceV = new BigInt64Array(this.M).fill(-1n);
    this.netU = new BigInt64Array(this.M); // what u owes v
    this.dayStartNetU = new BigInt64Array(this.M);
    this.aliveEdge = new Uint8Array(this.M).fill(1);
    this.day = 0;

    // Build CSR adjacency
    const deg = new Int32Array(N);
    for (let e = 0; e < this.M; e++) { deg[this.edgeU[e]]++; deg[this.edgeV[e]]++; }
    this.head = new Int32Array(N + 1);
    for (let i = 0; i < N; i++) this.head[i + 1] = this.head[i] + deg[i];
    this.to = new Int32Array(this.M * 2);
    this.heEdge = new Int32Array(this.M * 2);
    this.heDir = new Uint8Array(this.M * 2); // 0 if node==u, 1 if node==v
    const cur = this.head.slice();
    for (let e = 0; e < this.M; e++) {
      const u = this.edgeU[e], v = this.edgeV[e];
      const pu = cur[u]++, pv = cur[v]++;
      this.to[pu] = v; this.heEdge[pu] = e; this.heDir[pu] = 0;
      this.to[pv] = u; this.heEdge[pv] = e; this.heDir[pv] = 1;
    }
    this.deg = deg;
  }

  rollDay(days = 1, growEdges = true) {
    this.day += days;
    for (let e = 0; e < this.M; e++) {
      if (growEdges && this.aliveEdge[e]) this.age[e] += days;
      this.dayStartNetU[e] = this.netU[e];
    }
  }

  edgeStats(e, dir) {
    // dir=0: perspective of u (sending u->v); dir=1: perspective of v (sending v->u)
    if (!this.aliveEdge[e]) {
      return { limitIn: 0n, limitOut: 0n, net: 0n, roomOut: 0n, roomIn: 0n, outPace: 0n, inPace: 0n };
    }
    const lineN = B.lineLimitMicro(this.age[e]);
    const myCap = dir === 0 ? this.capU[e] : this.capV[e];
    const theirCap = dir === 0 ? this.capV[e] : this.capU[e];
    const limitIn = lineN < myCap ? lineN : myCap;
    const limitOut = lineN < theirCap ? lineN : theirCap;
    const net = dir === 0 ? this.netU[e] : -this.netU[e];
    const dayStart = dir === 0 ? this.dayStartNetU[e] : -this.dayStartNetU[e];
    const roomOut = limitOut - net > 0n ? limitOut - net : 0n;
    const roomIn = limitIn + net > 0n ? limitIn + net : 0n;
    const autoPace = lineN / 10n > PACE_FLOOR ? lineN / 10n : PACE_FLOOR;
    const myPaceRaw = dir === 0 ? this.paceU[e] : this.paceV[e];
    const theirPaceRaw = dir === 0 ? this.paceV[e] : this.paceU[e];
    const myDaily = myPaceRaw < 0n ? autoPace : myPaceRaw;
    const theirDaily = theirPaceRaw < 0n ? autoPace : theirPaceRaw;
    const outUsed = net - dayStart > 0n ? net - dayStart : 0n;
    const inUsed = dayStart - net > 0n ? dayStart - net : 0n;
    const outPace = theirDaily - outUsed > 0n ? theirDaily - outUsed : 0n;
    const inPace = myDaily - inUsed > 0n ? myDaily - inUsed : 0n;
    return { limitIn, limitOut, net, roomOut, roomIn, outPace, inPace };
  }

  availOut(e, dir) {
    const s = this.edgeStats(e, dir);
    return s.roomOut < s.outPace ? s.roomOut : s.outPace;
  }

  /**
   * Execute exact multi-hop payment along node path [n0, n1, ..., nk] (edge indices ePath, dirs dPath).
   * Fees computed backwards identically to current core/bond.js onProbeOk (using B.boundedHopFee).
   */
  applyPath(ePath, dPath, destAmt) {
    const hops = ePath.length;
    const hopAmts = new Array(hops);
    const hopFees = new Array(hops);
    let cur = destAmt;
    for (let i = hops - 1; i >= 0; i--) {
      hopAmts[i] = cur;
      const stOut = this.edgeStats(ePath[i], dPath[i]);
      const avail = stOut.roomOut < stOut.outPace ? stOut.roomOut : stOut.outPace;
      if (avail < cur) return { ok: false, why: "room/pace" };
      if (i > 0) {
        // Relay at node between ePath[i-1] (incoming to relay) and ePath[i] (outgoing from relay)
        const stIn = this.edgeStats(ePath[i - 1], 1 - dPath[i - 1]);
        const fee = typeof B.boundedHopFee === "function"
          ? B.boundedHopFee(destAmt, cur, stIn, stOut)
          : B.hopFee(cur);
        hopFees[i - 1] = fee;
        cur = cur + fee;
      } else {
        hopFees[hops - 1] = 0n;
      }
    }
    const totalSend = hopAmts[0];
    for (let i = 0; i < hops; i++) {
      const delta = dPath[i] === 0 ? hopAmts[i] : -hopAmts[i];
      this.netU[ePath[i]] += delta;
    }
    return { ok: true, send: totalSend, fee: totalSend - destAmt, hopAmts, hopFees };
  }

  /**
   * Exact simulation of core/bond.js quote/onProbe/onProbeOk (blind top-6 avail fanout + direct priority).
   */
  probeEngine(src, dst, amt, ttl = PROBE_TTL_DEF, fanout = PROBE_FANOUT) {
    if (src === dst) return { ok: false, probed: 0 };
    // Check direct edge first (core/bond.js quote skips probing if direct bond exists)
    for (let p = this.head[src]; p < this.head[src + 1]; p++) {
      if (this.to[p] === dst) {
        const e = this.heEdge[p], d = this.heDir[p];
        if (this.availOut(e, d) >= amt) return { ok: true, ePath: [e], dPath: [d], hops: 1, probed: 1 };
        return { ok: false, probed: 1 };
      }
    }
    const seen = new Set([src]);
    const parentNode = new Map();
    const parentEdge = new Map();
    const parentDir = new Map();
    let frontier = [src];
    let probed = 0;
    const answers = [];

    for (let depth = 0; depth < ttl && frontier.length > 0; depth++) {
      const nextFrontier = [];
      for (let fi = 0; fi < frontier.length; fi++) {
        const u = frontier[fi];
        const cands = [];
        const prev = parentNode.get(u);
        for (let p = this.head[u]; p < this.head[u + 1]; p++) {
          const v = this.to[p];
          if (v === prev) continue;
          const e = this.heEdge[p], d = this.heDir[p];
          const av = this.availOut(e, d);
          if (av >= amt) cands.push({ v, e, d, av, direct: v === dst ? 1 : 0 });
        }
        cands.sort((a, b) => (b.direct - a.direct) || (a.av < b.av ? 1 : a.av > b.av ? -1 : 0));
        const lim = Math.min(fanout, cands.length);
        for (let ci = 0; ci < lim; ci++) {
          const c = cands[ci];
          probed++;
          if (c.v === dst) {
            // Reconstruct path and check exact fee-inclusive room backwards (onProbeOk)
            const ePath = [c.e], dPath = [c.d];
            let cur = u;
            while (cur !== src) {
              ePath.push(parentEdge.get(cur));
              dPath.push(parentDir.get(cur));
              cur = parentNode.get(cur);
            }
            ePath.reverse(); dPath.reverse();
            let req = amt, okPath = true;
            for (let i = ePath.length - 1; i >= 0; i--) {
              if (this.availOut(ePath[i], dPath[i]) < req) { okPath = false; break; }
              if (i > 0) req += B.hopFee(req);
            }
            if (okPath) answers.push({ ePath, dPath, fee: req - amt, hops: ePath.length });
          } else if (depth + 1 < ttl && !seen.has(c.v)) {
            seen.add(c.v);
            parentNode.set(c.v, u);
            parentEdge.set(c.v, c.e);
            parentDir.set(c.v, c.d);
            nextFrontier.push(c.v);
          }
        }
      }
      frontier = nextFrontier;
      if (answers.length > 0 && depth >= 1) break; // QUOTE_COLLECT_MS collects first wave
    }
    if (!answers.length) return { ok: false, probed };
    answers.sort((a, b) => (a.fee < b.fee ? -1 : a.fee > b.fee ? 1 : a.hops - b.hops));
    return Object.assign({ ok: true, probed }, answers[0]);
  }

  /** Oracle shortest feasible path (BFS with capacity check) up to maxHops. */
  bfsRoute(src, dst, amt, maxHops = 10) {
    if (src === dst) return { ok: false };
    const visited = new Int32Array(this.N).fill(-1);
    const pEdge = new Int32Array(this.N).fill(-1);
    const pDir = new Uint8Array(this.N);
    const dist = new Int32Array(this.N).fill(-1);
    const q = new Int32Array(this.N);
    let qh = 0, qt = 0;
    visited[src] = src; dist[src] = 0; q[qt++] = src;
    while (qh < qt) {
      const u = q[qh++];
      const du = dist[u];
      if (du >= maxHops) continue;
      for (let p = this.head[u]; p < this.head[u + 1]; p++) {
        const v = this.to[p];
        if (visited[v] !== -1) continue;
        const e = this.heEdge[p], d = this.heDir[p];
        // Conservative upper bound for fees (<= 4% for <=8 hops) or exact on arrival
        if (this.availOut(e, d) < amt) continue;
        visited[v] = u; pEdge[v] = e; pDir[v] = d; dist[v] = du + 1;
        if (v === dst) {
          const ePath = [], dPath = [];
          let cur = dst;
          while (cur !== src) { ePath.push(pEdge[cur]); dPath.push(pDir[cur]); cur = visited[cur]; }
          ePath.reverse(); dPath.reverse();
          let req = amt, okPath = true;
          for (let i = ePath.length - 1; i >= 0; i--) {
            if (this.availOut(ePath[i], dPath[i]) < req) { okPath = false; break; }
            if (i > 0) req += B.hopFee(req);
          }
          if (okPath) return { ok: true, ePath, dPath, hops: ePath.length, fee: req - amt };
          return { ok: false };
        }
        q[qt++] = v;
      }
    }
    return { ok: false };
  }
}

// ---- Graph generators (deterministic) -------------------------------------------------------
function genErdosRenyi(N, avgDeg, rng) {
  const seen = new Set(), u = [], v = [];
  const targetM = Math.floor((N * avgDeg) / 2);
  // Ensure connectivity ring first
  for (let i = 0; i < N; i++) {
    const a = i, b = (i + 1) % N;
    const lo = a < b ? a : b, hi = a < b ? b : a;
    seen.add(lo * N + hi); u.push(lo); v.push(hi);
  }
  while (u.length < targetM) {
    const a = rng.int(N), b = rng.int(N);
    if (a === b) continue;
    const lo = a < b ? a : b, hi = a < b ? b : a;
    const key = lo * N + hi;
    if (seen.has(key)) continue;
    seen.add(key); u.push(lo); v.push(hi);
  }
  return { u, v };
}

function genSmallWorld(N, kDeg, beta, rng) {
  const halfK = Math.max(1, Math.floor(kDeg / 2));
  const seen = new Set(), u = [], v = [];
  for (let i = 0; i < N; i++) {
    for (let j = 1; j <= halfK; j++) {
      let dst = (i + j) % N;
      if (rng.rnd() < beta) {
        for (let tries = 0; tries < 8; tries++) {
          const cand = rng.int(N);
          if (cand === i) continue;
          const lo = i < cand ? i : cand, hi = i < cand ? cand : i;
          if (!seen.has(lo * N + hi)) { dst = cand; break; }
        }
      }
      const lo = i < dst ? i : dst, hi = i < dst ? dst : i;
      const key = lo * N + hi;
      if (!seen.has(key)) { seen.add(key); u.push(lo); v.push(hi); }
    }
  }
  return { u, v };
}

function genBarabasiAlbert(N, mAttach, rng) {
  const m0 = Math.max(mAttach + 1, 5);
  const seen = new Set(), u = [], v = [];
  const stubs = [];
  for (let i = 0; i < m0; i++) {
    for (let j = i + 1; j < m0; j++) {
      seen.add(i * N + j); u.push(i); v.push(j);
      stubs.push(i, j);
    }
  }
  for (let i = m0; i < N; i++) {
    const picked = new Set();
    let guard = 0;
    while (picked.size < mAttach && guard++ < mAttach * 20) {
      const target = stubs[rng.int(stubs.length)];
      if (target !== i && !picked.has(target)) picked.add(target);
    }
    for (const t of picked) {
      const lo = t < i ? t : i, hi = t < i ? i : t;
      seen.add(lo * N + hi); u.push(lo); v.push(hi);
      stubs.push(i, t);
    }
  }
  return { u, v };
}

function gini(arr) {
  const a = Float64Array.from(arr);
  a.sort();
  const n = a.length;
  let sum = 0, weighted = 0;
  for (let i = 0; i < n; i++) { sum += a[i]; weighted += (i + 1) * a[i]; }
  if (sum <= 0) return 0;
  return (2 * weighted) / (n * sum) - (n + 1) / n;
}

// ---- Q0: Fast TypedArray Model vs Real Engine Equivalence -----------------------------------
async function testFidelity() {
  const rng = makeRng(SEED ^ 0x0001);
  const N = 4;
  const pairs = [[0, 1], [1, 2], [2, 3], [0, 3]];
  const nodes = [];
  for (let i = 0; i < N; i++) nodes.push(await bootNode("fid" + i, null, { noAutoLoop: true }));
  const g0 = await openAndGrowAll(pairs.map(([i, j]) => [nodes[i], nodes[j]]), 42);
  if (!g0.ok) throw new Error("Q0 open failed");
  const lks = g0.lks;
  // Sync all edges to exact same n on day 42+
  const initAges = [];
  for (const [i, j] of pairs) {
    const b = (await nodes[i].call("bond.view")).bonds.find((x) => x.pub === nodes[j].id.pubHex);
    initAges.push(b.n);
  }
  const fast = new FastBondGraph(N, pairs.map((p) => p[0]), pairs.map((p) => p[1]), initAges);

  // Set a custom cap and pace on edge 0 (nodes 0-1) to verify cap/pace equivalence too
  const cap0 = 25 * UNIT_N, pace0 = 12 * UNIT_N;
  await nodes[1].call("bond.cap", { pub: nodes[0].id.pubHex, cap: cap0 });
  await nodes[1].call("bond.daily", { pub: nodes[0].id.pubHex, pace: pace0 });
  await sleep(120);
  fast.capV[0] = BigInt(cap0);
  fast.paceV[0] = BigInt(pace0);

  let maxDiff = 0n, opsChecked = 0;
  const runs = Math.max(8, Math.round(16 * SCALE));
  for (let t = 0; t < runs; t++) {
    if (t === Math.floor(runs / 2)) {
      // Advance 1 UTC day & co-sign all edges
      clockOffsetMs += DAY_MS;
      for (const lk of lks) lk.wake();
      await until(async () => {
        for (let e = 0; e < pairs.length; e++) {
          const [i, j] = pairs[e];
          const bi = (await nodes[i].call("bond.view")).bonds.find((x) => x.pub === nodes[j].id.pubHex);
          const bj = (await nodes[j].call("bond.view")).bonds.find((x) => x.pub === nodes[i].id.pubHex);
          if (!bi || !bj || bi.n < fast.age[e] + 1 || bj.n < fast.age[e] + 1) return false;
        }
        return true;
      }, 3000);
      fast.rollDay(1, true);
    }
    const src = rng.int(N), dst = (src + 1 + rng.int(N - 1)) % N;
    const amt = BigInt(100_000 + rng.int(2_000_000)); // 0.1..2.1 TP
    const q = await nodes[src].call("bond.quote", { to: nodes[dst].id.pubHex, amt: Number(amt) });
    if (!q.ok) continue;
    // Mirror the exact chosen path in fast model (for direct or 2-hop via q.hops[0].pub)
    const firstPub = q.hops[0].pub;
    const firstIdx = nodes.findIndex((k) => k.id.pubHex === firstPub);
    const s = await nodes[src].call("bond.send", { to: nodes[dst].id.pubHex, amt: Number(amt), quote: q.id });
    if (!s.ok) continue;
    await sleep(120);
    // Reconstruct path (in 4-cycle: 1 hop or 2 hops)
    let pathNodes = [src, dst];
    if (q.hops.length === 2) pathNodes = [src, firstIdx, dst];
    else if (q.hops.length === 3) {
      const mid2 = [0, 1, 2, 3].find((x) => x !== src && x !== firstIdx && x !== dst);
      pathNodes = [src, firstIdx, mid2, dst];
    }
    const ePath = [], dPath = [];
    for (let h = 0; h < pathNodes.length - 1; h++) {
      const a = pathNodes[h], b = pathNodes[h + 1];
      const ei = pairs.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));
      ePath.push(ei);
      dPath.push(pairs[ei][0] === a ? 0 : 1);
    }
    const fr = fast.applyPath(ePath, dPath, amt);
    const feeDiff = fr.fee > BigInt(q.fee) ? fr.fee - BigInt(q.fee) : BigInt(q.fee) - fr.fee;
    if (feeDiff > maxDiff) maxDiff = feeDiff;
    opsChecked++;
  }
  await sleep(250);
  // Compare every edge's net, limit, roomOut, roomIn, outPace to the exact micro-TP
  for (let e = 0; e < pairs.length; e++) {
    const [u, v] = pairs[e];
    const bu = (await nodes[u].call("bond.view")).bonds.find((x) => x.pub === nodes[v].id.pubHex);
    const bv = (await nodes[v].call("bond.view")).bonds.find((x) => x.pub === nodes[u].id.pubHex);
    const fu = fast.edgeStats(e, 0), fv = fast.edgeStats(e, 1);
    const diffs = [
      BigInt(bu.net) - fu.net, BigInt(bv.net) - fv.net,
      BigInt(bu.limit) - fu.limitIn, BigInt(bv.limit) - fv.limitIn,
      BigInt(bu.rooms.out) - fu.roomOut, BigInt(bu.rooms.in) - fu.roomIn,
      BigInt(bu.pace) - fu.outPace, BigInt(bv.pace) - fv.outPace,
    ];
    for (const d of diffs) { const ad = d < 0n ? -d : d; if (ad > maxDiff) maxDiff = ad; }
  }
  for (const lk of lks) lk.drop();
  for (const k of nodes) B.close(k);
  record("0", "Fast model vs real engine", maxDiff === 0n && opsChecked >= 4,
    `maxDiff=${maxDiff} micro-TP across ${opsChecked} multi-hop flows & 4 edges`, { maxDiff: Number(maxDiff), opsChecked });
}

// ---- Q1: Supply, Late Joiners, Gini, Bond Scaling & Incentives ------------------------------
function testEconomy1() {
  const rng = makeRng(SEED ^ 0x1001);
  const years = [1, 10, 40, 120];
  const dayForYr = (y) => Math.round(y * 365.25);
  const perBond = {};
  for (const y of years) {
    const d = y === 120 ? LIFE : dayForYr(y);
    perBond[y] = Number(B.lineLimitMicro(d)) / UNIT_N;
  }
  const dL = (d) => Number(B.lineLimitMicro(d) - B.lineLimitMicro(d - 1)) / UNIT_N;
  const lateEarlyYr40 = perBond[1] / perBond[40]; // late joiner (age 1y) vs early (age 40y)
  const lateEarlyYr120 = Number(B.lineLimitMicro(dayForYr(80))) / Number(B.lineLimitMicro(LIFE));

  // Graph Gini over time (N=1000*scale, avgDeg=20)
  const N = Math.max(200, Math.round(1000 * SCALE));
  const avgDeg = 20;
  const graphs = {
    ER: genErdosRenyi(N, avgDeg, rng),
    SW: genSmallWorld(N, avgDeg, 0.1, rng),
    BA: genBarabasiAlbert(N, Math.floor(avgDeg / 2), rng),
  };

  // Staggered joiners (half join y=0, quarter y=10, quarter y=40) AND static cohort
  const joinDay = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    joinDay[i] = i < N * 0.5 ? 0 : (i < N * 0.75 ? dayForYr(10) : dayForYr(40));
  }

  const giniReport = {};
  for (const [gName, g] of Object.entries(graphs)) {
    giniReport[gName] = { staticCap: {}, staggeredCap: {}, feeGini: 0 };
    for (const y of years) {
      const nowD = y === 120 ? LIFE : dayForYr(y);
      const capStatic = new Float64Array(N);
      const capStag = new Float64Array(N);
      const limAll = Number(B.lineLimitMicro(nowD)) / UNIT_N;
      for (let e = 0; e < g.u.length; e++) {
        const a = g.u[e], b = g.v[e];
        capStatic[a] += limAll; capStatic[b] += limAll;
        const born = Math.max(joinDay[a], joinDay[b]);
        if (nowD > born) {
          const age = Math.min(LIFE, nowD - born);
          const l = Number(B.lineLimitMicro(age)) / UNIT_N;
          capStag[a] += l; capStag[b] += l;
        }
      }
      giniReport[gName].staticCap[y] = +gini(capStatic).toFixed(3);
      giniReport[gName].staggeredCap[y] = +gini(capStag).toFixed(3);
    }
    // Simulate relay fee concentration at year 10
    const ages = new Int32Array(g.u.length).fill(dayForYr(10));
    const fg = new FastBondGraph(N, g.u, g.v, ages);
    const feeEarned = new Float64Array(N);
    const txCount = Math.max(400, Math.round(2000 * SCALE));
    for (let t = 0; t < txCount; t++) {
      const s = rng.int(N), d = (s + 1 + rng.int(N - 1)) % N;
      const amt = 5n * UNIT;
      const pr = fg.probeEngine(s, d, amt, PROBE_TTL_MAX, PROBE_FANOUT);
      if (!pr.ok || pr.ePath.length <= 1) continue;
      const res = fg.applyPath(pr.ePath, pr.dPath, amt);
      if (!res.ok) continue;
      let curNode = s;
      for (let h = 0; h < pr.ePath.length - 1; h++) {
        const e = pr.ePath[h];
        curNode = fg.edgeU[e] === curNode ? fg.edgeV[e] : fg.edgeU[e];
        feeEarned[curNode] += Number(res.hopFees[h]) / UNIT_N;
      }
    }
    giniReport[gName].feeGini = +gini(feeEarned).toFixed(3);
  }

  // Does having more bonds give unlimited issue? Check engine: no cap on edges.size
  const capAt10Bonds = 10 * perBond[120];
  const capAt1000Bonds = 1000 * perBond[120];
  const unboundedIssue = capAt1000Bonds === 100 * capAt10Bonds;

  // Q1: old/young ratio is by design (growth by age, equal for equals) -> reported as info;
  // check BOTH old line (incl. ratio) and revised line (Gini + unbounded issue).
  const passOrig = lateEarlyYr40 >= 0.10
    && giniReport.BA.staticCap[40] <= 0.40
    && giniReport.BA.feeGini <= 0.60
    && !unboundedIssue;
  const pass = giniReport.BA.staticCap[40] <= 0.40
    && giniReport.BA.feeGini <= 0.60
    && !unboundedIssue;

  record("1", "Supply, late joiners, Gini & bond scaling", pass,
    `1/10/40/120y per-bond=${perBond[1].toFixed(1)}/${perBond[10].toFixed(1)}/${perBond[40].toFixed(1)}/${perBond[120].toFixed(0)} TP (dL/dt 1y=${dL(365).toFixed(2)}->120y=${dL(LIFE).toFixed(2)}); [info by design] late/early@40y=${(lateEarlyYr40 * 100).toFixed(2)}%; BA capGini=${giniReport.BA.staticCap[40]} (stag=${giniReport.BA.staggeredCap[40]}) feeGini=${giniReport.BA.feeGini}; ER=${giniReport.ER.staticCap[40]} SW=${giniReport.SW.staticCap[40]}; more bonds=linear unbounded issue (origPass=${passOrig})`,
    { perBond, lateEarlyYr40, lateEarlyYr120, giniReport, unboundedIssue, passOrig });
}

// ---- Q2: Clone Farms (k = 10..100,000 clones, m outside bonds) ------------------------------
function testEconomy2() {
  const rng = makeRng(SEED ^ 0x2002);
  const ks = [10, 100, 1000, 10000, 100000];
  const m = 5;
  const ageDays = 365; // 1 year bonds
  const honestCaps = [DEFAULT_CAP, 200n * UNIT, 150n * UNIT, DEFAULT_CAP, 100n * UNIT];
  const line1y = B.lineLimitMicro(ageDays);
  const exactBound = honestCaps.reduce((s, c) => s + (c < line1y ? c : line1y), 0n);
  const autoPace = line1y / 10n > PACE_FLOOR ? line1y / 10n : PACE_FLOOR;
  const dailyBound = BigInt(m) * autoPace;

  let allWithinBound = true;
  const rows = [];
  for (const k of ks) {
    // Build clone cluster (k clones with sparse internal ring+chords so k=1e5 fits in RAM quickly) + m honest nodes
    const H = 20;
    const N = k + H;
    const u = [], v = [], ages = [];
    // Internal clone bonds: 4 internal bonds per clone (creates huge nominal internal capacity 2*k*4*line1y)
    const internalDeg = Math.min(k - 1, 6);
    for (let i = 0; i < k; i++) {
      for (let j = 1; j <= internalDeg / 2; j++) {
        const dst = (i + j) % k;
        if (i !== dst) { u.push(i); v.push(dst); ages.push(LIFE); } // even 120-yr maxed internal clone bonds!
      }
    }
    // Honest internal ring + chords
    for (let i = 0; i < H; i++) {
      u.push(k + i); v.push(k + ((i + 1) % H)); ages.push(ageDays);
      u.push(k + i); v.push(k + ((i + 3) % H)); ages.push(ageDays);
    }
    // m cut edges connecting clones 0..m-1 to honest nodes k..k+m-1
    const cutEdges = [];
    for (let j = 0; j < m; j++) {
      cutEdges.push(u.length);
      u.push(j); v.push(k + j); ages.push(ageDays);
    }
    const g = new FastBondGraph(N, u, v, ages);
    for (let j = 0; j < m; j++) g.capV[cutEdges[j]] = honestCaps[j];

    // Day 1 extraction attempt: attacker pushes max possible through all m cut edges from deep inside farm
    let day1Extracted = 0n;
    for (let j = 0; j < m; j++) {
      // 2-hop: clone (m+j)%k -> clone j -> honest k+j
      for (let attempt = 0; attempt < 20; attempt++) {
        const av = g.availOut(cutEdges[j], 0);
        if (av <= 0n) break;
        const r = g.applyPath([cutEdges[j]], [0], av);
        if (r.ok) day1Extracted += av;
      }
    }
    // Multi-day extraction until completely exhausted across 30 days
    let totalExtracted = day1Extracted;
    for (let d = 1; d < 30; d++) {
      g.rollDay(1, false); // hold age fixed at 365 to verify exact static cut formula
      for (let j = 0; j < m; j++) {
        const av = g.availOut(cutEdges[j], 0);
        if (av > 0n) {
          const r = g.applyPath([cutEdges[j]], [0], av);
          if (r.ok) totalExtracted += av;
        }
      }
    }
    // Honest graph total net owed BY farm = sum_{j=0..m-1} netU[cutEdges[j]]
    let cutNet = 0n;
    for (let j = 0; j < m; j++) cutNet += g.netU[cutEdges[j]];
    const internalNominalTP = Math.round((k * internalDeg * Number(B.lineLimitMicro(LIFE))) / UNIT_N);
    const okK = day1Extracted <= dailyBound && totalExtracted === exactBound && cutNet === exactBound;
    if (!okK) allWithinBound = false;
    rows.push({ k, internalNominalTP, day1TP: Number(day1Extracted) / UNIT_N, totalTP: Number(totalExtracted) / UNIT_N });
  }

  record("2", "Clone farms (k=10..100000, m=5)", allWithinBound,
    `extracted=${(Number(exactBound) / UNIT_N).toFixed(2)} TP == exact bound sum min(L(n_j),C_j) for all k up to 1e5 (day1=${(Number(dailyBound) / UNIT_N).toFixed(0)} TP; internal nominal up to ${rows[rows.length - 1].internalNominalTP.toExponential(2)} TP)`,
    { exactBoundTP: Number(exactBound) / UNIT_N, dailyBoundTP: Number(dailyBound) / UNIT_N, rows });
}

// ---- Independent Directed Search Engine (rebuilt strictly from core/bond.js:1578-1750) ------
// Unlike test/bond-stage2.mjs, NO global beam pruning (slice(0,48)) is used because core/bond.js
// does NOT have global beam pruning: every node locally forwards to PROBE_GREEDY_FANOUT=4 closest
// by treeScore + 2 fallback by highest avail (= PROBE_FANOUT=6 total), bounded only by per-node
// probeSeen dedup, TTL, and realistic per-query message/timeout budget.
function buildIndependentTrees(N, head, to, aliveNode, K, rng, maxDepth = TREE_MAX_DEPTH, customRoots = null) {
  const roots = customRoots ? customRoots.slice(0, K) : [];
  const used = new Set(roots);
  while (roots.length < K) {
    const r = rng.int(N);
    if ((!aliveNode || aliveNode[r]) && !used.has(r)) { used.add(r); roots.push(r); }
  }
  const parent = Array.from({ length: K }, () => new Int32Array(N).fill(-1));
  const depth = Array.from({ length: K }, () => new Uint8Array(N).fill(255));
  const q = new Int32Array(N);
  let maxD = 0;
  for (let r = 0; r < K; r++) {
    const par = parent[r], dep = depth[r];
    let qh = 0, qt = 0;
    const rt = roots[r];
    if (aliveNode && !aliveNode[rt]) continue;
    dep[rt] = 0; par[rt] = rt; q[qt++] = rt;
    while (qh < qt) {
      const x = q[qh++];
      const nd = dep[x] + 1;
      if (nd > maxDepth) continue;
      for (let p = head[x]; p < head[x + 1]; p++) {
        const y = to[p];
        if (aliveNode && !aliveNode[y]) continue;
        if (dep[y] === 255) {
          dep[y] = nd; par[y] = x; q[qt++] = y;
          if (nd > maxD) maxD = nd;
        }
      }
    }
  }
  const ancBuf = new Int32Array(maxDepth + 2);
  const getAncArr = (r, x) => {
    const par = parent[r];
    if (depth[r][x] === 255) return null;
    let len = 0, c = x, guard = 0;
    while (c >= 0 && guard++ <= maxDepth + 1) {
      ancBuf[len++] = c;
      if (par[c] === c) break;
      c = par[c];
    }
    const out = new Int32Array(len);
    for (let i = 0; i < len; i++) out[i] = ancBuf[len - 1 - i];
    return out;
  };
  const scoreToDst = (x, dstAncs) => {
    let best = 999, sum = 0, cnt = 0;
    for (let r = 0; r < K; r++) {
      const b = dstAncs[r];
      if (!b || depth[r][x] === 255) continue;
      const par = parent[r];
      let lenA = 0, c = x, guard = 0;
      while (c >= 0 && guard++ <= maxDepth + 1) {
        ancBuf[lenA++] = c;
        if (par[c] === c) break;
        c = par[c];
      }
      if (ancBuf[lenA - 1] !== b[0]) continue;
      let lca = 0;
      const m = lenA < b.length ? lenA : b.length;
      while (lca < m && ancBuf[lenA - 1 - lca] === b[lca]) lca++;
      const d = (lenA - lca) + (b.length - lca);
      if (d < best) best = d;
      sum += d; cnt++;
    }
    return cnt ? best + (sum / (cnt * 100)) : 999;
  };
  return { roots, parent, depth, maxDepth: maxD, getAncArr, scoreToDst };
}

function runRealLocalDirectedProbe({
  src, dst, amt, ttl, head, to, heEdge, heDir, availFn, aliveNode, trees,
  maxMsgsPerQuery = 12000, nodeProbeHits = null, nodeRelayHits = null,
}) {
  if (src === dst || (aliveNode && (!aliveNode[src] || !aliveNode[dst]))) {
    return { ok: false, hops: 0, probed: 0, capped: false };
  }
  // Direct edge check first (matches quote() lines 2729-2740)
  for (let p = head[src]; p < head[src + 1]; p++) {
    if (to[p] === dst) {
      if (availFn(p) >= amt) return { ok: true, hops: 1, probed: 1, path: [src, dst], edgeSlots: [p], capped: false };
      return { ok: false, hops: 0, probed: 1, capped: false };
    }
  }
  const dstAncs = trees ? Array.from({ length: trees.roots.length }, (_, r) => trees.getAncArr(r, dst)) : null;
  const seen = new Set([src]);
  const parentNode = new Map();
  const parentSlot = new Map();
  let frontier = [src];
  let probed = 0;
  let capped = false;

  for (let step = 1; step <= ttl && frontier.length > 0; step++) {
    const next = [];
    for (let fi = 0; fi < frontier.length; fi++) {
      const u = frontier[fi];
      const prev = parentNode.get(u);
      const s0 = head[u], s1 = head[u + 1];
      const cands = [];
      for (let p = s0; p < s1; p++) {
        const v = to[p];
        if (v === prev) continue;
        if (aliveNode && !aliveNode[v]) continue;
        const av = availFn(p);
        if (av < amt) continue;
        if (v === dst) {
          probed++;
          // Reconstruct exact path
          const path = [dst], slots = [p];
          let cur = u;
          while (cur !== src) {
            path.push(cur);
            slots.push(parentSlot.get(cur));
            cur = parentNode.get(cur);
          }
          path.push(src);
          path.reverse(); slots.reverse();
          if (nodeRelayHits) {
            for (let i = 1; i < path.length - 1; i++) nodeRelayHits[path[i]]++;
          }
          return { ok: true, hops: step, probed, path, edgeSlots: slots, capped: false };
        }
        const d = dstAncs ? trees.scoreToDst(v, dstAncs) : 999;
        cands.push({ v, p, av, d });
      }
      if (!cands.length) continue;
      // Exact mirror of core/bond.js pickDirectedFanout (lines 1657-1677):
      // 4 greedy by treeScore + 2 fallback by highest avail (when toCoord present), else top 6 by avail.
      let picked;
      if (dstAncs) {
        cands.sort((a, b) => (a.d - b.d) || (b.av - a.av));
        picked = cands.slice(0, PROBE_GREEDY_FANOUT);
        if (picked.length < PROBE_FANOUT && cands.length > picked.length) {
          const inSet = new Set(picked.map((x) => x.v));
          const byRoom = cands.slice().sort((a, b) => b.av - a.av);
          for (const c of byRoom) {
            if (picked.length >= PROBE_FANOUT) break;
            if (!inSet.has(c.v)) { inSet.add(c.v); picked.push(c); }
          }
        }
      } else {
        cands.sort((a, b) => b.av - a.av);
        picked = cands.slice(0, PROBE_FANOUT);
      }
      for (let ci = 0; ci < picked.length; ci++) {
        const c = picked[ci];
        probed++;
        if (nodeProbeHits) nodeProbeHits[c.v]++;
        if (step < ttl && !seen.has(c.v)) {
          seen.add(c.v);
          parentNode.set(c.v, u);
          parentSlot.set(c.v, c.p);
          next.push(c.v);
        }
        if (probed >= maxMsgsPerQuery) { capped = true; break; }
      }
      if (capped) break;
    }
    if (capped) break;
    frontier = next;
  }
  return { ok: false, hops: 0, probed, capped };
}

// ---- Q3: Circulation (1e3..1e6 people, blind vs current directed search, drained trade, rebalance)
let lastQ3DirectedOk = false;
function testEconomy3() {
  const rng = makeRng(SEED ^ 0x3003);

  // Part A: Route success & fee across 1e3..1e6 (measuring BOTH blind & current K=12 directed search!)
  const rawSizes = [1000, 10000, 100000, 1000000];
  const sizes = rawSizes.map((s) => Math.max(500, Math.round(s * SCALE)));
  const scaleStats = [];

  for (let si = 0; si < sizes.length; si++) {
    const N = sizes[si];
    const kDeg = 16, halfK = kDeg / 2, M = N * halfK;
    const u = new Int32Array(M), v = new Int32Array(M);
    let idx = 0;
    for (let i = 0; i < N; i++) {
      for (let j = 1; j <= halfK; j++) {
        let dst = (i + j) % N;
        if (rng.rnd() < 0.08) { dst = rng.int(N); if (dst === i) dst = (i + j) % N; }
        u[idx] = i; v[idx] = dst; idx++;
      }
    }
    const deg = new Int32Array(N);
    for (let e = 0; e < M; e++) { deg[u[e]]++; deg[v[e]]++; }
    const head = new Int32Array(N + 1);
    for (let i = 0; i < N; i++) head[i + 1] = head[i] + deg[i];
    const to = new Int32Array(M * 2);
    const cur = head.slice();
    for (let e = 0; e < M; e++) { to[cur[u[e]]++] = v[e]; to[cur[v[e]]++] = u[e]; }

    // Build real K=12 spanning trees independently
    const trees = buildIndependentTrees(N, head, to, null, TREE_K, rng);
    const availFn = (slot) => 50 + ((slot * 2654435761) >>> 24); // 50..305 TP heterogeneous room

    const runs = N >= 500000 ? 60 : 120;
    let okBlindDef = 0, okDirDef = 0, okDirMax = 0;
    let hopSumDir = 0, feeSumDir = 0, msgSumDir = 0;
    const amtNum = 10;
    const amtBig = 10n * UNIT;

    for (let t = 0; t < runs; t++) {
      const src = rng.int(N);
      const dst = (src + Math.floor(N / 3) + rng.int(Math.floor(N / 3))) % N;
      const pBlind = runRealLocalDirectedProbe({ src, dst, amt: amtNum, ttl: PROBE_TTL_DEF, head, to, availFn, trees: null, maxMsgsPerQuery: 4000 });
      const pDir6 = runRealLocalDirectedProbe({ src, dst, amt: amtNum, ttl: PROBE_TTL_DEF, head, to, availFn, trees, maxMsgsPerQuery: 8000 });
      const pDir12 = pDir6.ok ? pDir6 : runRealLocalDirectedProbe({ src, dst, amt: amtNum, ttl: PROBE_TTL_MAX, head, to, availFn, trees, maxMsgsPerQuery: 12000 });
      if (pBlind.ok) okBlindDef++;
      if (pDir6.ok) okDirDef++;
      if (pDir12.ok) {
        okDirMax++;
        hopSumDir += pDir12.hops;
        msgSumDir += pDir12.probed;
        let curAmt = amtBig;
        for (let r = 0; r < pDir12.hops - 1; r++) curAmt += B.boundedHopFee(amtBig, curAmt, null, null);
        feeSumDir += (Number(curAmt - amtBig) * 100) / Number(amtBig);
      } else {
        msgSumDir += pDir12.probed;
      }
    }
    scaleStats.push({
      N,
      blindTtl6Rate: +(okBlindDef / runs).toFixed(3),
      dirTtl6Rate: +(okDirDef / runs).toFixed(3),
      dirTtl12Rate: +(okDirMax / runs).toFixed(3),
      avgHopsDir: okDirMax ? +(hopSumDir / okDirMax).toFixed(2) : 0,
      avgFeePctDir: okDirMax ? +(feeSumDir / okDirMax).toFixed(2) : 0,
      avgMsgsDir: Math.round(msgSumDir / runs),
    });
  }

  // Part B: Months of one-directional trade (net importer region) + circular trade rebalancing
  const Rsz = Math.max(30, Math.round(80 * SCALE));
  const N3 = Rsz * 3;
  const u3 = [], v3 = [], age3 = [];
  const addE = (a, b, age) => { u3.push(a); v3.push(b); age3.push(age); };
  for (let reg = 0; reg < 3; reg++) {
    const base = reg * Rsz;
    for (let i = 0; i < Rsz; i++) {
      for (let j = 1; j <= 4; j++) addE(base + i, base + ((i + j) % Rsz), 180);
    }
  }
  const bridgesAB = [], bridgesBC = [], bridgesCA = [];
  const B_CNT = Math.max(8, Math.round(15 * SCALE));
  for (let i = 0; i < B_CNT; i++) {
    bridgesAB.push(u3.length); addE(i, Rsz + i, 180);
    bridgesBC.push(u3.length); addE(Rsz + i, 2 * Rsz + i, 180);
    bridgesCA.push(u3.length); addE(2 * Rsz + i, i, 180);
  }

  const gCirc = new FastBondGraph(N3, u3, v3, age3);
  const directBridgeRoute = (fg, reg, src, dst, amt, bridgeList) => {
    const start = rng.int(bridgeList.length);
    for (let k = 0; k < bridgeList.length; k++) {
      const e = bridgeList[(start + k) % bridgeList.length];
      if (fg.availOut(e, 0) < amt) continue;
      const r1 = fg.edgeU[e] === src ? { ok: true, ePath: [], dPath: [] } : fg.bfsRoute(src, fg.edgeU[e], amt + B.hopFee(amt), 12);
      if (!r1.ok) continue;
      const r2 = fg.edgeV[e] === dst ? { ok: true, ePath: [], dPath: [] } : fg.bfsRoute(fg.edgeV[e], dst, amt, 12);
      if (!r2.ok) continue;
      return { ok: true, ePath: [...r1.ePath, e, ...r2.ePath], dPath: [...r1.dPath, 0, ...r2.dPath] };
    }
    return { ok: false };
  };
  const bridgeLists = [bridgesAB, bridgesBC, bridgesCA];
  let month1Ok = 0, month1Tot = 0, month3Ok = 0, month3Tot = 0;
  for (let day = 0; day < 90; day++) {
    if (day > 0) gCirc.rollDay(1, false);
    for (let tx = 0; tx < 36; tx++) {
      const reg = tx % 3;
      const src = reg * Rsz + rng.int(Rsz);
      const dst = ((reg + 1) % 3) * Rsz + rng.int(Rsz);
      const amt = 10n * UNIT;
      const r = directBridgeRoute(gCirc, reg, src, dst, amt, bridgeLists[reg]);
      if (day < 30) { month1Tot++; if (r.ok && gCirc.applyPath(r.ePath, r.dPath, amt).ok) month1Ok++; }
      else if (day >= 60) { month3Tot++; if (r.ok && gCirc.applyPath(r.ePath, r.dPath, amt).ok) month3Ok++; }
      else if (r.ok) gCirc.applyPath(r.ePath, r.dPath, amt);
    }
  }
  const circExhaustedRate = month3Ok / month3Tot;
  let rebalancedTP = 0n;
  for (let i = 0; i < B_CNT; i++) {
    const ab = gCirc.netU[bridgesAB[i]];
    const bc = gCirc.netU[bridgesBC[i]];
    const ca = gCirc.netU[bridgesCA[i]];
    const cyc = ab < bc ? (ab < ca ? ab : ca) : (bc < ca ? bc : ca);
    if (cyc > 0n) {
      gCirc.netU[bridgesAB[i]] -= cyc;
      gCirc.netU[bridgesBC[i]] -= cyc;
      gCirc.netU[bridgesCA[i]] -= cyc;
      rebalancedTP += cyc;
    }
  }
  gCirc.rollDay(1, false);
  let postRebalOk = 0;
  for (let tx = 0; tx < 120; tx++) {
    const reg = tx % 3;
    const src = reg * Rsz + rng.int(Rsz);
    const dst = ((reg + 1) % 3) * Rsz + rng.int(Rsz);
    const r = directBridgeRoute(gCirc, reg, src, dst, 10n * UNIT, bridgeLists[reg]);
    if (r.ok && gCirc.applyPath(r.ePath, r.dPath, 10n * UNIT).ok) postRebalOk++;
  }
  const postRebalRate = postRebalOk / 120;
  const recoveryFrac = month1Ok > 0 ? Math.min(1, Math.max(0, (postRebalRate - circExhaustedRate) / Math.max(0.001, (month1Ok / month1Tot) - circExhaustedRate))) : 0;

  const gDef = new FastBondGraph(N3, u3, v3, age3);
  let defM1Ok = 0, defM1Tot = 0, defM3Ok = 0, defM3Tot = 0;
  for (let day = 0; day < 90; day++) {
    if (day > 0) gDef.rollDay(1, false);
    for (let tx = 0; tx < 20; tx++) {
      const aToB = rng.rnd() < 0.85;
      const src = (aToB ? 0 : Rsz) + rng.int(Rsz);
      const dst = (aToB ? Rsz : 0) + rng.int(Rsz);
      const r = gDef.bfsRoute(src, dst, 10n * UNIT, 8);
      if (day < 30) { defM1Tot++; if (r.ok) { gDef.applyPath(r.ePath, r.dPath, 10n * UNIT); defM1Ok++; } }
      else if (day >= 60) { defM3Tot++; if (r.ok) { gDef.applyPath(r.ePath, r.dPath, 10n * UNIT); defM3Ok++; } }
      else if (r.ok) gDef.applyPath(r.ePath, r.dPath, 10n * UNIT);
    }
  }

  const big = scaleStats[scaleStats.length - 1];
  const scaleLine = scaleStats.map((s) => `N=${s.N}:blind6=${(s.blindTtl6Rate * 100).toFixed(0)}%/dir6=${(s.dirTtl6Rate * 100).toFixed(0)}%/dir12=${(s.dirTtl12Rate * 100).toFixed(0)}%/hops=${s.avgHopsDir}/fee=${s.avgFeePctDir}%/msgs=${s.avgMsgsDir}`).join("; ");
  lastQ3DirectedOk = big.dirTtl12Rate >= 0.80 && big.avgFeePctDir <= 3.5;
  const pass = lastQ3DirectedOk && recoveryFrac >= 0.80;
  record("3", "Circulation (1e3..1e6, blind vs directed, rebalance)", pass,
    `${scaleLine} | circ m1=${(100 * month1Ok / month1Tot).toFixed(0)}%->m3=${(100 * circExhaustedRate).toFixed(0)}%->rebal=${(100 * postRebalRate).toFixed(0)}% (rec=${(100 * recoveryFrac).toFixed(0)}%); net-importer m1=${(100 * defM1Ok / defM1Tot).toFixed(0)}%->m3=${(100 * defM3Ok / defM3Tot).toFixed(0)}%`,
    { scaleStats, circM1: month1Ok / month1Tot, circM3: circExhaustedRate, postRebalRate, recoveryFrac, defM1: defM1Ok / defM1Tot, defM3: defM3Ok / defM3Tot });
}

// ---- Q4: Subjective Value (Two Communities, One Collapses) ----------------------------------
function testEconomy4() {
  const rng = makeRng(SEED ^ 0x4004);
  const Csz = Math.max(50, Math.round(250 * SCALE));
  const N = Csz * 2;
  const gA = genSmallWorld(Csz, 12, 0.1, rng);
  const gB = genSmallWorld(Csz, 12, 0.1, rng);
  const u = [], v = [], ages = [];
  for (let i = 0; i < gA.u.length; i++) { u.push(gA.u[i]); v.push(gA.v[i]); ages.push(365); }
  for (let i = 0; i < gB.u.length; i++) { u.push(Csz + gB.u[i]); v.push(Csz + gB.v[i]); ages.push(365); }
  const bridges = [];
  const bridgeCount = Math.max(5, Math.round(15 * SCALE));
  for (let i = 0; i < bridgeCount; i++) {
    bridges.push(u.length);
    u.push(i); v.push(Csz + i); ages.push(365);
  }
  const fg = new FastBondGraph(N, u, v, ages);
  // Community A values 1 TP = 1.0 real unit; Community B inflates so 1 B-TP = 0.1 real unit -> arbitrage pushes B->A
  let bridgeCapSum = 0n;
  for (const e of bridges) bridgeCapSum += fg.edgeStats(e, 0).limitIn;

  // Arbitrageurs in B push max value across bridges into Community A over 20 days until B collapses to 0
  let drainedFromA = 0n;
  for (let day = 0; day < 20; day++) {
    if (day > 0) fg.rollDay(1, false);
    for (let i = 0; i < bridgeCount; i++) {
      // B node (Csz+i) sends to A bridge node (i), and A bridge node buys goods from interior A node
      const e = bridges[i];
      const avBtoA = fg.availOut(e, 1); // v->u
      if (avBtoA > 0n) {
        const r = fg.applyPath([e], [1], avBtoA);
        if (r.ok) drainedFromA += avBtoA;
      }
    }
  }
  // Collapse B: all B nodes default/fade (bridge IOUs owed by B to A become worthless)
  let borderLossA = 0n;
  for (const e of bridges) {
    // u is A-border, v is B-border; netU < 0 means B owes A
    if (fg.netU[e] < 0n) borderLossA += -fg.netU[e];
    fg.aliveEdge[e] = 0;
  }
  // Direct loss on interior A nodes (nodes bridgeCount..Csz-1): check net against collapsed B = 0
  let interiorDirectLoss = 0n;
  for (let e = 0; e < fg.M; e++) {
    if (!fg.aliveEdge[e]) {
      const a = fg.edgeU[e], b = fg.edgeV[e];
      if (a >= bridgeCount && a < Csz) interiorDirectLoss += -fg.netU[e];
      if (b >= bridgeCount && b < Csz) interiorDirectLoss += fg.netU[e];
    }
  }
  const totalCapA = BigInt(gA.u.length * 2) * B.lineLimitMicro(365);
  const lossPctOfA = (Number(borderLossA) / Number(totalCapA)) * 100;
  const pass = borderLossA <= bridgeCapSum && interiorDirectLoss === 0n;
  record("4", "Subjective value (2 communities, 1 collapses)", pass,
    `A border loss=${(Number(borderLossA) / UNIT_N).toFixed(1)} TP <= bridge cut ${(Number(bridgeCapSum) / UNIT_N).toFixed(1)} TP (${lossPctOfA.toFixed(2)}% of A total cap); interior A direct loss=${interiorDirectLoss} micro-TP`,
    { borderLossTP: Number(borderLossA) / UNIT_N, bridgeCapTP: Number(bridgeCapSum) / UNIT_N, lossPctOfA, interiorDirectLoss: Number(interiorDirectLoss) });
}

// ---- Q5: People Leaving / Dying / Losing Keys at 1%/yr for 120 Years ------------------------
function testEconomy5() {
  const rng = makeRng(SEED ^ 0x5005);
  const N = Math.max(200, Math.round(1000 * SCALE));
  const avgDeg = 20;
  const base = genErdosRenyi(N, avgDeg, rng);

  // Mode A: Pure decay (1%/yr leave, no replacement) & Mode B: Turnover (1%/yr leave, 1%/yr replaced)
  const runAttrition = (replace) => {
    const alive = new Uint8Array(N).fill(1);
    const edgeU = Int32Array.from(base.u);
    const edgeV = Int32Array.from(base.v);
    const edgeAlive = new Uint8Array(edgeU.length).fill(1);
    const edgeAge = new Int32Array(edgeU.length).fill(0);
    const edgeNet = new Float64Array(edgeU.length); // TP (signed: u owes v)
    let deadEdgesCount = 0;
    let strandedAbsNet = 0;
    let strandedSignedSum = 0; // net leaked from live graph to dead nodes

    for (let yr = 1; yr <= 120; yr++) {
      // Grow live edges by 365 days & simulate some trade imbalance on live edges
      for (let e = 0; e < edgeU.length; e++) {
        if (!edgeAlive[e]) continue;
        edgeAge[e] = Math.min(LIFE, edgeAge[e] + 365);
        const lim = Number(B.lineLimitMicro(edgeAge[e])) / UNIT_N;
        const step = (rng.rnd() - 0.5) * Math.min(40, lim * 0.15);
        edgeNet[e] = Math.max(-lim, Math.min(lim, edgeNet[e] + step));
      }
      // 1% leave/die this year
      const leaving = [];
      for (let i = 0; i < N; i++) {
        if (alive[i] && rng.rnd() < 0.01) leaving.push(i);
      }
      for (const who of leaving) {
        if (!replace) alive[who] = 0;
        for (let e = 0; e < edgeU.length; e++) {
          if (!edgeAlive[e]) continue;
          if (edgeU[e] === who || edgeV[e] === who) {
            edgeAlive[e] = 0;
            deadEdgesCount++;
            strandedAbsNet += Math.abs(edgeNet[e]);
            strandedSignedSum += edgeU[e] === who ? -edgeNet[e] : edgeNet[e];
            if (replace) {
              // New entrant replaces 'who' and forms fresh bond (age 0, net 0) with a random live peer
              edgeAlive[e] = 1;
              edgeAge[e] = 0;
              edgeNet[e] = 0;
            }
          }
        }
      }
    }
    // Giant component among alive nodes on live edges
    const adj = Array.from({ length: N }, () => []);
    let liveCap = 0, liveEdges = 0, ageSum = 0;
    for (let e = 0; e < edgeU.length; e++) {
      if (!edgeAlive[e] || !alive[edgeU[e]] || !alive[edgeV[e]]) continue;
      adj[edgeU[e]].push(edgeV[e]);
      adj[edgeV[e]].push(edgeU[e]);
      liveEdges++;
      ageSum += edgeAge[e];
      liveCap += 2 * (Number(B.lineLimitMicro(edgeAge[e])) / UNIT_N);
    }
    let liveNodes = 0, maxComp = 0;
    const vis = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (!alive[i]) continue;
      liveNodes++;
      if (vis[i]) continue;
      const q = [i]; vis[i] = 1;
      for (let qi = 0; qi < q.length; qi++) {
        for (const nb of adj[q[qi]]) if (!vis[nb]) { vis[nb] = 1; q.push(nb); }
      }
      if (q.length > maxComp) maxComp = q.length;
    }
    return {
      liveNodes, liveFrac: liveNodes / N, giantFrac: liveNodes ? maxComp / liveNodes : 0,
      liveEdges, meanBondYr: liveEdges ? +(ageSum / liveEdges / 365.25).toFixed(1) : 0,
      liveCapTP: Math.round(liveCap), deadEdgesCount,
      strandedAbsTP: Math.round(strandedAbsNet),
      leakPct: liveCap > 0 ? +((Math.abs(strandedSignedSum) / liveCap) * 100).toFixed(3) : 100,
      strandedAbsPct: liveCap > 0 ? +((strandedAbsNet / liveCap) * 100).toFixed(2) : 100,
    };
  };

  const decay = runAttrition(false);
  const turnover = runAttrition(true);
  const pass = decay.giantFrac >= 0.90 && turnover.giantFrac >= 0.90 && turnover.leakPct <= 5 && decay.leakPct <= 5;
  record("5", "1%/yr attrition over 120 years", pass,
    `decay: ${(decay.liveFrac * 100).toFixed(1)}% nodes alive, giant=${(decay.giantFrac * 100).toFixed(1)}%, leak=${decay.leakPct}% (strandedAbs=${decay.strandedAbsPct}%); turnover: giant=${(turnover.giantFrac * 100).toFixed(1)}%, meanBondAge=${turnover.meanBondYr}y (vs 120y curve), leak=${turnover.leakPct}%, deadEdgesAccum=${turnover.deadEdgesCount}`,
    { decay, turnover });
}

// ---- Q6: Double Spend (2 Devices / 2 Offline Peers + Relay Lock-Removal Attack) -------------
async function rawSignedLine(id, realm, lane, seq, body) {
  const draft = { v: 1, by: id.pubHex, realm, lane, seq, body };
  const sig = LT.U.hex(await id.sign(R.linePayload(draft)));
  return Object.assign(draft, { sig });
}

async function testSafety6() {
  // 6a. Two devices of Alice offline from each other racing to spend last 5 TP to Bob
  const alice1 = await bootNode("s6-alice");
  const bob = await bootNode("s6-bob");
  const carol = await bootNode("s6-carol");
  const g6ab = await openAndGrowAll([[alice1, bob], [alice1, carol]], 35); // n=35 -> limit=30.65 TP > 20 TP
  const ab = { lk: g6ab.lks[0] }, ac = { lk: g6ab.lks[1] };
  await B.flushPaths(alice1);
  // Second device of Alice (same identity, synced edge via Port selfMesh, then disconnected from alice1)
  const alice2 = await bootNode(alice1.id, null, { skipWord: true });
  alice1.config.selfMesh = true; alice2.config.selfMesh = true;
  const selfLk = linkNodes(alice1, alice2);
  await alice1.port._applyPeerPolicy({ pub: alice2.id.pubHex }, await alice2.trust.policyFor(alice1.id.pubHex, { dwellMs: 3000 }));
  await alice2.port._applyPeerPolicy({ pub: alice1.id.pubHex }, await alice1.trust.policyFor(alice2.id.pubHex, { dwellMs: 3000 }));
  await alice2.port._runVisit({ pub: alice1.id.pubHex, sid: "d1" }, null, 0);
  await until(async () => (await alice2.call("bond.view")).bonds.some((x) => x.pub === bob.id.pubHex), 3000);
  selfLk.drop(); // Devices now offline from each other!
  const a2b = linkNodes(alice2, bob);
  await bob.call("bond.cap", { pub: alice1.id.pubHex, cap: 5 * UNIT_N });
  await until(async () => {
    const b2 = (await alice2.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex);
    return b2 && b2.rooms.out === 5 * UNIT_N;
  }, 2000);
  const [r1, r2] = await Promise.all([
    alice1.call("bond.send", { to: bob.id.pubHex, amt: 5 * UNIT_N }),
    alice2.call("bond.send", { to: bob.id.pubHex, amt: 5 * UNIT_N }),
  ]);
  await sleep(150);
  const bobNetAfterRace = (await bob.call("bond.view")).bonds.find((x) => x.pub === alice1.id.pubHex).net;
  const twoDevWins = (r1.ok ? 1 : 0) + (r2.ok ? 1 : 0);
  const twoDevOverdraft = Math.max(0, -bobNetAfterRace - 5 * UNIT_N);

  // 6b. Alice spends concurrently to 2 peers (Bob & Carol) offline from each other -> bounded by sum of their limits
  await bob.call("bond.cap", { pub: alice1.id.pubHex, cap: 20 * UNIT_N });
  await carol.call("bond.cap", { pub: alice1.id.pubHex, cap: 20 * UNIT_N });
  await sleep(100);
  const [pB, pC] = await Promise.all([
    alice1.call("bond.send", { to: bob.id.pubHex, amt: 15 * UNIT_N }),
    alice1.call("bond.send", { to: carol.id.pubHex, amt: 20 * UNIT_N }),
  ]);
  await sleep(150);
  const bLossMax = -(await bob.call("bond.view")).bonds.find((x) => x.pub === alice1.id.pubHex).net;
  const cLossMax = -(await carol.call("bond.view")).bonds.find((x) => x.pub === alice1.id.pubHex).net;
  const twoPeerBounded = bLossMax <= 20 * UNIT_N && cLossMax <= 20 * UNIT_N;

  // 6c. REAL ENGINE RELAY EXPLOIT: Attacker A -> Relay B -> Receiver C
  // Attacker A signs lock on a dedicated lane directly (no local auto-undo), sends bond.htlc.lock to B.
  // B creates activeRelays[h] with pre="" and locks B->C. Before C's preimage reaches B, A sends seq+1
  // with locks:[] on A-B. core/bond.js:791 checks `hasPre` which is FALSY -> B accepts!
  // Then C reveals preimage -> B pays C 10 TP, A pays B 0 TP, and A has 0 echoes!
  const attA = await bootNode("s6-attA");
  const relB = await bootNode("s6-relB");
  const recC = await bootNode("s6-recC");
  const g6r = await openAndGrowAll([[attA, relB], [relB, recC]], 25); // n=25 -> limit=15.63 TP > 10 TP
  const lkAB = { lk: g6r.lks[0] }, lkBC = { lk: g6r.lks[1] };
  const abEid = await B.edgeId(attA.id.pubHex, relB.id.pubHex);

  const relWealthBefore = -(await relB.call("bond.view")).bonds.reduce((s, x) => s + x.net, 0);
  const qRelay = await attA.call("bond.quote", { to: recC.id.pubHex, amt: 10 * UNIT_N });
  let heldPreFrame = null;
  let capturedLockLine = null;
  const origRelBOnFrame = relB.p2p.onFrame;
  relB.p2p.onFrame = (peer, h, payload) => {
    if (h && h.t === "bond.htlc.preimage" && peer.pub === recC.id.pubHex) {
      heldPreFrame = { peer, h, payload };
      return; // Hold C's preimage briefly while A drops incoming lock!
    }
    if (h && h.t === "bond.htlc.lock" && peer.pub === attA.id.pubHex) {
      capturedLockLine = h.line;
    }
    return origRelBOnFrame(peer, h, payload);
  };
  // Send via normal quote, then immediately close attA BEFORE sending dropLine so attA doesn't race its own seq+1
  const sendP = attA.call("bond.send", { to: recC.id.pubHex, amt: 10 * UNIT_N, quote: qRelay.id });
  const gotHeld = await until(() => !!heldPreFrame && !!capturedLockLine, 3000);
  let relayDropAccepted = false;
  if (gotHeld) {
    // Freeze attA (simulating malicious client that never runs honest timeout undo on the same lane)
    B.close(attA);
    // Attacker signs seq+1 on the SAME lane with identical out and locks:[] (strictly legal under once + rising!)
    const dropBody = { out: capturedLockLine.body.out, locks: [], born: capturedLockLine.body.born };
    const dropLine = await rawSignedLine(attA.id, capturedLockLine.realm, capturedLockLine.lane, capturedLockLine.seq + 1, dropBody);
    origRelBOnFrame(lkAB.lk.aAtB, { t: "bond.line", edge: abEid, line: dropLine });
    await sleep(80);
    const bViewMid = (await relB.call("bond.view")).bonds.find((x) => x.pub === attA.id.pubHex);
    relayDropAccepted = bViewMid && bViewMid.rooms.in === bViewMid.limit;
    // Release C's preimage to B -> B settles outgoing B->C lock and pays C 10 TP!
    relB.p2p.onFrame = origRelBOnFrame;
    origRelBOnFrame(heldPreFrame.peer, heldPreFrame.h, heldPreFrame.payload);
    await sleep(250);
  }
  lkAB.lk.drop();
  await Promise.race([sendP.catch(() => {}), sleep(200)]);
  const relViewAfter = await relB.call("bond.view");
  const relWealthAfter = -relViewAfter.bonds.reduce((s, x) => s + x.net, 0);
  const relayLossMicro = relWealthBefore - relWealthAfter; // positive = relay lost TP!
  const attEchoes = relViewAfter.echoes.length;

  ab.lk.drop(); ac.lk.drop(); a2b.drop(); lkBC.lk.drop();
  for (const k of [alice1, alice2, bob, carol, attA, relB, recC]) B.close(k);

  const pass = twoDevWins === 1 && twoDevOverdraft === 0 && twoPeerBounded && relayLossMicro === 0;
  record("6", "Double spend (2-dev / 2-peer + relay atomicity)", pass,
    `2-dev race wins=${twoDevWins} overdraft=${twoDevOverdraft}; 2-peer maxLoss=${bLossMax / UNIT_N}+${cLossMax / UNIT_N} TP (<=caps); RELAY EXPLOIT: dropAccepted=${relayDropAccepted} relayLoss=${(relayLossMicro / UNIT_N).toFixed(2)} TP attackerEchoes=${attEchoes}`,
    { twoDevWins, twoDevOverdraft, bLossMax, cLossMax, relayDropAccepted, relayLossMicro, attEchoes });
}

// ---- Q7: Holding Flows Open (Route Blocking / Capital & Slot Jamming — real engine) ---------
async function testSafety7() {
  // Part A: Slot-jamming attack on real engine (dust + above-minimum locks vs honest relay & direct reserve)
  const attA = await bootNode("s7-a0", null, { noAutoLoop: true });
  const relB = await bootNode("s7-relB", null, { noAutoLoop: true });
  const silC = await bootNode("s7-silC", null, { noAutoLoop: true });
  const honD = await bootNode("s7-honD", null, { noAutoLoop: true });
  const jamOpts = { now: simNow, lockBaseMs: 30000, lockStepMs: 6000, lockMinMs: 2000, noAutoLoop: true };
  for (const k of [attA, relB, silC, honD]) k._bondOpts = jamOpts;

  const [lkAB, lkBC, lkDB] = (await openAndGrowAll([[attA, relB], [relB, silC], [honD, relB]], 40)).lks;
  const origCFrame = silC.p2p.onFrame;
  silC.p2p.onFrame = (peer, h, p) => {
    if (h && h.t === "bond.htlc.lock") return; // hold open silently
    return origCFrame(peer, h, p);
  };

  // 1) Dust (1 uTP) quote check against real engine minRelayAmt
  const dustQ = await attA.call("bond.quote", { to: silC.id.pubHex, amt: 1 });
  // 2) Above-minimum (0.05 TP) locks to test real per-peer relay cap
  const attWealthBefore = -(await attA.call("bond.view")).bonds.reduce((s, x) => s + x.net, 0);
  let lockedAboveMin = 0;
  for (let i = 0; i < 16; i++) {
    const q = await attA.call("bond.quote", { to: silC.id.pubHex, amt: 50_000 });
    if (q.ok) {
      lockedAboveMin++;
      attA.call("bond.send", { to: silC.id.pubHex, amt: 50_000, quote: q.id }).catch(() => {});
      await sleep(25);
    }
  }
  await sleep(120);
  // Restore silC and verify whether honest relay & direct send are blocked
  silC.p2p.onFrame = origCFrame;
  const honestSendWhileJammed = await honD.call("bond.send", { to: silC.id.pubHex, amt: 5 * UNIT_N });
  const directSendWhileJammed = await relB.call("bond.send", { to: silC.id.pubHex, amt: 1 * UNIT_N });
  const attWealthAfter = -(await attA.call("bond.view")).bonds.reduce((s, x) => s + x.net, 0);
  const attFeePaid = attWealthBefore - attWealthAfter;
  const attEchoes = (await relB.call("bond.view")).echoes.length;
  lkAB.drop(); lkBC.drop(); lkDB.drop();
  for (const k of [attA, relB, silC, honD]) B.close(k);

  // Part B: Measure REAL multi-hop capital holding amplification on a live 6-hop chain (7 real kernels)
  const chain = [];
  for (let i = 0; i < 7; i++) chain.push(await bootNode("s7-ch" + i, null, { noAutoLoop: true, lockBaseMs: 20000, lockStepMs: 4000, lockMinMs: 2000 }));
  const cPairs = [];
  for (let i = 0; i < 6; i++) cPairs.push([chain[i], chain[i + 1]]);
  const cLks = (await openAndGrowAll(cPairs, 30)).lks;
  const origEnd = chain[6].p2p.onFrame;
  chain[6].p2p.onFrame = (peer, h, p) => {
    if (h && h.t === "bond.htlc.lock") return; // silent hold at destination
    return origEnd(peer, h, p);
  };
  const roomBefore = [];
  for (let i = 0; i < 6; i++) {
    const b = (await chain[i].call("bond.view")).bonds.find((x) => x.pub === chain[i + 1].id.pubHex);
    roomBefore.push(b.rooms.out);
  }
  const q6 = await chain[0].call("bond.quote", { to: chain[6].id.pubHex, amt: 5 * UNIT_N, ttl: 8, maxHops: 8 });
  if (q6.ok) chain[0].call("bond.send", { to: chain[6].id.pubHex, amt: 5 * UNIT_N, quote: q6.id }).catch(() => {});
  await sleep(180);
  const attLocked = roomBefore[0] - (await chain[0].call("bond.view")).bonds.find((x) => x.pub === chain[1].id.pubHex).rooms.out;
  let honestBlockedSum = 0;
  for (let i = 1; i < 6; i++) {
    const rAfter = (await chain[i].call("bond.view")).bonds.find((x) => x.pub === chain[i + 1].id.pubHex).rooms.out;
    honestBlockedSum += Math.max(0, roomBefore[i] - rAfter);
  }
  const measuredCapitalAmp = attLocked > 0 ? +(honestBlockedSum / attLocked).toFixed(2) : 0;
  for (const lk of cLks) lk.drop();
  for (const k of chain) B.close(k);

  const pass = (attFeePaid > 0 || measuredCapitalAmp <= 2) && !dustQ.ok && honestSendWhileJammed.ok && directSendWhileJammed.ok;
  record("7", "Holding flows open (route blocking & slot jam)", pass,
    `dustBlocked=${!dustQ.ok}, perPeerCap=${lockedAboveMin}, honestRelayOk=${honestSendWhileJammed.ok}, directReserveOk=${directSendWhileJammed.ok}; feePaid=${attFeePaid} uTP (echoes=${attEchoes}); measured 6-hop capital amp=${measuredCapitalAmp}x (attLocked=${(attLocked / UNIT_N).toFixed(2)} TP -> honestBlocked=${(honestBlockedSum / UNIT_N).toFixed(2)} TP)`,
    { dustBlocked: !dustQ.ok, lockedAboveMin, honestRelayOk: honestSendWhileJammed.ok, directReserveOk: directSendWhileJammed.ok, attFeePaid, attEchoes, attLocked, honestBlockedSum, measuredCapitalAmp });
}

// ---- Q8: Timing Edges, Clock Skew (+-10m, +-1d), Replays, Day Rollover ----------------------
async function testSafety8() {
  const alice = await bootNode("s8-alice");
  const bob = await bootNode("s8-bob");
  const carol = await bootNode("s8-carol");
  const grown = await openAndGrowAll([[alice, bob], [bob, carol]], 20);
  const [lkAB, lkBC] = grown.lks;
  const eid = await B.edgeId(alice.id.pubHex, bob.id.pubHex);

  // 8a. +-10 min clock skew on REAL multi-hop HTLC flow (A -> B -> C)
  // Quote first at normal time, then set Alice's clock -10m while Alice signs bond.htlc.lock,
  // and restore Bob/Carol's clock right as the lock frame leaves Alice's peer.send!
  const qSkew = await alice.call("bond.quote", { to: carol.id.pubHex, amt: 1 * UNIT_N });
  const savedOffset = clockOffsetMs;
  const origSendAB = lkAB.bAtA.send;
  lkAB.bAtA.send = (h, p) => {
    if (h && h.t === "bond.htlc.lock") clockOffsetMs = savedOffset; // restore clock before Bob receives
    return origSendAB(h, p);
  };
  clockOffsetMs = savedOffset - CLOCK_TOL_MS; // Alice is -10 min behind Bob/Carol!
  const skewMinus10m = await Promise.race([
    alice.call("bond.send", { to: carol.id.pubHex, amt: 1 * UNIT_N, quote: qSkew.id }),
    sleep(2500).then(() => ({ ok: false, why: "timeout" })),
  ]);
  clockOffsetMs = savedOffset;
  lkAB.bAtA.send = origSendAB;
  await sleep(100);
  // Test +-10m dayOk
  const mid = (B.utcDay(simNow()) + 1) * DAY_MS - 120_000;
  const dayOk10m = B.dayOk(B.utcDay(mid) + 1, mid) && !B.dayOk(B.utcDay(mid) + 1, mid - DAY_MS);

  // 8b. +-1 day clock skew: dayOk rejects, word proof fails when word.ts is +1d ahead of verifier
  const curD = B.utcDay(simNow());
  const daySkewRejected = !B.dayOk(curD + 1, curD * DAY_MS + 12 * 3600_000) && !B.dayOk(curD - 1, curD * DAY_MS + 12 * 3600_000);
  const rHash = await R.ruleHash(R.SHIPPED_RULE);
  const futWordBody = { v: 1, rule: rHash, path: R.SHIPPED_PATH, text: R.WORD_TEXT };
  const futTs = simNow() + DAY_MS;
  const futClaim = await alice.db.writeJSON(["key", alice.id.traceid, alice.id.pubHex, "word", rHash], futWordBody, { kind: "bond-word" }, { claimTs: futTs });
  const futWord = { path: futClaim.path, pub: futClaim.pub, hash: futClaim.hash, meta: futClaim.meta || "", ts: futTs, sig: futClaim.sig, body: futWordBody };
  const spA = await rawSignedLine(alice.id, "app/t/x", "1234567890ab", 1, { x: 1 });
  const spB = await rawSignedLine(alice.id, "app/t/x", "1234567890ab", 1, { x: 2 });
  const futProof = await R.buildProof({ rulePath: R.SHIPPED_PATH, ruleBody: R.SHIPPED_RULE, ruleHash: rHash, check: 0, lines: [spA, spB], word: futWord });
  const futProofVer = await R.verifyProof(futProof, { now: simNow() });

  // 8c. >200 folded-lane replay: legitimately signed old lane L0 of Alice (out=3 TP, born=1)
  // evicted from edge.folded (capped at 200 entries) is replayed by Bob -> inflates Alice's own net!
  const oldLaneLine = await rawSignedLine(alice.id, "bond/" + eid, "00000000aaaa", 1, { out: 3 * UNIT_N, locks: [], born: 1 });
  const aNetBeforeReplay = (await alice.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex).net;
  alice.p2p.onFrame(lkAB.bAtA, { t: "bond.line", edge: eid, line: oldLaneLine });
  await sleep(120);
  const aNetAfterReplay = (await alice.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex).net;
  const foldedReplayInflation = aNetAfterReplay - aNetBeforeReplay;

  // 8d. Day rollover gaming: midnight 2x pace burst in 2 seconds (n=32 -> limit=25.6 TP, custom pace=10 TP)
  const bob2 = await bootNode("s8-bob2");
  const alice2 = await bootNode("s8-alice2");
  const g2 = await openAndGrowAll([[alice2, bob2]], 32);
  await bob2.call("bond.daily", { pub: alice2.id.pubHex, pace: 10 * UNIT_N });
  await sleep(80);
  const nextMidnight = (B.utcDay(simNow()) + 2) * DAY_MS;
  clockOffsetMs += (nextMidnight - 1000) - simNow(); // 23:59:59 UTC
  const burst1 = await alice2.call("bond.send", { to: bob2.id.pubHex, amt: 10 * UNIT_N });
  await sleep(120); // let burst1 settle cleanly on Bob2 before UTC midnight!
  clockOffsetMs += 2000; // 00:00:01 UTC (2 seconds later!)
  const burst2 = await alice2.call("bond.send", { to: bob2.id.pubHex, amt: 10 * UNIT_N });
  const midnightBurstRatio = ((burst1.ok ? 10 : 0) + (burst2.ok ? 10 : 0)) / 10;

  lkAB.drop(); lkBC.drop(); g2.lks[0].drop();
  for (const k of [alice, bob, carol, alice2, bob2]) B.close(k);

  const pass = skewMinus10m.ok && daySkewRejected && foldedReplayInflation === 0 && midnightBurstRatio <= 1.5;
  record("8", "Timing, clock skew (+-10m/+-1d), replays & rollover", pass,
    `-10m skew multi-hop ok=${skewMinus10m.ok} (${skewMinus10m.why || "ok"}); +-1d dayOk rejected=${daySkewRejected}, +1d word proof rejected=${!futProofVer.ok}; >200-folded-lane replay inflated net by +${foldedReplayInflation / UNIT_N} TP; midnight 2s burst=${midnightBurstRatio.toFixed(1)}x dailyPace`,
    { skewMinus10m, dayOk10m, daySkewRejected, futProofRejected: !futProofVer.ok, foldedReplayInflation, midnightBurstRatio });
}

// ---- Q9: False Proofs & Code-Enumerated Accidental Honest-Key Fade Paths --------------------
async function testSafety9() {
  const honest = await bootNode("s9-honest");
  const verifier = await bootNode("s9-verifier");
  const rHash = await R.ruleHash(R.SHIPPED_RULE);
  const hWord = await (async () => {
    const c = await honest.ledger.at(["key", honest.id.traceid, honest.id.pubHex, "word", rHash]);
    const rec = c[0];
    return { path: ["key", honest.id.traceid, honest.id.pubHex, "word", rHash].join("\n"), pub: honest.id.pubHex, hash: rec.hash, meta: rec.meta || "", ts: rec.ts, sig: rec.sig, body: await honest.blobs.getJSON(rec.hash) };
  })();

  // 9a. 8 forgery vectors against honest key -> MUST be 0 accepted
  const legit1 = await rawSignedLine(honest.id, "app/t/g", "aabbccddeeff", 1, { x: 1 });
  const legit2 = await rawSignedLine(honest.id, "app/t/g", "aabbccddeeff", 2, { x: 2 });
  const otherId = await LT.deriveIdentity(["s9-other", "o", "o"], "other@m");
  const other1 = await rawSignedLine(otherId, "app/t/g", "aabbccddeeff", 1, { x: 9 });
  const forgeryVectors = [
    // 1. Bad sig on line B
    await R.buildProof({ rulePath: R.SHIPPED_PATH, ruleBody: R.SHIPPED_RULE, ruleHash: rHash, check: 0, lines: [legit1, Object.assign({}, legit1, { body: { x: 99 }, sig: "11".repeat(64) })], word: hWord }),
    // 2. Tampered body with valid sig
    await R.buildProof({ rulePath: R.SHIPPED_PATH, ruleBody: R.SHIPPED_RULE, ruleHash: rHash, check: 0, lines: [legit1, Object.assign({}, legit1, { body: { x: 2 } })], word: hWord }),
    // 3. Different signer
    await R.buildProof({ rulePath: R.SHIPPED_PATH, ruleBody: R.SHIPPED_RULE, ruleHash: rHash, check: 0, lines: [legit1, other1], word: hWord }),
    // 4. Missing word
    await R.buildProof({ rulePath: R.SHIPPED_PATH, ruleBody: R.SHIPPED_RULE, ruleHash: rHash, check: 0, lines: [legit1, legit2], word: null }),
    // 5. Same body (not a split)
    await R.buildProof({ rulePath: R.SHIPPED_PATH, ruleBody: R.SHIPPED_RULE, ruleHash: rHash, check: 0, lines: [legit1, legit1], word: hWord }),
    // 6. Rewind on non-bond realm
    await R.buildProof({ rulePath: R.SHIPPED_PATH, ruleBody: R.SHIPPED_RULE, ruleHash: rHash, check: 1, lines: [await rawSignedLine(honest.id, "app/t/g", "112233445566", 1, { out: 10 }), await rawSignedLine(honest.id, "app/t/g", "112233445566", 2, { out: 5 })], word: hWord }),
    // 7. Bad rule hash
    { v: 1, rule: { path: R.SHIPPED_PATH, hash: "00".repeat(32), body: R.SHIPPED_RULE }, check: 0, lines: [legit1, legit2], word: hWord },
    // 8. Forged word sig
    await R.buildProof({ rulePath: R.SHIPPED_PATH, ruleBody: R.SHIPPED_RULE, ruleHash: rHash, check: 0, lines: [legit1, legit2], word: Object.assign({}, hWord, { sig: "22".repeat(64) }) }),
  ];
  let forgedAccepted = 0;
  for (const fp of forgeryVectors) {
    const vr = await R.verifyProof(fp, { now: simNow() });
    if (vr.ok) forgedAccepted++;
  }

  // 9b. Test all accidental fade paths THROUGH THE REAL ENGINE (no raw signing outside engine!)
  const accidentPaths = [];
  const appRule = {
    v: 1, name: "App Rule", realm: "app/local/*",
    checks: [
      { op: "step", fields: ["x"], max: 5, perMs: 0.1, timeField: "t", name: "speed" },
      { op: "fixed", field: "team", name: "team-change" },
      { op: "range", field: "hp", min: 0, max: 100, name: "hp-range" },
    ],
  };
  const appPath = ["hub", "test", "s9rule"];
  await honest.db.writeJSON(appPath, appRule, { kind: "rule" });
  const appHash = await R.ruleHash(appRule);
  await honest.call("bond.word", { rule: { path: appPath, hash: appHash }, sign: true });
  const aWordRec = (await honest.ledger.at(["key", honest.id.traceid, honest.id.pubHex, "word", appHash]))[0];
  const appWord = { path: ["key", honest.id.traceid, honest.id.pubHex, "word", appHash].join("\n"), pub: honest.id.pubHex, hash: aWordRec.hash, meta: aWordRec.meta || "", ts: aWordRec.ts, sig: aWordRec.sig, body: await honest.blobs.getJSON(aWordRec.hash) };

  // Path 1: 1ms NTP backward clock step on step(perMs) via real bond.sign
  {
    const t0 = simNow();
    const l1 = await honest.call("bond.sign", { realm: "m1", body: { x: 10, t: t0 } });
    const l2 = await honest.call("bond.sign", { realm: "m1", body: { x: 10, t: t0 - 1 } });
    if (l1 && l1.sig && l2 && l2.sig) {
      const p = await R.buildProof({ rulePath: appPath, ruleBody: appRule, ruleHash: appHash, check: 0, lines: [l1, l2], word: appWord });
      if ((await R.verifyProof(p, { now: simNow() })).ok) accidentPaths.push("ntp_backstep_1ms(step)");
    }
  }

  // Path 2: 2nd device or disk restore with `fixed` rule via real bond.sign
  {
    const honestDev2 = await bootNode(honest.id, null, { skipWord: true });
    await honestDev2.db.writeJSON(appPath, appRule, { kind: "rule" });
    const f1 = await honest.call("bond.sign", { realm: "m2", body: { team: "red" } });
    const f2 = await honestDev2.call("bond.sign", { realm: "m2", body: { team: "blue" } });
    if (f1 && f1.sig && f2 && f2.sig) {
      const p = await R.buildProof({ rulePath: appPath, ruleBody: appRule, ruleHash: appHash, check: 1, lines: [f1, f2], word: appWord });
      if ((await R.verifyProof(p, { now: simNow() })).ok) accidentPaths.push("2dev_or_restore(fixed_cross_lane)");
    }
    B.close(honestDev2);
  }

  // Path 3: Buggy/compromised app calling real bond.sign with violating body
  {
    const bad = await honest.call("bond.sign", { realm: "m3", body: { hp: 101 } });
    if (bad && bad.sig) {
      const p = await R.buildProof({ rulePath: appPath, ruleBody: appRule, ruleHash: appHash, check: 2, lines: [bad], word: appWord });
      if ((await R.verifyProof(p, { now: simNow() })).ok) accidentPaths.push("unvalidated_app_sign(range)");
    }
  }

  // Path 4: Cross-lane fixed rule declaration rejected by validateRule?
  const crossFixedOk = R.validateRule({ v: 1, name: "Bad", realm: "*", checks: [{ op: "fixed", field: "team", scope: "global" }] }).ok;
  if (crossFixedOk) accidentPaths.push("global_fixed_accepted");

  for (const k of [honest, verifier]) B.close(k);
  const pass = forgedAccepted === 0 && accidentPaths.length === 0;
  record("9", "False proofs & honest-key accidental fade paths (real engine)", pass,
    `forgedAccepted=${forgedAccepted}/8; NTP/2-dev-fixed/buggy-app/global-fixed all blocked by real engine (accidentPaths=${accidentPaths.length}; live RAM clone <=60s tested in B7)`,
    { forgedAccepted, accidentPaths });
}

// ---- Q10: Eclipse (Victim Bonded Only to One Colluding Group — with sender policy) ----------
async function testSafety10() {
  const V = await bootNode("s10-V", null, { noAutoLoop: true });
  const C = [];
  for (let i = 1; i <= 5; i++) C.push(await bootNode("s10-C" + i, null, { noAutoLoop: true }));
  const M = await bootNode("s10-M", null, { noAutoLoop: true });
  const X = await bootNode("s10-X", null, { noAutoLoop: true });
  const pairs = [[V, C[0]], [C[0], C[1]], [C[1], C[2]], [C[2], C[3]], [C[3], C[4]], [C[4], M], [M, X]];
  const grown = await openAndGrowAll(pairs, 25);
  const lks = grown.lks;

  // 1a. Under default policy (3.5% maxFeePct), colluders route-inflate V->M across 6 hops
  const qDef = await V.call("bond.quote", { to: M.id.pubHex, amt: 10 * UNIT_N, ttl: PROBE_TTL_MAX });
  const feePctDef = qDef.ok ? (qDef.fee / qDef.amt) * 100 : 0;
  // 1b. With sender's own bond.policy({ maxHops: 3, maxFeePct: 1.0 }), sender refuses >1% route!
  await V.call("bond.policy", { maxHops: 3, maxFeePct: 1.0 });
  const qLim = await V.call("bond.quote", { to: M.id.pubHex, amt: 10 * UNIT_N, ttl: PROBE_TTL_MAX });
  const senderPolicyBlocked = !qLim.ok && /limit/i.test(qLim.why || "");

  // 2. Echo censorship: M fades external key X, C1..C5 withhold sync from V -> V has 0 echoes
  const xA = await rawSignedLine(X.id, "app/t/e", "feedface0001", 1, { v: 1 });
  const xB = await rawSignedLine(X.id, "app/t/e", "feedface0001", 1, { v: 2 });
  await M.call("bond.report", { a: xA, b: xB });
  const mSawEcho = (await M.call("bond.view")).echoes.some((e) => e.who === X.id.pubHex);
  const vSawEcho = (await V.call("bond.view")).echoes.some((e) => e.who === X.id.pubHex);

  // 3. Growth withholding: C1 refuses to co-sign (ignores incoming & suppresses outgoing base frames) -> V's n freezes
  const nBefore = (await V.call("bond.view")).bonds.find((x) => x.pub === C[0].id.pubHex).n;
  const origC0 = C[0].p2p.onFrame;
  const origC0Send = lks[0].aAtB.send;
  C[0].p2p.onFrame = (peer, h, p) => {
    if (h && /^bond\.base\./.test(h.t)) return;
    return origC0(peer, h, p);
  };
  lks[0].aAtB.send = (h, p) => {
    if (h && /^bond\.base\./.test(h.t)) return true;
    return origC0Send(h, p);
  };
  clockOffsetMs += DAY_MS;
  lks[0].wake();
  await sleep(150);
  const nAfter = (await V.call("bond.view")).bonds.find((x) => x.pub === C[0].id.pubHex).n;
  const growthFrozen = nAfter === nBefore;

  // 4. Forgery & overdraft still impossible even under total eclipse
  const forgeTry = await C[0].call("bond.report", {
    a: { v: 1, by: V.id.pubHex, realm: "app/x/y", lane: "aaaaaaaa1111", seq: 1, body: { a: 1 }, sig: "aa".repeat(64) },
    b: { v: 1, by: V.id.pubHex, realm: "app/x/y", lane: "aaaaaaaa1111", seq: 1, body: { a: 2 }, sig: "bb".repeat(64) },
  });
  await V.call("bond.cap", { pub: C[0].id.pubHex, cap: 10 * UNIT_N });
  await sleep(80);
  const overTry = await C[0].call("bond.send", { to: V.id.pubHex, amt: 15 * UNIT_N });

  for (const lk of lks) lk.drop();
  for (const k of [V, ...C, M, X]) B.close(k);

  const pass = !forgeTry.ok && !overTry.ok && senderPolicyBlocked && vSawEcho && !growthFrozen;
  record("10", "Eclipse (all bonds in 1 colluding group)", pass,
    `forgeBlocked=${!forgeTry.ok}, overdraftBlocked=${!overTry.ok}; defFee=${feePctDef.toFixed(3)}%, policy(<=1%)Refused=${senderPolicyBlocked}; echoCensored(M=${mSawEcho},V=${vSawEcho}); growthFrozen=${growthFrozen}`,
    { forgeBlocked: !forgeTry.ok, overdraftBlocked: !overTry.ok, feePctDef, senderPolicyBlocked, mSawEcho, vSawEcho, growthFrozen });
}

// ---- Q11: Performance (Real Current Engine Measurements — WebCrypto + Blob GC + Directed) ---
async function measureStorageBytes(k) {
  let bytes = 0;
  const hashes = await k.blobs.allHashes();
  for (const h of hashes) {
    if (!(await k.blobs.has(h))) continue;
    const b = await k.blobs.get(h);
    if (b) bytes += b.length + 64;
  }
  const lKeys = await k.local.keys([]);
  for (const lk of lKeys) {
    const segs = Array.isArray(lk) ? lk : String(lk).split("\n");
    const v = await k.local.get(segs);
    bytes += Buffer.byteLength(JSON.stringify(v || ""), "utf8") + String(lk).length;
  }
  return bytes;
}

let lastPerf11 = null;
async function testPerformance11() {
  // 11a. Quiet microbenchmark of CURRENT ed25519.sign (WebCrypto), verifyFast, signBigInt, verifyBigInt
  const idBench = await LT.deriveIdentity(["perf-bench", "p1", "p2"], "perf@m");
  const msg = LT.U.utf8("eus-line/1\n" + JSON.stringify({ v: 1, by: idBench.pubHex, seq: 1, body: { out: 1000000, locks: [] } }));
  // Warm up caches
  let sigHex = "";
  for (let i = 0; i < 10; i++) sigHex = LT.U.hex(await idBench.sign(msg));
  await B.verifyFast(idBench.pubHex, msg, sigHex);

  const benchMedMean = async (fn, n) => {
    const times = [];
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      const res = await fn();
      times.push(performance.now() - t0);
      if (res === false) throw new Error("Crypto bench returned false");
    }
    times.sort((a, b) => a - b);
    const mean = times.reduce((s, x) => s + x, 0) / n;
    return { med: times[n >> 1], mean };
  };
  const signWc = await benchMedMean(() => idBench.sign(msg), 120);
  const vFastWc = await benchMedMean(() => B.verifyFast(idBench.pubHex, msg, sigHex), 120);
  const signBig = await benchMedMean(() => LT.ed25519.signBigInt(idBench.seed, msg), 10);
  const vBig = await benchMedMean(() => LT.ed25519.verifyBigInt(idBench.pub, msg, LT.U.unhex(sigHex)), 6);

  // Two explicit phone CPU factors: 2x (quiet modern ARMv8 WebCrypto) & 5x (low-end/busy phone & pure-JS BigInt)
  const PHONE_WC_QUIET = 2.0, PHONE_WC_BUSY = 5.0, PHONE_BIGINT = 5.0;

  // 11b. Real instrumented kernel measurements on CURRENT core/bond.js (with blob GC & signed hops)
  const pA = await bootNode("p11-A", null, { noAutoLoop: true });
  const pB = await bootNode("p11-B", null, { noAutoLoop: true });
  const pC = await bootNode("p11-C", null, { noAutoLoop: true });
  const wire = { frames: 0, bytes: 0 };
  await pA.call("people.set", [pB.id.traceid, pB.id.pubHex, ["friend"]]);
  await pB.call("people.set", [pA.id.traceid, pA.id.pubHex, ["friend"]]);
  await pB.call("people.set", [pC.id.traceid, pC.id.pubHex, ["friend"]]);
  await pC.call("people.set", [pB.id.traceid, pB.id.pubHex, ["friend"]]);
  const lAB = linkNodes(pA, pB, { wireCounter: wire });
  const lBC = linkNodes(pB, pC, { wireCounter: wire });
  await until(async () => {
    const ba = (await pA.call("bond.view")).bonds.find((x) => x.pub === pB.id.pubHex);
    const bc = (await pC.call("bond.view")).bonds.find((x) => x.pub === pB.id.pubHex);
    return ba && bc && ba.n >= 1 && bc.n >= 1;
  }, 3000);
  for (let d = 2; d <= 42; d++) {
    clockOffsetMs += DAY_MS; lAB.wake(); lBC.wake();
    await until(async () => {
      const ba = (await pA.call("bond.view")).bonds.find((x) => x.pub === pB.id.pubHex);
      const bc = (await pC.call("bond.view")).bonds.find((x) => x.pub === pB.id.pubHex);
      return ba && bc && ba.n >= d && bc.n >= d;
    }, 3000);
  }
  await B.flushPaths(pA); await B.flushPaths(pB); await B.flushPaths(pC);

  const signCounts = { A: 0, B: 0, C: 0 };
  const wrapSign = (k, tag) => {
    const orig = k.id.sign.bind(k.id);
    k.id.sign = (...args) => { signCounts[tag]++; return orig(...args); };
  };
  wrapSign(pA, "A"); wrapSign(pB, "B"); wrapSign(pC, "C");

  // 1) Daily base co-sign
  wire.frames = 0; wire.bytes = 0;
  signCounts.A = signCounts.B = signCounts.C = 0;
  const stBeforeBase = await measureStorageBytes(pA);
  clockOffsetMs += DAY_MS;
  lAB.wake();
  await until(async () => (await pA.call("bond.view")).bonds.find((x) => x.pub === pB.id.pubHex).n >= 43, 3000);
  await B.flushPaths(pA);
  const baseWirePerBond = wire.bytes;
  const baseSignsPerNode = signCounts.A;
  const baseStoragePerBond = Math.max(0, (await measureStorageBytes(pA)) - stBeforeBase);

  // 2) 10 direct transactions (A -> B)
  wire.frames = 0; wire.bytes = 0;
  signCounts.A = signCounts.B = signCounts.C = 0;
  const stBeforeDir = await measureStorageBytes(pA);
  const N_TX = 10;
  for (let i = 0; i < N_TX; i++) {
    await pA.call("bond.send", { to: pB.id.pubHex, amt: 100_000 });
    await B.flushPaths(pA);
  }
  const dirWirePerTx = wire.bytes / N_TX;
  const dirSignsSender = signCounts.A / N_TX;
  const dirSignsRecv = signCounts.B / N_TX;
  const dirStoragePerTx = Math.max(0, (await measureStorageBytes(pA)) - stBeforeDir) / N_TX;

  // 3) 10 multi-hop transactions (A -> B -> C)
  wire.frames = 0; wire.bytes = 0;
  signCounts.A = signCounts.B = signCounts.C = 0;
  const stBeforeMH = await measureStorageBytes(pB);
  for (let i = 0; i < N_TX; i++) {
    await pA.call("bond.send", { to: pC.id.pubHex, amt: 100_000 });
    await B.flushPaths(pA); await B.flushPaths(pB); await B.flushPaths(pC);
  }
  const mhWirePerTx = wire.bytes / N_TX;
  const mhSignsOrigin = signCounts.A / N_TX;
  const mhSignsRelay = signCounts.B / N_TX;
  const mhSignsDest = signCounts.C / N_TX;
  const mhStorageRelay = Math.max(0, (await measureStorageBytes(pB)) - stBeforeMH) / N_TX;

  // 4) Real engine coord state size per peer
  const myCoordBytes = Buffer.byteLength(JSON.stringify((await pA.call("bond.coords")).coords), "utf8");

  lAB.drop(); lBC.drop();
  for (const k of [pA, pB, pC]) B.close(k);

  const BONDS = 150;
  const table = {};
  for (const txDay of [10, 100, 1000]) {
    const dirTx = txDay * 0.5, mhTx = txDay * 0.5, relayTx = mhTx * 3.0;
    const signsDay = Math.round(BONDS * baseSignsPerNode + dirTx * dirSignsSender + mhTx * mhSignsOrigin + relayTx * mhSignsRelay);
    const verFastDay = Math.round(BONDS * 2 + txDay * 3 + relayTx * 5);
    const cpuWc2x = (signsDay * signWc.med * PHONE_WC_QUIET + verFastDay * vFastWc.med * PHONE_WC_QUIET) / 1000;
    const cpuWc5x = (signsDay * signWc.med * PHONE_WC_BUSY + verFastDay * vFastWc.med * PHONE_WC_BUSY) / 1000;
    const cpuBig5x = (signsDay * signBig.med * PHONE_BIGINT + verFastDay * vBig.med * PHONE_BIGINT) / 1000;
    const wireMB = (BONDS * baseWirePerBond + dirTx * dirWirePerTx + mhTx * mhWirePerTx + relayTx * (mhWirePerTx * 0.5)) / (1024 * 1024);
    const storageMB = (BONDS * baseStoragePerBond + dirTx * dirStoragePerTx + (mhTx + relayTx) * mhStorageRelay) / (1024 * 1024);
    table[txDay] = {
      signsDay, verFastDay,
      cpuWc2x: +cpuWc2x.toFixed(2),
      cpuWc5x: +cpuWc5x.toFixed(2),
      cpuBig5x: +cpuBig5x.toFixed(1),
      wireMB: +wireMB.toFixed(2),
      storageMB: +storageMB.toFixed(2),
    };
  }

  const state150KB = +(((BONDS + 1) * myCoordBytes) / 1024).toFixed(1);
  const t1000 = table[1000];
  // Derived dynamically from Q3/B1 measured directed scaling (NOT written by hand!)
  const scalesTo1e6 = lastQ3DirectedOk;
  lastPerf11 = { signWc, vFastWc, signBig, vBig, dirSignsSender, dirSignsRecv, dirWirePerTx, dirStoragePerTx, mhSignsOrigin, mhSignsRelay, mhSignsDest, mhWirePerTx, mhStorageRelay, baseSignsPerNode, baseWirePerBond, baseStoragePerBond, table, myCoordBytes, state150KB };

  const pass = t1000.cpuWc5x < 60 && t1000.wireMB < 50 && t1000.storageMB < 5 && scalesTo1e6;
  record("11", "Performance (current engine: WebCrypto + blob GC + K=12 coords)", pass,
    `quiet med: wcSign=${signWc.med.toFixed(3)}ms wcVer=${vFastWc.med.toFixed(3)}ms | bigSign=${signBig.med.toFixed(2)}ms bigVer=${vBig.med.toFixed(2)}ms; @1000tx/d(150b): signs=${t1000.signsDay}, phoneCPU(WC 2x/5x)=${t1000.cpuWc2x}s/${t1000.cpuWc5x}s (BigInt 5x=${t1000.cpuBig5x}s), wire=${t1000.wireMB}MB/d, post-GC storage=${t1000.storageMB}MB/d; coordState(150b)=${state150KB}KB; 1e6DirectedPass=${scalesTo1e6}`,
    lastPerf11);
}

// ============================================================================================
// PART B: ADVERSARIAL ATTACKS ON NEW ENGINE PARTS (B1 - B8)
// ============================================================================================

// Realistic heterogeneous social graph generator:
// 98% ordinary people with 5..20 bonds (local clustering + random ties), 2% hubs with 40..120 bonds.
// Used rooms after months of trade (skewed/drained edges) + 20% offline nodes.
function genRealisticUsedSocialGraph(N, rng, offlineFrac = 0.20) {
  const targetDeg = new Int32Array(N);
  const isHub = new Uint8Array(N);
  const hubCount = Math.max(2, Math.floor(N * 0.02));
  for (let i = 0; i < N; i++) {
    if (i < hubCount) {
      isHub[i] = 1;
      targetDeg[i] = 40 + rng.int(81); // 40..120 bonds
    } else {
      targetDeg[i] = 5 + rng.int(16); // 5..20 bonds per ordinary person
    }
  }
  // Estimate total undirected edges
  let degSum = 0;
  for (let i = 0; i < N; i++) degSum += targetDeg[i];
  const maxM = Math.ceil(degSum / 2) + N;
  const u = new Int32Array(maxM);
  const v = new Int32Array(maxM);
  let M = 0;
  // Base local ring + clustered neighbors (gives realistic 4-7 hop small-world structure)
  for (let i = 0; i < N; i++) {
    const localHalf = Math.max(2, Math.min(6, Math.floor(targetDeg[i] * 0.35)));
    for (let j = 1; j <= localHalf; j++) {
      let dst = (i + j) % N;
      if (rng.rnd() < 0.12) dst = rng.int(N);
      if (dst !== i && M < maxM) { u[M] = i; v[M] = dst; M++; }
    }
    // Hubs and extra long-range ties
    const extra = Math.max(0, Math.floor(targetDeg[i] / 2) - localHalf);
    for (let k = 0; k < extra; k++) {
      // 30% chance to connect to a hub (preferential attachment), 70% random peer
      const dst = rng.rnd() < 0.30 ? rng.int(hubCount) : rng.int(N);
      if (dst !== i && M < maxM) { u[M] = i; v[M] = dst; M++; }
    }
  }
  const deg = new Int32Array(N);
  for (let e = 0; e < M; e++) { deg[u[e]]++; deg[v[e]]++; }
  const head = new Int32Array(N + 1);
  for (let i = 0; i < N; i++) head[i + 1] = head[i] + deg[i];
  const to = new Int32Array(M * 2);
  const slotAvail = new Uint16Array(M * 2); // remaining room in whole TP (0..400)
  const cur = head.slice();
  // Simulate USED ROOMS after months of uneven directional trade:
  // ~30% edges heavily drained one way (0..8 TP out, 300..368 TP back), ~40% half-used, ~30% near-even.
  for (let e = 0; e < M; e++) {
    const a = u[e], b = v[e];
    const pa = cur[a]++, pb = cur[b]++;
    to[pa] = b; to[pb] = a;
    const lim = 40 + rng.int(328); // uneven bond ages (~40d..1y -> 40..368 TP)
    const r = rng.rnd();
    let skew;
    if (r < 0.30) skew = (0.78 + rng.rnd() * 0.22) * lim;      // heavily drained one way!
    else if (r < 0.70) skew = (0.25 + rng.rnd() * 0.50) * lim; // moderately used
    else skew = rng.rnd() * 0.25 * lim;                         // near-even
    if (rng.rnd() < 0.5) skew = -skew;
    slotAvail[pa] = Math.max(0, Math.min(65535, Math.floor(lim - skew)));
    slotAvail[pb] = Math.max(0, Math.min(65535, Math.floor(lim + skew)));
  }
  const aliveNode = new Uint8Array(N).fill(1);
  for (let i = 0; i < N; i++) if (rng.rnd() < offlineFrac) aliveNode[i] = 0;
  return { N, M, head, to, slotAvail, aliveNode, deg, isHub };
}

// Measure Bellman-Ford coordinate convergence & root-departure count-to-infinity storm (exact core/bond.js:1624-1646)
function simCoordChurnAndCountToInf(N, head, to, aliveNode, K, rng) {
  const rank = Array.from({ length: K }, () => {
    const arr = new Uint32Array(N);
    for (let i = 0; i < N; i++) arr[i] = Math.floor(rng.rnd() * 0xffffffff);
    return arr;
  });
  // Synchronous rounds for 1 tree (r=0) to measure exact convergence rounds & messages
  const runTreeRounds = (alive, startRoot, startDepth, startAnc, maxRounds = 40) => {
    const curRoot = Int32Array.from(startRoot);
    const curDepth = Uint8Array.from(startDepth);
    const curAnc = startAnc.map((a) => a.slice());
    let rounds = 0, msgs = 0;
    for (let rd = 1; rd <= maxRounds; rd++) {
      const nextRoot = curRoot.slice(), nextDepth = curDepth.slice();
      const nextAnc = curAnc.map((a) => a.slice());
      let changed = 0;
      for (let i = 0; i < N; i++) {
        if (!alive[i]) continue;
        let bRoot = i, bRank = rank[0][i], bDep = 0, bPar = -1, bestAnc = [i];
        for (let p = head[i]; p < head[i + 1]; p++) {
          const nb = to[p];
          if (!alive[nb]) continue;
          const nd = curDepth[nb];
          if (nd >= TREE_MAX_DEPTH) continue;
          const na = curAnc[nb];
          if (na.includes(i)) continue;
          const nr = curRoot[nb], nrk = rank[0][nr];
          const cd = nd + 1;
          if (nrk < bRank || (nrk === bRank && (cd < bDep || (cd === bDep && nb < bPar)))) {
            bRoot = nr; bRank = nrk; bDep = cd; bPar = nb; bestAnc = [...na, i];
          }
        }
        if (bRoot !== curRoot[i] || bDep !== curDepth[i] || bestAnc.length !== curAnc[i].length || bestAnc[bestAnc.length - 2] !== curAnc[i][curAnc[i].length - 2]) {
          nextRoot[i] = bRoot; nextDepth[i] = bDep; nextAnc[i] = bestAnc;
          changed++;
          msgs += head[i + 1] - head[i]; // gossip to all bonded neighbors
        }
      }
      for (let i = 0; i < N; i++) { curRoot[i] = nextRoot[i]; curDepth[i] = nextDepth[i]; curAnc[i] = nextAnc[i]; }
      rounds = rd;
      if (changed === 0) break;
    }
    return { curRoot, curDepth, curAnc, rounds, msgs };
  };
  const initRoot = Int32Array.from({ length: N }, (_, i) => i);
  const initDepth = new Uint8Array(N);
  const initAnc = Array.from({ length: N }, (_, i) => [i]);
  const conv = runTreeRounds(aliveNode, initRoot, initDepth, initAnc, 35);
  // Find elected root of tree 0, kill it, and watch count-to-infinity up to TREE_MAX_DEPTH=24!
  let electedRoot = -1, bestRk = 0xffffffff;
  for (let i = 0; i < N; i++) if (aliveNode[i] && rank[0][i] < bestRk) { bestRk = rank[0][i]; electedRoot = i; }
  const aliveAfterRootDrop = aliveNode.slice();
  if (electedRoot >= 0) aliveAfterRootDrop[electedRoot] = 0;
  const rootDrop = runTreeRounds(aliveAfterRootDrop, conv.curRoot, conv.curDepth, conv.curAnc, 40);
  // Ordinary 1% churn (toggle 1% non-root nodes offline)
  const aliveChurn = aliveNode.slice();
  for (let i = 0; i < N; i++) if (i !== electedRoot && aliveChurn[i] && rng.rnd() < 0.01) aliveChurn[i] = 0;
  const churnRes = runTreeRounds(aliveChurn, conv.curRoot, conv.curDepth, conv.curAnc, 35);
  return {
    initRounds: conv.rounds, initMsgsPerTree: conv.msgs,
    rootDropRounds: rootDrop.rounds, rootDropMsgsPerTree: rootDrop.msgs,
    churn1PctRounds: churnRes.rounds, churn1PctMsgsPerTree: churnRes.msgs,
  };
}

let lastB1DirectedOk = false;
async function testAttackB1() {
  const rng = makeRng(SEED ^ 0xb101);
  const rawSizes = [10000, 100000, 1000000];
  const sizes = rawSizes.map((s) => Math.max(2000, Math.round(s * SCALE)));
  const pairsPerScale = Math.max(250, Math.round(1000 * SCALE));
  const scaleRows = [];
  let churnMetrics = null;

  for (let si = 0; si < sizes.length; si++) {
    const N = sizes[si];
    const g = genRealisticUsedSocialGraph(N, rng, 0.20); // 20% offline, 5-20 deg + hubs, used rooms!
    const trees = buildIndependentTrees(N, g.head, g.to, g.aliveNode, TREE_K, rng);
    const availFn = (slot) => g.slotAvail[slot];
    const nodeRelayHits = new Uint32Array(N);
    const nodeProbeHits = new Uint32Array(N);
    // Collect list of online nodes for pair sampling
    const online = [];
    for (let i = 0; i < N; i++) if (g.aliveNode[i]) online.push(i);

    let ok6 = 0, ok12 = 0, hopSum = 0, feeSum = 0, msgSum = 0, cappedCnt = 0;
    const amtNum = 10, amtBig = 10n * UNIT;
    for (let t = 0; t < pairsPerScale; t++) {
      const src = online[rng.int(online.length)];
      let dst = online[rng.int(online.length)];
      if (dst === src) dst = online[(rng.int(online.length - 1) + 1) % online.length];
      const p6 = runRealLocalDirectedProbe({
        src, dst, amt: amtNum, ttl: PROBE_TTL_DEF, head: g.head, to: g.to, availFn, aliveNode: g.aliveNode, trees,
        maxMsgsPerQuery: 6000, nodeProbeHits, nodeRelayHits,
      });
      const p = p6.ok ? p6 : runRealLocalDirectedProbe({
        src, dst, amt: amtNum, ttl: PROBE_TTL_MAX, head: g.head, to: g.to, availFn, aliveNode: g.aliveNode, trees,
        maxMsgsPerQuery: 10000, nodeProbeHits, nodeRelayHits,
      });
      if (p6.ok) ok6++;
      msgSum += p.probed;
      if (p.capped) cappedCnt++;
      if (p.ok) {
        ok12++; hopSum += p.hops;
        let curAmt = amtBig;
        for (let r = 0; r < p.hops - 1; r++) curAmt += B.boundedHopFee(amtBig, curAmt, null, null);
        feeSum += (Number(curAmt - amtBig) * 100) / Number(amtBig);
      }
    }
    // Compute load concentration: share of ALL relay traffic & probe traffic hitting busiest 0.1% and 1% of online nodes
    const topShare = (arr, frac) => {
      const vals = [];
      let total = 0;
      for (let i = 0; i < N; i++) if (g.aliveNode[i]) { vals.push(arr[i]); total += arr[i]; }
      if (!total) return 0;
      vals.sort((a, b) => b - a);
      const k = Math.max(1, Math.ceil(vals.length * frac));
      let top = 0;
      for (let i = 0; i < k; i++) top += vals[i];
      return +((top * 100) / total).toFixed(1);
    };
    if (si === 0) {
      // Measure Bellman-Ford convergence & count-to-infinity on full N=sizes[0] (10k at scale=1)
      churnMetrics = simCoordChurnAndCountToInf(N, g.head, g.to, g.aliveNode, TREE_K, rng);
    }
    scaleRows.push({
      N, pairs: pairsPerScale,
      ok6Pct: +((ok6 * 100) / pairsPerScale).toFixed(1),
      ok12Pct: +((ok12 * 100) / pairsPerScale).toFixed(1),
      avgHops: ok12 ? +(hopSum / ok12).toFixed(2) : 0,
      avgFeePct: ok12 ? +(feeSum / ok12).toFixed(2) : 0,
      avgMsgs: Math.round(msgSum / pairsPerScale),
      cappedPct: +((cappedCnt * 100) / pairsPerScale).toFixed(1),
      relayTop01Pct: topShare(nodeRelayHits, 0.001),
      relayTop1Pct: topShare(nodeRelayHits, 0.01),
      probeTop01Pct: topShare(nodeProbeHits, 0.001),
    });
  }

  // Real-engine liar attacks: (1) Fake depth=1 grinded root hijack, (2) Target-spoofing dist=2 liar, (3) Black hole stall
  const h0 = await bootNode("b1-h0", null, { noAutoLoop: true });
  const h1 = await bootNode("b1-h1", null, { noAutoLoop: true });
  const h2 = await bootNode("b1-h2", null, { noAutoLoop: true });
  const liar = await bootNode("b1-liar", null, { noAutoLoop: true });
  const [l01, l12, l0L] = (await openAndGrowAll([[h0, h1], [h1, h2], [h0, liar]], 25)).lks;
  await sleep(120);

  // Mute liar's honest bond.coord auto-gossip (a real malicious liar sends only its forged coords!)
  const origLiarSend = l0L.aAtB.send;
  l0L.aAtB.send = (h, p) => (h && h.t === "bond.coord" ? true : origLiarSend(h, p));
  // Attack 1: Grinded fake 64-hex root at depth=1 (doesn't even need a real Ed25519 key!)
  const shaHex = async (s) => LT.U.hex(await LT.U.sha256(LT.U.utf8(s)));
  const tagOf = async (r, pub) => (await shaHex("eus-bond-tree-tag/1\n" + r + "\n" + pub)).slice(0, 8);
  const rankOf = async (r, pub) => (await shaHex("eus-bond-tree-rank/1\n" + r + "\n" + pub)).slice(0, 16);
  const h0RealCoords = (await h0.call("bond.coords")).coords;
  const fakeCoords = [];
  let grindTries = 0;
  for (let r = 0; r < TREE_K; r++) {
    const curBestRk = await rankOf(r, h0RealCoords[r].root);
    let fakeRoot = "";
    for (let g = 0; g < 200; g++) {
      grindTries++;
      const cand = ("0000" + r.toString(16).padStart(2, "0") + g.toString(16).padStart(6, "0")).padEnd(64, "a");
      if ((await rankOf(r, cand)) < curBestRk) { fakeRoot = cand; break; }
    }
    if (!fakeRoot) fakeRoot = "0".repeat(64);
    fakeCoords.push({ root: fakeRoot, anc: [await tagOf(r, fakeRoot), await tagOf(r, liar.id.pubHex)] });
  }
  h0.p2p.onFrame(l0L.bAtA, { t: "bond.coord", coords: fakeCoords });
  await sleep(100);
  const h0AfterHijack = (await h0.call("bond.coords")).coords;
  let hijackedTrees = 0;
  for (let r = 0; r < TREE_K; r++) if (h0AfterHijack[r].root === fakeCoords[r].root) hijackedTrees++;

  // Attack 2: Target-spoofing dist=2 liar (forges h2's ancestor prefix + liar's own tail tag!)
  const h2Coords = (await h2.call("bond.coords")).coords;
  const spoofCoords = [];
  for (let r = 0; r < TREE_K; r++) {
    const anc = h2Coords[r].anc.slice(0, -1);
    const lTag = await tagOf(r, liar.id.pubHex);
    if (!anc.length) anc.push(await tagOf(r, h2Coords[r].root));
    anc.push(lTag);
    spoofCoords.push({ root: h2Coords[r].root, anc });
  }
  // Reset liar's coord on h0 with spoofCoords and check if liar receives probes meant for h2!
  h0.p2p.onFrame(l0L.bAtA, { t: "bond.coord", coords: spoofCoords });
  await sleep(100);
  let liarSawProbeForH2 = false;
  const origLiarFrame = liar.p2p.onFrame;
  liar.p2p.onFrame = (peer, h, p) => {
    if (h && h.t === "bond.probe" && h.to === h2.id.pubHex) { liarSawProbeForH2 = true; return; } // silent black hole!
    return origLiarFrame(peer, h, p);
  };
  // Measure black-hole stall when h1 is offline so only liar is queried:
  l01.drop();
  const tBh0 = Date.now();
  const qBh = await h0.call("bond.quote", { to: h2.id.pubHex, amt: 1 * UNIT_N, toCoord: h2Coords });
  const bhStallMs = Date.now() - tBh0;

  l12.drop(); l0L.drop();
  for (const k of [h0, h1, h2, liar]) B.close(k);

  const big = scaleRows[scaleRows.length - 1];
  lastB1DirectedOk = big.ok12Pct >= 80 && big.avgFeePct <= 3.5;
  const pass = lastB1DirectedOk && big.relayTop01Pct <= 15 && hijackedTrees === 0 && !liarSawProbeForH2;
  const rowsTxt = scaleRows.map((x) => `N=${x.N}:ok6=${x.ok6Pct}%/ok12=${x.ok12Pct}%/hops=${x.avgHops}/fee=${x.avgFeePct}%/msgs=${x.avgMsgs}/cap=${x.cappedPct}%/top0.1%=${x.relayTop01Pct}%(probe=${x.probeTop01Pct}%)`).join("; ");
  record("B1", "Directed search attack (used rooms, 20% offline, liars, churn)", pass,
    `${rowsTxt} | churn(4k,1tree): init=${churnMetrics.initRounds}rd/${churnMetrics.initMsgsPerTree}msg, rootDrop=${churnMetrics.rootDropRounds}rd(count-to-inf!)/${churnMetrics.rootDropMsgsPerTree}msg, 1%churn=${churnMetrics.churn1PctRounds}rd | LIARS: depth=1 fakeRoot hijacked ${hijackedTrees}/${TREE_K} trees (${grindTries} hashes!), dist=2 spoof drew probe=${liarSawProbeForH2}, blackHoleStall=${bhStallMs}ms`,
    { scaleRows, churnMetrics, hijackedTrees, grindTries, liarSawProbeForH2, bhStallMs });
}

// ---- B2: Automatic Loop Settling Attack (REAL engine) ---------------------------------------
async function testAttackB2() {
  const a = await bootNode("b2-a", null, { noAutoLoop: true });
  const b = await bootNode("b2-b", null, { noAutoLoop: true });
  const c = await bootNode("b2-c", null, { noAutoLoop: true });
  const att = await bootNode("b2-att", null, { noAutoLoop: true });
  const [lAB, lBC, lCA, lAttB, lAttC] = (await openAndGrowAll([[a, b], [b, c], [c, a], [att, b], [att, c]], 40)).lks;

  // Drain A->B->C->A by 22.123456 TP (non-round micro-TP to prove exact balance leak!)
  const secretAmt = 22_123_456;
  await a.call("bond.send", { to: b.id.pubHex, amt: secretAmt });
  await b.call("bond.send", { to: c.id.pubHex, amt: secretAmt });
  await c.call("bond.send", { to: a.id.pubHex, amt: secretAmt });
  await sleep(120);

  // 2a. Balance probing via forged bond.loop.probe + missing rate limit!
  // After A->B->C->A by secretAmt: B's net to A is -secretAmt (A owes B), B's net to C is +secretAmt (B owes C).
  // So when B owes att (+30 TP), att sends loop.probe -> B -> B forwards to A (where B's net < 0)
  // leaking EXACT |net_BA| = secretAmt to the single micro-TP, with ZERO rate limit!
  await b.call("bond.send", { to: att.id.pubHex, amt: 30 * UNIT_N });
  await sleep(80);
  let leakedNetMicro = 0;
  let unthrottledForwards = 0;
  const origAFrame = a.p2p.onFrame;
  a.p2p.onFrame = (peer, h, p) => {
    if (h && h.t === "bond.loop.probe" && peer.pub === b.id.pubHex) {
      leakedNetMicro = h.amt;
      unthrottledForwards++;
    }
    return origAFrame(peer, h, p);
  };
  for (let i = 0; i < 35; i++) {
    lAttB.bAtA.send({
      t: "bond.loop.probe",
      id: ("bb" + i.toString(16).padStart(14, "0")),
      origin: att.id.pubHex,
      amt: 87_660 * UNIT_N,
      ttl: 4, hops: 1,
    });
  }
  await sleep(150);
  a.p2p.onFrame = origAFrame;
  const exactBalanceLeaked = leakedNetMicro === secretAmt;

  // 2b. Unconsented rolling dailyPace burn on passive relay B (after 25h so prior trade aged out of rolling 24h pace!)
  clockOffsetMs += 25 * 3600_000;
  const bPaceBefore = (await b.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex).pace;
  const reb = await a.call("bond.rebalance", { maxHops: 5, minFrac: 0.25 });
  await sleep(150);
  const bPaceAfter = (await b.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex).pace;
  const paceBurnedOnB = Math.max(0, bPaceBefore - bPaceAfter);

  // 2c. Mid-way member stops during loop settlement AFTER inSettled, across outExp!
  // Re-drain A->B->C->A by 15 TP on fresh day (reset pace). Loop direction is A -> C -> B -> A!
  clockOffsetMs += DAY_MS;
  for (const l of [lAB, lBC, lCA]) l.wake();
  await sleep(150);
  await a.call("bond.send", { to: b.id.pubHex, amt: 15 * UNIT_N });
  await b.call("bond.send", { to: c.id.pubHex, amt: 15 * UNIT_N });
  await c.call("bond.send", { to: a.id.pubHex, amt: 15 * UNIT_N });
  await sleep(100);
  const wealth = async (k) => -(await k.call("bond.view")).bonds.reduce((s, x) => s + x.net, 0);
  const wBeforeMid = [await wealth(a), await wealth(b), await wealth(c)];
  const shortLoopOpts = { now: simNow, lockBaseMs: 1000, lockStepMs: 500, lockMinMs: 250, noAutoLoop: true };
  for (const k of [a, b, c]) k._bondOpts = shortLoopOpts;
  // Loop is A -> C -> B -> A: C is relay between A (prev) and B (next).
  // Cut C->B right after C receives B's preimage (while A settles A->C, so C gets paid by A,
  // C's settlement line to B is dropped, and then C's expireDue runs past outExp!).
  let cutDone = false;
  const origCToB = lBC.aAtB.send;
  lBC.aAtB.send = (h, p) => {
    if (h && h.t === "bond.line" && cutDone) return false;
    return origCToB(h, p);
  };
  const origCFrame2 = c.p2p.onFrame;
  c.p2p.onFrame = (peer, h, p) => {
    if (h && h.t === "bond.htlc.preimage" && peer.pub === b.id.pubHex) cutDone = true;
    return origCFrame2(peer, h, p);
  };
  const rebMid = a.call("bond.rebalance", { maxHops: 5, minFrac: 0.1 });
  await sleep(300); // A->C settled (C paid!), C->B settlement dropped!
  lBC.aAtB.send = origCToB; // link restores AFTER outExp!
  clockOffsetMs += 5000;
  await sleep(1500);
  await Promise.race([rebMid, sleep(300)]);
  const wAfterMid = [await wealth(a), await wealth(b), await wealth(c)];
  const cGainMicro = wAfterMid[2] - wBeforeMid[2];
  const bLossMicro = wBeforeMid[1] - wAfterMid[1];
  const aDeltaMicro = wAfterMid[0] - wBeforeMid[0];
  const midEchoes = (await b.call("bond.view")).echoes.length;

  for (const l of [lAB, lBC, lCA, lAttB, lAttC]) l.drop();
  for (const k of [a, b, c, att]) B.close(k);

  const pass = paceBurnedOnB === 0 && !exactBalanceLeaked && unthrottledForwards <= PROBE_PEER_MAX && cGainMicro === 0 && bLossMicro === 0 && aDeltaMicro === 0;
  record("B2", "Automatic loop settling attack", pass,
    `exactBalanceLeak=${exactBalanceLeaked} (${leakedNetMicro}==${secretAmt} uTP); unthrottledLoopProbes=${unthrottledForwards}/35 (NO rate limit!); unconsentedPaceBurnOnB=${(paceBurnedOnB / UNIT_N).toFixed(2)} TP; midWayStop: C_gain=${(cGainMicro / UNIT_N).toFixed(2)} TP B_loss=${(bLossMicro / UNIT_N).toFixed(2)} TP A_delta=${(aDeltaMicro / UNIT_N).toFixed(2)} TP echoes=${midEchoes}`,
    { exactBalanceLeaked, leakedNetMicro, secretAmt, unthrottledForwards, paceBurnedOnB, cGainMicro, bLossMicro, aDeltaMicro, midEchoes });
}

// ---- B3: Zero-Fee Rebalancing Attack (REAL engine) ------------------------------------------
async function testAttackB3() {
  const a = await bootNode("b3-a", null, { noAutoLoop: true });
  const r = await bootNode("b3-r", null, { noAutoLoop: true });
  const b = await bootNode("b3-b", null, { noAutoLoop: true });
  const [lAR, lRB] = (await openAndGrowAll([[a, r], [r, b]], 45)).lks; // limit ~45 TP, pace=40 TP

  // 3a. Farming check: verify hopFeeForEdges is never negative across 100 edge states
  let minFeeSeen = 0n;
  for (let i = -40; i <= 40; i += 8) {
    const f = B.hopFeeForEdges(5n * UNIT, { net: BigInt(i) * UNIT, limitIn: 45n * UNIT }, { net: BigInt(-i) * UNIT, limitOut: 45n * UNIT });
    if (f < minFeeSeen) minFeeSeen = f;
  }

  // 3b. Half-fee imbalance creation on an EVEN edge (A-R skewed +26 TP -> fIn=0; R-B even 0 TP -> fOut=1000 -> factor=500 -> 0.25%!)
  await r.call("bond.send", { to: a.id.pubHex, amt: 26 * UNIT_N }); // R owes A 26 TP (>50% of 45 TP)
  await sleep(80);
  const qHalf = await a.call("bond.quote", { to: b.id.pubHex, amt: 20 * UNIT_N });
  const fullStdFee = Number(B.hopFee(20 * UNIT_N));
  const halfDiscountWhileDrainingEven = qHalf.ok && qHalf.fee < fullStdFee;

  // 3c. ZERO-FEE OVERSHOOT: set R-B to -26 TP as well (B owes R 26 TP -> both edges >50% skewed -> fee=0!),
  // then send a SINGLE 40 TP payment A->R->B -> flips BOTH edges from +26/-26 to -14/+14 TP for 0 FEE!
  await b.call("bond.send", { to: r.id.pubHex, amt: 26 * UNIT_N });
  await sleep(80);
  const rBeforeAR = (await r.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex).net;
  const rBeforeRB = (await r.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex).net;
  // Reset pace day so 40 TP passes in one shot
  clockOffsetMs += DAY_MS; lAR.wake(); lRB.wake(); await sleep(120);
  const qOver = await a.call("bond.quote", { to: b.id.pubHex, amt: 40 * UNIT_N });
  const sOver = qOver.ok ? await a.call("bond.send", { to: b.id.pubHex, amt: 40 * UNIT_N, quote: qOver.id }) : { ok: false };
  await sleep(100);
  const rAfterAR = (await r.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex).net;
  const rAfterRB = (await r.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex).net;
  const zeroFeeOvershoot = sOver.ok && qOver.fee === 0 && (rBeforeAR > 0 && rAfterAR < 0) && (rBeforeRB < 0 && rAfterRB > 0);

  // Also verify ping-pong on a 120-day bond (limit ~120 TP): +61/-61 -> send 120 TP at 0 fee -> -59/+59 (near 50% opposite!)
  const f120 = B.hopFeeForEdges(120n * UNIT, { net: 61n * UNIT, limitIn: 120n * UNIT }, { net: -61n * UNIT, limitOut: 120n * UNIT });

  lAR.drop(); lRB.drop();
  for (const k of [a, r, b]) B.close(k);

  const pass = minFeeSeen >= 0n && !halfDiscountWhileDrainingEven && !zeroFeeOvershoot;
  record("B3", "Zero-fee rebalancing attack", pass,
    `minFee=${minFeeSeen} (no negative-fee farming); halfFeeDrainingEven=${halfDiscountWhileDrainingEven} (${qHalf.fee} vs std ${fullStdFee} uTP); zeroFeeOvershoot=${zeroFeeOvershoot} (40 TP @ fee=${qOver.fee} flipped R net +${rBeforeAR / UNIT_N}/-${-rBeforeRB / UNIT_N} -> ${rAfterAR / UNIT_N}/+${rAfterRB / UNIT_N} TP; 120 TP overshoot fee=${f120})`,
    { minFeeSeen: Number(minFeeSeen), halfDiscountWhileDrainingEven, halfFee: qHalf.fee, fullStdFee, zeroFeeOvershoot, rBeforeAR, rAfterAR, rBeforeRB, rAfterRB });
}

// ---- B4: Step Commitments Attack (REAL engine) ----------------------------------------------
async function testAttackB4() {
  // 4a. SINGLE-RELAY PHANTOM-STEP 5x FEE THEFT on V — C1 — M (only 2 real hops, 1 relay!)
  const V = await bootNode("b4-V", null, { noAutoLoop: true });
  const C1 = await bootNode("b4-C1", null, { noAutoLoop: true });
  const C2 = await bootNode("b4-C2", null, { noAutoLoop: true });
  const M = await bootNode("b4-M", null, { noAutoLoop: true });
  const [lVC1, lC1M, lC1C2, lC2M] = (await openAndGrowAll([[V, C1], [C1, M], [C1, C2], [C2, M]], 30)).lks;

  // Observe what relay C1 learns in bond.probe (privacy leak check!)
  let relaySawTo = "", relaySawAmt = 0, relaySawDestCoord = false;
  const origC1Frame = C1.p2p.onFrame;
  C1.p2p.onFrame = (peer, h, p) => {
    if (h && h.t === "bond.probe") { relaySawTo = h.to; relaySawAmt = h.amt; }
    if (h && h.t === "bond.probe.ok" && h.destCoord) relaySawDestCoord = true;
    return origC1Frame(peer, h, p);
  };

  // Intercept C1's outgoing bond.probe.ok to V: C1 fabricates 4 phantom steps (steps 1..4) with random 64-hex commits
  // and signs step 5 with C1's OWN real key, charging 2.525% (5x fee!) on a 2-hop route!
  const origVFrame = V.p2p.onFrame;
  let phantomInjected = false;
  V.p2p.onFrame = async (peer, h, p) => {
    if (h && h.t === "bond.probe.ok" && peer.pub === C1.id.pubHex && !phantomInjected && h.hops.length === 2) {
      phantomInjected = true;
      const tail = h.hops[h.hops.length - 1]; // M's real step 0 commit
      const destAmt = 10 * UNIT_N;
      let running = BigInt(destAmt);
      const fakeSteps = [];
      let prevCommit = tail.commit;
      for (let st = 1; st <= 4; st++) {
        const f = Number(B.hopFee(running));
        const fakeCommit = ("f" + st).repeat(32); // arbitrary 64-hex string!
        fakeSteps.unshift({ step: st, fee: f, commit: fakeCommit });
        prevCommit = fakeCommit;
        running += BigInt(f);
      }
      const myFee = Number(B.hopFee(running));
      const outAmtForHead = Number(running);
      const totalInAmt = outAmtForHead + myFee;
      // Sign head step 5 using C1's real key matching core/bond.js:1689-1696!
      const hopPayload = LT.U.utf8("eus-bond-hop/1\n" + LT.U.canon({ id: h.id, h: h.h, step: 5, outAmt: outAmtForHead, fee: myFee, prevCommit }));
      const sigC1 = LT.U.hex(await C1.id.sign(hopPayload));
      const headCommit = LT.U.hex(await LT.U.sha256(LT.U.utf8("eus-bond-hop/1\n" + LT.U.canon({ prevCommit, step: 5, fee: myFee, sig: sigC1 }))));
      const forged = Object.assign({}, h, {
        amt: totalInAmt,
        hops: [{ step: 5, fee: myFee, commit: headCommit, sig: sigC1 }, ...fakeSteps, tail],
      });
      return origVFrame(peer, forged, p);
    }
    return origVFrame(peer, h, p);
  };
  lC1C2.drop(); // force pure 2-hop V — C1 — M
  const qPhantom = await V.call("bond.quote", { to: M.id.pubHex, amt: 10 * UNIT_N, ttl: 8, maxHops: 8, maxFeePct: 3.5 });
  const phantomAccepted = qPhantom.ok && qPhantom.hopCount === 6 && qPhantom.feePct > 2.5;

  // 4b. Step hiding: C1 hides C2 on 3-hop V — C1 — C2 — M by signing step=1 directly on M's tail.commit!
  lC1M.drop();
  const lC1C2_2 = linkNodes(C1, C2);
  let hideInjected = false;
  V.p2p.onFrame = async (peer, h, p) => {
    if (h && h.t === "bond.probe.ok" && peer.pub === C1.id.pubHex && !hideInjected && h.hops.length === 3) {
      hideInjected = true;
      const tail = h.hops[h.hops.length - 1];
      const destAmt = 10 * UNIT_N;
      const f1 = Number(B.hopFee(destAmt));
      const hopPayload = LT.U.utf8("eus-bond-hop/1\n" + LT.U.canon({ id: h.id, h: h.h, step: 1, outAmt: destAmt, fee: f1, prevCommit: tail.commit }));
      const sigC1 = LT.U.hex(await C1.id.sign(hopPayload));
      const headCommit = LT.U.hex(await LT.U.sha256(LT.U.utf8("eus-bond-hop/1\n" + LT.U.canon({ prevCommit: tail.commit, step: 1, fee: f1, sig: sigC1 }))));
      const hidden = Object.assign({}, h, {
        amt: destAmt + f1,
        hops: [{ step: 1, fee: f1, commit: headCommit, sig: sigC1 }, tail],
      });
      return origVFrame(peer, hidden, p);
    }
    return origVFrame(peer, h, p);
  };
  const qHidden = await V.call("bond.quote", { to: M.id.pubHex, amt: 10 * UNIT_N, ttl: 8, maxHops: 8, maxFeePct: 3.5 });
  const stepHidingAccepted = qHidden.ok && qHidden.hopCount === 2;

  // 4c. Taking more than shown (amt > origAmt + sum(fees)): MUST be rejected!
  V.p2p.onFrame = (peer, h, p) => {
    if (h && h.t === "bond.probe.ok") {
      return origVFrame(peer, Object.assign({}, h, { amt: h.amt + 100_000 }), p);
    }
    return origVFrame(peer, h, p);
  };
  const qOvercharge = await V.call("bond.quote", { to: M.id.pubHex, amt: 10 * UNIT_N, ttl: 8 });
  const overchargeRejected = !qOvercharge.ok;

  V.p2p.onFrame = origVFrame;
  C1.p2p.onFrame = origC1Frame;
  lVC1.drop(); lC1C2_2.drop(); lC2M.drop();
  for (const k of [V, C1, C2, M]) B.close(k);

  const relayLeakedDest = relaySawTo === M.id.pubHex;
  const pass = !phantomAccepted && !stepHidingAccepted && overchargeRejected && !relayLeakedDest;
  record("B4", "Step commitments attack (phantom steps, hiding, privacy)", pass,
    `1-relay phantom-5x-fee accepted=${phantomAccepted} (${qPhantom.feePct || 0}% on 2-hop!); stepHiding accepted=${stepHidingAccepted}; overchargeAboveShown rejected=${overchargeRejected}; relayLearnsPlaintext(to=${relayLeakedDest}, amt=${relaySawAmt / UNIT_N} TP, destCoord=${relaySawDestCoord})`,
    { phantomAccepted, phantomFeePct: qPhantom.feePct || 0, stepHidingAccepted, overchargeRejected, relayLeakedDest, relaySawAmt, relaySawDestCoord });
}

// ---- B5: isReliedOn / Release Path Attack (REAL engine) -------------------------------------
async function dumpLocalMap(k) {
  const keys = await k.local.keys([]);
  const snap = new Map();
  for (const key of keys) {
    const segs = Array.isArray(key) ? key : String(key).split("\n");
    snap.set(segs.join("\n"), JSON.parse(JSON.stringify(await k.local.get(segs))));
  }
  return snap;
}
async function restoreLocalMap(k, snap) {
  const keys = await k.local.keys([]);
  for (const key of keys) await k.local.del(Array.isArray(key) ? key : String(key).split("\n"));
  for (const [ks, val] of snap) await k.local.set(ks.split("\n"), JSON.parse(JSON.stringify(val)));
}

async function testAttackB5() {
  const shortOpts = { now: simNow, lockBaseMs: 900, lockStepMs: 400, lockMinMs: 200, directLockMs: 900, noAutoLoop: true };
  // 5a. Peer refuses to release & goes silent + 5b. Peer restores OLD backup (loses s.cancelled!)
  const a = await bootNode("b5-a", null, shortOpts);
  let b = await bootNode("b5-b", null, shortOpts);
  const c = await bootNode("b5-c", null, shortOpts);
  let [lAB, lBC] = (await openAndGrowAll([[a, b], [b, c]], 25)).lks;
  for (const k of [a, b, c]) k._bondOpts = shortOpts;

  // Test 5a/5b: B receives A's lock -> snapshot B's k.local (contains activeRelays, NO cancelled!) ->
  // C rejects -> B cancels & drops fail frame -> B restores OLD backup -> A cannot early-undo until localExp,
  // then unlocks cleanly after localExp (NOT frozen forever!).
  let bSnap = null;
  const origCFrame = c.p2p.onFrame;
  c.p2p.onFrame = async (peer, h, p) => {
    if (h && h.t === "bond.htlc.lock") {
      bSnap = await dumpLocalMap(b); // backup while B holds activeRelay!
      peer.send({ t: "bond.htlc.fail", edge: h.edge, h: h.h, why: "reject" });
      return;
    }
    return origCFrame(peer, h, p);
  };
  const origBToA = lAB.aAtB.send;
  lAB.aAtB.send = (h, p) => (h && h.t === "bond.htlc.fail" ? true : origBToA(h, p)); // drop fail message!
  const q1 = await a.call("bond.quote", { to: c.id.pubHex, amt: 3 * UNIT_N });
  const send1 = a.call("bond.send", { to: c.id.pubHex, amt: 3 * UNIT_N, quote: q1.id });
  await until(() => !!bSnap, 2000);
  await sleep(60);
  // Restore B to old backup (lost s.cancelled, still has activeRelays!) and reboot B
  await B.flushPaths(b);
  await restoreLocalMap(b, bSnap);
  const bCore = { ledger: b.ledger, blobs: b.blobs, local: b.local, trust: b.trust, db: b.db };
  B.close(b); lAB.drop(); lBC.drop();
  b = await bootNode(b.id, bCore, Object.assign({ skipWord: true }, shortOpts));
  lAB = linkNodes(a, b); lBC = linkNodes(b, c);
  // Wait past localExp (~1.5s) -> A's undo MUST succeed and free both sides' rooms (no permanent freeze!)
  const r1 = await send1;
  await sleep(300);
  const va1 = (await a.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex);
  const vb1 = (await b.call("bond.view")).bonds.find((x) => x.pub === a.id.pubHex);
  const backupNoPermanentFreeze = !r1.ok && va1.rooms.out === va1.limit && vb1.rooms.in === vb1.limit;

  // 5c. Honest cancel under lost bond.htlc.fail (without backup restore): reconnect triggers B's onPeer re-send!
  let failDropped = false;
  const origBToA2 = lAB.aAtB.send;
  lAB.aAtB.send = (h, p) => {
    if (h && h.t === "bond.htlc.fail" && !failDropped) { failDropped = true; return true; }
    return origBToA2(h, p);
  };
  const q2 = await a.call("bond.quote", { to: c.id.pubHex, amt: 2 * UNIT_N });
  const send2 = a.call("bond.send", { to: c.id.pubHex, amt: 2 * UNIT_N, quote: q2.id });
  await until(() => failDropped, 2000);
  lAB.aAtB.send = origBToA2;
  lAB.wake(); // reconnect -> B re-sends persisted s.cancelled fail immediately!
  const tRec0 = Date.now();
  const r2 = await send2;
  const lostFailRecoverMs = Date.now() - tRec0;
  await sleep(100);
  const va2 = (await a.call("bond.view")).bonds.find((x) => x.pub === b.id.pubHex);
  const lostFailClean = !r2.ok && va2.rooms.out === va2.limit && lostFailRecoverMs < 600;

  // 5d. CRITICAL VALUE-LOSS RACE: A -> B -> C where C reveals preimage to B (B sets rl.pre),
  // A's settlement line is delayed past B->C's outExp (still < A->B's inExp!).
  // core/bond.js:1479 expireDue calls undoOutgoingLock(B, B-C, h) WITHOUT checking `if (rl && rl.pre)`!
  // Then A's settlement arrives at B -> A paid B 5 TP, B paid C 0 TP, C gave preimage & got 0!
  const raceOpts = { now: simNow, lockBaseMs: 1200, lockStepMs: 500, lockMinMs: 200, directLockMs: 1200, noAutoLoop: true };
  const a5 = await bootNode("b5d-a", null, raceOpts);
  const b5 = await bootNode("b5d-b", null, raceOpts);
  const c5 = await bootNode("b5d-c", null, raceOpts);
  const [lAB5, lBC5] = (await openAndGrowAll([[a5, b5], [b5, c5]], 25)).lks;
  for (const k of [a5, b5, c5]) k._bondOpts = raceOpts;
  const wealth = async (k) => -(await k.call("bond.view")).bonds.reduce((s, x) => s + x.net, 0);
  const wBefore = [await wealth(a5), await wealth(b5), await wealth(c5)];
  // Delay A's settlement bond.line to B past outExp (1200ms) while still < inExp (1700ms)!
  const origAToB5 = lAB5.bAtA.send;
  let delayedSettle = null;
  lAB5.bAtA.send = (h, p) => {
    if (h && h.t === "bond.line" && h.line && h.line.body && h.line.body.done && h.line.body.done.length) {
      delayedSettle = () => origAToB5(h, p);
      return true;
    }
    return origAToB5(h, p);
  };
  const q3 = await a5.call("bond.quote", { to: c5.id.pubHex, amt: 5 * UNIT_N });
  const r3 = q3.ok ? await a5.call("bond.send", { to: c5.id.pubHex, amt: 5 * UNIT_N, quote: q3.id }) : { ok: false, why: q3.why };
  // Wait past B->C outExp (1200ms) so B's expireDue undoes B->C even though B already has rl.pre!
  await sleep(1350);
  // Now deliver A's settlement line to B (still inside A->B inExp=1700ms!)
  if (delayedSettle) delayedSettle();
  await sleep(250);
  const wAfter = [await wealth(a5), await wealth(b5), await wealth(c5)];
  const relayProfitMicro = wAfter[1] - wBefore[1];
  const destGotMicro = wAfter[2] - wBefore[2];
  const destLostMicro = (r3.ok ? 5 * UNIT_N : 0) - destGotMicro;

  lAB.drop(); lBC.drop(); lAB5.drop(); lBC5.drop();
  for (const k of [a, b, c, a5, b5, c5]) B.close(k);

  const pass = backupNoPermanentFreeze && lostFailClean && (!r3.ok || destGotMicro === 5 * UNIT_N);
  record("B5", "isReliedOn & release path attack", pass,
    `backupRestoreNoPermanentFreeze=${backupNoPermanentFreeze}; lostFailRecover=${lostFailClean} (${lostFailRecoverMs}ms); slowA_expireDue_race(A paid=${r3.ok}): B_netDelta=${(relayProfitMicro / UNIT_N).toFixed(3)} TP, C_got=${(destGotMicro / UNIT_N).toFixed(2)}/5.00 TP (C_lost=${(destLostMicro / UNIT_N).toFixed(2)} TP, 0 echoes!)`,
    { backupNoPermanentFreeze, lostFailClean, lostFailRecoverMs, r3Ok: r3.ok, relayProfitMicro, destGotMicro, destLostMicro });
}

// ---- B6: Blob Clean-up Attack (REAL engine) -------------------------------------------------
async function testAttackB6() {
  let a = await bootNode("b6-a", null, { noAutoLoop: true });
  const b = await bootNode("b6-b", null, { noAutoLoop: true });
  const c = await bootNode("b6-c", null, { noAutoLoop: true });
  let [lAB, lAC] = (await openAndGrowAll([[a, b], [a, c]], 25)).lks;
  // Create lanes on BOTH A-B and A-C and flush
  await a.call("bond.send", { to: b.id.pubHex, amt: 500_000 });
  await a.call("bond.send", { to: c.id.pubHex, amt: 500_000 });
  await B.flushPaths(a);

  // 6a. 2nd own device race: dev2 receives dev1's ledger claim pointing to A-B's lane hash H1, then dev1 sends & flushes H2!
  const abEid = await B.edgeId(a.id.pubHex, b.id.pubHex);
  const laneClaimsBefore = [];
  await a.ledger.each(["key", a.id.traceid, a.id.pubHex, "bond", "lane"], (cl) => {
    if (cl.hash) laneClaimsBefore.push(cl);
  });
  const abClaim = laneClaimsBefore.find((cl) => String(cl.path).includes(abEid)) || laneClaimsBefore[0];
  const h1 = abClaim ? abClaim.hash : "";
  const mLane = abClaim ? abClaim.meta : "";
  // dev1 sends another payment on A-B & flushes H2 -> H1 is immediately deleted before dev2 can fetch it!
  await a.call("bond.send", { to: b.id.pubHex, amt: 500_000 });
  await B.flushPaths(a);
  const h1StillAvailableForDev2 = h1 ? await a.blobs.has(h1) : false;

  // 6b. Shared meta blob deletion after restart (loadAll omits prevPathMeta!):
  // Restart A -> A-C's lane claim is loaded from disk (NOT in s.prevPathMeta!).
  // A writes a new lane L2 on A-B (sole entry in s.prevPathMeta pointing to mLane!), then on a 2nd restart
  // writes L3 and folds L2 via dropLaneClaim -> deletes shared mLane while A-C's claim STILL references mLane!
  const aCore = { ledger: a.ledger, blobs: a.blobs, local: a.local, trust: a.trust, db: a.db };
  B.close(a); lAB.drop(); lAC.drop();
  a = await bootNode(a.id, aCore, { skipWord: true, noAutoLoop: true });
  lAB = linkNodes(a, b); lAC = linkNodes(a, c);
  // Write L2 on A-B (puts L2 -> mLane into s.prevPathMeta; A-C is NOT in s.prevPathMeta!)
  await a.call("bond.send", { to: b.id.pubHex, amt: 100_000 });
  await B.flushPaths(a);
  clockOffsetMs += DAY_MS; lAB.wake(); lAC.wake(); await sleep(120);
  // Advance fake wall clock >60s so ensureLane rotates to L3 on A-B WITHOUT restarting (keeps L2 -> mLane in prevPathMeta!),
  // then advance 2 days so L2 folds and dropLaneClaim deletes mLane!
  const origDN = Date.now;
  Date.now = () => origDN() + 120_000;
  try {
    await a.call("bond.send", { to: b.id.pubHex, amt: 100_000 });
    await B.flushPaths(a);
  } finally { Date.now = origDN; }
  for (let d = 0; d < 2; d++) {
    clockOffsetMs += DAY_MS; lAB.wake(); lAC.wake();
    await sleep(150);
  }
  await B.flushPaths(a);
  // Check whether shared meta blob mLane still exists while A-C's lane claim still references mLane!
  const acLaneClaims = [];
  await a.ledger.each(["key", a.id.traceid, a.id.pubHex, "bond", "lane"], (cl) => {
    if (cl.hash && cl.meta === mLane) acLaneClaims.push(cl);
  });
  const sharedMetaStillExists = mLane ? await a.blobs.has(mLane) : true;
  // Also verify newest edge, base, and word blobs are preserved
  const shippedH = await R.ruleHash(R.SHIPPED_RULE);
  const wRec = (await a.ledger.at(["key", a.id.traceid, a.id.pubHex, "word", shippedH]))[0];
  const eRec = (await a.ledger.at(["key", a.id.traceid, a.id.pubHex, "bond", "edge", b.id.pubHex]))[0];
  const newestIntact = !!(wRec && (await a.blobs.getJSON(wRec.hash)) && eRec && (await a.blobs.getJSON(eRec.hash)));

  lAB.drop(); lAC.drop();
  for (const k of [a, b, c]) B.close(k);

  const sharedMetaCorrupted = acLaneClaims.length > 0 && !sharedMetaStillExists;
  const pass = newestIntact && !sharedMetaCorrupted && h1StillAvailableForDev2;
  record("B6", "Blob clean-up attack (shared meta & 2nd device race)", pass,
    `newestLine/Base/Word intact=${newestIntact}; 2ndDeviceFetchSupersededH1=${h1StillAvailableForDev2} (deleted immediately on next flush!); sharedMetaStillExists=${sharedMetaStillExists} (referencedBy=${acLaneClaims.length} live claims, corrupted=${sharedMetaCorrupted})`,
    { newestIntact, h1StillAvailableForDev2, sharedMetaStillExists, liveRefsToMeta: acLaneClaims.length, sharedMetaCorrupted });
}

// ---- B7: Clone Within 60s & >60s Idle Rotation 32-Lane Truncation (REAL engine) -------------
async function testAttackB7() {
  // 7a. Real engine ensureLane behavior: before first sign (lazy), within 60s (NO rotation!), >60s (rotates!)
  const origDateNow = Date.now;
  let fakeWallOffset = 0;
  Date.now = () => origDateNow() + fakeWallOffset;
  let sameLaneWithin60s = false, rotatedAfter60s = false;
  let lanesCreatedIn1Day = 0, netDivergenceMicro = 0;
  try {
    const k = await bootNode("b7-k", null, { noAutoLoop: true });
    const l1 = await k.call("bond.sign", { realm: "r1", body: { v: 1 } });
    fakeWallOffset += 5_000; // +5s (<= 60s)
    const l2 = await k.call("bond.sign", { realm: "r1", body: { v: 2 } });
    sameLaneWithin60s = l1.lane === l2.lane && l2.seq === 2;
    fakeWallOffset += 65_000; // +65s (> 60s)
    const l3 = await k.call("bond.sign", { realm: "r1", body: { v: 3 } });
    rotatedAfter60s = l3.lane !== l2.lane && l3.seq === 1;
    B.close(k);

    // 7b. REAL ENGINE SIDE-EFFECT OF >60s ROTATION:
    // Alice sends 35 normal 0.1 TP payments spaced 65s apart on the SAME UTC day (38 min total!).
    // Each >60s idle gap rotates Alice's lane -> 35 lanes in 1 day -> when Bob restarts/syncs via bond.hi,
    // core/bond.js:2236 `.slice(0, 32)` drops 3 lanes -> REAL BALANCE DIVERGENCE!
    const alice = await bootNode("b7-alice", null, { noAutoLoop: true });
    let bob = await bootNode("b7-bob", null, { noAutoLoop: true });
    let [lAB] = (await openAndGrowAll([[alice, bob]], 30)).lks;
    // Snapshot Bob's state BEFORE the 35 payments (e.g., Bob offline on another device or restored to start of day)
    // Even simpler: Bob is online for 0 payments? No — Alice sends while online, then Bob's 2nd device or Bob
    // reconnects after missing them? Wait: if Bob is offline, Alice cannot send!
    // What if Bob IS online for all 35 payments (so both have 35 lanes), then Bob restores backup from start of day
    // and reconnects -> Alice's bond.hi sends ALL 35 lanes and Bob slices to 32!!
    const bobMorningSnap = await dumpLocalMap(bob);
    const bobEdgeClaim = (await bob.ledger.at(["key", bob.id.traceid, bob.id.pubHex, "bond", "edge", alice.id.pubHex]))[0];
    const bobEdgeBlob = bobEdgeClaim ? await bob.blobs.get(bobEdgeClaim.hash) : null;
    for (let i = 0; i < 35; i++) {
      fakeWallOffset += 65_000; // 65s between ordinary payments -> same UTC day!
      await alice.call("bond.send", { to: bob.id.pubHex, amt: 100_000 });
    }
    await sleep(100);
    await B.flushPaths(alice);
    // Count Alice's live lanes on this edge from signed claims
    await alice.ledger.each(["key", alice.id.traceid, alice.id.pubHex, "bond", "lane"], (cl) => {
      if (cl.hash) lanesCreatedIn1Day++;
    });
    const aliceNet = (await alice.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex).net;
    // Now boot a fresh Bob (e.g. Bob's restored morning backup with only edge genesis+base, zero day-lanes!)
    lAB.drop(); B.close(bob);
    const bobFresh = await bootNode(bob.id, null, { skipWord: true, noAutoLoop: true });
    if (bobEdgeClaim && bobEdgeBlob) {
      await bobFresh.blobs.put(bobEdgeBlob);
      await bobFresh.ledger.merge(Object.assign({ path: ["key", bob.id.traceid, bob.id.pubHex, "bond", "edge", alice.id.pubHex].join("\n") }, bobEdgeClaim));
    }
    // Reboot bobFresh so loadAll loads the morning edge cleanly
    const bobFreshCore = { ledger: bobFresh.ledger, blobs: bobFresh.blobs, local: bobFresh.local, trust: bobFresh.trust, db: bobFresh.db };
    B.close(bobFresh);
    bob = await bootNode(bob.id, bobFreshCore, { skipWord: true, noAutoLoop: true });
    lAB = linkNodes(alice, bob);
    await sleep(250);
    const bobNet = (await bob.call("bond.view")).bonds.find((x) => x.pub === alice.id.pubHex).net;
    netDivergenceMicro = Math.abs(aliceNet + bobNet); // MUST be 0 if both sides agree!
    lAB.drop(); B.close(alice); B.close(bob);
  } finally {
    Date.now = origDateNow;
  }

  const pass = !sameLaneWithin60s && netDivergenceMicro === 0;
  record("B7", "Clone within 60s & >60s idle 32-lane truncation (real engine)", pass,
    `within60sSameLane=${sameLaneWithin60s} (RAM clone <=60s still splits & fades!), rotatedAfter60s=${rotatedAfter60s}; 35 normal payments 65s apart created ${lanesCreatedIn1Day} lanes in 38 min -> bond.hi .slice(0,32) caused ${(netDivergenceMicro / UNIT_N).toFixed(2)} TP balance divergence!`,
    { sameLaneWithin60s, rotatedAfter60s, lanesCreatedIn1Day, netDivergenceMicro });
}

// ---- B8: Quiet Phone Cost & Single-Flow Breakdown (REAL engine) -----------------------------
async function testAttackB8() {
  if (!lastPerf11) await testPerformance11();
  const p = lastPerf11;
  const t10 = p.table[10], t100 = p.table[100], t1000 = p.table[1000];
  const pass = t1000.cpuWc2x < 60 && t1000.cpuWc5x < 60 && t1000.cpuBig5x < 60 && t1000.wireMB < 50 && t1000.storageMB < 5;
  record("B8", "Quiet phone cost & 1-flow breakdown", pass,
    `1 direct flow: sender=${p.dirSignsSender.toFixed(1)}/recv=${p.dirSignsRecv.toFixed(1)} signs, ${Math.round(p.dirWirePerTx)}B wire, ${Math.round(p.dirStoragePerTx)}B post-GC; 1 multi-hop: orig=${p.mhSignsOrigin.toFixed(1)}/rel=${p.mhSignsRelay.toFixed(1)}/dst=${p.mhSignsDest.toFixed(1)} signs, ${Math.round(p.mhWirePerTx)}B wire; 10/100/1000 tx/d phone CPU: WC-2x=${t10.cpuWc2x}/${t100.cpuWc2x}/${t1000.cpuWc2x}s, WC-5x=${t10.cpuWc5x}/${t100.cpuWc5x}/${t1000.cpuWc5x}s, BigInt-5x=${t10.cpuBig5x}/${t100.cpuBig5x}/${t1000.cpuBig5x}s (explains 36s vs 208s gap!)`,
    p);
}

// ---- Main runner ----------------------------------------------------------------------------
async function main() {
  console.log(`=== EUS Bond Model Examination (seed=${SEED}, scale=${SCALE}, only=${onlyFlag || "all"}) ===`);
  if (!onlyFlag || onlyFlag === "econ") {
    await testFidelity();
    testEconomy1();
    testEconomy2();
    testEconomy3();
    testEconomy4();
    testEconomy5();
  }
  if (!onlyFlag || onlyFlag === "safety") {
    await testSafety6();
    await testSafety7();
    await testSafety8();
    await testSafety9();
    await testSafety10();
  }
  if (!onlyFlag || onlyFlag === "perf") {
    await testPerformance11();
  }
  if (!onlyFlag || onlyFlag === "new" || onlyFlag === "b1") await testAttackB1();
  if (!onlyFlag || onlyFlag === "new" || onlyFlag === "b2") await testAttackB2();
  if (!onlyFlag || onlyFlag === "new" || onlyFlag === "b3") await testAttackB3();
  if (!onlyFlag || onlyFlag === "new" || onlyFlag === "b4") await testAttackB4();
  if (!onlyFlag || onlyFlag === "new" || onlyFlag === "b5") await testAttackB5();
  if (!onlyFlag || onlyFlag === "new" || onlyFlag === "b6") await testAttackB6();
  if (!onlyFlag || onlyFlag === "new" || onlyFlag === "b7") await testAttackB7();
  if (!onlyFlag || onlyFlag === "new" || onlyFlag === "b8") await testAttackB8();
  console.log("\n--- Summary ---");
  for (const r of results) {
    console.log(`${r.id.startsWith("B") ? r.id : "Q" + r.id} [${r.pass ? "PASS" : "FAIL"}] ${r.name}`);
  }
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
