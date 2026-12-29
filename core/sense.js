// core/sense.js — device-local trust flow, voice provenance, drill-down, and standing-way checks.
// Never knows an app or matter kind. States numbers from data on this device only; never advises.
(function __lt_core_sense() {
  const SEP = "\n";
  const PUB_RE = /^[0-9a-f]{64}$/i;
  const SLICE_MS = 8;
  const DAY_MS = 86400000;
  const FRESH_MS = 40 * DAY_MS;
  const MAX_HOP = 5;
  const PASS = 0.5;
  const RESIDUAL_EPS = 1e-11;
  const BASE_TAG_W = 0.25;

  const L = () => window.LT;
  const lc = (s) => String(s || "").toLowerCase();
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
  const isThread = (t) => !!(L().isThreadTag ? L().isThreadTag(t) : String(t || "").startsWith("p:"));
  const isEvery = (t) => String(t || "") === "everyone";
  const nowPerf = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
  const yieldSlice = () => new Promise((r) => setTimeout(r, 0));
  const nameOf = (tid, pub) => {
    const t = String(tid || "").trim();
    return t ? (t.split("@")[0] || t) : String(pub || "").slice(0, 8);
  };
  function presetRank() {
    const m = new Map();
    const list = (L() && L().TAG_PRESETS) || [];
    for (let i = 0; i < list.length; i++) m.set(list[i].tag, { rank: i, label: list[i].label || list[i].tag });
    return m;
  }
  function tagLabel(tag) {
    if (isEvery(tag)) return "Everyone";
    const e = presetRank().get(tag);
    return (e && e.label) || tag;
  }

  // ---- Per-kernel compact integer-interned trust graph & flow state -------------------------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        warm: false, building: null, bulkMode: false,
        stanceEpoch: -1, vouchSyncAt: -1, flowDirty: true, flowPromise: null,
        mePub: lc(k && k.id && k.id.pubHex),
        meTid: (k && k.id && k.id.traceid) || "",
        count: 0,
        pubToId: new Map(),
        idToPub: [],
        idToTid: [],
        idToName: [],
        idToTags: [],      // non-thread tags
        idToDirect: [],    // Uint8 / bool: direct person (not derived)
        idToFirstTs: [],   // earliest seen ms on this device (0 = unknown)
        vouchOut: [],      // id -> Int32Array | null (unique targets, excluding self & me)
        vouchIn: new Map(),// targetId -> Set<srcId> (for O(1) near checks & incremental patch)
        bonds: new Map(),  // pub -> { n, net, state, first }
        faded: new Set(),  // pub set (faded bonds + echoes)
        // Computed flow arrays (length >= count)
        weight: new Float64Array(0),
        hop: new Int8Array(0),
        parent: new Int32Array(0),
        rootVia: new Int32Array(0),
        unwatch: [],
      };
      if (s.mePub) intern(s, s.mePub, s.meTid);
      S.set(k, s);
    }
    return s;
  }

  function intern(s, pub, tid, firstTs) {
    const p = lc(pub);
    let id = s.pubToId.get(p);
    if (id !== undefined) {
      if (tid && !s.idToTid[id]) { s.idToTid[id] = tid; s.idToName[id] = nameOf(tid, p); }
      if (firstTs > 0 && (!s.idToFirstTs[id] || firstTs < s.idToFirstTs[id])) s.idToFirstTs[id] = firstTs;
      return id;
    }
    id = s.count++;
    s.pubToId.set(p, id);
    s.idToPub[id] = p;
    s.idToTid[id] = tid || "";
    s.idToName[id] = nameOf(tid, p);
    s.idToTags[id] = [];
    s.idToDirect[id] = 0;
    s.idToFirstTs[id] = firstTs > 0 ? firstTs : 0;
    s.vouchOut[id] = null;
    return id;
  }

  function patchPerson(s, pub, tid, tags, info) {
    const p = lc(pub);
    if (!PUB_RE.test(p) || p === s.mePub) return -1;
    const fts = Number(info && (info.firstTs || info.ts)) || 0;
    const id = intern(s, p, tid || (info && info.traceid) || "", fts);
    if (tid) { s.idToTid[id] = tid; s.idToName[id] = nameOf(tid, p); }
    const vis = Array.isArray(tags) ? tags.map(String).filter((t) => t && !isThread(t)) : [];
    s.idToTags[id] = vis;
    const via = info && info.via ? lc(info.via) : "";
    s.idToDirect[id] = (!via && (vis.length > 0 || s.bonds.has(p))) ? 1 : 0;
    s.flowDirty = true;
    return id;
  }

  function patchBond(s, b) {
    if (!b || !PUB_RE.test(lc(b.pub))) return;
    const p = lc(b.pub);
    if (p === s.mePub) return;
    const firstMs = b.first ? Number(b.first) * DAY_MS : 0;
    const id = intern(s, p, b.tid || "", firstMs);
    if (b.name && !s.idToTid[id]) s.idToName[id] = String(b.name);
    s.bonds.set(p, { n: Math.max(0, Number(b.n) || 0), net: Number(b.net) || 0, state: String(b.state || "live"), first: b.first || 0 });
    if (b.state === "faded") s.faded.add(p);
    else s.faded.delete(p);
    s.idToDirect[id] = 1;
    s.flowDirty = true;
  }

  function patchVouch(s, srcPub, targetPubs) {
    const sp = lc(srcPub);
    if (!PUB_RE.test(sp) || sp === s.mePub) return;
    const srcId = intern(s, sp, "");
    const prev = s.vouchOut[srcId];
    if (prev) {
      for (let i = 0; i < prev.length; i++) {
        const set = s.vouchIn.get(prev[i]);
        if (set) { set.delete(srcId); if (!set.size) s.vouchIn.delete(prev[i]); }
      }
      s.vouchOut[srcId] = null;
    }
    if (targetPubs && targetPubs.length) {
      const seen = new Set();
      const tmp = new Int32Array(targetPubs.length);
      let n = 0;
      for (let i = 0; i < targetPubs.length; i++) {
        const tp = lc(targetPubs[i]);
        if (!PUB_RE.test(tp) || tp === sp || tp === s.mePub) continue;
        const tid = intern(s, tp, "");
        if (seen.has(tid)) continue;
        seen.add(tid);
        tmp[n++] = tid;
        let inSet = s.vouchIn.get(tid);
        if (!inSet) { inSet = new Set(); s.vouchIn.set(tid, inSet); }
        inSet.add(srcId);
      }
      s.vouchOut[srcId] = n === tmp.length ? tmp : (n ? tmp.subarray(0, n) : null);
    }
    s.flowDirty = true;
  }

  // ---- Time-sliced 5-hop local-push trust flow + exact shortest-path BFS --------------------
  async function computeFlow(s) {
    const N = s.count;
    const weight = new Float64Array(N);
    const hop = new Int8Array(N);
    const parent = new Int32Array(N);
    const rootVia = new Int32Array(N);
    hop.fill(-1);
    parent.fill(-1);
    rootVia.fill(-1);

    const meId = s.mePub ? s.pubToId.get(s.mePub) : -1;
    if (meId >= 0) { hop[meId] = 0; weight[meId] = 1; }

    // Precompute faded flags as fast Uint8Array
    const fadedArr = new Uint8Array(N);
    for (const fp of s.faded) {
      const fid = s.pubToId.get(fp);
      if (fid !== undefined) fadedArr[fid] = 1;
    }

    // Seed direct people (hop = 1) proportional to bond maturity; merely tagged get BASE_TAG_W
    const directIds = [];
    const directRawW = [];
    let totalDirectW = 0;
    for (let id = 0; id < N; id++) {
      if (id === meId || !s.idToDirect[id]) continue;
      const pub = s.idToPub[id];
      const b = s.bonds.get(pub);
      const hasLiveBond = b && b.state !== "faded";
      const hasTag = s.idToTags[id].length > 0;
      let raw = 0;
      if (hasLiveBond) raw = 1 + Math.max(0, b.n);
      else if (hasTag && !fadedArr[id]) raw = BASE_TAG_W;
      else if (hasTag && fadedArr[id]) raw = BASE_TAG_W;
      if (raw <= 0) continue;
      directIds.push(id);
      directRawW.push(raw);
      totalDirectW += raw;
    }

    const rCur = new Float64Array(N);
    const rNext = new Float64Array(N);
    const bestFlow = new Float64Array(N);
    const inNext = new Uint8Array(N);
    let active = [];
    let bfsFrontier = [];

    if (totalDirectW > 0) {
      for (let i = 0; i < directIds.length; i++) {
        const id = directIds[i];
        const w = directRawW[i] / totalDirectW;
        hop[id] = 1;
        parent[id] = meId >= 0 ? meId : -1;
        rootVia[id] = id;
        bestFlow[id] = w;
        rCur[id] = w;
        active.push(id);
        if (!fadedArr[id]) bfsFrontier.push(id);
      }
    }

    let t0 = nowPerf();
    let ops = 0;
    const maybeYield = async () => {
      if ((++ops & 4095) === 0 && nowPerf() - t0 >= SLICE_MS) {
        await yieldSlice();
        t0 = nowPerf();
      }
    };

    for (let h = 1; h <= MAX_HOP; h++) {
      const nextActive = [];
      const nextBfs = [];
      const isLast = h === MAX_HOP;

      // 1) Local push wave: conserved flow (each keeps 1-PASS, passes PASS split over out-edges)
      for (let i = 0; i < active.length; i++) {
        const u = active[i];
        const r = rCur[u];
        rCur[u] = 0;
        if (r <= 0) continue;
        const out = s.vouchOut[u];
        if (fadedArr[u]) {
          // Faded people pass nothing onward.
          weight[u] += r * (1 - PASS);
          continue;
        }
        if (isLast || !out || !out.length || r <= RESIDUAL_EPS) {
          weight[u] += r;
          continue;
        }
        const keep = r * (1 - PASS);
        const share = (r * PASS) / out.length;
        weight[u] += keep;
        const uAtWave = hop[u] === h;
        for (let j = 0; j < out.length; j++) {
          const v = out[j];
          rNext[v] += share;
          if (!inNext[v]) { inNext[v] = 1; nextActive.push(v); }
          if (uAtWave) {
            if (hop[v] === -1) {
              hop[v] = h + 1;
              parent[v] = u;
              rootVia[v] = rootVia[u];
              bestFlow[v] = share;
              if (!fadedArr[v]) nextBfs.push(v);
            } else if (hop[v] === h + 1) {
              if (share > bestFlow[v] || (share === bestFlow[v] && s.idToPub[u] < s.idToPub[parent[v]])) {
                bestFlow[v] = share;
                parent[v] = u;
                rootVia[v] = rootVia[u];
              }
            }
          }
          if ((++ops & 8191) === 0 && nowPerf() - t0 >= SLICE_MS) { await yieldSlice(); t0 = nowPerf(); }
        }
      }

      // 2) Exact BFS completion for any frontier node whose residual was <= RESIDUAL_EPS
      if (!isLast) {
        for (let i = 0; i < bfsFrontier.length; i++) {
          const u = bfsFrontier[i];
          if (fadedArr[u]) continue;
          const out = s.vouchOut[u];
          if (!out || !out.length) continue;
          for (let j = 0; j < out.length; j++) {
            const v = out[j];
            if (hop[v] === -1) {
              hop[v] = h + 1;
              parent[v] = u;
              rootVia[v] = rootVia[u];
              bestFlow[v] = 0;
              if (!fadedArr[v]) nextBfs.push(v);
            } else if (hop[v] === h + 1 && bestFlow[v] === 0 && s.idToPub[u] < s.idToPub[parent[v]]) {
              parent[v] = u;
              rootVia[v] = rootVia[u];
            }
          }
          await maybeYield();
        }
      }

      for (let i = 0; i < nextActive.length; i++) {
        const v = nextActive[i];
        rCur[v] = rNext[v];
        rNext[v] = 0;
        inNext[v] = 0;
      }
      active = nextActive;
      bfsFrontier = nextBfs;
      if (!active.length && !bfsFrontier.length) break;
    }

    s.weight = weight;
    s.hop = hop;
    s.parent = parent;
    s.rootVia = rootVia;
    s.flowDirty = false;
    return s;
  }

  async function ensureFlow(k) {
    const s = st(k);
    if (s.building) await s.building;
    if (!s.bulkMode) {
      const curEpoch = k.trust ? k.trust.stanceEpoch : 0;
      if (!s.warm || s.stanceEpoch !== curEpoch) {
        s.building = syncFromKernel(k, s).finally(() => { s.building = null; });
        await s.building;
      }
    }
    if (s.flowDirty) {
      if (!s.flowPromise) s.flowPromise = computeFlow(s).finally(() => { s.flowPromise = null; });
      await s.flowPromise;
    }
    return s;
  }

  async function syncFromKernel(k, s) {
    let t0 = nowPerf();
    const curEpoch = k.trust ? k.trust.stanceEpoch : 0;
    const bv = k._svc && k._svc.has("bond") ? await k.call("bond.view").catch(() => null) : null;
    s.bonds.clear();
    s.faded.clear();
    if (bv) {
      for (const b of (bv.bonds || [])) patchBond(s, b);
      for (const e of (bv.echoes || [])) if (e && PUB_RE.test(lc(e.who))) s.faded.add(lc(e.who));
    }
    const idx = k.trust ? await k.trust._idx() : { pubToInfo: new Map(), pubToTags: new Map() };
    const seen = new Set();
    let i = 0;
    for (const [pub, tset] of idx.pubToTags) {
      if (pub === s.mePub) continue;
      seen.add(lc(pub));
      const info = idx.pubToInfo.get(pub) || null;
      patchPerson(s, pub, (info && info.traceid) || "", [...tset], info);
      if ((++i & 511) === 0 && nowPerf() - t0 >= SLICE_MS) { await yieldSlice(); t0 = nowPerf(); }
    }
    for (const [pub, info] of idx.pubToInfo) {
      if (pub === s.mePub || seen.has(lc(pub))) continue;
      seen.add(lc(pub));
      patchPerson(s, pub, info.traceid || "", [], info);
    }
    for (let id = 0; id < s.count; id++) {
      const pub = s.idToPub[id];
      if (pub === s.mePub || seen.has(pub)) continue;
      if (s.idToTags[id].length || (s.idToDirect[id] && !s.bonds.has(pub))) {
        s.idToTags[id] = [];
        s.idToDirect[id] = s.bonds.has(pub) ? 1 : 0;
        s.flowDirty = true;
      }
    }
    if (k.trust && typeof k.trust._ensureVouchStore === "function") {
      const vs = await k.trust._ensureVouchStore();
      if (!s.warm || s.vouchSyncAt !== vs.at) {
        let vi = 0;
        for (const [src, targets] of vs.bySrc) {
          patchVouch(s, src, [...targets.keys()]);
          if ((++vi & 255) === 0 && nowPerf() - t0 >= SLICE_MS) { await yieldSlice(); t0 = nowPerf(); }
        }
        s.vouchSyncAt = vs.at;
      }
    }
    if (!s.warm && k.ledger && typeof k.ledger.each === "function") {
      let li = 0;
      const held = new Map(); // every list held here, not only those of my own people: this is how far I can see
      await k.ledger.each(["contact"], (c) => {
        if (!c || !c.ts) return;
        const cp = lc(c.pub);
        if (PUB_RE.test(cp) && cp !== s.mePub) {
          const cid = s.pubToId.get(cp);
          if (cid !== undefined && (!s.idToFirstTs[cid] || c.ts < s.idToFirstTs[cid])) s.idToFirstTs[cid] = c.ts;
        }
        const segs = String(c.path || "").split(SEP);
        if (segs.length === 4 && segs[3] === "vouch" && c.hash && cp === lc(segs[2]) && cp !== s.mePub && held.size < 100000) {
          const h = held.get(cp);
          if (!h || c.ts > h.ts) held.set(cp, { ts: c.ts, hash: c.hash, tid: segs[1] });
        }
        if (segs.length === 6 && segs[3] === (L().TO_SEG || "to")) {
          const tp = lc(segs[5]);
          const tid = s.pubToId.get(tp);
          if (tid !== undefined && (!s.idToFirstTs[tid] || c.ts < s.idToFirstTs[tid])) s.idToFirstTs[tid] = c.ts;
        }
        li++;
      }).catch(() => {});
      for (const [pub, h] of held) {
        const doc = await k.blobs.getJSON(h.hash).catch(() => null);
        if (doc) patchVouchDoc(s, pub, h.tid, doc);
        if (nowPerf() - t0 >= SLICE_MS) { await yieldSlice(); t0 = nowPerf(); }
      }
    }
    s.stanceEpoch = curEpoch;
    s.warm = true;
  }

  /** One signed list of who somebody knows: the links, and the names he knows them by. */
  function patchVouchDoc(s, pub, tid, doc) {
    const people = doc && doc.people && typeof doc.people === "object" ? doc.people : {};
    const keys = Object.keys(people).slice(0, 50000);
    if (tid) intern(s, pub, String(tid).slice(0, 80));
    patchVouch(s, pub, keys);
    for (const t of keys) {
      const nm = people[t] && people[t].tid, id = s.pubToId.get(lc(t));
      if (nm && id !== undefined && !s.idToTid[id]) intern(s, t, String(nm).slice(0, 80));
    }
  }

  /** Time-sliced bulk loader for scale & property tests (100k people / 1M vouch edges). */
  async function loadBulk(k, data) {
    const s = st(k);
    s.count = 0; s.pubToId.clear(); s.idToPub = []; s.idToTid = []; s.idToName = [];
    s.idToTags = []; s.idToDirect = []; s.idToFirstTs = []; s.vouchOut = [];
    s.vouchIn.clear(); s.bonds.clear(); s.faded.clear();
    if (s.mePub) intern(s, s.mePub, s.meTid);

    let t0 = nowPerf(), maxSlice = 0, slices = 0;
    const checkSlice = async () => {
      const dt = nowPerf() - t0;
      if (dt >= SLICE_MS) { if (dt > maxSlice) maxSlice = dt; slices++; await yieldSlice(); t0 = nowPerf(); }
    };

    for (const b of (data.bonds || [])) patchBond(s, b);
    for (const fp of (data.faded || [])) if (PUB_RE.test(lc(fp))) s.faded.add(lc(fp));
    const contacts = data.contacts || [];
    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[i];
      patchPerson(s, c.pub, c.tid || "", c.tags || [], c);
      if ((i & 511) === 511) await checkSlice();
    }
    const vouches = data.vouches || [];
    for (let i = 0; i < vouches.length; i++) {
      const v = vouches[i];
      if (typeof v.srcId === "number" && v.targets) {
        const sid = v.srcId + (s.mePub ? 1 : 0);
        const arr = new Int32Array(v.targets.length);
        let n = 0;
        for (let j = 0; j < v.targets.length; j++) {
          const tid = v.targets[j] + (s.mePub ? 1 : 0);
          if (tid === sid || tid === 0) continue;
          arr[n++] = tid;
        }
        s.vouchOut[sid] = n === arr.length ? arr : arr.subarray(0, n);
      } else {
        patchVouch(s, v.src, v.targets);
      }
      if ((i & 255) === 255) await checkSlice();
    }
    s.bulkMode = true;
    s.warm = true;
    s.flowDirty = true;
    await computeFlow(s);
    return { count: s.count, slices, maxSliceMs: maxSlice };
  }

  // ---- STEP 2: Helpers & sense.read ---------------------------------------------------------
  function buildPath(s, id) {
    if (id === undefined || id < 0 || s.hop[id] <= 0) return [];
    const chain = [];
    let cur = id, guard = 0;
    while (cur >= 0 && s.hop[cur] >= 1 && guard++ <= MAX_HOP + 1) {
      chain.push({ pub: s.idToPub[cur], name: s.idToName[cur] });
      if (s.hop[cur] === 1) break;
      cur = s.parent[cur];
    }
    chain.reverse();
    return chain;
  }

  function primaryCircle(s, id, ranks) {
    if (id === undefined || id < 0) return "";
    const pick = (tags) => {
      if (!tags || !tags.length) return "";
      let best = tags[0], bestR = ranks.has(best) ? ranks.get(best).rank : 9999;
      for (let i = 1; i < tags.length; i++) {
        const t = tags[i], r = ranks.has(t) ? ranks.get(t).rank : 9999;
        if (r < bestR || (r === bestR && t < best)) { best = t; bestR = r; }
      }
      return best;
    };
    if (s.hop[id] === 1) {
      const own = pick(s.idToTags[id]);
      if (own) return own;
    }
    const rv = s.rootVia[id];
    if (rv >= 0) return pick(s.idToTags[rv]);
    return "";
  }

  function normActs(raw) {
    const out = [], seen = new Set();
    if (!Array.isArray(raw)) return out;
    for (const a of raw) {
      if (typeof a === "string" && a.trim() && !seen.has(a.trim())) {
        seen.add(a.trim()); out.push({ id: a.trim(), label: a.trim() });
      } else if (a && typeof a === "object" && a.id && !seen.has(String(a.id))) {
        const id = String(a.id);
        seen.add(id); out.push({ id, label: a.label != null ? a.label : id });
      }
    }
    return out;
  }

  function normFrom(raw) {
    if (typeof raw === "string") {
      const p = lc(raw);
      return PUB_RE.test(p) ? { pub: p, name: "" } : null;
    }
    if (raw && typeof raw === "object" && PUB_RE.test(lc(raw.pub))) {
      return { pub: lc(raw.pub), name: raw.name || raw.tid || "" };
    }
    return null;
  }

  async function resolveSelector(k, p) {
    const o = obj(p);
    let rawVoices = [];
    let acts = normActs(o.acts);
    let from = normFrom(o.from);
    let kind = o.kind ? String(o.kind) : "";
    let at = o.at ? toSegs(o.at) : [];
    let matterPath = o.path ? toSegs(o.path) : [];
    let matterObj = null;
    let sampled = false;

    if (Array.isArray(o.voices)) {
      rawVoices = o.voices;
      matterObj = { path: matterPath, at, kind, from, acts, facts: Array.isArray(o.facts) ? o.facts : [] };
    } else if (o.pile && k._svc && k._svc.has("matter")) {
      const items = [];
      let after = undefined, total = 0;
      for (let page = 0; page < 2; page++) {
        const res = await k.call("matter.list", { pile: String(o.pile), limit: 100, after }).catch(() => null);
        if (!res || !Array.isArray(res.items) || !res.items.length) break;
        total = Math.max(total, Number(res.total) || 0);
        for (const it of res.items) { if (items.length < 200) items.push(it); }
        if (!res.next || items.length >= 200) break;
        after = res.next;
      }
      if (total > 200) sampled = true;
      if (items.length) {
        // The one on the card speaks for the pile, so the asker shown is the asker counted.
        const face = o.face ? toSegs(o.face).join(SEP) : "";
        matterObj = (face && (items.find((x) => x.path.join(SEP) === face) || await k.call("matter.get", { path: toSegs(o.face) }).catch(() => null))) || items[0];
        if (!acts.length) acts = normActs(matterObj.acts);
        if (!from) from = normFrom(matterObj.from);
        if (!kind && matterObj.kind) kind = String(matterObj.kind);
        if (!at.length && matterObj.at) at = toSegs(matterObj.at);
      }
      for (let i = 0; i < items.length; i++) {
        const ans = await k.call("matter.answers", { path: items[i].path }).catch(() => []);
        if (Array.isArray(ans)) for (let j = 0; j < ans.length; j++) rawVoices.push(ans[j]);
      }
    } else if (o.path && k._svc && k._svc.has("matter")) {
      const segs = toSegs(o.path);
      matterPath = segs;
      matterObj = await k.call("matter.get", { path: segs }).catch(() => null);
      if (matterObj) {
        if (!acts.length) acts = normActs(matterObj.acts);
        if (!from) from = normFrom(matterObj.from);
        if (!kind && matterObj.kind) kind = String(matterObj.kind);
        if (!at.length && matterObj.at) at = toSegs(matterObj.at);
      }
      const ans = await k.call("matter.answers", { path: segs }).catch(() => []);
      if (Array.isArray(ans)) rawVoices = ans;
    }

    // Deduplicate voices by pub (latest ts wins) and filter invalid entries
    const byPub = new Map();
    for (let i = 0; i < rawVoices.length; i++) {
      const v = rawVoices[i];
      if (!v || typeof v !== "object") continue;
      const pub = lc(v.pub);
      if (!PUB_RE.test(pub)) continue;
      const act = String(v.act || "").trim();
      if (!act) continue;
      const ts = Number.isFinite(Number(v.ts)) ? Number(v.ts) : 0;
      const prev = byPub.get(pub);
      if (!prev || ts >= prev.ts) byPub.set(pub, { pub, act, ts });
    }
    return { voices: [...byPub.values()], acts, from, kind, at, matterPath, matterObj, sampled };
  }

  function buildNearSet(s, askerPub) {
    const nearSet = new Set();
    if (!askerPub || !PUB_RE.test(askerPub)) return nearSet;
    const aid = s.pubToId.get(askerPub);
    if (aid === undefined) return nearSet;
    // Outgoing vouches from asker: asker -> v
    const out = s.vouchOut[aid];
    if (out) for (let i = 0; i < out.length; i++) nearSet.add(out[i]);
    // Incoming vouches to asker: u -> asker
    const ins = s.vouchIn.get(aid);
    if (ins) {
      for (const uid of ins) nearSet.add(uid);
    } else if (s.bulkMode) {
      // Fallback when bulk fast-path skipped vouchIn
      for (let u = 0; u < s.count; u++) {
        const uo = s.vouchOut[u];
        if (!uo) continue;
        for (let j = 0; j < uo.length; j++) if (uo[j] === aid) { nearSet.add(u); break; }
      }
    }
    // If asker is me, my direct contacts are linked with me
    if (askerPub === s.mePub) {
      for (let id = 0; id < s.count; id++) if (s.hop[id] === 1) nearSet.add(id);
    }
    return nearSet;
  }

  function readHistory(k, s, kind, askerPub, curPathSegs) {
    const past = { n: 0, acts: {}, last: [] };
    const known = { n: 0, acts: {} };
    let asked = 0;
    const answered = {};
    const M = L() && L().Matter && typeof L().Matter._state === "function" ? L().Matter._state(k) : null;
    if (!M || !M.ix) return { past, known, asked, answered };

    const ix = M.ix;
    const fromId = askerPub ? ix.pubToId.get(askerPub) : undefined;
    if (fromId !== undefined) asked = ix.sourceCounts.get(fromId) || 0;

    const kindId = kind ? ix.kindToId.get(kind) : undefined;
    for (const [slot, ans] of ix.mineAns.entries()) {
      if (!ans || !ans.act) continue;
      if (fromId !== undefined && ix._get(slot, "from") === fromId) {
        answered[ans.act] = (answered[ans.act] || 0) + 1;
      }
      if (kindId !== undefined && ix._get(slot, "kind") === kindId) {
        past.n++;
        past.acts[ans.act] = (past.acts[ans.act] || 0) + 1;
        const pSegs = ix.slotPath(slot);
        const body = ix.getBody(pSegs.join(SEP));
        past.last.push({ ts: ans.ts || 0, act: ans.act, text: (body && body.text) || ix.kindLabelOf(kind), path: pSegs });
      }
    }
    past.last.sort((a, b) => b.ts - a.ts);
    if (past.last.length > 8) past.last.length = 8;

    if (kindId !== undefined && M.answersByMatter) {
      const curKey = curPathSegs && curPathSegs.length ? curPathSegs.join(SEP) : "";
      for (const [mk, aMap] of M.answersByMatter.entries()) {
        if (mk === curKey) continue;
        const slot = ix.pathToSlot.get(mk);
        if (slot === undefined || ix._get(slot, "kind") !== kindId) continue;
        for (const [pub, row] of aMap.entries()) {
          if (!row || !row.act) continue;
          const pid = s.pubToId.get(lc(pub));
          if (pid !== undefined && s.hop[pid] === 1) {
            known.n++;
            known.acts[row.act] = (known.acts[row.act] || 0) + 1;
          }
        }
      }
    }
    return { past, known, asked, answered };
  }

  async function readView(k, p) {
    const s = await ensureFlow(k);
    const sel = await resolveSelector(k, p);
    const { voices, from, kind, matterPath, matterObj, sampled } = sel;
    const now = Date.now();
    const ranks = presetRank();
    const nearSet = from ? buildNearSet(s, from.pub) : new Set();

    // Prepare act buckets (preserving declared acts order)
    const actMap = new Map();
    for (const a of sel.acts) {
      actMap.set(a.id, { id: a.id, label: a.label, n: 0, w: 0, rings: new Map(), nearN: 0, freshN: 0 });
    }
    const ensureAct = (id) => {
      let b = actMap.get(id);
      if (!b) { b = { id, label: id, n: 0, w: 0, rings: new Map(), nearN: 0, freshN: 0 }; actMap.set(id, b); }
      return b;
    };

    const ringMap = new Map();   // hop -> { hop, n, w }
    const byMap = new Map();     // groupId -> { id, label, kind, hop, n, w, actsW }
    const viaMap = new Map();    // rootViaId -> { id, n, w }

    let reached = 0, totalW = 0;
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i];
      const id = s.pubToId.get(v.pub);
      const h = id !== undefined ? s.hop[id] : -1;
      const w = (id !== undefined && h >= 0) ? s.weight[id] : 0;
      const isReached = h >= 0 && w > 0;
      const effHop = isReached ? h : -1;
      if (isReached) { reached++; totalW += w; }

      const ab = ensureAct(v.act);
      ab.n++;
      if (isReached) ab.w += w;
      let ar = ab.rings.get(effHop);
      if (!ar) { ar = { hop: effHop, n: 0, w: 0 }; ab.rings.set(effHop, ar); }
      ar.n++;
      if (isReached) ar.w += w;

      let rm = ringMap.get(effHop);
      if (!rm) { rm = { hop: effHop, n: 0, w: 0 }; ringMap.set(effHop, rm); }
      rm.n++;
      if (isReached) rm.w += w;

      if (id !== undefined && nearSet.has(id)) ab.nearN++;
      const firstTs = (id !== undefined && s.idToFirstTs[id] > 0) ? s.idToFirstTs[id] : (v.ts || now);
      if (now - firstTs < FRESH_MS) ab.freshN++;

      if (isReached) {
        let gid, glabel, gkind;
        if (effHop === 0) {
          gid = "v:" + s.mePub; glabel = "Me"; gkind = "via";
        } else {
          const tag = primaryCircle(s, id, ranks);
          if (tag) {
            gid = "c:" + tag; glabel = tagLabel(tag); gkind = "circle";
          } else {
            const rv = s.rootVia[id] >= 0 ? s.rootVia[id] : id;
            gid = "v:" + s.idToPub[rv]; glabel = s.idToName[rv]; gkind = "via";
          }
        }
        let gb = byMap.get(gid);
        if (!gb) { gb = { id: gid, label: glabel, kind: gkind, hop: effHop, n: 0, w: 0, actsW: {} }; byMap.set(gid, gb); }
        if (effHop < gb.hop) gb.hop = effHop;
        gb.n++; gb.w += w;
        gb.actsW[v.act] = (gb.actsW[v.act] || 0) + w;

        if (effHop >= 1) {
          const rv = s.rootVia[id] >= 0 ? s.rootVia[id] : id;
          let vb = viaMap.get(rv);
          if (!vb) { vb = { id: rv, n: 0, w: 0 }; viaMap.set(rv, vb); }
          vb.n++; vb.w += w;
        }
      }
    }

    const toShare = (w) => (totalW > 0 ? (w / totalW) * 100 : 0);
    const sortHop = (a, b) => (a.hop < 0 ? 99 : a.hop) - (b.hop < 0 ? 99 : b.hop);

    const actsOut = [];
    const nearOut = [];
    const freshOut = [];
    for (const ab of actMap.values()) {
      const rList = [...ab.rings.values()].map((r) => ({ hop: r.hop, n: r.n, share: r.hop < 0 ? 0 : toShare(r.w) })).sort(sortHop);
      actsOut.push({ id: ab.id, label: ab.label, n: ab.n, share: toShare(ab.w), rings: rList });
      nearOut.push({ act: ab.id, n: ab.nearN, of: ab.n });
      freshOut.push({ act: ab.id, n: ab.freshN, of: ab.n });
    }
    const ringsOut = [...ringMap.values()].map((r) => ({ hop: r.hop, n: r.n, share: r.hop < 0 ? 0 : toShare(r.w) })).sort(sortHop);
    const byOut = [...byMap.values()]
      .sort((a, b) => (b.w - a.w) || (b.n - a.n) || (a.id < b.id ? -1 : 1))
      .slice(0, 12)
      .map((g) => {
        const actsShare = {};
        for (const [aid, aw] of Object.entries(g.actsW)) actsShare[aid] = toShare(aw);
        return { id: g.id, label: g.label, kind: g.kind, hop: g.hop, n: g.n, share: toShare(g.w), acts: actsShare };
      });

    let one = null;
    for (const vb of viaMap.values()) {
      if (!one || vb.w > one.w || (vb.w === one.w && (vb.n > one.n || (vb.n === one.n && s.idToPub[vb.id] < one.pub)))) {
        one = { pub: s.idToPub[vb.id], name: s.idToName[vb.id], share: toShare(vb.w), n: vb.n, w: vb.w };
      }
    }
    if (one) delete one.w;

    const hist = readHistory(k, s, kind, from ? from.pub : "", matterPath);

    let asker = null;
    if (from && from.pub) {
      const aid = s.pubToId.get(from.pub);
      const ahop = aid !== undefined ? s.hop[aid] : -1;
      const abond = s.bonds.get(from.pub);
      asker = {
        pub: from.pub,
        name: (aid !== undefined && s.idToName[aid]) || from.name || from.pub.slice(0, 8),
        hop: ahop,
        path: buildPath(s, aid),
        tags: aid !== undefined ? s.idToTags[aid].slice() : [],
        bond: abond ? { n: abond.n, net: abond.net, state: abond.state } : null,
        asked: hist.asked,
        answered: hist.answered,
      };
    }

    let like = null;
    if (L() && L().Like && typeof L().Like.predict === "function") {
      try {
        const mForLike = matterObj || { path: matterPath, at: sel.at, kind, from, acts: sel.acts };
        like = await L().Like.predict(k, { matter: mForLike, acts: sel.acts });
      } catch { like = null; }
    }

    const out = {
      of: voices.length, reached, acts: actsOut, rings: ringsOut, by: byOut,
      one, asker, near: nearOut, fresh: freshOut, like: like || null,
      past: hist.past, known: hist.known,
    };
    if (sampled) out.sampled = true;
    return out;
  }

  // ---- STEP 3: sense.walk (unlimited drill-down) --------------------------------------------
  function pathIds(s, id) {
    if (id === undefined || id < 0 || s.hop[id] <= 0) return [];
    const out = [];
    let cur = id, guard = 0;
    while (cur >= 0 && s.hop[cur] >= 1 && guard++ <= MAX_HOP + 1) {
      out.push(cur);
      if (s.hop[cur] === 1) break;
      cur = s.parent[cur];
    }
    out.reverse();
    return out;
  }

  function makeGroupNode(id, label, list, toShare, fixedHop) {
    let minHop = fixedHop != null ? fixedHop : 99, wSum = 0;
    const actsW = {};
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (fixedHop == null && v.hop < minHop) minHop = v.hop;
      if (v.hop >= 0) {
        wSum += v.w;
        actsW[v.act] = (actsW[v.act] || 0) + v.w;
      }
    }
    const hop = fixedHop != null ? fixedHop : (minHop === 99 ? -1 : minHop);
    const acts = {};
    if (hop >= 0) for (const [aid, aw] of Object.entries(actsW)) acts[aid] = toShare(aw);
    return { id, kind: "group", label, hop, n: list.length, share: hop < 0 ? 0 : toShare(wSum), acts };
  }

  function makePersonNode(s, v, toShare) {
    const sh = v.hop >= 0 ? toShare(v.w) : 0;
    return {
      id: "p:" + v.pub, kind: "person", label: v.name, pub: v.pub,
      hop: v.hop, n: 1, share: sh, acts: v.hop >= 0 ? { [v.act]: sh } : {},
      act: v.act, ts: v.ts, path: buildPath(s, v.id),
    };
  }

  async function walkView(k, p) {
    const o = obj(p);
    const s = await ensureFlow(k);
    const sel = await resolveSelector(k, o);
    const lens = o.lens === "via" ? "via" : "circle";
    const at = Array.isArray(o.at) ? o.at.map(String).filter(Boolean) : [];
    const actFilter = o.act ? String(o.act) : "";
    const q = String(o.q || "").trim().toLowerCase();
    const limit = Math.max(1, Math.min(200, Math.floor(Number(o.limit) || 40)));
    const off = Math.max(0, Math.floor(Number(o.after) || 0));
    const ranks = presetRank();

    // Enrich voices once & compute total reached trust weight across full matter
    let totalW = 0;
    const all = [];
    for (let i = 0; i < sel.voices.length; i++) {
      const rv = sel.voices[i];
      const id = s.pubToId.get(rv.pub);
      const h = id !== undefined ? s.hop[id] : -1;
      const w = (id !== undefined && h >= 0) ? s.weight[id] : 0;
      const ok = h >= 0 && w > 0;
      if (ok) totalW += w;
      const name = id !== undefined ? s.idToName[id] : rv.pub.slice(0, 8);
      const tid = id !== undefined ? s.idToTid[id] : "";
      if (actFilter && rv.act !== actFilter) continue;
      if (q && !name.toLowerCase().includes(q) && !tid.toLowerCase().includes(q) && !rv.pub.includes(q) && !rv.act.toLowerCase().includes(q)) continue;
      const pids = ok && h >= 1 ? pathIds(s, id) : [];
      all.push({
        pub: rv.pub, act: rv.act, ts: rv.ts, id,
        hop: ok ? h : -1, w: ok ? w : 0, name, tid,
        pids, circle: ok && h >= 1 ? primaryCircle(s, id, ranks) : "",
      });
    }
    const toShare = (w) => (totalW > 0 ? (w / totalW) * 100 : 0);

    // Search mode at root: direct paginated person results
    if (q && !at.length) {
      all.sort((a, b) => (b.w - a.w) || a.name.localeCompare(b.name) || (a.pub < b.pub ? -1 : 1));
      const curW = all.reduce((acc, v) => acc + v.w, 0);
      const page = all.slice(off, off + limit).map((v) => makePersonNode(s, v, toShare));
      return { total: all.length, share: toShare(curW), nodes: page, next: off + limit < all.length ? String(off + limit) : null };
    }

    const groupRoot = (list) => {
      const gmap = new Map();
      const unreached = [];
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        if (v.hop < 0) { unreached.push(v); continue; }
        let gid, glabel;
        if (v.hop === 0) { gid = "v:" + s.mePub; glabel = "Me"; }
        else if (lens === "via") {
          const rid = v.pids[0];
          gid = "v:" + s.idToPub[rid]; glabel = s.idToName[rid];
        } else if (v.circle) {
          gid = "c:" + v.circle; glabel = tagLabel(v.circle);
        } else {
          const rid = v.pids[0];
          gid = "v:" + s.idToPub[rid]; glabel = s.idToName[rid];
        }
        let ent = gmap.get(gid);
        if (!ent) { ent = { id: gid, label: glabel, list: [] }; gmap.set(gid, ent); }
        ent.list.push(v);
      }
      const groups = [...gmap.values()]
        .map((e) => ({ node: makeGroupNode(e.id, e.label, e.list, toShare, null), list: e.list }))
        .sort((a, b) => (b.node.share - a.node.share) || (b.node.n - a.node.n) || (a.node.id < b.node.id ? -1 : 1));
      return { groups, unreached };
    };

    const packGroups = (groups, cap) => {
      if (groups.length <= cap) return groups.map((g) => g.node);
      const keep = Math.max(1, cap - 1);
      const top = groups.slice(0, keep).map((g) => g.node);
      const restList = [];
      for (let i = keep; i < groups.length; i++) for (const v of groups[i].list) restList.push(v);
      top.push(makeGroupNode("m:" + keep, "More (" + (groups.length - keep) + ")", restList, toShare, null));
      return top;
    };

    // Level 0
    if (!at.length) {
      const { groups, unreached } = groupRoot(all);
      const curW = all.reduce((acc, v) => acc + v.w, 0);
      const maxG = Math.min(limit, 8);
      const nodes = packGroups(groups, unreached.length ? Math.max(1, maxG) : maxG);
      if (unreached.length) nodes.push(makeGroupNode("x:unreached", "No link", unreached, toShare, -1));
      return { total: all.length, share: toShare(curW), nodes, next: null };
    }

    // Walk down `at` steps (supports unlimited nesting of c:, v:, m:, x:unreached)
    let cur = all;
    let pathDepth = 0;
    let inUnreached = false;
    let rootOverflow = 0;
    let subOverflow = 0;

    for (let step = 0; step < at.length; step++) {
      const token = at[step];
      if (token === "x:unreached") {
        cur = cur.filter((v) => v.hop < 0);
        inUnreached = true;
      } else if (token.startsWith("c:")) {
        const tag = token.slice(2);
        cur = cur.filter((v) => v.hop >= 1 && v.circle === tag);
        pathDepth = 0;
        subOverflow = 0;
      } else if (token.startsWith("v:")) {
        const pub = lc(token.slice(2));
        if (step === 0 || (step === rootOverflow && pathDepth === 0)) {
          cur = cur.filter((v) => (v.hop === 0 && v.pub === pub) || (v.pids.length > 0 && s.idToPub[v.pids[0]] === pub));
          pathDepth = 1;
        } else {
          cur = cur.filter((v) => v.pids.length > pathDepth && s.idToPub[v.pids[pathDepth]] === pub);
          pathDepth++;
        }
        subOverflow = 0;
      } else if (token.startsWith("m:")) {
        const skip = Math.max(0, Math.floor(Number(token.slice(2)) || 0));
        if (step === rootOverflow) {
          const { groups } = groupRoot(cur);
          const sliced = groups.slice(skip);
          cur = [];
          for (const g of sliced) for (const v of g.list) cur.push(v);
          rootOverflow++;
          if (step === at.length - 1) {
            const curW = cur.reduce((acc, v) => acc + v.w, 0);
            return { total: cur.length, share: toShare(curW), nodes: packGroups(sliced, Math.min(limit, 8)), next: null };
          }
        } else {
          subOverflow += skip;
        }
      }
    }

    const curW = cur.reduce((acc, v) => acc + v.w, 0);

    // Unreached group -> paginated person faces
    if (inUnreached) {
      cur.sort((a, b) => (b.ts - a.ts) || (a.pub < b.pub ? -1 : 1));
      const page = cur.slice(off, off + limit).map((v) => makePersonNode(s, v, toShare));
      return { total: cur.length, share: 0, nodes: page, next: off + limit < cur.length ? String(off + limit) : null };
    }

    // Inside a reached group: separate faces ending at current depth vs voices continuing deeper
    const hereFolk = [];
    const deeperByNext = new Map();
    for (let i = 0; i < cur.length; i++) {
      const v = cur[i];
      if (v.pids.length <= pathDepth) {
        hereFolk.push(v);
      } else {
        const nid = v.pids[pathDepth];
        let arr = deeperByNext.get(nid);
        if (!arr) { arr = []; deeperByNext.set(nid, arr); }
        arr.push(v);
      }
    }

    const subGroups = [];
    for (const [nid, arr] of deeperByNext.entries()) {
      const hasFurther = arr.some((v) => v.pids.length > pathDepth + 1);
      if (arr.length > 1 || hasFurther) {
        subGroups.push({
          node: makeGroupNode("v:" + s.idToPub[nid], s.idToName[nid], arr, toShare, null),
          list: arr,
        });
      } else {
        hereFolk.push(arr[0]);
      }
    }
    subGroups.sort((a, b) => (b.node.share - a.node.share) || (b.node.n - a.node.n) || (a.node.id < b.node.id ? -1 : 1));
    const visGroups = subOverflow ? subGroups.slice(subOverflow) : subGroups;

    hereFolk.sort((a, b) => (b.w - a.w) || a.name.localeCompare(b.name) || (a.pub < b.pub ? -1 : 1));
    const groupNodes = off === 0 ? packGroups(visGroups, Math.min(limit, 8)) : [];
    const folkPage = hereFolk.slice(off, off + limit).map((v) => makePersonNode(s, v, toShare));
    const next = off + limit < hereFolk.length ? String(off + limit) : null;
    return { total: cur.length, share: toShare(curW), nodes: [...groupNodes, ...folkPage], next };
  }

  // ---- STEP 4: LT.Sense.test (standing ways) + LT.Like bridge -------------------------------
  function cmpNum(val, op, target) {
    if (!Number.isFinite(val) || !Number.isFinite(target)) return null;
    if (op === "<") return val < target;
    if (op === "<=") return val <= target;
    if (op === ">") return val > target;
    if (op === ">=") return val >= target;
    if (op === "==" || op === "=") return val === target;
    if (op === "!=") return val !== target;
    return null;
  }

  function matterToSel(matter) {
    const m = obj(matter);
    const out = {};
    if (Array.isArray(m.voices)) out.voices = m.voices;
    else if (m.pile) out.pile = m.pile;
    else if (m.path) out.path = m.path;
    if (m.acts) out.acts = m.acts;
    if (m.from || m.fromPub) out.from = m.from || m.fromPub;
    if (m.kind) out.kind = m.kind;
    if (m.at) out.at = m.at;
    if (m.facts) out.facts = m.facts;
    return out;
  }

  async function testCond(k, cond, matter) {
    try {
      if (!Array.isArray(cond) || cond.length < 3 || !matter || typeof matter !== "object") return null;
      const key = String(cond[0] || "");
      const op = String(cond[1] || "");
      const target = Number(cond[2]);
      if (!key.startsWith("~") || !Number.isFinite(target)) return null;

      if (key === "~hop") {
        const from = normFrom(matter.from || matter.fromPub);
        if (!from || !from.pub) return null;
        const s = await ensureFlow(k);
        const id = s.pubToId.get(from.pub);
        const h = id !== undefined ? s.hop[id] : -1;
        if (h < 0) return (op === "<" || op === "<=" || op === "==" || op === "=") ? false : null;
        return cmpNum(h, op, target);
      }

      if (key === "~like") {
        if (!(L() && L().Like && typeof L().Like.predict === "function")) return null;
        const actId = cond[3] != null ? String(cond[3]).trim() : "";
        if (!actId) return null;
        const pred = await L().Like.predict(k, { matter, acts: normActs(matter.acts) }).catch(() => null);
        if (!pred || !Array.isArray(pred.acts) || !pred.acts.length) return null;
        const ent = pred.acts.find((x) => x && x.id === actId);
        if (!ent || !Number.isFinite(Number(ent.p))) return null;
        return cmpNum(Number(ent.p), op, target);
      }

      if (key.startsWith("~share:")) {
        const actId = key.slice(7).trim();
        if (!actId) return null;
        const res = await readView(k, matterToSel(matter));
        if (!res || res.reached === 0) return null;
        const a = (res.acts || []).find((x) => x.id === actId);
        return cmpNum(a ? a.share : 0, op, target);
      }

      if (key.startsWith("~near:")) {
        const actId = key.slice(6).trim();
        if (!actId) return null;
        const res = await readView(k, matterToSel(matter));
        if (!res || !res.asker || !res.asker.pub) return null;
        const ent = (res.near || []).find((x) => x.act === actId);
        if (!ent || !ent.of) return null;
        return cmpNum((ent.n / ent.of) * 100, op, target);
      }

      if (key === "~reached") {
        const res = await readView(k, matterToSel(matter));
        if (!res) return null;
        return cmpNum(res.reached, op, target);
      }

      return null;
    } catch {
      return null;
    }
  }

  async function forgetView(k, p) {
    if (L() && L().Like && typeof L().Like.forget === "function") return L().Like.forget(k, p);
    return { ok: true };
  }

  async function modelView(k) {
    if (L() && L().Like && typeof L().Like.info === "function") return L().Like.info(k);
    return null;
  }

  function mount(k) {
    const s = st(k);
    if (k.db && k.db.watch) {
      s.unwatch.push(k.db.watch(["contact"], async (path, pub, rec) => {
        if (!s.warm || s.bulkMode) return;
        const segs = String(path || "").split(SEP);
        if (segs[0] !== "contact") return;
        if (segs.length === 6 && segs[2] === s.mePub && segs[3] === (L().TO_SEG || "to") && lc(pub) === s.mePub) {
          const peerPub = lc(segs[5]);
          const tags = await k.trust.tagsOf(peerPub).catch(() => []);
          const info = await k.trust.peerInfo(peerPub).catch(() => null);
          patchPerson(s, peerPub, (info && info.traceid) || segs[4], tags, Object.assign({}, info, { ts: rec && rec.ts }));
          return;
        }
        if (segs.length === 4 && segs[3] === "vouch" && lc(pub) === lc(segs[2]) && lc(pub) !== s.mePub) {
          const doc = rec && rec.hash ? await k.blobs.getJSON(rec.hash).catch(() => null) : null;
          patchVouchDoc(s, lc(pub), segs[1], doc);
        }
      }));
    }
    if (k.on) {
      k.on("identity", () => { for (const f of s.unwatch) try { f(); } catch {} S.delete(k); });
      k.on("bond", () => { if (s.warm && !s.bulkMode) { s.stanceEpoch = -1; s.flowDirty = true; } });
    }

    k.svc("sense", {
      read: (p) => readView(k, p),
      walk: (p) => walkView(k, p),
      forget: (p) => forgetView(k, p),
      model: () => modelView(k),
    }, {
      _hint: "device-local trust flow, voice provenance, drill-down, and learner bridge",
      read: { hint: "trust distribution & provenance for a matter, pile, or voices", sig: "<json>", readOnly: true },
      walk: { hint: "drill down into trust streams {path|pile|voices, at, lens, act?, q?, after?, limit?}", sig: "<json>", readOnly: true },
      forget: { hint: "forget learner records via LT.Like if present", sig: "<json>" },
      model: { hint: "inspect learner model state via LT.Like if present", sig: "", readOnly: true },
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Sense: {
      mount, ensureFlow, loadBulk, computeFlow, read: readView, walk: walkView,
      test: testCond, forget: forgetView, model: modelView,
      patchPerson, patchBond, patchVouch, _state: st,
      /** The name this device knows somebody by, or "". */
      name(k, pub) { const s = S.get(k), id = s ? s.pubToId.get(lc(pub)) : undefined; return id !== undefined && s.idToTid[id] ? s.idToName[id] : ""; },
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/sense.js", __lt_core_sense);
})();
