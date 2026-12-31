// core/pkg.js — Hub packages. A node on /hub is a unit; installing it brings its closure
// (core/node.js): the body, its .icon, and what this version's signed meta.need lists. Children
// are their own units — a level, a map, a program inside a map — shown under the parent, fetched
// when read or when someone asks to keep them. Getting a package asks Port through the
// device-local need queue, so a 50 GB closure survives reloads and resumes by itself; progress
// is counted from signed sizes, not guessed. How often I open each program is device-local
// (never signed): it orders my Library.
(function __lt_core_pkg(){
  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const ICON = () => (window.LT.PKG_ICON || ".icon");
  const USAGE = ["pkg", "usage"];
  const KEPT = ["pkg", "kept"];
  const HISTORY = ["pkg", "history"];
  const HIST_MAX = 24;
  const WIFI = ["pkg", "wifi"];
  const WIFI_MIN = 50 * 1024 * 1024;
  const ICON_MAX = 256 * 1024;
  const PAYLOAD = (window.LT && LT.PKG_PAYLOAD) || ".pkg";
  const hubPath = () => toSegs((window.LT && LT.DEFAULTS && LT.DEFAULTS.hubPath) || ["hub", "hub"]);
  const shellPath = () => toSegs((window.LT && LT.DEFAULTS && LT.DEFAULTS.shellPath) || ["hub", "engine", "shell"]);
  const samePath = (a, b) => toSegs(a).join("\n") === toSegs(b).join("\n");
  const isShellPath = (p) => samePath(p, shellPath());
  const isSysPath = (p) => {
    const segs = toSegs(p);
    const sys = (window.LT && LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"];
    return segs.length >= sys.length && sys.every((s, i) => segs[i] === s);
  };
  const SKIP_TREE_DOT = new Set([".talk", ".rate", ".ask", ".round", ".settle"]);
  const N = () => window.LT.Node;
  const nodeOf = (k, p) => N().nodeOf(k, p);
  const hubNames = (k, p) => N().hubNames(k, p);

  function mimeOf(meta, bytes) {
    const m = String(obj(meta).mime || "");
    if (m.startsWith("image/")) return m;
    const head = String.fromCharCode(...bytes.subarray(0, 8));
    if (head.startsWith("\x89PNG")) return "image/png";
    if (head.startsWith("RIFF")) return "image/webp";
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
    if (head.includes("<svg") || head.includes("<?xml")) return "image/svg+xml";
    return "";
  }
  function dataUrl(mime, bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return "data:" + mime + ";base64," + btoa(bin);
  }
  async function icon(k, path) {
    const p = [...toSegs(path), ICON()];
    const best = await k.trust.best(p).catch(() => null);
    if (!best || !best.hash) return null;
    const bytes = await k.blobs.get(best.hash);
    if (!bytes) { if (k.port) k.port.need(p).catch(() => null); return null; }
    if (bytes.length > ICON_MAX) return null;
    const meta = best.meta ? await k.blobs.getJSON(best.meta).catch(() => null) : null;
    const mime = mimeOf(meta, bytes);
    return mime ? dataUrl(mime, bytes) : null;
  }
  async function isApp(k, path) {
    const n = await nodeOf(k, path);
    return !!(n && n.app);
  }
  async function children(k, path) {
    const segs = toSegs(path);
    const out = [];
    for (const n of await hubNames(k, segs)) {
      const p = [...segs, n];
      if (await isApp(k, p)) out.push(p);
    }
    return out;
  }
  function fromLabel(kind, ref) {
    const knd = String(kind || "");
    const r = String(ref || "");
    if (knd === "rtc" || knd === "station") return "peer";
    if (knd === "ipfs" || /^ipfs:/i.test(r)) return "ipfs";
    if (knd === "http") return "http";
    return "";
  }
  async function sourceOf(k, hash) {
    let row = k.port && k.port.carrySource ? k.port.carrySource(hash) : null;
    if (!row && k.local) row = await k.local.get(["pkg", "from", hash]).catch(() => null);
    return fromLabel(row && row.kind, row && row.ref);
  }
  function linkKind() {
    const c = typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
    if (!c) return "";
    return String(c.type || "").toLowerCase();
  }
  async function wifiPref(k) {
    const w = obj(await k.local.get(WIFI).catch(() => null));
    return { on: w.on !== false, min: Number(w.min) > 0 ? Number(w.min) : WIFI_MIN };
  }
  function wifiOk(size, pref) {
    if (!pref.on || size <= pref.min) return true;
    const t = linkKind();
    if (!t) return true;
    return t === "wifi" || t === "ethernet" || t === "wimax";
  }
  /** What getting this node brings. tree:true is someone asking to keep everything under it. */
  async function entriesOf(k, base, tree) {
    if (tree) return [{ path: base, tree: true }, { path: [...base, ICON()], tree: false }];
    const meta = k.db && k.db.meta ? await k.db.meta(base).catch(() => null) : null;
    return N().closureOf(base, meta);
  }
  async function filesOf(k, path, tree) {
    const base = toSegs(path);
    const entries = await entriesOf(k, base, tree);
    const files = new Map();
    for (const e of entries) {
      const key = e.path.join("\n");
      files.set(key, true);
      if (!e.tree) continue;
      await k.ledger.each(key, (c) => {
        if (!c.path.startsWith(key + "\n")) return;
        const rel = c.path.slice(key.length + 1).split("\n");
        if (rel.some((s) => SKIP_TREE_DOT.has(s))) return;
        files.set(c.path, true);
      });
    }
    const out = [];
    for (const key of files.keys()) {
      const segs = key.split("\n");
      const best = await k.trust.best(segs).catch(() => null);
      if (!best || !best.hash) continue;
      const meta = best.meta ? await k.blobs.getJSON(best.meta).catch(() => null) : null;
      if (meta && meta.kind === "dir") continue;
      out.push({ segs, hash: best.hash, size: Number(obj(meta).size) || 0 });
    }
    return { entries, files: out };
  }
  async function keptOf(k, base) {
    const row = obj(await k.local.get(KEPT).catch(() => null))[base.join("\n")];
    return row && typeof row === "object" ? row : (row ? { at: Number(row) || 0 } : null);
  }
  /** Every file of the closure: its winning hash and signed size, and how much of it is here. */
  async function progress(k, path, opts) {
    const base = toSegs(path);
    const spec = obj(opts);
    const tree = spec.tree != null ? !!spec.tree : !!(await keptOf(k, base) || {}).tree;
    const { entries, files: list } = await filesOf(k, base, tree);
    let total = 0, have = 0, done = 0;
    const items = [];
    const froms = new Set();
    for (const f of list) {
      total += f.size;
      const held = await k.blobs.has(f.hash);
      let got = 0;
      if (held) { got = f.size; done++; }
      else {
        const p = await k.blobs.progress(f.hash).catch(() => null);
        if (p && p.total) got = Math.floor(f.size * (p.have.length / p.total));
      }
      have += got;
      const from = await sourceOf(k, f.hash);
      if (from) froms.add(from);
      items.push({ path: f.segs, hash: f.hash, size: f.size, have: got, from });
    }
    const needs = k.port && k.port._needs ? [...k.port._needs.keys()] : [];
    const active = needs.some((x) => N().closureCovers(entries, x));
    const from = froms.size === 1 ? [...froms][0] : (froms.size ? [...froms] : "");
    return {
      path: base, tree, entries: entries.map((e) => ({ path: e.path, tree: e.tree })),
      files: list.length, done, total, have, complete: list.length > 0 && done === list.length, active, items, from,
    };
  }
  async function markKept(k, path, tree) {
    const key = toSegs(path).join("\n");
    const kept = obj(await k.local.get(KEPT).catch(() => null));
    kept[key] = { at: Date.now(), tree: tree || undefined };
    await k.local.set(KEPT, kept).catch(() => null);
  }
  async function get(k, path, opts) {
    const base = toSegs(path);
    const spec = obj(opts);
    if (!k.port) throw new Error("Port is off");
    const tree = !!spec.tree;
    const was = await keptOf(k, base);
    if (was && was.tree && !tree) {
      await k.port.clearNeed(base).catch(() => null);
      const keep = new Set((await filesOf(k, base, false)).files.map((f) => f.hash));
      for (const f of (await filesOf(k, base, true)).files) if (!keep.has(f.hash)) await k.blobs.del(f.hash).catch(() => null);
    }
    const cur = await progress(k, base, { tree });
    const pref = await wifiPref(k);
    const force = spec.wifi === false || spec.wifiOnly === false;
    await markKept(k, base, tree);
    if (!force && !cur.complete && !wifiOk(cur.total, pref)) {
      return Object.assign(cur, { blocked: "wifi" });
    }
    for (const e of cur.entries) await k.port.need(e.path, e.tree ? { subtree: true } : {});
    return progress(k, base, { tree });
  }
  async function pause(k, path) {
    const base = toSegs(path);
    const cur = await progress(k, base);
    if (k.port) for (const e of cur.entries) await k.port.clearNeed(e.path).catch(() => null);
    return progress(k, base);
  }
  async function cancel(k, path) {
    const base = toSegs(path);
    await pause(k, base);
    const tree = !!(await keptOf(k, base) || {}).tree;
    for (const f of (await filesOf(k, base, tree)).files) {
      if (!(await k.blobs.has(f.hash))) await k.blobs.clearPartial(f.hash).catch(() => null);
    }
    return progress(k, base);
  }
  async function remove(k, path) {
    const base = toSegs(path);
    await pause(k, base);
    const tree = !!(await keptOf(k, base) || {}).tree;
    for (const f of (await filesOf(k, base, tree)).files) await k.blobs.del(f.hash).catch(() => null);
    const kept = obj(await k.local.get(KEPT).catch(() => null));
    delete kept[base.join("\n")];
    await k.local.set(KEPT, kept).catch(() => null);
    return progress(k, base);
  }
  async function storage(k) {
    const paths = new Map();
    for (const e of (k.config && k.config.install) || []) {
      if (e && Array.isArray(e.path) && e.path.length) paths.set(e.path.join("\n"), e.path);
    }
    const kept = obj(await k.local.get(KEPT).catch(() => null));
    for (const key of Object.keys(kept)) paths.set(key, key.split("\n").filter(Boolean));
    const items = [];
    for (const segs of paths.values()) items.push(await progress(k, segs));
    const pref = await wifiPref(k);
    return { items, wifiOnly: pref.on, wifiMin: pref.min, link: linkKind(), capacity: k.port && k.port.capacity ? k.port.capacity() : null };
  }
  async function setWifi(k, o) {
    const cur = await wifiPref(k);
    const spec = obj(o);
    const next = {
      on: spec.on != null ? !!spec.on : cur.on,
      min: Number(spec.min) > 0 ? Number(spec.min) : cur.min,
    };
    await k.local.set(WIFI, next);
    return next;
  }
  async function usage(k) { return obj(await k.local.get(USAGE).catch(() => null)); }
  async function history(k) { return obj(await k.local.get(HISTORY).catch(() => null)); }
  async function noteRun(k, path, verdictIn) {
    const segs = toSegs(path);
    const key = segs.join("/");
    const nKey = segs.join("\n");
    const u = await usage(k);
    const row = obj(u[key]);
    u[key] = { n: (Number(row.n) || 0) + 1, last: nowMs(k) };
    await k.local.set(USAGE, u).catch(() => null);
    // Record which version actually ran here (track/active lens applied), so the version view can show
    // "what I have run" — device-local, never signed. A builtin version is flagged as such.
    if (!k.db) return;
    let v = verdictIn || null;
    if (!v || !v.hash) {
      const vw = k.db.view ? await k.db.view(segs).catch(() => null) : null;
      v = (vw && vw.verdict) || (k.db.verdict ? await k.db.verdict(segs).catch(() => null) : null);
    }
    if (!v || !v.hash) return;
    const meta = obj(v.meta ? await k.blobs.getJSON(v.meta).catch(() => null) : null);
    const h = await history(k);
    const list = Array.isArray(h[key]) ? h[key] : [];
    const ver = String(meta.version || "").slice(0, 40);
    const stamp = nowMs(k);
    const at = list.findIndex((x) => x && x.hash === v.hash);
    const builtinAbi = Number(meta.builtin) || 0;
    if (at >= 0) { list[at] = { hash: v.hash, version: ver, builtin: builtinAbi || undefined, n: (Number(list[at].n) || 0) + 1, last: stamp }; }
    else list.unshift({ hash: v.hash, version: ver, builtin: builtinAbi || undefined, n: 1, last: stamp });
    h[key] = list.slice(0, HIST_MAX);
    await k.local.set(HISTORY, h).catch(() => null);
    // Pin first observed runnable version into active map (non-sys, non-shell /hub nodes)
    if (segs[0] === "hub" && segs.length >= 2 && !isSysPath(segs) && !isShellPath(segs)) {
      const act = await activeMap(k);
      const cur = act[nKey];
      if (!cur || !cur.hash) {
        const snap = await captureActiveSnapshot(k, segs, v, meta);
        act[nKey] = snap;
        await saveActive(k, act);
      }
    }
  }
  async function info(k, path) {
    const segs = toSegs(path);
    const best = await k.trust.best(segs).catch(() => null);
    if (!best || !best.hash) return null;
    const meta = obj(best.meta ? await k.blobs.getJSON(best.meta).catch(() => null) : null);
    const u = obj((await usage(k))[segs.join("/")]);
    return {
      path: segs, hash: best.hash,
      name: String(meta.name || segs[segs.length - 1]).slice(0, 80),
      description: String(meta.description || meta.desc || "").slice(0, 400),
      version: String(meta.version || "").slice(0, 40),
      icon: await icon(k, segs),
      children: await children(k, segs),
      usage: { n: Number(u.n) || 0, last: Number(u.last) || 0 },
    };
  }

  // ---- version tally (single source of truth for versions() and rising()) -------------------
  // Popularity (mainstream / rising) counts ONLY non-builtin claims. A builtin (ABI-shipped) copy
  // is tracked per-claim in builtinPubs, so if someone independently signs the exact same hash
  // without meta.builtin, their vote counts separately alongside the builtin badge.
  const RISE_MS = 40 * 86400000;
  async function tallyClaims(k, segs, since, me) {
    const claims = await k.ledger.at(segs).catch(() => []);
    const latest = new Map();
    for (const c of claims) {
      const cur = latest.get(c.pub);
      if (!cur || c.ts > cur.ts) latest.set(c.pub, c);
    }
    const metaCache = new Map();
    const readMeta = async (mh) => {
      if (!mh) return {};
      if (!metaCache.has(mh)) metaCache.set(mh, obj(await k.blobs.getJSON(mh).catch(() => null)));
      return metaCache.get(mh);
    };
    const byHash = new Map();
    for (const c of latest.values()) {
      if (!c.hash) continue;
      const meta = await readMeta(c.meta);
      const isBuiltin = (Number(meta.builtin) || 0) > 0;
      const abi = Number(meta.builtin) || 0;
      const ts = Number(c.ts) || 0;
      let v = byHash.get(c.hash);
      if (!v) {
        v = {
          hash: c.hash, meta: c.meta || "", signedMeta: "",
          version: "", notes: "", name: "", kind: "", base: "",
          pubs: [], builtinPubs: [], builtin: 0,
          recent: 0, ts: 0, signedTs: 0, first: Infinity, author: "", anyFirst: Infinity,
          mine: false, myBuiltin: false,
        };
        byHash.set(c.hash, v);
      }
      const mine = String(c.pub || "").toLowerCase() === me;
      v.ts = Math.max(v.ts, ts);
      v.anyFirst = Math.min(v.anyFirst, ts);
      if (isBuiltin) {
        v.builtinPubs.push(c.pub);
        v.builtin = Math.max(v.builtin, abi);
        if (mine) v.myBuiltin = true;
        if (!v.meta && c.meta) v.meta = c.meta;
        if (!v.version && meta.version) v.version = String(meta.version).slice(0, 40);
        if (!v.notes && meta.notes) v.notes = String(meta.notes).slice(0, 600);
        if (!v.name && meta.name) v.name = String(meta.name).slice(0, 80);
        if (!v.kind && meta.kind) v.kind = String(meta.kind);
      } else {
        v.pubs.push(c.pub);
        if (mine) v.mine = true;
        if (ts >= since) v.recent++;
        if (ts >= v.signedTs) {
          v.signedTs = ts;
          if (c.meta) v.signedMeta = c.meta;
          if (meta.version) v.version = String(meta.version).slice(0, 40);
          if (meta.notes) v.notes = String(meta.notes).slice(0, 600);
          if (meta.name) v.name = String(meta.name).slice(0, 80);
          if (meta.kind) v.kind = String(meta.kind);
          if (meta.base) v.base = String(meta.base);
        }
        if (ts < v.first) { v.first = ts; v.author = c.pub; }
      }
    }
    for (const v of byHash.values()) {
      v.meta = v.signedMeta || v.meta;
      v.votes = v.pubs.length;
      v.builtinCount = v.builtinPubs.length;
      v.first = v.first === Infinity ? (v.anyFirst === Infinity ? 0 : v.anyFirst) : v.first;
    }
    return { byHash, readMeta };
  }
  async function versions(k, path) {
    const segs = toSegs(path);
    const me = String(k.id.pubHex || "").toLowerCase();
    const since = Date.now() - RISE_MS;
    const { byHash } = await tallyClaims(k, segs, since, me);
    const rawHist = (await history(k))[segs.join("/")];
    const histList = Array.isArray(rawHist) ? rawHist.filter((x) => x && x.hash) : [];
    const histByHash = new Map(histList.map((x) => [x.hash, x]));
    const best = await k.trust.best(segs).catch(() => null);
    const win = (best && best.hash) || "";
    const curV = k.db && k.db.verdict ? await k.db.verdict(segs).catch(() => null) : null;
    const runsHere = (curV && curV.hash) || win;
    const rows = [...byHash.values()].map((v) => ({
      hash: v.hash, version: v.version,
      builtin: v.builtin || undefined, builtinCount: v.builtinCount,
      votes: v.votes, recent: v.recent,
      ts: v.signedTs || v.ts, first: v.first, author: v.author,
      notes: v.notes.slice(0, 400), pubs: v.pubs.slice(),
      mine: v.mine, myBuiltin: v.myBuiltin,
      ran: histByHash.get(v.hash) ? { n: Number(histByHash.get(v.hash).n) || 0, last: Number(histByHash.get(v.hash).last) || 0 } : null,
      win: v.hash === win, runsHere: v.hash === runsHere,
      meta: v.meta,
    }));
    let settleInfo = null;
    if (!isSysPath(segs) && window.LT && LT.About && typeof LT.About.standing === "function") {
      const st = await LT.About.standing(k, { path: segs }).catch(() => null);
      if (st && st.settle) settleInfo = st;
    }
    if (settleInfo) {
      const settledMap = new Map(settleInfo.versions.map((v) => [v.hash, !!v.settled]));
      for (const r of rows) r.settled = !!settledMap.get(r.hash);
    }
    const pick = rows.filter((r) => r.votes > 0).sort((a, b) => b.votes - a.votes || b.ts - a.ts);
    const main = (settleInfo ? pick.filter((r) => r.settled) : pick)[0] || null;
    const risingSet = new Set(
      pick.filter((r) => r.recent > 0 && (!main || r.hash !== main.hash))
        .sort((a, b) => b.recent - a.recent || b.votes - a.votes || b.ts - a.ts)
        .slice(0, 12).map((r) => r.hash),
    );
    for (const r of rows) {
      r.main = !!(main && r.hash === main.hash);
      r.isRising = risingSet.has(r.hash);
    }
    const rising = rows.filter((r) => r.isRising).sort((a, b) => b.recent - a.recent || b.votes - a.votes || b.ts - a.ts);
    const builtin = rows.filter((r) => r.builtinCount > 0).sort((a, b) => b.ts - a.ts);
    rows.sort((a, b) => b.votes - a.votes || (a.builtinCount ? 1 : 0) - (b.builtinCount ? 1 : 0) || b.ts - a.ts);
    const ran = histList.slice().sort((a, b) => (Number(b.last) || 0) - (Number(a.last) || 0));
    const res = {
      path: segs, win, runsHere,
      main: main ? { hash: main.hash, version: main.version, votes: main.votes, recent: main.recent } : null,
      rising,
      builtin: builtin.map((r) => ({ hash: r.hash, version: r.version, abi: r.builtin, votes: r.votes, builtinCount: r.builtinCount, myBuiltin: r.myBuiltin, mine: r.mine })),
      mine: rows.filter((r) => r.mine),
      ran,
      localOnly: ran.filter((x) => !byHash.has(x.hash)),
      versions: rows,
    };
    if (settleInfo) res.settle = settleInfo.settle;
    return res;
  }

  // ---- try a version: this identity runs a chosen version or follows one signer ----------
  // Consensus is untouched: the choice is device-local and only changes what runs here.
  // { hash } pins one version of the program; { pub } follows that signer's latest, payload too.
  const TRACK = ["pkg", "track"];
  const ACTIVE = ["pkg", "active"];
  const UP_POLICY = ["pkg", "updatePolicy"];
  const BAD = ["pkg", "bad"];
  const SKIP = ["pkg", "skip"];
  const unref = (t) => { if (t && typeof t.unref === "function") t.unref(); return t; };
  const SENSITIVE_META_CAPS = new Set(["camera", "geo", "mic", "key", "bond", "outer", "hw", "clip", "ties", "write", "net", "civic"]);
  const DEFAULT_UP_CFG = {
    settleMs: 3 * 60 * 1000,       // coalesce bursts for 3 min of quiet
    maxCoalesceMs: 15 * 60 * 1000, // cap coalescing at 15 min
    idleSwapMs: 5 * 60 * 1000,     // idle & hidden 5 min before overnight swap
    maxVetoMs: 30 * 60 * 1000,     // app may veto unsaved work up to 30 min, not forever
    crashWindowMs: 15 * 1000,      // repeated crashes within 15 s of boot trigger rollback
    crashLimit: 2,
    checkMs: 30 * 60 * 1000,       // gentle background check (event-driven is primary)
  };
  const S = new WeakMap();
  function state(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        track: null, loading: null, rising: null,
        active: null, activeLoading: null,
        upPolicy: null, upPolicyLoading: null,
        bad: null, badLoading: null,
        skip: null, skipLoading: null,
        clock: () => Date.now(),
        cfg: Object.assign({}, DEFAULT_UP_CFG),
        recs: new Map(),      // pathKey ("\n") -> update record
        seenVers: new Map(),  // pathKey ("\n") -> Map<hash, { base, ts, version }>
        crashes: new Map(),   // pathKey|hash -> { count, firstAt }
        notifiedBad: new Set(),
        mockRun: new Map(),   // pathKey ("\n") -> { hidden, lastActive, vetoFn }
        checkT: 0,
        debounce: new Map(),
      };
      S.set(k, s);
    }
    return s;
  }
  const nowMs = (k) => state(k).clock();
  async function trackMap(k) {
    const s = state(k);
    if (s.track) return s.track;
    if (!s.loading) s.loading = k.local.get(TRACK).catch(() => null).then((v) => { s.track = obj(v); return s.track; });
    return s.loading;
  }
  async function activeMap(k) {
    const s = state(k);
    if (s.active) return s.active;
    if (!s.activeLoading) s.activeLoading = k.local.get(ACTIVE).catch(() => null).then((v) => { s.active = obj(v); return s.active; });
    return s.activeLoading;
  }
  async function saveActive(k, map) {
    state(k).active = map;
    await k.local.set(ACTIVE, map).catch(() => null);
  }
  async function badMap(k) {
    const s = state(k);
    if (s.bad) return s.bad;
    if (!s.badLoading) s.badLoading = k.local.get(BAD).catch(() => null).then((v) => { s.bad = obj(v); return s.bad; });
    return s.badLoading;
  }
  async function saveBad(k, map) {
    state(k).bad = map;
    await k.local.set(BAD, map).catch(() => null);
  }
  async function skipMap(k) {
    const s = state(k);
    if (s.skip) return s.skip;
    if (!s.skipLoading) s.skipLoading = k.local.get(SKIP).catch(() => null).then((v) => { s.skip = obj(v); return s.skip; });
    return s.skipLoading;
  }
  async function saveSkip(k, map) {
    state(k).skip = map;
    await k.local.set(SKIP, map).catch(() => null);
  }
  async function policyStore(k) {
    const s = state(k);
    if (s.upPolicy) return s.upPolicy;
    if (!s.upPolicyLoading) {
      s.upPolicyLoading = k.local.get(UP_POLICY).catch(() => null).then((v) => {
        const o = obj(v);
        s.upPolicy = {
          default: ["auto", "ask", "off"].includes(o.default) ? o.default : "auto",
          byPath: obj(o.byPath),
        };
        return s.upPolicy;
      });
    }
    return s.upPolicyLoading;
  }
  function trackHit(map, segs) {
    const key = segs.join("\n");
    let best = "";
    for (const root of Object.keys(map)) {
      if ((key === root || key.startsWith(root + "\n")) && root.length > best.length) best = root;
    }
    return best ? { root: best, spec: obj(map[best]) } : null;
  }
  async function claimForHash(k, segs, hash) {
    const claims = await k.ledger.at(segs).catch(() => []);
    const c = claims.filter((x) => x && x.hash === hash).sort((a, b) => b.ts - a.ts)[0];
    if (c) return { hash: c.hash, meta: c.meta, votes: 1, pub: c.pub, ts: c.ts };
    return null;
  }
  async function lensTrack(k, segs, v) {
    const s = state(k);
    const map = s.track || await trackMap(k);
    if (Object.keys(map).length) {
      const hit = trackHit(map, segs);
      if (hit) {
        const claims = await k.ledger.at(segs).catch(() => []);
        const live = (c) => c && c.hash;
        if (hit.spec.hash && segs.join("\n") === hit.root) {
          const c = claims.filter((x) => live(x) && x.hash === hit.spec.hash).sort((a, b) => b.ts - a.ts)[0];
          if (c) return { hash: c.hash, meta: c.meta, votes: 1, pub: c.pub, ts: c.ts, tracked: "hash" };
          if (await k.blobs.has(hit.spec.hash)) {
            return { hash: hit.spec.hash, meta: hit.spec.meta || "", votes: 1, pub: "", ts: hit.spec.at || 0, tracked: "hash" };
          }
        }
        const pub = String(hit.spec.pub || "").toLowerCase();
        if (pub) {
          const c = claims.filter((x) => String(x.pub).toLowerCase() === pub).sort((a, b) => b.ts - a.ts)[0];
          if (live(c)) return { hash: c.hash, meta: c.meta, votes: 1, pub: c.pub, ts: c.ts, tracked: "pub" };
        }
        return v;
      }
    }
    // Atomic active-version lens for managed /hub apps & content: keeps the committed complete
    // version (and its closure files) running until a newer version is settled, complete, safe, and swapped.
    if (segs.length >= 2 && segs[0] === "hub" && !isSysPath(segs) && !isShellPath(segs)) {
      const act = s.active || await activeMap(k);
      const key = segs.join("\n");
      const direct = act[key];
      if (direct && direct.hash && (!v || v.hash !== direct.hash)) {
        if (await k.blobs.has(direct.hash)) {
          const c = await claimForHash(k, segs, direct.hash);
          if (c) return Object.assign(c, { active: true });
          return { hash: direct.hash, meta: direct.meta || "", votes: 1, pub: "", ts: direct.at || 0, active: true };
        }
      }
      // Also serve the committed hash for closure members of an active app so a running v1 never mixes with v2 files
      for (const [rootKey, entry] of Object.entries(act)) {
        if (!entry || !entry.files || rootKey === key) continue;
        const fh = entry.files[key];
        if (fh && (!v || v.hash !== fh) && (await k.blobs.has(fh))) {
          const c = await claimForHash(k, segs, fh);
          if (c) return Object.assign(c, { active: true });
        }
      }
    }
    return v;
  }
  async function confirmFor(by, text) {
    if (!by || samePath(by, hubPath())) return true;
    const who = "/" + toSegs(by).join("/");
    return !!(window.LT.ui && LT.ui.confirm && await LT.ui.confirm(who + "\n\n" + text));
  }
  async function track(k, o) {
    const spec = obj(o);
    const base = toSegs(spec.path);
    const map = await trackMap(k);
    if (!base.length) return Object.keys(map).map((key) => Object.assign({ path: key.split("\n") }, obj(map[key])));
    const key = base.join("\n");
    if (spec.hash === undefined && spec.pub === undefined && !spec.off) return map[key] ? Object.assign({ path: base }, map[key]) : null;
    if (base[0] !== "hub") throw new Error("only /hub programs can be tried");
    if (spec.off) {
      delete map[key];
    } else {
      const hash = spec.hash ? String(spec.hash).toLowerCase() : "";
      const pub = spec.pub ? String(spec.pub).toLowerCase() : "";
      if (hash && !/^[0-9a-f]{64}$/.test(hash)) throw new Error("bad hash");
      if (pub && !/^[0-9a-f]{64}$/.test(pub)) throw new Error("bad pub");
      if (!hash && !pub) throw new Error("track needs hash or pub");
      const matched = (await k.ledger.at(base)).find((c) => c.hash && ((hash && c.hash === hash) || (!hash && String(c.pub).toLowerCase() === pub)));
      if (!matched) throw new Error("nobody signed that version here");
      const what = hash ? "run version " + hash.slice(0, 12) + "…" : "follow " + pub.slice(0, 12) + "…'s latest";
      if (!(await confirmFor(spec.by, "wants this identity to " + what + " of /" + base.join("/") + ". Others are not affected."))) throw new Error("cancelled");
      map[key] = { hash: hash || undefined, meta: (hash && matched.meta) || undefined, pub: pub || undefined, at: Date.now() };
      if (!map[key].hash) delete map[key].hash;
      if (!map[key].meta) delete map[key].meta;
      if (!map[key].pub) delete map[key].pub;
    }
    state(k).track = map;
    state(k).rising = null;
    await k.local.set(TRACK, map);
    if (k.port) for (const e of (await progress(k, base)).entries) k.port.need(e.path, e.tree ? { subtree: true } : {}).catch(() => null);
    return map[key] ? Object.assign({ path: base }, map[key]) : { path: base, off: true };
  }

  // ---- rising: versions people backed lately that are not the main one yet ------------------
  const RISING_MS = 120000;
  async function rising(k, o) {
    const spec = obj(o);
    const days = Math.max(1, Math.min(365, Number(spec.days) || 40));
    const limit = Math.max(1, Math.min(200, Number(spec.limit) || 60));
    const under = toSegs(spec.under || "hub");
    const s = state(k);
    const memo = under.join("\n") + "|" + days;
    if (!spec.fresh && s.rising && s.rising.memo === memo && Date.now() - s.rising.at < RISING_MS) return s.rising.out(limit);
    const since = Date.now() - days * 86400000;
    const map = await trackMap(k);
    const me = String(k.id.pubHex || "").toLowerCase();
    const queue = [under];
    const rows = [];
    let walked = 0;
    while (queue.length && walked < 4000) {
      const segs = queue.shift();
      walked++;
      for (const n of await k.ledger.childrenOf(segs).catch(() => [])) {
        if (!n || n.startsWith(".")) continue;
        queue.push([...segs, n]);
      }
      if (segs.length < 2) continue;
      const { byHash, readMeta } = await tallyClaims(k, segs, since, me);
      if (![...byHash.values()].some((v) => v.recent > 0)) continue;
      const best = await k.trust.best(segs).catch(() => null);
      const main = best && best.hash ? byHash.get(best.hash) || { hash: best.hash, votes: 0, builtinCount: 0, pubs: [], meta: best.meta, version: "", name: "", kind: "" } : null;
      const mainMeta = main && main.meta ? await readMeta(main.meta) : {};
      if (mainMeta.kind === "dir") continue;
      let mainReal = main && main.votes > 0 ? main : null;
      if (!isSysPath(segs) && window.LT && LT.About && typeof LT.About.standing === "function") {
        const st = await LT.About.standing(k, { path: segs }).catch(() => null);
        if (st && st.settle) {
          const settledSet = new Set(st.versions.filter((x) => x.settled).map((x) => x.hash));
          if (!mainReal || !settledSet.has(mainReal.hash)) {
            mainReal = [...byHash.values()].filter((v) => v.votes > 0 && settledSet.has(v.hash)).sort((a, b) => b.votes - a.votes || b.ts - a.ts)[0] || null;
          }
        }
      }
      for (const v of byHash.values()) {
        if (!v.recent || (mainReal && v.hash === mainReal.hash)) continue;
        if (v.kind === "dir") continue;
        const tr = map[segs.join("\n")];
        rows.push({
          path: segs,
          name: String(v.name || mainMeta.name || segs[segs.length - 1]).slice(0, 80),
          kind: String(v.kind || mainMeta.kind || ""),
          main: mainReal ? { hash: mainReal.hash, votes: mainReal.votes, version: String(mainReal.version || mainMeta.version || "").slice(0, 40) } : null,
          hash: v.hash, meta: v.meta || "", votes: v.votes, recent: v.recent, author: v.author, ts: v.signedTs || v.ts, first: v.first,
          version: v.version,
          notes: v.notes,
          base: v.base,
          builtin: v.builtin || undefined,
          pubs: v.pubs.slice(0, 12),
          mine: v.mine,
          trying: !!(tr && (tr.hash === v.hash || (tr.pub && String(tr.pub).toLowerCase() === String(v.author).toLowerCase()))),
        });
      }
    }
    rows.sort((a, b) => b.votes - a.votes || b.recent - a.recent || b.ts - a.ts);
    const pioneers = new Map();
    for (const r of rows) {
      const p = pioneers.get(r.author) || { pub: r.author, versions: 0, backers: 0 };
      p.versions++;
      p.backers += Math.max(0, r.votes - 1);
      pioneers.set(r.author, p);
    }
    const lead = [...pioneers.values()].sort((a, b) => b.backers - a.backers || b.versions - a.versions).slice(0, 12);
    const out = (n) => ({ days, rows: rows.slice(0, n), more: Math.max(0, rows.length - n), pioneers: lead });
    s.rising = { memo, at: Date.now(), out };
    return out(limit);
  }

  // ---- publish: a program from my private workspace, signed onto /hub in the standard shape -
  const SRC_MAX = 4 * 1024 * 1024;
  const SLUG = /^[a-z0-9][a-z0-9._-]{0,62}$/i;
  async function readOwn(k, path) {
    const segs = toSegs(path);
    const home = k.trust.activityHome();
    if (segs.slice(0, home.length).join("\n") !== home.join("\n")) throw new Error("publish reads only from your workspace /" + home.join("/"));
    const v = await k.db.view(segs);
    if (!v || v.bytes === undefined) throw new Error("/" + segs.join("/") + " is not here yet");
    return { segs, bytes: v.bytes, meta: v.verdict && v.verdict.meta ? obj(await k.blobs.getJSON(v.verdict.meta).catch(() => null)) : {} };
  }
  async function publish(k, o) {
    const spec = obj(o);
    const U = window.LT.U;
    const path = toSegs(spec.path);
    if (path[0] !== "hub" || path.length < 2) throw new Error("publish needs a /hub path");
    if (!path.slice(1).every((x) => SLUG.test(x))) throw new Error("path segments: letters, digits, . _ -");
    if (isShellPath(path)) throw new Error("the shell is not published this way");
    if (isSysPath(path)) throw new Error("system code keeps its own way");
    let src = typeof spec.source === "string" ? spec.source : null;
    if (src == null && spec.from) src = U.text((await readOwn(k, spec.from)).bytes);
    if (src == null || !src.trim()) throw new Error("publish needs source or from");
    if (src.length > SRC_MAX) throw new Error("source is over 4 MB");
    try { new Function("kernel", "container", "LT", "target", src); } catch (e) { throw new Error("source does not parse: " + (e.message || e)); }
    const name = String(spec.name || path[path.length - 1]).trim().slice(0, 80);
    const version = String(spec.version || "").trim().slice(0, 40);
    if (!version) throw new Error("publish needs a version");
    const before = await k.trust.best(path).catch(() => null);
    const meta = {
      kind: "app", name,
      description: String(spec.description || "").trim().slice(0, 400),
      version,
      notes: String(spec.notes || "").trim().slice(0, 600) || undefined,
      shelf: Array.isArray(spec.shelf) ? spec.shelf.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 4) : undefined,
      base: before && before.hash ? before.hash : undefined,
      mime: "text/javascript",
      need: undefined,
    };
    const need = new Set(N().needOf({ need: spec.need }));
    const files = [];
    if (spec.icon) {
      const ic = await readOwn(k, spec.icon);
      if (ic.bytes.length > ICON_MAX) throw new Error("icon is over 256 KB");
      const mime = mimeOf(ic.meta, ic.bytes);
      if (!mime) throw new Error("icon must be png, jpeg, webp or svg");
      files.push({ to: [...path, ICON()], bytes: ic.bytes, meta: { mime } });
    }
    if (spec.payload) {
      const root = toSegs(spec.payload);
      await readOwn(k, root).catch(() => null);
      const home = k.trust.activityHome();
      if (root.slice(0, home.length).join("\n") !== home.join("\n")) throw new Error("payload must be in your workspace");
      const prefix = root.join("\n");
      const seen = new Set();
      await k.ledger.each(prefix, (c) => { if (c.path.startsWith(prefix + "\n")) seen.add(c.path); });
      for (const key of seen) {
        const from = key.split("\n");
        const got = await k.db.view(from).catch(() => null);
        if (!got || got.bytes === undefined) continue;
        const m = got.verdict && got.verdict.meta ? obj(await k.blobs.getJSON(got.verdict.meta).catch(() => null)) : {};
        if (m.kind === "dir") continue;
        files.push({ to: [...path, PAYLOAD, ...from.slice(root.length)], bytes: got.bytes, meta: { mime: m.mime || undefined } });
      }
      need.add(PAYLOAD + "/**");
    }
    for (const rel of need) if (!N().resolveNeed(path, rel)) throw new Error("need leaves /hub: " + rel);
    if (need.size) meta.need = [...need].slice(0, N().NEED_MAX);
    for (const key of Object.keys(meta)) if (meta[key] === undefined) delete meta[key];
    const fromText = spec.from ? " from /" + toSegs(spec.from).join("/") : "";
    const summary = "wants to publish " + name + " " + version + fromText + " at /" + path.join("/") + (files.length ? " with " + files.length + " file(s)" : "") + ". Friends who sync /hub will see it. It becomes the main version only if people back it.";
    if (!(await confirmFor(spec.by, summary))) throw new Error("cancelled");
    const out = await k.db.write(path, U.utf8(src), meta);
    for (const f of files) {
      const m = obj(f.meta);
      if (!m.mime) delete m.mime;
      await k.db.write(f.to, f.bytes, Object.keys(m).length ? m : null);
    }
    state(k).rising = null;
    if (k.pushClaim) k.pushClaim(path).catch(() => {});
    const res = { path, hash: out && out.hash, version, files: files.length, base: meta.base || null };
    if (spec.propose && k._svc && k._svc.has("about") && out && out.hash) {
      res.proposal = await k.call("about.propose", {
        path,
        hash: out.hash,
        text: spec.notes || spec.description || ("Version " + version),
      });
    }
    return res;
  }

  // ---- automatic updates for programs and content -------------------------------------------
  // Event-driven on new /hub claims + gentle background check; uses Port's Sched classes & carry
  // lanes directly (no second downloader). Never touches /hub/sys or shell (core ABI is separate).
  async function shaHex(bytes) {
    const U = window.LT && window.LT.U;
    return U.hex(await U.sha256(bytes));
  }

  async function captureActiveSnapshot(k, segs, verdict, meta) {
    const files = {};
    const rootKey = segs.join("\n");
    if (verdict && verdict.hash) files[rootKey] = verdict.hash;
    const entries = N().closureOf(segs, meta || {});
    for (const e of entries) {
      const ek = e.path.join("\n");
      if (ek === rootKey) continue;
      if (!e.tree) {
        const b = await k.trust.best(e.path).catch(() => null);
        if (b && b.hash) files[ek] = b.hash;
      } else {
        await k.ledger.each(ek, async (c) => {
          if (!c || !c.hash || !c.path) return;
          if (c.path !== ek && !c.path.startsWith(ek + "\n")) return;
          const rel = c.path.slice(ek.length + 1).split("\n");
          if (rel.some((seg) => SKIP_TREE_DOT.has(seg))) return;
          const b = await k.trust.best(c.path.split("\n")).catch(() => null);
          if (b && b.hash) files[c.path] = b.hash;
        });
      }
    }
    return {
      hash: (verdict && verdict.hash) || "",
      meta: (verdict && verdict.meta) || "",
      version: String((meta && meta.version) || "").slice(0, 40),
      at: nowMs(k),
      files,
      prevGood: null,
    };
  }

  function reachSubsumed(oldRoots, newRoots) {
    if (!Array.isArray(oldRoots) || oldRoots.includes("*")) return true;
    if (!Array.isArray(newRoots) || newRoots.includes("*")) return false;
    return newRoots.every((nr) => {
      const ns = toSegs(nr);
      return oldRoots.some((or) => {
        if (or === nr) return true;
        if (or === "@workspace" || nr === "@workspace") return or === nr;
        const os = toSegs(or);
        return os.length <= ns.length && os.every((seg, i) => seg === ns[i]);
      });
    });
  }

  /** Detect whether toMeta asks for more power than fromMeta (loosened limits, new provides, new sensitive caps). */
  function checkMorePower(fromMeta, toMeta) {
    const fm = obj(fromMeta);
    const tm = obj(toMeta);
    const reasons = [];
    const normLim = window.LT && LT.Gate && LT.Gate.normLimits
      ? LT.Gate.normLimits
      : (raw) => ({ zero: raw === "none" || !!(raw && raw.zero), deny: new Set(Array.isArray(raw && raw.deny) ? raw.deny : []), reach: raw && raw.reach || null });
    const fLim = normLim(fm.limits);
    const tLim = normLim(tm.limits);

    if (fLim.zero && !tLim.zero) reasons.push("limits:zero-removed");
    for (const c of fLim.deny) {
      if (!tLim.deny.has(c)) reasons.push("limits:" + c);
    }
    if (fLim.reach) {
      for (const mode of ["read", "write"]) {
        if (Array.isArray(fLim.reach[mode]) && !fLim.reach[mode].includes("*")) {
          if (!tLim.reach || !reachSubsumed(fLim.reach[mode], tLim.reach[mode])) reasons.push("reach:" + mode);
        }
      }
    }

    const normProv = window.LT && LT.Parts && LT.Parts.normProvides ? LT.Parts.normProvides : () => [];
    const fProvs = new Set(normProv(fm).map((p) => p.role + "@" + p.v));
    for (const p of normProv(tm)) {
      const pk = p.role + "@" + p.v;
      if (!fProvs.has(pk)) reasons.push("provides:" + pk);
    }

    const collectSens = (m) => {
      const set = new Set();
      for (const key of ["caps", "ask", "uses", "permissions"]) {
        const list = Array.isArray(m[key]) ? m[key] : [];
        for (const item of list) {
          const c = String(item || "").trim().toLowerCase();
          if (SENSITIVE_META_CAPS.has(c)) set.add(c);
        }
      }
      if (m.background === true) set.add("background");
      if (m.autostart === true) set.add("autostart");
      return set;
    };
    const fSens = collectSens(fm);
    for (const c of collectSens(tm)) if (!fSens.has(c)) reasons.push("cap:" + c);

    const actionIds = (m) => {
      const list = Array.isArray(m.chatAction) ? m.chatAction : (m.chatAction && typeof m.chatAction === "object" ? [m.chatAction] : []);
      return new Set(list.map((a) => String((a && a.id) || "").trim()).filter(Boolean));
    };
    const fActs = actionIds(fm);
    for (const id of actionIds(tm)) if (!fActs.has(id)) reasons.push("chatAction:" + id);

    return reasons.length ? reasons : false;
  }

  async function closureFilesFor(k, segs, targetVerdict, targetMeta) {
    const entries = N().closureOf(segs, targetMeta || {});
    const rootKey = segs.join("\n");
    const paths = new Map();
    for (const e of entries) {
      const ek = e.path.join("\n");
      paths.set(ek, e.path.slice());
      if (!e.tree) continue;
      await k.ledger.each(ek, (c) => {
        if (!c || !c.hash || !c.path) return;
        if (c.path !== ek && !c.path.startsWith(ek + "\n")) return;
        const rel = c.path.slice(ek.length + 1).split("\n");
        if (rel.some((seg) => SKIP_TREE_DOT.has(seg))) return;
        paths.set(c.path, c.path.split("\n"));
      });
    }
    const files = [];
    for (const [ek, fSegs] of paths.entries()) {
      let best = ek === rootKey ? targetVerdict : await k.trust.best(fSegs).catch(() => null);
      if (!best || !best.hash) continue;
      const meta = ek === rootKey
        ? obj(targetMeta)
        : obj(best.meta ? await k.blobs.getJSON(best.meta).catch(() => null) : null);
      if (meta.kind === "dir") continue;
      let size = Number(meta.size) || 0;
      const held = await k.blobs.has(best.hash);
      if (!size && held) {
        const b = await k.blobs.get(best.hash).catch(() => null);
        if (b) size = b.length;
      }
      files.push({ segs: fSegs, key: ek, hash: best.hash, size, meta, held });
    }
    return { entries, files };
  }

  async function measureClosure(k, files) {
    let bytes = 0, got = 0, complete = files.length > 0;
    const sources = { peer: 0, ipfs: 0, http: 0, local: 0 };
    const missing = [];
    for (const f of files) {
      bytes += f.size;
      if (f.held) {
        got += f.size;
        const src = await sourceOf(k, f.hash);
        if (src && Object.prototype.hasOwnProperty.call(sources, src)) sources[src]++;
        else sources.local++;
      } else {
        complete = false;
        missing.push(f);
        const p = await k.blobs.progress(f.hash).catch(() => null);
        if (p && p.total) got += Math.floor(f.size * (p.have.length / p.total));
        // Inspect advertised sources for pending files (carry entries + known peers)
        const carry = Array.isArray(f.meta && f.meta.carry) ? f.meta.carry : [];
        const seenKind = new Set();
        for (const ce of carry) {
          const lb = fromLabel(ce && ce.kind, ce && ce.ref);
          if (lb && !seenKind.has(lb) && Object.prototype.hasOwnProperty.call(sources, lb)) { sources[lb]++; seenKind.add(lb); }
        }
        if (k.port && k.port._hashPeers && k.port._hashPeers.get(f.hash) && k.port._hashPeers.get(f.hash).size && !seenKind.has("peer")) {
          sources.peer++;
        }
      }
    }
    return { bytes, got, complete, missing, sources };
  }

  async function verifyClosureHashes(k, files) {
    const bad = [];
    for (const f of files) {
      const bytes = await k.blobs.get(f.hash).catch(() => null);
      if (!bytes) { bad.push(f); continue; }
      const digest = await shaHex(bytes);
      if (digest !== f.hash) {
        await k.blobs.del(f.hash).catch(() => null);
        bad.push(f);
      }
    }
    return bad;
  }

  function noteSeenVersion(k, pathKey, hash, meta) {
    if (!pathKey || !hash) return;
    const s = state(k);
    let m = s.seenVers.get(pathKey);
    if (!m) { m = new Map(); s.seenVers.set(pathKey, m); }
    const prev = m.get(hash) || {};
    const mo = obj(meta);
    m.set(hash, {
      base: String(mo.base || prev.base || ""),
      version: String(mo.version || prev.version || ""),
      ts: prev.ts || nowMs(k),
    });
    if (m.size > 256) m.delete(m.keys().next().value);
  }

  function countBehind(k, pathKey, byHash, fromHash, toHash) {
    if (!toHash || fromHash === toHash) return 0;
    const seen = state(k).seenVers.get(pathKey);
    const getInfo = (h) => {
      const a = byHash.get(h);
      const b = seen && seen.get(h);
      if (!a && !b) return null;
      return {
        base: (a && a.base) || (b && b.base) || "",
        ts: (a && (a.signedTs || a.ts)) || (b && b.ts) || 0,
        kind: (a && a.kind) || "",
      };
    };
    // 1. Exact walk along signed meta.base lineage (across live & seen version history)
    let hops = 0;
    let cur = toHash;
    const vis = new Set();
    while (cur && cur !== fromHash && hops < 500 && !vis.has(cur)) {
      vis.add(cur);
      const row = getInfo(cur);
      if (!row || !row.base) { hops = 0; break; }
      cur = row.base;
      hops++;
    }
    if (cur === fromHash && hops > 0) return hops;
    // 2. Fallback: count distinct non-dir versions seen strictly after fromHash up to toHash
    const fromInfo = getInfo(fromHash);
    const toInfo = getInfo(toHash);
    const fromTs = fromInfo ? fromInfo.ts : 0;
    const toTs = toInfo ? toInfo.ts : Infinity;
    const all = new Set([...byHash.keys(), ...(seen ? seen.keys() : [])]);
    let n = 0;
    for (const h of all) {
      if (h === fromHash) continue;
      const info = getInfo(h);
      if (!info || info.kind === "dir") continue;
      if (info.ts > fromTs && info.ts <= toTs) n++;
    }
    return Math.max(1, n);
  }

  async function effectivePolicy(k, segs) {
    const ps = await policyStore(k);
    const key = segs.join("\n");
    return ps.byPath[key] || ps.default || "auto";
  }

  function getRunningInfo(k, segs) {
    const s = state(k);
    const key = segs.join("\n");
    const mock = s.mockRun.get(key);
    if (mock) return { running: true, hidden: !!mock.hidden, lastActive: Number(mock.lastActive) || 0, hashes: mock.hash ? [mock.hash] : [] };
    if (window.LT && LT.Sandbox && typeof LT.Sandbox.runningInfo === "function") {
      return LT.Sandbox.runningInfo(k, segs);
    }
    return { running: false, hidden: true, lastActive: 0, hashes: [] };
  }

  async function checkVeto(k, segs, info) {
    const s = state(k);
    const key = segs.join("\n");
    const mock = s.mockRun.get(key);
    if (mock && typeof mock.vetoFn === "function") {
      const r = await mock.vetoFn(info);
      if (r === true || r === false && r === false ? false : false) {}
      if (r === true || (r && typeof r === "object" && r.veto)) return { veto: true, reason: (r && r.reason) || "unsaved work" };
      return { veto: false };
    }
    if (window.LT && LT.Sandbox && typeof LT.Sandbox.checkUpdateVeto === "function") {
      return LT.Sandbox.checkUpdateVeto(k, segs, info);
    }
    return { veto: false };
  }

  function emitUpdate(k, ev) {
    if (k && typeof k.emit === "function") k.emit("pkg.update", ev);
  }

  function cancelCandidateNeeds(k, oldFiles) {
    if (!k.port || !Array.isArray(oldFiles)) return;
    for (const f of oldFiles) {
      if (f && f.hash && k.port._dropNeedHash) k.port._dropNeedHash(f.hash);
    }
  }

  async function queueDownload(k, missing, demandNow) {
    if (!k.port || !missing.length) return;
    if (demandNow) {
      for (const f of missing) {
        if (typeof k.port.demand === "function") k.port.demand(f.hash, f.segs);
        else if (typeof k.port.need === "function") await k.port.need(f.segs).catch(() => null);
      }
      return;
    }
    // Background download below user activity (uses existing Port needHashes + Sched without class-1 demand)
    if (typeof k.port._ensureNeeds === "function") await k.port._ensureNeeds().catch(() => null);
    for (const f of missing) {
      if (typeof k.port._registerNeedHash === "function") {
        k.port._registerNeedHash(f.hash, f.key, { bg: true });
      }
    }
    if (typeof k.port._kickNeedHolders === "function") k.port._kickNeedHolders();
    if (typeof k.port._planNeed === "function") k.port._planNeed().catch(() => null);
  }

  async function commitSwitch(k, segs, targetVerdict, targetMeta, files, prevActive, remountIfRunning) {
    const act = await activeMap(k);
    const key = segs.join("\n");
    const fileMap = {};
    for (const f of files) fileMap[f.key] = f.hash;
    const prevGood = prevActive && prevActive.hash
      ? { hash: prevActive.hash, meta: prevActive.meta || "", version: prevActive.version || "", files: prevActive.files || {} }
      : (act[key] && act[key].prevGood ? act[key].prevGood : null);
    act[key] = {
      hash: targetVerdict.hash,
      meta: targetVerdict.meta || "",
      version: String((targetMeta && targetMeta.version) || "").slice(0, 40),
      at: nowMs(k),
      files: fileMap,
      prevGood,
    };
    await saveActive(k, act);
    if (remountIfRunning && window.LT && LT.Sandbox && typeof LT.Sandbox.remountApp === "function") {
      await LT.Sandbox.remountApp(k, segs).catch(() => null);
    }
    return act[key];
  }

  async function managedPaths(k) {
    const map = new Map();
    const add = (p) => {
      const segs = toSegs(p);
      if (segs.length < 2 || segs[0] !== "hub" || isSysPath(segs) || isShellPath(segs)) return;
      map.set(segs.join("\n"), segs);
    };
    try {
      for (const r of (k.config && k.config.install) || []) if (r && r.path) add(r.path);
    } catch {}
    const kept = obj(await k.local.get(KEPT).catch(() => null));
    for (const key of Object.keys(kept)) add(key.split("\n"));
    const act = await activeMap(k);
    for (const key of Object.keys(act)) add(key.split("\n"));
    const tr = await trackMap(k);
    for (const key of Object.keys(tr)) add(key.split("\n"));
    return [...map.values()];
  }

  async function resolveCommunityTarget(k, segs, trSpec) {
    if (trSpec && trSpec.pub) {
      const pub = String(trSpec.pub).toLowerCase();
      const claims = await k.ledger.at(segs).catch(() => []);
      const c = claims.filter((x) => x && x.hash && String(x.pub || "").toLowerCase() === pub).sort((a, b) => b.ts - a.ts)[0];
      return c ? { hash: c.hash, meta: c.meta || "", votes: 1, pub: c.pub, ts: c.ts } : null;
    }
    const best = await k.trust.best(segs).catch(() => null);
    if (!best || !best.hash) return null;
    if (window.LT && LT.About && typeof LT.About.standing === "function") {
      const st = await LT.About.standing(k, { path: segs }).catch(() => null);
      if (st && st.settle && Array.isArray(st.versions)) {
        const settled = st.versions.filter((x) => x.settled).sort((a, b) => (b.trustHeads || b.heads || 0) - (a.trustHeads || a.heads || 0));
        if (settled.length && settled[0].hash !== best.hash) {
          const c = await claimForHash(k, segs, settled[0].hash);
          if (c) return c;
        }
      }
    }
    return best;
  }

  async function reconcilePath(k, pathIn, opts = {}) {
    const segs = toSegs(pathIn);
    const key = segs.join("\n");
    if (segs.length < 2 || segs[0] !== "hub" || isSysPath(segs) || isShellPath(segs)) return null;

    const s = state(k);
    const now = nowMs(k);
    const cfg = s.cfg;
    const pol = await effectivePolicy(k, segs);
    const tr = (await trackMap(k))[key] || null;
    const actAll = await activeMap(k);
    const act = actAll[key] || null;
    const badAll = await badMap(k);
    const badForPath = obj(badAll[key]);
    const skips = await skipMap(k);
    const me = String((k.id && k.id.pubHex) || "").toLowerCase();

    const target = await resolveCommunityTarget(k, segs, tr);
    const fromHash = (act && act.hash) || (tr && tr.hash) || (target && target.hash) || "";
    const fromMetaHash = (act && act.meta) || (fromHash === (target && target.hash) ? target.meta : "") || "";
    const fromMeta = fromMetaHash ? obj(await k.blobs.getJSON(fromMetaHash).catch(() => null)) : {};
    const fromVersion = (act && act.version) || String(fromMeta.version || "").slice(0, 40);

    let rec = s.recs.get(key);
    if (!rec) {
      rec = {
        path: segs, toHash: "", firstSeenAt: 0, lastClaimAt: 0, settleUntil: 0,
        readyAt: 0, vetoStartAt: 0, demanded: false, approvedHash: "", deferred: false,
        reloadOnReturn: false, state: "up-to-date", lastFiles: [],
      };
      s.recs.set(key, rec);
    }

    const baseOut = (stName, extra) => {
      const prevState = rec.state;
      rec.state = stName;
      const out = Object.assign({
        path: segs.slice(),
        from: { version: fromVersion, hash: fromHash },
        to: { version: fromVersion, hash: fromHash, votes: 0, notes: "" },
        behind: 0,
        bytes: 0,
        got: 0,
        state: stName,
        sources: { peer: 0, ipfs: 0, http: 0, local: 0 },
        needsAbi: null,
        morePower: false,
        policy: pol,
        running: getRunningInfo(k, segs).running,
        pinned: !!(tr && tr.hash),
        bad: null,
      }, extra || {});
      if (prevState !== stName || opts.emitProgress) {
        emitUpdate(k, Object.assign({ t: stName === "downloading" && prevState === "downloading" ? "progress" : stName }, out));
      }
      return out;
    };

    if (!target || !target.hash) return baseOut("up-to-date");
    const { byHash } = await tallyClaims(k, segs, now - RISE_MS, me);
    const toRow = byHash.get(target.hash) || {};
    const toMeta = target.meta ? obj(await k.blobs.getJSON(target.meta).catch(() => null)) : {};
    const toVersion = String(toMeta.version || toRow.version || "").slice(0, 40);
    const toNotes = String(toMeta.notes || toRow.notes || "").slice(0, 400);
    const toVotes = Number(toRow.votes != null ? toRow.votes : (target.votes || 0));
    noteSeenVersion(k, key, fromHash, fromMeta);
    noteSeenVersion(k, key, target.hash, toMeta);
    const behind = countBehind(k, key, byHash, fromHash, target.hash);
    const toObj = { version: toVersion, hash: target.hash, votes: toVotes, notes: toNotes };

    // 1. Pinned by hash in pkg.track -> strictly respected!
    if (tr && tr.hash && tr.hash !== target.hash) {
      return baseOut("pinned", { to: toObj, behind });
    }

    // 2. Already on target version
    if (fromHash === target.hash) {
      rec.toHash = target.hash;
      rec.firstSeenAt = 0; rec.settleUntil = 0; rec.readyAt = 0; rec.vetoStartAt = 0;
      rec.demanded = false; rec.deferred = false; rec.lastFiles = [];
      return baseOut("up-to-date", { to: toObj, behind: 0 });
    }

    // 3. Target hash previously crashed on this device -> remember as bad & refuse auto-switch!
    if (badForPath[target.hash] && !opts.forceNow) {
      return baseOut("rollback", {
        to: toObj, behind,
        bad: { hash: target.hash, reason: badForPath[target.hash].reason || "crashed" },
      });
    }

    // 4. Needs newer core ABI -> block until core has it!
    const curAbi = Number(window.LT && window.LT.BOOT_ABI) || 0;
    const reqAbi = Number(toMeta.minAbi || toMeta.abi || 0);
    if (reqAbi > 0 && curAbi > 0 && reqAbi > curAbi) {
      return baseOut("blocked-abi", { to: toObj, behind, needsAbi: reqAbi });
    }

    // 5. Safety: check if new version asks for more power than running version!
    const morePower = checkMorePower(fromMeta, toMeta);
    if (opts.forceNow) {
      rec.approvedHash = target.hash;
      rec.demanded = true;
      rec.deferred = false;
      if (skips[key] === target.hash) { delete skips[key]; await saveSkip(k, skips); }
    }

    // 6. User skipped this hash
    if (skips[key] === target.hash && !opts.forceNow) {
      return baseOut("skipped", { to: toObj, behind, morePower });
    }

    // 7. Policy is "off" (unless user explicitly forces now)
    if (pol === "off" && !opts.forceNow) {
      return baseOut("paused", { to: toObj, behind, morePower });
    }

    // 8. Target meta blob itself missing -> fetch meta first!
    if (target.meta && !(await k.blobs.has(target.meta))) {
      if (k.port && typeof k.port._registerNeedHash === "function") {
        k.port._registerNeedHash(target.meta, key, { meta: true });
        if (typeof k.port._kickNeedHolders === "function") k.port._kickNeedHolders();
        if (typeof k.port._planNeed === "function") k.port._planNeed().catch(() => null);
      }
      return baseOut("downloading", { to: toObj, behind, morePower });
    }

    // 9. Burst coalescing: when superseding claims arrive rapidly, wait for settle window unless user asks now
    if (rec.toHash !== target.hash) {
      if (rec.lastFiles && rec.lastFiles.length) cancelCandidateNeeds(k, rec.lastFiles);
      rec.toHash = target.hash;
      rec.lastClaimAt = now;
      if (!rec.firstSeenAt) rec.firstSeenAt = now;
      rec.settleUntil = Math.min(rec.firstSeenAt + cfg.maxCoalesceMs, now + cfg.settleMs);
      rec.readyAt = 0;
      rec.vetoStartAt = 0;
      rec.lastFiles = [];
    }
    if (!opts.forceNow && !rec.demanded && now < rec.settleUntil) {
      return baseOut("settling", { to: toObj, behind, morePower });
    }

    // 10. Compute full target closure (body + .icon + meta.need) and measure bytes/sources
    const { files } = await closureFilesFor(k, segs, target, toMeta);
    rec.lastFiles = files;
    const meas = await measureClosure(k, files);
    const common = { to: toObj, behind, bytes: meas.bytes, got: meas.got, sources: meas.sources, morePower };

    // 11. Download missing closure files via existing Port (background vs demand)
    if (!meas.complete) {
      if (pol === "ask" && !opts.forceNow && !rec.demanded) {
        return baseOut("needs-approval", common);
      }
      const demandNow = !!(opts.forceNow || rec.demanded);
      if (!demandNow) {
        const pref = await wifiPref(k);
        const metered = k.port && typeof k.port._meteredDown === "function" && k.port._meteredDown();
        if (metered || !wifiOk(meas.bytes, pref)) {
          return baseOut("paused", common);
        }
      }
      await queueDownload(k, meas.missing, demandNow);
      return baseOut("downloading", common);
    }

    // 12. Complete: verify SHA-256 hash of EVERY file in the closure before switching!
    const corrupt = await verifyClosureHashes(k, files);
    if (corrupt.length) {
      await queueDownload(k, corrupt, !!(opts.forceNow || rec.demanded));
      return baseOut("downloading", Object.assign({}, common, { got: Math.max(0, meas.got - corrupt.reduce((a, f) => a + f.size, 0)) }));
    }

    if (!rec.readyAt) rec.readyAt = now;

    // 13. Safety gate: never switch silently if morePower or policy === "ask" without explicit user approval!
    if ((morePower && rec.approvedHash !== target.hash) || (pol === "ask" && !opts.forceNow && rec.approvedHash !== target.hash)) {
      return baseOut("needs-approval", common);
    }

    if (rec.deferred && !opts.forceNow) {
      return baseOut("deferred", common);
    }

    // 14. Swap policy: never disturb a running visible app; swap when closed, idle+hidden overnight, or user clicks now!
    const runInfo = getRunningInfo(k, segs);
    if (!runInfo.running) {
      await commitSwitch(k, segs, target, toMeta, files, act, false);
      rec.firstSeenAt = 0; rec.settleUntil = 0; rec.demanded = false; rec.deferred = false; rec.lastFiles = [];
      return baseOut("applied", Object.assign({}, common, { from: { version: toVersion, hash: target.hash }, behind: 0 }));
    }

    if (opts.forceNow) {
      await commitSwitch(k, segs, target, toMeta, files, act, true);
      rec.firstSeenAt = 0; rec.settleUntil = 0; rec.demanded = false; rec.deferred = false; rec.lastFiles = [];
      return baseOut("applied", Object.assign({}, common, { from: { version: toVersion, hash: target.hash }, behind: 0 }));
    }

    // Overnight / idle+hidden swap
    if (runInfo.hidden && (now - runInfo.lastActive) >= cfg.idleSwapMs) {
      const veto = await checkVeto(k, segs, { from: { version: fromVersion, hash: fromHash }, to: toObj });
      if (veto.veto) {
        if (!rec.vetoStartAt) rec.vetoStartAt = now;
        if ((now - rec.vetoStartAt) < cfg.maxVetoMs) {
          emitUpdate(k, { t: "vetoed", path: segs.slice(), reason: veto.reason || "unsaved work", until: rec.vetoStartAt + cfg.maxVetoMs });
          return baseOut("ready", common);
        }
      }
      const restorable = !!(toMeta.restorable || fromMeta.restorable || toMeta.reloadOnIdle);
      if (restorable) {
        await commitSwitch(k, segs, target, toMeta, files, act, true);
        rec.firstSeenAt = 0; rec.settleUntil = 0; rec.demanded = false; rec.deferred = false; rec.lastFiles = [];
        return baseOut("applied", Object.assign({}, common, { from: { version: toVersion, hash: target.hash }, behind: 0 }));
      }
      // Non-restorable app: commit active so next open / return runs new version without disturbing live state!
      await commitSwitch(k, segs, target, toMeta, files, act, false);
      rec.reloadOnReturn = true;
      return baseOut("ready", common);
    }

    // Running & active/visible: stay staged in "ready" until closed or user chooses now!
    return baseOut("ready", common);
  }

  async function updates(k, p) {
    const o = obj(p);
    if (o.path) {
      const one = await reconcilePath(k, o.path, { emitProgress: false });
      return one ? [one] : [];
    }
    const list = await managedPaths(k);
    const out = [];
    for (const segs of list) {
      const r = await reconcilePath(k, segs, { emitProgress: false });
      if (r) out.push(r);
    }
    return out;
  }

  async function updateAction(k, p) {
    const o = obj(p);
    const segs = toSegs(o.path);
    if (segs.length < 2 || segs[0] !== "hub") throw new Error("pkg.update requires a /hub path");
    const key = segs.join("\n");
    const s = state(k);
    let rec = s.recs.get(key);
    if (!rec) {
      await reconcilePath(k, segs, {});
      rec = s.recs.get(key);
    }
    if (o.skip) {
      if (rec && rec.toHash) {
        const skips = await skipMap(k);
        skips[key] = rec.toHash;
        await saveSkip(k, skips);
        if (rec.lastFiles && rec.lastFiles.length) cancelCandidateNeeds(k, rec.lastFiles);
      }
      return reconcilePath(k, segs, {});
    }
    if (o.later || o.useOld) {
      if (rec) { rec.deferred = true; rec.demanded = false; }
      const r = await reconcilePath(k, segs, {});
      if (o.useOld && r) return Object.assign({}, r, { useOld: true, runHash: r.from.hash });
      return r;
    }
    if (o.now) {
      return reconcilePath(k, segs, { forceNow: true, emitProgress: true });
    }
    return reconcilePath(k, segs, {});
  }

  async function updatePolicy(k, p) {
    const o = obj(p);
    const ps = await policyStore(k);
    let mode = o.mode || o.policy || (o.auto ? "auto" : o.ask ? "ask" : o.off ? "off" : "");
    if (!mode && typeof p === "string" && ["auto", "ask", "off"].includes(p)) mode = p;
    if (o.path) {
      const segs = toSegs(o.path);
      const key = segs.join("\n");
      if (mode) {
        if (!["auto", "ask", "off"].includes(mode)) throw new Error("policy must be auto, ask, or off");
        ps.byPath[key] = mode;
        await k.local.set(UP_POLICY, ps).catch(() => null);
      } else if (o.clear || o.policy === null || o.mode === null) {
        delete ps.byPath[key];
        await k.local.set(UP_POLICY, ps).catch(() => null);
      }
      return { path: segs, policy: ps.byPath[key] || ps.default, override: ps.byPath[key] || null, default: ps.default };
    }
    if (mode) {
      if (!["auto", "ask", "off"].includes(mode)) throw new Error("policy must be auto, ask, or off");
      ps.default = mode;
      await k.local.set(UP_POLICY, ps).catch(() => null);
    }
    return { default: ps.default, byPath: Object.assign({}, ps.byPath) };
  }

  /** Launcher check when opening an app: is it outdated, can it run old immediately, or wait for new with progress? */
  async function launchCheck(k, p) {
    const segs = toSegs(obj(p).path || p);
    const rec = await reconcilePath(k, segs, {});
    if (!rec) return { outdated: false, path: segs, canRunOld: true };
    const outdated = rec.from.hash !== rec.to.hash && rec.state !== "up-to-date" && rec.state !== "applied" && rec.state !== "pinned" && rec.state !== "blocked-abi";
    const canRunOld = !!(rec.from.hash && (await k.blobs.has(rec.from.hash)));
    return Object.assign({}, rec, { outdated, canRunOld });
  }

  /** Record a boot failure or repeated early crash -> roll back to prevGood, remember bad hash, notify once. */
  async function noteCrash(k, pathIn, hashIn, reason, fatal) {
    const segs = toSegs(pathIn);
    const key = segs.join("\n");
    const hash = String(hashIn || "").toLowerCase();
    if (!hash || isSysPath(segs) || isShellPath(segs)) return { rolledBack: false };

    const s = state(k);
    const now = nowMs(k);
    const ck = key + "|" + hash;
    let cr = s.crashes.get(ck);
    if (!cr || (now - cr.firstAt) > s.cfg.crashWindowMs) cr = { count: 0, firstAt: now };
    cr.count++;
    s.crashes.set(ck, cr);

    if (!fatal && cr.count < s.cfg.crashLimit) return { rolledBack: false, count: cr.count };

    const syncNotified = s.notifiedBad.has(ck);
    s.notifiedBad.add(ck);
    const act = await activeMap(k);
    const cur = act[key];
    const prevGood = cur && cur.prevGood && cur.prevGood.hash && cur.prevGood.hash !== hash ? cur.prevGood : null;

    const bad = await badMap(k);
    if (!bad[key]) bad[key] = {};
    const alreadyNotified = syncNotified || !!(bad[key][hash] && bad[key][hash].notified);
    bad[key][hash] = {
      at: now,
      reason: String(reason || "crashed").slice(0, 160),
      version: (cur && cur.version) || "",
      notified: true,
    };
    await saveBad(k, bad);

    if (prevGood && (await k.blobs.has(prevGood.hash))) {
      act[key] = {
        hash: prevGood.hash,
        meta: prevGood.meta || "",
        version: prevGood.version || "",
        at: now,
        files: prevGood.files || {},
        prevGood: null,
      };
      await saveActive(k, act);
      const ev = {
        t: "rollback",
        path: segs.slice(),
        badHash: hash,
        toHash: prevGood.hash,
        toVersion: prevGood.version || "",
        reason: bad[key][hash].reason,
        notified: !alreadyNotified,
      };
      emitUpdate(k, ev);
      if (!alreadyNotified) {
        const msg = "/" + segs.join("/") + " failed to start (" + bad[key][hash].reason + "); returned to the last working version.";
        if (window.LT && LT.ui && typeof LT.ui.alert === "function") {
          LT.ui.alert(msg).catch(() => {});
        }
      }
      return { rolledBack: true, toHash: prevGood.hash, notified: !alreadyNotified };
    }
    return { rolledBack: false, markedBad: true, notified: !alreadyNotified };
  }

  async function onGuestClosed(k, pathIn) {
    const segs = toSegs(pathIn);
    const key = segs.join("\n");
    const rec = state(k).recs.get(key);
    if (rec && (rec.state === "ready" || rec.state === "downloading" || rec.reloadOnReturn)) {
      rec.reloadOnReturn = false;
      await reconcilePath(k, segs, {}).catch(() => null);
    }
  }

  function scheduleReconcile(k, segs) {
    const s = state(k);
    const key = segs.join("\n");
    if (s.debounce.has(key)) clearTimeout(s.debounce.get(key));
    s.debounce.set(key, unref(setTimeout(() => {
      s.debounce.delete(key);
      reconcilePath(k, segs, {}).catch(() => null);
    }, 150)));
  }

  async function tickUpdates(k) {
    const list = await managedPaths(k);
    const out = [];
    for (const segs of list) {
      const r = await reconcilePath(k, segs, {});
      if (r) out.push(r);
    }
    return out;
  }

  function mount(k) {
    if (k.db) k.db.track = (segs, v) => lensTrack(k, segs, v);
    trackMap(k).catch(() => null);
    activeMap(k).catch(() => null);
    policyStore(k).catch(() => null);
    badMap(k).catch(() => null);
    const s = state(k);
    if (k.db && typeof k.db.watch === "function") {
      k.db.watch(["hub"], (path, _pub, rec) => {
        const ps = String(path || "");
        if (!ps || ps === "hub" || ps.startsWith("hub\nsys\n") || ps === "hub\nsys") return;
        const segs = ps.split("\n").filter(Boolean);
        if (segs.length < 2) return;
        if (rec && rec.hash) {
          if (rec.meta) {
            k.blobs.getJSON(rec.meta).then((m) => noteSeenVersion(k, ps, rec.hash, m)).catch(() => noteSeenVersion(k, ps, rec.hash, null));
          } else {
            noteSeenVersion(k, ps, rec.hash, null);
          }
        }
        // Map any sub-path claim (e.g. .pkg/... or .icon) back to its managed root if known
        managedPaths(k).then((roots) => {
          for (const r of roots) {
            const rk = r.join("\n");
            if (ps === rk || ps.startsWith(rk + "\n")) scheduleReconcile(k, r);
          }
        }).catch(() => null);
      });
    }
    if (k.on) {
      k.on("sync.progress", () => {
        for (const rec of s.recs.values()) {
          if (rec.state === "downloading") scheduleReconcile(k, rec.path);
        }
      });
      k.on("identity", () => {
        if (s.checkT) clearInterval(s.checkT);
        for (const t of s.debounce.values()) clearTimeout(t);
        s.debounce.clear();
        S.delete(k);
      });
    }
    s.checkT = unref(setInterval(() => { tickUpdates(k).catch(() => null); }, s.cfg.checkMs));

    k.svc("pkg", {
      info: (p) => info(k, obj(p).path || p),
      icon: (p) => icon(k, obj(p).path || p),
      children: (p) => children(k, obj(p).path || p),
      progress: (p) => progress(k, obj(p).path || p, obj(p)),
      get: (p) => get(k, obj(p).path || p, obj(p)),
      keep: (p) => get(k, obj(p).path || p, obj(p)),
      pause: (p) => pause(k, obj(p).path || p),
      resume: (p) => get(k, obj(p).path || p, obj(p)),
      cancel: (p) => cancel(k, obj(p).path || p),
      remove: (p) => remove(k, obj(p).path || p),
      storage: () => storage(k),
      wifi: (p) => setWifi(k, p),
      usage: () => usage(k),
      track: (p) => track(k, p),
      versions: (p) => versions(k, obj(p).path || p),
      rising: (p) => rising(k, p),
      publish: (p) => publish(k, p),
      updates: (p) => updates(k, p),
      update: (p) => updateAction(k, p),
      updatePolicy: (p) => updatePolicy(k, p),
      launchCheck: (p) => launchCheck(k, p),
    }, {
      _hint: "Hub units: a node brings its closure (body + .icon + signed meta.need); children are their own units; automatic staged updates with crash rollback",
      info: { hint: "name, description, version, icon, child apps, my usage {path}", sig: "<json>", readOnly: true },
      icon: { hint: "icon as a data URL {path}", sig: "<json>", readOnly: true },
      children: { hint: "child apps under a program {path}", sig: "<json>", readOnly: true },
      progress: { hint: "closure entries, signed size, held bytes, per file, where bytes came from {path, tree?}", sig: "<json>", readOnly: true },
      get: { hint: "fetch the closure: body + .icon + signed meta.need (resumable). Large items wait for Wi-Fi {path}", sig: "<json>" },
      keep: { hint: "Keep offline: the closure, or everything under the node with tree:true {path, tree?}", sig: "<json>" },
      pause: { hint: "stop fetching; partial bytes stay {path}", sig: "<json>" },
      resume: { hint: "continue a paused fetch {path}", sig: "<json>" },
      cancel: { hint: "stop fetching and drop partial bytes {path}", sig: "<json>" },
      remove: { hint: "delete downloaded bytes; the signed claim stays {path}", sig: "<json>" },
      storage: { hint: "installed and kept items, sizes, and source", sig: "", readOnly: true },
      wifi: { hint: "Wi-Fi only for items over min bytes {on, min?}", sig: "<json>" },
      usage: { hint: "how often each program was opened here (device-local)", sig: "", readOnly: true },
      track: { hint: "try a version here only: {path, hash} pins one, {path, pub} follows a signer, {path, off:true} back to main, {path} reads, {} lists", sig: "<json>" },
      versions: { hint: "every version of one node: mainstream and rising exclude the ABI builtin, plus what I backed and ran {path}", sig: "<json>", readOnly: true },
      rising: { hint: "versions backed in the last {days:40} that are not the main one yet, by votes; pioneers {days?, limit?, under?, fresh?}", sig: "<json>", readOnly: true },
      publish: { hint: "sign a program from your workspace onto /hub {path, from|source, name, version, description?, notes?, shelf?, icon?, payload?, need?}; payload adds .pkg/** to need; you confirm unless Hub asks", sig: "<json>" },
      updates: { hint: "per-app update status {path?} -> [{path, from, to, behind, bytes, got, state, sources, needsAbi, morePower}]", sig: "<json>", readOnly: true },
      update: { hint: "act on an app update {path, now|later|useOld|skip}", sig: "<json>" },
      updatePolicy: { hint: "read or set auto-update policy {path?, auto|ask|off}", sig: "<json>" },
      launchCheck: { hint: "launcher status when opening an app {path} -> outdated, canRunOld, progress, state", sig: "<json>", readOnly: true },
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Pkg: {
      mount, noteRun, isShellPath, noteCrash, onGuestClosed, checkMorePower,
      updates, update: updateAction, updatePolicy, launchCheck,
      _tick: tickUpdates,
      _reconcile: reconcilePath,
      _setClock: (k, fn) => { state(k).clock = fn; },
      _setConfig: (k, patch) => { Object.assign(state(k).cfg, obj(patch)); },
      _setMockRunning: (k, path, info) => {
        const key = toSegs(path).join("\n");
        if (info == null) state(k).mockRun.delete(key);
        else state(k).mockRun.set(key, info);
      },
      _badMap: badMap,
      _activeMap: activeMap,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/pkg.js", __lt_core_pkg);
})();
