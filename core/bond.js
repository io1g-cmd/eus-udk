// core/bond.js — bilateral bonds on EUS primitives (paths, system tag `bond`, audit veto, Rule).
// Fast hash-locked flows stay on direct bond.* frames (0.2s two-phase locks). Everything durable
// lives as signed claims under key/<tid>/<pub>/:
//   bond/**       — private (explicit [] cut; own devices sync via Port selfMesh)
//   echo/<who>    — my own verified proof mark (synced to `bond` tag via Live/Port)
//   word/<rHash>  — my signed rule declaration (synced to `bond` tag via Live/Port)
//   renew/<old>   — my key-renewal request (also linkable as a Round Table act)
(function __lt_core_bond() {
  const UNIT = 1000000n, UNIT_N = 1e6, DAY_MS = 86400000, RIPE = 40, LIFE = 43830;
  const DEFAULT_CAP = 87660n * UNIT, DEFAULT_CAP_N = Number(DEFAULT_CAP);
  const PACE_FLOOR = 40n * UNIT, DONE_KEEP = 48, CLOCK_TOL_MS = 10 * 60 * 1000;

  const GENESIS_DOMAIN = "eus-bond-genesis/1\n";
  const BASE_DOMAIN = "eus-bond-base/1\n";
  const QUOTE_DOMAIN = "eus-bond-quote/1\n";
  const TO_TAG_DOMAIN = "eus-bond-to/1\n";
  const LANDMARK_DOMAIN = "eus-bond-landmark/1\n";
  const LANDMARK_STEP_DOMAIN = "eus-bond-lm-step/1\n";
  const LANDMARK_LEAF_DOMAIN = "eus-bond-lm-leaf/1\n";
  const LANDMARK_NODE_DOMAIN = "eus-bond-lm-node/1\n";
  const HINT_DOMAIN = "eus-bond-hint/1\n";
  const HINT_OK_DOMAIN = "eus-bond-hint-ok/1\n";
  const MEET_TAG_DOMAIN = "eus-bond-meet/1\n";
  const EDGE_DOMAIN = "eus-bond-edge/1\n";
  const RENEW_DOMAIN = "eus-bond-renew/1\n";
  const RENEW_ID_DOMAIN = "eus-bond-renew-id/1\n";

  const PUB_RE = /^[0-9a-f]{64}$/, SIG_RE = /^[0-9a-f]{128}$/, HASH_RE = /^[0-9a-f]{64}$/;
  const EDGE_RE = /^[0-9a-f]{32}$/, LANE_RE = /^[0-9a-f]{8,32}$/;
  const MERKLE_BR_RE = /^[01][0-9a-f]{32}$/, MERKLE_MAX_DEPTH = 14;
  const REALM_SUFFIX_RE = /^[a-z0-9][a-z0-9/_-]{0,95}$/i;

  const PROBE_TTL_DEF = 6, PROBE_TTL_MAX = 12, PROBE_FANOUT = 6, PROBE_STRICT_FANOUT = 2, PROBE_SPARE_FANOUT = 1;
  const LM_MAX = 16, LM_MAX_DEPTH = 12, LM_TTL_MS = 10 * 60 * 1000, RELAY_BUSY_MAX = 40;
  const HINT_TTL_MS = 60000, HINT_HOPS_DEF = 3, HINT_HOPS_MAX = 4, HINT_FANOUT = 4, HINT_MAX_GW = 3, HINT_WAIT_MS = 500;
  const MEET_TABLE_MAX = 256, PROBE_FAIL_MAX = 512;
  // The whole fee is shown before a person holds to send, so the default only stops the absurd: a
  // lower one would quietly refuse most long routes. Anyone can set his own with bond.policy.
  const DEFAULT_MAX_FEE_PCT = 3.5;
  const PROBE_SEEN_MAX = 2048, PROBE_SEEN_MS = 15000, PROBE_PEER_MAX = 24, PROBE_WINDOW_MS = 10000;
  const QUOTE_TTL_MS = 45000, QUOTE_WAIT_MS = 1600, QUOTE_COLLECT_MS = 120;
  const LOCK_BASE_MS = 4000, LOCK_HOP_STEP_MS = 1500, LOCK_MIN_MS = 1500, DIRECT_LOCK_MS = 5000;
  const MAX_LOCK_TTL_MS = 30000;
  const LOCKS_MAX = 64, DIRECT_RESERVE_SLOTS = 8, RELAY_MAX_SLOTS = LOCKS_MAX - DIRECT_RESERVE_SLOTS;
  const RELAY_PER_PEER_SLOTS = 8, RELAY_SLOW_SLOTS = 2, RELAY_SLOW_MS = 5 * 60 * 1000;
  const HOLD_HALF_LIFE_MS = 5 * 60 * 1000, HOLD_FREE_SHARE = 0.40, HOLD_FREE_COUNT = 1.5, HOLD_RAMP_COUNT = 3.0;
  const HOLD_MIN_ROOM_FRAC = 0.12, HOLD_SLOW_FAIL_MS = 1500;
  const MIN_RELAY_FLOOR = 10000n; // 0.01 TP floor; scales with min(inLimit, outLimit) / 1000
  const PACE_BUCKET_MS = 3600000, PACE_BUCKETS = 24;
  const LANE_PAGE_SIZE = 32, BLOB_GC_GRACE_MS = 30 * 60 * 1000;
  const LANE_HIST_MAX = 32, APP_HIST_MAX = 32, FLOWS_MAX = 200, GAINS_MAX = 400, SERIES_MAX = 400;
  const ECHO_LRU_MAX = 256, ECHO_PEER_QUOTA = 16, ECHO_QUOTA_MS = 3600000, ECHO_MUTE_MS = 600000;
  const RENEW_TTL_MS = 40 * DAY_MS, RENEW_MAX_PENDING = 32, RENEW_IGNORED_MAX = 512;
  const RENEW_PEER_MAX = 2, RENEW_GLOBAL_MAX = 16, RENEW_WINDOW_MS = 60000;
  const BATCH_EMIT_MS = 220, BASE_RETRY_MS = 1500, HIST_FLUSH_MS = 450, LANE_FLUSH_MS = 450, FLUSH_MAX_WAIT_MS = 10000;
  const NON_PERSON = new Set(["blocked", "ignored", "service", "bond", "chat"]);

  const L = () => window.LT;
  const R = () => L().Rule;
  const U = () => L().U;
  const nowMs = () => (L() && U() && typeof U().now === "function" ? U().now() : Date.now());
  const perfNow = () => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now());
  const lc = (s) => String(s || "").toLowerCase();
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const str = (v, n = 120) => String(v == null ? "" : v).trim().slice(0, n);
  const nonNegInt = (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const minBig = (a, b) => (a < b ? a : b);
  const maxBig = (a, b) => (a > b ? a : b);
  const wireBody = (b) => JSON.parse(JSON.stringify(b));
  const unref = (t) => { if (t && typeof t.unref === "function") t.unref(); return t; };
  const utcDay = (ms) => Math.floor((ms == null ? nowMs() : ms) / DAY_MS);
  const dayOk = (d, ms) => {
    const t = ms == null ? nowMs() : ms;
    return Number.isInteger(d) && (d === utcDay(t) || d === utcDay(t + CLOCK_TOL_MS) || d === utcDay(t - CLOCK_TOL_MS));
  };
  function randHex(bytes) {
    const b = new Uint8Array(bytes);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (let i = 0; i < bytes; i++) b[i] = Math.floor(Math.random() * 256);
    return U().hex(b);
  }

  // ---- pure growth & fee math (BigInt micro-TP) ---------------------------------------------
  function lineLimitMicro(n) {
    const d = BigInt(Math.max(0, Math.floor(Number(n) || 0)));
    if (d === 0n) return 0n;
    const life = BigInt(LIFE), ripe = BigInt(RIPE);
    const num = d < ripe ? d * d * (life + d) * UNIT : d * (life + d) * UNIT;
    const den = d < ripe ? ripe * life : life;
    return num / den;
  }
  const lineLimit = (n) => Number(lineLimitMicro(n));
  function hopFee(amtMicro) {
    const a = typeof amtMicro === "bigint" ? amtMicro : BigInt(Math.max(0, Math.floor(Number(amtMicro) || 0)));
    return a <= 0n ? 0n : (a * 5n + 999n) / 1000n;
  }
  // Balance-aware relay fee from |net_after| vs |net_before|, worst (max) of both edges, never negative:
  // - Near-even deadband (|net| <= 20% limit) or draining further -> full 0.5% fee.
  // - Crossing zero (overshooting into opposite imbalance) -> pays at least proportional to the overshoot fraction.
  // - Zero fee ONLY when BOTH edges strictly reduce |net| without crossing zero from >= 50% imbalance.
  function hopFeeForEdges(outAmt, inC, outC) {
    const a = typeof outAmt === "bigint" ? outAmt : BigInt(Math.max(0, Math.floor(Number(outAmt) || 0)));
    const base = hopFee(a);
    if (base <= 0n || !inC || !outC) return base;
    const edgeFactor = (netBefore, delta, limit) => {
      if (limit <= 0n) return 1000n;
      const absBefore = netBefore < 0n ? -netBefore : netBefore;
      const netAfter = netBefore + delta;
      const absAfter = netAfter < 0n ? -netAfter : netAfter;
      // Draining further or staying equally imbalanced -> full fee
      if (absAfter >= absBefore) return 1000n;
      // Near-even bond (<= 20% limit) -> full fee (preserves standard 0.5% on balanced bonds)
      const dead = limit / 5n, full = limit / 2n;
      if (absBefore <= dead) return 1000n;
      // Base discount for the portion moving toward 0
      const baseF = (absBefore >= full || full <= dead) ? 0n : (1000n * (full - absBefore)) / (full - dead);
      // Overshoot past zero into opposite sign -> charge full fee on the overshoot fraction!
      const crossed = (netBefore > 0n && netAfter < 0n) ? -netAfter : (netBefore < 0n && netAfter > 0n) ? netAfter : 0n;
      if (crossed > 0n) {
        const overF = (1000n * crossed + a - 1n) / a;
        return maxBig(baseF, minBig(1000n, overF));
      }
      return baseF;
    };
    // Receiving on inEdge decreases inC.net by a; sending on outEdge increases outC.net by a.
    const fIn = edgeFactor(inC.net, -a, inC.limitIn);
    const fOut = edgeFactor(outC.net, a, outC.limitOut);
    // Worst of both edges: never discount a flow that drains an even edge on either side!
    const factor = maxBig(fIn, fOut);
    if (factor >= 1000n) return base;
    if (factor <= 0n) return 0n;
    const scaled = (base * factor) / 1000n;
    return scaled > 0n ? scaled : 1n;
  }

  // Route-bounded imbalance-aware relay fee: exact 0.5% on balanced 1..6 hop flows, discounted down to 0%
  // when rebalancing a drained bond, and smoothly tapered so long 7..12 hop routes stay bounded <= 3.5%.
  function boundedHopFee(origAmt, outAmt, inC, outC) {
    const base = hopFeeForEdges(outAmt, inC, outC);
    if (base <= 0n) return 0n;
    const orig = typeof origAmt === "bigint" ? origAmt : BigInt(Math.max(0, Math.floor(Number(origAmt) || 0)));
    const out = typeof outAmt === "bigint" ? outAmt : BigInt(Math.max(0, Math.floor(Number(outAmt) || 0)));
    const routeCap = (orig * 35n) / 1000n; // 3.5% hard route fee bound
    const used = out > orig ? (out - orig) : 0n;
    if (used + base <= routeCap) {
      // Reserve tapered room only once cumulative fee passes 2.75% (i.e. >= 6 hops)
      const taperStart = (orig * 275n) / 10000n;
      if (used < taperStart) return base;
      const rem = routeCap - used;
      return minBig(base, maxBig(1n, rem / 2n));
    }
    const rem = routeCap > used ? (routeCap - used) : 0n;
    return rem > 0n ? minBig(base, maxBig(1n, rem / 2n)) : 0n;
  }
  // ---- Trust-chosen signed landmarks with Merkle-step depth proofs -------------------------
  // Each landmark root signs { root, seq, exp } (depth=0) and each hop signs ONE Ed25519 step
  // over { root, seq, exp, step, mr } where mr is the SHA-256 Merkle root of its bonded peers.
  // Any peer locally checks the unbroken chain from root to sender and derives depth & anc tags
  // strictly from verified keys, so no intermediate node can report a shallower depth or spoof anc.
  const landmarkPayload = (root, seq, exp) => U().utf8(LANDMARK_DOMAIN + U().canon({ root: lc(root), seq: seq | 0, exp: Number(exp) || 0 }));
  const landmarkStepPayload = (root, seq, exp, step, mr) =>
    U().utf8(LANDMARK_STEP_DOMAIN + U().canon({ root: lc(root), seq: seq | 0, exp: Number(exp) || 0, step: step | 0, mr: lc(mr) }));
  const lmLeafHash = async (pub) => U().hex(await U().sha256(U().utf8(LANDMARK_LEAF_DOMAIN + lc(pub)))).slice(0, 32);
  const lmNodeHash = async (left, right) => U().hex(await U().sha256(U().utf8(LANDMARK_NODE_DOMAIN + left + "\n" + right))).slice(0, 32);
  async function buildNeighborMerkle(pubs) {
    const sorted = [...new Set((Array.isArray(pubs) ? pubs : []).map(lc).filter((p) => PUB_RE.test(p)))].sort();
    if (!sorted.length) return { key: "", root: "", index: new Map(), levels: [], branchOf: () => null };
    const index = new Map(), leafLevel = new Array(sorted.length);
    for (let i = 0; i < sorted.length; i++) {
      index.set(sorted[i], i);
      leafLevel[i] = await lmLeafHash(sorted[i]);
    }
    const levels = [leafLevel];
    let cur = leafLevel;
    while (cur.length > 1) {
      const next = new Array(Math.ceil(cur.length / 2));
      for (let i = 0; i < cur.length; i += 2) {
        next[i >> 1] = (i + 1 < cur.length) ? await lmNodeHash(cur[i], cur[i + 1]) : cur[i];
      }
      levels.push(next);
      cur = next;
    }
    const root = cur[0];
    const branchOf = (pub) => {
      let idx = index.get(lc(pub));
      if (idx === undefined) return null;
      const br = [];
      for (let lv = 0; lv < levels.length - 1; lv++) {
        const arr = levels[lv], sib = idx ^ 1;
        if (sib < arr.length) br.push((idx & 1 ? "0" : "1") + arr[sib]);
        idx >>= 1;
      }
      return br;
    };
    return { key: sorted.join(","), root, index, levels, branchOf };
  }
  async function merkleRootFromBranch(pub, br) {
    const p = lc(pub);
    if (!PUB_RE.test(p) || !Array.isArray(br) || br.length > MERKLE_MAX_DEPTH) return "";
    let cur = await lmLeafHash(p);
    for (let i = 0; i < br.length; i++) {
      const item = br[i];
      if (typeof item !== "string" || !MERKLE_BR_RE.test(item)) return "";
      const sib = item.slice(1);
      cur = item[0] === "0" ? await lmNodeHash(sib, cur) : await lmNodeHash(cur, sib);
    }
    return cur;
  }
  const lmTagCache = new Map();
  async function lmTag(root, pub) {
    const k = root + ":" + pub;
    let v = lmTagCache.get(k);
    if (v) return v;
    v = U().hex(await U().sha256(U().utf8(LANDMARK_DOMAIN + "tag\n" + root + "\n" + pub))).slice(0, 8);
    if (lmTagCache.size > 8192) lmTagCache.clear();
    lmTagCache.set(k, v);
    return v;
  }
  const rootKeyOk = (r) => typeof r === "number" ? (Number.isInteger(r) && r >= 0) : PUB_RE.test(r || "");
  function landmarkScore(coordsA, coordsB) {
    if (!Array.isArray(coordsA) || !Array.isArray(coordsB) || !coordsA.length || !coordsB.length) return Infinity;
    const mapB = new Map();
    for (let i = 0; i < coordsB.length; i++) {
      const b = coordsB[i];
      if (b && rootKeyOk(b.root) && Array.isArray(b.anc) && b.anc.length) mapB.set(b.root, b.anc);
    }
    let best = Infinity, sum = 0, cnt = 0;
    for (let i = 0; i < coordsA.length; i++) {
      const a = coordsA[i];
      if (!a || !rootKeyOk(a.root) || !Array.isArray(a.anc) || !a.anc.length) continue;
      const bAnc = mapB.get(a.root);
      if (!bAnc) continue;
      let lca = 0;
      const m = Math.min(a.anc.length, bAnc.length);
      while (lca < m && a.anc[lca] === bAnc[lca]) lca++;
      if (!lca) continue;
      const d = (a.anc.length - lca) + (bAnc.length - lca);
      if (d < best) best = d;
      sum += d; cnt++;
    }
    return cnt ? best + (sum / (cnt * 100)) : Infinity;
  }
  function landmarkScoreMulti(coordsA, targets) {
    if (!Array.isArray(coordsA) || !coordsA.length || !Array.isArray(targets) || !targets.length) return Infinity;
    if (!Array.isArray(targets[0])) return landmarkScore(coordsA, targets);
    const mapA = new Map();
    for (let i = 0; i < coordsA.length; i++) {
      const a = coordsA[i];
      if (a && rootKeyOk(a.root) && Array.isArray(a.anc) && a.anc.length) mapA.set(a.root, a.anc);
    }
    if (!mapA.size) return Infinity;
    let bestAll = Infinity;
    for (let ti = 0; ti < targets.length; ti++) {
      const tb = targets[ti];
      if (!Array.isArray(tb) || !tb.length) continue;
      let best = Infinity, sum = 0, cnt = 0;
      for (let j = 0; j < tb.length; j++) {
        const b = tb[j];
        if (!b || !rootKeyOk(b.root) || !Array.isArray(b.anc) || !b.anc.length) continue;
        const aAnc = mapA.get(b.root);
        if (!aAnc) continue;
        let lca = 0;
        const m = aAnc.length < b.anc.length ? aAnc.length : b.anc.length;
        while (lca < m && aAnc[lca] === b.anc[lca]) lca++;
        if (!lca) continue;
        const d = (aAnc.length - lca) + (b.anc.length - lca);
        if (d < best) best = d;
        sum += d; cnt++;
      }
      if (cnt) {
        const sc = best + (sum / (cnt * 100));
        if (sc < bestAll) bestAll = sc;
      }
    }
    return bestAll;
  }
  function treeDist(coordsA, coordsB) {
    const sc = landmarkScore(coordsA, coordsB);
    return Number.isFinite(sc) ? Math.floor(sc) : Infinity;
  }
  function compactCoords(lmMapOrArr) {
    const arr = lmMapOrArr instanceof Map ? [...lmMapOrArr.values()] : (Array.isArray(lmMapOrArr) ? lmMapOrArr : []);
    return arr.slice(0, LM_MAX).map((c) => {
      const anc = Array.isArray(c.anc) ? c.anc.slice(0, LM_MAX_DEPTH + 1) : [];
      return {
        root: c.root, seq: c.seq | 0, exp: c.exp,
        depth: anc.length ? (anc.length - 1) : (c.depth | 0),
        anc,
      };
    });
  }
  function compactProofCoords(lmMapOrArr) {
    const arr = lmMapOrArr instanceof Map ? [...lmMapOrArr.values()] : (Array.isArray(lmMapOrArr) ? lmMapOrArr : []);
    return arr.slice(0, LM_MAX).map((c) => {
      const steps = Array.isArray(c.steps) ? c.steps.slice(0, LM_MAX_DEPTH) : [];
      return steps.length
        ? { root: c.root, seq: c.seq | 0, exp: c.exp, steps }
        : { root: c.root, seq: c.seq | 0, exp: c.exp, sig: c.sig || "", steps: [] };
    });
  }
  function coordShapeOk(coords) {
    if (!Array.isArray(coords) || !coords.length || coords.length > LM_MAX) return false;
    for (const c of coords) {
      if (!c || !PUB_RE.test(c.root || "") || !Array.isArray(c.anc) || c.anc.length < 1 || c.anc.length > LM_MAX_DEPTH + 1) return false;
    }
    return true;
  }
  function targetsShapeOk(targets) {
    if (!Array.isArray(targets) || !targets.length || targets.length > 1 + HINT_MAX_GW) return false;
    for (const t of targets) if (!coordShapeOk(t)) return false;
    return true;
  }
  function selectDiverseLandmarks(landmarks, mePub, maxCount = LM_MAX) {
    const arr = landmarks instanceof Map ? [...landmarks.values()] : (Array.isArray(landmarks) ? [...landmarks] : []);
    if (arr.length <= maxCount) return arr;
    arr.sort((a, b) => (a.root === mePub ? -1 : b.root === mePub ? 1 : 0) || (a.depth - b.depth) || String(a.root).localeCompare(String(b.root)));
    const kept = [], rest = [], usedParent = new Set();
    for (const lm of arr) {
      if (kept.length >= maxCount) break;
      if (lm.root === mePub) { kept.push(lm); continue; }
      const pk = lm.parent || "";
      if (pk && !usedParent.has(pk)) { usedParent.add(pk); kept.push(lm); }
      else rest.push(lm);
    }
    for (const lm of rest) {
      if (kept.length >= maxCount) break;
      kept.push(lm);
    }
    return kept;
  }
  function peerTieHash(pub, seed) {
    let h = (seed | 0) ^ 0x9e3779b9;
    if (typeof pub === "number") {
      h = Math.imul(pub ^ h, 2654435761) >>> 0;
      return h;
    }
    const s = String(pub || "");
    for (let i = 0; i < s.length && i < 16; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    return h >>> 0;
  }
  function pickDirectedFanoutPure(cands, myCoords, targets, opts) {
    const o = opts || {};
    const excl = o.excludePubs || null;
    const strictFan = o.strictFanout || PROBE_STRICT_FANOUT;
    const spareFan = o.spareFanout != null ? o.spareFanout : PROBE_SPARE_FANOUT;
    const seed = o.probeSeed | 0;
    const pool = excl && excl.size ? cands.filter((c) => !excl.has(c.pub)) : cands.slice();
    if (!pool.length) return [];
    const cmpAvail = (a, b) => (a.avail < b.avail ? 1 : a.avail > b.avail ? -1 : 0);
    if (targets && targets.length) {
      const myScore = typeof o.myScore === "number" ? o.myScore : landmarkScoreMulti(myCoords, targets);
      const closer = [], spare = [];
      for (let i = 0; i < pool.length; i++) {
        const c = pool[i];
        c.dist = c.direct ? -1 : (typeof c.dist === "number" ? c.dist : landmarkScoreMulti(c.coords, targets));
        c._tie = seed ? peerTieHash(c.pub, seed) : 0;
        if (c.direct || c.dist < myScore) closer.push(c);
        else spare.push(c);
      }
      closer.sort((a, b) => (Math.floor(a.dist) - Math.floor(b.dist)) || (a.dist - b.dist) || (a._tie - b._tie) || cmpAvail(a, b));
      const picked = closer.slice(0, strictFan);
      if (picked.length < strictFan && spare.length && spareFan > 0) {
        spare.sort((a, b) => (a.dist - b.dist) || cmpAvail(a, b));
        for (let i = 0; i < Math.min(spareFan, spare.length); i++) picked.push(spare[i]);
      }
      return picked;
    }
    pool.sort((a, b) => ((b.direct ? 1 : 0) - (a.direct ? 1 : 0)) || cmpAvail(a, b));
    return pool.slice(0, o.blindFanout || PROBE_FANOUT);
  }
  function pickHintFanout(cands, opts) {
    const o = opts || {};
    const step = o.step || 1, baseFan = o.fanout || HINT_FANOUT;
    const take = step === 1 ? baseFan + 2 : baseFan;
    const list = cands.slice();
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (typeof c.minDepth !== "number") {
        let md = 99;
        if (Array.isArray(c.coords)) {
          for (let j = 0; j < c.coords.length; j++) {
            const cj = c.coords[j];
            const d = cj && Array.isArray(cj.anc) && cj.anc.length ? (cj.anc.length - 1) : (cj && typeof cj.depth === "number" ? cj.depth : 99);
            if (d < md) md = d;
          }
        }
        c.minDepth = md;
      }
    }
    list.sort((a, b) => (a.minDepth - b.minDepth) || (a.avail < b.avail ? 1 : a.avail > b.avail ? -1 : 0));
    return list.slice(0, take);
  }
  function pickHintGateways(reached, myCoords, maxGw = HINT_MAX_GW) {
    if (!Array.isArray(reached) || !reached.length || maxGw <= 0) return [];
    const roots = [];
    if (Array.isArray(myCoords)) {
      for (const c of myCoords) if (c && rootKeyOk(c.root)) roots.push(c.root);
    }
    if (!roots.length) {
      const rs = new Set();
      for (const r of reached) if (r && Array.isArray(r.coords)) for (const c of r.coords) if (c && rootKeyOk(c.root)) rs.add(c.root);
      roots.push(...rs);
    }
    const chosenIdx = new Set(), out = [];
    for (let ri = 0; ri < roots.length && out.length < maxGw; ri++) {
      const root = roots[ri];
      let bestI = -1, bestD = 999;
      for (let i = 0; i < reached.length; i++) {
        if (chosenIdx.has(i)) continue;
        const r = reached[i];
        if (!r || r.hops < 2 || !Array.isArray(r.coords)) continue;
        for (let j = 0; j < r.coords.length; j++) {
          const c = r.coords[j];
          if (c && c.root === root) {
            const d = Array.isArray(c.anc) && c.anc.length ? (c.anc.length - 1) : (typeof c.depth === "number" ? c.depth : 999);
            if (d < bestD) { bestD = d; bestI = i; }
            break;
          }
        }
      }
      if (bestI >= 0) { chosenIdx.add(bestI); out.push(reached[bestI]); }
    }
    if (out.length < maxGw) {
      const rem = reached.map((r, i) => ({ r, i })).filter((x) => !chosenIdx.has(x.i) && x.r && x.r.hops >= 2 && Array.isArray(x.r.coords) && x.r.coords.length);
      rem.sort((a, b) => (b.r.hops - a.r.hops));
      for (const x of rem) {
        if (out.length >= maxGw) break;
        chosenIdx.add(x.i); out.push(x.r);
      }
    }
    return out;
  }
  const relayBusyOk = (activeCount, cap = RELAY_BUSY_MAX) => activeCount < cap;
  async function edgeId(pubA, pubB) {
    const [a, b] = lc(pubA) < lc(pubB) ? [lc(pubA), lc(pubB)] : [lc(pubB), lc(pubA)];
    return U().hex(await U().sha256(U().utf8(EDGE_DOMAIN + a + "\n" + b))).slice(0, 32);
  }

  // ---- Ed25519 verify fast path (WebCrypto) + strict BigInt fallback ------------------------
  const wcKeyCache = new Map();
  let wcEd25519 = null;
  async function getWcKey(pubHex) {
    if (wcEd25519 === false || typeof crypto === "undefined" || !crypto.subtle) return null;
    let key = wcKeyCache.get(pubHex);
    if (key) return key;
    try {
      key = await crypto.subtle.importKey("raw", U().unhex(pubHex), { name: "Ed25519" }, false, ["verify"]);
      wcEd25519 = true;
      if (wcKeyCache.size > 512) wcKeyCache.clear();
      wcKeyCache.set(pubHex, key);
      return key;
    } catch { wcEd25519 = false; return null; }
  }
  const verifyStrict = (pubHex, msgBytes, sigHex) => R().verifyStrict(pubHex, msgBytes, sigHex);
  async function verifyFast(pubHex, msgBytes, sigHex) {
    const p = lc(pubHex), s = lc(sigHex);
    if (!PUB_RE.test(p) || !SIG_RE.test(s)) return false;
    const key = await getWcKey(p);
    if (key) {
      try { return await crypto.subtle.verify({ name: "Ed25519" }, key, U().unhex(s), msgBytes); }
      catch { return false; }
    }
    return verifyStrict(p, msgBytes, s);
  }
  async function verifyLine(line, opts) {
    if (!R().lineShapeOk(line)) return { ok: false, why: "bad line shape" };
    const fn = opts && opts.strict ? verifyStrict : verifyFast;
    const ok = await fn(line.by, R().linePayload(line), line.sig);
    return ok ? { ok: true } : { ok: false, why: "bad signature" };
  }

  // ---- genesis & base payloads --------------------------------------------------------------
  function genesisCore(gen) {
    const core = { v: 1, edge: gen.edge, a: gen.a, b: gen.b, day: gen.day, ts: gen.ts };
    if (gen.from) {
      core.from = String(gen.from); core.old = lc(gen.old); core.first = gen.first | 0;
      core.n = gen.n | 0; core.net = Number(gen.net) || 0; core.moveDay = gen.moveDay | 0; core.baseDay = gen.baseDay | 0;
    }
    return core;
  }
  const genesisPayload = (gen) => U().utf8(GENESIS_DOMAIN + U().canon(genesisCore(gen)));
  async function verifyGenesis(g, strict) {
    if (!g || g.v !== 1 || !PUB_RE.test(g.a || "") || !PUB_RE.test(g.b || "") || g.a >= g.b) return false;
    if (g.edge !== await edgeId(g.a, g.b) || !Number.isInteger(g.day) || !Number.isFinite(g.ts)) return false;
    if (g.from) {
      if (!EDGE_RE.test(String(g.from)) || !PUB_RE.test(lc(g.old))) return false;
      if (!Number.isInteger(g.first) || !Number.isSafeInteger(g.n) || g.n < 0 || !Number.isSafeInteger(g.net) || !Number.isInteger(g.moveDay) || !Number.isInteger(g.baseDay)) return false;
    }
    const fn = strict ? verifyStrict : verifyFast, msg = genesisPayload(g);
    return (await fn(g.a, msg, g.sigA)) && (await fn(g.b, msg, g.sigB));
  }
  function baseCore(b) {
    const cut = {};
    for (const key of Object.keys(obj(b.cut)).sort()) if (LANE_RE.test(key) && nonNegInt(b.cut[key])) cut[key] = b.cut[key];
    return { v: 1, edge: String(b.edge || ""), n: b.n | 0, day: b.day | 0, net: Number(b.net) || 0, cut };
  }
  const basePayload = (b) => U().utf8(BASE_DOMAIN + U().canon(baseCore(b)));
  async function verifyBase(gen, b) {
    if (!b || b.v !== 1 || b.edge !== gen.edge) return false;
    if (b.seed) return !!(gen.from && b.n === (gen.n | 0) && b.net === (Number(gen.net) || 0) && b.day === (gen.baseDay | 0) && b.cut && !Object.keys(b.cut).length);
    if (!Number.isSafeInteger(b.n) || b.n < 1 || !Number.isInteger(b.day) || !Number.isSafeInteger(b.net) || !b.cut || typeof b.cut !== "object" || Array.isArray(b.cut)) return false;
    for (const [k, v] of Object.entries(b.cut)) if (!LANE_RE.test(k) || !nonNegInt(v)) return false;
    const msg = basePayload(b);
    return (await verifyFast(gen.a, msg, b.sigA)) && (await verifyFast(gen.b, msg, b.sigB));
  }

  // ---- grid (40-day co-signed bitmap) -------------------------------------------------------
  function shiftGrid(gridDay, gridBits, toDay) {
    let bits = String(gridBits || "").replace(/[^01]/g, "").padStart(RIPE, "0").slice(-RIPE);
    const from = Number.isInteger(gridDay) ? gridDay : toDay;
    if (toDay > from) { const sh = Math.min(RIPE, toDay - from); bits = (bits.slice(sh) + "0".repeat(sh)).slice(-RIPE); }
    return { gridDay: Math.max(from, toDay), gridBits: bits };
  }
  function markGrid(edge, day) {
    const today = Math.max(utcDay(), day), g = shiftGrid(edge.gridDay, edge.gridBits, today), off = today - day;
    if (off >= 0 && off < RIPE) { const i = RIPE - 1 - off; g.gridBits = g.gridBits.slice(0, i) + "1" + g.gridBits.slice(i + 1); }
    edge.gridDay = g.gridDay; edge.gridBits = g.gridBits;
  }

  // ---- per-kernel state & home paths --------------------------------------------------------
  const S = new WeakMap();
  const byTrust = new WeakMap();
  let auditRegistered = false;
  let shippedHashCache = "";
  async function getShippedHash() {
    if (!shippedHashCache) shippedHashCache = await R().ruleHash(R().SHIPPED_RULE);
    return shippedHashCache;
  }

  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        devId: "", lane: "", lastWallMs: 0, lastPerfMs: 0, seq: new Map(), laneBorn: new Map(), signQ: new Map(), bondBatch: new Map(),
        edges: new Map(), byEdgeId: new Map(), openPending: new Map(), basePending: new Map(),
        echoes: new Map(), echoById: new Map(), echoMarks: new Map(), echoLru: [],
        echoMute: new Map(), echoQuota: new Map(),
        words: new Map(), ownWordRules: new Map(), appHist: new Map(),
        adopted: new Set(), refused: new Set(),
        flows: [], gains: [], series: [], todayStats: { day: -1, growth: 0, inAmt: 0, outAmt: 0 },
        ownFlows: [], ownGains: [], ownSeries: [], ownTodayStats: { day: -1, growth: 0, inAmt: 0, outAmt: 0 },
        peerHistories: new Map(), appAllows: new Map(),
        probeSeen: new Map(), probeQuota: new Map(), probeTable: new Map(), originProbes: new Map(),
        probeFailed: new Map(), meetTable: new Map(), hintTable: new Map(), originHints: new Map(),
        quotes: new Map(), relayRoutes: new Map(), activeRelays: new Map(), invoices: new Map(),
        sending: new Map(), pendingSends: new Map(), pledges: new Map(), cancelled: new Map(),
        relaySlow: new Map(), holdStats: new Map(),
        myLandmarks: new Map(), lmSeq: 0, lmMerkle: null, peerCoords: new Map(), coordTimer: 0,
        policy: { maxHops: PROBE_TTL_MAX, maxFeePct: DEFAULT_MAX_FEE_PCT },
        renewOut: null, renewIn: new Map(), renewIgnored: new Map(), renewMoving: new Set(), renewMovePending: new Map(),
        renewMoveWait: new Map(), renewPeerQ: new Map(), renewGlobalQ: { n: 0, t0: 0 },
        histDirty: false, histTimer: 0, histSince: 0, dirtyLanes: new Map(), pathQ: new Map(), pathTs: new Map(),
        prevPathBlob: new Map(), prevPathMeta: new Map(), gcQueue: new Map(), gcTimer: 0, laneTimer: 0, laneSince: 0,
        selfWrite: new Set(), pendingBlobs: new Map(), expTimer: 0, emitTimer: 0, emitQueue: [],
        unwatch: null, ready: null, closed: false, localGen: 0,
      };
      S.set(k, s);
    }
    return s;
  }
  const localGen = new WeakMap();
  const isLive = (k) => { const s = S.get(k); return !!(s && !s.closed && (!k.local || localGen.get(k.local) === s.localGen)); };
  /** A number belongs to its lane: a lane turned while a line is being signed never takes that line's number. */
  const seqKey = (lane, realm) => lane + "\0" + realm;
  function rotateLane(k) {
    const s = st(k);
    s.lane = randHex(12);
    s.seq.clear();
    s.lastWallMs = Date.now();
    s.lastPerfMs = perfNow();
    return s.lane;
  }
  function ensureLane(k) {
    const s = st(k), wall = Date.now(), perf = perfNow();
    // One lane per running instance, rotated on wake/reconnect/visibilitychange and >1 s clock jump.
    // Offline rollback of a whole machine within 1 s with frozen clock stays open (no guest-side signal).
    if (!s.lane) {
      return rotateLane(k);
    } else if (s.lastWallMs) {
      const dWall = wall - s.lastWallMs, dPerf = perf - s.lastPerfMs;
      if (dWall < -1000 || Math.abs(dWall - dPerf) > 5000) {
        return rotateLane(k);
      }
    }
    s.lastWallMs = wall;
    s.lastPerfMs = perf;
    return s.lane;
  }
  function ensureDevId(k) {
    const s = st(k);
    if (!s.devId) {
      s.devId = randHex(8);
      k.local.set(["bond", "devId"], s.devId).catch(() => {});
    }
    return s.devId;
  }
  const keyHome = (k) => ["key", k.id.traceid, k.id.pubHex];
  const bondRoot = (k) => [...keyHome(k), "bond"];
  const edgePath = (k, peerPub) => [...bondRoot(k), "edge", lc(peerPub)];
  const lanePath = (k, eid, lane) => [...bondRoot(k), "lane", eid, lane];
  const historyPath = (k, devId) => [...bondRoot(k), "history", devId || ensureDevId(k)];
  const allowPath = (k, appKey, devId) => [...bondRoot(k), "allow", String(appKey || "").replace(/\n/g, "_"), devId || ensureDevId(k)];
  const appHistPath = (k, realmHash) => [...bondRoot(k), "appHist", realmHash];
  const echoPath = (k, who) => [...keyHome(k), "echo", lc(who)];
  const wordPath = (k, rHash) => [...keyHome(k), "word", lc(rHash)];
  const renewPath = (k, oldPub) => [...keyHome(k), "renew", lc(oldPub)];

  const optsOf = (k) => (k && k._bondOpts) || {};
  const lockBaseMs = (k) => Number(optsOf(k).lockBaseMs) || LOCK_BASE_MS;
  const lockStepMs = (k) => Number(optsOf(k).lockStepMs) || LOCK_HOP_STEP_MS;
  const lockMinMs = (k) => Number(optsOf(k).lockMinMs) || LOCK_MIN_MS;
  const directLockMs = (k) => Number(optsOf(k).directLockMs) || DIRECT_LOCK_MS;
  const blobGraceMs = (k) => (optsOf(k).blobGraceMs != null ? Math.max(0, Number(optsOf(k).blobGraceMs)) : BLOB_GC_GRACE_MS);

  // ---- bond body shape & balance math (exact to micro-TP) -----------------------------------
  function bondBodyOk(b) {
    if (!b || typeof b !== "object" || Array.isArray(b)) return false;
    if (!nonNegInt(b.out) || !Array.isArray(b.locks) || b.locks.length > LOCKS_MAX) return false;
    if (b.born !== undefined && !nonNegInt(b.born)) return false;
    for (const lk of b.locks) {
      if (!lk || typeof lk !== "object" || !HASH_RE.test(lk.h || "") || !nonNegInt(lk.amt) || lk.amt <= 0 || !nonNegInt(lk.exp)) return false;
      if (lk.k !== undefined && lk.k !== "pledge") return false;
    }
    for (const fld of ["done", "drop"]) {
      if (b[fld] !== undefined) {
        if (!Array.isArray(b[fld]) || b[fld].length > 128) return false;
        for (const h of b[fld]) if (!HASH_RE.test(h || "")) return false;
      }
    }
    return true;
  }
  function paceHour(ms) { return Math.floor((ms == null ? nowMs() : ms) / PACE_BUCKET_MS); }
  function prunePaceLog(edge, curHr) {
    if (!Array.isArray(edge.paceLog)) { edge.paceLog = []; return edge.paceLog; }
    const minHr = curHr - PACE_BUCKETS;
    if (edge.paceLog.length && edge.paceLog[0].hr <= minHr) {
      edge.paceLog = edge.paceLog.filter((b) => b && Number.isInteger(b.hr) && b.hr > minHr);
    }
    return edge.paceLog;
  }
  function addPaceDelta(edge, isMe, deltaBig, ms) {
    if (!deltaBig || deltaBig <= 0n) return false;
    const curHr = paceHour(ms), log = prunePaceLog(edge, curHr), d = Number(deltaBig);
    let b = log.length && log[log.length - 1].hr === curHr ? log[log.length - 1] : log.find((x) => x.hr === curHr);
    if (!b) { b = { hr: curHr, me: 0, them: 0 }; log.push(b); }
    if (isMe) b.me += d; else b.them += d;
    return true;
  }
  function subPaceDelta(edge, isMe, deltaBig, ms) {
    if (!deltaBig || deltaBig <= 0n || !Array.isArray(edge.paceLog)) return;
    const curHr = paceHour(ms), b = edge.paceLog.find((x) => x && x.hr === curHr);
    if (!b) return;
    const d = Number(deltaBig);
    if (isMe) b.me = Math.max(0, b.me - d); else b.them = Math.max(0, b.them - d);
  }
  function rollingPaceSums(edge, ms) {
    const curHr = paceHour(ms), minHr = curHr - PACE_BUCKETS;
    let sumMe = 0n, sumThem = 0n;
    for (const b of (Array.isArray(edge.paceLog) ? edge.paceLog : [])) {
      if (!b || !Number.isInteger(b.hr) || b.hr <= minHr || b.hr > curHr) continue;
      if (b.me > 0) sumMe += BigInt(Math.floor(b.me));
      if (b.them > 0) sumThem += BigInt(Math.floor(b.them));
    }
    return { sumMe, sumThem, curHr };
  }
  function localExpOf(edge, lk) {
    const m = edge && edge.localExp;
    return (m && m[lk.h] != null) ? m[lk.h] : lk.exp;
  }
  function isReliedOn(s, h, byPub) {
    const rl = s.activeRelays.get(h);
    if (rl && rl.prevPub === byPub) return true;
    const inv = s.invoices.get(h);
    if (inv && inv.locked && inv.fromPub === byPub) return true;
    const pl = s.pledges.get(h);
    if (pl && pl.from === byPub && pl.state === "active") return true;
    return false;
  }
  function minRelayAmt(inLimit, outLimit) {
    const lim = minBig(inLimit, outLimit);
    return maxBig(MIN_RELAY_FLOOR, lim / 1000n);
  }
  function decayHoldStat(rec, now) {
    const t = now == null ? nowMs() : now;
    if (!rec) return { okW: 0, failW: 0, failN: 0, ts: t };
    const dt = Math.max(0, t - (rec.ts || t));
    if (dt <= 0) return { okW: rec.okW || 0, failW: rec.failW || 0, failN: rec.failN || 0, ts: t };
    const f = Math.pow(0.5, dt / HOLD_HALF_LIFE_MS);
    return { okW: (rec.okW || 0) * f, failW: (rec.failW || 0) * f, failN: (rec.failN || 0) * f, ts: t };
  }
  function updateHoldStat(rec, amtMicro, kind, heldMs, outTtl, now) {
    const cur = decayHoldStat(rec, now);
    const amtTP = Math.max(0.01, Number(amtMicro || 0) / UNIT_N);
    if (kind === "ok") {
      cur.okW += amtTP;
    } else if (kind === "timeout") {
      cur.failW += amtTP;
      cur.failN += 1;
    } else if (kind === "fail") {
      const slowThresh = Math.min(HOLD_SLOW_FAIL_MS, Math.round(Math.max(1, outTtl || LOCK_BASE_MS) * 0.5));
      if (heldMs >= slowThresh) {
        const frac = Math.min(1, heldMs / Math.max(1, outTtl || LOCK_BASE_MS));
        cur.failW += amtTP * frac;
        cur.failN += frac;
      }
    }
    return cur;
  }
  function peerHoldProfile(rec, now, minMs = LOCK_MIN_MS, maxMs = MAX_LOCK_TTL_MS) {
    const d = decayHoldStat(rec, now);
    const tot = d.okW + d.failW;
    const failShare = tot > 0 ? d.failW / tot : 0;
    const countRamp = d.failN <= HOLD_FREE_COUNT ? 0 : Math.min(1, (d.failN - HOLD_FREE_COUNT) / (HOLD_RAMP_COUNT - HOLD_FREE_COUNT));
    const shareExcess = failShare <= HOLD_FREE_SHARE ? 0 : Math.min(1, (failShare - HOLD_FREE_SHARE) / (1 - HOLD_FREE_SHARE));
    const severity = countRamp * shareExcess * shareExcess;
    const roomFrac = 1 - (1 - HOLD_MIN_ROOM_FRAC) * severity;
    const ttlFrac = severity <= 0.10 ? 1 : Math.max(0, 1 - (severity - 0.10) / 0.45);
    const maxOutTtl = Math.round(minMs + (maxMs - minMs) * ttlFrac);
    const slots = Math.max(RELAY_SLOW_SLOTS, Math.round(RELAY_PER_PEER_SLOTS - (RELAY_PER_PEER_SLOTS - RELAY_SLOW_SLOTS) * severity));
    return { severity, failShare, failN: d.failN, roomFrac, maxOutTtl, slots };
  }
  function recordPeerHold(k, prevPub, amtMicro, kind, heldMs, outTtl, now) {
    if (!prevPub) return;
    const s = st(k), t = now == null ? nowMs() : now;
    s.holdStats.set(prevPub, updateHoldStat(s.holdStats.get(prevPub), amtMicro, kind, heldMs, outTtl, t));
  }
  function peerHoldLimit(k, prevPub, now) {
    return peerHoldProfile(st(k).holdStats.get(prevPub), now, lockMinMs(k), MAX_LOCK_TTL_MS);
  }
  function peerRelayCap(k, prevPub, now) {
    const until = st(k).relaySlow.get(prevPub) || 0;
    const slowCap = now < until ? RELAY_SLOW_SLOTS : RELAY_PER_PEER_SLOTS;
    return Math.min(slowCap, peerHoldLimit(k, prevPub, now).slots);
  }
  function relayRoomOk(k, prevPub, inLimit, outLimit, addAmtBig, now) {
    const prof = peerHoldLimit(k, prevPub, now);
    if (prof.severity <= 0) return true;
    const s = st(k);
    let activeAmt = 0n;
    for (const rl of s.activeRelays.values()) if (rl.prevPub === prevPub) activeAmt += BigInt(rl.outAmt || 0);
    const lim = minBig(inLimit, outLimit);
    const cap = (lim * BigInt(Math.round(prof.roomFrac * 1000))) / 1000n;
    return (activeAmt + addAmtBig) <= cap;
  }
  function relaySlotOk(k, prevPub, nextPub, nextEdge, now) {
    const s = st(k), me = k.id.pubHex;
    const outActive = activeLocksOf(nextEdge, me).length;
    if (outActive >= RELAY_MAX_SLOTS) return false;
    const cap = peerRelayCap(k, prevPub, now);
    let fromPrev = 0;
    for (const rl of s.activeRelays.values()) {
      if (rl.prevPub === prevPub && rl.nextPub === nextPub) fromPrev++;
    }
    return fromPrev < cap;
  }
  function laneSets(edge, who) {
    const settled = new Set(), dropped = new Set();
    for (const L of Object.values(edge.lanes || {})) {
      if (!L || L.by !== who) continue;
      for (const h of (L.body.done || [])) settled.add(h);
      for (const h of (L.body.drop || [])) dropped.add(h);
    }
    return { settled, dropped };
  }
  function activeLocksOf(edge, who) {
    const { settled, dropped } = laneSets(edge, who), out = [];
    for (const L of Object.values(edge.lanes || {})) {
      if (!L || L.by !== who) continue;
      for (const lk of (L.body.locks || [])) {
        if (settled.has(lk.h) || dropped.has(lk.h)) continue;
        out.push({ lane: L.lane, h: lk.h, amt: BigInt(lk.amt), exp: lk.exp, k: lk.k || "" });
      }
    }
    return out;
  }
  function computeEdge(edge, me, ms) {
    const now = ms == null ? nowMs() : ms, today = utcDay(now), gen = edge.genesis;
    const iAmA = me === gen.a, peerPub = iAmA ? gen.b : gen.a;
    const n = edge.base ? (edge.base.n | 0) : 0, lineN = lineLimitMicro(n);
    const myCap = minBig(DEFAULT_CAP, maxBig(0n, BigInt(edge.myCap == null ? DEFAULT_CAP_N : edge.myCap)));
    const theirCap = minBig(DEFAULT_CAP, maxBig(0n, BigInt(edge.theirCap == null ? DEFAULT_CAP_N : edge.theirCap)));
    if (edge.faded || edge.moved) {
      return {
        pub: peerPub, n, lineN, myCap, theirCap, limit: 0n, limitIn: 0n, limitOut: 0n,
        net: 0n, locksOut: 0n, locksIn: 0n, roomOut: 0n, roomIn: 0n, excess: 0n,
        dailyPace: 0n, outPace: 0n, inPace: 0n, dayStartNetMe: 0n, today,
      };
    }
    const limitIn = minBig(lineN, myCap), limitOut = minBig(lineN, theirCap);
    const cut = (edge.base && edge.base.cut) || {};
    let deltaMe = 0n, deltaThem = 0n;
    for (const L of Object.values(edge.lanes || {})) {
      if (!L || !L.body) continue;
      const d = BigInt(L.body.out) - BigInt(cut[L.lane] || 0);
      if (d > 0n) { if (L.by === me) deltaMe += d; else if (L.by === peerPub) deltaThem += d; }
    }
    const baseNetA = BigInt((edge.base && edge.base.net) || 0);
    const net = (iAmA ? baseNetA : -baseNetA) + deltaMe - deltaThem;
    const locksOut = activeLocksOf(edge, me).reduce((s, x) => s + x.amt, 0n);
    const locksIn = activeLocksOf(edge, peerPub).reduce((s, x) => s + x.amt, 0n);
    const roomOut = maxBig(0n, limitOut - net - locksOut);
    const roomIn = maxBig(0n, limitIn + net - locksIn);
    // Plain fact: amount by which settled incoming debt (-net) exceeds limitIn (e.g. after offline own devices rejoin).
    // While excess > 0, roomIn === 0 blocks all new incoming flows until balance returns within limitIn.
    const excess = maxBig(0n, -net - limitIn);
    // Per-person rolling 24h pace (hourly buckets): exact on both sides, prevents midnight 2x burst.
    const paceOf = (v) => (v == null ? maxBig(PACE_FLOOR, lineN / 10n) : maxBig(0n, BigInt(v)));
    const dailyPace = paceOf(edge.myPace), theirDaily = paceOf(edge.theirPace);
    const { sumMe, sumThem } = rollingPaceSums(edge, now);
    const outUsed = maxBig(0n, (sumMe - sumThem) + locksOut);
    const inUsed = maxBig(0n, (sumThem - sumMe) + locksIn);
    return {
      pub: peerPub, n, lineN, myCap, theirCap, limit: limitIn, limitIn, limitOut,
      net, locksOut, locksIn, roomOut, roomIn, excess, dailyPace,
      outPace: maxBig(0n, theirDaily - outUsed), inPace: maxBig(0n, dailyPace - inUsed),
      outUsed, inUsed, dayStartNetMe: net - (sumMe - sumThem), today,
    };
  }
  function rollPaceDay(edge, me, ms) {
    const curHr = paceHour(ms);
    if (!Array.isArray(edge.paceLog)) { edge.paceLog = []; return false; }
    const before = edge.paceLog.length;
    prunePaceLog(edge, curHr);
    return edge.paceLog.length !== before;
  }

  // ---- signed-path persistence (private under key/<me>/bond/**, synced to own devices) ------
  function edgeSnapshot(edge) {
    const curHr = paceHour();
    const paceLog = (Array.isArray(edge.paceLog) ? edge.paceLog : [])
      .filter((b) => b && Number.isInteger(b.hr) && b.hr > curHr - PACE_BUCKETS)
      .slice(-PACE_BUCKETS);
    return {
      v: 1, genesis: edge.genesis, tid: edge.tid || "", name: edge.name || "",
      base: edge.base,
      myPace: edge.myPace == null ? null : Number(edge.myPace),
      theirPace: edge.theirPace == null ? null : Number(edge.theirPace),
      myCap: Number(edge.myCap == null ? DEFAULT_CAP_N : edge.myCap),
      theirCap: Number(edge.theirCap == null ? DEFAULT_CAP_N : edge.theirCap),
      paused: !!edge.paused, faded: !!edge.faded, moved: !!edge.moved,
      movedTo: edge.movedTo || "", movedAt: Number(edge.movedAt || 0),
      movedFromDay: edge.movedFromDay != null ? (edge.movedFromDay | 0) : null,
      echo: edge.echo || "", gridDay: edge.gridDay, gridBits: edge.gridBits,
      paceLog,
      folded: Array.isArray(edge.folded) ? edge.folded.slice(-200) : [],
    };
  }
  /** One writer per path. The body is read when its turn comes and its time only moves forward, so a
   *  slow older write can never land on top of a newer one, here or on my other devices.
   *  Also deletes superseded blobs for private key/<me>/bond/** paths (never newest, base, echo, or word). */
  function queueBlobGc(k, hash) {
    if (!HASH_RE.test(hash || "")) return;
    const s = st(k), grace = blobGraceMs(k);
    const due = nowMs() + grace;
    if (!s.gcQueue.has(hash) || s.gcQueue.get(hash) < due) s.gcQueue.set(hash, due);
    k.local.set(["bond", "gcQueue"], [...s.gcQueue.entries()]).catch(() => {});
    scheduleBlobGc(k);
  }
  function scheduleBlobGc(k) {
    const s = st(k);
    if (s.closed || !s.gcQueue.size) return;
    if (s.gcTimer) clearTimeout(s.gcTimer);
    let soonest = Infinity;
    for (const due of s.gcQueue.values()) if (due < soonest) soonest = due;
    const delay = Math.max(50, Math.min(soonest - nowMs() + 50, 2147483647));
    s.gcTimer = unref(setTimeout(() => { s.gcTimer = 0; runBlobGc(k).catch(() => {}); }, delay));
  }
  async function runBlobGc(k) {
    const s = st(k);
    if (s.closed || !s.gcQueue.size) return 0;
    // Do not delete superseded blobs while an own-device Port sync is actively transferring!
    if (k.port && k.port._busy && k.port._busy.has(k.id.pubHex)) { scheduleBlobGc(k); return 0; }
    const now = nowMs(), dueHashes = [];
    for (const [h, due] of s.gcQueue) if (due <= now) dueHashes.push(h);
    if (!dueHashes.length) { scheduleBlobGc(k); return 0; }
    // Always verify against ALL live ledger references so shared meta blobs, newest lines, bases, echoes, or words are NEVER deleted.
    const liveRefs = k.ledger && typeof k.ledger.referencedHashes === "function"
      ? await k.ledger.referencedHashes().catch(() => null)
      : null;
    if (!liveRefs) return 0;
    let deleted = 0;
    for (const h of dueHashes) {
      s.gcQueue.delete(h);
      if (!liveRefs.has(h)) {
        await k.blobs.del(h).catch(() => {});
        deleted++;
      }
    }
    await k.local.set(["bond", "gcQueue"], [...s.gcQueue.entries()]).catch(() => {});
    if (s.gcQueue.size) scheduleBlobGc(k);
    return deleted;
  }
  function writePath(k, path, body, kind, fixedTs) {
    const s = st(k), key = path.join("\n"), run = (s.pathQ.get(key) || Promise.resolve()).catch(() => {}).then(async () => {
      const v = body();
      if (!v) return;
      const computedTs = typeof fixedTs === "function" ? fixedTs(v) : fixedTs;
      const ts = computedTs != null ? computedTs : Math.max(nowMs(), (s.pathTs.get(key) || 0) + 1);
      if (ts > (s.pathTs.get(key) || 0)) s.pathTs.set(key, ts);
      const prevHash = s.prevPathBlob.get(key) || "";
      const prevMeta = s.prevPathMeta.get(key) || "";
      const cl = await k.db.writeJSON(path, v, { kind }, { claimTs: ts });
      if (cl && cl.hash) {
        const tag = key + "\0" + cl.hash;
        s.selfWrite.add(tag);
        unref(setTimeout(() => s.selfWrite.delete(tag), 2000));
        if (path[0] === "key" && path[3] === "bond") {
          s.prevPathBlob.set(key, cl.hash);
          if (cl.meta) s.prevPathMeta.set(key, cl.meta);
          if (prevHash && prevHash !== cl.hash) queueBlobGc(k, prevHash);
          if (prevMeta && prevMeta !== cl.meta) queueBlobGc(k, prevMeta);
        }
      }
    });
    s.pathQ.set(key, run);
    run.catch(() => {}).then(() => { if (s.pathQ.get(key) === run) s.pathQ.delete(key); });
    return run;
  }
  async function saveEdge(k, edge) {
    const peerPub = edge.genesis.a === k.id.pubHex ? edge.genesis.b : edge.genesis.a;
    await writePath(k, edgePath(k, peerPub), () => edgeSnapshot(edge), "bond-edge");
  }
  async function saveLane(k, edge, line) {
    // Persist immediately to k.local before sending (crash-safe, <0.1ms), then idle-debounce
    // signed claims at key/<me>/bond/lane/<eid>/<lane> so active bursts avoid repeated BigInt
    // signing stalls while own devices still converge via Port selfMesh.
    const eid = edge.genesis.edge, s = st(k), now = Date.now();
    if (!isLive(k)) return;
    await k.local.set(["bond", "hot", eid, line.lane], line);
    if (!isLive(k)) return;
    s.dirtyLanes.set(eid + "\0" + line.lane, { eid, lane: line.lane, line });
    if (!s.laneSince) s.laneSince = now;
    const remain = FLUSH_MAX_WAIT_MS - (now - s.laneSince);
    const delay = remain <= 0 ? 10 : Math.min(LANE_FLUSH_MS, remain);
    if (s.laneTimer) clearTimeout(s.laneTimer);
    s.laneTimer = unref(setTimeout(() => { s.laneTimer = 0; s.laneSince = 0; flushLanes(k).catch(() => {}); }, delay));
  }
  async function flushLanes(k) {
    const s = st(k);
    if (s.laneTimer) { clearTimeout(s.laneTimer); s.laneTimer = 0; }
    s.laneSince = 0;
    if (!s.dirtyLanes.size || s.closed) return;
    const batch = [...s.dirtyLanes.values()];
    s.dirtyLanes.clear();
    for (const item of batch) {
      if (s.closed) return;
      // The line in hand may already be old: write the newest one this lane has.
      // Use deterministic claimTs = genesis.ts + seq so higher seq ALWAYS beats lower seq across
      // multiple own devices regardless of flush timing or clock skew!
      await writePath(k, lanePath(k, item.eid, item.lane), () => {
        const edge = s.edges.get(s.byEdgeId.get(item.eid)), now = edge && edge.lanes[item.lane];
        return now && now.seq >= item.line.seq ? now : edge && (edge.folded || []).includes(item.lane) ? null : item.line;
      }, "bond-lane", (ln) => {
        const edge = s.edges.get(s.byEdgeId.get(item.eid));
        return ((edge && edge.genesis && edge.genesis.ts) || 0) + (ln.seq | 0);
      }).catch(() => {});
    }
  }
  async function flushPaths(k) {
    await flushLanes(k);
    await flushHistory(k);
    await Promise.allSettled([...st(k).pathQ.values()]);
    await runBlobGc(k).catch(() => {});
  }
  async function dropLaneClaim(k, eid, lane) {
    st(k).dirtyLanes.delete(eid + "\0" + lane);
    await k.local.del(["bond", "hot", eid, lane]).catch(() => {});
    const s = st(k), p = lanePath(k, eid, lane), key = p.join("\n");
    await (s.pathQ.get(key) || Promise.resolve()).catch(() => {});
    const prevHash = s.prevPathBlob.get(key) || "", prevMeta = s.prevPathMeta.get(key) || "";
    s.prevPathBlob.delete(key); s.prevPathMeta.delete(key);
    await k.ledger.claim(k.id, p, "", "", Math.max(nowMs(), (s.pathTs.get(key) || 0) + 1)).catch(() => {});
    if (prevHash) queueBlobGc(k, prevHash);
    if (prevMeta) queueBlobGc(k, prevMeta);
  }
  function scheduleHistoryFlush(k) {
    const s = st(k), now = Date.now();
    if (!isLive(k)) return;
    s.histDirty = true;
    // Persist this device's own history shard immediately to k.local so crash/restart never loses a record.
    const snap = {
      v: 1, dev: ensureDevId(k), flows: s.ownFlows.slice(0, FLOWS_MAX), gains: s.ownGains.slice(0, GAINS_MAX),
      series: s.ownSeries.slice(-SERIES_MAX), today: s.ownTodayStats,
    };
    k.local.set(["bond", "hotHist"], snap).catch(() => {});
    if (!s.histSince) s.histSince = now;
    const remain = FLUSH_MAX_WAIT_MS - (now - s.histSince);
    const delay = remain <= 0 ? 10 : Math.min(HIST_FLUSH_MS, remain);
    if (s.histTimer) clearTimeout(s.histTimer);
    s.histTimer = unref(setTimeout(() => { s.histTimer = 0; s.histSince = 0; flushHistory(k).catch(() => {}); }, delay));
  }
  async function flushHistory(k) {
    const s = st(k);
    if (!s.histDirty || !isLive(k)) return;
    s.histDirty = false;
    s.histSince = 0;
    if (s.histTimer) { clearTimeout(s.histTimer); s.histTimer = 0; }
    const devId = ensureDevId(k);
    let flushedIds = null;
    await writePath(k, historyPath(k, devId), () => {
      const flows = s.ownFlows.slice(0, FLOWS_MAX);
      flushedIds = new Set(flows.map((f) => (f.dir || "") + ":" + f.id));
      return {
        v: 1, dev: devId, flows, gains: s.ownGains.slice(0, GAINS_MAX),
        series: s.ownSeries.slice(-SERIES_MAX), today: s.ownTodayStats,
      };
    }, "bond-history").catch(() => {});
    if (flushedIds && isLive(k)) {
      const hfKeys = await k.local.keys(["bond", "hotFlow"]).catch(() => []);
      for (const hk of hfKeys) {
        const segs = String(hk).split("\n");
        if (segs.length === 3 && flushedIds.has(segs[2])) await k.local.del(["bond", "hotFlow", segs[2]]).catch(() => {});
      }
    }
  }
  // Ephemeral device-local operational state (in-flight HTLC sockets, pending renewal asks, LRU)
  async function saveRelays(k) {
    const s = st(k), localExps = {};
    if (!isLive(k)) return;
    for (const [pub, edge] of s.edges) {
      if (edge.localExp && Object.keys(edge.localExp).length) localExps[pub] = edge.localExp;
    }
    await k.local.set(["bond", "relays"], {
      relays: [...s.activeRelays.values()].map((r) => {
        const c = Object.assign({}, r);
        delete c._prevPeer;
        return c;
      }),
      invoices: [...s.invoices.values()].filter((x) => x.locked).map((x) => {
        const c = Object.assign({}, x);
        delete c.onSettled;
        return c;
      }),
      sending: [...s.sending.values()],
      cancelled: [...s.cancelled.entries()],
      localExps,
    });
  }
  const savePledges = (k) => k.local.set(["bond", "pledges"], [...st(k).pledges.values()]);
  const saveAdopted = (k) => k.local.set(["bond", "adopted"], { adopt: [...st(k).adopted], refuse: [...st(k).refused] });
  const saveEchoLru = (k) => {
    const s = st(k);
    return k.local.set(["bond", "echoLru"], s.echoLru.map((w) => s.echoes.get(w)).filter(Boolean));
  };
  async function saveRenewLocal(k) {
    const s = st(k);
    await k.local.set(["bond", "renewLocal"], {
      out: s.renewOut, inList: [...s.renewIn.values()],
      ignored: [...s.renewIgnored.entries()].slice(-RENEW_IGNORED_MAX),
      movePending: [...s.renewMovePending.values()],
    });
  }

  // ---- series, gains, flows, events (per-device write, sum/union on read) -------------------
  function rebuildMergedHistory(k, ms) {
    const s = st(k), today = utcDay(ms);
    const flowMap = new Map(), gainMap = new Map(), seriesMap = new Map();
    let inAmt = 0, outAmt = 0, growthMax = 0;
    const fold = (src) => {
      if (!src || typeof src !== "object") return;
      for (const f of (Array.isArray(src.flows) ? src.flows : [])) {
        if (f && f.id) flowMap.set(f.id + "\0" + (f.dir || ""), f);
      }
      for (const g of (Array.isArray(src.gains) ? src.gains : [])) {
        if (g && g.id) gainMap.set(g.id, g);
      }
      for (const p of (Array.isArray(src.series) ? src.series : [])) {
        if (p && Number.isInteger(p.day)) seriesMap.set(p.day, p);
      }
      if (src.today && src.today.day === today) {
        inAmt += Number(src.today.inAmt) || 0;
        outAmt += Number(src.today.outAmt) || 0;
        const g = Number(src.today.growth) || 0;
        if (g > growthMax) growthMax = g;
      }
    };
    for (const raw of s.peerHistories.values()) fold(raw);
    fold({ flows: s.ownFlows, gains: s.ownGains, series: s.ownSeries, today: s.ownTodayStats });
    s.flows = [...flowMap.values()].sort((a, b) => b.ts - a.ts).slice(0, FLOWS_MAX);
    s.gains = [...gainMap.values()].sort((a, b) => b.ts - a.ts).slice(0, GAINS_MAX);
    s.series = [...seriesMap.values()].sort((a, b) => a.day - b.day).slice(-SERIES_MAX);
    s.todayStats = { day: today, growth: growthMax, inAmt, outAmt };
  }
  function ensureTodayStats(k, ms) {
    const s = st(k), today = utcDay(ms);
    if (s.ownTodayStats.day !== today) {
      if (s.ownTodayStats.day >= 0) snapshotSeriesDay(k, s.ownTodayStats.day);
      s.ownTodayStats = { day: today, growth: 0, inAmt: 0, outAmt: 0 };
    }
    rebuildMergedHistory(k, ms);
  }
  function totalFree(k, ms) {
    let sum = 0n;
    for (const edge of st(k).edges.values()) {
      if (edge.faded || edge.paused || edge.moved) continue;
      sum += computeEdge(edge, k.id.pubHex, ms).roomOut;
    }
    return Number(sum);
  }
  function snapshotSeriesDay(k, day) {
    const s = st(k), free = totalFree(k), last = s.ownSeries[s.ownSeries.length - 1];
    if (last && last.day === day) last.free = free;
    else s.ownSeries.push({ day, free });
    if (s.ownSeries.length > SERIES_MAX) s.ownSeries.splice(0, s.ownSeries.length - SERIES_MAX);
    rebuildMergedHistory(k);
  }
  function emitBond(k, ev) {
    if (!k.emit) return;
    if (ev.t === "flow" || ev.t === "echo" || ev.t === "kin" || ev.t === "gain" || ev.t === "word") {
      k.emit("bond", ev); return;
    }
    const s = st(k);
    s.emitQueue.push(ev);
    if (s.emitTimer) return;
    s.emitTimer = unref(setTimeout(() => {
      s.emitTimer = 0;
      const seen = new Set();
      for (const e of s.emitQueue.splice(0)) {
        const key = e.t + ":" + (e.pub || "");
        if (!seen.has(key)) { seen.add(key); k.emit("bond", e); }
      }
    }, BATCH_EMIT_MS));
  }
  function recordGain(k, gain) {
    const s = st(k);
    if (!gain || !gain.amt || gain.amt <= 0 || s.ownGains.some((g) => g.id === gain.id)) return;
    s.ownGains.unshift(gain);
    if (s.ownGains.length > GAINS_MAX) s.ownGains.length = GAINS_MAX;
    rebuildMergedHistory(k);
    scheduleHistoryFlush(k);
    emitBond(k, { t: "gain", gain });
  }
  async function recordFlow(k, flow) {
    const s = st(k);
    if (!isLive(k)) return;
    const prevIdx = s.ownFlows.findIndex((f) => f.id === flow.id && f.dir === flow.dir);
    if (prevIdx >= 0) {
      if (s.ownFlows[prevIdx].state === "done" || flow.state !== "done") return;
      s.ownFlows.splice(prevIdx, 1);
    }
    s.ownFlows.unshift(flow);
    if (s.ownFlows.length > FLOWS_MAX) s.ownFlows.length = FLOWS_MAX;
    ensureTodayStats(k);
    if (flow.state === "done") {
      if (flow.dir === "in") s.ownTodayStats.inAmt += Number(flow.amt) || 0;
      else s.ownTodayStats.outAmt += (Number(flow.amt) || 0) + (Number(flow.fee) || 0);
      snapshotSeriesDay(k, utcDay());
    }
    rebuildMergedHistory(k);
    if (!isLive(k)) return;
    // Write each flow to its own disjoint local key so a delayed write from a closed instance
    // can never clobber flows recorded by the rebooted instance over the same k.local.
    await k.local.set(["bond", "hotFlow", (flow.dir || "") + ":" + flow.id], flow);
    if (!isLive(k)) return;
    scheduleHistoryFlush(k);
    emitBond(k, { t: "flow", flow });
  }

  // ---- words (signed rule declarations at key/<tid>/<pub>/word/<ruleHash>) ------------------
  async function loadWordFromLedger(k, pubHex, rHash) {
    const pub = lc(pubHex), rh = lc(rHash), key = pub + ":" + rh, s = st(k);
    if (s.words.has(key)) return s.words.get(key);
    let found = null;
    await k.ledger.each(["key"], async (c) => {
      if (found || c.pub !== pub || !c.hash) return;
      const segs = String(c.path || "").split("\n");
      if (segs.length !== 5 || lc(segs[2]) !== pub || segs[3] !== "word" || lc(segs[4]) !== rh) return;
      const body = await k.blobs.getJSON(c.hash).catch(() => null);
      if (!body) return;
      const w = { path: c.path, pub: c.pub, hash: c.hash, meta: c.meta || "", ts: c.ts, sig: c.sig, body };
      if ((await R().verifyWordClaim(w, pub, rh)).ok) found = w;
    });
    if (found) s.words.set(key, found);
    return found;
  }
  async function getOwnShippedWord(k) {
    return loadWordFromLedger(k, k.id.pubHex, await getShippedHash());
  }
  async function hasOwnWord(k) {
    return !!(await getOwnShippedWord(k));
  }
  async function ingestWordClaim(k, w) {
    if (!w || !w.pub || !w.body || !w.body.rule) return false;
    const pub = lc(w.pub), rh = lc(w.body.rule);
    if (!(await R().verifyWordClaim(w, pub, rh)).ok) return false;
    await k.blobs.putJSON(w.body);
    await k.ledger.merge({ path: w.path, pub, hash: w.hash, meta: w.meta || "", ts: w.ts, sig: w.sig }).catch(() => {});
    st(k).words.set(pub + ":" + rh, w);
    return true;
  }
  async function isRuleAdopted(k, rHash) {
    const s = st(k), rh = lc(rHash);
    if (s.refused.has(rh)) return false;
    if (rh === await getShippedHash()) return true;
    return s.adopted.has(rh);
  }
  async function resolveRuleBody(k, ruleSpec) {
    const sp = obj(ruleSpec);
    let path = Array.isArray(sp.path) ? sp.path.map(String).filter(Boolean) : (typeof sp.path === "string" ? sp.path.split(/[\n/]/).filter(Boolean) : []);
    let hash = lc(sp.hash);
    if (!path.length && !hash) { path = R().SHIPPED_PATH.slice(); hash = await getShippedHash(); }
    let body = null;
    if (hash) body = await k.blobs.getJSON(hash).catch(() => null);
    if (!body && path.length) {
      const best = await k.trust.best(path).catch(() => null);
      if (best && best.hash) { hash = best.hash; body = await k.blobs.getJSON(best.hash).catch(() => null); }
      else body = await k.db.resolveJSON(path).catch(() => null);
    }
    if (!body && path.join("/") === R().SHIPPED_PATH.join("/")) {
      body = R().SHIPPED_RULE; hash = await getShippedHash();
      await k.blobs.putJSON(body);
    }
    if (!body || !R().validateRule(body).ok) return null;
    const realHash = await R().ruleHash(body);
    if (hash && hash !== realHash) return null;
    return { path, hash: realHash, body };
  }

  // ---- echoes as EUS marks (key/<tid>/<pub>/echo/<who>) + Audit veto hook -------------------
  function isEchoMuted(k, pub) {
    const until = st(k).echoMute.get(lc(pub)) || 0;
    if (until > nowMs()) return true;
    st(k).echoMute.delete(lc(pub));
    return false;
  }
  const mutePeerEcho = (k, pub) => { if (pub) st(k).echoMute.set(lc(pub), nowMs() + ECHO_MUTE_MS); };
  function takeEchoQuota(k, pub, bondedTarget) {
    if (bondedTarget) return true;
    const s = st(k), now = nowMs(), lp = lc(pub);
    let q = s.echoQuota.get(lp);
    if (!q || now - q.t0 >= ECHO_QUOTA_MS) q = { n: 0, t0: now };
    if (q.n >= ECHO_PEER_QUOTA) return false;
    q.n++; s.echoQuota.set(lp, q);
    return true;
  }
  function noteMark(k, who, markerPub, tid, ts) {
    const s = st(k), w = lc(who), m = lc(markerPub);
    let map = s.echoMarks.get(w);
    if (!map) { map = new Map(); s.echoMarks.set(w, map); }
    const prev = map.get(m);
    if (!prev || ts >= prev.ts) map.set(m, { pub: m, tid: tid || "", ts: ts || nowMs() });
  }
  async function isKnownForEcho(k, who, fromPub) {
    const s = st(k), w = lc(who);
    if (s.edges.has(w) || w === lc(k.id.pubHex)) return true;
    if (fromPub && s.edges.has(lc(fromPub))) return true;
    if (k.trust && typeof k.trust.tagsOf === "function") {
      const tags = await k.trust.tagsOf(w).catch(() => []);
      if (Array.isArray(tags) && tags.length > 0) return true;
    }
    return false;
  }
  async function applyVerifiedProof(k, proof, res, fromPub) {
    const s = st(k);
    if (!res || !res.ok || !res.who) return null;
    if (!(await isRuleAdopted(k, res.rule.hash))) return null;
    if (!(await isKnownForEcho(k, res.who, fromPub))) return null;
    const had = s.echoes.get(res.who);
    const edge = s.edges.get(res.who);
    const bonded = !!edge || res.who === k.id.pubHex;
    const rec = had || {
      id: res.id, who: res.who, tid: (edge && edge.tid) || "", kind: res.kind,
      rule: res.rule, check: res.check, proof, a: res.a, b: res.b, ts: nowMs(), bonded,
    };
    if (!had) {
      s.echoes.set(res.who, rec);
      s.echoById.set(res.id, res.who);
      if (!bonded) {
        s.echoLru.push(res.who);
        while (s.echoLru.length > ECHO_LRU_MAX) {
          const drop = s.echoLru.shift();
          const old = s.echoes.get(drop);
          if (old && !old.bonded) {
            s.echoes.delete(drop); s.echoById.delete(old.id);
            k.ledger.claim(k.id, echoPath(k, drop), "").catch(() => {});
          }
        }
        await saveEchoLru(k);
      }
      // Fade my own edge with res.who permanently (what I owed them is cancelled).
      if (edge && !edge.faded) {
        edge.faded = true; edge.echo = res.id;
        await saveEdge(k, edge);
      }
      // Each person marks by their own hand: sign my own claim at key/<me>/echo/<who>.
      // Live + Port carry this mark onward to all my bonded peers under the `bond` tag.
      await k.db.writeJSON(echoPath(k, res.who), proof, { kind: "bond-echo" });
      noteMark(k, res.who, k.id.pubHex, k.id.traceid, rec.ts);
      emitBond(k, { t: "echo", id: res.id, who: res.who, kind: res.kind, rule: res.rule });
    }
    if (fromPub) {
      const mEdge = s.edges.get(lc(fromPub));
      noteMark(k, res.who, fromPub, (mEdge && mEdge.tid) || "", nowMs());
    }
    return rec;
  }

  /** Single joint from LT.Pact splits to trade-channel proofs (Ed25519 rule.js lines only). */
  async function ingestPactSplits(k, splits) {
    if (!k || !k.id || !Array.isArray(splits) || !splits.length) return [];
    const s = st(k), out = [];
    for (const pair of splits) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const [a, b] = pair;
      if (!R().lineShapeOk(a) || !R().lineShapeOk(b)) continue;
      if ((a.body && a.body.batch) || (b.body && b.body.batch)) continue;
      const who = lc(a.by);
      if (s.echoes.has(who) || !(await isKnownForEcho(k, who, ""))) continue;
      const p = await proveShippedViolation(k, a, b, 0);
      if (!p) continue;
      const rec = await applyVerifiedProof(k, p.proof, p.res, "");
      if (rec) out.push(rec);
    }
    return out;
  }

  /** Detect and prove built-in shipped rule violations (once / rising) on an incoming line. */
  async function proveShippedViolation(k, prev, line, checkIdx) {
    const rHash = await getShippedHash();
    const w = await loadWordFromLedger(k, line.by, rHash);
    if (!w) return null;
    const proof = await R().buildProof({
      rulePath: R().SHIPPED_PATH, ruleBody: R().SHIPPED_RULE, ruleHash: rHash,
      check: checkIdx, lines: [prev, line], word: w,
    });
    const res = await R().verifyProof(proof, { getBlob: (h) => k.blobs.get(h), now: nowMs() });
    return res.ok ? { proof, res } : null;
  }

  function ensureAuditHook() {
    if (auditRegistered || !L() || !L().Audit) return;
    auditRegistered = true;
    L().Audit.register("bond", async (claim, ctx) => {
      const segs = String((claim && claim.path) || "").split("\n");
      if (segs[0] !== "key") return true;
      const sub = segs[3] || "";
      // Narrow `bond`-tag sync strictly to echo, word, and renew (never grants, marks, or private bond state).
      if (ctx && ctx.scope && ctx.scope.tag === "bond") {
        if (sub !== "echo" && sub !== "word" && sub !== "renew") {
          return { ok: false, reason: "bond-tag-scope" };
        }
      }
      if (ctx && ctx.dir === "req" && (sub === "echo" || sub === "word")) {
        const owner = lc(segs[2]);
        if (segs.length !== 5 || !PUB_RE.test(owner) || lc(claim.pub) !== owner) {
          return { ok: false, reason: "bad-home-author" };
        }
        const k = byTrust.get(ctx.trust);
        if (!k) return true;
        if (sub === "echo") {
          const who = lc(segs[4]);
          if (!PUB_RE.test(who) || !claim.hash) return { ok: false, reason: "bad-echo-claim" };
          if (isEchoMuted(k, ctx.peerPub)) return { ok: false, reason: "echo-muted" };
          const bondedTarget = st(k).edges.has(who) || who === k.id.pubHex;
          if (!st(k).echoes.has(who) && !takeEchoQuota(k, ctx.peerPub, bondedTarget)) {
            return { ok: false, reason: "echo-quota" };
          }
          const body = await k.blobs.getJSON(claim.hash).catch(() => null);
          if (body !== undefined) {
            const res = await R().verifyProof(body, { getBlob: (h) => k.blobs.get(h), now: nowMs() });
            if (!res.ok || res.who !== who) {
              mutePeerEcho(k, ctx.peerPub);
              return { ok: false, reason: "invalid-echo-proof" };
            }
          }
        } else if (sub === "word") {
          const rh = lc(segs[4]);
          if (!HASH_RE.test(rh) || !claim.hash) return { ok: false, reason: "bad-word-claim" };
          const body = await k.blobs.getJSON(claim.hash).catch(() => null);
          if (body !== undefined && (!body || body.v !== 1 || lc(body.rule) !== rh)) {
            return { ok: false, reason: "invalid-word-body" };
          }
        }
      }
      return true;
    });
  }

  // ---- own signed-word rule cache & app line pre-sign guard ---------------------------------
  async function syncOwnWordRules(k) {
    const s = st(k), me = k.id.pubHex, shippedHash = await getShippedHash();
    const prefix = me + ":", unresolved = [];
    const checkHash = async (rh, pathHint) => {
      if (rh === shippedHash) return;
      if (s.ownWordRules.has(rh)) return;
      const res = await resolveRuleBody(k, { path: pathHint || [], hash: rh });
      if (res && res.body) s.ownWordRules.set(rh, res.body);
      else unresolved.push(rh);
    };
    for (const [key, w] of s.words) {
      if (!key.startsWith(prefix)) continue;
      await checkHash(key.slice(prefix.length), (w.body && w.body.path) || []);
    }
    const ledgerClaims = [];
    await k.ledger.each([...keyHome(k), "word"], (c) => {
      if (lc(c.pub) !== me || !c.hash) return;
      const segs = String(c.path || "").split("\n");
      if (segs.length === 5 && HASH_RE.test(lc(segs[4]))) ledgerClaims.push({ rh: lc(segs[4]), hash: c.hash });
    });
    for (const item of ledgerClaims) {
      const body = await k.blobs.getJSON(item.hash).catch(() => null);
      await checkHash(item.rh, (body && body.path) || []);
    }
    return unresolved;
  }
  async function loadAppRealmHist(k, realm) {
    const s = st(k);
    let list = s.appHist.get(realm);
    if (!list) {
      list = [];
      const local = await k.local.get(["bond", "appHist", realm]).catch(() => null);
      if (Array.isArray(local)) for (const ln of local) if (ln && ln.lane && ln.seq) list.push(ln);
      const rh = U().hex(await U().sha256(U().utf8(realm))).slice(0, 32);
      const synced = await k.db.resolveJSON(appHistPath(k, rh)).catch(() => null);
      if (Array.isArray(synced)) {
        for (const ln of synced) {
          if (ln && ln.lane && ln.seq && !list.some((x) => x.lane === ln.lane && x.seq === ln.seq)) list.push(ln);
        }
      }
      if (list.length > APP_HIST_MAX) list = list.slice(-APP_HIST_MAX);
      s.appHist.set(realm, list);
    }
    return list;
  }
  async function saveAppRealmHist(k, realm, line) {
    const list = await loadAppRealmHist(k, realm);
    if (!list.some((x) => x.lane === line.lane && x.seq === line.seq)) list.push(line);
    if (list.length > APP_HIST_MAX) list.splice(0, list.length - APP_HIST_MAX);
    await k.local.set(["bond", "appHist", realm], list).catch(() => {});
    const rh = U().hex(await U().sha256(U().utf8(realm))).slice(0, 32);
    writePath(k, appHistPath(k, rh), () => list.slice(-APP_HIST_MAX), "bond-app-hist").catch(() => {});
  }
  async function verifyDraftAgainstOwnWords(k, realm, draft) {
    const unresolved = await syncOwnWordRules(k);
    if (unresolved.length) return `Refused: signed rule body not yet available (${unresolved[0].slice(0, 12)})`;
    const s = st(k);
    if (!s.ownWordRules.size) return null;
    let hist = null;
    for (const ruleBody of s.ownWordRules.values()) {
      if (!ruleBody || !Array.isArray(ruleBody.checks)) continue;
      for (let i = 0; i < ruleBody.checks.length; i++) {
        const chk = ruleBody.checks[i];
        const isOne = chk.op === "range" || chk.op === "oneof" || chk.op === "near";
        if (isOne) {
          const ev = R().evalCheck(ruleBody, i, [draft]);
          if (ev.violated) return `Refused: breaks signed rule ${ruleBody.name || "rule"} (${ev.kind})`;
        } else {
          if (!hist) hist = await loadAppRealmHist(k, realm);
          for (const prev of hist) {
            const ev = R().evalCheck(ruleBody, i, [prev, draft]);
            if (ev.violated) return `Refused: breaks signed rule ${ruleBody.name || "rule"} (${ev.kind})`;
          }
        }
      }
    }
    return null;
  }

  async function ledgerHasOwnLaneSeq(k, realm, lane, minSeq) {
    if (!k || !k.ledger || !k.blobs || !lane) return false;
    const me = lc(k.id.pubHex);
    const check = async (prefix) => {
      let hit = false;
      await k.ledger.each(prefix, async (c) => {
        if (hit || !c.hash || lc(c.pub) !== me) return;
        const d = await k.blobs.getJSON(c.hash).catch(() => null);
        const list = Array.isArray(d) ? d : (d && d.lane ? [d] : []);
        for (const ln of list) {
          if (ln && lc(ln.by) === me && ln.realm === realm && ln.lane === lane && (ln.seq | 0) >= minSeq) { hit = true; return; }
        }
      }).catch(() => {});
      return hit;
    };
    if (realm === "pact") {
      // Check synced pact lines under any .round/.l or bond ownLine cache
      const cur = k.local ? await k.local.get(["bond", "ownLine", realm]).catch(() => null) : null;
      if (cur && cur.lane === lane && (cur.seq | 0) >= minSeq) return true;
      return check("");
    }
    return check(bondRoot(k));
  }

  // ---- kernel line signer (single-body-per-seq, persist before send, pre-sign rule guard) ---
  function signOwnLine(k, realm, body, persistFn) {
    const s = st(k), prev = s.signQ.get(realm) || Promise.resolve();
    const run = prev.then(async () => {
      let lane = ensureLane(k);
      let seq = (s.seq.get(seqKey(lane, realm)) || 0) + 1;
      if (await ledgerHasOwnLaneSeq(k, realm, lane, seq)) {
        lane = rotateLane(k);
        seq = 1;
      }
      const draft = { v: 1, by: k.id.pubHex, realm, lane, seq, body: wireBody(body) };
      if (realm.startsWith("app/")) {
        const why = await verifyDraftAgainstOwnWords(k, realm, draft);
        if (why) return { ok: false, why };
      }
      const sig = U().hex(await k.id.sign(R().linePayload(draft)));
      const line = Object.assign(draft, { sig });
      s.seq.set(seqKey(lane, realm), seq);
      if (persistFn) await persistFn(line);
      else {
        await k.local.set(["bond", "ownLine", realm], line);
        if (realm.startsWith("app/")) await saveAppRealmHist(k, realm, line);
      }
      return line;
    });
    s.signQ.set(realm, run.catch(() => {}));
    return run;
  }
  function recordHistory(edge, line) {
    if (!edge.hist) edge.hist = {};
    let arr = edge.hist[line.lane];
    if (!arr) { arr = []; edge.hist[line.lane] = arr; }
    if (!arr.some((x) => x.seq === line.seq)) {
      arr.push(line);
      if (arr.length > LANE_HIST_MAX) arr.splice(0, arr.length - LANE_HIST_MAX);
    }
  }
  function signBondLine(k, edge, mutateFn) {
    // Coalesce concurrent queued mutations on the same bond into a single Ed25519 signature.
    const s = st(k), me = k.id.pubHex, realm = "bond/" + edge.genesis.edge;
    return new Promise((resolve, reject) => {
      let q = s.bondBatch.get(realm);
      if (!q) { q = []; s.bondBatch.set(realm, q); }
      q.push({ edge, mutateFn, resolve, reject });
      if (q.length > 1) return; // piggyback on the active batch runner

      const prev = s.signQ.get(realm) || Promise.resolve();
      const runner = prev.then(async () => {
        while (true) {
          const batch = s.bondBatch.get(realm);
          if (!batch || !batch.length) { s.bondBatch.delete(realm); return; }
          const items = batch.splice(0, batch.length);
          const ed = items[0].edge;
          if (s.closed || ed.faded || ed.moved) {
            for (const it of items) it.reject(new Error("Bond closed"));
            continue;
          }
          const lane = ensureLane(k);
          const baseN = ed.base ? ed.base.n : 0, cut = (ed.base && ed.base.cut) || {};
          let myLane = ed.lanes[lane], born = s.laneBorn.get(ed.genesis.edge);
          if (born != null && born < baseN && !(lane in cut) && !myLane) {
            s.lane = randHex(12);
            s.laneBorn.set(ed.genesis.edge, baseN); born = baseN; myLane = null;
          }
          const activeLane = s.lane;
          if (born == null) { born = baseN; s.laneBorn.set(ed.genesis.edge, born); }
          const startBody = myLane ? myLane.body : { out: 0, locks: [], born };
          let curBody = startBody;
          const applied = [];
          const defer = [];
          for (const it of items) {
            let next;
            try { next = it.mutateFn(curBody, ed, activeLane); }
            catch (err) { it.reject(err); continue; }
            if (!next) { it.resolve(null); continue; }
            if (Array.isArray(next.locks) && next.locks.length > LOCKS_MAX) {
              if (applied.length) { defer.push(it); continue; }
              it.reject(new Error("Bond lock slots full"));
              continue;
            }
            curBody = next;
            applied.push(it);
          }
          if (defer.length) batch.unshift(...defer);
          if (!applied.length) continue;

          if (curBody.born == null) curBody.born = myLane ? (myLane.body.born | 0) : born;
          if (curBody.done && !curBody.done.length) delete curBody.done;
          if (curBody.drop && !curBody.drop.length) delete curBody.drop;
          if (!bondBodyOk(curBody)) {
            for (const it of applied) it.reject(new Error("Bad bond body"));
            continue;
          }
          const prevOut = myLane ? BigInt(myLane.body.out) : 0n;
          const deltaOut = BigInt(curBody.out) - prevOut;
          const seq = (s.seq.get(seqKey(activeLane, realm)) || 0) + 1;
          const draft = { v: 1, by: me, realm, lane: activeLane, seq, body: wireBody(curBody) };
          let line;
          try {
            const sig = U().hex(await k.id.sign(R().linePayload(draft)));
            line = Object.assign(draft, { sig });
            s.seq.set(seqKey(activeLane, realm), seq);
            const now = nowMs();
            const rolled = rollPaceDay(ed, me, now);
            if (deltaOut > 0n) addPaceDelta(ed, true, deltaOut, now);
            ed.lanes[activeLane] = line;
            recordHistory(ed, line);
            await saveLane(k, ed, line); // persist signed claim before sending
            if (rolled) await saveEdge(k, ed);
            scheduleExpiry(k);
          } catch (err) {
            for (const it of applied) it.reject(err);
            continue;
          }
          for (const it of applied) it.resolve(line);
        }
      });
      s.signQ.set(realm, runner.catch(() => {}));
    });
  }

  // ---- ingesting lines & strict balance/pace verification (exact invariants) ----------------
  async function ingestLine(k, edge, line, fromPeer, fromSync) {
    if (!edge || edge.faded || edge.moved) return { ok: false, why: "Bond closed" };
    if (!R().lineShapeOk(line) || line.realm !== "bond/" + edge.genesis.edge) return { ok: false, why: "bad line" };
    if (line.by !== edge.genesis.a && line.by !== edge.genesis.b) return { ok: false, why: "wrong signer" };
    if (!bondBodyOk(line.body)) return { ok: false, why: "bad bond body" };
    if (!(await verifyFast(line.by, R().linePayload(line), line.sig))) return { ok: false, why: "bad signature" };

    const cur = edge.lanes[line.lane];
    const hist = (edge.hist && edge.hist[line.lane]) || (cur ? [cur] : []);
    for (const prev of hist) {
      if (prev.seq === line.seq && U().canon(prev.body) !== U().canon(line.body)) {
        const p = await proveShippedViolation(k, prev, line, 0);
        if (p) await applyVerifiedProof(k, p.proof, p.res, fromPeer ? lc(fromPeer.pub) : "");
        return { ok: false, why: "split detected", echo: p ? p.res.id : "" };
      }
      if ((line.seq > prev.seq && BigInt(line.body.out) < BigInt(prev.body.out))
        || (line.seq < prev.seq && BigInt(line.body.out) > BigInt(prev.body.out))) {
        const p = await proveShippedViolation(k, prev, line, 1);
        if (p) await applyVerifiedProof(k, p.proof, p.res, fromPeer ? lc(fromPeer.pub) : "");
        return { ok: false, why: "rewind detected", echo: p ? p.res.id : "" };
      }
    }
    if (cur && line.seq <= cur.seq) return { ok: true, dup: true };

    // Permanent O(1) folded-lane replay bound anchored to co-signed base.n (cannot be evicted by >200 lanes).
    const cut = (edge.base && edge.base.cut) || {};
    const baseN = edge.base ? (edge.base.n | 0) : 0;
    const laneBorn = line.body.born != null ? (line.body.born | 0) : 0;
    if (!(line.lane in cut)) {
      if (baseN >= 2 && laneBorn < baseN - 1) return { ok: false, why: "stale lane" };
      if (Array.isArray(edge.folded) && edge.folded.includes(line.lane)) return { ok: false, why: "stale lane" };
    }

    const me = k.id.pubHex;
    if (line.by !== me) {
      const s = st(k), now = nowMs(), paid = [];
      const prevOut = cur ? BigInt(cur.body.out) : 0n;
      const deltaOut = BigInt(line.body.out) - prevOut;
      if (deltaOut < 0n) return { ok: false, why: "rewind" };

      let requiredPay = 0n;
      const prevDone = new Set((cur && cur.body.done) || []), alreadySettled = laneSets(edge, line.by).settled, held = activeLocksOf(edge, line.by);
      for (const h of new Set(line.body.done || [])) {
        if (prevDone.has(h) || alreadySettled.has(h)) continue;
        const lk = held.find((x) => x.h === h);
        if (lk) { requiredPay += lk.amt; paid.push({ h, amt: Number(lk.amt) }); }
        else {
          // Cross-lane settlement arriving before the originating lock lane: reconcile against known invoice/relay!
          const inv = s.invoices.get(h), rl = s.activeRelays.get(h);
          const knownAmt = (inv && inv.fromPub === line.by) ? BigInt(inv.amt) : (rl && rl.prevPub === line.by ? BigInt(rl.inAmt) : 0n);
          if (knownAmt > 0n && deltaOut >= requiredPay + knownAmt) { requiredPay += knownAmt; paid.push({ h, amt: Number(knownAmt) }); }
        }
      }
      const prevDrop = new Set((cur && cur.body.drop) || []);
      for (const h of (line.body.drop || [])) {
        if (prevDrop.has(h)) continue;
        const oldLk = activeLocksOf(edge, line.by).find((x) => x.h === h && x.lane !== line.lane);
        if (oldLk && now < localExpOf(edge, oldLk) && !s.cancelled.has(h) && isReliedOn(s, h, line.by)) {
          return { ok: false, why: "premature drop" };
        }
      }
      const nextLockMap = new Map(line.body.locks.map((x) => [x.h, x]));
      for (const prevLk of (cur ? cur.body.locks : [])) {
        if (nextLockMap.has(prevLk.h) || paid.some((x) => x.h === prevLk.h)) continue;
        // Never allow unpaid removal of ANY unexpired incoming lock I have relied on (relay, invoice, pledge)
        // unless I myself released it via s.cancelled.
        if (now < localExpOf(edge, prevLk) && !s.cancelled.has(prevLk.h) && isReliedOn(s, prevLk.h, line.by)) {
          return { ok: false, why: "unpaid lock removal" };
        }
      }
      if (deltaOut < requiredPay) return { ok: false, why: "unpaid lock removal" };

      const otherHashes = new Set(activeLocksOf(edge, line.by).filter((x) => x.lane !== line.lane).map((x) => x.h));
      for (const lk of line.body.locks) if (otherHashes.has(lk.h)) return { ok: false, why: "duplicate lock" };

      const rolled = rollPaceDay(edge, me, now);
      const before = computeEdge(edge, me, now), prevExposure = -before.net + before.locksIn;
      const saved = edge.lanes[line.lane];
      edge.lanes[line.lane] = line;
      if (deltaOut > 0n) addPaceDelta(edge, false, deltaOut, now);
      const after = computeEdge(edge, me, now), nextExposure = -after.net + after.locksIn;
      // Live peer lines MUST obey pause, limitIn, and dailyPace (and are blocked while excess > 0).
      // Own-device synced lanes (fromSync === true, already accepted & signed under key/<me>/bond/lane/**)
      // are NEVER thrown away on rejoin so all devices of this person converge to identical books.
      if (!fromSync && nextExposure - prevExposure > 0n) {
        const revert = (why) => {
          if (deltaOut > 0n) subPaceDelta(edge, false, deltaOut, now);
          if (saved) edge.lanes[line.lane] = saved; else delete edge.lanes[line.lane];
          return { ok: false, why };
        };
        if (edge.paused) return revert("Bond paused");
        if (nextExposure > after.limitIn) return revert("Not enough room");
        if (after.inUsed > after.dailyPace) return revert("Daily pace reached");
      }
      if (edge.localExp) {
        for (const p of paid) delete edge.localExp[p.h];
        for (const h of (line.body.drop || [])) delete edge.localExp[h];
      }
      recordHistory(edge, line);
      if (!fromSync) await saveLane(k, edge, line);
      else await k.local.set(["bond", "hot", edge.genesis.edge, line.lane], line).catch(() => {});
      if (rolled && !fromSync) await saveEdge(k, edge);
      scheduleExpiry(k);
      await onIncomingSettled(k, line.by, paid);
      emitBond(k, { t: "state", pub: line.by });
      return { ok: true, line };
    }

    const now = nowMs();
    const prevOut = cur ? BigInt(cur.body.out) : 0n;
    const deltaOut = BigInt(line.body.out) - prevOut;
    const rolled = rollPaceDay(edge, me, now);
    if (deltaOut > 0n) addPaceDelta(edge, true, deltaOut, now);
    edge.lanes[line.lane] = line;
    recordHistory(edge, line);
    if (!fromSync) await saveLane(k, edge, line);
    if (rolled && !fromSync) await saveEdge(k, edge);
    scheduleExpiry(k);
    emitBond(k, { t: "state", pub: edge.genesis.a === me ? edge.genesis.b : edge.genesis.a });
    return { ok: true, line };
  }

  async function onIncomingSettled(k, by, paid) {
    const s = st(k);
    if (s.closed) return;
    for (const item of paid) {
      if (s.closed) return;
      const inv = s.invoices.get(item.h);
      if (inv && inv.fromPub === by) {
        if (inv.loop) {
          s.invoices.delete(item.h);
          await saveRelays(k);
          if (typeof inv.onSettled === "function") inv.onSettled();
        } else {
          // Record flow to hotHist BEFORE deleting the invoice from relays so a crash between them
          // always recovers on reboot instead of losing the payment record!
          const fid = inv.flowId || item.h.slice(0, 16);
          await recordFlow(k, {
            id: fid, ts: nowMs(), pub: by, dir: "in", amt: inv.amt, fee: 0,
            hops: inv.hops || 1, route: [{ pub: by, fee: 0 }], state: "done",
          });
          if (s.closed) return;
          recordGain(k, { id: fid, ts: nowMs(), pub: by, amt: inv.amt, kind: "in" });
          s.invoices.delete(item.h);
          await saveRelays(k);
        }
      }
      const rl = s.activeRelays.get(item.h);
      if (rl && rl.prevPub === by) {
        rl.inSettled = true;
        if (rl.pre && !rl.outSettled && !rl.outSettling) {
          const nextEdge = s.edges.get(rl.nextPub);
          if (nextEdge && !nextEdge.faded && !nextEdge.moved) {
            rl.outSettling = true;
            await settleOutgoingLock(k, nextEdge, item.h, BigInt(rl.outAmt));
            rl.outSettled = true;
            rl.outSettling = false;
          }
        }
        if (rl.outSettled) {
          const tNow = nowMs();
          recordPeerHold(k, rl.prevPub, rl.outAmt, "ok", tNow - (rl.startedAt || tNow), rl.outTtl || lockBaseMs(k), tNow);
          if (rl.fee > 0) recordGain(k, { id: "fee:" + item.h.slice(0, 16), ts: tNow, pub: rl.prevPub, amt: rl.fee, kind: "fee" });
          s.activeRelays.delete(item.h);
        }
        await saveRelays(k);
      }
    }
    if (paid.length) {}
  }

  // ---- peer reachability (multi-connection aware via p2p.peersFor), direct-person check -----
  function livePeers(k, pub) {
    const p = lc(pub);
    if (!k.p2p) return [];
    if (typeof k.p2p.peersFor === "function") {
      const list = k.p2p.peersFor(p);
      if (Array.isArray(list) && list.length) return list.filter((x) => x && x.authed && typeof x.send === "function");
    }
    const one = k.p2p.byPub && k.p2p.byPub.get(p);
    return one && one.authed && typeof one.send === "function" ? [one] : [];
  }
  function livePeer(k, pub) {
    const list = livePeers(k, pub);
    return list.length ? list[0] : null;
  }
  function sendToPeer(k, pub, frame, preferPeer) {
    if (preferPeer && preferPeer.authed && typeof preferPeer.send === "function") {
      try { if (preferPeer.send(frame) !== false) return true; } catch {}
    }
    return broadcastToPeer(k, pub, frame, preferPeer);
  }
  function broadcastToPeer(k, pub, frame, skipPeer) {
    let sent = false;
    for (const p of livePeers(k, pub)) {
      if (p === skipPeer) continue;
      try { if (p.send(frame) !== false) sent = true; } catch {}
    }
    return sent;
  }
  async function reachBonded(k, edge, ms) {
    const pub = edge.genesis.a === k.id.pubHex ? edge.genesis.b : edge.genesis.a;
    const live = livePeer(k, pub);
    if (live) return live;
    if (typeof k.reach === "function") {
      try {
        const p = await k.reach(pub, edge.tid || undefined, ms);
        if (p && p.authed && typeof p.send === "function") return p;
      } catch {}
    }
    return null;
  }
  async function isDirectPerson(k, pub) {
    const p = lc(pub);
    if (!PUB_RE.test(p) || p === k.id.pubHex || !k.trust) return false;
    const info = await k.trust.peerInfo(p).catch(() => null);
    if (!info || info.via || !info.path) return false;
    const tags = await k.trust.tagsOf(p).catch(() => []);
    const follow = new Set((L().FOLLOW_TAGS || ["follow", "hub"]).map(String));
    const isThread = L().isThreadTag || ((t) => String(t).startsWith("p:"));
    return tags.some((t) => t && !isThread(t) && !NON_PERSON.has(t) && !follow.has(t));
  }
  async function newEdgeRecord(k, gen, peerPub, tid) {
    const s = st(k), today = utcDay(), cleanTid = str(tid || "", 120);
    const edge = {
      genesis: gen, tid: cleanTid, name: cleanTid ? cleanTid.split("@")[0] : peerPub.slice(0, 8),
      base: { v: 1, edge: gen.edge, n: 0, day: -1, net: 0, cut: {} },
      lanes: {}, hist: {}, myCap: DEFAULT_CAP_N, theirCap: DEFAULT_CAP_N,
      myPace: null, theirPace: null, paused: false, faded: false, moved: false,
      movedTo: "", movedAt: 0, movedFromDay: null, echo: "",
      gridDay: today, gridBits: "0".repeat(RIPE), paceDay: today, dayStartNetMe: 0, folded: [],
    };
    s.edges.set(peerPub, edge);
    s.byEdgeId.set(gen.edge, peerPub);
    await saveEdge(k, edge);
    if (k.trust) k.trust.invalidateTagIndex();
    return edge;
  }
  async function sendSync(k, peer, edge) {
    if (!peer || !peer.authed || !edge || edge.moved) return;
    const word = await getOwnShippedWord(k);
    const allLanes = Object.values(edge.lanes || {}).sort((a, b) => String(a.lane).localeCompare(String(b.lane)));
    const total = allLanes.length;
    const pages = Math.max(1, Math.ceil(total / LANE_PAGE_SIZE));
    const syncId = randHex(4);
    try {
      peer.send({
        t: "bond.hi", edge: edge.genesis.edge, tid: k.id.traceid,
        cap: Number(edge.myCap == null ? DEFAULT_CAP_N : edge.myCap),
        pace: edge.myPace == null ? null : Number(edge.myPace),
        base: edge.base && edge.base.n > 0 ? edge.base : null,
        lanes: allLanes.slice(0, LANE_PAGE_SIZE),
        lanesTotal: total, lanesPage: 0, lanesPages: pages, syncId,
        word: word || undefined,
      });
      for (let p = 1; p < pages; p++) {
        peer.send({
          t: "bond.lanes", edge: edge.genesis.edge, syncId,
          page: p, pages, total,
          lanes: allLanes.slice(p * LANE_PAGE_SIZE, (p + 1) * LANE_PAGE_SIZE),
        });
      }
    } catch {}
  }
  const isMovePendingWith = (s, pub) => !!(
    s.renewMovePending.has(pub) || s.renewMoving.has(pub)
    || (s.renewOut && Array.isArray(s.renewOut.asked) && s.renewOut.asked.includes(pub) && !(s.renewOut.confirmed || []).includes(pub))
  );
  async function tryOpenWith(k, peer) {
    if (!peer || !peer.authed || !peer.pub) return;
    const pub = lc(peer.pub), me = k.id.pubHex, s = st(k);
    if (!PUB_RE.test(pub) || pub === me || s.edges.has(pub) || s.echoes.has(pub) || isMovePendingWith(s, pub)) return;
    const myWord = await getOwnShippedWord(k);
    if (!myWord || !(await isDirectPerson(k, pub))) return;
    if (me < pub) {
      let pend = s.openPending.get(pub);
      const today = utcDay();
      if (!pend || !dayOk(pend.gen.day)) {
        const gen = { v: 1, edge: await edgeId(me, pub), a: me, b: pub, day: today, ts: nowMs() };
        pend = { gen, sigA: U().hex(await k.id.sign(genesisPayload(gen))), ts: nowMs() };
        s.openPending.set(pub, pend);
      }
      try { peer.send({ t: "bond.open.propose", gen: pend.gen, sigA: pend.sigA, tid: k.id.traceid, word: myWord }); } catch {}
    } else {
      try { peer.send({ t: "bond.open.hello", tid: k.id.traceid, word: myWord }); } catch {}
    }
  }
  async function tryOpenOnline(k) {
    if (!k.p2p || !k.p2p.byPub) return;
    for (const peer of k.p2p.byPub.values()) if (peer && peer.authed) await tryOpenWith(k, peer);
  }

  function buildBaseProposal(edge, day) {
    const gen = edge.genesis, prev = edge.base || { n: 0, day: -1, net: 0, cut: {} }, prevCut = prev.cut || {};
    let netA = BigInt(prev.net || 0);
    const activeSet = new Set(), latestBy = new Map();
    for (const L of Object.values(edge.lanes || {})) {
      if (!L || !L.body) continue;
      const d = BigInt(L.body.out) - BigInt(prevCut[L.lane] || 0);
      if (d > 0n) netA += (L.by === gen.a ? d : -d);
      const born = L.body.born | 0;
      if (born >= (prev.n | 0)) activeSet.add(L.lane);
      const cur = latestBy.get(L.by), curBorn = cur ? (cur.body.born | 0) : -1;
      if (!cur || born > curBorn || (born === curBorn && (L.seq > cur.seq || (L.seq === cur.seq && L.lane > cur.lane)))) latestBy.set(L.by, L);
      if (L.body.locks && L.body.locks.length) activeSet.add(L.lane);
    }
    for (const L of latestBy.values()) activeSet.add(L.lane);
    for (const lk of activeLocksOf(edge, gen.a)) activeSet.add(lk.lane);
    for (const lk of activeLocksOf(edge, gen.b)) activeSet.add(lk.lane);
    const cut = {};
    for (const lane of [...activeSet].sort()) if (edge.lanes[lane]) cut[lane] = Number(edge.lanes[lane].body.out);
    return { v: 1, edge: gen.edge, n: (prev.n | 0) + 1, day, net: Number(netA), cut };
  }
  async function applySignedBase(k, edge, signedBase) {
    const s = st(k), prevN = edge.base ? (edge.base.n | 0) : 0;
    if (signedBase.n <= prevN) return false;
    const prevCut = (edge.base && edge.base.cut) || {};
    const theirCap = BigInt(edge.theirCap == null ? DEFAULT_CAP_N : edge.theirCap);
    const growth = maxBig(0n, minBig(lineLimitMicro(signedBase.n), theirCap) - minBig(lineLimitMicro(prevN), theirCap));
    // Apply base + clear pending retry + prune retired lanes atomically in memory BEFORE any await so concurrent
    // computeEdge/view calls never observe a half-folded state or a stale retry timer.
    edge.base = signedBase;
    const pend = s.basePending.get(edge.genesis.edge);
    if (pend) { clearTimeout(pend.timer); s.basePending.delete(edge.genesis.edge); }
    const keep = new Set(Object.keys(signedBase.cut || {}));
    if (!Array.isArray(edge.folded)) edge.folded = [];
    const dropped = [];
    for (const lane of Object.keys(edge.lanes || {})) {
      if (keep.has(lane) || !(lane in prevCut)) continue;
      delete edge.lanes[lane];
      if (edge.hist) delete edge.hist[lane];
      if (!edge.folded.includes(lane)) edge.folded.push(lane);
      dropped.push(lane);
    }
    if (edge.folded.length > 200) edge.folded = edge.folded.slice(-200);
    markGrid(edge, signedBase.day);
    rollPaceDay(edge, k.id.pubHex);
    for (const lane of dropped) await dropLaneClaim(k, edge.genesis.edge, lane);
    await saveEdge(k, edge);
    const pub = edge.genesis.a === k.id.pubHex ? edge.genesis.b : edge.genesis.a;
    ensureTodayStats(k);
    if (signedBase.day === utcDay()) {
      s.ownTodayStats.growth += Number(growth);
      snapshotSeriesDay(k, utcDay());
      scheduleHistoryFlush(k);
    }
    if (growth > 0n) recordGain(k, { id: "day:" + edge.genesis.edge + ":" + signedBase.n, ts: nowMs(), pub, amt: Number(growth), kind: "day" });
    emitBond(k, { t: "day", pub, n: signedBase.n });
    return true;
  }
  async function maybeProposeBase(k, edge, peer) {
    const s = st(k);
    if (edge.faded || edge.moved) return;
    const today = utcDay();
    if (edge.base && edge.base.day >= today) return;
    if (k.id.pubHex !== edge.genesis.a) {
      if (peer && peer.authed) try { peer.send({ t: "bond.base.nudge", edge: edge.genesis.edge }); } catch {}
      return;
    }
    const p = peer || livePeer(k, edge.genesis.b);
    if (!p || !p.authed) return;
    const prop = buildBaseProposal(edge, today);
    const sigA = U().hex(await k.id.sign(basePayload(prop)));
    if (s.closed || edge.faded || edge.moved || (edge.base && edge.base.day >= prop.day)) return;
    const prev = s.basePending.get(edge.genesis.edge);
    if (prev) clearTimeout(prev.timer);
    const tries = prev ? prev.tries + 1 : 1;
    const timer = tries < 6 ? unref(setTimeout(() => {
      if (!s.closed && (!edge.base || edge.base.day < prop.day)) maybeProposeBase(k, edge).catch(() => {});
    }, BASE_RETRY_MS)) : 0;
    s.basePending.set(edge.genesis.edge, { prop, sigA, tries, timer });
    try { p.send({ t: "bond.base.propose", edge: edge.genesis.edge, base: prop, sigA }); } catch {}
  }

  /*
   * HTLC Relay State Table (A --inExp--> B --outExp--> C, where inExp = outExp + lockStepMs):
   * +-----------+-------------------+--------------------------------------------------------------+----------------------------+
   * | State     | Condition         | Allowed transitions                                          | Exposure                   |
   * +-----------+-------------------+--------------------------------------------------------------+----------------------------+
   * | LOCKED    | pre==="",         | - A drop before inExp: REFUSED (isReliedOn)                  | 0 for all parties          |
   * |           | !inSettled,       | - C fail or now>=outExp: undo B->C, cancelled[h], fail -> A  |                            |
   * |           | !outSettled       | - Valid pre from C: persist pre FIRST -> PRE_KNOWN           |                            |
   * +-----------+-------------------+--------------------------------------------------------------+----------------------------+
   * | PRE_KNOWN | pre!=="",         | - expireDue MUST NEVER undo B->C while pre is known!         | B: 0 (never pays before A) |
   * |           | !inSettled,       | - B forwards pre -> A (and re-sends on reconnect while A's   | C: holds B's un-undone     |
   * |           | !outSettled       |   lock is active, even past inExp).                          |    lock + pre (<=outAmt    |
   * |           |                   | - A settles A->B (any delay, even >outExp or after restart): |    only if A permanently   |
   * |           |                   |   B IMMEDIATELY settles B->C -> DONE.                        |    refuses to settle)      |
   * +-----------+-------------------+--------------------------------------------------------------+----------------------------+
   * | DONE      | inSettled &&      | - B records fee gain and removes activeRelays[h].            | 0 for all parties          |
   * |           | outSettled        |                                                              |                            |
   * +-----------+-------------------+--------------------------------------------------------------+----------------------------+
   */
  // ---- lock settlement, cancellation, expiry & preimages ------------------------------------
  async function settleOutgoingLock(k, edge, h, amtBig) {
    const me = k.id.pubHex;
    const line = await signBondLine(k, edge, (cur, e, curLane) => {
      // Check the live batched body `cur` first so two batched settles/undos for the same hash
      // can never both match the pre-batch snapshot of `e.lanes[curLane]` and pay twice!
      if ((cur.done || []).includes(h) || (cur.drop || []).includes(h)) return null;
      const inCur = (cur.locks || []).find((x) => x.h === h);
      const hit = inCur
        ? { h: inCur.h, amt: BigInt(inCur.amt), exp: inCur.exp, k: inCur.k || "htlc", lane: curLane }
        : activeLocksOf(e, me).find((x) => x.h === h && x.lane !== curLane);
      if (!hit) return null;
      const pay = amtBig != null ? amtBig : hit.amt;
      const locks = (cur.locks || []).filter((x) => x.h !== h);
      const older = new Set(Object.values(e.lanes || {}).filter((x) => x && x.by === me && x.lane !== curLane).flatMap((x) => (x.body.locks || []).map((y) => y.h)));
      const past = (cur.done || []).filter((x) => x !== h), recent = new Set(past.slice(-DONE_KEEP));
      const done = past.filter((x) => older.has(x) || recent.has(x)).concat(h);
      const body = { out: Number(BigInt(cur.out) + pay), locks, born: cur.born, done };
      if (cur.drop && cur.drop.length) body.drop = cur.drop.slice();
      return body;
    });
    if (line) {
      broadcastToPeer(k, edge.genesis.a === me ? edge.genesis.b : edge.genesis.a, { t: "bond.line", edge: edge.genesis.edge, line });
    }
    return line;
  }
  async function undoOutgoingLock(k, edge, h) {
    const me = k.id.pubHex;
    const line = await signBondLine(k, edge, (cur, e, curLane) => {
      if ((cur.done || []).includes(h) || (cur.drop || []).includes(h)) return null;
      const inCur = (cur.locks || []).find((x) => x.h === h);
      const hit = inCur
        ? { h: inCur.h, amt: BigInt(inCur.amt), exp: inCur.exp, k: inCur.k || "htlc", lane: curLane }
        : activeLocksOf(e, me).find((x) => x.h === h && x.lane !== curLane);
      if (!hit) return null;
      const locks = (cur.locks || []).filter((x) => x.h !== h);
      const drop = (cur.drop || []).slice();
      if (hit.lane !== curLane && !drop.includes(h)) drop.push(h);
      const body = { out: cur.out, locks, born: cur.born };
      if (cur.done && cur.done.length) body.done = cur.done.slice();
      if (drop.length) body.drop = drop;
      return body;
    });
    if (line) {
      broadcastToPeer(k, edge.genesis.a === me ? edge.genesis.b : edge.genesis.a, { t: "bond.line", edge: edge.genesis.edge, line });
    }
    return line;
  }
  function scheduleExpiry(k) {
    const s = st(k);
    if (s.closed) return;
    if (s.expTimer) { clearTimeout(s.expTimer); s.expTimer = 0; }
    const now = nowMs();
    let soonest = Infinity;
    for (const edge of s.edges.values()) {
      if (edge.faded || edge.moved) continue;
      for (const lk of activeLocksOf(edge, k.id.pubHex)) {
        // Never schedule undo expiry for an outgoing lock whose preimage is already known or actively settling.
        const rl = s.activeRelays.get(lk.h);
        if (rl && rl.pre) continue;
        const ps = s.pendingSends.get(lk.h);
        if (ps && ps.settling) continue;
        if (lk.exp < soonest) soonest = lk.exp;
      }
    }
    for (const pl of s.pledges.values()) if (pl.state === "active" && pl.exp < soonest) soonest = pl.exp;
    if (!Number.isFinite(soonest)) return;
    s.expTimer = unref(setTimeout(() => { s.expTimer = 0; expireDue(k).catch(() => {}); }, Math.max(20, Math.min(soonest - now + 30, 2147483647))));
  }
  async function expireDue(k) {
    const s = st(k), now = nowMs();
    if (s.closed) return;
    for (const edge of s.edges.values()) {
      if (edge.faded || edge.moved) continue;
      for (const lk of activeLocksOf(edge, k.id.pubHex)) {
        if (lk.exp > now) continue;
        const rl = s.activeRelays.get(lk.h);
        if (rl && rl.pre) continue; // Value follows preimage: NEVER undo outgoing lock once preimage is known!
        const ps = s.pendingSends.get(lk.h);
        if (ps && ps.settling) continue;
        await undoOutgoingLock(k, edge, lk.h).catch(() => {});
        if (ps && !ps.settling) finishSend(k, lk.h, { ok: false, why: "Timed out" });
        const was = !ps && s.sending.get(lk.h);
        if (was) {
          s.sending.delete(lk.h);
          await saveRelays(k);
          await recordFlow(k, { id: was.id, ts: now, pub: was.to, dir: "out", amt: was.amt, fee: was.fee, hops: was.hops, route: was.route || [], state: "undone" });
        }
        if (rl && !rl.pre) {
          s.cancelled.set(lk.h, now);
          recordPeerHold(k, rl.prevPub, rl.outAmt, "timeout", now - (rl.startedAt || now), rl.outTtl || lockBaseMs(k), now);
          const prevEdge = s.edges.get(rl.prevPub);
          if (prevEdge) sendToPeer(k, rl.prevPub, { t: "bond.htlc.fail", edge: prevEdge.genesis.edge, h: lk.h, why: "Timed out" }, rl._prevPeer);
          s.activeRelays.delete(lk.h);
          await saveRelays(k);
        }
      }
      if (edge.localExp) {
        for (const [lh, exp] of Object.entries(edge.localExp)) if (exp <= now) delete edge.localExp[lh];
      }
    }
    let pledgeChanged = false;
    for (const pl of s.pledges.values()) if (pl.state === "active" && pl.exp <= now) { pl.state = "expired"; pledgeChanged = true; }
    if (pledgeChanged) await savePledges(k);
    let cancelPruned = false;
    for (const [h, ts] of s.cancelled) if (now - ts > 600000) { s.cancelled.delete(h); cancelPruned = true; }
    if (cancelPruned) saveRelays(k).catch(() => {});
    for (const [p, until] of s.relaySlow) if (now >= until) s.relaySlow.delete(p);
    for (const [p, rec] of s.holdStats) {
      const d = decayHoldStat(rec, now);
      if (d.okW + d.failW < 1e-4 && d.failN < 1e-3) s.holdStats.delete(p);
    }
    scheduleExpiry(k);
  }
  function finishSend(k, h, result) {
    const s = st(k), ps = s.pendingSends.get(h);
    if (!ps) return;
    s.pendingSends.delete(h);
    clearTimeout(ps.timer);
    if (s.sending.delete(h)) saveRelays(k).catch(() => {});
    if (!result.ok) {
      recordFlow(k, { id: ps.id, ts: nowMs(), pub: ps.to, dir: "out", amt: ps.amt, fee: ps.fee, hops: ps.hops, route: ps.route || [], state: "undone" }).catch(() => {});
    }
    ps.resolve(result);
  }
  async function handlePreimage(k, peer, h, preHex) {
    const s = st(k);
    if (!HASH_RE.test(h || "") || !/^[0-9a-f]{64}$/.test(preHex || "")) return;
    if (U().hex(await U().sha256(U().unhex(preHex))) !== h) return;

    const ps = s.pendingSends.get(h);
    if (ps) {
      if (ps.settling) return;
      ps.settling = true;
      const edge = s.edges.get(ps.nextPub);
      const paid = edge && !edge.faded && !edge.moved ? await settleOutgoingLock(k, edge, h, BigInt(ps.send)) : null;
      if (!paid) return finishSend(k, h, { ok: false, why: "Timed out" });
      await recordFlow(k, { id: ps.id, ts: nowMs(), pub: ps.to, dir: "out", amt: ps.amt, fee: ps.fee, hops: ps.hops, route: ps.route || [], state: "done" });
      finishSend(k, h, { ok: true, id: ps.id, ms: nowMs() - ps.t0, fee: ps.fee });
      return;
    }
    const rl = s.activeRelays.get(h);
    if (rl) {
      rl.pre = preHex;
      await saveRelays(k);
      const prevEdge = s.edges.get(rl.prevPub);
      if (prevEdge && !prevEdge.faded && !prevEdge.moved) {
        const frame = { t: "bond.htlc.preimage", edge: prevEdge.genesis.edge, h, pre: preHex };
        if (!sendToPeer(k, rl.prevPub, frame, rl._prevPeer)) {
          const prevPeer = await reachBonded(k, prevEdge, 2500);
          if (prevPeer) try { prevPeer.send(frame); } catch {}
        }
      }
      // Never pay downstream until upstream has settled our incoming lock (or if already settled, pay now).
      if (rl.inSettled && !rl.outSettled && !rl.outSettling) {
        const nextEdge = s.edges.get(rl.nextPub);
        if (nextEdge && !nextEdge.faded && !nextEdge.moved) {
          rl.outSettling = true;
          await settleOutgoingLock(k, nextEdge, h, BigInt(rl.outAmt));
          rl.outSettled = true;
          rl.outSettling = false;
          const tNow = nowMs();
          recordPeerHold(k, rl.prevPub, rl.outAmt, "ok", tNow - (rl.startedAt || tNow), rl.outTtl || lockBaseMs(k), tNow);
          if (rl.fee > 0) recordGain(k, { id: "fee:" + h.slice(0, 16), ts: tNow, pub: rl.prevPub, amt: rl.fee, kind: "fee" });
          s.activeRelays.delete(h);
          await saveRelays(k);
        }
      }
      return;
    }
    const fromPub = lc(peer.pub), edge = s.edges.get(fromPub);
    if (edge && !edge.faded && !edge.moved) {
      const lk = activeLocksOf(edge, k.id.pubHex).find((x) => x.h === h && x.k !== "pledge");
      const was = s.sending.get(h);
      if (lk && was) {
        const paid = await settleOutgoingLock(k, edge, h, lk.amt);
        if (paid) {
          await recordFlow(k, {
            id: was.id, ts: nowMs(), pub: was.to, dir: "out",
            amt: was.amt, fee: was.fee || 0, hops: was.hops || 1,
            route: was.route || [{ pub: fromPub, fee: 0 }], state: "done",
          });
          if (s.sending.delete(h)) await saveRelays(k);
        }
      }
    }
  }

  // ---- Trust-chosen signed landmark proofs (zero grinding, zero count-to-infinity, unforgeable depth)
  const lmStepCache = new Map();
  async function verifyLandmarkStep(signer, root, seq, exp, step, childPub, sig, br) {
    const s = lc(signer), r = lc(root), g = lc(sig);
    if (!PUB_RE.test(s) || !PUB_RE.test(r) || !SIG_RE.test(g)) return false;
    if (!Number.isInteger(step) || step < 1 || step > LM_MAX_DEPTH) return false;
    const mr = await merkleRootFromBranch(childPub, br);
    if (!mr) return false;
    const ck = `${s}:${r}:${seq}:${exp}:${step}:${mr}:${g}`;
    if (lmStepCache.has(ck)) return true;
    const ok = await verifyFast(s, landmarkStepPayload(r, seq, exp, step, mr), g);
    if (ok) {
      if (lmStepCache.size >= 4096) lmStepCache.clear();
      lmStepCache.set(ck, 1);
    }
    return ok;
  }
  async function verifyLandmarkProof(raw, holderPub, opts) {
    const c = obj(raw), o = opts || {}, holder = lc(holderPub);
    const root = lc(c.root), seq = Math.floor(Number(c.seq) || 0), exp = Number(c.exp) || 0;
    const now = o.now != null ? o.now : nowMs();
    if (!PUB_RE.test(root) || !PUB_RE.test(holder) || seq < 1) return null;
    if (exp <= now || exp > now + LM_TTL_MS + CLOCK_TOL_MS) return null;
    if (o.allow && !o.allow.has(root)) return null;
    if (o.echoes && (o.echoes.has(root) || o.echoes.has(holder))) return null;
    const steps = Array.isArray(c.steps) ? c.steps : null;
    if (!steps || steps.length > LM_MAX_DEPTH) return null;
    const depth = steps.length;
    if (depth === 0) {
      const sig = lc(c.sig || "");
      if (holder !== root || !SIG_RE.test(sig)) return null;
      if (!(await verifyFast(root, landmarkPayload(root, seq, exp), sig))) return null;
      return { root, seq, exp, sig, depth: 0, steps: [], anc: [await lmTag(root, root)], pubs: [root] };
    }
    if (holder === root) return null;
    const pubs = new Array(depth + 1), seenPub = new Set([root, holder]), cleanSteps = new Array(depth);
    pubs[0] = root;
    pubs[depth] = holder;
    for (let i = 0; i < depth; i++) {
      const stp = obj(steps[i]), sig = lc(stp.sig || ""), br = Array.isArray(stp.br) ? stp.br : null;
      if (!SIG_RE.test(sig) || !br || br.length > MERKLE_MAX_DEPTH) return null;
      if (i === 0) {
        if (stp.pub != null && lc(stp.pub) !== root) return null;
        cleanSteps[0] = { sig, br: br.slice() };
      } else {
        const sp = lc(stp.pub || "");
        if (!PUB_RE.test(sp) || seenPub.has(sp)) return null;
        if (o.echoes && o.echoes.has(sp)) return null;
        seenPub.add(sp);
        pubs[i] = sp;
        cleanSteps[i] = { pub: sp, sig, br: br.slice() };
      }
    }
    for (let i = 0; i < depth; i++) {
      if (!(await verifyLandmarkStep(pubs[i], root, seq, exp, i + 1, pubs[i + 1], cleanSteps[i].sig, cleanSteps[i].br))) return null;
    }
    const anc = new Array(depth + 1);
    for (let i = 0; i <= depth; i++) anc[i] = await lmTag(root, pubs[i]);
    return { root, seq, exp, sig: "", depth, steps: cleanSteps, anc, pubs };
  }
  async function getNeighborMerkle(k) {
    const s = st(k), pubs = [];
    for (const [pub, edge] of s.edges) if (!edge.faded && !edge.moved && !edge.paused) pubs.push(pub);
    pubs.sort();
    const key = pubs.join(",");
    if (s.lmMerkle && s.lmMerkle.key === key) return s.lmMerkle;
    s.lmMerkle = await buildNeighborMerkle(pubs);
    return s.lmMerkle;
  }
  async function ensureLmStepSig(k, lm, mr) {
    if (!mr || lm.depth >= LM_MAX_DEPTH) return "";
    if (lm._stepMr === mr && lm._stepSig) return lm._stepSig;
    const sig = U().hex(await k.id.sign(landmarkStepPayload(lm.root, lm.seq, lm.exp, lm.depth + 1, mr)));
    lm._stepMr = mr;
    lm._stepSig = sig;
    return sig;
  }
  async function buildPeerCoordPayload(k, peerPub, preMerkle) {
    const s = st(k), nm = preMerkle || await getNeighborMerkle(k), br = nm.branchOf(peerPub);
    const arr = [...s.myLandmarks.values()].slice(0, LM_MAX), out = [];
    for (const c of arr) {
      const steps = Array.isArray(c.steps) ? c.steps.slice(0, LM_MAX_DEPTH) : [];
      const item = steps.length
        ? { root: c.root, seq: c.seq | 0, exp: c.exp, steps }
        : { root: c.root, seq: c.seq | 0, exp: c.exp, sig: c.sig || "", steps: [] };
      if (br && c.depth < LM_MAX_DEPTH && c.parent !== peerPub) {
        const sig = await ensureLmStepSig(k, c, nm.root);
        if (sig) item.next = { sig, br };
      }
      out.push(item);
    }
    return out;
  }
  function trustedLandmarkSet(k) {
    const s = st(k), allow = new Set([k.id.pubHex]);
    for (const [pub, edge] of s.edges) if (!edge.faded && !edge.moved) allow.add(pub);
    // Use core/sense.js local trust flow when mounted to choose trusted distant landmarks.
    const Se = L() && L().Sense;
    if (Se && typeof Se._state === "function") {
      try {
        const ss = Se._state(k);
        if (ss && ss.flow && ss.idToPub) {
          const ranked = [];
          for (let i = 0; i < ss.flow.length; i++) {
            if (ss.flow[i] > 0 && ss.idToPub[i]) ranked.push([ss.flow[i], lc(ss.idToPub[i])]);
          }
          ranked.sort((a, b) => b[0] - a[0]);
          for (const [, p] of ranked.slice(0, LM_MAX * 2)) if (PUB_RE.test(p)) allow.add(p);
        }
      } catch {}
    }
    const extra = optsOf(k).landmarks;
    if (Array.isArray(extra)) for (const p of extra) if (PUB_RE.test(lc(p))) allow.add(lc(p));
    return allow;
  }
  async function initCoords(k) {
    const s = st(k), me = k.id.pubHex, now = nowMs();
    const cur = s.myLandmarks.get(me);
    if (!cur || cur.exp <= now + 60000) {
      s.lmSeq++;
      const exp = now + LM_TTL_MS;
      const sig = U().hex(await k.id.sign(landmarkPayload(me, s.lmSeq, exp)));
      const myT = await lmTag(me, me);
      s.myLandmarks.set(me, { root: me, seq: s.lmSeq, exp, sig, depth: 0, parent: "", steps: [], anc: [myT] });
    }
    return compactCoords(s.myLandmarks);
  }
  function scheduleCoordGossip(k) {
    const s = st(k);
    if (s.closed || s.coordTimer) return;
    s.coordTimer = unref(setTimeout(async () => {
      s.coordTimer = 0;
      if (s.closed || !s.myLandmarks.size) return;
      const nm = await getNeighborMerkle(k);
      if (s.closed) return;
      for (const [pub, edge] of s.edges) {
        if (edge.faded || edge.moved || edge.paused) continue;
        if (!livePeer(k, pub)) continue;
        const payload = await buildPeerCoordPayload(k, pub, nm);
        if (s.closed) return;
        if (payload.length) broadcastToPeer(k, pub, { t: "bond.coord", coords: payload });
      }
    }, 30));
  }
  function pruneMyLandmarks(k) {
    const s = st(k), now = nowMs();
    for (const [root, lm] of s.myLandmarks) {
      if (lm.exp <= now || (lm.parent && !livePeer(k, lm.parent))) s.myLandmarks.delete(root);
    }
    if (s.myLandmarks.size > LM_MAX) {
      const keep = selectDiverseLandmarks(s.myLandmarks, k.id.pubHex, LM_MAX);
      s.myLandmarks = new Map(keep.map((x) => [x.root, x]));
    }
  }
  async function recomputeCoords(k, forceGossip) {
    await initCoords(k);
    pruneMyLandmarks(k);
    if (forceGossip) scheduleCoordGossip(k);
    return false;
  }
  async function onCoordFrame(k, peer, msg) {
    const fromPub = lc(peer.pub), s = st(k), now = nowMs();
    if (!Array.isArray(msg.coords) || !msg.coords.length || msg.coords.length > LM_MAX) return;
    const allow = trustedLandmarkSet(k);
    const validPeer = [];
    let changed = false;
    for (const raw of msg.coords) {
      const vp = await verifyLandmarkProof(raw, fromPub, { allow, echoes: s.echoes, now });
      if (!vp) continue;
      validPeer.push({ root: vp.root, seq: vp.seq, exp: vp.exp, depth: vp.depth, anc: vp.anc });

      // Monotonic sequence + strictly-shorter-depth only: NEVER increments depth on root drop (0 count-to-infinity!).
      const candDepth = vp.depth + 1;
      if (vp.root === k.id.pubHex || candDepth > LM_MAX_DEPTH) continue;
      if (vp.pubs.includes(k.id.pubHex)) continue; // loop-free
      const cur = s.myLandmarks.get(vp.root);
      const accept = !cur || cur.exp <= now || vp.seq > cur.seq || (vp.seq === cur.seq && candDepth < cur.depth);
      if (!accept) continue;
      const nxt = obj(raw && raw.next);
      if (!(await verifyLandmarkStep(fromPub, vp.root, vp.seq, vp.exp, candDepth, k.id.pubHex, nxt.sig, nxt.br))) continue;
      const myT = await lmTag(vp.root, k.id.pubHex);
      const myStep = vp.depth === 0
        ? { sig: lc(nxt.sig), br: nxt.br.slice() }
        : { pub: fromPub, sig: lc(nxt.sig), br: nxt.br.slice() };
      s.myLandmarks.set(vp.root, {
        root: vp.root, seq: vp.seq, exp: vp.exp, sig: "", depth: candDepth, parent: fromPub,
        steps: [...vp.steps, myStep], anc: [...vp.anc, myT],
      });
      changed = true;
    }
    if (validPeer.length) s.peerCoords.set(fromPub, validPeer);
    pruneMyLandmarks(k);
    if (changed) scheduleCoordGossip(k);
  }
  function pickDirectedFanout(cands, s, toCoordOrTargets, opts) {
    const myCompact = compactCoords(s.myLandmarks);
    for (let i = 0; i < cands.length; i++) cands[i].coords = s.peerCoords.get(cands[i].pub) || null;
    return pickDirectedFanoutPure(cands, myCompact, toCoordOrTargets, opts);
  }

  // ---- short-lived signed receiver route hints (inward room search + salted meet tags) ------
  const hintPayload = (h) => U().utf8(HINT_DOMAIN + U().canon({ v: 1, to: lc(h.to), meet: lc(h.meet), exp: Number(h.exp) || 0, targets: h.targets }));
  async function hintOkPayload(id, hops, pub, coords) {
    const ch = U().hex(await U().sha256(U().utf8(U().canon(coords))));
    return U().utf8(HINT_OK_DOMAIN + U().canon({ id: lc(id), hops: hops | 0, pub: lc(pub), ch }));
  }
  const probeMeetTag = async (id, meet) => U().hex(await U().sha256(U().utf8(MEET_TAG_DOMAIN + id + "\n" + lc(meet))));
  async function verifyRouteHint(hint, expectedTo, now) {
    const h = obj(hint), t = now == null ? nowMs() : now, to = lc(expectedTo || h.to);
    if (h.v !== 1 || !PUB_RE.test(to) || lc(h.to) !== to || !/^[0-9a-f]{16}$/.test(lc(h.meet || ""))) return false;
    if (!SIG_RE.test(lc(h.sig || "")) || !Number.isFinite(Number(h.exp))) return false;
    if (h.exp <= t || h.exp > t + HINT_TTL_MS * 2 + CLOCK_TOL_MS) return false;
    if (!targetsShapeOk(h.targets)) return false;
    return verifyFast(to, hintPayload(h), lc(h.sig));
  }
  function pruneMeetTable(s, now) {
    for (const [m, e] of s.meetTable) if (e.exp <= now) s.meetTable.delete(m);
    if (s.meetTable.size >= MEET_TABLE_MAX) {
      const oldest = s.meetTable.keys().next().value;
      if (oldest !== undefined) s.meetTable.delete(oldest);
    }
  }
  function recordProbeFailure(s, id, pub, now) {
    if (!id || !pub) return;
    if (s.probeFailed.size >= PROBE_FAIL_MAX) {
      for (const [pid, rec] of s.probeFailed) if (now - rec.ts > PROBE_SEEN_MS * 2) s.probeFailed.delete(pid);
      if (s.probeFailed.size >= PROBE_FAIL_MAX) s.probeFailed.clear();
    }
    let rec = s.probeFailed.get(id);
    if (!rec) { rec = { ts: now, pubs: new Set() }; s.probeFailed.set(id, rec); }
    rec.pubs.add(pub);
  }
  async function onHintProbe(k, peer, msg) {
    const s = st(k), fromPub = lc(peer.pub), id = lc(msg.id || ""), meet = lc(msg.meet || "");
    const amt = Math.floor(Number(msg.amt) || 0), ttl = Math.min(HINT_HOPS_MAX, Math.max(0, Math.floor(Number(msg.ttl) || 0)));
    const hops = Math.max(1, Math.min(HINT_HOPS_MAX, Math.floor(Number(msg.hops) || 1)));
    if (!/^[0-9a-f]{16}$/.test(id) || !/^[0-9a-f]{16}$/.test(meet) || !nonNegInt(amt) || amt <= 0 || ttl < 1) return;
    if (!(await hasOwnWord(k))) return;
    const now = nowMs(), seenKey = "h:" + id;
    if (s.probeSeen.has(seenKey) || !takeProbeQuota(k, fromPub)) return;
    s.probeSeen.set(seenKey, now);
    const outEdge = s.edges.get(fromPub);
    if (!outEdge || outEdge.faded || outEdge.paused || outEdge.moved) return;
    const amtBig = BigInt(amt), outC = computeEdge(outEdge, k.id.pubHex, now);
    if (minBig(outC.roomOut, outC.outPace) < amtBig) return;
    pruneMeetTable(s, now);
    s.meetTable.set(meet, { meet, nextPub: fromPub, nextPeer: peer, hops, amt, exp: now + HINT_TTL_MS });

    let forwarded = 0;
    if (ttl > 1 && relayBusyOk(s.activeRelays.size, RELAY_BUSY_MAX)) {
      const cands = [];
      for (const [pub, edge] of s.edges) {
        if (pub === fromPub || edge.faded || edge.paused || edge.moved) continue;
        if (!livePeer(k, pub)) continue;
        const inC = computeEdge(edge, k.id.pubHex, now);
        if (amtBig < minRelayAmt(inC.limitIn, outC.limitOut)) continue;
        if (!relaySlotOk(k, pub, fromPub, outEdge, now)) continue;
        const avail = minBig(inC.roomIn, inC.inPace);
        if (avail >= amtBig) cands.push({ pub, avail, coords: s.peerCoords.get(pub) || null });
      }
      const fan = pickHintFanout(cands, { step: hops + 1, fanout: HINT_FANOUT });
      if (fan.length) {
        s.hintTable.set(id, { prevPub: fromPub, prevPeer: peer, sentGw: 0, exp: now + HINT_TTL_MS });
        unref(setTimeout(() => s.hintTable.delete(id), HINT_TTL_MS));
        for (const c of fan) {
          broadcastToPeer(k, c.pub, { t: "bond.hint", id, meet, amt, ttl: ttl - 1, hops: hops + 1 });
          forwarded++;
        }
      }
    }
    if (hops >= 2 && (!forwarded || ttl <= 1)) {
      await initCoords(k);
      pruneMyLandmarks(k);
      const proofCoords = compactProofCoords(s.myLandmarks);
      const gwSig = U().hex(await k.id.sign(await hintOkPayload(id, hops, k.id.pubHex, proofCoords)));
      try { peer.send({ t: "bond.hint.ok", id, hops, pub: k.id.pubHex, coords: proofCoords, gwSig }); } catch {}
    }
  }
  async function onHintOk(k, peer, msg) {
    const s = st(k), fromPub = lc(peer.pub), id = lc(msg.id || ""), hops = Math.floor(Number(msg.hops) || 0);
    const gwPub = lc(msg.pub || ""), gwSig = lc(msg.gwSig || "");
    if (!/^[0-9a-f]{16}$/.test(id) || hops < 1 || hops > HINT_HOPS_MAX) return;
    if (!PUB_RE.test(gwPub) || !SIG_RE.test(gwSig) || !Array.isArray(msg.coords) || !msg.coords.length || msg.coords.length > LM_MAX) return;
    const orig = s.originHints.get(id);
    if (orig) {
      if (gwPub === fromPub && hops >= 2) return;
      const byPeer = orig.byPeer || (orig.byPeer = new Map());
      const cnt = byPeer.get(fromPub) || 0;
      if (cnt >= HINT_MAX_GW || orig.reached.length >= 64) return;
      if (s.echoes.has(gwPub)) return;
      if (!(await verifyFast(gwPub, await hintOkPayload(id, hops, gwPub, msg.coords), gwSig))) return;
      const now = nowMs(), verified = [];
      for (const raw of msg.coords) {
        const vp = await verifyLandmarkProof(raw, gwPub, { echoes: s.echoes, now });
        if (vp) verified.push({ root: vp.root, seq: vp.seq, exp: vp.exp, depth: vp.depth, anc: vp.anc });
      }
      if (!verified.length) return;
      byPeer.set(fromPub, cnt + 1);
      orig.reached.push({ hops, pub: gwPub, coords: verified });
      return;
    }
    const ht = s.hintTable.get(id);
    if (!ht || ht.sentGw >= HINT_MAX_GW) return;
    ht.sentGw++;
    sendToPeer(k, ht.prevPub, { t: "bond.hint.ok", id, hops, pub: gwPub, coords: msg.coords, gwSig }, ht.prevPeer);
  }
  async function createRouteHint(k, p) {
    if (!(await hasOwnWord(k))) return { ok: false, why: "Sign the rule word first" };
    const s = st(k), o = obj(p), now = nowMs();
    const amt = Math.max(1, Math.floor(Number(o.amt) || Number(MIN_RELAY_FLOOR)));
    const ttl = Math.min(HINT_HOPS_MAX, Math.max(1, Math.floor(Number(o.ttl) || HINT_HOPS_DEF)));
    const waitMs = Math.min(2000, Math.max(60, Math.floor(Number(o.waitMs) || HINT_WAIT_MS)));
    const myC = await initCoords(k);
    pruneMyLandmarks(k);
    const myCompact = compactCoords(s.myLandmarks);
    const hintId = randHex(8), meet = randHex(8), exp = now + HINT_TTL_MS, amtBig = BigInt(amt);
    const cands = [];
    for (const [pub, edge] of s.edges) {
      if (edge.faded || edge.paused || edge.moved) continue;
      if (!livePeer(k, pub)) continue;
      const inC = computeEdge(edge, k.id.pubHex, now);
      const avail = minBig(inC.roomIn, inC.inPace);
      if (avail >= amtBig) cands.push({ pub, avail, coords: s.peerCoords.get(pub) || null });
    }
    const fan = pickHintFanout(cands, { step: 1, fanout: HINT_FANOUT });
    const reached = [];
    if (fan.length) {
      s.probeSeen.set("h:" + hintId, now);
      await new Promise((resolve) => {
        const timer = unref(setTimeout(() => { s.originHints.delete(hintId); resolve(); }, waitMs));
        s.originHints.set(hintId, { reached, timer, resolve });
        for (const c of fan) broadcastToPeer(k, c.pub, { t: "bond.hint", id: hintId, meet, amt, ttl, hops: 1 });
      });
    }
    const gws = pickHintGateways(reached, myCompact, HINT_MAX_GW);
    const stripSelf = (arr) => arr.filter((c) => c && c.root !== k.id.pubHex);
    const targets = [];
    const ownFiltered = stripSelf(myCompact);
    if (ownFiltered.length) targets.push(ownFiltered);
    for (const g of gws) {
      const gc = stripSelf(g.coords);
      if (gc.length) targets.push(gc);
    }
    if (!targets.length) targets.push(myCompact);
    const body = { v: 1, to: k.id.pubHex, meet, exp, targets };
    const sig = U().hex(await k.id.sign(hintPayload(body)));
    return { ok: true, hint: Object.assign({}, body, { sig }), gateways: gws.length, reached: reached.length };
  }

  // ---- probing (bond-to-bond, salted receiver tag, honest unproved step fees, total fee cap) -
  function takeProbeQuota(k, pub) {
    const s = st(k), now = nowMs();
    let q = s.probeQuota.get(pub);
    if (!q || now - q.t0 >= PROBE_WINDOW_MS) q = { n: 0, t0: now };
    if (q.n >= PROBE_PEER_MAX) return false;
    q.n++; s.probeQuota.set(pub, q); return true;
  }
  const HOP_DOMAIN = "eus-bond-hop/2\n";
  const quotePayload = (id, to, amt, h, prev) => U().utf8(QUOTE_DOMAIN + U().canon({ id, to, amt, h, prev: lc(prev || "") }));
  const hopStepPayload = (id, h, step, outAmt, fee, prev, next, nextSig) => U().utf8(HOP_DOMAIN + U().canon({
    id, h, step: step | 0, outAmt: Number(outAmt) || 0, fee: Number(fee) || 0,
    prev: lc(prev || ""), next: lc(next || ""), nextSig: lc(nextSig || ""),
  }));
  const probeToTag = async (id, pub) => U().hex(await U().sha256(U().utf8(TO_TAG_DOMAIN + id + "\n" + lc(pub))));

  async function onProbe(k, peer, msg) {
    const s = st(k), fromPub = lc(peer.pub), id = String(msg.id || "");
    const toTag = lc(msg.toTag || ""), meetTag = HASH_RE.test(lc(msg.meetTag || "")) ? lc(msg.meetTag) : "";
    const prevId = /^[0-9a-f]{16}$/.test(lc(msg.prevId || "")) ? lc(msg.prevId) : "";
    const amt = Number(msg.amt), ttl = Math.min(PROBE_TTL_MAX, Math.max(0, Math.floor(Number(msg.ttl) || 0)));
    if (!/^[0-9a-f]{16}$/.test(id) || !HASH_RE.test(toTag) || !nonNegInt(amt) || amt <= 0 || ttl < 1) return;
    const sendNo = () => { try { peer.send({ t: "bond.probe.no", id }); } catch {} };
    if (!(await hasOwnWord(k))) return sendNo();
    const now = nowMs();
    if (s.probeSeen.has(id) || !takeProbeQuota(k, fromPub)) return sendNo();
    if (s.probeSeen.size >= PROBE_SEEN_MAX) {
      for (const [pid, ts] of s.probeSeen) if (now - ts > PROBE_SEEN_MS) s.probeSeen.delete(pid);
      if (s.probeSeen.size >= PROBE_SEEN_MAX) s.probeSeen.clear();
    }
    s.probeSeen.set(id, now);
    const inEdge = s.edges.get(fromPub);
    if (!inEdge || inEdge.faded || inEdge.paused || inEdge.moved) return sendNo();
    const amtBig = BigInt(amt), inC = computeEdge(inEdge, k.id.pubHex, now);
    if (minBig(inC.roomIn, inC.inPace) < amtBig) return sendNo();

    // Check if I am the receiver via salted toTag (relays never see plaintext receiver pubkey).
    if ((await probeToTag(id, k.id.pubHex)) === toTag) {
      const pre = randHex(32), h = U().hex(await U().sha256(U().unhex(pre)));
      const destSig = U().hex(await k.id.sign(quotePayload(id, k.id.pubHex, amt, h, fromPub)));
      s.invoices.set(h, { h, pre, amt, fromPub, exp: now + 60000, locked: false });
      try { peer.send({ t: "bond.probe.ok", id, h, amt, destSig, hops: [{ step: 0, fee: 0, sig: destSig }] }); } catch {}
      return;
    }
    if (ttl <= 1) { try { peer.send({ t: "bond.probe.no", id }); } catch {} return; }
    // Load spreading: refuse to relay probes when already busy!
    if (!relayBusyOk(s.activeRelays.size, RELAY_BUSY_MAX)) { try { peer.send({ t: "bond.probe.no", id }); } catch {} return; }
    const holdProf = peerHoldLimit(k, fromPub, now);
    const maxDownHops = 1 + Math.floor(Math.max(0, holdProf.maxOutTtl - lockMinMs(k)) / Math.max(1, lockStepMs(k)));
    const effTtl = Math.min(ttl, 1 + maxDownHops);
    if (effTtl <= 1) { try { peer.send({ t: "bond.probe.no", id }); } catch {} return; }

    // Meet-in-the-middle fast path via salted meetTag stored by receiver's inward hint search.
    if (meetTag && s.meetTable.size) {
      pruneMeetTable(s, now);
      for (const m of s.meetTable.values()) {
        if (m.nextPub === fromPub || m.hops >= effTtl) continue;
        if ((await probeMeetTag(id, m.meet)) !== meetTag) continue;
        const meEdge = s.edges.get(m.nextPub);
        if (!meEdge || meEdge.faded || meEdge.paused || meEdge.moved) continue;
        const mp = (m.nextPeer && m.nextPeer.authed && m.nextPeer) || livePeer(k, m.nextPub);
        if (!mp) continue;
        const mc = computeEdge(meEdge, k.id.pubHex, now);
        if (amtBig < minRelayAmt(inC.limitIn, mc.limitOut)) continue;
        if (!relaySlotOk(k, fromPub, m.nextPub, meEdge, now)) continue;
        if (!relayRoomOk(k, fromPub, inC.limitIn, mc.limitOut, amtBig, now)) continue;
        if (minBig(mc.roomOut, mc.outPace) < amtBig) continue;
        s.probeTable.set(id, { prevPub: fromPub, prevPeer: peer, origAmt: amt, ts: now, forwarded: false, pending: new Set([m.nextPub]) });
        unref(setTimeout(() => s.probeTable.delete(id), PROBE_SEEN_MS));
        sendToPeer(k, m.nextPub, { t: "bond.probe", id, toTag, meetTag, amt, ttl: effTtl - 1 }, mp);
        return;
      }
    }

    const targets = targetsShapeOk(msg.targets) ? msg.targets : (coordShapeOk(msg.toCoord) ? [msg.toCoord] : null);
    const excludePubs = prevId && s.probeFailed.has(prevId) ? s.probeFailed.get(prevId).pubs : null;
    const cands = [];
    for (const [pub, edge] of s.edges) {
      if (pub === fromPub || edge.faded || edge.paused || edge.moved) continue;
      const p = livePeer(k, pub);
      if (!p) continue;
      const c = computeEdge(edge, k.id.pubHex, now);
      if (amtBig < minRelayAmt(inC.limitIn, c.limitOut)) continue;
      if (!relaySlotOk(k, fromPub, pub, edge, now)) continue;
      if (!relayRoomOk(k, fromPub, inC.limitIn, c.limitOut, amtBig, now)) continue;
      const avail = minBig(c.roomOut, c.outPace);
      if (avail >= amtBig) {
        const direct = (await probeToTag(id, pub)) === toTag ? 1 : 0;
        cands.push({ pub, peer: p, avail, direct });
      }
    }
    if (!cands.length) { try { peer.send({ t: "bond.probe.no", id }); } catch {} return; }
    const probeSeed = parseInt(id.slice(0, 8), 16) >>> 0;
    const fan = pickDirectedFanout(cands, s, targets, { probeSeed, excludePubs });
    if (!fan.length) { try { peer.send({ t: "bond.probe.no", id }); } catch {} return; }
    s.probeTable.set(id, { prevPub: fromPub, prevPeer: peer, origAmt: amt, ts: now, forwarded: false, pending: new Set(fan.map((x) => x.pub)) });
    unref(setTimeout(() => s.probeTable.delete(id), PROBE_SEEN_MS));
    const frame = {
      t: "bond.probe", id, toTag, amt, ttl: effTtl - 1,
      meetTag: meetTag || undefined, prevId: prevId || undefined,
      targets: targets && targets.length > 1 ? targets : undefined,
      toCoord: targets && targets.length === 1 ? targets[0] : undefined,
    };
    for (const c of fan) broadcastToPeer(k, c.pub, frame);
  }

  function onProbeNo(k, peer, msg) {
    const s = st(k), fromPub = lc(peer.pub), id = String(msg.id || ""), now = nowMs();
    recordProbeFailure(s, id, fromPub, now);
    const orig = s.originProbes.get(id);
    if (orig && orig.pending) {
      orig.pending.delete(fromPub);
      if (!orig.pending.size && !orig.answers.length) orig.finish();
      return;
    }
    const pt = s.probeTable.get(id);
    if (pt && !pt.forwarded && pt.pending) {
      pt.pending.delete(fromPub);
      if (!pt.pending.size) {
        s.probeTable.delete(id);
        sendToPeer(k, pt.prevPub, { t: "bond.probe.no", id }, pt.prevPeer);
      }
    }
  }

  async function onProbeOk(k, peer, msg) {
    const s = st(k), fromPub = lc(peer.pub), id = String(msg.id || ""), h = lc(msg.h);
    const outAmtNum = Number(msg.amt), destSig = lc(msg.destSig), hops = Array.isArray(msg.hops) ? msg.hops : null;
    if (!HASH_RE.test(h) || !SIG_RE.test(destSig) || !nonNegInt(outAmtNum) || outAmtNum <= 0 || !hops || !hops.length || hops.length > PROBE_TTL_MAX + 1) return;
    const now = nowMs(), orig = s.originProbes.get(id);
    if (orig) {
      const n = hops.length, tail = obj(hops[n - 1]);
      if ((Number(tail.fee) || 0) !== 0 || (tail.step | 0) !== 0 || lc(tail.sig) !== destSig) return;
      const lastRelay = n >= 2 ? lc(obj(hops[n - 2]).pub) : k.id.pubHex;
      if (!PUB_RE.test(lastRelay)) return;
      if (!(await verifyFast(orig.to, quotePayload(id, orig.to, orig.amt, h, lastRelay), destSig))) return;
      const seenPubs = new Set([k.id.pubHex, orig.to]);
      let runningAmt = BigInt(orig.amt), feeSum = 0n;
      const verifiedRelays = new Array(n);
      verifiedRelays[n - 1] = { step: 0, fee: 0, signed: true };
      for (let i = n - 2; i >= 0; i--) {
        const stHop = obj(hops[i]), pub = lc(stHop.pub), sig = lc(stHop.sig), f = Number(stHop.fee), stepNum = n - 1 - i;
        if (!PUB_RE.test(pub) || seenPubs.has(pub) || !SIG_RE.test(sig) || !nonNegInt(f) || (stHop.step | 0) !== stepNum) return;
        if (i === 0 && pub !== fromPub) return;
        const prevPub = i === 0 ? k.id.pubHex : lc(obj(hops[i - 1]).pub);
        const nextPub = i === n - 2 ? "" : lc(obj(hops[i + 1]).pub);
        const nextSig = i === n - 2 ? destSig : lc(obj(hops[i + 1]).sig);
        if (!PUB_RE.test(prevPub) || (nextPub && !PUB_RE.test(nextPub)) || !SIG_RE.test(nextSig)) return;
        if (!(await verifyFast(pub, hopStepPayload(id, h, stepNum, Number(runningAmt), f, prevPub, nextPub, nextSig), sig))) return;
        seenPubs.add(pub);
        runningAmt += BigInt(f);
        feeSum += BigInt(f);
        verifiedRelays[i] = i === 0 ? { pub, step: stepNum, fee: f, signed: true } : { step: stepNum, fee: f, signed: true };
      }
      if (runningAmt !== BigInt(outAmtNum)) return;
      const cleanHops = verifiedRelays;
      const feePct = orig.amt > 0 ? (Number(feeSum) * 100) / orig.amt : 0;
      if (cleanHops.length > orig.maxHops || feePct > orig.maxFeePct || (orig.maxFee != null && feeSum > BigInt(orig.maxFee))) {
        orig.refusedLimit = true;
        if (orig.pending) {
          orig.pending.delete(fromPub);
          if (!orig.pending.size && !orig.answers.length) orig.finish();
        }
        return;
      }
      const de = s.edges.get(fromPub);
      if (!de || de.faded || de.paused || de.moved) return;
      const dc = computeEdge(de, k.id.pubHex, now);
      if (minBig(dc.roomOut, dc.outPace) < BigInt(outAmtNum)) return;
      orig.answers.push({ h, send: outAmtNum, fee: Number(feeSum), hops: cleanHops, nextPub: fromPub, nextPeer: peer, ms: now - orig.t0 });
      if (!orig.collectTimer) orig.collectTimer = unref(setTimeout(() => orig.finish(), QUOTE_COLLECT_MS));
      return;
    }
    const pt = s.probeTable.get(id);
    if (!pt || pt.forwarded) return;
    const head = obj(hops[0]), tail = obj(hops[hops.length - 1]);
    if ((Number(tail.fee) || 0) !== 0 || (tail.step | 0) !== 0 || lc(tail.sig) !== destSig) return;
    const nextSig = lc(head.sig);
    const nextPub = hops.length === 1 ? "" : lc(head.pub);
    if (!SIG_RE.test(nextSig)) return;
    if (hops.length > 1 && nextPub !== fromPub) return;
    let sumFees = 0n;
    for (let i = 0; i < hops.length; i++) {
      const f = Number(obj(hops[i]).fee);
      if (!nonNegInt(f)) return;
      sumFees += BigInt(f);
    }
    if (BigInt(pt.origAmt) + sumFees !== BigInt(outAmtNum)) return;
    const outEdge = s.edges.get(fromPub), inEdge = s.edges.get(pt.prevPub);
    if (!outEdge || !inEdge || outEdge.faded || inEdge.faded || outEdge.paused || inEdge.paused || outEdge.moved || inEdge.moved) return;
    const outAmt = BigInt(outAmtNum), outC = computeEdge(outEdge, k.id.pubHex, now);
    if (minBig(outC.roomOut, outC.outPace) < outAmt) return;
    const inC = computeEdge(inEdge, k.id.pubHex, now);
    const myFee = boundedHopFee(BigInt(pt.origAmt), outAmt, inC, outC), inAmt = outAmt + myFee;
    if (minBig(inC.roomIn, inC.inPace) < inAmt) return;
    const myStep = hops.length;
    const mySig = U().hex(await k.id.sign(hopStepPayload(id, h, myStep, Number(outAmt), Number(myFee), pt.prevPub, nextPub, nextSig)));
    pt.forwarded = true;
    s.relayRoutes.set(h, { prevPub: pt.prevPub, nextPub: fromPub, nextPeer: peer, inAmt, outAmt, fee: myFee, exp: now + 60000 });
    unref(setTimeout(() => s.relayRoutes.delete(h), 60000));
    const nextHops = [{ pub: k.id.pubHex, step: myStep, fee: Number(myFee), sig: mySig }, ...hops];
    sendToPeer(k, pt.prevPub, { t: "bond.probe.ok", id, h, amt: Number(inAmt), destSig, hops: nextHops }, pt.prevPeer);
  }

  // Automatic loop settling removed (B1/B2): leaks exact balances & burns unconsented pace.
  async function rebalance() { return { ok: false, why: "Loop settling disabled", cleared: 0 }; }

  // ---- key renewal (renew / kin / know + Round Table act) -----------------------------------
  const renewPayload = (req) => U().utf8(RENEW_DOMAIN + U().canon({ v: 1, old: lc(req.old), new: lc(req.new), newTid: str(req.newTid, 120), ts: Number(req.ts) || 0 }));
  const renewIdOf = async (oldPub, newPub) => U().hex(await U().sha256(U().utf8(RENEW_ID_DOMAIN + lc(oldPub) + "\n" + lc(newPub)))).slice(0, 16);
  function parseOldPub(input) {
    const s = String(input || "").trim();
    if (PUB_RE.test(s.toLowerCase())) return s.toLowerCase();
    const m = /[0-9a-f]{64}/i.exec(s);
    return m ? m[0].toLowerCase() : "";
  }
  function pruneExpiredRenewIn(k, now) {
    let ch = false;
    for (const [id, r] of st(k).renewIn) if (now >= r.exp) { st(k).renewIn.delete(id); ch = true; }
    return ch;
  }
  function takeRenewQuota(k, peerPub, now) {
    const s = st(k);
    if (now - s.renewGlobalQ.t0 >= RENEW_WINDOW_MS) s.renewGlobalQ = { n: 0, t0: now };
    if (s.renewGlobalQ.n >= RENEW_GLOBAL_MAX) return false;
    let pq = s.renewPeerQ.get(peerPub);
    if (!pq || now - pq.t0 >= RENEW_WINDOW_MS) pq = { n: 0, t0: now };
    if (pq.n >= RENEW_PEER_MAX) return false;
    pq.n++; s.renewPeerQ.set(peerPub, pq); s.renewGlobalQ.n++;
    return true;
  }
  function createMovedEdgeRecord(k, fullGen, peerPub, tid, name, carryGrid) {
    const s = st(k), today = utcDay();
    const edge = {
      genesis: fullGen, tid: str(tid || "", 120),
      name: str(name || (tid ? String(tid).split("@")[0] : peerPub.slice(0, 8)), 80),
      base: { v: 1, edge: fullGen.edge, n: fullGen.n | 0, day: fullGen.baseDay | 0, net: Number(fullGen.net) || 0, cut: {}, seed: true },
      lanes: {}, hist: {}, myCap: DEFAULT_CAP_N, theirCap: DEFAULT_CAP_N, myPace: null, theirPace: null,
      paused: false, faded: false, moved: false, movedTo: "", movedAt: 0, movedFromDay: fullGen.moveDay | 0,
      echo: "", gridDay: carryGrid ? carryGrid.gridDay : today, gridBits: carryGrid ? carryGrid.gridBits : "0".repeat(RIPE),
      paceDay: today, dayStartNetMe: Number(k.id.pubHex === fullGen.a ? BigInt(fullGen.net) : -BigInt(fullGen.net)), folded: [],
    };
    s.edges.set(peerPub, edge);
    s.byEdgeId.set(fullGen.edge, peerPub);
    if (k.trust) k.trust.invalidateTagIndex();
    return edge;
  }
  function hasPendingMoveForOld(s, oldPub, allowNewPub) {
    for (const p of s.renewMovePending.values()) {
      if (p && p.oldPub === oldPub && p.newPub !== allowNewPub) return true;
    }
    return false;
  }

  async function executeBondMove(k, oldEdge, req) {
    const s = st(k), me = k.id.pubHex;
    if (!oldEdge || oldEdge.moved || s.edges.has(req.pub)) return { ok: false, why: "Old bond already moved" };
    // One move is proposed once. Asked again, the very same proposal goes out again: a second one with another time would
    // never match the one the new key may already have signed, and the bond would stay with one side only.
    const said = s.renewMovePending.get(req.pub);
    if (said && said.oldPub === req.old) {
      const p = livePeer(k, req.pub);
      if (p && p.authed) try { p.send({ t: "bond.renew.move.propose", id: said.id, gen: said.gen, sig: said.sigMe, tid: k.id.traceid }); } catch {}
      return { ok: true, yes: true, pending: true, edge: said.gen.edge };
    }
    if (s.renewMoving.has(req.pub)) return { ok: true, yes: true, pending: true };
    if (hasPendingMoveForOld(s, req.old, req.pub)) return { ok: false, why: "Old bond move already pending for another key" };
    if (!oldEdge.faded && (activeLocksOf(oldEdge, me).length || activeLocksOf(oldEdge, req.old).length)) {
      return { ok: false, why: "Pending locks on old bond" };
    }
    if (L().Wallet && typeof L().Wallet.isIdentityFrozen === "function" && L().Wallet.isIdentityFrozen(k, req.old)) {
      return { ok: false, why: "Bond frozen due to conflicting L1+L2 claims" };
    }

    s.renewMoving.add(req.pub);
    try {
    const today = utcDay(), [a, b] = me < req.pub ? [me, req.pub] : [req.pub, me];
    const newEid = await edgeId(me, req.pub);
    // From here the old bond stands still, so what is carried is what it holds.
    oldEdge.paused = true;
    const netMe = oldEdge.faded ? 0n : computeEdge(oldEdge, me).net;
    const gen = {
      v: 1, edge: newEid, a, b, day: today, ts: nowMs(), from: oldEdge.genesis.edge, old: req.old,
      first: oldEdge.genesis.first != null ? oldEdge.genesis.first : oldEdge.genesis.day,
      n: oldEdge.base ? (oldEdge.base.n | 0) : 0, net: Number(me === a ? netMe : -netMe), moveDay: today, baseDay: today,
    };
    const sigMe = U().hex(await k.id.sign(genesisPayload(gen)));
    s.renewMovePending.set(req.pub, { id: req.id, oldPub: req.old, oldEdgeId: oldEdge.genesis.edge, newPub: req.pub, newTid: req.tid, gen, sigMe, ts: nowMs() });
    s.renewIn.delete(req.id);
    await saveRenewLocal(k);
    await saveEdge(k, oldEdge);
    emitBond(k, { t: "kin" });

    let peer = livePeer(k, req.pub);
    if (!peer && k.reach) peer = await k.reach(req.pub, req.tid || undefined).catch(() => null);
    if (!peer || !peer.authed) return { ok: true, yes: true, pending: true, edge: newEid };
    return new Promise((resolve) => {
      const timer = unref(setTimeout(() => { s.renewMoveWait.delete(req.pub); resolve({ ok: true, yes: true, pending: true, edge: newEid }); }, 3000));
      s.renewMoveWait.set(req.pub, { resolve, timer });
      try { peer.send({ t: "bond.renew.move.propose", id: req.id, gen, sig: sigMe, tid: k.id.traceid }); }
      catch { clearTimeout(timer); s.renewMoveWait.delete(req.pub); resolve({ ok: true, yes: true, pending: true, edge: newEid }); }
    });
    } finally { s.renewMoving.delete(req.pub); }
  }

  async function onRenewReq(k, peer, h) {
    const s = st(k), pub = lc(peer.pub), now = nowMs(), req = obj(h.req);
    const oldPub = lc(req.old), newPub = lc(req.new);
    if (req.v !== 1 || newPub !== pub || !PUB_RE.test(oldPub) || oldPub === newPub || oldPub === k.id.pubHex) return;
    if (!Number.isFinite(req.ts) || Math.abs(now - req.ts) > RENEW_TTL_MS || !SIG_RE.test(lc(h.sigNew))) return;
    const oldEdge = s.edges.get(oldPub);
    if (!oldEdge || oldEdge.moved || s.edges.has(newPub) || s.renewIgnored.has(oldPub + ":" + newPub)) return;
    if (hasPendingMoveForOld(s, oldPub, newPub)) return;
    pruneExpiredRenewIn(k, now);
    const id = await renewIdOf(oldPub, newPub);
    if (s.renewIn.has(id) || s.renewIn.size >= RENEW_MAX_PENDING || !takeRenewQuota(k, pub, now)) return;
    const payload = renewPayload(req);
    if (!(await verifyFast(newPub, payload, lc(h.sigNew)))) return;
    const cosigned = !!(h.sigOld && SIG_RE.test(lc(h.sigOld)) && await verifyFast(oldPub, payload, lc(h.sigOld)));

    // Row (a) / (f) mechanical check via unified core/wallet.js resolver!
    if (L().Wallet && typeof L().Wallet.verifyLockCarry === "function") {
      const carry = await L().Wallet.verifyLockCarry(k, oldPub, newPub, h.lockClaim, h.lockPairings, h.at).catch(() => null);
      if (carry && carry.frozen) return;
      if (carry && carry.auto) {
        if (!(await hasOwnWord(k))) return;
        await executeBondMove(k, oldEdge, {
          id, old: oldPub, pub: newPub, tid: str(req.newTid || peer.traceid || "", 120),
          name: oldEdge.name || (oldEdge.tid ? oldEdge.tid.split("@")[0] : oldPub.slice(0, 8)),
          ts: Math.min(now, Math.floor(req.ts)), cosigned,
        });
        return;
      }
    }

    // Zero-noise rule: at most ONE pending renewal item per oldPub identity (update in place)
    for (const [eid, existing] of [...s.renewIn.entries()]) {
      if (existing && existing.old === oldPub) s.renewIn.delete(eid);
    }
    s.renewIn.set(id, {
      id, old: oldPub, pub: newPub, tid: str(req.newTid || peer.traceid || "", 120),
      name: oldEdge.name || (oldEdge.tid ? oldEdge.tid.split("@")[0] : oldPub.slice(0, 8)),
      ts: Math.min(now, Math.floor(req.ts)), cosigned, exp: now + RENEW_TTL_MS,
    });
    await saveRenewLocal(k);
    emitBond(k, { t: "kin" });
  }
  async function onRenewMovePropose(k, peer, h) {
    const s = st(k), pub = lc(peer.pub), me = k.id.pubHex, g = obj(h.gen);
    if (!s.renewOut || !g.from || lc(g.old) !== s.renewOut.old) return;
    if (g.v !== 1 || !PUB_RE.test(g.a || "") || !PUB_RE.test(g.b || "") || g.a >= g.b) return;
    if ((g.a !== me && g.b !== me) || (g.a !== pub && g.b !== pub)) return;
    if (!EDGE_RE.test(String(g.from)) || g.edge !== await edgeId(me, pub)) return;
    if (!dayOk(g.day) || !Number.isFinite(g.ts) || !Number.isInteger(g.first) || !Number.isSafeInteger(g.n) || g.n < 0 || !Number.isSafeInteger(g.net) || !Number.isInteger(g.moveDay) || !Number.isInteger(g.baseDay)) return;

    const existing = s.edges.get(pub);
    if (existing && existing.genesis && existing.genesis.edge === g.edge && existing.genesis.from === g.from) {
      try { peer.send({ t: "bond.renew.move.accept", id: String(h.id || ""), gen: existing.genesis, sigA: existing.genesis.sigA, sigB: existing.genesis.sigB, tid: k.id.traceid }); } catch {}
      return;
    }
    if (existing) return;
    const core = genesisCore(g), msg = genesisPayload(core);
    if (!(await verifyFast(pub, msg, lc(h.sig)))) return;
    const sigMe = U().hex(await k.id.sign(msg));
    const full = Object.assign({}, core, { sigA: me === core.a ? sigMe : lc(h.sig), sigB: me === core.b ? sigMe : lc(h.sig) });
    const newEdge = createMovedEdgeRecord(k, full, pub, h.tid || peer.traceid, "", null);
    await saveEdge(k, newEdge);
    if (!s.renewOut.confirmed.includes(pub)) s.renewOut.confirmed.push(pub);
    if (!s.renewOut.asked.includes(pub)) s.renewOut.asked.push(pub);
    await saveRenewLocal(k);
    try { peer.send({ t: "bond.renew.move.accept", id: String(h.id || ""), gen: full, sigA: full.sigA, sigB: full.sigB, tid: k.id.traceid }); } catch {}
    await sendSync(k, peer, newEdge);
    emitBond(k, { t: "kin" });
    emitBond(k, { t: "state", pub });
  }
  async function onRenewMoveAccept(k, peer, h) {
    const s = st(k), pub = lc(peer.pub), pend = s.renewMovePending.get(pub);
    if (!pend) return;
    const g = obj(h.gen);
    const full = Object.assign(genesisCore(g), { sigA: lc(h.sigA || g.sigA), sigB: lc(h.sigB || g.sigB) });
    if (U().canon(genesisCore(full)) !== U().canon(genesisCore(pend.gen)) || !(await verifyGenesis(full))) return;
    const oldEdge = s.edges.get(pend.oldPub);
    if (!oldEdge || oldEdge.moved) { s.renewMovePending.delete(pub); await saveRenewLocal(k); return; }

    const newEdge = createMovedEdgeRecord(k, full, pub, pend.newTid || h.tid || peer.traceid, oldEdge.name, { gridDay: oldEdge.gridDay, gridBits: oldEdge.gridBits });
    oldEdge.moved = true; oldEdge.movedTo = pub; oldEdge.movedAt = nowMs();
    await saveEdge(k, newEdge);
    await saveEdge(k, oldEdge);
    s.renewMovePending.delete(pub);
    s.renewIn.delete(pend.id);
    await saveRenewLocal(k);

    const waiter = s.renewMoveWait.get(pub);
    if (waiter) { clearTimeout(waiter.timer); s.renewMoveWait.delete(pub); waiter.resolve({ ok: true, yes: true, edge: full.edge, pub, n: full.n, net: full.net }); }
    await sendSync(k, peer, newEdge);
    emitBond(k, { t: "kin" });
    emitBond(k, { t: "state", pub });
  }

  // ---- frame dispatcher (fast lane only; echo marks & own-device state ride EUS Port/Live) --
  async function onFrame(k, peer, h) {
    if (!peer || !peer.authed || !peer.pub || !h || typeof h.t !== "string") return;
    const pub = lc(peer.pub);
    if (!PUB_RE.test(pub) || pub === k.id.pubHex) return;
    const s = st(k);
    await s.ready;
    if (s.closed) return;

    if (h.t === "bond.renew.req") return onRenewReq(k, peer, h);
    if (h.t === "bond.renew.move.propose") return onRenewMovePropose(k, peer, h);
    if (h.t === "bond.renew.move.accept") return onRenewMoveAccept(k, peer, h);

    let edge = s.edges.get(pub);
    if (edge && (edge.moved || hasPendingMoveForOld(s, pub))) return;
    if (!edge) {
      if (h.t !== "bond.open.propose" && h.t !== "bond.open.accept" && h.t !== "bond.open.hello") return;
      if (isMovePendingWith(s, pub)) return;
      if (s.echoes.has(pub) || !(await isDirectPerson(k, pub)) || !(await hasOwnWord(k))) return;
    }

    if (h.t === "bond.open.hello") {
      if (h.word) await ingestWordClaim(k, h.word);
      if (edge) {
        const myWord = await getOwnShippedWord(k);
        try { peer.send({ t: "bond.open.accept", gen: edge.genesis, sigA: edge.genesis.sigA, sigB: edge.genesis.sigB, tid: k.id.traceid, word: myWord || undefined }); } catch {}
        await sendSync(k, peer, edge);
      } else await tryOpenWith(k, peer);
      return;
    }
    if (h.t === "bond.open.propose") {
      if (h.word) await ingestWordClaim(k, h.word);
      const myWord = await getOwnShippedWord(k);
      if (edge) {
        try { peer.send({ t: "bond.open.accept", gen: edge.genesis, sigA: edge.genesis.sigA, sigB: edge.genesis.sigB, tid: k.id.traceid, word: myWord || undefined }); } catch {}
        await sendSync(k, peer, edge); return;
      }
      if (!myWord || !(await loadWordFromLedger(k, pub, await getShippedHash()))) return;
      const g = obj(h.gen), me = k.id.pubHex;
      if (g.v !== 1 || g.a !== pub || g.b !== me || !dayOk(g.day) || !Number.isFinite(g.ts)) return;
      if (g.edge !== await edgeId(pub, me) || !(await verifyFast(pub, genesisPayload(g), h.sigA))) return;
      const full = { v: 1, edge: g.edge, a: g.a, b: g.b, day: g.day, ts: g.ts, sigA: lc(h.sigA), sigB: U().hex(await k.id.sign(genesisPayload(g))) };
      edge = await newEdgeRecord(k, full, pub, h.tid || peer.traceid);
      try { peer.send({ t: "bond.open.accept", gen: full, sigA: full.sigA, sigB: full.sigB, tid: k.id.traceid, word: myWord }); } catch {}
      emitBond(k, { t: "state", pub });
      await sendSync(k, peer, edge);
      await maybeProposeBase(k, edge, peer);
      return;
    }
    if (h.t === "bond.open.accept") {
      if (h.word) await ingestWordClaim(k, h.word);
      if (edge) { await sendSync(k, peer, edge); return; }
      const g = obj(h.gen);
      const full = { v: 1, edge: g.edge, a: g.a, b: g.b, day: g.day, ts: g.ts, sigA: lc(h.sigA || g.sigA), sigB: lc(h.sigB || g.sigB) };
      if ((full.a !== k.id.pubHex && full.b !== k.id.pubHex) || (full.a !== pub && full.b !== pub) || !(await verifyGenesis(full))) return;
      s.openPending.delete(pub);
      edge = await newEdgeRecord(k, full, pub, h.tid || peer.traceid);
      emitBond(k, { t: "state", pub });
      await sendSync(k, peer, edge);
      await maybeProposeBase(k, edge, peer);
      return;
    }

    if (!edge || edge.faded || edge.moved) return;

    if (h.t === "bond.hi") {
      const syncDay = utcDay();
      if (h.word) await ingestWordClaim(k, h.word);
      let dirty = false;
      if (h.tid && h.tid !== edge.tid) { edge.tid = str(h.tid, 120); edge.name = edge.tid.split("@")[0]; dirty = true; }
      if (nonNegInt(h.cap) && edge.theirCap !== Math.min(DEFAULT_CAP_N, h.cap)) { edge.theirCap = Math.min(DEFAULT_CAP_N, h.cap); dirty = true; }
      if (h.pace === null || nonNegInt(h.pace)) {
        const np = h.pace === null ? null : Math.min(DEFAULT_CAP_N, h.pace);
        if (edge.theirPace !== np) { edge.theirPace = np; dirty = true; }
      }
      if (h.base && h.base.n > (edge.base ? edge.base.n : 0) && await verifyBase(edge.genesis, h.base)) {
        await applySignedBase(k, edge, h.base); dirty = false;
      }
      const chunk = Array.isArray(h.lanes) ? h.lanes.slice(0, LANE_PAGE_SIZE) : [];
      const total = nonNegInt(h.lanesTotal) ? h.lanesTotal : chunk.length;
      const sid = String(h.syncId || "");
      if (!edge._syncMap) edge._syncMap = new Map();
      let stSync = edge._syncMap.get(sid);
      if (!stSync) { stSync = { total, seen: new Set() }; edge._syncMap.set(sid, stSync); if (edge._syncMap.size > 4) edge._syncMap.delete(edge._syncMap.keys().next().value); }
      stSync.total = total;
      for (const line of chunk) {
        if (line && line.lane) stSync.seen.add(line.lane);
        await ingestLine(k, edge, line, peer);
      }
      edge.syncMissing = stSync.seen.size < stSync.total;
      if (dirty) await saveEdge(k, edge);
      if (!edge.syncMissing && edge.base.day < syncDay) await maybeProposeBase(k, edge, peer);
      emitBond(k, { t: "state", pub });
      return;
    }
    if (h.t === "bond.lanes") {
      const chunk = Array.isArray(h.lanes) ? h.lanes.slice(0, LANE_PAGE_SIZE) : [];
      const sid = String(h.syncId || ""), total = nonNegInt(h.total) ? h.total : 0;
      if (!edge._syncMap) edge._syncMap = new Map();
      let stSync = edge._syncMap.get(sid);
      if (!stSync) { stSync = { total, seen: new Set() }; edge._syncMap.set(sid, stSync); if (edge._syncMap.size > 4) edge._syncMap.delete(edge._syncMap.keys().next().value); }
      if (total > stSync.total) stSync.total = total;
      for (const line of chunk) {
        if (line && line.lane) stSync.seen.add(line.lane);
        await ingestLine(k, edge, line, peer);
      }
      edge.syncMissing = stSync.seen.size < stSync.total;
      if (!edge.syncMissing && edge.base && edge.base.day < utcDay()) await maybeProposeBase(k, edge, peer);
      emitBond(k, { t: "state", pub });
      return;
    }
    if (h.t === "bond.cap") {
      let dirty = false;
      if (nonNegInt(h.cap)) { edge.theirCap = Math.min(DEFAULT_CAP_N, h.cap); dirty = true; }
      if (h.pace === null || nonNegInt(h.pace)) { edge.theirPace = h.pace === null ? null : Math.min(DEFAULT_CAP_N, h.pace); dirty = true; }
      if (dirty) { await saveEdge(k, edge); emitBond(k, { t: "state", pub }); }
      return;
    }
    if (h.t === "bond.base.nudge") { await maybeProposeBase(k, edge, peer); return; }
    if (h.t === "bond.base.propose") {
      if (k.id.pubHex !== edge.genesis.b) return;
      const prop = baseCore(obj(h.base));
      if (prop.edge !== edge.genesis.edge || prop.n !== (edge.base ? edge.base.n : 0) + 1) return;
      if (prop.day <= (edge.base ? edge.base.day : -1) || !dayOk(prop.day)) return;
      if (!(await verifyFast(edge.genesis.a, basePayload(prop), h.sigA))) return;
      if (U().canon(prop) !== U().canon(buildBaseProposal(edge, prop.day))) {
        await sendSync(k, peer, edge);
        try { peer.send({ t: "bond.base.retry", edge: edge.genesis.edge }); } catch {}
        return;
      }
      const sigB = U().hex(await k.id.sign(basePayload(prop)));
      const full = Object.assign({}, prop, { sigA: lc(h.sigA), sigB });
      await applySignedBase(k, edge, full);
      try { peer.send({ t: "bond.base.accept", edge: edge.genesis.edge, base: prop, sigA: full.sigA, sigB }); } catch {}
      return;
    }
    if (h.t === "bond.base.retry") {
      const wantDay = utcDay();
      await sendSync(k, peer, edge);
      unref(setTimeout(() => { if (!s.closed && (!edge.base || edge.base.day < wantDay)) maybeProposeBase(k, edge, peer).catch(() => {}); }, 80));
      return;
    }
    if (h.t === "bond.base.accept") {
      const prop = baseCore(obj(h.base));
      if (prop.edge !== edge.genesis.edge || prop.n !== (edge.base ? edge.base.n : 0) + 1 || prop.day <= (edge.base ? edge.base.day : -1) || !dayOk(prop.day)) return;
      const full = Object.assign({}, prop, { sigA: lc(h.sigA), sigB: lc(h.sigB) });
      if (await verifyBase(edge.genesis, full)) await applySignedBase(k, edge, full);
      return;
    }
    if (h.t === "bond.line") { await ingestLine(k, edge, h.line, peer); return; }
    if (h.t === "bond.coord") return onCoordFrame(k, peer, h);
    if (h.t === "bond.hint") return onHintProbe(k, peer, h);
    if (h.t === "bond.hint.ok") return onHintOk(k, peer, h);
    if (h.t === "bond.probe") return onProbe(k, peer, h);
    if (h.t === "bond.probe.ok") return onProbeOk(k, peer, h);
    if (h.t === "bond.probe.no") return onProbeNo(k, peer, h);

    if (h.t === "bond.htlc.lock") {
      const hash = lc(h.h), now = nowMs();
      const failLock = (why) => {
        s.cancelled.set(hash, nowMs());
        saveRelays(k).catch(() => {});
        try { peer.send({ t: "bond.htlc.fail", edge: edge.genesis.edge, h: hash, why }); } catch {}
      };
      if (!(await hasOwnWord(k))) return failLock("Word not signed");
      const ing = await ingestLine(k, edge, h.line, peer);
      if (!ing.ok) return failLock(ing.why || "Rejected");
      const lk = activeLocksOf(edge, pub).find((x) => x.h === hash && x.k !== "pledge");
      if (!lk) {
        if (laneSets(edge, pub).settled.has(hash)) return;
        try { peer.send({ t: "bond.htlc.fail", edge: edge.genesis.edge, h: hash, why: "Missing lock" }); } catch {}
        return;
      }

      // Convert relative TTL into local expiry so peer clock skew (e.g. -10m) never breaks multi-hop flows.
      const inTtl = Number.isFinite(Number(h.ttl)) && Number(h.ttl) > 0
        ? Math.min(MAX_LOCK_TTL_MS, Math.floor(Number(h.ttl)))
        : Math.max(0, lk.exp - now);
      const localExp = now + inTtl;
      if (!edge.localExp) edge.localExp = {};
      edge.localExp[hash] = localExp;

      if (h.direct && /^[0-9a-f]{64}$/.test(h.pre || "")) {
        if (U().hex(await U().sha256(U().unhex(h.pre))) !== hash) return failLock("Bad preimage");
        s.invoices.set(hash, { h: hash, pre: h.pre, amt: Number(lk.amt), fromPub: pub, exp: localExp, flowId: str(h.flowId, 32), hops: 1, locked: true });
        await saveRelays(k);
        try { peer.send({ t: "bond.htlc.preimage", edge: edge.genesis.edge, h: hash, pre: h.pre }); } catch {}
        return;
      }
      const inv = s.invoices.get(hash);
      if (inv) {
        if (lk.amt < BigInt(inv.amt) || inTtl <= 1000) return failLock("Amount or expiry short");
        inv.fromPub = pub; inv.exp = localExp; inv.flowId = str(h.flowId, 32) || hash.slice(0, 16);
        inv.hops = Math.max(1, Number(h.hops) || 1); inv.locked = true;
        await saveRelays(k);
        try { peer.send({ t: "bond.htlc.preimage", edge: edge.genesis.edge, h: hash, pre: inv.pre }); } catch {}
        return;
      }
      if (s.activeRelays.has(hash)) return;
      if (s.cancelled.has(hash)) { try { peer.send({ t: "bond.htlc.fail", edge: edge.genesis.edge, h: hash, why: "Already ended" }); } catch {} return; }
      const route = s.relayRoutes.get(hash);
      if (!route || route.prevPub !== pub || lk.amt < route.inAmt) return failLock("Route expired");
      const holdProf = peerHoldLimit(k, pub, now);
      const outTtl = Math.min(inTtl - lockStepMs(k), holdProf.maxOutTtl);
      if (outTtl < lockMinMs(k)) return failLock("Expiry too tight");
      const outExp = now + outTtl;
      const nextEdge = s.edges.get(route.nextPub);
      const nextPeer = nextEdge && !nextEdge.faded && !nextEdge.paused && !nextEdge.moved
        ? ((route.nextPeer && route.nextPeer.authed && route.nextPeer) || livePeer(k, route.nextPub)) : null;
      if (!nextEdge || !nextPeer) return failLock("Next hop offline");
      const inC = computeEdge(edge, k.id.pubHex, now), nc = computeEdge(nextEdge, k.id.pubHex, now);
      if (route.outAmt < minRelayAmt(inC.limitIn, nc.limitOut)) return failLock("Below relay minimum");
      if (!relaySlotOk(k, pub, route.nextPub, nextEdge, now)) return failLock("Relay slots busy");
      if (!relayRoomOk(k, pub, inC.limitIn, nc.limitOut, route.outAmt, now)) return failLock("Relay room busy");
      if (minBig(nc.roomOut, nc.outPace) < route.outAmt) return failLock("Not enough room");

      s.activeRelays.set(hash, {
        h: hash, prevPub: pub, _prevPeer: peer, nextPub: route.nextPub, inAmt: Number(route.inAmt), outAmt: Number(route.outAmt),
        fee: Number(route.fee), inExp: localExp, outExp, startedAt: now, outTtl, pre: "", inSettled: false, outSettled: false,
      });
      await saveRelays(k);
      let outLine;
      try {
        outLine = await signBondLine(k, nextEdge, (cur) => ({
          out: cur.out, locks: [...(cur.locks || []), { h: hash, amt: Number(route.outAmt), exp: outExp }],
          born: cur.born, done: cur.done, drop: cur.drop,
        }));
      } catch (err) {
        s.activeRelays.delete(hash);
        await saveRelays(k);
        return failLock((err && err.message) || "Lock slots full");
      }
      if (!sendToPeer(k, route.nextPub, { t: "bond.htlc.lock", edge: nextEdge.genesis.edge, line: outLine, h: hash, ttl: outTtl, flowId: h.flowId, hops: h.hops }, nextPeer)) {
        await undoOutgoingLock(k, nextEdge, hash);
        s.activeRelays.delete(hash);
        await saveRelays(k);
        failLock("Next hop offline");
      }
      return;
    }
    if (h.t === "bond.htlc.preimage") { await handlePreimage(k, peer, lc(h.h), lc(h.pre)); return; }
    if (h.t === "bond.htlc.fail") {
      const hash = lc(h.h), why = str(h.why || "Flow failed", 120);
      const ps = s.pendingSends.get(hash), rl = s.activeRelays.get(hash);
      if ((ps && ps.settling) || (rl && rl.pre)) return;
      await undoOutgoingLock(k, edge, hash).catch(() => {});
      if (ps && !ps.settling) finishSend(k, hash, { ok: false, why });
      if (rl && rl.nextPub === pub && !rl.pre) {
        const fNow = nowMs();
        const fKind = /timed out/i.test(why) ? "timeout" : "fail";
        recordPeerHold(k, rl.prevPub, rl.outAmt, fKind, fNow - (rl.startedAt || fNow), rl.outTtl || lockBaseMs(k), fNow);
        s.cancelled.set(hash, fNow);
        const prevEdge = s.edges.get(rl.prevPub);
        if (prevEdge) sendToPeer(k, rl.prevPub, { t: "bond.htlc.fail", edge: prevEdge.genesis.edge, h: hash, why }, rl._prevPeer);
        s.activeRelays.delete(hash);
        await saveRelays(k);
      }
      return;
    }
    if (h.t === "bond.pledge") {
      const id = lc(h.h), ing = await ingestLine(k, edge, h.line, peer);
      if (!ing.ok) { s.cancelled.set(id, nowMs()); try { peer.send({ t: "bond.pledge.ack", h: id, ok: false, why: ing.why || "Rejected" }); } catch {} return; }
      const lk = activeLocksOf(edge, pub).find((x) => x.h === id && x.k === "pledge");
      if (!lk) { try { peer.send({ t: "bond.pledge.ack", h: id, ok: false, why: "Missing pledge lock" }); } catch {} return; }
      s.pledges.set(id, { id, from: pub, to: k.id.pubHex, amt: Number(lk.amt), exp: lk.exp, state: "active", ts: nowMs(), echo: "" });
      await savePledges(k);
      scheduleExpiry(k);
      try { peer.send({ t: "bond.pledge.ack", h: id, ok: true }); } catch {}
      return;
    }
    if (h.t === "bond.pledge.ack") {
      const ps = s.pendingSends.get("pledge:" + lc(h.h));
      if (ps) {
        s.pendingSends.delete("pledge:" + lc(h.h)); clearTimeout(ps.timer);
        if (h.ok) ps.resolve({ ok: true, id: lc(h.h), ms: nowMs() - ps.t0 });
        else { await undoOutgoingLock(k, edge, lc(h.h)).catch(() => {}); ps.resolve({ ok: false, why: str(h.why || "Pledge rejected", 120) }); }
      }
    }
  }

  // ---- peer connect hook & ledger watch (own-device Port sync + echo marks + words) ---------
  async function onPeer(k, peer) {
    if (!peer || !peer.authed || !peer.pub) return;
    const s = st(k);
    await s.ready;
    if (s.closed) return;
    const pub = lc(peer.pub);
    if (pub === k.id.pubHex) return; // own devices sync via standard Port selfMesh on key/<me>/bond/**

    const pendMove = s.renewMovePending.get(pub);
    if (pendMove) {
      try { peer.send({ t: "bond.renew.move.propose", id: pendMove.id, gen: pendMove.gen, sig: pendMove.sigMe, tid: k.id.traceid }); } catch {}
    }
    if (s.renewOut && pub !== s.renewOut.old && !s.renewOut.confirmed.includes(pub)) {
      if (s.renewOut.asked.includes(pub) || await isDirectPerson(k, pub)) {
        if (!s.renewOut.asked.includes(pub)) { s.renewOut.asked.push(pub); await saveRenewLocal(k); emitBond(k, { t: "kin" }); }
        const req = { v: 1, old: s.renewOut.old, new: s.renewOut.newPub, newTid: s.renewOut.newTid, ts: s.renewOut.ts };
        try { peer.send({ t: "bond.renew.req", req, sigNew: s.renewOut.sigNew, sigOld: s.renewOut.sigOld || "" }); } catch {}
      }
    }

    const edge = s.edges.get(pub);
    if (edge && edge.moved) return;
    if (!edge) { await tryOpenWith(k, peer); return; }
    if (edge.genesis && edge.genesis.from && s.renewOut && s.renewOut.old === edge.genesis.old) {
      try { peer.send({ t: "bond.renew.move.accept", id: "", gen: edge.genesis, sigA: edge.genesis.sigA, sigB: edge.genesis.sigB, tid: k.id.traceid }); } catch {}
    }
    if (peer.traceid && peer.traceid !== edge.tid) { edge.tid = str(peer.traceid, 120); edge.name = edge.tid.split("@")[0]; await saveEdge(k, edge); }
    if (edge.faded) return;
    const peerDay = utcDay();
    await sendSync(k, peer, edge);
    await initCoords(k);
    pruneMyLandmarks(k);
    const myC = await buildPeerCoordPayload(k, pub);
    if (myC.length) try { peer.send({ t: "bond.coord", coords: myC }); } catch {}
    recomputeCoords(k, false).catch(() => {});
    const activeInHashes = new Set(activeLocksOf(edge, pub).map((x) => x.h));
    for (const inv of s.invoices.values()) {
      if (inv.locked && inv.fromPub === pub && (inv.exp > nowMs() || activeInHashes.has(inv.h))) {
        try { peer.send({ t: "bond.htlc.preimage", edge: edge.genesis.edge, h: inv.h, pre: inv.pre }); } catch {}
      }
    }
    for (const rl of s.activeRelays.values()) {
      if (rl.pre && rl.prevPub === pub && !rl.inSettled && (rl.inExp > nowMs() || activeInHashes.has(rl.h))) {
        try { peer.send({ t: "bond.htlc.preimage", edge: edge.genesis.edge, h: rl.h, pre: rl.pre }); } catch {}
      }
    }
    // Re-send explicit releases on reconnect so cancelled locks never stick after disconnect/restart.
    for (const lk of activeLocksOf(edge, pub)) {
      if (s.cancelled.has(lk.h)) {
        try { peer.send({ t: "bond.htlc.fail", edge: edge.genesis.edge, h: lk.h, why: "Cancelled" }); } catch {}
      }
    }
    if (!edge.base || edge.base.day < peerDay) await maybeProposeBase(k, edge, peer);
    emitBond(k, { t: "state", pub });
  }

  async function onKeyLedgerChange(k, pathStr, pub, rec) {
    const s = st(k);
    if (s.closed || !rec) return;
    const segs = String(pathStr || "").split("\n");
    if (segs[0] !== "key" || segs.length < 5) return;
    const owner = lc(segs[2]), sub = segs[3], me = k.id.pubHex;
    if (lc(pub) !== owner) return;

    // For Port catch-up claims whose blob arrives later in port.want/port.blob, queue on hash
    // so the exact moment k.blobs.put stores it, we process it immediately (zero polling/backoff).
    if (rec.hash && (sub === "echo" || sub === "word" || (sub === "bond" && owner === me))) {
      if (!(await k.blobs.has(rec.hash))) {
        let list = s.pendingBlobs.get(rec.hash);
        if (!list) { list = []; s.pendingBlobs.set(rec.hash, list); }
        if (list.length < 8 && !list.some((x) => x.pathStr === pathStr && x.pub === pub)) {
          list.push({ pathStr, pub, rec });
        }
        return;
      }
    }

    // 1. Incoming echo mark signed by a bonded peer (via Live or Port catch-up; stranger echoes ignored)
    if (sub === "echo" && segs.length === 5 && rec.hash) {
      const who = lc(segs[4]);
      if (!PUB_RE.test(who) || owner === me || !s.edges.has(owner)) return;
      const body = await k.blobs.getJSON(rec.hash).catch(() => null);
      if (!body) return; // blob not fetched yet; will be verified once fetched
      const res = await R().verifyProof(body, { getBlob: (h) => k.blobs.get(h), now: nowMs() });
      if (!res.ok || res.who !== who) return;
      noteMark(k, who, owner, segs[1], rec.ts);
      await applyVerifiedProof(k, body, res, owner);
      return;
    }

    // 2. Signed word claim (own or peer's)
    if (sub === "word" && segs.length === 5 && rec.hash) {
      const rh = lc(segs[4]);
      if (!HASH_RE.test(rh) || s.words.has(owner + ":" + rh)) return;
      if (owner === me && s.selfWrite.has(pathStr + "\0" + rec.hash)) return;
      const body = await k.blobs.getJSON(rec.hash).catch(() => null);
      if (!body || s.words.has(owner + ":" + rh)) return;
      const w = { path: pathStr, pub: owner, hash: rec.hash, meta: rec.meta || "", ts: rec.ts, sig: rec.sig, body };
      if ((await R().verifyWordClaim(w, owner, rh)).ok) s.words.set(owner + ":" + rh, w);
      return;
    }

    // 3. Own-device private bond state synced via Port selfMesh (ignore our own local writes)
    if (sub === "bond" && owner === me) {
      if (rec.hash && s.selfWrite.has(pathStr + "\0" + rec.hash)) return;
      if (segs[4] === "edge" && segs.length === 6 && rec.hash) {
        const peerPub = lc(segs[5]);
        const raw = await k.blobs.getJSON(rec.hash).catch(() => null);
        if (!raw || !raw.genesis || !(await verifyGenesis(raw.genesis))) return;
        let edge = s.edges.get(peerPub);
        if (!edge) {
          edge = Object.assign({ lanes: {}, hist: {} }, raw);
          s.edges.set(peerPub, edge);
          s.byEdgeId.set(edge.genesis.edge, peerPub);
          // Attach any lane claims that synced via Port before this edge claim arrived.
          const preLanes = [];
          await k.ledger.each([...bondRoot(k), "lane", edge.genesis.edge], (lcClaim) => {
            if (lcClaim.pub === me && lcClaim.hash) preLanes.push(lcClaim);
          });
          for (const lcClaim of preLanes) {
            const ln = await k.blobs.getJSON(lcClaim.hash).catch(() => null);
            if (ln && ln.lane && (!edge.lanes[ln.lane] || ln.seq > edge.lanes[ln.lane].seq)) {
              await ingestLine(k, edge, ln, null, true);
            }
          }
          if (k.trust) k.trust.invalidateTagIndex();
        } else {
          if (raw.base && raw.base.n > (edge.base ? edge.base.n : 0) && await verifyBase(edge.genesis, raw.base)) {
            await applySignedBase(k, edge, raw.base);
          }
          if (raw.faded && !edge.faded) { edge.faded = true; edge.echo = raw.echo || edge.echo; }
          if (raw.moved && !edge.moved) { edge.moved = true; edge.movedTo = raw.movedTo || ""; edge.movedAt = raw.movedAt || 0; }
          if (raw.myCap != null) edge.myCap = raw.myCap;
          if (raw.theirCap != null) edge.theirCap = raw.theirCap;
          if (raw.myPace !== undefined) edge.myPace = raw.myPace;
          if (raw.theirPace !== undefined) edge.theirPace = raw.theirPace;
          edge.paused = !!raw.paused;
        }
        emitBond(k, { t: "state", pub: peerPub });
      } else if (segs[4] === "lane" && segs.length === 7 && rec.hash) {
        const peerPub = s.byEdgeId.get(segs[5]), edge = peerPub && s.edges.get(peerPub);
        if (!edge) return;
        const line = await k.blobs.getJSON(rec.hash).catch(() => null);
        if (line && (!edge.lanes[line.lane] || line.seq > edge.lanes[line.lane].seq)) {
          await ingestLine(k, edge, line, null, true);
        }
      } else if (segs[4] === "history" && (segs.length === 5 || segs.length === 6) && rec.hash) {
        const raw = await k.blobs.getJSON(rec.hash).catch(() => null);
        if (!raw || typeof raw !== "object") return;
        const devKey = segs.length === 6 ? segs[5] : "_legacy";
        if (devKey === ensureDevId(k)) return;
        s.peerHistories.set(devKey, raw);
        rebuildMergedHistory(k);
      } else if (segs[4] === "allow" && segs.length === 7 && rec.hash) {
        const raw = await k.blobs.getJSON(rec.hash).catch(() => null);
        if (!raw || typeof raw !== "object") return;
        const appKey = segs[5], devKey = segs[6];
        let byDev = s.appAllows.get(appKey);
        if (!byDev) { byDev = new Map(); s.appAllows.set(appKey, byDev); }
        byDev.set(devKey, raw);
      }
    }
  }
  function mergeHistory(k, raw, devKey) {
    const s = st(k);
    s.peerHistories.set(devKey || "_legacy", raw);
    rebuildMergedHistory(k);
  }

  // ---- OS confirmations (neutral factual text, no advice; per-device allow sum on read) -----
  async function readAppAllowanceState(k, appKey, today) {
    const s = st(k), myDev = ensureDevId(k), safeApp = String(appKey || "").replace(/\n/g, "_");
    let byDev = s.appAllows.get(safeApp);
    if (!byDev) { byDev = new Map(); s.appAllows.set(safeApp, byDev); }
    const localRec = obj(await k.local.get(["bond", "allow", appKey]).catch(() => null));
    if (localRec.day === today || Number.isFinite(localRec.cap)) {
      const cur = byDev.get(myDev);
      if (!cur || (Number(localRec.spent) || 0) > (Number(cur.spent) || 0) || (Number(localRec.capTs) || 0) > (Number(cur.capTs) || 0)) {
        byDev.set(myDev, Object.assign({ day: localRec.day, spent: Number(localRec.spent) || 0, cap: localRec.cap, capTs: Number(localRec.capTs) || 0 }, localRec));
      }
    }
    let totalSpent = 0, ownSpent = 0, remembered = null, bestCapTs = -1;
    for (const [dev, rec] of byDev) {
      if (!rec || typeof rec !== "object") continue;
      const dSpent = rec.day === today ? (Number(rec.spent) || 0) : 0;
      totalSpent += dSpent;
      if (dev === myDev) ownSpent = dSpent;
      if (Number.isFinite(rec.cap) && rec.cap >= 0) {
        const ts = Number(rec.capTs) || 0;
        if (ts > bestCapTs || (ts === bestCapTs && (remembered == null || rec.cap > remembered))) {
          bestCapTs = ts; remembered = rec.cap;
        }
      }
    }
    return { totalSpent, ownSpent, remembered, bestCapTs };
  }
  async function confirmAppSpend(k, callerSegs, sendAmt) {
    if (!Array.isArray(callerSegs) || !callerSegs.length) return { ok: true };
    const appKey = callerSegs.join("/"), appName = callerSegs[callerSegs.length - 1] || appKey, today = utcDay();
    ensureTodayStats(k);
    const { totalSpent, ownSpent, remembered } = await readAppAllowanceState(k, appKey, today);
    const allowance = Math.max(remembered != null ? remembered : 0, Math.max(0, Number(st(k).todayStats.growth) || 0));
    const nextSpent = totalSpent + sendAmt;
    if (nextSpent <= allowance) return { ok: true, appKey, today, ownSpent, totalSpent, cap: remembered, capRaised: false };
    const tp = (u) => (u / UNIT_N).toFixed(u % UNIT_N === 0 ? 0 : 2) + " TP";
    const prompt = `${appName} requests sending ${tp(sendAmt)}. Current daily allowance: ${tp(allowance)}.`;
    let raise = false;
    if (typeof k._bondConfirm === "function") {
      const ans = await k._bondConfirm({ kind: "spend", app: appKey, name: appName, amt: sendAmt, allowance, prompt });
      if (!ans) return { ok: false, why: "Cancelled" };
      raise = ans === "raise";
    } else if (L().ui && typeof L().ui.choice === "function") {
      const pick = await L().ui.choice(prompt, [{ id: "once", label: "Send once" }, { id: "raise", label: "Send and raise allowance" }, { id: "no", label: "Cancel" }]);
      if (pick !== "once" && pick !== 0 && pick !== "raise" && pick !== 1) return { ok: false, why: "Cancelled" };
      raise = pick === "raise" || pick === 1;
    } else if (L().ui && typeof L().ui.confirm === "function") {
      if (!(await L().ui.confirm(prompt))) return { ok: false, why: "Cancelled" };
    } else return { ok: false, why: "Confirmation required" };
    return { ok: true, appKey, today, ownSpent, totalSpent, cap: raise ? nextSpent : remembered, capRaised: raise };
  }
  async function commitAppSpend(k, info, sendAmt) {
    if (!info || !info.appKey) return;
    const s = st(k), myDev = ensureDevId(k), safeApp = String(info.appKey).replace(/\n/g, "_");
    const rec = {
      v: 1, app: info.appKey, dev: myDev, day: info.today,
      spent: (Number(info.ownSpent) || 0) + sendAmt,
      cap: info.cap, capTs: info.capRaised ? nowMs() : (info.cap != null ? nowMs() : 0),
    };
    let byDev = s.appAllows.get(safeApp);
    if (!byDev) { byDev = new Map(); s.appAllows.set(safeApp, byDev); }
    byDev.set(myDev, rec);
    await k.local.set(["bond", "allow", info.appKey], rec).catch(() => {});
    await writePath(k, allowPath(k, info.appKey, myDev), () => rec, "bond-allow").catch(() => {});
  }
  async function confirmOS(k, hookName, info) {
    if (typeof k[hookName] === "function") return !!(await k[hookName](info));
    if (hookName !== "_bondConfirm" && typeof k._bondConfirm === "function") return !!(await k._bondConfirm(info));
    const ui = L() && L().ui;
    if (ui && typeof ui.confirm === "function") return !!(await ui.confirm(info.prompt));
    if (ui && typeof ui.choice === "function") {
      const pick = await ui.choice(info.prompt, [{ id: "yes", label: "Confirm" }, { id: "no", label: "Cancel" }]);
      return pick === "yes" || pick === 0;
    }
    return false;
  }

  // ---- public service API -------------------------------------------------------------------
  async function view(k) {
    const s = st(k), now = nowMs(), today = utcDay(now);
    ensureTodayStats(k, now);
    const bonds = [];
    let free = 0n;
    for (const [pub, edge] of s.edges) {
      if (edge.moved) continue;
      const c = computeEdge(edge, k.id.pubHex, now);
      const state = edge.faded ? "faded" : edge.paused ? "paused" : livePeer(k, pub) ? "live" : "away";
      if (!edge.faded && !edge.paused) free += c.roomOut;
      bonds.push({
        pub, tid: edge.tid || "", name: edge.name || (edge.tid ? edge.tid.split("@")[0] : pub.slice(0, 8)),
        n: c.n, day: edge.base && edge.base.day >= 0 ? edge.base.day : edge.genesis.day,
        first: edge.genesis.first != null ? edge.genesis.first : edge.genesis.day,
        limit: Number(c.limit), cap: Number(c.myCap), net: Number(c.net),
        rooms: { out: Number(c.roomOut), in: Number(c.roomIn) },
        excess: Number(c.excess), synced: !edge.syncMissing,
        pace: Number(c.outPace), myPace: edge.myPace == null ? null : Number(edge.myPace),
        state, echo: edge.echo || "", grid: shiftGrid(edge.gridDay, edge.gridBits, today).gridBits,
      });
    }
    const freeNum = Number(free);
    const series = s.series.filter((p) => p.day < today).slice(-SERIES_MAX);
    series.push({ day: today, free: freeNum });
    const echoes = [...s.echoes.values()].sort((a, b) => b.ts - a.ts).map((e) => {
      const mMap = s.echoMarks.get(e.who);
      let bondMarks = 0;
      if (mMap) for (const mp of mMap.keys()) if (s.edges.has(mp) && !s.edges.get(mp).moved) bondMarks++;
      return {
        id: e.id, who: e.who, tid: e.tid || "", kind: e.kind, ts: e.ts,
        rule: e.rule || { name: R().SHIPPED_RULE.name, path: R().SHIPPED_PATH.slice(), hash: shippedHashCache },
        check: e.check | 0, marks: bondMarks,
      };
    });
    const ts = s.todayStats;
    return {
      now, me: { pub: k.id.pubHex, tid: k.id.traceid },
      word: { signed: await hasOwnWord(k) },
      policy: Object.assign({}, s.policy),
      free: freeNum, today: (Number(ts.growth) || 0) + (Number(ts.inAmt) || 0) - (Number(ts.outAmt) || 0),
      bonds, series, flows: s.flows.slice(0, FLOWS_MAX), gains: s.gains.slice(0, GAINS_MAX), echoes,
    };
  }

  async function word(k, p) {
    const o = obj(p), s = st(k), shippedHash = await getShippedHash();
    if (o.adopt === false && o.rule && HASH_RE.test(lc(o.rule.hash))) {
      const rh = lc(o.rule.hash);
      s.adopted.delete(rh); s.refused.add(rh);
      await saveAdopted(k);
      return { ok: true, hash: rh, adopted: false };
    }
    if (o.adopt === true && o.rule && HASH_RE.test(lc(o.rule.hash))) {
      const rh = lc(o.rule.hash);
      s.refused.delete(rh); s.adopted.add(rh);
      await saveAdopted(k);
      return { ok: true, hash: rh, adopted: true };
    }
    if (o.sign) {
      const resolved = await resolveRuleBody(k, o.rule);
      if (!resolved) return { ok: false, why: "Rule not found or invalid" };
      const existing = await loadWordFromLedger(k, k.id.pubHex, resolved.hash);
      if (existing) {
        s.refused.delete(resolved.hash); s.adopted.add(resolved.hash); await saveAdopted(k);
        return { ok: true, signed: true, hash: resolved.hash, path: resolved.path, ts: existing.ts };
      }
      const appLabel = Array.isArray(o._by) && o._by.length ? "/" + o._by.join("/") : "This device";
      const prompt = [
        `${appLabel} requests signing a rule word.`,
        `Rule: ${resolved.body.name}${resolved.path.length ? " (/" + resolved.path.join("/") + ")" : ""}`,
        `Hash: ${resolved.hash}`,
        R().describeRule(resolved.body),
        `Statement: ${R().WORD_TEXT}`,
      ].join("\n\n");
      const ok = await confirmOS(k, "_bondConfirmWord", { kind: "word", app: appLabel, rule: resolved, prompt });
      if (!ok) return { ok: false, why: "Cancelled" };
      const body = { v: 1, rule: resolved.hash, path: resolved.path, text: R().WORD_TEXT };
      const claim = await k.db.writeJSON(wordPath(k, resolved.hash), body, { kind: "bond-word" });
      const wc = { path: claim.path, pub: claim.pub, hash: claim.hash, meta: claim.meta || "", ts: claim.ts, sig: claim.sig, body };
      s.words.set(k.id.pubHex + ":" + resolved.hash, wc);
      if (resolved.body) s.ownWordRules.set(resolved.hash, resolved.body);
      s.refused.delete(resolved.hash); s.adopted.add(resolved.hash);
      await saveAdopted(k);
      emitBond(k, { t: "word", hash: resolved.hash, path: resolved.path });
      if (resolved.hash === shippedHash) tryOpenOnline(k).catch(() => {});
      return { ok: true, signed: true, hash: resolved.hash, path: resolved.path, ts: claim.ts };
    }

    // Read-only listing: shipped rule + any rules we signed or adopted
    const rules = [], seen = new Set();
    const addRule = async (rPath, rHash) => {
      const rh = lc(rHash);
      if (seen.has(rh)) return;
      seen.add(rh);
      const w = await loadWordFromLedger(k, k.id.pubHex, rh);
      const resolved = await resolveRuleBody(k, { path: rPath, hash: rh });
      rules.push({
        path: (resolved && resolved.path) || rPath || [],
        hash: rh,
        name: (resolved && resolved.body && resolved.body.name) || "",
        signed: !!w,
        ts: w ? w.ts : 0,
      });
    };
    await addRule(R().SHIPPED_PATH, shippedHash);
    for (const rh of s.adopted) await addRule([], rh);
    await k.ledger.each([...keyHome(k), "word"], async (c) => {
      if (c.pub !== k.id.pubHex || !c.hash) return;
      const segs = String(c.path || "").split("\n");
      if (segs.length === 5 && HASH_RE.test(lc(segs[4]))) {
        const body = await k.blobs.getJSON(c.hash).catch(() => null);
        await addRule((body && body.path) || [], lc(segs[4]));
      }
    });
    return { signed: await hasOwnWord(k), rules };
  }

  async function quote(k, p) {
    const o = obj(p), to = lc(o.to), amt = Math.floor(Number(o.amt));
    if (!(await hasOwnWord(k))) return { ok: false, why: "Sign the rule word first" };
    if (!PUB_RE.test(to)) return { ok: false, why: "Need recipient key" };
    if (to === k.id.pubHex) return { ok: false, why: "Cannot send to self" };
    if (!nonNegInt(amt) || amt <= 0) return { ok: false, why: "Need amount" };
    const s = st(k), now = nowMs();
    if (s.echoes.has(to)) return { ok: false, why: "Identity faded" };

    const maxHops = Math.min(PROBE_TTL_MAX + 1, Math.max(1, Math.floor(Number(o.maxHops) || s.policy.maxHops || PROBE_TTL_MAX)));
    const maxFeePct = Number.isFinite(Number(o.maxFeePct)) && Number(o.maxFeePct) >= 0 ? Number(o.maxFeePct) : s.policy.maxFeePct;
    const limits = { maxHops, maxFeePct };

    const direct = s.edges.get(to);
    if (direct && !direct.moved) {
      if (direct.faded) return { ok: false, why: "Bond faded" };
      if (direct.paused) return { ok: false, why: "Bond paused" };
      const c = computeEdge(direct, k.id.pubHex, now);
      if (BigInt(amt) > c.roomOut) return { ok: false, why: "Not enough room" };
      if (BigInt(amt) > c.outPace) return { ok: false, why: "Daily pace reached" };
      const id = randHex(8), hops = [{ pub: to, step: 0, fee: 0, signed: true }], steps = [{ fee: 0, signed: true }];
      s.quotes.set(id, { id, direct: true, to, amt, fee: 0, send: amt, hops, nextPub: to, ts: now });
      unref(setTimeout(() => s.quotes.delete(id), QUOTE_TTL_MS));
      return { ok: true, id, amt, fee: 0, feePct: 0, send: amt, hops, steps, hopCount: 1, signedCount: 1, limits, ms: 0 };
    }
    if (direct && direct.moved) return { ok: false, why: "Bond moved" };

    const ttl = Math.min(PROBE_TTL_MAX, Math.max(1, Math.floor(Number(o.ttl) || PROBE_TTL_DEF)));
    const maxFee = o.maxFee != null && nonNegInt(Math.floor(Number(o.maxFee))) ? Math.floor(Number(o.maxFee)) : null;
    let targets = null, meetId = "";
    if (o.routeHint && await verifyRouteHint(o.routeHint, to, now)) {
      targets = o.routeHint.targets;
      meetId = lc(o.routeHint.meet);
    } else if (targetsShapeOk(o.targets)) {
      targets = o.targets;
    } else if (coordShapeOk(o.toCoord)) {
      targets = [o.toCoord];
    } else if (s.peerCoords.get(to)) {
      targets = [s.peerCoords.get(to)];
    }
    if (targets) {
      targets = targets.map((arr) => arr.filter((c) => c && c.root !== to)).filter((arr) => arr.length > 0);
      if (!targets.length) targets = null;
    }
    const amtBig = BigInt(amt), cands = [];
    for (const [pub, edge] of s.edges) {
      if (edge.faded || edge.paused || edge.moved) continue;
      const peer = livePeer(k, pub);
      if (!peer) continue;
      const c = computeEdge(edge, k.id.pubHex, now), avail = minBig(c.roomOut, c.outPace);
      if (avail >= amtBig) cands.push({ pub, peer, avail, direct: pub === to ? 1 : 0 });
    }
    if (!cands.length) return { ok: false, why: "No online bond with room" };

    const runAttempt = async (prevId) => {
      const probeId = randHex(8);
      const toTag = await probeToTag(probeId, to);
      const meetTag = meetId ? await probeMeetTag(probeId, meetId) : "";
      const nowA = nowMs();
      s.probeSeen.set(probeId, nowA);
      const excludePubs = prevId && s.probeFailed.has(prevId) ? s.probeFailed.get(prevId).pubs : null;
      let fan = null;
      if (meetId && !prevId) {
        const m = s.meetTable.get(meetId);
        if (m && m.exp > nowA && m.hops <= ttl) {
          const mc = cands.find((x) => x.pub === m.nextPub);
          if (mc) fan = [mc];
        }
      }
      if (!fan) {
        const probeSeed = parseInt(probeId.slice(0, 8), 16) >>> 0;
        fan = pickDirectedFanout(cands, s, targets, { probeSeed, excludePubs });
      }
      if (!fan.length) return { ok: false, probeId, refusedLimit: false, why: "No route with room" };
      const frame = {
        t: "bond.probe", id: probeId, toTag, amt, ttl,
        meetTag: meetTag || undefined, prevId: prevId || undefined,
        targets: targets && targets.length > 1 ? targets : undefined,
        toCoord: targets && targets.length === 1 ? targets[0] : undefined,
      };
      return new Promise((resolve) => {
        const orig = {
          to, amt, t0: nowA, maxHops, maxFeePct, maxFee, refusedLimit: false,
          answers: [], pending: new Set(fan.map((x) => x.pub)), collectTimer: 0, done: false,
          finish() {
            if (this.done) return;
            this.done = true; clearTimeout(this.waitTimer); clearTimeout(this.collectTimer);
            s.originProbes.delete(probeId);
            if (!this.answers.length) {
              return resolve({ ok: false, probeId, refusedLimit: this.refusedLimit, why: this.refusedLimit ? "Route exceeds hop or fee limit" : "No route with room" });
            }
            this.answers.sort((a, b) => (a.fee - b.fee) || (a.hops.length - b.hops.length) || (a.ms - b.ms));
            const best = this.answers[0], qid = randHex(8);
            s.quotes.set(qid, { id: qid, direct: false, to, amt, fee: best.fee, send: best.send, hops: best.hops, h: best.h, nextPub: best.nextPub, nextPeer: best.nextPeer, ts: nowMs() });
            unref(setTimeout(() => s.quotes.delete(qid), QUOTE_TTL_MS));
            const feePct = amt > 0 ? +((best.fee * 100) / amt).toFixed(4) : 0;
            const steps = best.hops.map((x) => ({ fee: x.fee, signed: false }));
            resolve({ ok: true, id: qid, amt, fee: best.fee, feePct, send: best.send, hops: best.hops, steps, hopCount: best.hops.length, signedCount: 0, limits, ms: best.ms });
          },
        };
        orig.waitTimer = unref(setTimeout(() => orig.finish(), QUOTE_WAIT_MS));
        s.originProbes.set(probeId, orig);
        for (const c of fan) broadcastToPeer(k, c.pub, frame);
      });
    };

    const a1 = await runAttempt("");
    if (a1.ok) return a1;
    if (o.noRetry) return { ok: false, why: a1.why };
    const a2 = await runAttempt(a1.probeId);
    if (a2.ok) return a2;
    return { ok: false, why: (a1.refusedLimit || a2.refusedLimit) ? "Route exceeds hop or fee limit" : a2.why };
  }

  async function send(k, p) {
    if (!(await hasOwnWord(k))) return { ok: false, why: "Sign the rule word first" };
    const o = obj(p), s = st(k), t0 = nowMs();
    let q = o.quote ? s.quotes.get(String(o.quote)) : null;
    if (q && (q.to !== lc(o.to || q.to) || (o.amt != null && Number(o.amt) !== q.amt))) q = null;
    if (!q) {
      const qr = await quote(k, { to: o.to, amt: o.amt, ttl: o.ttl, maxHops: o.maxHops, maxFeePct: o.maxFeePct, maxFee: o.maxFee, toCoord: o.toCoord, routeHint: o.routeHint });
      if (!qr.ok) return qr;
      q = s.quotes.get(qr.id);
    }
    if (!q) return { ok: false, why: "Quote expired" };
    s.quotes.delete(q.id);

    const allow = await confirmAppSpend(k, o._by, q.send);
    if (!allow.ok) return allow;
    const edge = s.edges.get(q.nextPub);
    if (!edge || edge.faded || edge.moved) return { ok: false, why: edge && edge.moved ? "Bond moved" : "Bond faded" };
    if (edge.paused) return { ok: false, why: "Bond paused" };
    const peer = await reachBonded(k, edge, 3000);
    if (!peer) return { ok: false, why: "Peer offline" };
    const c = computeEdge(edge, k.id.pubHex);
    if (BigInt(q.send) > c.roomOut) return { ok: false, why: "Not enough room" };
    if (BigInt(q.send) > c.outPace) return { ok: false, why: "Daily pace reached" };
    if (activeLocksOf(edge, k.id.pubHex).length >= LOCKS_MAX) return { ok: false, why: "Bond lock slots full" };

    const flowId = randHex(8);
    let h = q.h, directPre = "";
    if (q.direct) { directPre = randHex(32); h = U().hex(await U().sha256(U().unhex(directPre))); }
    const ttl = q.direct ? directLockMs(k) : lockBaseMs(k) + Math.max(0, q.hops.length - 1) * lockStepMs(k);
    const exp = nowMs() + ttl;
    const route = (q.hops || []).map((x) => (x.pub ? { pub: x.pub, fee: x.fee } : { fee: x.fee }));

    s.sending.set(h, { h, id: flowId, to: q.to, amt: q.amt, fee: q.fee, hops: q.hops.length, route, nextPub: q.nextPub });
    await saveRelays(k);
    let line;
    try {
      line = await signBondLine(k, edge, (cur) => ({
        out: cur.out, locks: [...(cur.locks || []), { h, amt: q.send, exp }], born: cur.born, done: cur.done, drop: cur.drop,
      }));
    } catch (err) {
      s.sending.delete(h);
      await saveRelays(k);
      return { ok: false, why: (err && err.message) || "Bond lock slots full" };
    }
    const res = await new Promise((resolve) => {
      const timer = setTimeout(async () => {
        const ps = s.pendingSends.get(h);
        if (ps && ps.settling) return;
        await undoOutgoingLock(k, edge, h).catch(() => {});
        if (!(ps && ps.settling)) finishSend(k, h, { ok: false, why: "Timed out" });
      }, Math.max(1000, ttl + 500));
      s.pendingSends.set(h, { id: flowId, to: q.to, amt: q.amt, fee: q.fee, send: q.send, hops: q.hops.length, route, nextPub: q.nextPub, t0, resolve, timer });
      const frame = q.direct
        ? { t: "bond.htlc.lock", edge: edge.genesis.edge, line, h, ttl, direct: true, pre: directPre, flowId, hops: 1 }
        : { t: "bond.htlc.lock", edge: edge.genesis.edge, line, h, ttl, flowId, hops: q.hops.length };
      if (!sendToPeer(k, q.nextPub, frame, q.nextPeer || peer)) { undoOutgoingLock(k, edge, h).catch(() => {}); finishSend(k, h, { ok: false, why: "Peer offline" }); }
    });
    if (res.ok) await commitAppSpend(k, allow, q.send);
    return res;
  }

  async function setCap(k, p) {
    const o = obj(p), pub = lc(o.pub), edge = st(k).edges.get(pub);
    if (!edge || edge.moved) throw new Error("No bond with that key");
    if (edge.faded) throw new Error("Bond faded");
    const cap = Math.max(0, Math.min(DEFAULT_CAP_N, Math.floor(Number(o.cap))));
    if (!Number.isFinite(cap)) throw new Error("Bad cap");
    edge.myCap = cap;
    await saveEdge(k, edge);
    broadcastToPeer(k, pub, { t: "bond.cap", edge: edge.genesis.edge, cap });
    emitBond(k, { t: "state", pub });
    return { ok: true, pub, cap };
  }
  async function setPace(k, p) {
    const o = obj(p), pub = lc(o.pub), edge = st(k).edges.get(pub);
    if (!edge || edge.moved) throw new Error("No bond with that key");
    if (edge.faded) throw new Error("Bond faded");
    const pace = o.pace == null ? null : Math.min(DEFAULT_CAP_N, Math.floor(Number(o.pace)));
    if (pace !== null && !nonNegInt(pace)) throw new Error("Bad pace");
    edge.myPace = pace;
    await saveEdge(k, edge);
    broadcastToPeer(k, pub, { t: "bond.cap", edge: edge.genesis.edge, pace });
    emitBond(k, { t: "state", pub });
    return { ok: true, pub, pace };
  }
  async function setPause(k, p) {
    const o = obj(p), pub = lc(o.pub), edge = st(k).edges.get(pub);
    if (!edge || edge.moved) throw new Error("No bond with that key");
    if (edge.faded) throw new Error("Bond faded");
    edge.paused = !!o.on;
    await saveEdge(k, edge);
    emitBond(k, { t: "state", pub });
    return { ok: true, pub, paused: edge.paused };
  }

  async function echoInspect(k, p) {
    const key = lc(obj(p).id || obj(p).who || (typeof p === "string" ? p : ""));
    if (!key) return null;
    const s = st(k), who = s.echoById.get(key) || key, rec = s.echoes.get(who);
    if (!rec) return null;
    const live = await R().verifyProof(rec.proof, { getBlob: (h) => k.blobs.get(h), now: nowMs() });
    const edge = s.edges.get(rec.who), mMap = s.echoMarks.get(rec.who);
    const marks = mMap ? [...mMap.values()].sort((a, b) => a.ts - b.ts) : [];
    return {
      id: live.id || rec.id, who: live.who || rec.who, tid: (edge && edge.tid) || rec.tid || "",
      kind: live.kind, ok: live.ok, a: live.a, b: live.b, lines: live.lines,
      rule: Object.assign({}, live.rule, { check: live.check }), marks, steps: live.steps,
    };
  }
  async function reportEcho(k, p) {
    const o = obj(p);
    let proof = o.proof || null;
    if (!proof && o.rule && Array.isArray(o.lines)) {
      const rHash = lc(o.rule.hash || (o.rule.body ? await R().ruleHash(o.rule.body) : ""));
      const who = o.lines[0] && lc(o.lines[0].by);
      const wordClaim = o.word || (who && rHash ? await loadWordFromLedger(k, who, rHash) : null);
      proof = await R().buildProof({ rulePath: o.rule.path || [], ruleBody: o.rule.body, ruleHash: rHash, check: o.check | 0, lines: o.lines, word: wordClaim });
    } else if (!proof && o.a && o.b) {
      // Shorthand for built-in shipped bond rules (split = check 0, rewind = check 1)
      const checkIdx = o.a.seq === o.b.seq ? 0 : 1;
      const rHash = await getShippedHash();
      const who = lc(o.a.by);
      const wordClaim = o.word || (PUB_RE.test(who) ? await loadWordFromLedger(k, who, rHash) : null);
      proof = await R().buildProof({ rulePath: R().SHIPPED_PATH, ruleBody: R().SHIPPED_RULE, ruleHash: rHash, check: checkIdx, lines: [o.a, o.b], word: wordClaim });
    }
    if (!proof) return { ok: false, why: "Need proof" };
    const res = await R().verifyProof(proof, { getBlob: (h) => k.blobs.get(h), now: nowMs() });
    if (!res.ok) return { ok: false, why: "Invalid proof", steps: res.steps };
    if (!(await isRuleAdopted(k, res.rule.hash))) return { ok: false, why: "Rule not adopted", id: res.id, rule: res.rule, steps: res.steps };
    const applied = await applyVerifiedProof(k, proof, res, "");
    if (!applied) return { ok: false, why: "Unknown person", id: res.id, who: res.who };
    return { ok: true, id: res.id, who: res.who, kind: res.kind, rule: res.rule, check: res.check, steps: res.steps };
  }

  async function signAppLine(k, p) {
    const o = obj(p), suffix = String(o.realm || "").trim();
    if (!REALM_SUFFIX_RE.test(suffix) || suffix.includes("..")) throw new Error("Bad realm suffix");
    if (o.body === undefined) throw new Error("Need body");
    const caller = Array.isArray(o._by) && o._by.length ? o._by.join("/") : "local";
    return signOwnLine(k, "app/" + caller + "/" + suffix, o.body);
  }

  async function pledge(k, p) {
    if (!(await hasOwnWord(k))) return { ok: false, why: "Sign the rule word first" };
    const o = obj(p), to = lc(o.to), amt = Math.floor(Number(o.amt)), feeAmt = Math.floor(Number(o.fee) || 0);
    const ttl = Math.max(500, Math.min(30 * DAY_MS, Math.floor(Number(o.ttl) || 3600000)));
    if (!PUB_RE.test(to)) return { ok: false, why: "Need host key" };
    if (!nonNegInt(amt) || amt <= 0) return { ok: false, why: "Need pledge amount" };
    const s = st(k), edge = s.edges.get(to);
    if (!edge || edge.moved) return { ok: false, why: "Need direct bond with host" };
    if (edge.faded) return { ok: false, why: "Bond faded" };
    if (edge.paused) return { ok: false, why: "Bond paused" };
    const allow = await confirmAppSpend(k, o._by, amt + Math.max(0, feeAmt));
    if (!allow.ok) return allow;
    let feeId = "";
    if (feeAmt > 0) {
      const fr = await send(k, { to, amt: feeAmt });
      if (!fr.ok) return { ok: false, why: "Fee failed: " + (fr.why || "") };
      feeId = fr.id;
    }
    const peer = await reachBonded(k, edge, 3000);
    if (!peer) return { ok: false, why: "Host offline" };
    const c = computeEdge(edge, k.id.pubHex);
    if (BigInt(amt) > c.roomOut) return { ok: false, why: "Not enough room" };
    if (BigInt(amt) > c.outPace) return { ok: false, why: "Daily pace reached" };
    if (activeLocksOf(edge, k.id.pubHex).length >= LOCKS_MAX) return { ok: false, why: "Bond lock slots full" };

    const id = randHex(32), exp = nowMs() + ttl, t0 = nowMs();
    let line;
    try {
      line = await signBondLine(k, edge, (cur) => ({
        out: cur.out, locks: [...(cur.locks || []), { h: id, amt, exp, k: "pledge" }], born: cur.born, done: cur.done, drop: cur.drop,
      }));
    } catch (err) {
      return { ok: false, why: (err && err.message) || "Bond lock slots full" };
    }
    const ack = await new Promise((resolve) => {
      const timer = unref(setTimeout(async () => {
        await undoOutgoingLock(k, edge, id).catch(() => {});
        s.pendingSends.delete("pledge:" + id);
        resolve({ ok: false, why: "Timed out" });
      }, 5000));
      s.pendingSends.set("pledge:" + id, { t0, resolve, timer });
      if (peer.send({ t: "bond.pledge", edge: edge.genesis.edge, line, h: id }) === false) {
        clearTimeout(timer); s.pendingSends.delete("pledge:" + id);
        undoOutgoingLock(k, edge, id).catch(() => {});
        resolve({ ok: false, why: "Host offline" });
      }
    });
    if (!ack.ok) return ack;
    s.pledges.set(id, { id, from: k.id.pubHex, to, amt, exp, state: "active", ts: nowMs(), echo: "" });
    await savePledges(k);
    await commitAppSpend(k, allow, amt + Math.max(0, feeAmt));
    return { ok: true, id, feeId: feeId || undefined, amt, exp, ms: ack.ms };
  }
  async function claimPledge(k, p) {
    const o = obj(p), id = lc(o.id), s = st(k), pl = s.pledges.get(id);
    if (!pl || pl.to !== k.id.pubHex) return { ok: false, why: "No such pledge" };
    if (pl.state === "claimed") return { ok: true, id, from: pl.from, amt: pl.amt, echo: pl.echo };
    if (pl.state !== "active" || nowMs() >= pl.exp) return { ok: false, why: "Pledge expired" };
    let rec = null;
    if (o.proof || (o.rule && o.lines) || (o.a && o.b)) {
      const r = await reportEcho(k, o);
      if (r.ok && r.who === pl.from) rec = s.echoes.get(pl.from);
    } else {
      const existing = s.echoes.get(pl.from);
      if (existing) {
        const live = await R().verifyProof(existing.proof, { getBlob: (h) => k.blobs.get(h), now: nowMs() });
        if (live.ok && live.who === pl.from) rec = existing;
      }
    }
    if (!rec) return { ok: false, why: "Need valid echo proof" };
    pl.state = "claimed"; pl.echo = rec.id;
    await savePledges(k);
    return { ok: true, id, from: pl.from, amt: pl.amt, echo: rec.id };
  }
  async function entry(k, p) {
    if (!(await hasOwnWord(k))) return { ok: false, why: "Host has not signed rule word" };
    const o = obj(p), from = lc(o.from);
    if (!PUB_RE.test(from)) return { ok: false, why: "Need player key" };
    const s = st(k), ec = s.echoes.get(from);
    if (ec) return { ok: false, from, faded: true, echo: ec.id, fee: null, pledge: null, why: "Identity faded" };
    const reqRules = [await getShippedHash(), ...(Array.isArray(o.rules) ? o.rules.map(lc).filter((x) => HASH_RE.test(x)) : [])];
    const words = {}, missing = [];
    for (const rh of new Set(reqRules)) {
      const w = await loadWordFromLedger(k, from, rh);
      words[rh] = w ? { ok: true, ts: w.ts } : { ok: false, ts: 0 };
      if (!w) missing.push(rh);
    }
    if (missing.length) return { ok: false, from, faded: false, echo: "", fee: null, pledge: null, words, missingRules: missing, why: "Missing signed word" };
    const now = nowMs();
    const fee = o.id
      ? s.flows.find((f) => f.id === String(o.id) && f.dir === "in" && f.pub === from && f.state === "done") || null
      : s.flows.find((f) => f.dir === "in" && f.pub === from && f.state === "done") || null;
    const pl = o.pledge
      ? s.pledges.get(lc(o.pledge)) || null
      : [...s.pledges.values()].find((x) => x.from === from && x.to === k.id.pubHex && x.state === "active" && x.exp > now) || null;
    const activePl = pl && pl.from === from && pl.to === k.id.pubHex && ((pl.state === "active" && pl.exp > now) || pl.state === "claimed") ? pl : null;
    const ok = (!o.id || !!fee) && (!o.pledge || !!activePl) && (!!fee || !!activePl || reqRules.length > 1);
    return {
      ok, from, faded: false, echo: "", words,
      fee: fee ? { id: fee.id, amt: fee.amt, ts: fee.ts, state: fee.state } : null,
      pledge: activePl ? { id: activePl.id, amt: activePl.amt, exp: activePl.exp, state: activePl.state } : null,
    };
  }

  async function renew(k, p) {
    if (!(await hasOwnWord(k))) return { ok: false, why: "Sign the rule word first" };
    const o = obj(p), oldPub = parseOldPub(o.old);
    if (!PUB_RE.test(oldPub)) return { ok: false, why: "Need 64-hex old key or contact card" };
    if (oldPub === k.id.pubHex) return { ok: false, why: "Cannot renew to the same key" };
    const s = st(k), now = nowMs();
    const req = { v: 1, old: oldPub, new: k.id.pubHex, newTid: k.id.traceid, ts: now };
    const payload = renewPayload(req), sigNew = U().hex(await k.id.sign(payload));
    let sigOld = "";
    if (o.sigOld && SIG_RE.test(lc(o.sigOld)) && await verifyFast(oldPub, payload, lc(o.sigOld))) sigOld = lc(o.sigOld);
    else if (o.oldId && typeof o.oldId.sign === "function" && lc(o.oldId.pubHex) === oldPub) sigOld = U().hex(await o.oldId.sign(payload));

    // Write signed renewal request to own path so Round Table topics can link it as a general act.
    const reqDoc = sigOld ? Object.assign({}, req, { sigNew, sigOld }) : Object.assign({}, req, { sigNew });
    const claim = await k.db.writeJSON(renewPath(k, oldPub), reqDoc, { kind: "bond-renew" });

    const targets = new Map();
    for (const [pub, edge] of s.edges) if (pub !== oldPub && !edge.moved) targets.set(pub, edge.tid || "");
    if (Array.isArray(o.peers)) {
      for (const rawP of o.peers) {
        const pub = lc(rawP);
        if (PUB_RE.test(pub) && pub !== k.id.pubHex && pub !== oldPub && !targets.has(pub)) targets.set(pub, "");
      }
    }
    if (k.trust && k.trust.directory) {
      const dir = await k.trust.directory().catch(() => null);
      const list = Array.isArray(dir) ? dir : (dir && Array.isArray(dir.people) ? dir.people : []);
      for (const row of list) {
        const pub = lc(row && row.pub);
        if (PUB_RE.test(pub) && pub !== k.id.pubHex && pub !== oldPub && await isDirectPerson(k, pub)) targets.set(pub, str(row.tid || row.traceid || "", 120));
      }
    }
    const prevConfirmed = (s.renewOut && s.renewOut.old === oldPub) ? s.renewOut.confirmed.slice() : [];
    const asked = [...new Set([...targets.keys(), ...prevConfirmed])];
    s.renewOut = { old: oldPub, newPub: k.id.pubHex, newTid: k.id.traceid, ts: now, sigNew, sigOld, asked, confirmed: prevConfirmed };
    await saveRenewLocal(k);
    emitBond(k, { t: "kin" });

    for (const [pub, tid] of targets) {
      if (prevConfirmed.includes(pub)) continue;
      let peer = livePeer(k, pub);
      if (!peer && k.reach) peer = await k.reach(pub, tid || undefined).catch(() => null);
      if (peer && peer.authed && typeof peer.send === "function") {
        const frame = { t: "bond.renew.req", req, sigNew, sigOld };
        if (o.lockClaim) frame.lockClaim = o.lockClaim;
        if (Array.isArray(o.lockPairings)) frame.lockPairings = o.lockPairings;
        if (o.at != null) frame.at = o.at;
        try { peer.send(frame); } catch {}
      }
    }
    return { ok: true, old: oldPub, of: asked.length, yes: prevConfirmed.length, cosigned: !!sigOld, path: renewPath(k, oldPub), hash: claim.hash };
  }
  async function kin(k) {
    const s = st(k), now = nowMs();
    if (pruneExpiredRenewIn(k, now)) await saveRenewLocal(k);
    const guards = [];
    for (const [pub, edge] of s.edges) {
      if (edge.faded || edge.moved || (edge.base ? (edge.base.n | 0) : 0) < RIPE) continue;
      guards.push({ pub, tid: edge.tid || "", name: edge.name || (edge.tid ? edge.tid.split("@")[0] : pub.slice(0, 8)) });
    }
    const asks = [...s.renewIn.values()].filter((r) => now < r.exp).sort((a, b) => b.ts - a.ts)
      .map((r) => ({ id: r.id, pub: r.pub, old: r.old, tid: r.tid, name: r.name, ts: r.ts, cosigned: !!r.cosigned }));
    const mine = s.renewOut ? { old: s.renewOut.old, yes: s.renewOut.confirmed.length, of: s.renewOut.asked.length } : null;
    return { guards, asks, mine };
  }
  async function know(k, p) {
    const o = obj(p), yes = !!o.yes, s = st(k), now = nowMs();
    pruneExpiredRenewIn(k, now);
    let req = o.id ? s.renewIn.get(str(o.id, 64).toLowerCase()) : null;
    // General Round Table act support: resolve from signed path key/<tid>/<newPub>/renew/<oldPub> or {old, pub}
    if (!req && o.path) {
      const segs = Array.isArray(o.path) ? o.path.map(String) : String(o.path).split(/[\n/]/).filter(Boolean);
      if (segs.length === 5 && segs[0] === "key" && segs[3] === "renew") {
        const body = o.hash ? await k.blobs.getJSON(lc(o.hash)).catch(() => null) : await k.db.resolveJSON(segs).catch(() => null);
        if (body && lc(body.new) === lc(segs[2]) && lc(body.old) === lc(segs[4]) && await verifyFast(lc(body.new), renewPayload(body), lc(body.sigNew))) {
          const oldEdge = s.edges.get(lc(body.old));
          if (oldEdge && !oldEdge.moved) {
            const rid = await renewIdOf(body.old, body.new);
            req = { id: rid, old: lc(body.old), pub: lc(body.new), tid: str(body.newTid, 120), name: oldEdge.name || oldEdge.tid || lc(body.old).slice(0, 8), ts: body.ts, cosigned: !!(body.sigOld && await verifyFast(lc(body.old), renewPayload(body), lc(body.sigOld))), exp: now + RENEW_TTL_MS };
          }
        }
      }
    }
    if (!req && PUB_RE.test(lc(o.old)) && PUB_RE.test(lc(o.pub))) {
      req = s.renewIn.get(await renewIdOf(o.old, o.pub));
    }
    // Check mechanical row (a)/(f) proof via core/wallet.js (allows auto carry-over without asking!)
    let carry = null;
    const oldCand = req ? req.old : lc(o.old);
    const pubCand = req ? req.pub : lc(o.pub);
    if (yes && PUB_RE.test(oldCand) && PUB_RE.test(pubCand) && L().Wallet && typeof L().Wallet.verifyLockCarry === "function") {
      carry = await L().Wallet.verifyLockCarry(k, oldCand, pubCand, o.lockClaim, o.lockPairings, o.at).catch(() => null);
      if (carry && carry.frozen) return { ok: false, why: carry.why || "Bond frozen due to conflicting L1+L2 claims" };
      if (!req && carry && carry.auto) {
        const oe = s.edges.get(oldCand);
        if (oe) {
          req = {
            id: await renewIdOf(oldCand, pubCand),
            old: oldCand, pub: pubCand, tid: str(o.tid || "", 120),
            name: oe.name || oe.tid || oldCand.slice(0, 8), ts: now, cosigned: true, exp: now + RENEW_TTL_MS,
          };
        }
      }
    }
    if (!req) return { ok: false, why: "Request not found or expired" };

    if (!yes) {
      s.renewIn.delete(req.id);
      s.renewIgnored.set(req.old + ":" + req.pub, now);
      while (s.renewIgnored.size > RENEW_IGNORED_MAX) s.renewIgnored.delete(s.renewIgnored.keys().next().value);
      await saveRenewLocal(k);
      emitBond(k, { t: "kin" });
      return { ok: true, yes: false };
    }
    if (!(await hasOwnWord(k))) return { ok: false, why: "Sign the rule word first" };
    const oldEdge = s.edges.get(req.old), me = k.id.pubHex;
    if (!oldEdge) return { ok: false, why: "No bond with old key" };
    if (oldEdge.moved) return { ok: false, why: "Old bond already moved" };
    if (s.edges.has(req.pub)) return { ok: false, why: "Already bonded with new key" };
    if (hasPendingMoveForOld(s, req.old, req.pub)) return { ok: false, why: "Old bond move already pending for another key" };
    if (!oldEdge.faded && (activeLocksOf(oldEdge, me).length || activeLocksOf(oldEdge, req.old).length)) return { ok: false, why: "Pending locks on old bond" };

    // Row (a): valid aged L1+L2 proof -> carry over mechanically without asking the person!
    if (!(carry && carry.auto)) {
      const oldLive = !!livePeer(k, req.old);
      const whoLabel = req.name || oldEdge.name || oldEdge.tid || req.old.slice(0, 12);
      const appLabel = Array.isArray(o._by) && o._by.length ? "/" + o._by.join("/") : "This device";
      const lines = [
        `${appLabel}: Move bond with ${whoLabel} to key ${req.pub.slice(0, 12)}.`,
        "Only this bond moves.",
      ];
      if (oldLive) lines.push("Status: the old key is connected.");
      if (req.cosigned) lines.push("Status: request is co-signed by the old key.");
      if (!(await confirmOS(k, "_bondConfirmKnow", { kind: "know", id: req.id, name: whoLabel, old: req.old, pub: req.pub, tid: req.tid, oldLive, cosigned: !!req.cosigned, app: appLabel, prompt: lines.join("\n\n") }))) {
        return { ok: false, why: "Cancelled" };
      }
    }
    return executeBondMove(k, oldEdge, req);
  }

  // ---- load, one-time k.local migration, policy fences & mount ------------------------------
  async function ensurePrivateLaws(k) {
    if (!k.trust || !k.trust.readPolicyDoc) return;
    const doc = (await k.trust.readPolicyDoc().catch(() => null)) || {};
    const home = keyHome(k);
    const bKey = [...home, "bond"].join("\n");
    const toKey = [...home, "to"].join("\n");
    const mkKey = [...home, "mark"].join("\n");
    let changed = false;
    // Explicit cut on key/<me>/bond (own devices only; neither friend nor bond can read).
    if (!Object.prototype.hasOwnProperty.call(doc, bKey)) { doc[bKey] = []; changed = true; }
    // Explicit fences on key/<me>/to and key/<me>/mark so `bond` tag gives zero access to grants/marks.
    if (!Object.prototype.hasOwnProperty.call(doc, toKey)) { doc[toKey] = ["E:3600:D:O:friend"]; changed = true; }
    if (!Object.prototype.hasOwnProperty.call(doc, mkKey)) { doc[mkKey] = ["E:3600:D:O:friend"]; changed = true; }
    if (changed) await k.trust.writePolicyDoc(doc).catch(() => {});
  }

  async function migrateLocalOnce(k) {
    if (await k.local.get(["bond", "migrated"]).catch(() => null)) return;
    const index = await k.local.get(["bond", "index"]).catch(() => null);
    if (Array.isArray(index) && index.length) {
      for (const eid of index) {
        const rec = await k.local.get(["bond", "edge", eid]).catch(() => null);
        if (!rec || !rec.genesis) continue;
        await saveEdge(k, rec);
        for (const line of Object.values(rec.lanes || {})) if (line && line.lane) await saveLane(k, rec, line);
      }
      const flows = await k.local.get(["bond", "flows"]).catch(() => null);
      const ser = await k.local.get(["bond", "series"]).catch(() => null);
      if (Array.isArray(flows) || ser) {
        await k.db.writeJSON(historyPath(k), {
          v: 1, flows: Array.isArray(flows) ? flows.slice(0, FLOWS_MAX) : [],
          gains: [], series: (ser && Array.isArray(ser.list)) ? ser.list.slice(-SERIES_MAX) : [],
          today: (ser && ser.today) || { day: -1, growth: 0, inAmt: 0, outAmt: 0 },
        }, { kind: "bond-history" });
      }
    }
    await k.local.set(["bond", "migrated"], 1).catch(() => {});
  }

  async function loadAll(k) {
    const s = st(k), me = k.id.pubHex;
    const savedDev = await k.local.get(["bond", "devId"]).catch(() => null);
    if (typeof savedDev === "string" && /^[0-9a-f]{8,32}$/.test(savedDev)) s.devId = savedDev;
    else ensureDevId(k);
    await ensurePrivateLaws(k);
    await migrateLocalOnce(k);

    const ad = await k.local.get(["bond", "adopted"]).catch(() => null);
    if (ad && typeof ad === "object") {
      for (const h of (Array.isArray(ad.adopt) ? ad.adopt : [])) if (HASH_RE.test(h)) s.adopted.add(h);
      for (const h of (Array.isArray(ad.refuse) ? ad.refuse : [])) if (HASH_RE.test(h)) s.refused.add(h);
    }

    // Load private bond edges, lanes, per-device histories, and per-device app allowances under key/<me>/bond/**
    const latestEdge = new Map(), latestLane = new Map(), latestHists = new Map(), latestAllows = new Map();
    await k.ledger.each(bondRoot(k), (c) => {
      if (c.pub !== me) return;
      const segs = String(c.path || "").split("\n");
      if (segs[4] === "edge" && segs.length === 6) {
        const prev = latestEdge.get(segs[5]);
        if (!prev || c.ts > prev.ts) latestEdge.set(segs[5], c);
      } else if (segs[4] === "lane" && segs.length === 7) {
        const key = segs[5] + "\0" + segs[6], prev = latestLane.get(key);
        if (!prev || c.ts > prev.ts) latestLane.set(key, c);
      } else if (segs[4] === "history" && (segs.length === 5 || segs.length === 6)) {
        const devKey = segs.length === 6 ? segs[5] : "_legacy", prev = latestHists.get(devKey);
        if (!prev || c.ts > prev.ts) latestHists.set(devKey, c);
      } else if (segs[4] === "allow" && segs.length === 7) {
        const key = segs[5] + "\0" + segs[6], prev = latestAllows.get(key);
        if (!prev || c.ts > prev.ts) latestAllows.set(key, c);
      }
    });
    for (const [peerPub, c] of latestEdge) {
      if (!c.hash) continue;
      s.prevPathBlob.set(c.path, c.hash);
      if (c.meta) s.prevPathMeta.set(c.path, c.meta);
      const rec = await k.blobs.getJSON(c.hash).catch(() => null);
      if (!rec || !rec.genesis) continue;
      rec.lanes = {}; rec.hist = {};
      if (!Array.isArray(rec.paceLog)) rec.paceLog = [];
      s.edges.set(lc(peerPub), rec);
      s.byEdgeId.set(rec.genesis.edge, lc(peerPub));
    }
    for (const [lk, c] of latestLane) {
      if (!c.hash) continue;
      s.prevPathBlob.set(c.path, c.hash);
      if (c.meta) s.prevPathMeta.set(c.path, c.meta);
      const [eid] = lk.split("\0"), peerPub = s.byEdgeId.get(eid), edge = peerPub && s.edges.get(peerPub);
      if (!edge) continue;
      const line = await k.blobs.getJSON(c.hash).catch(() => null);
      if (line && line.lane) { edge.lanes[line.lane] = line; recordHistory(edge, line); }
    }
    // Recover any hot lane signed right before an abrupt crash (within the 50ms claim coalesce window).
    const hotKeys = await k.local.keys(["bond", "hot"]).catch(() => []);
    for (const hk of hotKeys) {
      const segs = String(hk).split("\n");
      if (segs.length !== 4) continue;
      const eid = segs[2], lane = segs[3], peerPub = s.byEdgeId.get(eid), edge = peerPub && s.edges.get(peerPub);
      if (!edge || (Array.isArray(edge.folded) && edge.folded.includes(lane))) continue;
      const line = await k.local.get(["bond", "hot", eid, lane]).catch(() => null);
      if (line && line.lane && (!edge.lanes[lane] || line.seq > edge.lanes[lane].seq)) {
        edge.lanes[lane] = line;
        recordHistory(edge, line);
        s.dirtyLanes.set(eid + "\0" + lane, { eid, lane, line });
      }
    }
    if (s.dirtyLanes.size) flushLanes(k).catch(() => {});
    for (const [devKey, c] of latestHists) {
      if (!c.hash) continue;
      if (devKey === s.devId) {
        s.prevPathBlob.set(c.path, c.hash);
        if (c.meta) s.prevPathMeta.set(c.path, c.meta);
      }
      const h = await k.blobs.getJSON(c.hash).catch(() => null);
      if (!h || typeof h !== "object") continue;
      if (devKey === s.devId) {
        if (Array.isArray(h.flows)) s.ownFlows = h.flows.slice(0, FLOWS_MAX);
        if (Array.isArray(h.gains)) s.ownGains = h.gains.slice(0, GAINS_MAX);
        if (Array.isArray(h.series)) s.ownSeries = h.series.slice(-SERIES_MAX);
        if (h.today && typeof h.today === "object") s.ownTodayStats = h.today;
      } else {
        s.peerHistories.set(devKey, h);
      }
    }
    const hotHist = await k.local.get(["bond", "hotHist"]).catch(() => null);
    if (hotHist && typeof hotHist === "object") {
      for (const f of (Array.isArray(hotHist.flows) ? hotHist.flows : [])) {
        if (f && f.id && !s.ownFlows.some((x) => x.id === f.id && x.dir === f.dir)) s.ownFlows.push(f);
      }
      for (const g of (Array.isArray(hotHist.gains) ? hotHist.gains : [])) {
        if (g && g.id && !s.ownGains.some((x) => x.id === g.id)) s.ownGains.push(g);
      }
      for (const p of (Array.isArray(hotHist.series) ? hotHist.series : [])) {
        if (p && Number.isInteger(p.day) && !s.ownSeries.some((x) => x.day === p.day)) s.ownSeries.push(p);
      }
      if (hotHist.today && hotHist.today.day >= (s.ownTodayStats.day || -1)) s.ownTodayStats = hotHist.today;
    }
    const hfKeys = await k.local.keys(["bond", "hotFlow"]).catch(() => []);
    for (const hk of hfKeys) {
      const segs = String(hk).split("\n");
      if (segs.length !== 3) continue;
      const f = await k.local.get(["bond", "hotFlow", segs[2]]).catch(() => null);
      if (f && f.id && !s.ownFlows.some((x) => x.id === f.id && x.dir === f.dir)) s.ownFlows.push(f);
    }
    s.ownFlows.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    if (s.ownFlows.length > FLOWS_MAX) s.ownFlows.length = FLOWS_MAX;
    s.ownGains.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    if (s.ownGains.length > GAINS_MAX) s.ownGains.length = GAINS_MAX;
    s.ownSeries.sort((a, b) => (a.day || 0) - (b.day || 0));
    if (s.ownSeries.length > SERIES_MAX) s.ownSeries = s.ownSeries.slice(-SERIES_MAX);
    rebuildMergedHistory(k);
    for (const [ak, c] of latestAllows) {
      if (!c.hash) continue;
      const [appKey, devKey] = ak.split("\0");
      if (devKey === s.devId) {
        s.prevPathBlob.set(c.path, c.hash);
        if (c.meta) s.prevPathMeta.set(c.path, c.meta);
      }
      const raw = await k.blobs.getJSON(c.hash).catch(() => null);
      if (!raw || typeof raw !== "object") continue;
      let byDev = s.appAllows.get(appKey);
      if (!byDev) { byDev = new Map(); s.appAllows.set(appKey, byDev); }
      byDev.set(devKey, raw);
    }

    // Load echo marks & words from signed claims under key/**
    const latestMark = new Map();
    await k.ledger.each(["key"], (c) => {
      if (!c.hash) return;
      const segs = String(c.path || "").split("\n");
      if (segs.length !== 5 || lc(c.pub) !== lc(segs[2])) return;
      if (segs[3] === "echo" && PUB_RE.test(lc(segs[4]))) {
        const key = lc(segs[2]) + "\0" + lc(segs[4]), prev = latestMark.get(key);
        if (!prev || c.ts > prev.ts) latestMark.set(key, { c, tid: segs[1], owner: lc(segs[2]), who: lc(segs[4]) });
      }
    });
    for (const m of latestMark.values()) {
      const proof = await k.blobs.getJSON(m.c.hash).catch(() => null);
      if (!proof) continue;
      const res = await R().verifyProof(proof, { getBlob: (h) => k.blobs.get(h), now: nowMs() });
      if (!res.ok || res.who !== m.who) continue;
      noteMark(k, m.who, m.owner, m.tid, m.c.ts);
      if (!s.echoes.has(m.who) && await isRuleAdopted(k, res.rule.hash)) {
        const edge = s.edges.get(m.who);
        const rec = { id: res.id, who: m.who, tid: (edge && edge.tid) || "", kind: res.kind, rule: res.rule, check: res.check, proof, a: res.a, b: res.b, ts: m.c.ts, bonded: !!edge || m.who === me };
        s.echoes.set(m.who, rec);
        s.echoById.set(res.id, m.who);
        if (!rec.bonded) s.echoLru.push(m.who);
        if (edge && !edge.faded) { edge.faded = true; edge.echo = res.id; }
      }
    }

    // Load local ephemeral state (relays, cancelled releases, localExps, pledges, pending renewal asks)
    const rel = await k.local.get(["bond", "relays"]).catch(() => null);
    if (rel && typeof rel === "object") {
      for (const r of (Array.isArray(rel.relays) ? rel.relays : [])) if (r && r.h) s.activeRelays.set(r.h, r);
      for (const inv of (Array.isArray(rel.invoices) ? rel.invoices : [])) if (inv && inv.h) s.invoices.set(inv.h, inv);
      for (const x of (Array.isArray(rel.sending) ? rel.sending : [])) if (x && x.h) s.sending.set(x.h, x);
      for (const ent of (Array.isArray(rel.cancelled) ? rel.cancelled : [])) {
        if (Array.isArray(ent) && HASH_RE.test(ent[0])) s.cancelled.set(ent[0], Number(ent[1]) || nowMs());
      }
      if (rel.localExps && typeof rel.localExps === "object") {
        for (const [pub, map] of Object.entries(rel.localExps)) {
          const edge = s.edges.get(lc(pub));
          if (edge && map && typeof map === "object") edge.localExp = Object.assign({}, map);
        }
      }
    }
    // Crash-safe reconciliation: if a node restarted after persisting a settled lane (`hot`)
    // but before finishing `recordFlow` + `saveRelays`, finish recording the flow now!
    {
      let relaysDirty = false;
      for (const [h, inv] of [...s.invoices.entries()]) {
        const edge = s.edges.get(lc(inv.fromPub));
        if (!edge || !laneSets(edge, lc(inv.fromPub)).settled.has(h)) continue;
        if (!inv.loop) {
          const fid = inv.flowId || h.slice(0, 16);
          await recordFlow(k, { id: fid, ts: nowMs(), pub: lc(inv.fromPub), dir: "in", amt: inv.amt, fee: 0, hops: inv.hops || 1, route: [{ pub: lc(inv.fromPub), fee: 0 }], state: "done" });
          recordGain(k, { id: fid, ts: nowMs(), pub: lc(inv.fromPub), amt: inv.amt, kind: "in" });
        }
        s.invoices.delete(h);
        relaysDirty = true;
      }
      for (const [h, was] of [...s.sending.entries()]) {
        const nextPub = lc(was.nextPub || (was.route && was.route[0] && was.route[0].pub) || was.to || "");
        const edge = s.edges.get(nextPub);
        if (!edge) continue;
        const ls = laneSets(edge, me);
        if (ls.settled.has(h)) {
          await recordFlow(k, { id: was.id || h.slice(0, 16), ts: nowMs(), pub: was.to || nextPub, dir: "out", amt: was.amt, fee: was.fee || 0, hops: was.hops || 1, route: was.route || [], state: "done" });
          s.sending.delete(h);
          relaysDirty = true;
        }
      }
      for (const [h, rl] of [...s.activeRelays.entries()]) {
        const prevEdge = s.edges.get(lc(rl.prevPub));
        const nextEdge = s.edges.get(lc(rl.nextPub));
        if (prevEdge && laneSets(prevEdge, lc(rl.prevPub)).settled.has(h)) rl.inSettled = true;
        if (nextEdge && laneSets(nextEdge, me).settled.has(h)) rl.outSettled = true;
        if (rl.inSettled && rl.pre && !rl.outSettled && nextEdge && !nextEdge.faded && !nextEdge.moved) {
          await settleOutgoingLock(k, nextEdge, h, BigInt(rl.outAmt)).catch(() => {});
          if (laneSets(nextEdge, me).settled.has(h)) rl.outSettled = true;
        }
        if (rl.inSettled && rl.outSettled) {
          if (rl.fee > 0) recordGain(k, { id: "fee:" + h.slice(0, 16), ts: nowMs(), pub: lc(rl.prevPub), amt: rl.fee, kind: "fee" });
          s.activeRelays.delete(h);
          relaysDirty = true;
        }
      }
      if (relaysDirty) await saveRelays(k).catch(() => {});
    }
    const gcList = await k.local.get(["bond", "gcQueue"]).catch(() => null);
    if (Array.isArray(gcList)) {
      for (const ent of gcList) if (Array.isArray(ent) && HASH_RE.test(ent[0])) s.gcQueue.set(ent[0], Number(ent[1]) || 0);
      if (s.gcQueue.size) scheduleBlobGc(k);
    }
    await syncOwnWordRules(k).catch(() => {});
    const pls = await k.local.get(["bond", "pledges"]).catch(() => null);
    for (const pl of (Array.isArray(pls) ? pls : [])) if (pl && pl.id) s.pledges.set(pl.id, pl);
    const ren = await k.local.get(["bond", "renewLocal"]).catch(() => null);
    if (ren && typeof ren === "object") {
      if (ren.out && PUB_RE.test(lc(ren.out.old))) s.renewOut = ren.out;
      for (const r of (Array.isArray(ren.inList) ? ren.inList : [])) if (r && r.id) s.renewIn.set(r.id, r);
      for (const ent of (Array.isArray(ren.ignored) ? ren.ignored : [])) if (Array.isArray(ent) && ent[0]) s.renewIgnored.set(String(ent[0]), Number(ent[1]) || 0);
      for (const pm of (Array.isArray(ren.movePending) ? ren.movePending : [])) if (pm && pm.newPub) s.renewMovePending.set(pm.newPub, pm);
      pruneExpiredRenewIn(k, nowMs());
    }
    if (k.trust) k.trust.invalidateTagIndex();
    scheduleExpiry(k);
  }

  function hasBond(k, pub) {
    const s = S.get(k), e = s && s.edges.get(lc(pub));
    return !!(e && !e.moved);
  }

  function mount(k) {
    // What was still being written when it closed finishes on the state it began with; only a new start begins anew.
    if (S.get(k) && S.get(k).closed) S.delete(k);
    const s = st(k);
    if (k.local) {
      const gen = (localGen.get(k.local) || 0) + 1;
      localGen.set(k.local, gen);
      s.localGen = gen;
    }
    if (k.trust) {
      byTrust.set(k.trust, k);
      k.trust.addTagSource("bond", () => {
        const m = new Map();
        for (const [pub, edge] of s.edges) if (!edge.moved) m.set(pub, { tags: ["bond"], traceid: edge.tid || "" });
        return m;
      }, ["bond"]);
    }
    ensureAuditHook();
    if (k.db && k.db.watch) {
      s.unwatch = k.db.watch(["key"], (path, pub, rec) => { onKeyLedgerChange(k, path, pub, rec).catch(() => {}); });
    }
    if (k.blobs && typeof k.blobs.put === "function") {
      if (!k.blobs._bondWatchers) {
        const watchers = new Set();
        k.blobs._bondWatchers = watchers;
        const notify = (hash) => {
          if (!hash) return;
          for (const wk of watchers) {
            const cur = S.get(wk);
            if (cur && !cur.closed && cur.pendingBlobs.has(hash)) {
              const items = cur.pendingBlobs.get(hash);
              cur.pendingBlobs.delete(hash);
              for (const it of items) onKeyLedgerChange(wk, it.pathStr, it.pub, it.rec).catch(() => {});
            }
          }
        };
        const origPut = k.blobs.put.bind(k.blobs);
        k.blobs.put = async (bytes) => { const h = await origPut(bytes); notify(h); return h; };
        if (typeof k.blobs.assemble === "function") {
          const origAsm = k.blobs.assemble.bind(k.blobs);
          k.blobs.assemble = async (hash) => { const h = await origAsm(hash); if (h) notify(h); return h; };
        }
      }
      k.blobs._bondWatchers.add(k);
    }
    if (k.on && !k._bondListenersWired) {
      k._bondListenersWired = true;
      k.on("identity", () => close(k));
      k.on("peer", (peer) => { onPeer(k, peer).catch(() => {}); });
    }
    if (typeof document !== "undefined" && document.addEventListener) {
      const onVis = () => { if (!document.hidden && st(k).lane) rotateLane(k); };
      document.addEventListener("visibilitychange", onVis);
      s._onVis = onVis;
    }
    if (typeof window !== "undefined" && window.addEventListener) {
      const onOnline = () => { if (st(k).lane) rotateLane(k); };
      window.addEventListener("online", onOnline);
      s._onOnline = onOnline;
    }
    if (k.trust && k.trust.onStance) k.trust.onStance(() => { tryOpenOnline(k).catch(() => {}); });
    if (k.frames) k.frames.on("bond", (peer, h) => { onFrame(k, peer, h).catch(() => {}); });
    if (L().Pact && typeof L().Pact.onSplits === "function") L().Pact.onSplits(ingestPactSplits);
    s.ready = loadAll(k).catch((e) => console.warn("bond load", e.message || e));

    const coordsApi = async (k) => {
      await initCoords(k);
      pruneMyLandmarks(k);
      const list = compactCoords(st(k).myLandmarks).map((x) => ({ root: x.root, depth: x.depth, seq: x.seq, exp: x.exp, anc: x.anc }));
      const selfEntry = list.find((x) => x.root === k.id.pubHex) || list[0];
      while (selfEntry && list.length < LM_MAX) list.push(Object.assign({}, selfEntry));
      return { coords: list, peers: st(k).peerCoords.size };
    };
    const policyApi = async (k, p) => {
      const s = st(k), o = obj(p);
      if (o.maxHops != null) s.policy.maxHops = Math.min(PROBE_TTL_MAX + 1, Math.max(1, Math.floor(Number(o.maxHops) || PROBE_TTL_MAX)));
      if (o.maxFeePct != null && Number.isFinite(Number(o.maxFeePct)) && Number(o.maxFeePct) >= 0) s.policy.maxFeePct = Number(o.maxFeePct);
      return Object.assign({}, s.policy);
    };

    const ready = (fn) => async (p) => { await st(k).ready; return fn(k, p); };
    k.svc("bond", {
      view: ready(view), quote: ready(quote), send: ready(send),
      cap: ready(setCap), pace: ready(setPace), daily: ready(setPace), pause: ready(setPause),
      echo: ready(echoInspect), report: ready(reportEcho), word: ready(word),
      pledge: ready(pledge), claimPledge: ready(claimPledge), entry: ready(entry),
      sign: ready(signAppLine), check: ready((_k, p) => verifyLine(obj(p).line || p, { strict: !!obj(p).strict })),
      renew: ready(renew), kin: ready(kin), know: ready(know),
      coords: ready(coordsApi), hint: ready(createRouteHint), rebalance: ready(rebalance), policy: ready(policyApi),
    }, {
      _hint: "bilateral bonds on EUS paths/tags, fast hash-locked flows, rules, words, echoes, and key renewal",
      view: { hint: "bonds, word state, room, series, flows, gains, and echoes", sig: "", readOnly: true },
      quote: { hint: "find a route and signed step fees {to, amt, ttl?, maxHops?, maxFeePct?, toCoord?, routeHint?}", sig: "<json>", readOnly: true },
      send: { hint: "move TP along a quoted or direct bond {to, amt, quote?, maxHops?, maxFeePct?, toCoord?, routeHint?}", sig: "<json>" },
      cap: { hint: "set max incoming debt on one bond {pub, cap}", sig: "<json>" },
      pace: { hint: "set max new incoming debt per rolling 24h on one bond {pub, pace|null}", sig: "<json>" },
      daily: { hint: "set max new incoming debt per rolling 24h on one bond {pub, pace|null}", sig: "<json>" },
      pause: { hint: "pause or resume one bond {pub, on}", sig: "<json>" },
      echo: { hint: "re-verify a stored proof live with marks {id}", sig: "<json>", readOnly: true },
      report: { hint: "verify and mark a rule proof {proof | rule,check,lines | a,b}", sig: "<json>" },
      word: { hint: "inspect or sign rule word declarations {rule?, sign?, adopt?}", sig: "<json>", readOnly: false },
      pledge: { hint: "lock a pledge redeemable only with an echo proof {to, amt, ttl?, fee?}", sig: "<json>" },
      claimPledge: { hint: "claim an active pledge using a valid proof {id, proof?|a?,b?}", sig: "<json>" },
      entry: { hint: "check player words, fee, and pledge {from, id?, pledge?, rules?}", sig: "<json>", readOnly: true },
      sign: { hint: "sign a generic line under this app's realm {realm, body}", sig: "<json>" },
      check: { hint: "verify a signed line {line, strict?}", sig: "<json>", readOnly: true },
      renew: { hint: "publish and send a key-renewal request {old, sigOld?}", sig: "<json>" },
      kin: { hint: "guardians (n>=40), pending renewal asks, and own renewal progress", sig: "", readOnly: true },
      know: { hint: "confirm or decline a key-renewal request or Round Table act {id|path|old,pub, yes}", sig: "<json>" },
      coords: { hint: "my spanning-tree coordinates for directed search", sig: "", readOnly: true },
      hint: { hint: "publish a short-lived signed route hint from inward bonds {amt?, ttl?, waitMs?}", sig: "<json>", readOnly: true },
      rebalance: { hint: "clear imbalanced 3+ hop bond loops with zero net wealth change {maxHops?, minFrac?}", sig: "<json>" },
      policy: { hint: "inspect or set own route limits {maxHops?, maxFeePct?}", sig: "<json>" },
    });
    return s.ready;
  }

  function close(k) {
    const s = S.get(k);
    if (!s) return;
    s.closed = true;
    if (s.unwatch) { try { s.unwatch(); } catch {} s.unwatch = null; }
    if (s.expTimer) { clearTimeout(s.expTimer); s.expTimer = 0; }
    if (s.emitTimer) { clearTimeout(s.emitTimer); s.emitTimer = 0; }
    if (s.histTimer) { clearTimeout(s.histTimer); s.histTimer = 0; }
    if (s.laneTimer) { clearTimeout(s.laneTimer); s.laneTimer = 0; }
    if (s.gcTimer) { clearTimeout(s.gcTimer); s.gcTimer = 0; }
    if (s.coordTimer) { clearTimeout(s.coordTimer); s.coordTimer = 0; }
    for (const p of s.basePending.values()) if (p.timer) clearTimeout(p.timer);
    s.basePending.clear();
    for (const p of s.pendingSends.values()) if (p.timer) clearTimeout(p.timer);
    s.pendingSends.clear();
    for (const p of s.originProbes.values()) { if (p.waitTimer) clearTimeout(p.waitTimer); if (p.collectTimer) clearTimeout(p.collectTimer); }
    s.originProbes.clear();
    for (const h of s.originHints.values()) if (h.timer) clearTimeout(h.timer);
    s.originHints.clear();
    for (const w of s.renewMoveWait.values()) if (w.timer) clearTimeout(w.timer);
    s.renewMoveWait.clear();
    if (k.trust) k.trust.removeTagSource("bond");
    if (k.blobs && k.blobs._bondWatchers) k.blobs._bondWatchers.delete(k);
    if (s._onVis && typeof document !== "undefined") { document.removeEventListener("visibilitychange", s._onVis); s._onVis = null; }
    if (s._onOnline && typeof window !== "undefined") { window.removeEventListener("online", s._onOnline); s._onOnline = null; }
  }

  async function carryWordOnMove(k, oldRuleHashes) {
    if (!Array.isArray(oldRuleHashes) || !oldRuleHashes.length) return 0;
    const s = st(k);
    let carried = 0;
    for (const rawH of oldRuleHashes) {
      const rh = lc(rawH);
      if (!HASH_RE.test(rh)) continue;
      if (await loadWordFromLedger(k, k.id.pubHex, rh)) { s.adopted.add(rh); carried++; continue; }
      const resolved = await resolveRuleBody(k, { hash: rh });
      if (!resolved) continue;
      const body = { v: 1, rule: resolved.hash, path: resolved.path, text: R().WORD_TEXT };
      const claim = await k.db.writeJSON(wordPath(k, resolved.hash), body, { kind: "bond-word" });
      s.words.set(k.id.pubHex + ":" + resolved.hash, { path: claim.path, pub: claim.pub, hash: claim.hash, meta: claim.meta || "", ts: claim.ts, sig: claim.sig, body });
      if (resolved.body) s.ownWordRules.set(resolved.hash, resolved.body);
      s.refused.delete(resolved.hash); s.adopted.add(resolved.hash);
      carried++;
    }
    if (carried) await saveAdopted(k);
    return carried;
  }

  window.LT = Object.assign(window.LT || {}, {
    Bond: {
      mount, close, hasBond, flushHistory, flushPaths, signOwnLine, onPeer: (k, peer) => { onPeer(k, peer).catch(() => {}); },
      _carryWordOnMove: carryWordOnMove,
      lineLimit, lineLimitMicro, hopFee, hopFeeForEdges, boundedHopFee, treeDist, landmarkScore, landmarkScoreMulti, edgeId, utcDay, dayOk,
      verifyLine, verifyFast, verifyStrict, verifyRouteHint, computeEdge,
      genesisPayload, verifyGenesis, basePayload, verifyBase, renewPayload, parseOldPub,
      _pure: {
        landmarkScore, landmarkScoreMulti, treeDist, selectDiverseLandmarks,
        buildNeighborMerkle, merkleRootFromBranch, landmarkStepPayload, verifyLandmarkProof, hintOkPayload,
        pickDirectedFanout: pickDirectedFanoutPure, pickHintFanout, pickHintGateways,
        relayBusyOk, boundedHopFee, hopFee, hopFeeForEdges, peerTieHash,
        decayHoldStat, updateHoldStat, peerHoldProfile,
        LM_MAX, LM_MAX_DEPTH, PROBE_TTL_MAX, PROBE_STRICT_FANOUT, PROBE_SPARE_FANOUT,
        HINT_HOPS_DEF, HINT_FANOUT, HINT_MAX_GW, RELAY_BUSY_MAX,
        LOCK_BASE_MS, LOCK_HOP_STEP_MS, LOCK_MIN_MS, MAX_LOCK_TTL_MS,
        RELAY_MAX_SLOTS, RELAY_PER_PEER_SLOTS, RELAY_SLOW_SLOTS,
        HOLD_HALF_LIFE_MS, HOLD_FREE_SHARE, HOLD_FREE_COUNT, HOLD_RAMP_COUNT, HOLD_MIN_ROOM_FRAC, HOLD_SLOW_FAIL_MS,
      },
      UNIT, UNIT_N, DAY_MS, RIPE, LIFE, DEFAULT_CAP, DEFAULT_CAP_N, PACE_FLOOR, LM_MAX, TREE_K: LM_MAX,
      _state: st, _onFrame: onFrame,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/bond.js", __lt_core_bond);
})();
