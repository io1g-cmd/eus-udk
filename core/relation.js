// core/relation.js — relation/: read model, semantic-zoom map, policy table, exact previews,
// undoable apply, person reach/why, search, and factual network health.
// Designed for 100k+ contacts, 1M+ vouch edges, 2k+ tags, and 5k+ law paths using compact
// integer-interned indices, incremental single-change patches, equivalence-class previews,
// and <=16ms time-sliced bulk builds. Writing still flows through trust / people / key.
(function __lt_core_relation() {
  const SEP = "\n";
  const PUB_RE = /^[0-9a-f]{64}$/i;
  const SLICE_MS = 8;         // yield well inside 16ms frame budget during bulk index builds
  const UNDO_MAX = 32;
  const STALE_DAYS = 90;
  const EXPIRE_DAYS = 14;
  const INTRO_PCT = 30;
  const DAY_MS = 86400000;

  const L = () => window.LT;
  const U = () => L().U;
  const lc = (s) => String(s || "").toLowerCase();
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
  const pathKey = (p) => toSegs(p).join(SEP);
  const slashKey = (p) => toSegs(p).join("/");
  const isThread = (t) => !!(L().isThreadTag ? L().isThreadTag(t) : String(t || "").startsWith("p:"));
  const isEvery = (t) => String(t || "") === "everyone";
  const hueOf = (s) => {
    let h = 0;
    const str = String(s || "");
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return h % 360;
  };
  const nameOf = (tid, pub) => (L().shortName ? L().shortName(tid, pub) : (String(tid || "").trim().split("@")[0] || String(pub || "").slice(0, 8)));
  const nowPerf = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
  const unrefT = (t) => { if (t && typeof t.unref === "function") t.unref(); return t; };
  const yieldSlice = () => new Promise((r) => setTimeout(r, 0));
  const ROOT_LABELS = { hub: "Programs", contact: "Contacts", profile: "Profile", activity: "Activity", store: "Store", topic: "Topics", key: "Keys" };
  const presetMap = () => new Map((L().TAG_PRESETS || []).map((p) => [p.tag, p]));
  const tagLabel = (tag) => (L().tagLabel ? L().tagLabel(tag) : tag);

  // ---- PolicyTree: ONE canonical builder/patcher/resolver (zero copies across build/patch/bulk/preview) ----
  const parentOf = (key) => (!key ? null : (key.lastIndexOf(SEP) < 0 ? "" : key.slice(0, key.lastIndexOf(SEP))));
  function putPolicyNode(tree, key, rawList) {
    const old = tree.nodes.get(key);
    if (old) for (const t of old.raw) { const set = tree.tagToPaths.get(t.tag); if (set) { set.delete(key); if (!set.size) tree.tagToPaths.delete(t.tag); } }
    if (rawList == null) { tree.nodes.delete(key); return; }
    const segs = toSegs(key);
    for (let i = 0; i < segs.length; i++) {
      const par = i === 0 ? "" : segs.slice(0, i).join(SEP);
      let cs = tree.children.get(par); if (!cs) { cs = new Set(); tree.children.set(par, cs); }
      cs.add(segs.slice(0, i + 1).join(SEP));
    }
    const list = Array.isArray(rawList) ? rawList : [], parsed = [];
    for (const s of list) {
      const t = L().parsePathTag(s); if (!t) continue;
      parsed.push(t);
      if (t.tag) { let set = tree.tagToPaths.get(t.tag); if (!set) { set = new Set(); tree.tagToPaths.set(t.tag, set); } set.add(key); }
    }
    tree.nodes.set(key, { path: key, segs, cut: !parsed.length, raw: parsed, resolved: null });
  }
  function resolveNodeBody(key, node, up) {
    if (node.cut || !node.raw.length) return { path: key, cut: true, tags: [], collapsed: null };
    const filled = [];
    for (const t of node.raw) {
      const same = up && !up.cut ? up.tags.find((x) => x.tag === t.tag) : null;
      const donor = up && !up.cut ? (same || L().clockDonor(up.tags) || up.collapsed) : null;
      const f = L().fillPathTag(t, donor); if (f) filled.push(f);
    }
    return { path: key, cut: false, tags: filled, collapsed: L().collapseTagLaws(filled) };
  }
  function attachResolver(tree, dirtySet) {
    const memo = new Map();
    const resolve = (key) => {
      if (memo.has(key)) return memo.get(key);
      const node = tree.nodes.get(key);
      if (node && node.resolved && (!dirtySet || !dirtySet.has(key))) { memo.set(key, node.resolved); return node.resolved; }
      const par = parentOf(key), up = par == null ? null : resolve(par);
      if (!node) { memo.set(key, up || null); return up || null; }
      const r = resolveNodeBody(key, node, up);
      memo.set(key, r); node.resolved = r; return r;
    };
    tree.resolve = resolve;
    return resolve;
  }
  function buildPolicyTree(doc) {
    const tree = { doc: Object.assign({}, doc || {}), nodes: new Map(), tagToPaths: new Map(), children: new Map(), resolve: null };
    for (const [rawPath, rawList] of Object.entries(doc || {})) putPolicyNode(tree, toSegs(rawPath).join(SEP), rawList);
    const resolve = attachResolver(tree, null);
    for (const key of tree.nodes.keys()) resolve(key);
    return tree;
  }

  /** Find nearest governing policy node at or above pathKey. */
  function resolveAtTree(tree, key) {
    let cur = key;
    while (cur != null) {
      if (tree.nodes.has(cur)) return { at: cur, node: tree.nodes.get(cur), res: tree.resolve(cur) };
      cur = cur === "" ? null : parentOf(cur);
    }
    return null;
  }

  /**
   * Compute exact effective policy map (pathKey -> { cut } | activeLaw) for one peer signature,
   * matching Trust.policyFor() bit-for-bit.
   */
  function evalPolicyFor(tree, tagSet, cap, deniedOnlySys) {
    const peerHits = (t) => (!deniedOnlySys && isEvery(t.tag)) || tagSet.has(t.tag);
    const directHit = new Set();
    if (!deniedOnlySys) {
      const ev = tree.tagToPaths.get("everyone");
      if (ev) for (const p of ev) directHit.add(p);
    }
    for (const t of tagSet) {
      const ps = tree.tagToPaths.get(t);
      if (ps) for (const p of ps) directHit.add(p);
    }
    if (!directHit.size) return new Map();

    // Ancestor + descendant closure in O(|relevant| * depth + subtree)
    const relevant = new Set(directHit);
    for (const r of directHit) {
      let p = parentOf(r);
      while (p != null) { if (tree.nodes.has(p)) relevant.add(p); p = p === "" ? null : parentOf(p); }
    }
    // Walk descendants of directHit via children trie
    const stack = [...directHit];
    while (stack.length) {
      const cur = stack.pop();
      const kids = tree.children.get(cur);
      if (!kids) continue;
      for (const ch of kids) {
        if (tree.nodes.has(ch)) relevant.add(ch);
        if (tree.children.has(ch)) stack.push(ch);
      }
    }

    const out = new Map();
    for (const key of relevant) {
      const node = tree.nodes.get(key);
      if (!node) continue;
      if (node.cut || !node.raw.length) { out.set(key, { cut: true }); continue; }
      const res = node.resolved || tree.resolve(key);
      if (!res || res.cut || !res.tags.length) continue;
      const hit = res.tags.filter(peerHits);
      if (!hit.length) { out.set(key, { cut: true }); continue; }
      const union = L().resolvePeerHit ? L().resolvePeerHit(hit) : L().collapseTagLaws(hit);
      if (!union || union.cut) { out.set(key, { cut: true, exception: !!(union && union.exception) }); continue; }
      const c = L().clampLaw(union, cap);
      if (!c) { out.set(key, { cut: true }); continue; }
      out.set(key, {
        cut: false, mode: c.mode, freq: c.freq | 0, xfer: c.xfer, audit: c.audit,
        tag: c.tag, raw: c.raw, intro: !!c.intro, exception: !!union.exception,
      });
    }
    return out;
  }

  /**
   * Fast restricted evaluation over a specific path subset (used for equivalence-class previews
   * on 100k contacts × 5k paths without re-scanning untouched subtrees).
   */
  function evalSubsetFor(tree, pathSubset, tagSet, cap, deniedOnlySys) {
    const peerHits = (t) => (!deniedOnlySys && isEvery(t.tag)) || tagSet.has(t.tag);
    // Check if peer hits any path in tree (to know whether an unrelated cut in pathSubset is relevant)
    const relevant = new Set();
    const directHit = new Set();
    for (const key of pathSubset) {
      const node = tree.nodes.get(key);
      if (node && node.raw.some(peerHits)) directHit.add(key);
    }
    // Also check if any ancestor ABOVE pathSubset is a directHit for this peer
    const checkedAnc = new Map();
    const hasHitAncestor = (key) => {
      let cur = parentOf(key);
      while (cur != null) {
        if (checkedAnc.has(cur)) return checkedAnc.get(cur);
        const n = tree.nodes.get(cur);
        if (n && n.raw.some(peerHits)) { checkedAnc.set(cur, true); return true; }
        cur = cur === "" ? null : parentOf(cur);
      }
      return false;
    };
    for (const key of directHit) {
      relevant.add(key);
      let p = parentOf(key);
      while (p != null) { if (pathSubset.has(p) && tree.nodes.has(p)) relevant.add(p); p = p === "" ? null : parentOf(p); }
    }
    for (const key of pathSubset) {
      if (relevant.has(key) || !tree.nodes.has(key)) continue;
      if (hasHitAncestor(key)) relevant.add(key);
    }
    const out = new Map();
    for (const key of relevant) {
      const node = tree.nodes.get(key);
      if (!node) continue;
      if (node.cut || !node.raw.length) { out.set(key, { cut: true }); continue; }
      const res = node.resolved || tree.resolve(key);
      if (!res || res.cut || !res.tags.length) continue;
      const hit = res.tags.filter(peerHits);
      if (!hit.length) { out.set(key, { cut: true }); continue; }
      const union = L().resolvePeerHit ? L().resolvePeerHit(hit) : L().collapseTagLaws(hit);
      if (!union || union.cut) { out.set(key, { cut: true, exception: !!(union && union.exception) }); continue; }
      const c = L().clampLaw(union, cap);
      if (!c) { out.set(key, { cut: true }); continue; }
      out.set(key, {
        cut: false, mode: c.mode, freq: c.freq | 0, xfer: c.xfer, audit: c.audit,
        tag: c.tag, raw: c.raw, intro: !!c.intro, exception: !!union.exception,
      });
    }
    return out;
  }

  // ---- Compact incremental RelIndex (100k contacts, 1M vouch edges, 2k tags, 5k paths) ------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        warm: false, building: null, epoch: 0,
        // Interned people arrays (id = 0..count-1)
        count: 0,
        pubToId: new Map(),
        idToPub: [],
        idToTid: [],
        idToName: [],
        idToVia: [],       // int (-1 = direct)
        idToDepth: [],     // uint8
        idToCap: [],       // Cap | null
        idToCapStr: [],    // string
        idToAt: [],        // string
        idToLastTs: [],    // number (ms)
        idToTags: [],      // string[] (non-thread tags)
        idToAllTags: [],   // string[] (incl. dyad p:<pub>)
        // Inverted tag -> Set<id>
        tagMembers: new Map(),
        // Introducer tree: viaId -> Set<childId> + cached subtree sizes
        introKids: new Map(),
        introDirty: true,
        introSubSize: null,
        // Compact vouch adjacency (integer ids)
        vouchOut: new Map(),  // srcId -> Int32Array | number[]
        vouchIn: new Map(),   // targetId -> number[]
        vouchInCount: null,   // Int32Array (grown dynamically)
        vouchHeard: 0,        // count of contacts with a vouch doc
        vouchEdges: 0,
        vouchClusterDirty: true,
        vouchClusters: null,  // Map<clusterId, { id, label, members: number[], anchorId }>
        vouchClusterOf: null, // Map<id, clusterId>
        // Policy trie + cached policy epoch
        policy: null,
        policyEpoch: -1,
        // Undo / redo batches (persisted in k.local across reloads)
        undo: new Map(),
        undoOrder: [],
        redo: new Map(),
        redoOrder: [],
        undoLoaded: false,
        // Custom bulk benchmark mode (skips ledger overwrite when seeded directly)
        bulkMode: false,
        bulkBonds: null,
        bulkGrants: null,
        unwatch: [],
      };
      S.set(k, s);
    }
    return s;
  }

  function ensureCapArrays(s, id) {
    if (!s.vouchInCount || id >= s.vouchInCount.length) {
      const next = new Int32Array(Math.max(1024, (id + 1) * 2));
      if (s.vouchInCount) next.set(s.vouchInCount);
      s.vouchInCount = next;
    }
  }

  function internPerson(s, pub, tid) {
    const p = lc(pub);
    let id = s.pubToId.get(p);
    if (id !== undefined) {
      if (tid && !s.idToTid[id]) { s.idToTid[id] = tid; s.idToName[id] = nameOf(tid, p); }
      return id;
    }
    id = s.count++;
    s.pubToId.set(p, id);
    s.idToPub[id] = p;
    s.idToTid[id] = tid || "";
    s.idToName[id] = nameOf(tid, p);
    s.idToVia[id] = -1;
    s.idToDepth[id] = 0;
    s.idToCap[id] = null;
    s.idToCapStr[id] = "";
    s.idToAt[id] = "";
    s.idToLastTs[id] = 0;
    s.idToTags[id] = [];
    s.idToAllTags[id] = [];
    ensureCapArrays(s, id);
    return id;
  }

  /** O(k) incremental patch of ONE person in RelIndex (never rebuilds all contacts). */
  function patchPersonInIndex(s, pub, tid, allTags, info) {
    const p = lc(pub);
    if (!PUB_RE.test(p)) return -1;
    const id = internPerson(s, p, tid || (info && info.traceid) || "");
    if (tid) { s.idToTid[id] = tid; s.idToName[id] = nameOf(tid, p); }

    // Update tag memberships incrementally
    const oldTags = s.idToTags[id] || [];
    const newAll = Array.isArray(allTags) ? allTags.map(String).filter(Boolean) : [];
    const newVis = newAll.filter((t) => !isThread(t));
    for (const t of oldTags) {
      const set = s.tagMembers.get(t);
      if (set) { set.delete(id); if (!set.size) s.tagMembers.delete(t); }
    }
    s.idToTags[id] = newVis;
    s.idToAllTags[id] = newAll;
    for (const t of newVis) {
      let set = s.tagMembers.get(t);
      if (!set) { set = new Set(); s.tagMembers.set(t, set); }
      set.add(id);
    }

    // Update introducer link incrementally
    const oldVia = s.idToVia[id];
    const viaPub = info && info.via ? lc(info.via) : "";
    const newVia = viaPub && PUB_RE.test(viaPub) && viaPub !== p ? internPerson(s, viaPub, "") : -1;
    if (oldVia !== newVia) {
      if (oldVia >= 0) {
        const ks = s.introKids.get(oldVia);
        if (ks) { ks.delete(id); if (!ks.size) s.introKids.delete(oldVia); }
      }
      s.idToVia[id] = newVia;
      if (newVia >= 0) {
        let ks = s.introKids.get(newVia);
        if (!ks) { ks = new Set(); s.introKids.set(newVia, ks); }
        ks.add(id);
      }
      s.introDirty = true;
    }
    s.idToDepth[id] = (info && info.depth) | 0;
    s.idToCap[id] = (info && info.cap) || null;
    s.idToCapStr[id] = s.idToCap[id] ? L().formatCap(s.idToCap[id]) : "";
    s.idToAt[id] = (info && info.at) || "";
    if (info && info.ts) s.idToLastTs[id] = Math.max(s.idToLastTs[id] || 0, info.ts);
    return id;
  }

  /** O(deg(src)) incremental vouch update for one source peer. */
  function patchVouchInIndex(s, srcPub, targetPubs) {
    const srcId = s.pubToId.get(lc(srcPub));
    if (srcId === undefined) return;
    const prev = s.vouchOut.get(srcId);
    if (prev) {
      for (let i = 0; i < prev.length; i++) {
        const tid = prev[i];
        if (s.vouchInCount[tid] > 0) s.vouchInCount[tid]--;
        const arr = s.vouchIn.get(tid);
        if (arr) {
          const idx = arr.indexOf(srcId);
          if (idx >= 0) { arr[idx] = arr[arr.length - 1]; arr.pop(); }
        }
      }
      s.vouchEdges -= prev.length;
      s.vouchOut.delete(srcId);
      s.vouchHeard = Math.max(0, s.vouchHeard - 1);
    }
    if (targetPubs && targetPubs.length) {
      const list = new Int32Array(targetPubs.length);
      let n = 0;
      for (const tp of targetPubs) {
        const tid = s.pubToId.get(lc(tp));
        if (tid === undefined || tid === srcId) continue;
        list[n++] = tid;
        s.vouchInCount[tid]++;
        let inArr = s.vouchIn.get(tid);
        if (!inArr) { inArr = []; s.vouchIn.set(tid, inArr); }
        inArr.push(srcId);
      }
      const trimmed = n === list.length ? list : list.subarray(0, n);
      s.vouchOut.set(srcId, trimmed);
      s.vouchEdges += n;
      s.vouchHeard++;
    }
    s.vouchClusterDirty = true;
  }

  /** O(subtree) incremental patch of ONE path in PolicyTree. */
  function patchPolicyInIndex(s, pathKeyStr, rawList) {
    if (!s.policy) return;
    const tree = s.policy, doc = Object.assign({}, tree.doc);
    if (rawList == null) delete doc[pathKeyStr]; else doc[pathKeyStr] = rawList.slice();
    tree.doc = doc;
    putPolicyNode(tree, pathKeyStr, rawList);
    tree.resolve = (key) => { let cur = key; while (cur != null) { const n = tree.nodes.get(cur); if (n) return n.resolved; cur = cur === "" ? null : parentOf(cur); } return null; };
    const stack = [pathKeyStr], seen = new Set();
    while (stack.length) {
      const cur = stack.pop(); if (seen.has(cur)) continue; seen.add(cur);
      const node = tree.nodes.get(cur);
      if (node) { const par = parentOf(cur); node.resolved = resolveNodeBody(cur, node, par == null ? null : ((resolveAtTree(tree, par) || {}).res || null)); }
      const kids = tree.children.get(cur); if (kids) for (const ch of kids) stack.push(ch);
    }
  }

  /** Time-sliced warm build from Trust + Ledger + Blobs (never blocks > 16ms per slice). */
  async function ensureIndex(k) {
    const s = st(k);
    if (s.bulkMode && s.warm) return s;
    if (s.building) return s.building;
    if (s.warm && s.policyEpoch === k.trust.stanceEpoch && s.policy) return s;

    s.building = (async () => {
      let t0 = nowPerf();
      const doc = await k.trust.readPolicyDoc().catch(() => ({}));
      s.policy = buildPolicyTree(doc);
      s.policyEpoch = k.trust.stanceEpoch;

      if (!s.warm) {
        const idx = await k.trust._idx();
        let i = 0;
        for (const [pub, info] of idx.pubToInfo) {
          if (pub === k.id.pubHex) continue;
          const tags = [...(idx.pubToTags.get(pub) || [])];
          patchPersonInIndex(s, pub, info.traceid || "", tags, info);
          if ((++i & 511) === 0 && nowPerf() - t0 >= SLICE_MS) { await yieldSlice(); t0 = nowPerf(); }
        }
        // Also ensure any peer only in pubToTags (e.g. system-derived bond tag) is indexed
        for (const [pub, tset] of idx.pubToTags) {
          if (pub === k.id.pubHex || s.pubToId.has(lc(pub))) continue;
          patchPersonInIndex(s, pub, "", [...tset], null);
        }
        // Load vouch index in sliced pass
        const vs = await k.trust._ensureVouchStore();
        let vi = 0;
        for (const [src, targets] of vs.bySrc) {
          patchVouchInIndex(s, src, [...targets.keys()]);
          if ((++vi & 255) === 0 && nowPerf() - t0 >= SLICE_MS) { await yieldSlice(); t0 = nowPerf(); }
        }
        s.vouchHeard = vs.seenSrc.size;
        s.warm = true;
      } else {
        // Sync any tag changes since last stanceEpoch without full vouch rebuild
        const idx = await k.trust._idx();
        let i = 0;
        for (const [pub, tset] of idx.pubToTags) {
          if (pub === k.id.pubHex) continue;
          const info = idx.pubToInfo.get(pub) || null;
          const id = s.pubToId.get(lc(pub));
          const all = [...tset];
          const prev = id !== undefined ? s.idToAllTags[id] : null;
          if (!prev || prev.length !== all.length || prev.some((x, j) => x !== all[j])) {
            patchPersonInIndex(s, pub, (info && info.traceid) || "", all, info);
          }
          if ((++i & 1023) === 0 && nowPerf() - t0 >= SLICE_MS) { await yieldSlice(); t0 = nowPerf(); }
        }
        // Drop any person who lost all tags
        for (let id = 0; id < s.count; id++) {
          const pub = s.idToPub[id];
          if (s.idToAllTags[id].length && !idx.pubToTags.has(pub)) {
            patchPersonInIndex(s, pub, s.idToTid[id], [], null);
          }
        }
      }
      s.building = null;
      return s;
    })();
    return s.building;
  }

  /** Time-sliced bulk loader for scale testing (100k contacts, 1M vouch edges, 2k tags, 5k paths). */
  async function loadBulk(k, data) {
    const s = st(k);
    // Reset cleanly
    s.count = 0; s.pubToId.clear(); s.idToPub = []; s.idToTid = []; s.idToName = [];
    s.idToVia = []; s.idToDepth = []; s.idToCap = []; s.idToCapStr = []; s.idToAt = [];
    s.idToLastTs = []; s.idToTags = []; s.idToAllTags = [];
    s.tagMembers.clear(); s.introKids.clear(); s.introDirty = true;
    s.vouchOut.clear(); s.vouchIn.clear(); s.vouchInCount = new Int32Array(Math.max(1024, (data.contacts || []).length + 16));
    s.vouchHeard = 0; s.vouchEdges = 0; s.vouchClusterDirty = true;

    let maxSlice = 0, slices = 0;
    let t0 = nowPerf();
    const checkSlice = async () => {
      const dt = nowPerf() - t0;
      if (dt >= SLICE_MS) {
        if (dt > maxSlice) maxSlice = dt;
        slices++;
        await yieldSlice();
        t0 = nowPerf();
      }
    };

    const contacts = data.contacts || [];
    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[i];
      patchPersonInIndex(s, c.pub, c.tid || "", c.tags || [], c);
      if ((i & 255) === 255) await checkSlice();
    }
    const vouches = data.vouches || [];
    for (let i = 0; i < vouches.length; i++) {
      const v = vouches[i];
      // Fast integer-id path when src/targets are already interned indices
      if (typeof v.srcId === "number" && v.targets) {
        const srcId = v.srcId, arr = v.targets;
        s.vouchOut.set(srcId, arr);
        for (let j = 0; j < arr.length; j++) {
          const tid = arr[j];
          s.vouchInCount[tid]++;
          let inArr = s.vouchIn.get(tid);
          if (!inArr) { inArr = []; s.vouchIn.set(tid, inArr); }
          inArr.push(srcId);
        }
        s.vouchEdges += arr.length;
        s.vouchHeard++;
      } else {
        patchVouchInIndex(s, v.src, v.targets);
      }
      if ((i & 63) === 63) await checkSlice();
    }
    await checkSlice();
    // Build PolicyTree in <=16ms slices reusing putPolicyNode + attachResolver
    const doc = Object.assign({}, data.policy || {}), tree = { doc, nodes: new Map(), tagToPaths: new Map(), children: new Map(), resolve: null };
    const entries = Object.entries(doc);
    for (let i = 0; i < entries.length; i++) { putPolicyNode(tree, toSegs(entries[i][0]).join(SEP), entries[i][1]); if ((i & 255) === 255) await checkSlice(); }
    const resolve = attachResolver(tree, null);
    let ri = 0; for (const key of tree.nodes.keys()) { resolve(key); if ((++ri & 255) === 255) await checkSlice(); }
    s.policy = tree;
    s.policyEpoch = k.trust ? k.trust.stanceEpoch : 0;
    s.bulkBonds = data.bonds || null;
    s.bulkGrants = data.grants || null;
    s.bulkMode = true;
    s.warm = true;
    const endDt = nowPerf() - t0;
    if (endDt > maxSlice) maxSlice = endDt;
    return { contacts: s.count, vouchEdges: s.vouchEdges, tags: s.tagMembers.size, paths: s.policy.nodes.size, slices, maxSliceMs: maxSlice };
  }

  function ensureIntroSizes(s) {
    if (!s.introDirty && s.introSubSize && s.introSubSize.length >= s.count) return s.introSubSize;
    const sub = new Int32Array(s.count);
    // Iterative post-order / depth-descending accumulation (safe even for deep chains)
    const order = [];
    for (let i = 0; i < s.count; i++) if (s.idToVia[i] >= 0) order.push(i);
    order.sort((a, b) => (s.idToDepth[b] | 0) - (s.idToDepth[a] | 0));
    for (const id of order) {
      const via = s.idToVia[id];
      if (via >= 0) sub[via] += 1 + sub[id];
    }
    s.introSubSize = sub;
    s.introDirty = false;
    return sub;
  }

  /** Deterministic vouch community clustering (highest-degree voucher anchor per person). */
  function ensureVouchClusters(s) {
    if (!s.vouchClusterDirty && s.vouchClusters) return s.vouchClusters;
    const clusters = new Map();
    const of = new Map();
    for (let id = 0; id < s.count; id++) {
      if (!s.idToTags[id].length && !s.vouchInCount[id]) continue;
      const ins = s.vouchIn.get(id);
      let anchor = -1, bestDeg = -1;
      if (ins && ins.length) {
        for (let i = 0; i < ins.length; i++) {
          const v = ins[i], deg = s.vouchInCount[v] + ((s.vouchOut.get(v) || []).length);
          if (deg > bestDeg || (deg === bestDeg && (anchor < 0 || s.idToPub[v] < s.idToPub[anchor]))) {
            bestDeg = deg; anchor = v;
          }
        }
      }
      const cid = anchor >= 0 ? "vc:" + s.idToPub[anchor] : "vc:__solo";
      let cl = clusters.get(cid);
      if (!cl) {
        cl = { id: cid, label: anchor >= 0 ? s.idToName[anchor] + " +" : "Unvouched", anchorId: anchor, members: [] };
        clusters.set(cid, cl);
      }
      cl.members.push(id);
      of.set(id, cid);
    }
    s.vouchClusters = clusters;
    s.vouchClusterOf = of;
    s.vouchClusterDirty = false;
    return clusters;
  }

  function isLive(k, pub) {
    const p = k.p2p && k.p2p.byPub && k.p2p.byPub.get(lc(pub));
    return !!(p && p.authed);
  }
  async function bondMapOf(k, s) {
    const map = new Map();
    if (s.bulkMode && Array.isArray(s.bulkBonds)) {
      for (const b of s.bulkBonds) map.set(lc(b.pub), b);
      return map;
    }
    const bv = await k.call("bond.view").catch(() => null);
    for (const b of ((bv && bv.bonds) || [])) map.set(lc(b.pub), b);
    return map;
  }
  async function grantListOf(k, s) {
    if (s.bulkMode && s.bulkGrants) return s.bulkGrants;
    const [issued, held, mesh] = await Promise.all([
      k.call("key.issued").catch(() => []),
      k.call("key.held").catch(() => []),
      k.call("key.mesh").catch(() => ({ nodes: [], edges: [] })),
    ]);
    return { issued: issued || [], held: held || [], mesh: mesh || { nodes: [], edges: [] } };
  }

  // ---- Deterministic semantic-zoom sharding helper (always <= limit nodes) ------------------
  function personNode(k, s, id, bMap) {
    const pub = s.idToPub[id], tid = s.idToTid[id], b = bMap.get(pub);
    return {
      id: "p:" + pub, kind: "person", label: s.idToName[id], pub, tid,
      n: 1, live: isLive(k, pub) ? 1 : 0,
      tags: s.idToTags[id].slice(),
      vouch: s.vouchInCount[id] | 0,
      bond: b ? { n: b.n, net: b.net, state: b.state } : undefined,
      hue: hueOf(pub), weight: 1 + (b ? b.n : 0) + (s.vouchInCount[id] | 0),
    };
  }

  /** Deterministically shard a large member list (> limit) by stable prefix/hash buckets. */
  function shardMembers(k, s, parentId, ids, limit, bMap) {
    // Sort deterministically by (name, pub)
    const sorted = ids.slice().sort((a, b) =>
      s.idToName[a].localeCompare(s.idToName[b]) || (s.idToPub[a] < s.idToPub[b] ? -1 : 1)
    );
    if (sorted.length <= limit) {
      return sorted.map((id) => personNode(k, s, id, bMap));
    }
    const buckets = Math.max(2, Math.min(limit, 32));
    const chunkSize = Math.ceil(sorted.length / buckets);
    const nodes = [];
    for (let i = 0; i < sorted.length; i += chunkSize) {
      const slice = sorted.slice(i, i + chunkSize);
      const first = s.idToName[slice[0]], last = s.idToName[slice[slice.length - 1]];
      const bi = Math.floor(i / chunkSize);
      let liveN = 0;
      for (const id of slice) if (isLive(k, s.idToPub[id])) liveN++;
      nodes.push({
        id: parentId + "/s" + bi, kind: "group",
        label: first === last ? first : (first.slice(0, 6) + " – " + last.slice(0, 6)),
        n: slice.length, live: liveN, hue: hueOf(parentId + "/s" + bi), weight: slice.length,
        _slice: slice,
      });
    }
    return nodes;
  }

  /** Resolve a shard path like "tag:friend/s0/s2" back to its exact member id slice. */
  function resolveShardSlice(s, baseIds, shardSteps, limit) {
    let cur = baseIds.slice().sort((a, b) =>
      s.idToName[a].localeCompare(s.idToName[b]) || (s.idToPub[a] < s.idToPub[b] ? -1 : 1)
    );
    for (const step of shardSteps) {
      const m = /^s(\d+)$/.exec(step);
      if (!m) return [];
      const bi = Number(m[1]);
      const buckets = Math.max(2, Math.min(limit, 32));
      const chunkSize = Math.ceil(cur.length / buckets);
      cur = cur.slice(bi * chunkSize, (bi + 1) * chunkSize);
    }
    return cur;
  }

  // ---- 1. relation.map ----------------------------------------------------------------------
  /** People I have not met, by how many of mine know them, tied to those of mine who know the most of them.
   *  Only what my own people let me read is ever in it. */
  async function beyondView(k, o) {
    const s = await ensureIndex(k), vs = s.bulkMode ? null : await k.trust._ensureVouchStore(), limit = Math.max(1, Math.min(500, Math.floor(Number(o.limit) || 70))), q = String(o.q || "").trim().toLowerCase(), all = [], by = new Map(), links = [];
    const mine = (pub) => { const id = s.pubToId.get(pub); return pub === lc(k.id.pubHex) || (id !== undefined && s.idToTags[id].length > 0); }, name = (pub) => String(vs.byTargetTid.get(pub) || "").split("@")[0] || pub.slice(0, 8);
    if (vs) for (const [pub, src] of vs.byTarget) if (!mine(pub) && (!q || name(pub).toLowerCase().includes(q) || pub.includes(q))) all.push([pub, src]);
    all.sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1)); const show = all.slice(0, limit), of = vs ? vs.seenSrc.size : 0;
    for (const [pub, src] of show) for (const u of src.keys()) { const l = by.get(u); if (l) l.push(pub); else by.set(u, [pub]); }
    const bMap = await bondMapOf(k, s), nodes = show.map(([pub, src]) => ({ id: "p:" + pub, kind: "person", beyond: true, pub, tid: vs.byTargetTid.get(pub) || "", label: name(pub), n: 1, size: src.size, live: 0, tags: [], vouch: src.size, of, hue: hueOf(pub), weight: src.size }));
    for (const [u, l] of [...by].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1)).slice(0, 8)) { const id = s.pubToId.get(u); if (id === undefined) continue; nodes.push(personNode(k, s, id, bMap)); for (const pub of l) links.push({ a: "p:" + u, b: "p:" + pub, w: 1, kind: "vouch" }); }
    return { lens: "beyond", focus: "", crumbs: [], total: all.length, of, nodes, links };
  }
  async function mapView(k, p) {
    const o = obj(p); if (o.lens === "beyond") return beyondView(k, o);
    const lens = ["circle", "intro", "vouch", "bond", "key"].includes(o.lens) ? o.lens : "circle";
    const focus = String(o.focus || "").trim();
    const q = String(o.q || "").trim().toLowerCase();
    const limit = Math.max(1, Math.min(500, Math.floor(Number(o.limit) || 200)));
    const s = await ensureIndex(k);
    const bMap = await bondMapOf(k, s);

    // Query mode: deterministic matching people (capped to limit)
    if (q) {
      const hits = [];
      let total = 0;
      for (let id = 0; id < s.count; id++) {
        if (!s.idToTags[id].length && !bMap.has(s.idToPub[id])) continue;
        if (s.idToName[id].toLowerCase().includes(q) || s.idToTid[id].toLowerCase().includes(q)
          || s.idToPub[id].includes(q) || s.idToTags[id].some((t) => t.toLowerCase().includes(q))) {
          total++;
          if (hits.length < limit) hits.push(id);
        }
      }
      hits.sort((a, b) => s.idToName[a].localeCompare(s.idToName[b]) || (s.idToPub[a] < s.idToPub[b] ? -1 : 1));
      const nodes = hits.map((id) => personNode(k, s, id, bMap));
      return { lens, focus: "", crumbs: [{ id: "", label: "Search: " + o.q }], total, nodes, links: [] };
    }

    const totalPeople = s.count;
    const crumbs = [];
    let nodes = [];
    const links = [];

    if (lens === "circle") {
      if (!focus) {
        const groups = [];
        for (const [tag, set] of s.tagMembers) {
          if (isThread(tag) || !set.size) continue;
          let liveN = 0;
          if (set.size <= 2000) { for (const id of set) if (isLive(k, s.idToPub[id])) liveN++; }
          groups.push({ id: "tag:" + tag, tag, kind: "group", label: tagLabel(tag), n: set.size, live: liveN, hue: hueOf("tag:" + tag), weight: set.size });
        }
        groups.sort((a, b) => b.n - a.n || a.id.localeCompare(b.id));
        if (groups.length > limit) {
          const top = groups.slice(0, limit - 1), rest = groups.slice(limit - 1);
          const restN = rest.reduce((acc, g) => acc + g.n, 0);
          top.push({ id: "tag:__more", kind: "group", label: rest.length + " more circles", n: restN, live: 0, hue: hueOf("tag:__more"), weight: restN });
          nodes = top;
        } else nodes = groups;
        // Deterministic overlap links between top visible tag groups (capped for O(1) speed)
        const topK = nodes.filter((n) => n.tag).slice(0, 24);
        for (let i = 0; i < topK.length; i++) {
          const sa = s.tagMembers.get(topK[i].tag);
          if (!sa || sa.size > 50000) continue;
          for (let j = i + 1; j < topK.length; j++) {
            const sb = s.tagMembers.get(topK[j].tag);
            if (!sb) continue;
            const [small, big] = sa.size <= sb.size ? [sa, sb] : [sb, sa];
            let shared = 0;
            let scanned = 0;
            for (const id of small) { if (big.has(id)) shared++; if (++scanned >= 2000) break; }
            if (shared > 0) links.push({ a: topK[i].id, b: topK[j].id, w: Math.round(shared * (small.size / Math.max(1, scanned))), kind: "circle" });
          }
        }
        return { lens, focus: "", crumbs, total: totalPeople, nodes: nodes.map(({ tag, ...rest }) => rest), links: links.slice(0, 80) };
      }

      // Focused circle or shard
      const parts = focus.split("/");
      const rootTag = parts[0].replace(/^tag:/, "");
      if (rootTag === "__more") {
        const allGroups = [...s.tagMembers.entries()].filter(([t, set]) => !isThread(t) && set.size)
          .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]));
        const rest = allGroups.slice(limit - 1, limit - 1 + limit);
        nodes = rest.map(([tag, set]) => ({ id: "tag:" + tag, kind: "group", label: tagLabel(tag), n: set.size, live: 0, hue: hueOf("tag:" + tag), weight: set.size }));
        return { lens, focus, crumbs: [{ id: "tag:__more", label: "More circles" }], total: rest.reduce((a, [, st2]) => a + st2.size, 0), nodes, links: [] };
      }
      const baseSet = s.tagMembers.get(rootTag);
      const baseIds = baseSet ? [...baseSet] : [];
      crumbs.push({ id: "tag:" + rootTag, label: tagLabel(rootTag) });
      const activeIds = parts.length > 1 ? resolveShardSlice(s, baseIds, parts.slice(1), limit) : baseIds;
      for (let i = 1; i < parts.length; i++) crumbs.push({ id: parts.slice(0, i + 1).join("/"), label: parts[i] });
      nodes = shardMembers(k, s, focus, activeIds, limit, bMap).map(({ _slice, ...rest }) => rest);
      return { lens, focus, crumbs, total: activeIds.length, nodes, links: [] };
    }

    if (lens === "intro") {
      const subSize = ensureIntroSizes(s);
      if (!focus) {
        const roots = [];
        let directOnly = 0;
        for (let id = 0; id < s.count; id++) {
          if (s.idToVia[id] >= 0) continue;
          if (subSize[id] > 0) {
            roots.push({
              id: "via:" + s.idToPub[id], kind: "group", label: s.idToName[id], pub: s.idToPub[id], tid: s.idToTid[id],
              n: 1 + subSize[id], live: isLive(k, s.idToPub[id]) ? 1 : 0, hue: hueOf(s.idToPub[id]), weight: 1 + subSize[id],
            });
          } else if (s.idToTags[id].length) directOnly++;
        }
        roots.sort((a, b) => b.n - a.n || a.id.localeCompare(b.id));
        if (directOnly > 0) roots.push({ id: "via:__direct", kind: "group", label: "Direct contacts", n: directOnly, live: 0, hue: hueOf("via:__direct"), weight: directOnly });
        nodes = roots.slice(0, limit);
        return { lens, focus: "", crumbs, total: totalPeople, nodes, links: [] };
      }
      const parts = focus.split("/");
      const viaKey = parts[0].replace(/^via:/, "");
      if (viaKey === "__direct") {
        const ids = [];
        for (let id = 0; id < s.count; id++) if (s.idToVia[id] < 0 && subSize[id] === 0 && s.idToTags[id].length) ids.push(id);
        crumbs.push({ id: "via:__direct", label: "Direct contacts" });
        const slice = parts.length > 1 ? resolveShardSlice(s, ids, parts.slice(1), limit) : ids;
        nodes = shardMembers(k, s, focus, slice, limit, bMap).map(({ _slice, ...rest }) => rest);
        return { lens, focus, crumbs, total: slice.length, nodes, links: [] };
      }
      const viaId = s.pubToId.get(lc(viaKey));
      const kids = viaId !== undefined && s.introKids.get(viaId) ? [...s.introKids.get(viaId)] : [];
      // Build introducer crumb chain back to root
      const chain = [];
      let cur = viaId;
      const guard = new Set();
      while (cur !== undefined && cur >= 0 && !guard.has(cur)) {
        guard.add(cur);
        chain.unshift({ id: "via:" + s.idToPub[cur], label: s.idToName[cur] });
        cur = s.idToVia[cur];
      }
      crumbs.push(...chain);
      const activeIds = parts.length > 1 ? resolveShardSlice(s, kids, parts.slice(1), limit) : kids;
      const sharded = shardMembers(k, s, focus, activeIds, limit, bMap);
      nodes = sharded.map(({ _slice, ...n }) => {
        if (n.kind === "person") {
          const nid = s.pubToId.get(n.pub);
          if (nid !== undefined && subSize[nid] > 0) {
            return { id: "via:" + n.pub, kind: "group", label: n.label, pub: n.pub, tid: n.tid, n: 1 + subSize[nid], live: n.live, hue: n.hue, weight: 1 + subSize[nid] };
          }
        }
        return n;
      });
      return { lens, focus, crumbs, total: activeIds.length, nodes, links: [] };
    }

    if (lens === "vouch") {
      const clusters = ensureVouchClusters(s);
      if (!focus) {
        const list = [...clusters.values()].map((cl) => ({
          id: cl.id, kind: "group", label: cl.label, n: cl.members.length, live: 0,
          hue: hueOf(cl.id), weight: cl.members.length,
        })).sort((a, b) => b.n - a.n || a.id.localeCompare(b.id));
        nodes = list.slice(0, limit);
        // Aggregate inter-cluster vouch links among top 20 clusters
        const visSet = new Set(nodes.slice(0, 20).map((n) => n.id));
        const pairW = new Map();
        for (const cid of visSet) {
          const cl = clusters.get(cid);
          if (!cl) continue;
          const step = Math.max(1, Math.floor(cl.members.length / 200));
          for (let i = 0; i < cl.members.length; i += step) {
            const out = s.vouchOut.get(cl.members[i]);
            if (!out) continue;
            for (let j = 0; j < out.length; j++) {
              const oc = s.vouchClusterOf.get(out[j]);
              if (!oc || oc === cid || !visSet.has(oc)) continue;
              const [a, b] = cid < oc ? [cid, oc] : [oc, cid];
              const pk = a + "\0" + b;
              pairW.set(pk, (pairW.get(pk) || 0) + step);
            }
          }
        }
        for (const [pk, w] of pairW) {
          const [a, b] = pk.split("\0");
          links.push({ a, b, w, kind: "vouch" });
        }
        links.sort((a, b) => b.w - a.w || a.a.localeCompare(b.a));
        return { lens, focus: "", crumbs, total: totalPeople, nodes, links: links.slice(0, 80) };
      }
      const parts = focus.split("/"), cl = clusters.get(parts[0]);
      const baseIds = cl ? cl.members : [];
      crumbs.push({ id: parts[0], label: cl ? cl.label : parts[0] });
      const activeIds = parts.length > 1 ? resolveShardSlice(s, baseIds, parts.slice(1), limit) : baseIds;
      nodes = shardMembers(k, s, focus, activeIds, limit, bMap).map(({ _slice, ...rest }) => rest);
      return { lens, focus, crumbs, total: activeIds.length, nodes, links: [] };
    }

    if (lens === "bond") {
      const allBonds = [...bMap.values()].sort((a, b) => (b.n - a.n) || a.pub.localeCompare(b.pub));
      if (!focus && allBonds.length <= limit) {
        nodes = allBonds.map((b) => ({
          id: "p:" + b.pub, kind: "person", label: b.name || nameOf(b.tid, b.pub), pub: b.pub, tid: b.tid || "",
          n: 1, live: b.state === "live" ? 1 : 0, bond: { n: b.n, net: b.net, state: b.state },
          hue: hueOf(b.pub), weight: Math.max(1, b.n),
        }));
        return { lens, focus: "", crumbs, total: allBonds.length, nodes, links: [] };
      }
      const tiers = {
        "bond:ripe": { label: "40+ days", list: [] },
        "bond:growing": { label: "Growing (<40d)", list: [] },
        "bond:paused": { label: "Paused", list: [] },
        "bond:faded": { label: "Faded", list: [] },
      };
      for (const b of allBonds) {
        if (b.state === "faded") tiers["bond:faded"].list.push(b);
        else if (b.state === "paused") tiers["bond:paused"].list.push(b);
        else if (b.n >= 40) tiers["bond:ripe"].list.push(b);
        else tiers["bond:growing"].list.push(b);
      }
      if (!focus) {
        nodes = Object.entries(tiers).filter(([, t]) => t.list.length).map(([id, t]) => ({
          id, kind: "group", label: t.label, n: t.list.length,
          live: t.list.filter((b) => b.state === "live").length, hue: hueOf(id), weight: t.list.length,
        }));
        return { lens, focus: "", crumbs, total: allBonds.length, nodes, links: [] };
      }
      const t = tiers[focus];
      const list = t ? t.list : [];
      crumbs.push({ id: focus, label: t ? t.label : focus });
      nodes = list.slice(0, limit).map((b) => ({
        id: "p:" + b.pub, kind: "person", label: b.name || nameOf(b.tid, b.pub), pub: b.pub, tid: b.tid || "",
        n: 1, live: b.state === "live" ? 1 : 0, bond: { n: b.n, net: b.net, state: b.state },
        hue: hueOf(b.pub), weight: Math.max(1, b.n),
      }));
      return { lens, focus, crumbs, total: list.length, nodes, links: [] };
    }

    // lens === "key": grouped by grant realm / role
    const gData = await grantListOf(k, s);
    const edges = (gData.mesh && gData.mesh.edges) || [];
    const byRealm = new Map();
    for (const e of edges) {
      const realms = Array.isArray(e.on) && e.on.length ? e.on : ["*"];
      for (const r of realms) {
        const rk = "realm:" + String(r);
        let arr = byRealm.get(rk);
        if (!arr) { arr = []; byRealm.set(rk, arr); }
        arr.push(e);
      }
    }
    if (!focus) {
      nodes = [...byRealm.entries()].map(([id, arr]) => ({
        id, kind: "group", label: id.slice(6), n: arr.length, live: 0, hue: hueOf(id), weight: arr.length,
      })).sort((a, b) => b.n - a.n || a.id.localeCompare(b.id)).slice(0, limit);
      return { lens, focus: "", crumbs, total: edges.length, nodes, links: [] };
    }
    const arr = byRealm.get(focus) || [];
    crumbs.push({ id: focus, label: focus.slice(6) });
    const seenP = new Map();
    for (const e of arr) {
      for (const pub of [e.from, e.to]) {
        if (!pub || seenP.has(pub) || seenP.size >= limit) continue;
        const pid = s.pubToId.get(lc(pub));
        seenP.set(pub, pid !== undefined ? personNode(k, s, pid, bMap) : {
          id: "p:" + lc(pub), kind: "person", label: nameOf("", pub), pub: lc(pub), tid: "",
          n: 1, live: isLive(k, pub) ? 1 : 0, hue: hueOf(pub), weight: 1,
        });
      }
      if (e.from && e.to) links.push({ a: "p:" + lc(e.from), b: "p:" + lc(e.to), w: 1, kind: "key" });
    }
    return { lens, focus, crumbs, total: arr.length, nodes: [...seenP.values()], links: links.slice(0, 200) };
  }

  /** What one person ends up with exactly at a path, whichever circle or exception gives it. */
  function effectAt(tree, key, tagSet, cap, denied) {
    const gov = resolveAtTree(tree, key);
    if (!gov || !gov.res || gov.res.cut) return null;
    const hit = gov.res.tags.filter((t) => (!denied && isEvery(t.tag)) || tagSet.has(t.tag));
    if (!hit.length) return null;
    const union = L().resolvePeerHit ? L().resolvePeerHit(hit) : L().collapseTagLaws(hit);
    if (!union || union.cut) return union && union.exception ? { law: null, cut: true, exception: true, at: gov.at } : null;
    const law = L().clampLaw(union, cap);
    return law ? { law, at: gov.at, exception: !!union.exception } : null;
  }
  const normLawChange = (c) => {
    if (!c || typeof c !== "object") return null;
    if (c.path != null && c.tag != null) return c;
    // Per-person exception shorthand: { path, pub, patch } -> { path, tag: "p:<pub>", only: true, keep: true, patch }
    if (c.path != null && c.pub && PUB_RE.test(lc(c.pub)) && !Array.isArray(c.tags)) {
      return Object.assign({}, c, { tag: "p:" + lc(c.pub), only: true, keep: c.keep !== false });
    }
    return null;
  };
  const lawsOf = (changes) => (Array.isArray(changes) ? changes : []).map(normLawChange).filter(Boolean);
  const treeWith = (s, changes) => { const l = lawsOf(changes); return l.length ? clonePatchedPolicyTree(s.policy, l).tree : s.policy; };

  // ---- 2. relation.table --------------------------------------------------------------------
  async function tableView(k, p) {
    const o = obj(p);
    const at = toSegs(o.at);
    const atKey = at.join(SEP);
    const s = await ensureIndex(k);
    const tree = treeWith(s, o.changes), asked = Array.isArray(o.paths) ? o.paths.slice(0, 64).map(toSegs).filter((x) => x.length) : null;

    // Columns = direct realms below `at` (roots at top, plus policy & ledger children)
    const colKeys = new Set(asked ? asked.map((x) => x.join(SEP)) : []);
    if (asked) { /* exactly the realms that were asked about */ } else if (!at.length) {
      for (const r of (L().USER_ROOTS || [["hub"], ["contact"], ["profile"], ["activity"], ["store"], ["topic"], ["key"]])) {
        const rk = pathKey(r);
        if (rk) colKeys.add(rk);
      }
    }
    const pKids = asked ? null : tree.children.get(atKey);
    if (pKids) for (const ck of pKids) colKeys.add(ck);
    const kidsAt = async (segs) => (!s.bulkMode && k.ledger && typeof k.ledger.childrenOf === "function" ? (await k.ledger.childrenOf(segs).catch(() => [])).filter((x) => x && !x.startsWith(".")) : []);
    if (!asked && !s.bulkMode && k.ledger && typeof k.ledger.childrenOf === "function") {
      const lKids = await k.ledger.childrenOf(at).catch(() => []);
      for (const seg of lKids) {
        if (!seg || seg.startsWith(".")) continue;
        colKeys.add(atKey ? atKey + SEP + seg : seg);
      }
    }

    const cols = [...colKeys].map((ck) => {
      const segs = ck.split(SEP);
      const subKids = tree.children.get(ck);
      return {
        path: segs,
        label: segs.length === 1 ? (ROOT_LABELS[segs[0]] || segs[0]) : segs[segs.length - 1],
        n: subKids ? subKids.size : 0,
        _key: ck,
      };
    }).sort((a, b) => (asked ? 0 : a._key.localeCompare(b._key)));
    // A realm can be opened when anything lives under it, whether or not a rule was ever set there.
    if (o.deep) for (const c of cols) if (!c.n) c.n = (await kidsAt(c.path)).length;

    // Rows = tags (explicit filter or all known non-thread tags)
    const shareSet = s.bulkMode ? new Set() : new Set(await k.trust.vouchShare().catch(() => []));
    const presets = L().TAG_PRESETS || [];
    const rankMap = new Map(presets.map((x, i) => [x.tag, i]));
    const tagSet = new Set();
    if (Array.isArray(o.tags) && o.tags.length) {
      for (const t of o.tags) if (t && (o.only || !isThread(t))) tagSet.add(String(t));
    } else {
      for (const pr of presets) tagSet.add(pr.tag);
      for (const t of s.tagMembers.keys()) if (!isThread(t)) tagSet.add(t);
      if (!s.bulkMode && k.trust._rules) for (const t of k.trust._rules.keys()) tagSet.add(t);
      for (const t of tree.tagToPaths.keys()) if (!isThread(t)) tagSet.add(t);
      if (!tagSet.has("everyone") && tree.tagToPaths.has("everyone")) tagSet.add("everyone");
    }
    const rows = [...tagSet].map((tag) => ({
      tag,
      label: tagLabel(tag),
      n: isEvery(tag) ? s.count : (s.tagMembers.get(tag) ? s.tagMembers.get(tag).size : 0),
      share: shareSet.has(tag), ...(k.trust && k.trust._rules && k.trust._rules.has(tag) ? { rule: k.trust._rules.get(tag) } : {}),
      system: !!(k.trust && k.trust.isSystemTag && k.trust.isSystemTag(tag)),
    })).sort((a, b) =>
      (rankMap.has(a.tag) ? rankMap.get(a.tag) : 9999) - (rankMap.has(b.tag) ? rankMap.get(b.tag) : 9999)
      || b.n - a.n || a.tag.localeCompare(b.tag)
    );

    // Cells: keyed by "<tag>\n<path.join('/')>" matching map.js
    const cells = {};
    for (const col of cols) {
      const gov = resolveAtTree(tree, col._key);
      const isOwnNode = !!(gov && gov.at === col._key);
      const fromSegs = gov && gov.at ? gov.at.split(SEP) : [];
      const slash = col.path.join("/");
      for (const r of rows) {
        const ck = r.tag + SEP + slash;
        if (!gov || !gov.res || gov.res.cut) {
          cells[ck] = { mode: null, freq: 0, body: "D", voice: "O", own: isOwnNode, from: fromSegs };
          continue;
        }
        const matched = gov.res.tags.filter((t) => t.tag === r.tag);
        if (!matched.length) {
          // Explicit node that does not list this tag acts as a fence -> mode: null
          cells[ck] = { mode: null, freq: 0, body: "D", voice: "O", own: isOwnNode, from: fromSegs };
          continue;
        }
        const colLaw = L().collapseTagLaws(matched);
        if (!colLaw) {
          cells[ck] = { mode: null, freq: 0, body: "D", voice: "O", own: isOwnNode, from: fromSegs };
          continue;
        }
        cells[ck] = {
          mode: colLaw.mode, freq: colLaw.freq | 0, body: colLaw.xfer || "D", voice: colLaw.audit || "O",
          own: isOwnNode && gov.node.raw.some((t) => t.tag === r.tag),
          from: fromSegs,
        };
        if (colLaw.blobFreq) cells[ck].later = colLaw.blobFreq;
      }
    }
    return { at, cols: cols.map(({ _key, ...rest }) => rest), rows, cells };
  }

  // ---- 3. relation.preview (ZERO writes, equivalence-class exact parity with Trust.policyFor) ----
  /**
   * One circle's rule at a realm, everyone else exactly as before. A realm with no rules of its own
   * follows the one above; writing one line there would otherwise end that for every other circle.
   */
  function keepLaw(doc, key, tag, patch) {
    const own = Array.isArray(doc[key]), of = (r) => (L().parsePathTag(r) || {}).tag;
    let up = key === "" ? null : parentOf(key);
    while (up != null && !Array.isArray(doc[up])) up = up === "" ? null : parentOf(up);
    const above = up == null ? [] : doc[up], rest = (own ? doc[key] : above).filter((r) => of(r) !== tag);
    let mine;
    if (patch == null) mine = above.filter((r) => of(r) === tag);
    else if (!patch.mode || patch.mode === "X") {
      // For a per-person exception (p:<pub>), mode null or "X" writes explicit per-person deny X:0:L:R:p:<pub>
      // so this person is excluded even if their circles have access at this path!
      mine = isThread(tag) ? ["X:0:L:R:" + tag] : [];
    } else {
      const body = patch.xfer || patch.body || "D", row = (x, f) => L().formatPathTag({ mode: patch.mode, freq: f != null ? f : 3600, xfer: x, audit: patch.audit || patch.voice || "O", tag });
      mine = patch.later ? [row("L", patch.freq != null ? patch.freq : 1800), row("D", patch.later)] : [row(body, patch.freq != null ? patch.freq : 3600)];
      if (mine.some((r) => !L().parsePathTag(r))) throw new Error("invalid law patch");
    }
    const next = [...rest, ...mine], sig = (l) => l.slice().sort().join("\u0001");
    if (up == null ? !next.length : sig(next) === sig(above)) delete doc[key]; else doc[key] = next;
  }
  function applyLawChangeToDoc(doc, rawChange) {
    const change = normLawChange(rawChange) || rawChange;
    const segs = toSegs(change.path);
    const key = segs.join(SEP);
    const tag = String(change.tag || "").trim();
    if (!tag || (isThread(tag) && !change.only)) return;
    if (change.as) { // the circle under another name, its rules unchanged (or merge into existing target)
      if (Array.isArray(doc[key])) {
        const parsed = doc[key].map((r) => ({ r, t: L().parsePathTag(r) }));
        const hasTarget = parsed.some((x) => x.t && x.t.tag === change.as);
        const mapped = [];
        for (const { r, t } of parsed) {
          if (t && t.tag === tag) {
            if (hasTarget) continue; // target already has explicit rule here: keep target's rule
            mapped.push(String(r).slice(0, String(r).length - tag.length) + change.as);
          } else mapped.push(r);
        }
        doc[key] = mapped;
      }
      return;
    }
    if (change.keep) return keepLaw(doc, key, tag, change.patch);
    const list = (Array.isArray(doc[key]) ? doc[key] : []).map((s) => L().parsePathTag(s)).filter(Boolean);
    const patch = change.patch;
    const row = patch && (patch.row === "L" || patch.row === "D") ? patch.row : null;
    const match = (t) => t.tag === tag && (!row || (t.xfer || "D") === row);

    if (patch == null || patch.off) {
      // Remove this tag's law at `key` ("As above" / inherit if last law removed)
      if (patch == null) {
        for (let j = list.length - 1; j >= 0; j--) if (list[j].tag === tag) list.splice(j, 1);
      } else {
        const i = list.findIndex(match);
        if (i >= 0) list.splice(i, 1);
      }
      if (list.length) doc[key] = list.map((t) => t.raw);
      else delete doc[key];
    } else if (patch.mode === null || patch.mode === "") {
      // Explicit "Nothing" for this tag at `key`: remove tag (fencing it if others remain, or explicit [] cut)
      for (let j = list.length - 1; j >= 0; j--) if (list[j].tag === tag) list.splice(j, 1);
      doc[key] = list.map((t) => t.raw); // [] is an explicit cut!
    } else {
      const i = list.findIndex(match);
      const preset = presetMap().get(tag);
      const fallback = (preset && preset.laws && preset.laws[key])
        || ((L().DEFAULTS && L().DEFAULTS.defaultPathTags && L().DEFAULTS.defaultPathTags[segs[0]]) || [])[0]
        || ("E:86400:D:O:" + tag);
      const base = i >= 0 ? list[i] : (row && list.find((t) => t.tag === tag)) || L().parsePathTag(fallback);
      const xferVal = patch.xfer !== undefined ? patch.xfer : patch.body;
      const auditVal = patch.audit !== undefined ? patch.audit : patch.voice;
      const next = {
        mode: patch.mode !== undefined ? patch.mode : base.mode,
        freq: patch.freq !== undefined ? patch.freq : base.freq,
        xfer: xferVal !== undefined ? xferVal : base.xfer,
        audit: auditVal !== undefined ? auditVal : base.audit,
        tag,
      };
      if (row) next.xfer = row;
      const t = L().parsePathTag(L().formatPathTag(next));
      if (!t) throw new Error("invalid law patch");
      if (i >= 0) list[i] = t; else list.push(t);
      doc[key] = list.map((x) => x.raw);
    }
  }

  function dirScore(law) {
    if (!law || law.cut) return 0;
    let m = 0;
    if ("SET".includes(law.mode)) m |= 1; // supply
    if ("RET".includes(law.mode)) m |= 2; // request
    if (law.mode === "T") m |= 4;         // intro
    return m;
  }

  /** O(|changedPaths|) shallow patch of a PolicyTree for zero-write preview (reuses putPolicyNode + attachResolver). */
  function clonePatchedPolicyTree(base, lawChanges) {
    const doc = Object.assign({}, base.doc), touched = new Set();
    for (const ch of lawChanges) { const key = pathKey(ch.path); touched.add(key); applyLawChangeToDoc(doc, ch); }
    const children = new Map(), tagToPaths = new Map();
    for (const [k, v] of base.children) children.set(k, new Set(v));
    for (const [k, v] of base.tagToPaths) tagToPaths.set(k, new Set(v));
    const tree = { doc, nodes: new Map(base.nodes), tagToPaths, children, resolve: null };
    for (const key of touched) putPolicyNode(tree, key, Object.prototype.hasOwnProperty.call(doc, key) ? doc[key] : null);
    const dirtySet = new Set(touched), stack = [...touched];
    while (stack.length) {
      const cur = stack.pop(), kids = children.get(cur); if (!kids) continue;
      for (const ch of kids) {
        const cn = tree.nodes.get(ch);
        if (cn && cn.raw.some((t) => t.partial)) { dirtySet.add(ch); tree.nodes.set(ch, Object.assign({}, cn, { resolved: null })); }
        if (children.has(ch)) stack.push(ch);
      }
    }
    const resolve = attachResolver(tree, dirtySet);
    for (const key of dirtySet) if (tree.nodes.has(key)) resolve(key);
    tree.resolve = (key) => { const n = tree.nodes.get(key); if (n && n.resolved) return n.resolved; const hit = resolveAtTree(tree, key); return hit ? hit.res : null; };
    return { tree, dirtySet };
  }

  async function preview(k, p) {
    const o = obj(p);
    const changes = Array.isArray(o.changes) ? o.changes : [];
    const s = await ensureIndex(k);
    const beforeTree = s.policy;
    const lawChanges = [];
    const personOverrides = new Map(); // pub -> { id, before, after }
    const directChangedPaths = new Set();
    const touchedTags = new Set();
    const warnings = [];

    let rulesNext = null;
    for (const ch of changes) if (ch && ch.rule && ch.rule.tag) { rulesNext = rulesNext || new Map(k.trust._rules); const d = k.trust.constructor.normRule(ch.rule.doc); if (d) rulesNext.set(ch.rule.tag, d); else rulesNext.delete(ch.rule.tag); }
    for (const ch of changes) {
      if (!ch || typeof ch !== "object") continue;
      const lch = normLawChange(ch);
      if (lch) {
        const key = pathKey(lch.path);
        directChangedPaths.add(key);
        touchedTags.add(String(lch.tag));
        lawChanges.push(lch);
      } else if (ch.rule) { /* weighed together, below */
      } else if (ch.pub && Array.isArray(ch.tags)) {
        const pub = lc(ch.pub);
        const id = s.pubToId.get(pub);
        const beforeVis = id !== undefined ? s.idToTags[id].slice() : [];
        const sys = beforeVis.filter((t) => k.trust && k.trust.isSystemTag && k.trust.isSystemTag(t));
        const afterVis = k.trust.withRules([...new Set([...ch.tags.map(String).filter((t) => t && !isThread(t)), ...sys])], pub, rulesNext);
        for (const t of beforeVis) touchedTags.add(t);
        for (const t of afterVis) touchedTags.add(t);
        personOverrides.set(pub, { id, before: new Set(beforeVis), after: new Set(afterVis) });
      } else if (ch.grant || (ch.to && ch.role)) {
        const g = ch.grant || ch;
        const pub = lc(g.to), role = String(g.role || "").trim();
        if (PUB_RE.test(pub) && role) {
          const id = s.pubToId.get(pub);
          const beforeVis = id !== undefined ? s.idToTags[id].slice() : [];
          const afterVis = [...new Set([...beforeVis, role])];
          touchedTags.add(role);
          personOverrides.set(pub, { id, before: new Set(beforeVis), after: new Set(afterVis) });
        }
      }
    }

    // Who belongs changes: everyone it moves, in or out, worked out from all the rules as they would be.
    if (rulesNext) for (let id = 0; id < s.count; id++) {
      const pub = s.idToPub[id], was = s.idToTags[id]; if (!was.length || personOverrides.has(pub)) continue;
      const now = k.trust.withRules(was.filter((t) => !k.trust.isRuled(t)), pub, rulesNext); if (was.length === now.length && now.every((t) => was.includes(t))) continue;
      for (const t of was) touchedTags.add(t); for (const t of now) touchedTags.add(t); personOverrides.set(pub, { id, before: new Set(was), after: new Set(now) });
    }

    const patched = lawChanges.length ? clonePatchedPolicyTree(beforeTree, lawChanges) : { tree: beforeTree, dirtySet: new Set() };
    const afterTree = patched.tree;

    // Only paths in dirtySet (changed nodes + partial-law descendants) can change active offers!
    const affectedPaths = new Set(patched.dirtySet);
    const classTags = new Set(touchedTags);
    const dyadAffectedIds = new Set();
    for (const key of affectedPaths) {
      for (const tr of [beforeTree, afterTree]) {
        const n = tr.nodes.get(key);
        if (!n) continue;
        for (const t of n.raw) {
          if (!t.tag) continue;
          if (isThread(t.tag)) {
            const pid = s.pubToId.get(lc(t.tag.slice(2)));
            if (pid !== undefined) dyadAffectedIds.add(pid);
          } else classTags.add(t.tag);
        }
      }
    }

    // Build exact equivalence classes WITHOUT scanning untouched contacts on 100k+ datasets!
    const classes = new Map();
    const singlePeers = [];
    const deniedFn = k.trust && k.trust._deniedFilter;
    const useFullPolicy = s.count <= 2000 && beforeTree.nodes.size <= 500;
    const touchesEveryone = classTags.has("everyone");

    // Collect peers that hold at least one non-"everyone" tag in classTags (or affected dyad p:<pub>)
    const taggedSet = new Set(dyadAffectedIds);
    for (const t of classTags) {
      if (isEvery(t)) continue;
      const set = s.tagMembers.get(t);
      if (set) for (const id of set) taggedSet.add(id);
    }
    for (const ov of personOverrides.values()) if (ov.id !== undefined) taggedSet.add(ov.id);

    const addPeerToClass = (id) => {
      const pub = s.idToPub[id];
      if (personOverrides.has(pub)) {
        const ov = personOverrides.get(pub);
        const dyads = s.idToAllTags[id].filter(isThread);
        for (const d of dyads) { ov.before.add(d); ov.after.add(d); }
        singlePeers.push({ id, pub, ov });
        return;
      }
      const denied = !!(deniedFn && deniedFn(pub));
      const pTags = dyadAffectedIds.has(id) || useFullPolicy ? s.idToAllTags[id] : s.idToTags[id];
      const rel = [];
      for (let i = 0; i < pTags.length; i++) {
        const t = pTags[i];
        if (denied && !(k.trust && k.trust.isSystemTag(t))) continue;
        if (useFullPolicy || classTags.has(t) || (dyadAffectedIds.has(id) && isThread(t))) rel.push(t);
      }
      rel.sort();
      const sig = rel.join("\x01") + "\x02" + s.idToCapStr[id] + "\x02" + (denied ? "1" : "0");
      let cl = classes.get(sig);
      if (!cl) {
        cl = { tags: new Set(rel), cap: s.idToCap[id], denied, count: 0, sampleIds: [] };
        classes.set(sig, cl);
      }
      cl.count++;
      if (cl.sampleIds.length < 8) cl.sampleIds.push(id);
    };

    if (touchesEveryone && !useFullPolicy) {
      // Fast O(|taggedSet| + |capped|) path for "everyone" across 100k+ contacts:
      // All untagged-in-classTags, uncapped, non-denied contacts share ONE equivalence class!
      for (const id of taggedSet) addPeerToClass(id);
      const restCount = s.count - taggedSet.size;
      if (restCount > 0) {
        const sampleIds = [];
        for (let id = 0; id < s.count && sampleIds.length < 8; id++) {
          if (!taggedSet.has(id) && s.idToTags[id].length) sampleIds.push(id);
        }
        const sig = "\x02\x020";
        let cl = classes.get(sig);
        if (!cl) { cl = { tags: new Set(), cap: null, denied: false, count: 0, sampleIds: [] }; classes.set(sig, cl); }
        cl.count += restCount;
        for (const sid of sampleIds) if (cl.sampleIds.length < 8) cl.sampleIds.push(sid);
      }
    } else if (touchesEveryone) {
      for (let id = 0; id < s.count; id++) if (s.idToTags[id].length) addPeerToClass(id);
    } else {
      for (const id of taggedSet) addPeerToClass(id);
    }
    for (const [pub, ov] of personOverrides) {
      if (ov.id === undefined) singlePeers.push({ id: -1, pub, ov });
    }

    let gainPeople = 0, gainPaths = 0, losePeople = 0, losePaths = 0;
    let faster = 0, slower = 0, introduces = 0, jobsBefore = 0, jobsAfter = 0;
    const gainSample = [], loseSample = [];
    const retiredByIntro = new Set();

    // A realm that only now has rules of its own followed the one above until then: compare with that.
    const soft = changes.some((c) => c && c.keep), through = (tree, tags, cap, denied) => (soft ? (pk) => { const r = effectAt(tree, pk, tags, cap, denied); return r ? { cut: false, mode: r.law.mode, freq: r.law.freq | 0, intro: !!r.law.intro } : null; } : () => null);
    const evalClass = (beforeMap, afterMap, count, sampleIds, extraPub, wasAt, isAt) => {
      let clsGain = 0, clsLose = 0, clsFast = 0, clsSlow = 0, clsIntro = 0;
      let jB = 0, jA = 0;
      const allKeys = new Set([...beforeMap.keys(), ...afterMap.keys()]);
      let firstGain = null, firstLose = null;
      for (const pk of allKeys) {
        const b = beforeMap.get(pk) || wasAt(pk), a = afterMap.get(pk) || isAt(pk);
        const bOn = !!(b && !b.cut), aOn = !!(a && !a.cut);
        if (bOn) jB++;
        if (aOn) jA++;
        const bs = dirScore(b), as = dirScore(a);
        const gainedDir = (as & ~bs) !== 0;
        const lostDir = (bs & ~as) !== 0;
        if (gainedDir) { clsGain++; if (!firstGain) firstGain = { path: pk.split(SEP), from: bOn ? b.mode : null, to: a.mode }; }
        if (lostDir) { clsLose++; if (!firstLose) firstLose = { path: pk.split(SEP), from: b.mode, to: aOn ? a.mode : null }; }
        if (bOn && aOn) {
          if (a.freq < b.freq) clsFast++;
          else if (a.freq > b.freq) clsSlow++;
        }
        if ((!bOn || !b.intro) && aOn && a.intro) clsIntro++;
      }
      jobsBefore += jB * count;
      jobsAfter += jA * count;
      if (clsGain) {
        gainPeople += count; gainPaths += clsGain * count;
        for (const id of sampleIds) {
          if (gainSample.length >= 12) break;
          gainSample.push({ pub: s.idToPub[id], tid: s.idToTid[id], name: s.idToName[id], ...firstGain });
        }
        if (extraPub && gainSample.length < 12) gainSample.push({ pub: extraPub, tid: "", name: extraPub.slice(0, 8), ...firstGain });
      }
      if (clsLose) {
        losePeople += count; losePaths += clsLose * count;
        for (const id of sampleIds) {
          if (loseSample.length >= 12) break;
          loseSample.push({ pub: s.idToPub[id], tid: s.idToTid[id], name: s.idToName[id], ...firstLose });
        }
        if (extraPub && loseSample.length < 12) loseSample.push({ pub: extraPub, tid: "", name: extraPub.slice(0, 8), ...firstLose });
      }
      faster += clsFast * count;
      slower += clsSlow * count;
      if (clsIntro) introduces += count;
    };

    for (const cl of classes.values()) {
      const bMap = useFullPolicy
        ? evalPolicyFor(beforeTree, cl.tags, cl.cap, cl.denied)
        : evalSubsetFor(beforeTree, affectedPaths, cl.tags, cl.cap, cl.denied);
      const aMap = useFullPolicy
        ? evalPolicyFor(afterTree, cl.tags, cl.cap, cl.denied)
        : evalSubsetFor(afterTree, affectedPaths, cl.tags, cl.cap, cl.denied);
      evalClass(bMap, aMap, cl.count, cl.sampleIds, null, through(beforeTree, cl.tags, cl.cap, cl.denied), through(afterTree, cl.tags, cl.cap, cl.denied));
    }
    // Many people moved the same way are weighed once: a large body costs no more than a small one.
    const alike = new Map(), alone = singlePeers.length > 200 ? [] : singlePeers;
    if (!alone.length) for (const sp of singlePeers) {
      if (sp.id < 0 || s.introKids.has(sp.id)) { alone.push(sp); continue; }
      const sig = (x) => [...x].filter((t) => !isThread(t)).sort().join("\x01"), key = sig(sp.ov.before) + "\x02" + sig(sp.ov.after) + "\x02" + s.idToCapStr[sp.id] + "\x02" + !!(deniedFn && deniedFn(sp.pub));
      const g = alike.get(key); if (g) { g.n++; if (g.ids.length < 8) g.ids.push(sp.id); } else alike.set(key, { sp, n: 1, ids: [sp.id] });
    }
    for (const { sp, n, ids } of alike.values()) {
      const denied = !!(deniedFn && deniedFn(sp.pub)), cap = s.idToCap[sp.id], f = (x) => new Set([...x].filter((t) => !isThread(t))), b = f(sp.ov.before), a = f(sp.ov.after);
      evalClass(evalPolicyFor(beforeTree, b, cap, denied), evalPolicyFor(afterTree, a, cap, denied), n, ids, null, through(beforeTree, b, cap, denied), through(afterTree, a, cap, denied));
    }
    for (const sp of alone) {
      const denied = !!(deniedFn && deniedFn(sp.pub));
      const cap = sp.id >= 0 ? s.idToCap[sp.id] : null;
      const bMap = evalPolicyFor(beforeTree, sp.ov.before, cap, denied);
      const aMap = evalPolicyFor(afterTree, sp.ov.after, cap, denied);
      evalClass(bMap, aMap, 1, sp.id >= 0 ? [sp.id] : [], sp.id < 0 ? sp.pub : null, through(beforeTree, sp.ov.before, cap, denied), through(afterTree, sp.ov.after, cap, denied));
      // Check if dropping a T-tag on this peer would retire derived contacts they introduced
      if (sp.id >= 0 && s.introKids.has(sp.id)) {
        for (const cid of s.introKids.get(sp.id)) {
          const atP = s.idToAt[cid];
          const wasT = bMap.get(atP) && bMap.get(atP).intro;
          const nowT = aMap.get(atP) && aMap.get(atP).intro;
          if (wasT && !nowT) retiredByIntro.add(cid);
        }
      }
    }

    // Add factual warnings (no advice wording!)
    for (const ch of changes) {
      if (ch && ch.path != null && ch.tag != null && ch.patch && ch.patch.mode) {
        const sl = "/" + slashKey(ch.path);
        if (isEvery(ch.tag)) warnings.push(`${sl} is open to everyone (${ch.patch.mode}).`);
        if (ch.patch.mode === "T") {
          const n = isEvery(ch.tag) ? s.count : (s.tagMembers.get(ch.tag) ? s.tagMembers.get(ch.tag).size : 0);
          warnings.push(`${n} people in ${tagLabel(ch.tag)} have introduction authority (T) on ${sl}.`);
        }
      }
    }
    if (retiredByIntro.size) warnings.push(`${retiredByIntro.size} derived contacts lose their introduction premise.`);

    return {
      gain: { people: gainPeople, paths: gainPaths, sample: gainSample },
      lose: { people: losePeople, paths: losePaths, sample: loseSample },
      faster, slower, introduces, warnings,
      jobs: { before: jobsBefore, after: jobsAfter },
    };
  }

  // ---- circles that fill themselves: activity/<me>/circles/<name>, private, on all my devices ----
  const ruleDir = (k) => [...k.trust.activityHome(), "circles"];
  async function writeRule(k, tag, doc) {
    if (doc) { const next = new Map(k.trust._rules); next.set(tag, doc); circular(next, tag); await k.db.writeJSON([...ruleDir(k), tag], doc); k.trust.setRules(next); }
    else { const next = new Map(k.trust._rules); next.delete(tag); await k.db.remove([...ruleDir(k), tag]).catch(() => {}); k.trust.setRules(next); }
  }
  function circular(rules, from) {
    const walk = (t, path) => { const d = rules.get(t); if (!d) return; for (const x of [...d.any, ...d.all, ...d.not]) { if (path.includes(x)) throw new Error("a circle cannot hold itself: " + [...path, x].join(" › ")); walk(x, [...path, x]); } };
    walk(from, [from]);
  }
  async function loadRules(k) {
    const m = new Map(), dir = ruleDir(k);
    for (const tag of await k.ledger.childrenOf(dir).catch(() => [])) { const d = k.trust.constructor.normRule(await k.db.resolveJSON([...dir, tag]).catch(() => null)); if (d) m.set(tag, d); }
    if (m.size || k.trust._rules.size) k.trust.setRules(m);
    await readDays(k);
  }
  async function readDays(k) {
    if (![...k.trust._rules.values()].some((d) => d.days)) return;
    const v = await k.call("bond.view").catch(() => null); if (!v) return;
    const m = new Map(v.bonds.filter((b) => b.state !== "faded").map((b) => [lc(b.pub), b.n | 0])), was = k.trust._ruleDays;
    if (m.size === was.size && [...m].every(([p, n]) => was.get(p) === n)) return;
    k.trust._ruleDays = m; k.trust.invalidateTagIndex();
  }

  async function ensureUndoStacks(k) {
    const s = st(k);
    if (s.undoLoaded) return s;
    s.undoLoaded = true;
    if (!k.local) return s;
    const [uStack, rStack] = await Promise.all([
      k.local.get(["relation", "undoStack"]).catch(() => null),
      k.local.get(["relation", "redoStack"]).catch(() => null),
    ]);
    if (Array.isArray(uStack)) s.undoOrder = uStack.map(String).filter(Boolean).slice(-UNDO_MAX);
    if (Array.isArray(rStack)) s.redoOrder = rStack.map(String).filter(Boolean).slice(-UNDO_MAX);
    return s;
  }
  async function saveUndoStacks(k, s) {
    if (!k.local) return;
    await Promise.all([
      k.local.set(["relation", "undoStack"], s.undoOrder.slice(-UNDO_MAX)).catch(() => {}),
      k.local.set(["relation", "redoStack"], s.redoOrder.slice(-UNDO_MAX)).catch(() => {}),
    ]);
  }
  function apply(k, p) {
    const l = obj(p).changes, many = Array.isArray(l) && l.length > 1 && typeof k.trust.asOne === "function";
    return many ? k.trust.asOne(() => applyAll(k, p)) : applyAll(k, p);
  }
  async function applyAll(k, p) {
    const o = obj(p);
    const changes = Array.isArray(o.changes) ? o.changes : [];
    const s = st(k);
    const batch = "rb_" + U().uid();
    const revertSteps = [];

    // Snapshot policyDoc before any law OR peer changes (people.set may add dyad path laws!)
    const initialDoc = await k.trust.readPolicyDoc().catch(() => ({}));
    const lawChanges = changes.map(normLawChange).filter(Boolean);
    if (lawChanges.length) {
      const nextDoc = Object.assign({}, initialDoc);
      const touched = new Map();
      for (const ch of lawChanges) {
        const key = pathKey(ch.path);
        if (!touched.has(key)) touched.set(key, Object.prototype.hasOwnProperty.call(initialDoc, key) ? initialDoc[key].slice() : null);
        applyLawChangeToDoc(nextDoc, ch);
      }
      await k.trust.writePolicyDoc(nextDoc);
      await k.trust.reconcileDerived();
      for (const [key, prevVal] of touched) revertSteps.push({ kind: "law", key, prev: prevVal });
      if (s.warm) {
        for (const key of touched.keys()) patchPolicyInIndex(s, key, Object.prototype.hasOwnProperty.call(nextDoc, key) ? nextDoc[key] : null);
        s.policyEpoch = k.trust.stanceEpoch;
      }
    }

    for (const ch of changes) if (ch && ch.rule && ch.rule.tag) {
      const tag = String(ch.rule.tag), doc = k.trust.constructor.normRule(ch.rule.doc), prev = k.trust._rules.get(tag) || null;
      await writeRule(k, tag, doc); revertSteps.push({ kind: "rule", tag, prev });
    }

    // Many people: signed side by side in small groups, everything that follows once at the end.
    const peerN = changes.filter((c) => c && c.pub && Array.isArray(c.tags)).length, many = peerN > 1, known = many ? new Set(await k.trust.allTags()) : null, fresh = new Set(), wrote = [];
    if (many) await k.trust._idx();
    for (const ch of changes) {
      if (!ch || typeof ch !== "object") continue;
      if (ch.pub && Array.isArray(ch.tags)) {
        const pub = lc(ch.pub);
        const info = await k.trust.peerInfo(pub);
        const tid = String(ch.tid || (info && info.traceid) || "");
        if (!tid) throw new Error("need traceid for " + pub.slice(0, 8));
        const prevTags = (await k.trust.tagsOf(pub)).filter((t) => !isThread(t) && !(k.trust.isSystemTag && k.trust.isSystemTag(t)));
        const pKey = k.trust.peerPath(tid, pub).join(SEP);
        const cKey = k.trust.chatPath(tid, pub).join(SEP);
        const hadP = Object.prototype.hasOwnProperty.call(initialDoc, pKey) ? initialDoc[pKey].slice() : null;
        const hadC = Object.prototype.hasOwnProperty.call(initialDoc, cKey) ? initialDoc[cKey].slice() : null;
        if (many) { wrote.push(k.trust.setPeer(tid, pub, ch.tags, { _bulk: true })); for (const t of ch.tags) if (!known.has(t)) fresh.add(t); if (wrote.length >= 32) await Promise.all(wrote.splice(0)); }
        else await k.call("people.set", [tid, pub, ch.tags]);
        if (s.warm && !many) {
          const newTags = await k.trust.tagsOf(pub);
          const newInfo = await k.trust.peerInfo(pub);
          patchPersonInIndex(s, pub, tid, newTags, newInfo);
        }
        revertSteps.push({ kind: "peer", tid, pub, prevTags });
        if (hadP === null) revertSteps.push({ kind: "law", key: pKey, prev: null });
        if (hadC === null) revertSteps.push({ kind: "law", key: cKey, prev: null });
      } else if (ch.grant || (ch.to && ch.role)) {
        const g = ch.grant || ch;
        const res = await k.call("key.grant", g);
        if (res && res.path) revertSteps.push({ kind: "grant", path: res.path });
      } else if (ch.revoke) {
        await k.call("key.revoke", ch.revoke);
      }
    }

    if (many) await Promise.all(wrote);
    if (many) { // the slow parts once for all of them, not once each
      const doc = await k.trust.readPolicyDoc().catch(() => null); let grew = false;
      if (doc) for (const ch of changes) {
        const pub = ch && ch.pub && Array.isArray(ch.tags) && ch.tags.length ? lc(ch.pub) : "", tid = pub && pub !== k.id.pubHex ? String(ch.tid || ((await k.trust.peerInfo(pub)) || {}).traceid || "") : ""; if (!tid) continue;
        for (const path of [k.trust.peerPath(tid, pub), k.trust.chatPath(tid, pub)]) { const key = path.join(SEP); if (!Object.prototype.hasOwnProperty.call(doc, key)) { doc[key] = ["::::p:" + pub]; grew = true; } }
      }
      if (grew) await k.trust.writePolicyDoc(doc);
      for (const t of fresh) await k.trust.adoptTag(t);
      await k.trust.reconcileDerived(); await k.trust.publishVouch();
      // Whoever is here is told now; the others learn it on the port's next round, as after any change.
      for (const ch of changes) if (ch && ch.pub && k.p2p && k.p2p.byPub && k.p2p.byPub.has(lc(ch.pub))) { try { k.greet && k.greet.nudge(lc(ch.pub)); } catch {} }
      if (k._pushRosterSoon) k._pushRosterSoon();
      if (s.warm) for (const ch of changes) if (ch && ch.pub && Array.isArray(ch.tags)) { const pub = lc(ch.pub), i = await k.trust.peerInfo(pub); patchPersonInIndex(s, pub, i.traceid || ch.tid || "", await k.trust.tagsOf(pub), i); }
    }
    if (peerN && s.warm) { s.policy = buildPolicyTree(await k.trust.readPolicyDoc().catch(() => ({}))); s.policyEpoch = k.trust.stanceEpoch; }

    await ensureUndoStacks(k);
    const rec = { batch, ts: U().now(), steps: revertSteps, forward: changes, count: changes.length };
    s.undo.set(batch, rec);
    s.undoOrder.push(batch);
    while (s.undoOrder.length > UNDO_MAX) {
      const oldB = s.undoOrder.shift();
      s.undo.delete(oldB);
      if (k.local) k.local.del(["relation", "undo", oldB]).catch(() => {});
    }
    // New apply clears redo stack (unless called internally by redo)
    if (!o._fromRedo) {
      for (const rb of s.redoOrder) { s.redo.delete(rb); if (k.local) k.local.del(["relation", "redo", rb]).catch(() => {}); }
      s.redoOrder = [];
    }
    await k.local.set(["relation", "undo", batch], rec).catch(() => {});
    await saveUndoStacks(k, s);
    if (k.emit) k.emit("relation", { t: "apply", batch });
    return { batch };
  }

  async function undo(k, p) {
    const o = obj(p);
    const s = await ensureUndoStacks(k);
    const batch = String(o.batch || (s.undoOrder.length ? s.undoOrder[s.undoOrder.length - 1] : ""));
    let rec = s.undo.get(batch);
    if (!rec && batch) rec = await k.local.get(["relation", "undo", batch]).catch(() => null);
    if (!rec || !Array.isArray(rec.steps)) throw new Error("unknown undo batch");

    const lawSteps = rec.steps.filter((x) => x.kind === "law");
    if (lawSteps.length) {
      const doc = await k.trust.readPolicyDoc().catch(() => ({}));
      for (const ls of lawSteps) {
        if (ls.prev == null) delete doc[ls.key];
        else doc[ls.key] = ls.prev.slice();
      }
      await k.trust.writePolicyDoc(doc);
      await k.trust.reconcileDerived();
      if (s.warm) {
        for (const ls of lawSteps) patchPolicyInIndex(s, ls.key, ls.prev);
        s.policyEpoch = k.trust.stanceEpoch;
      }
    }
    for (const step of rec.steps) if (step.kind === "rule") await writeRule(k, step.tag, step.prev);
    const peerSteps = [];
    for (let i = rec.steps.length - 1; i >= 0; i--) {
      const step = rec.steps[i];
      if (step.kind === "peer") peerSteps.push(step);
      else if (step.kind === "grant") await k.call("key.revoke", { path: step.path }).catch(() => {});
    }
    if (peerSteps.length > 1 && typeof k.trust.asOne === "function") {
      await k.trust.asOne(async () => {
        const w = [];
        for (const step of peerSteps) {
          w.push(k.trust.setPeer(step.tid, step.pub, step.prevTags, { _bulk: true }));
          if (w.length >= 32) await Promise.all(w.splice(0));
        }
        await Promise.all(w);
        await k.trust.reconcileDerived();
        await k.trust.publishVouch();
      });
      if (s.warm) for (const step of peerSteps) patchPersonInIndex(s, step.pub, step.tid, await k.trust.tagsOf(step.pub), await k.trust.peerInfo(step.pub));
    } else {
      for (const step of peerSteps) {
        await k.call("people.set", [step.tid, step.pub, step.prevTags]);
        if (s.warm) patchPersonInIndex(s, step.pub, step.tid, await k.trust.tagsOf(step.pub), await k.trust.peerInfo(step.pub));
      }
    }
    // Re-apply law steps AFTER people.set so undo removes any newly created dyad path entries cleanly
    if (lawSteps.length) {
      const doc2 = await k.trust.readPolicyDoc().catch(() => ({}));
      let fix = false;
      for (const ls of lawSteps) {
        if (ls.prev == null && Object.prototype.hasOwnProperty.call(doc2, ls.key)) { delete doc2[ls.key]; fix = true; }
      }
      if (fix) {
        await k.trust.writePolicyDoc(doc2);
        if (s.warm) { s.policy = buildPolicyTree(doc2); s.policyEpoch = k.trust.stanceEpoch; }
      }
    }
    s.undo.delete(batch);
    s.undoOrder = s.undoOrder.filter((x) => x !== batch);
    await k.local.del(["relation", "undo", batch]).catch(() => {});
    if (Array.isArray(rec.forward) && rec.forward.length) {
      const rRec = { batch, ts: U().now(), forward: rec.forward, count: rec.count };
      s.redo.set(batch, rRec);
      s.redoOrder.push(batch);
      while (s.redoOrder.length > UNDO_MAX) {
        const oldR = s.redoOrder.shift();
        s.redo.delete(oldR);
        if (k.local) k.local.del(["relation", "redo", oldR]).catch(() => {});
      }
      await k.local.set(["relation", "redo", batch], rRec).catch(() => {});
    }
    await saveUndoStacks(k, s);
    if (k.emit) k.emit("relation", { t: "undo", batch });
    return { ok: true, batch, reverted: rec.count != null ? rec.count : rec.steps.length };
  }

  async function redo(k, p) {
    const o = obj(p);
    const s = await ensureUndoStacks(k);
    const batch = String(o.batch || (s.redoOrder.length ? s.redoOrder[s.redoOrder.length - 1] : ""));
    let rec = s.redo.get(batch);
    if (!rec && batch) rec = await k.local.get(["relation", "redo", batch]).catch(() => null);
    if (!rec || !Array.isArray(rec.forward)) throw new Error("nothing to redo");
    s.redo.delete(batch);
    s.redoOrder = s.redoOrder.filter((x) => x !== batch);
    await k.local.del(["relation", "redo", batch]).catch(() => {});
    const res = await apply(k, { changes: rec.forward, _fromRedo: true });
    await saveUndoStacks(k, s);
    if (k.emit) k.emit("relation", { t: "redo", batch: res.batch });
    return { ok: true, batch: res.batch, redone: rec.count != null ? rec.count : rec.forward.length };
  }

  async function historyView(k) {
    const s = await ensureUndoStacks(k);
    const loadList = async (order, cache, prefix) => {
      const out = [];
      for (let i = order.length - 1; i >= 0; i--) {
        const id = order[i];
        let r = cache.get(id);
        if (!r && k.local) r = await k.local.get(["relation", prefix, id]).catch(() => null);
        if (r) out.push({ batch: id, ts: r.ts || 0, count: r.count || 0 });
      }
      return out;
    };
    return {
      undo: await loadList(s.undoOrder, s.undo, "undo"),
      redo: await loadList(s.redoOrder, s.redo, "redo"),
    };
  }

  // ---- 5. relation.person -------------------------------------------------------------------
  async function personView(k, p) {
    const pub = lc(obj(p).pub || (typeof p === "string" ? p : ""));
    if (!PUB_RE.test(pub)) throw new Error("need 64-hex pub");
    const s = await ensureIndex(k);
    const id = s.pubToId.get(pub);
    const tid = id !== undefined ? s.idToTid[id] : "";
    const name = id !== undefined ? s.idToName[id] : pub.slice(0, 8);
    const tags = id !== undefined ? s.idToTags[id].slice() : [];

    // Introducer chain from direct root -> this person
    const via = [];
    if (id !== undefined && s.idToVia[id] >= 0) {
      let cur = s.idToVia[id];
      const seen = new Set([id]);
      while (cur >= 0 && !seen.has(cur)) {
        seen.add(cur);
        via.unshift({ pub: s.idToPub[cur], tid: s.idToTid[cur], name: s.idToName[cur], at: s.idToAt[cur] ? s.idToAt[cur].split(SEP) : [], depth: s.idToDepth[cur] });
        cur = s.idToVia[cur];
      }
    }

    // Vouchers from compact vouch index (O(vouchers(pub)))
    const vouchers = [];
    const inIds = id !== undefined ? (s.vouchIn.get(id) || []) : [];
    for (let i = 0; i < inIds.length; i++) {
      const vid = inIds[i];
      vouchers.push({ pub: s.idToPub[vid], tid: s.idToTid[vid], name: s.idToName[vid] });
    }
    const mutual = [];
    const outIds = id !== undefined ? (s.vouchOut.get(id) || []) : [];
    for (let i = 0; i < outIds.length; i++) {
      const mid = outIds[i];
      if (s.idToTags[mid].length) mutual.push({ pub: s.idToPub[mid], tid: s.idToTid[mid], name: s.idToName[mid] });
    }

    const bMap = await bondMapOf(k, s);
    const bond = bMap.get(pub) || null;
    const gData = await grantListOf(k, s);
    const keyRoles = s.bulkMode ? {} : await k.call("key.roles").catch(() => ({}));
    const roleSet = new Set((keyRoles && keyRoles[pub]) || []);
    const grants = {
      given: (gData.issued || []).filter((g) => lc(g.sub) === pub),
      held: (gData.held || []).filter((g) => lc(g.iss) === pub || lc(g.root) === pub),
    };

    // Asked about certain realms: what is open there now, or would be after `changes`.
    let now = null;
    if (Array.isArray(obj(p).paths)) {
      const ch = Array.isArray(p.changes) ? p.changes : [], own = ch.find((c) => c && lc(c.pub) === pub && Array.isArray(c.tags)), off = !!(k.trust && k.trust._deniedFilter && k.trust._deniedFilter(pub));
      const base = own ? k.trust.withRules([...new Set([...own.tags, ...tags.filter((t) => k.trust.isSystemTag(t))])], pub) : tags, set = new Set(off ? base.filter((t) => k.trust.isSystemTag(t)) : [...base, "p:" + pub]), tree = treeWith(s, ch);
      now = p.paths.slice(0, 64).map(toSegs).map((path) => { const r = effectAt(tree, path.join(SEP), set, id !== undefined ? s.idToCap[id] : null, off), w = r && r.law; return { path, mode: w ? w.mode : null, freq: w ? w.freq | 0 : 0, body: w ? w.xfer : "D", later: (w && w.blobFreq) || 0, why: w ? (isThread(w.tag) ? "" : w.tag) : "", at: r ? r.at.split(SEP).filter(Boolean) : [] }; });
    }

    // Reach with exact ONE `why` reason per path
    const denied = !!(k.trust && k.trust._deniedFilter && k.trust._deniedFilter(pub));
    const effTags = new Set(denied ? tags.filter((t) => k.trust.isSystemTag(t)) : tags);
    const cap = id !== undefined ? s.idToCap[id] : null;
    const pol = evalPolicyFor(s.policy, effTags, cap, denied);
    const reach = [];
    for (const [pk, offer] of pol) {
      if (offer.cut) continue;
      const segs = pk.split(SEP);
      if (segs[0] === "contact" && segs[3] === "to") continue; // skip per-peer dyad plumbing
      const they = "RET".includes(offer.mode) ? "write" : ("SET".includes(offer.mode) ? "read" : "none");
      const me = "SET".includes(offer.mode) ? "write" : ("RET".includes(offer.mode) ? "read" : "none");
      const gov = resolveAtTree(s.policy, pk);
      const whyAt = gov && gov.at ? gov.at.split(SEP) : segs;
      let why;
      if (isEvery(offer.tag)) why = { kind: "everyone", name: "everyone", at: whyAt };
      else if (id !== undefined && s.idToVia[id] >= 0) {
        const vId = s.idToVia[id];
        why = { kind: "intro", name: s.idToName[vId] || s.idToPub[vId].slice(0, 8), at: s.idToAt[id] ? s.idToAt[id].split(SEP) : whyAt };
      } else if (roleSet.has(offer.tag)) why = { kind: "key", name: offer.tag, at: whyAt };
      else why = { kind: "tag", name: offer.tag, at: whyAt };

      reach.push({
        path: segs,
        label: segs.length === 1 ? (ROOT_LABELS[segs[0]] || segs[0]) : segs.join("/"),
        they, me, freq: offer.freq, why,
      });
    }
    reach.sort((a, b) => a.path.join("/").localeCompare(b.path.join("/")));

    // History from ledger (contact relation + key grants + bond)
    const history = [];
    if (!s.bulkMode) {
      if (tid) {
        const relClaims = await k.ledger.at(k.trust.peerPath(tid, pub)).catch(() => []);
        for (const c of relClaims) history.push({ ts: c.ts, what: c.hash ? "tagged" : "untagged", by: c.pub });
      }
      for (const g of grants.given) if (g.ts) history.push({ ts: g.ts, what: "grant:" + g.role, by: k.id.pubHex });
      if (bond && bond.first) history.push({ ts: bond.first * DAY_MS, what: "bond opened", by: pub });
      history.sort((a, b) => b.ts - a.ts);
    }

    return {
      pub, tid, name, tags, via, vouchers, of: s.vouchHeard, mutual, bond, grants, reach, history, ...(now ? { now } : {}),
    };
  }

  // ---- 6. relation.find ---------------------------------------------------------------------
  async function findView(k, p) {
    const o = obj(p);
    const q = String(o.q || "").trim().toLowerCase();
    const w = obj(o.where);
    const limit = Math.max(1, Math.min(200, Math.floor(Number(o.limit) || 50)));
    const offset = Math.max(0, Math.floor(Number(o.after) || 0));
    const s = await ensureIndex(k);
    const bMap = await bondMapOf(k, s);

    // Narrow candidate pool first using inverted indices (fast at 100k contacts!)
    let pool = null;
    const intersect = (ids) => {
      if (pool === null) { pool = new Set(ids); return; }
      const next = new Set();
      for (const id of ids) if (pool.has(id)) next.add(id);
      pool = next;
    };

    if (Array.isArray(w.tags) && w.tags.length) {
      for (const t of w.tags) intersect(s.tagMembers.get(String(t)) || []);
    }
    if (w.lens === "bond") {
      const ids = [];
      for (const pub of bMap.keys()) { const id = s.pubToId.get(pub); if (id !== undefined) ids.push(id); }
      intersect(ids);
    }
    // Path + capability filter: e.g. everybody who can write under ["topic"]
    let atFilter = null;
    if (w.at) {
      const key = pathKey(w.at);
      const can = String(w.can || "any").toLowerCase(); // "read" | "write" | "any"
      const gov = resolveAtTree(s.policy, key);
      if (!gov || !gov.res || gov.res.cut) return { items: [], total: 0, next: null };
      const goodTags = new Set();
      let everyOk = false;
      for (const t of gov.res.tags) {
        const ok = can === "write" ? "RET".includes(t.mode) : can === "read" ? "SET".includes(t.mode) : !!t.mode;
        if (ok) { if (isEvery(t.tag)) everyOk = true; else goodTags.add(t.tag); }
      }
      if (!everyOk) {
        const ids = new Set();
        for (const t of goodTags) {
          const set = s.tagMembers.get(t);
          if (set) for (const id of set) ids.add(id);
        }
        intersect(ids);
      }
      atFilter = { key, can };
    }

    const iter = pool ? [...pool] : Array.from({ length: s.count }, (_, i) => i);
    const matched = [];
    for (let i = 0; i < iter.length; i++) {
      const id = iter[i];
      if (!s.idToTags[id].length && !bMap.has(s.idToPub[id])) continue;
      if (w.lens === "intro" && s.idToVia[id] < 0) continue;
      if (w.lens === "vouch" && !s.vouchInCount[id]) continue;
      if (q) {
        const hit = s.idToName[id].toLowerCase().includes(q) || s.idToTid[id].toLowerCase().includes(q)
          || s.idToPub[id].includes(q) || s.idToTags[id].some((t) => t.toLowerCase().includes(q));
        if (!hit) continue;
      }
      if (atFilter && s.idToCap[id]) {
        // Re-verify clamped mode for capped derived contacts
        const pol = evalSubsetFor(s.policy, new Set([atFilter.key]), new Set(s.idToTags[id]), s.idToCap[id], false);
        const eff = pol.get(atFilter.key);
        if (!eff || eff.cut) continue;
        if (atFilter.can === "write" && !"RET".includes(eff.mode)) continue;
        if (atFilter.can === "read" && !"SET".includes(eff.mode)) continue;
      }
      matched.push(id);
    }
    matched.sort((a, b) => s.idToName[a].localeCompare(s.idToName[b]) || (s.idToPub[a] < s.idToPub[b] ? -1 : 1));
    const page = matched.slice(offset, offset + limit).map((id) => {
      const pub = s.idToPub[id], b = bMap.get(pub);
      return {
        pub, tid: s.idToTid[id], name: s.idToName[id], tags: s.idToTags[id].slice(),
        via: s.idToVia[id] >= 0 ? s.idToPub[s.idToVia[id]] : "",
        vouch: s.vouchInCount[id] | 0,
        bond: b ? { n: b.n, net: b.net, state: b.state } : undefined,
        live: isLive(k, pub),
      };
    });
    const next = offset + limit < matched.length ? String(offset + limit) : null;
    return { items: page, total: matched.length, next };
  }

  // ---- 7. relation.health (neutral factual items + exact changes; no advice) ----------------
  async function healthView(k) {
    const s = await ensureIndex(k);
    const now = U().now();
    const out = [];

    // 1. People with reach but no contact for STALE_DAYS
    const staleCut = now - STALE_DAYS * DAY_MS;
    let staleN = 0;
    const staleSample = [];
    for (let id = 0; id < s.count; id++) {
      if (!s.idToTags[id].length) continue;
      const ts = s.idToLastTs[id];
      if (ts > 0 && ts < staleCut && !isLive(k, s.idToPub[id])) {
        staleN++;
        if (staleSample.length < 8) staleSample.push(s.idToPub[id]);
      }
    }
    if (staleN > 0) {
      out.push({
        kind: "stale_reach", n: staleN,
        text: `have reach with no recorded contact for ${STALE_DAYS} days`,
        find: { lens: "circle" }, sample: staleSample,
        changes: staleSample.map((pub) => ({ pub, tags: [] })),
      });
    }

    // 2. Single introducer accounting for > INTRO_PCT % of network
    const subSize = ensureIntroSizes(s);
    if (s.count >= 5) {
      let topId = -1, topSub = 0;
      for (let id = 0; id < s.count; id++) if (subSize[id] > topSub) { topSub = subSize[id]; topId = id; }
      const pct = Math.round((topSub * 100) / s.count);
      if (topId >= 0 && pct > INTRO_PCT) {
        out.push({
          kind: "intro_concentration", n: pct,
          text: `% of contacts (${topSub}/${s.count}) entered via ${s.idToName[topId]}`,
          find: { lens: "intro", focus: "via:" + s.idToPub[topId] },
          sample: [s.idToPub[topId]],
          changes: [{ pub: s.idToPub[topId], tags: s.idToTags[topId].slice() }],
        });
      }
    }

    // 3. Grants expiring within EXPIRE_DAYS
    const gData = await grantListOf(k, s);
    const soonExp = (gData.issued || []).filter((g) => g.ok !== false && g.exp && g.exp > now && g.exp - now <= EXPIRE_DAYS * DAY_MS);
    if (soonExp.length) {
      out.push({
        kind: "expiring_grants", n: soonExp.length,
        text: `grants expire within ${EXPIRE_DAYS} days`,
        find: { lens: "key" },
        sample: soonExp.slice(0, 8).map((g) => g.sub),
        changes: soonExp.slice(0, 8).map((g) => ({ revoke: { path: g.path } })),
      });
    }

    // 4. Tags defined in policy with 0 members
    const emptyTags = [];
    for (const t of s.policy.tagToPaths.keys()) {
      if (isThread(t) || isEvery(t)) continue;
      if (!s.tagMembers.has(t) || !s.tagMembers.get(t).size) emptyTags.push(t);
    }
    if (emptyTags.length) {
      out.push({
        kind: "empty_tags", n: emptyTags.length,
        text: `tags in path laws have 0 members`,
        sample: emptyTags.slice(0, 8),
        changes: emptyTags.slice(0, 8).flatMap((tag) =>
          [...(s.policy.tagToPaths.get(tag) || [])].slice(0, 4).map((pk) => ({ path: pk.split(SEP), tag, patch: null }))
        ),
      });
    }

    // 5. Paths open to everyone
    const evPaths = [...(s.policy.tagToPaths.get("everyone") || [])].sort();
    if (evPaths.length) {
      out.push({
        kind: "open_everyone", n: evPaths.length,
        text: `paths are open to everyone`,
        at: evPaths[0].split(SEP).slice(0, -1),
        sample: evPaths.slice(0, 8).map((pk) => pk.split(SEP)),
        changes: evPaths.map((pk) => ({ path: pk.split(SEP), tag: "everyone", patch: null })),
      });
    }

    return out;
  }

  // ---- 8. relation.circle: a circle as one thing ---------------------------------------------
  /** {tag, add?, remove?, rename?, drop?, mergeInto?, merge?, into?, move?, from?, to?,
   *   contains?, addCircles?, removeCircles?, rule?, share?, dry?} — same act for UI, ops, mi. */
  async function circleAct(k, p) {
    const o = obj(p), s = await ensureIndex(k);
    const bad = (t) => !t || isThread(t) || isEvery(t) || /[\n/:]/.test(t) || t.length > 48 || (k.trust.isSystemTag && k.trust.isSystemTag(t));
    const pubOf = (x) => lc(x && typeof x === "object" ? x.pub : x);
    const swap = (changes, id, f) => changes.push({ pub: s.idToPub[id], tid: s.idToTid[id], tags: [...new Set(f(s.idToTags[id].filter((t) => !k.trust.isRuled(t))))] });
    const refs = (from, into) => [...k.trust._rules].filter(([t, d]) => t !== from && [...d.any, ...d.all, ...d.not].includes(from)).map(([t, d]) => {
      const f = (l) => [...new Set(l.map((x) => (x === from ? into : x)).filter(Boolean))];
      return { rule: { tag: t, doc: { any: f(d.any), all: f(d.all), not: f(d.not), days: d.days } } };
    });

    // A. Bulk move people between circles: { move: [pubs], from, to, dry? } or { tag: to, moveFrom: from, pubs }
    if (Array.isArray(o.move) || o.moveFrom) {
      const fromTag = String(o.from || o.moveFrom || "").trim();
      const toTag = String(o.to || o.tag || "").trim();
      if (bad(fromTag) || bad(toTag) || fromTag === toTag) throw new Error("move requires distinct valid from and to circles");
      if (k.trust.isRuled(fromTag) || k.trust.isRuled(toTag)) throw new Error("cannot manually move members of a ruled circle");
      const rawList = Array.isArray(o.move) ? o.move : (Array.isArray(o.pubs) ? o.pubs : []);
      const moveSet = new Set(rawList.map(pubOf).filter((x) => PUB_RE.test(x)));
      const changes = [];
      const fromSet = s.tagMembers.get(fromTag);
      for (const pub of moveSet) {
        const id = s.pubToId.get(pub);
        if (id === undefined) {
          const rec = rawList.find((x) => pubOf(x) === pub);
          changes.push({ pub, tid: (rec && rec.tid) || "", tags: [toTag] });
          continue;
        }
        const cur = s.idToTags[id].filter((t) => !k.trust.isRuled(t));
        const hasFrom = fromSet ? fromSet.has(id) : cur.includes(fromTag);
        if (!hasFrom && cur.includes(toTag)) continue;
        const next = [...new Set(cur.filter((t) => t !== fromTag).concat(toTag))];
        changes.push({ pub, tid: s.idToTid[id], tags: next });
      }
      if (o.dry) return { changes };
      const r = changes.length ? await apply(k, { changes }) : { batch: null };
      return { batch: r.batch, changed: changes.length, moved: changes.length };
    }

    // B. Merge circle(s) into target: { tag, mergeInto } or { merge: [tags], into }
    const mergeSources = Array.isArray(o.merge) ? o.merge.map((x) => String(x || "").trim()).filter(Boolean)
      : (o.mergeInto ? [String(o.tag || "").trim()] : null);
    if (mergeSources && mergeSources.length) {
      const target = String(o.into || o.mergeInto || o.tag || "").trim();
      if (bad(target)) throw new Error("invalid merge target: " + target);
      if (k.trust.isRuled(target)) throw new Error("cannot merge directly into a ruled circle: " + target);
      const srcs = [...new Set(mergeSources.filter((t) => t && t !== target))];
      if (!srcs.length) throw new Error("merge requires at least one source circle distinct from target");
      for (const stg of srcs) if (bad(stg)) throw new Error("invalid source circle: " + stg);
      const changes = [];
      const peerTags = new Map(); // id -> Set<tag>
      const touchPeer = (id) => {
        let set = peerTags.get(id);
        if (!set) { set = new Set(s.idToTags[id].filter((t) => !k.trust.isRuled(t))); peerTags.set(id, set); }
        return set;
      };
      for (const src of srcs) {
        if (k.trust.isRuled(src)) {
          changes.push({ rule: { tag: src, doc: null } });
        } else {
          for (const id of s.tagMembers.get(src) || []) {
            const set = touchPeer(id);
            set.delete(src);
            set.add(target);
          }
        }
        changes.push(...refs(src, target));
        for (const pk of s.policy.tagToPaths.get(src) || []) {
          changes.push({ path: pk.split(SEP).filter(Boolean), tag: src, as: target });
        }
      }
      for (const [id, set] of peerTags) {
        changes.push({ pub: s.idToPub[id], tid: s.idToTid[id], tags: [...set] });
      }
      if (o.dry) return { changes };
      const sharedList = await k.trust.vouchShare().catch(() => []);
      const anyShared = srcs.some((t) => sharedList.includes(t));
      const r = changes.length ? await apply(k, { changes }) : { batch: null };
      if (o.share != null) await k.call("people.share", [target, !!o.share]);
      else if (anyShared && !sharedList.includes(target)) await k.call("people.share", [target, true]);
      return { batch: r.batch, changed: changes.length, merged: srcs, into: target };
    }

    const tag = String(o.tag || "").trim(), to = String(o.rename || "").trim();
    if (bad(tag)) throw new Error("not a circle that can be changed: " + tag);
    const members = [...(s.tagMembers.get(tag) || [])], changes = [];
    const ruled = k.trust.isRuled(tag);

    // C. Nested circles shorthand: { tag, contains?, addCircles?, removeCircles?, rule? }
    if (o.rule !== undefined || o.contains !== undefined || o.addCircles !== undefined || o.removeCircles !== undefined) {
      let nextRuleSpec = o.rule;
      if (nextRuleSpec === undefined) {
        const cur = k.trust._rules.get(tag) || { any: [], all: [], not: [], days: 0 };
        let any = o.contains !== undefined ? [].concat(o.contains || []).map(String) : cur.any.slice();
        if (o.addCircles) any = [...new Set([...any, ...[].concat(o.addCircles).map(String)])];
        if (o.removeCircles) {
          const rm = new Set([].concat(o.removeCircles).map(String));
          any = any.filter((x) => !rm.has(x));
        }
        nextRuleSpec = (any.length || cur.all.length || cur.days) ? { any, all: cur.all.slice(), not: cur.not.slice(), days: cur.days } : null;
      }
      const doc = nextRuleSpec === null ? null : k.trust.constructor.normRule(nextRuleSpec);
      if (nextRuleSpec !== null && !doc) throw new Error("say which circles, or how long a bond");
      if (doc) {
        circular(new Map([...k.trust._rules, [tag, doc]]), tag);
        if (!ruled) for (const id of members) swap(changes, id, (l) => l.filter((t) => t !== tag));
      }
      changes.push({ rule: { tag, doc } });
    } else if (to || o.drop) {
      if (to && (bad(to) || s.tagMembers.has(to) || s.policy.tagToPaths.has(to))) throw new Error("that name is taken or cannot be used: " + to);
      if (ruled) { if (to) changes.push({ rule: { tag: to, doc: k.trust._rules.get(tag) } }); changes.push({ rule: { tag, doc: null } }); }
      changes.push(...refs(tag, to));
      if (!ruled) for (const id of members) swap(changes, id, (l) => (to ? l.map((t) => (t === tag ? to : t)) : l.filter((t) => t !== tag)));
      for (const pk of s.policy.tagToPaths.get(tag) || []) changes.push(to ? { path: pk.split(SEP).filter(Boolean), tag, as: to } : { path: pk.split(SEP).filter(Boolean), tag, keep: true, patch: { mode: null } });
    } else {
      if (ruled) throw new Error("this circle fills itself: " + tag);
      const out = new Set([].concat(o.remove || []).map(pubOf));
      for (const x of [].concat(o.add || [])) {
        const pub = pubOf(x), id = s.pubToId.get(pub);
        if (id !== undefined && s.idToTags[id].length) {
          if (!s.idToTags[id].includes(tag)) swap(changes, id, (l) => [...l, tag]);
        } else if (PUB_RE.test(pub)) {
          changes.push({ pub, tid: (x && x.tid) || "", tags: [tag] });
        }
      }
      for (const id of members) if (out.has(s.idToPub[id])) swap(changes, id, (l) => l.filter((t) => t !== tag));
    }
    if (o.dry) return { changes };
    const shared = (await k.trust.vouchShare().catch(() => [])).includes(tag), r = changes.length ? await apply(k, { changes }) : { batch: null };
    if (o.share != null) await k.call("people.share", [tag, !!o.share]); else if (to && shared) await k.call("people.share", [to, true]);
    return { batch: r.batch, changed: changes.length };
  }

  // ---- 9. relation.export & relation.import (member lists, JSON or CSV) ---------------------
  function csvCell(v) {
    const s = String(v == null ? "" : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  async function exportMembers(k, p) {
    const o = obj(p);
    const tag = o.tag ? String(o.tag).trim() : "";
    const format = String(o.format || "json").toLowerCase();
    const s = await ensureIndex(k);
    const ids = tag ? [...(s.tagMembers.get(tag) || [])] : Array.from({ length: s.count }, (_, i) => i).filter((id) => s.idToTags[id].length);
    ids.sort((a, b) => s.idToName[a].localeCompare(s.idToName[b]) || (s.idToPub[a] < s.idToPub[b] ? -1 : 1));
    const members = ids.map((id) => ({
      pub: s.idToPub[id],
      tid: s.idToTid[id],
      name: s.idToName[id],
      tags: s.idToTags[id].slice(),
    }));
    if (format === "csv") {
      const lines = ["pub,tid,name,tags"];
      for (const m of members) lines.push([csvCell(m.pub), csvCell(m.tid), csvCell(m.name), csvCell(m.tags.join("|"))].join(","));
      return { tag: tag || null, format: "csv", count: members.length, exportedAt: U().now(), csv: lines.join("\n") };
    }
    return { tag: tag || null, format: "json", count: members.length, exportedAt: U().now(), members };
  }

  function parseCsvMembers(csv) {
    const out = [];
    const lines = String(csv || "").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || (i === 0 && /^pub\s*,/i.test(line))) continue;
      // Minimal RFC4180 field split
      const cols = [];
      let cur = "", inQ = false;
      for (let j = 0; j < line.length; j++) {
        const ch = line[j];
        if (inQ) {
          if (ch === '"' && line[j + 1] === '"') { cur += '"'; j++; }
          else if (ch === '"') inQ = false;
          else cur += ch;
        } else {
          if (ch === '"') inQ = true;
          else if (ch === ",") { cols.push(cur.trim()); cur = ""; }
          else cur += ch;
        }
      }
      cols.push(cur.trim());
      const pub = lc(cols[0]);
      if (!PUB_RE.test(pub)) continue;
      out.push({ pub, tid: cols[1] || "", name: cols[2] || "" });
    }
    return out;
  }

  async function importMembers(k, p) {
    const o = obj(p);
    const tag = String(o.tag || "").trim();
    const bad = (t) => !t || isThread(t) || isEvery(t) || /[\n/:]/.test(t) || t.length > 48 || (k.trust.isSystemTag && k.trust.isSystemTag(t));
    if (bad(tag)) throw new Error("import requires a valid circle tag");
    if (k.trust.isRuled(tag)) throw new Error("cannot import into a ruled circle: " + tag);
    const mode = o.mode === "replace" ? "replace" : "add";
    const raw = typeof o.csv === "string" ? parseCsvMembers(o.csv) : (Array.isArray(o.members) ? o.members : []);
    const incoming = new Map();
    for (const r of raw) {
      const pub = lc(r && typeof r === "object" ? r.pub : r);
      if (!PUB_RE.test(pub) || pub === k.id.pubHex) continue;
      const tid = String((r && (r.tid || r.traceid)) || "").trim();
      incoming.set(pub, { pub, tid });
    }
    const s = await ensureIndex(k);
    const changes = [];
    for (const { pub, tid } of incoming.values()) {
      const id = s.pubToId.get(pub);
      if (id !== undefined) {
        const cur = s.idToTags[id].filter((t) => !k.trust.isRuled(t));
        if (!cur.includes(tag)) changes.push({ pub, tid: s.idToTid[id] || tid, tags: [...cur, tag] });
      } else if (tid) {
        changes.push({ pub, tid, tags: [tag] });
      }
    }
    if (mode === "replace") {
      for (const id of s.tagMembers.get(tag) || []) {
        const pub = s.idToPub[id];
        if (incoming.has(pub)) continue;
        const cur = s.idToTags[id].filter((t) => !k.trust.isRuled(t));
        changes.push({ pub, tid: s.idToTid[id], tags: cur.filter((t) => t !== tag) });
      }
    }
    if (o.dry) return { changes, count: incoming.size };
    const r = changes.length ? await apply(k, { changes }) : { batch: null };
    return { batch: r.batch, imported: incoming.size, changed: changes.length };
  }

  // ---- 10. Item 2: Foreign policy read model (relation.stance) & single-call relation.set ---
  function normAtList(at) {
    if (!at) return (L().USER_ROOTS || [["hub"], ["contact"], ["profile"], ["activity"], ["store"], ["topic"], ["key"]]).map(toSegs);
    if (Array.isArray(at) && at.length && (Array.isArray(at[0]) || at.some((x) => typeof x === "string" && x.includes("/")))) {
      return at.slice(0, 64).map(toSegs).filter((x) => x.length);
    }
    const single = toSegs(at);
    return single.length ? [single] : (L().USER_ROOTS || [["hub"], ["contact"], ["profile"], ["activity"], ["store"], ["topic"], ["key"]]).map(toSegs);
  }

  function formatStanceRealm(segs, offer, gov, whyKind, whyTag, isOwn, isException) {
    const mode = offer && !offer.cut ? offer.mode : null;
    const freq = mode ? (offer.freq | 0) : 0;
    const later = mode && offer.blobFreq ? (offer.blobFreq | 0) : 0;
    const they = {
      read: !!(mode && "SET".includes(mode)),
      write: !!(mode && "RET".includes(mode)),
      intro: mode === "T",
    };
    const iTake = {
      claims: !!(mode && "RET".includes(mode)),
      bodies: !!(mode && "RET".includes(mode) && ((offer.xfer || "D") === "D" || later > 0)),
      voice: mode ? (offer.audit || "O") : null,
    };
    const from = gov && gov.at ? gov.at.split(SEP).filter(Boolean) : [];
    return {
      path: segs,
      label: segs.length === 1 ? (ROOT_LABELS[segs[0]] || segs[0]) : segs.join("/"),
      they,
      iTake,
      mode,
      freq,
      later,
      why: { kind: whyKind, tag: whyTag || null, from },
      exception: !!isException,
      own: !!isOwn,
    };
  }

  async function stanceView(k, p) {
    const o = obj(p);
    const s = await ensureIndex(k);
    const paths = normAtList(o.at);
    const tree = s.policy;
    const hypoChanges = Array.isArray(o.changes) ? o.changes : (o.try ? [].concat(o.try) : []);
    const afterTree = hypoChanges.length ? treeWith(s, hypoChanges) : null;

    if (o.who) {
      const pub = lc(typeof o.who === "string" ? o.who : (o.who.pub || o.who.key));
      if (!PUB_RE.test(pub)) throw new Error("relation.stance who needs 64-hex pub");
      const id = s.pubToId.get(pub);
      const tid = (id !== undefined ? s.idToTid[id] : "") || (typeof o.who === "object" ? String(o.who.tid || o.who.traceid || "") : "");
      const name = id !== undefined ? s.idToName[id] : nameOf(tid, pub);
      const tags = id !== undefined ? s.idToTags[id].slice() : [];
      const denied = !!(k.trust && k.trust._deniedFilter && k.trust._deniedFilter(pub));
      const cap = id !== undefined ? s.idToCap[id] : null;
      const keyRoles = s.bulkMode ? {} : await k.call("key.roles").catch(() => ({}));
      const roleSet = new Set((keyRoles && keyRoles[pub]) || []);

      const evalRealmsFor = (tr, tagList) => {
        const effTags = new Set(denied ? tagList.filter((t) => k.trust && k.trust.isSystemTag(t)) : [...tagList, "p:" + pub]);
        return paths.map((segs) => {
          const pk = segs.join(SEP);
          const gov = resolveAtTree(tr, pk);
          const r = effectAt(tr, pk, effTags, cap, denied);
          const isOwn = !!(gov && gov.at === pk);
          if (!r || r.cut || !r.law) {
            const wk = r && r.exception ? "exception" : (gov && gov.res && gov.res.cut ? "cut" : "none");
            return formatStanceRealm(segs, null, gov, wk, r && r.exception ? "p:" + pub : null, isOwn, !!(r && r.exception));
          }
          const w = r.law;
          let whyKind = "circle";
          if (r.exception || isThread(w.tag)) whyKind = "exception";
          else if (isEvery(w.tag)) whyKind = "everyone";
          else if (id !== undefined && s.idToVia[id] >= 0) whyKind = "intro";
          else if (roleSet.has(w.tag)) whyKind = "key";
          else if (k.trust && k.trust.isRuled(w.tag)) whyKind = "nested";
          return formatStanceRealm(segs, w, gov, whyKind, isThread(w.tag) ? "p:" + pub : w.tag, isOwn, !!(r.exception || isThread(w.tag)));
        });
      };

      const realms = evalRealmsFor(tree, tags);
      const out = {
        target: { kind: "person", pub, tid, name, tags },
        realms,
      };
      if (hypoChanges.length) {
        const peerOv = hypoChanges.find((c) => c && lc(c.pub) === pub && Array.isArray(c.tags));
        const nextTags = peerOv ? k.trust.withRules([...new Set([...peerOv.tags, ...tags.filter((t) => k.trust && k.trust.isSystemTag(t))])], pub) : tags;
        const afterRealms = evalRealmsFor(afterTree, nextTags);
        const prev = await preview(k, { changes: hypoChanges });
        const diff = [];
        for (let i = 0; i < realms.length; i++) {
          const b = realms[i], a = afterRealms[i];
          if (b.mode !== a.mode || b.freq !== a.freq || b.iTake.bodies !== a.iTake.bodies || b.iTake.voice !== a.iTake.voice || b.exception !== a.exception) {
            diff.push({ path: b.path, before: { mode: b.mode, freq: b.freq, why: b.why }, after: { mode: a.mode, freq: a.freq, why: a.why } });
          }
        }
        out.wouldChange = Object.assign({}, prev, { diff });
      }
      return out;
    }

    if (o.circle) {
      const circle = String(o.circle).trim();
      if (!circle) throw new Error("relation.stance circle required");
      const n = isEvery(circle) ? s.count : (s.tagMembers.get(circle) ? s.tagMembers.get(circle).size : 0);
      const rule = k.trust && k.trust._rules ? (k.trust._rules.get(circle) || null) : null;
      const evalCircle = (tr) => paths.map((segs) => {
        const pk = segs.join(SEP);
        const gov = resolveAtTree(tr, pk);
        const isOwn = !!(gov && gov.at === pk);
        if (!gov || !gov.res || gov.res.cut) return formatStanceRealm(segs, null, gov, gov && gov.res && gov.res.cut ? "cut" : "none", null, isOwn, false);
        const hit = gov.res.tags.filter((t) => t.tag === circle);
        if (!hit.length) return formatStanceRealm(segs, null, gov, "none", null, isOwn, false);
        const w = L().collapseTagLaws(hit);
        return formatStanceRealm(segs, w, gov, isEvery(circle) ? "everyone" : (rule ? "nested" : "circle"), circle, isOwn && gov.node.raw.some((t) => t.tag === circle), false);
      });
      const realms = evalCircle(tree);
      const out = {
        target: { kind: "circle", circle, label: tagLabel(circle), n, rule },
        realms,
      };
      if (hypoChanges.length) {
        const afterRealms = evalCircle(afterTree);
        const prev = await preview(k, { changes: hypoChanges });
        const diff = [];
        for (let i = 0; i < realms.length; i++) {
          const b = realms[i], a = afterRealms[i];
          if (b.mode !== a.mode || b.freq !== a.freq || b.iTake.bodies !== a.iTake.bodies || b.iTake.voice !== a.iTake.voice) {
            diff.push({ path: b.path, before: { mode: b.mode, freq: b.freq }, after: { mode: a.mode, freq: a.freq } });
          }
        }
        out.wouldChange = Object.assign({}, prev, { diff });
      }
      return out;
    }

    throw new Error("relation.stance requires who or circle");
  }

  // ---- 11. Piece C & D: places-of-life read (`relation.look`), real-law write, and empty presets ----
  const OWN_ROOTS = new Set(["contact", "profile", "activity", "key", "store"]), MINE_SEG = "~";
  const lawSummary = (l) => (!l || l.cut || !l.mode || l.mode === "X" ? null : { mode: l.mode, freq: l.freq | 0, xfer: l.xfer || "D", audit: l.audit || "O", intro: l.mode === "T" });
  function presetsSummary() {
    const roots = (L().USER_ROOTS || [["hub"], ["contact"], ["profile"], ["activity"], ["store"], ["topic"], ["key"]]).map((r) => toSegs(r).join("/"));
    return ((L() && L().TAG_PRESETS) || []).map((pr) => {
      let open = 0, read = 0, write = 0, intro = 0;
      for (const rk of roots) {
        const parsed = pr.laws && pr.laws[rk] ? L().parsePathTag(pr.laws[rk]) : null;
        if (!parsed || !parsed.mode || parsed.mode === "X") continue;
        open++; if ("SET".includes(parsed.mode)) read++; if ("RET".includes(parsed.mode)) write++; if (parsed.mode === "T") intro++;
      }
      return { tag: pr.tag, label: pr.label || pr.tag, open, read, write, intro, total: roots.length };
    });
  }
  /** What lies under `at` as each place divides itself, most of my concern first, then wherever I hold a
   *  rule; what is mine is one group at the end. Every screen and relation.look read this one list. */
  async function placesView(k, p) {
    const o = obj(p), at = toSegs(o.at), own = at[0] === MINE_SEG, limit = Math.max(1, Math.min(60, Math.floor(Number(o.limit) || 11))), s = await ensureIndex(k), mineAt = (c) => c.path.length === 1 && OWN_ROOTS.has(c.path[0]);
    const ref = at.length ? "/" + at.join("/") : undefined, has = !own && !s.bulkMode && k._svc && k._svc.has("layer"), [nx, tr, t] = await Promise.all([has ? k.call("layer.next", { ref, facet: "path", limit }).catch(() => null) : null, has && ref ? k.call("layer.tree", { ref, limit: 1 }).catch(() => null) : null, tableView(k, { at: own ? [] : at, tags: ["everyone"] })]);
    if (own) return { at, crumbs: [], cols: t.cols.filter(mineAt), rest: 0 };
    const seen = new Set(), all = [], add = (c) => { const key = c.path.join("/"); if (!c.path.length || seen.has(key) || (!at.length && mineAt(c))) return; seen.add(key); all.push(c); };
    for (const c of (nx && nx.choices) || []) { const path = Array.isArray(c.at) && c.at.length ? c.at : String(c.ref || "").includes("~") ? [] : toSegs(c.ref); add({ path, label: c.label, n: 1, wait: c.n }); }
    for (const c of t.cols) add(c);
    return { at, crumbs: ((tr && tr.crumbs) || []).map((c) => ({ ref: c.ref, label: c.label })), cols: all.slice(0, limit).concat(at.length ? [] : [{ path: [MINE_SEG], label: "My own data", n: 1, group: t.cols.filter(mineAt).map((c) => c.path) }]), rest: Math.max(0, all.length - limit) + ((nx && nx.rest) || 0) };
  }
  /** One circle that people I name fill for me: read it, try it ({dry}), sign it, or end it ({drop}). */
  async function autoView(k, p) {
    const o = obj(p), circle = String(o.circle || "").trim(), T = k.trust; if (!circle) throw new Error("relation.auto needs a circle");
    if (o.drop) { await T.removeAutoRule(circle); return { rule: null, in: [], almost: [], tags: {} }; }
    const now = (await T.autoRules()).find((r) => r.toTag === circle) || null, next = Array.isArray(o.arbiters) && o.arbiters.length ? { id: now ? now.id : circle, toTag: circle, arbiters: o.arbiters, n: o.n, fromTag: o.fromTag, maxSteps: o.maxSteps, at: o.at } : null;
    const rule = next ? (o.dry ? T.normAutoRule(next) : await T.setAutoRule(next)) : now, vs = await T._ensureVouchStore(), tags = {};
    for (const a of rule ? rule.arbiters : []) { const m = vs.bySrc.get(Array.isArray(a) ? a[0] : a), own = new Set(Object.keys(vs.bySrcRoots.get(Array.isArray(a) ? a[0] : a) || {})); if (m) for (const l of m.values()) for (const x of l) own.add(x); for (const x of own) tags[x] = (tags[x] || 0) + 1; }
    return Object.assign(rule ? await T.autoStatus(rule) : { rule: null, in: [], almost: [] }, { tags });
  }
  async function buildLookCache(k, s, sn, atSegs) {
    const realmList = [...(atSegs.length && atSegs[0] !== MINE_SEG ? [{ path: atSegs, label: atSegs.join("/") }] : []), ...(await placesView(k, { at: atSegs, limit: 12 })).cols].map((c) => ({ pk: c.path.join(SEP), path: c.path, label: c.label, ...(c.group ? { group: c.group } : {}) })), R = realmList.length;
    const tagActive = new Map(), allTags = new Set([...s.tagMembers.keys(), ...((L() && L().TAG_PRESETS) || []).map((p) => p.tag)]);
    for (const tag of allTags) {
      const arr = new Uint8Array(R), tset = new Set([tag]);
      for (let r = 0; r < R; r++) {
        const rl = realmList[r];
        if (rl.group) { arr[r] = rl.group.some((gp) => { const ef = effectAt(s.policy, gp.join(SEP), tset, null, false); return !!(ef && !ef.cut && ef.law); }) ? 1 : 0; }
        else { const ef = effectAt(s.policy, rl.pk, tset, null, false); arr[r] = (ef && !ef.cut && ef.law) ? 1 : 0; }
      }
      tagActive.set(tag, arr);
    }
    const totalW = new Float64Array(R), relToSense = new Int32Array(s.count); relToSense.fill(-1); let anyW = 0;
    for (let id = 0; id < s.count; id++) {
      const sid = sn ? sn.pubToId.get(s.idToPub[id]) : undefined; if (sid === undefined || sn.hop[sid] < 1 || sn.weight[sid] <= 0) continue;
      relToSense[id] = sid; const w = sn.weight[sid], tgs = s.idToTags[id]; anyW += w;
      for (let r = 0; r < R; r++) for (let j = 0; j < tgs.length; j++) { const tl = tagActive.get(tgs[j]); if (tl && tl[r]) { totalW[r] += w; break; } }
    }
    for (let r = 0; r < R; r++) if (totalW[r] <= 0) totalW[r] = anyW;
    return { epoch: s.policyEpoch, count: s.count, atKey: atSegs.join(SEP), realmList, tagActive, totalW, relToSense };
  }
  async function lookView(k, p) {
    const o = obj(p), s = await ensureIndex(k), sn = L().Sense && typeof L().Sense.ensureFlow === "function" ? await L().Sense.ensureFlow(k) : null;
    const atSegs = o.at ? toSegs(o.at) : [], atKey = atSegs.join(SEP);
    if (!s._lookCache || s._lookCache.epoch !== s.policyEpoch || s._lookCache.count !== s.count || s._lookCache.atKey !== atKey) s._lookCache = await buildLookCache(k, s, sn, atSegs);
    const { realmList, tagActive, totalW, relToSense } = s._lookCache, R = realmList.length;
    const pubs = [...new Set((Array.isArray(o.pubs) ? o.pubs : (o.pub ? [o.pub] : [])).map(lc).filter((x) => PUB_RE.test(x)))].slice(0, 500);
    const people = Object.create(null);
    const vs = (!s.bulkMode && k.trust && typeof k.trust._ensureVouchStore === "function") ? await k.trust._ensureVouchStore() : null;
    for (let pi = 0; pi < pubs.length; pi++) {
      const pub = pubs[pi], id = s.pubToId.get(pub), tags = id !== undefined ? s.idToTags[id] : [], denied = !!(k.trust && k.trust._deniedFilter && k.trust._deniedFilter(pub)), cap = id !== undefined ? s.idToCap[id] : null;
      const effTags = new Set(denied ? tags.filter((t) => k.trust && k.trust.isSystemTag(t)) : [...tags, "p:" + pub]);
      const mine = Object.create(null), theirs = Object.create(null), trusted = Object.create(null), fitCounts = Object.create(null);
      for (let r = 0; r < R; r++) {
        const rl = realmList[r], ks = rl.path.join("/");
        if (rl.group) {
          let open = 0, sample = null;
          for (const gp of rl.group) { const ef = effectAt(s.policy, gp.join(SEP), effTags, cap, denied); const ls = ef && !ef.cut ? lawSummary(ef.law) : null; if (ls) { open++; if (!sample) sample = ls; } }
          mine[ks] = { open, of: rl.group.length, law: sample };
          continue;
        }
        const gov = resolveAtTree(s.policy, rl.pk), ef = effectAt(s.policy, rl.pk, effTags, cap, denied), ls = ef && !ef.cut ? lawSummary(ef.law) : null;
        let whyKind = "none", whyTag = null;
        if (ls && ef.law) { whyTag = isThread(ef.law.tag) ? "p:" + pub : ef.law.tag; whyKind = (ef.exception || isThread(ef.law.tag)) ? "exception" : isEvery(ef.law.tag) ? "everyone" : (id !== undefined && s.idToVia[id] >= 0 ? "intro" : "circle"); }
        else if (ef && ef.exception) { whyKind = "exception"; whyTag = "p:" + pub; } else if (gov && gov.res && gov.res.cut) whyKind = "cut";
        mine[ks] = { law: ls, why: { kind: whyKind, tag: whyTag, from: gov && gov.at ? gov.at.split(SEP) : [] } };
      }
      const theirPol = k.port && typeof k.port.policyOf === "function" ? k.port.policyOf(pub) : null;
      if (theirPol && Array.isArray(theirPol.paths) && L().indexPathEntries && L().resolveAt) {
        const theirIdx = L().indexPathEntries(theirPol.paths);
        for (let r = 0; r < R; r++) {
          const rl = realmList[r]; if (rl.group) continue;
          const res = L().resolveAt(theirIdx, rl.pk), ls = res && !res.cut ? lawSummary(res.collapsed) : null;
          if (ls) theirs[rl.path.join("/")] = ls;
        }
      }
      const wSum = new Float64Array(R), cnt = new Int32Array(R), nearByR = Array.from({ length: R }, () => []);
      const pushVoucher = (u, vTags) => {
        const sid = relToSense[u]; if (sid < 0) return;
        const w = sn.weight[sid], uTags = s.idToTags[u], uPub = s.idToPub[u], uName = s.idToName[u];
        for (const t of (vTags || uTags)) fitCounts[t] = (fitCounts[t] || 0) + 1;
        for (let r = 0; r < R; r++) {
          let deals = false; for (let j = 0; j < uTags.length; j++) { const tl = tagActive.get(uTags[j]); if (tl && tl[r]) { deals = true; break; } }
          if (!deals) continue;
          wSum[r] += w; cnt[r]++;
          const nb = nearByR[r];
          if (nb.length < 5) nb.push({ pub: uPub, name: uName, w });
          else { let mi = 0; for (let m = 1; m < 5; m++) if (nb[m].w < nb[mi].w) mi = m; if (w > nb[mi].w) nb[mi] = { pub: uPub, name: uName, w }; }
        }
      };
      const liveV = vs && vs.byTarget.get(pub);
      if (liveV && liveV.size) { for (const [uPub, vTags] of liveV) { const uid = s.pubToId.get(uPub); if (uid !== undefined) pushVoucher(uid, vTags); } }
      else { const ins = id !== undefined ? s.vouchIn.get(id) : null; if (ins && ins.length) for (let i = 0; i < ins.length; i++) pushVoucher(ins[i], null); }
      for (let r = 0; r < R; r++) {
        const ks = realmList[r].path.join("/"), pct = totalW[r] > 0 ? Math.min(100, (wSum[r] / totalW[r]) * 100) : 0;
        nearByR[r].sort((a, b) => b.w - a.w);
        trusted[ks] = { pct: Math.round(pct * 10) / 10, count: cnt[r], near: nearByR[r] };
      }
      const chain = sn && L().Sense.buildPath ? L().Sense.buildPath(sn, sn.pubToId.get(pub)) : [];
      const fitKeys = Object.keys(fitCounts).sort((a, b) => fitCounts[b] - fitCounts[a] || (a < b ? -1 : 1));
      const fit = fitKeys.length ? { tag: fitKeys[0], label: tagLabel(fitKeys[0]), reason: "vouched", count: fitCounts[fitKeys[0]] } : (tags.length ? { tag: tags[0], label: tagLabel(tags[0]), reason: "current", count: 1 } : null);
      people[pub] = { pub, name: id !== undefined ? s.idToName[id] : pub.slice(0, 8), tags: tags.slice(), mine, theirs, trusted, chain, fit };
    }
    return { realms: realmList.map(({ path, label, group }) => ({ path, label, ...(group ? { group } : {}) })), people };
  }

  /** Single undoable call for ConSense, WorldTalk, games, ops & mi: set stance at realm(s) or circle membership. */
  async function setRelation(k, p) {
    const o = obj(p);
    const s = await ensureIndex(k);
    const changes = [];
    const whoPub = o.who ? lc(typeof o.who === "string" ? o.who : (o.who.pub || o.who.key)) : "";
    const whoTid = o.who && typeof o.who === "object" ? String(o.who.tid || o.who.traceid || "") : "";
    const circle = o.circle ? String(o.circle).trim() : "";
    if (!whoPub && !circle) throw new Error("relation.set requires who or circle");
    if (whoPub && !PUB_RE.test(whoPub)) throw new Error("relation.set invalid pub");

    // 1. Optional circle membership edits for `who`
    if (whoPub && (Array.isArray(o.tags) || o.add || o.remove)) {
      const id = s.pubToId.get(whoPub);
      const cur = id !== undefined ? s.idToTags[id].filter((t) => !k.trust.isRuled(t)) : [];
      let next = Array.isArray(o.tags) ? o.tags.map(String).filter(Boolean) : cur.slice();
      if (o.add) next = [...new Set([...next, ...[].concat(o.add).map(String).filter(Boolean)])];
      if (o.remove) { const rm = new Set([].concat(o.remove).map(String)); next = next.filter((t) => !rm.has(t)); }
      changes.push({ pub: whoPub, tid: (id !== undefined ? s.idToTid[id] : "") || whoTid, tags: next });
    }

    // 1b. Optional multi-realm real-law write (`realms: { [path]: {mode, freq?, xfer?, body?, audit?, voice?, later?} | null }`, optional `saveAsCircle`)
    if (o.realms && typeof o.realms === "object") {
      const saveTag = o.saveAsCircle ? String(o.saveAsCircle).trim() : "";
      const targetTag = saveTag || (whoPub ? "p:" + whoPub : circle);
      const isPerson = !saveTag && !!whoPub;
      for (const [rk, spec] of Object.entries(o.realms)) {
        const segs = toSegs(rk); if (!segs.length) continue;
        const patch = (!spec || spec.mode === null || spec.mode === "" || spec.mode === "none" || spec.mode === "X")
          ? { mode: isPerson ? "X" : null }
          : { mode: String(spec.mode).toUpperCase(), freq: spec.freq != null ? Number(spec.freq) : 3600, xfer: spec.body || spec.xfer || "D", audit: spec.voice || spec.audit || "O", ...(spec.later > 0 ? { later: Number(spec.later) } : {}) };
        changes.push({ path: segs, tag: targetTag, keep: true, ...(isPerson ? { only: true } : {}), patch });
      }
      if (saveTag && whoPub) {
        const id = s.pubToId.get(whoPub), cur = id !== undefined ? s.idToTags[id].filter((t) => !k.trust.isRuled(t)) : [];
        changes.push({ pub: whoPub, tid: (id !== undefined ? s.idToTid[id] : "") || whoTid, tags: [...new Set([...cur, saveTag])] });
      }
    }

    // 2. Realm stance edit (circle law or per-person exception)
    if (o.at !== undefined && (o.mode !== undefined || o.patch !== undefined || o.clear || o.inherit)) {
      const paths = normAtList(o.at);
      const tag = whoPub ? "p:" + whoPub : circle;
      const isPerson = !!whoPub;
      let patch;
      if (o.clear || o.inherit || o.mode === "inherit" || o.patch === null) {
        patch = null;
      } else if (o.patch && typeof o.patch === "object") {
        patch = o.patch;
      } else if (o.mode === null || o.mode === "" || o.mode === "none" || o.mode === "X") {
        patch = { mode: isPerson ? "X" : null };
      } else {
        patch = {
          mode: String(o.mode).toUpperCase(),
          freq: o.freq != null ? Number(o.freq) : 3600,
          xfer: o.body || o.xfer || "D",
          audit: o.voice || o.audit || "O",
        };
        if (o.later != null && Number(o.later) > 0) patch.later = Number(o.later);
      }
      for (const path of paths) {
        changes.push({ path, tag, keep: true, ...(isPerson ? { only: true } : {}), patch });
      }
    }

    if (o.dry) {
      const stView = await stanceView(k, { who: o.who, circle: o.circle, at: o.at, changes });
      return { changes, preview: stView.wouldChange, stance: stView };
    }
    const r = changes.length ? await apply(k, { changes }) : { batch: null };
    return { batch: r.batch, changed: changes.length };
  }

  // ---- mount --------------------------------------------------------------------------------
  function mount(k) {
    const s = st(k);
    let dayT = 0; const soon = (f) => { clearTimeout(dayT); dayT = unrefT(setTimeout(() => f(k).catch(() => {}), 800)); };
    s.rulesReady = loadRules(k).catch(() => {});
    if (k.db && k.db.watch) s.unwatch.push(k.db.watch(ruleDir(k), (path, pub) => { if (pub === k.id.pubHex) soon(loadRules); }));
    if (k.on) k.on("bond", (e) => { if (e && e.t === "state") soon(readDays); });
    if (k.db && k.db.watch) {
      // Incremental watcher on contact/ for single-peer tag, policy, and vouch updates (never full rebuild!)
      s.unwatch.push(k.db.watch(["contact"], async (path, pub, rec) => {
        if (s.bulkMode) return;
        const segs = String(path || "").split(SEP);
        if (segs[0] !== "contact") return;
        // 1. Policy doc update: contact/<me>/tag
        if (segs.length === 4 && segs[2] === k.id.pubHex && segs[3] === "tag" && pub === k.id.pubHex) {
          if (s.warm) { const doc = await k.trust.readPolicyDoc().catch(() => ({})); s.policy = buildPolicyTree(doc); s.policyEpoch = k.trust.stanceEpoch; s._lookCache = null; }
          if (k.emit) k.emit("relation", { t: "policy" });
          return;
        }
        // 2. Single contact relation update: contact/<me>/to/<tid>/<peerPub>
        if (segs.length === 6 && segs[2] === k.id.pubHex && segs[3] === (L().TO_SEG || "to") && pub === k.id.pubHex) {
          const peerPub = lc(segs[5]);
          const tags = await k.trust.tagsOf(peerPub).catch(() => []);
          const info = await k.trust.peerInfo(peerPub).catch(() => null);
          const peerInfo = Object.assign({}, info, { ts: rec && rec.ts });
          if (s.warm) { patchPersonInIndex(s, peerPub, (info && info.traceid) || segs[4], tags, peerInfo); s._lookCache = null; }
          if (k.emit) k.emit("relation", { t: "peer", pub: peerPub, tid: (info && info.traceid) || segs[4], tags, info: peerInfo });
          return;
        }
        // 3. Peer vouch doc update: contact/<tid>/<pub>/vouch
        if (segs.length === 4 && segs[3] === "vouch" && lc(pub) === lc(segs[2]) && lc(pub) !== k.id.pubHex) {
          const doc = rec && rec.hash ? await k.blobs.getJSON(rec.hash).catch(() => null) : null;
          k.trust.updateVouch(pub, doc);
          if (s.warm) { patchVouchInIndex(s, pub, doc && doc.people ? Object.keys(doc.people) : []); s._lookCache = null; }
          if (k.emit) k.emit("relation", { t: "vouch", pub: lc(pub), tid: segs[1], doc });
        }
      }));
    }
    if (k.on) {
      k.on("identity", () => { for (const f of s.unwatch) try { f(); } catch {} S.delete(k); });
      k.on("bond", (e) => {
        if (!s.warm || s.bulkMode) return;
        if (e && (e.t === "state" || e.t === "echo") && e.pub) {
          k.trust.tagsOf(e.pub).then(async (tags) => {
            const info = await k.trust.peerInfo(e.pub).catch(() => null);
            patchPersonInIndex(s, e.pub, (info && info.traceid) || "", tags, info);
          }).catch(() => {});
        }
        if (k.emit) k.emit("relation", { t: "bond" });
      });
      k.on("key", () => { if (k.emit) k.emit("relation", { t: "key" }); });
    }

    k.svc("relation", {
      map: (p) => mapView(k, p),
      table: (p) => tableView(k, p),
      preview: (p) => preview(k, p),
      apply: (p) => apply(k, p),
      undo: (p) => undo(k, p),
      redo: (p) => redo(k, p),
      history: () => historyView(k),
      person: (p) => personView(k, p),
      find: (p) => findView(k, p),
      health: () => healthView(k),
      circle: (p) => circleAct(k, p),
      stance: (p) => stanceView(k, p),
      look: (p) => lookView(k, p),
      places: (p) => placesView(k, p),
      auto: (p) => autoView(k, p),
      presets: () => presetsSummary(),
      set: (p) => setRelation(k, p),
      export: (p) => exportMembers(k, p),
      import: (p) => importMembers(k, p),
      open: (p) => { if (!L().Relate) throw new Error("no screen here"); return L().Relate.open(k, p); },
      pick: (p) => { if (!L().Relate) throw new Error("no screen here"); return L().Relate.pick(k, p); },
    }, {
      _hint: "network read model, semantic-zoom map, policy table, foreign-policy stance, exact previews, persistent multi-step undo/redo, circles at scale, import/export, search, and health facts",
      map: { hint: "semantic-zoom network view {lens: circle|intro|vouch|bond|key|beyond, focus?, q?, limit?}; beyond = people not met, by how many of mine know them", sig: "<json>", readOnly: true },
      table: { hint: "tag × realm policy table {at:[segs], tags?}", sig: "<json>", readOnly: true },
      preview: { hint: "exact dry-run diff before signing {changes}", sig: "<json>", readOnly: true },
      apply: { hint: "sign a batch of policy/tag/exception/grant changes {changes} -> {batch}", sig: "<json>" },
      undo: { hint: "sign one step back for an applied batch (or latest if omitted) {batch?}", sig: "<json>" },
      redo: { hint: "re-apply the most recently undone batch {batch?}", sig: "<json>" },
      history: { hint: "persistent multi-step undo/redo stacks", sig: "", readOnly: true },
      person: { hint: "one person's tags, intro chain, vouchers, grants, reach, and why {pub}", sig: "<json>", readOnly: true },
      find: { hint: "search & filter across all contacts {q?, where?, limit?, after?}", sig: "<json>", readOnly: true },
      circle: { hint: "one circle: add, remove, rename, drop, mergeInto/merge, bulk move, contains/rule (nested), share, dry? {tag, ...}", sig: "<json>" },
      stance: { hint: "foreign-policy read model for one person or circle in realm(s), with optional what-if {who|circle, at?, changes?}", sig: "<json>", readOnly: true },
      look: { hint: "places-of-life read model for up to 500 pubs {pubs, at?}: real laws, their readable laws, sense-weighted trusted %, short chain, fitting circle", sig: "<json>", readOnly: true },
      places: { hint: "places of life under a path, as each divides itself; my own data is one group '~' {at?, limit?}", sig: "<json>", readOnly: true },
      auto: { hint: "a circle filled by people I name: {circle} reads, {circle, arbiters:[pub], n, fromTag?, maxSteps?, dry?} tries or signs, {circle, drop:true} ends it -> {rule, in, almost, tags}", sig: "<json>" },
      presets: { hint: "numeric open/read/write/intro counts per starter preset (empty beginning)", sig: "", readOnly: true },
      set: { hint: "set foreign-policy stance, multi-realm real laws, saveAsCircle, or per-person exception with optional dry preview & undo {who|circle, at?, realms?, saveAsCircle?, mode?, freq?, body?, voice?, later?, tags?, add?, remove?, clear?, dry?}", sig: "<json>" },
      export: { hint: "export member list for a circle or all contacts {tag?, format?:'json'|'csv'}", sig: "<json>", readOnly: true },
      import: { hint: "import member list into a circle (JSON or CSV) {tag, members|csv, mode?:'add'|'replace', dry?}", sig: "<json>" },
      open: { hint: "the system's own relation panel; nothing changes until the person signs {who?: {tid,pub}|[..], circle?, at?: path|[paths], title?} -> {changed, batch}", sig: "<json>" },
      pick: { hint: "choose people in the system's own list {title?, many?, circle?, at?} -> [{tid,pub,name}] or null", sig: "<json>" },
      health: { hint: "factual network observations with counts and changes", sig: "", readOnly: true },
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Relation: {
      mount, loadBulk, ensureIndex, buildPolicyTree, evalPolicyFor,
      patchPersonInIndex, patchPolicyInIndex, patchVouchInIndex,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/relation.js", __lt_core_relation);
})();
