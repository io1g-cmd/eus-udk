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
  async function noteRun(k, path) {
    const segs = toSegs(path);
    const key = segs.join("/");
    const u = await usage(k);
    const row = obj(u[key]);
    u[key] = { n: (Number(row.n) || 0) + 1, last: Date.now() };
    await k.local.set(USAGE, u).catch(() => null);
    // Record which version actually ran here (track lens applied), so the version view can show
    // "what I have run" — device-local, never signed. A builtin version is flagged as such.
    if (!k.db || !k.db.verdict) return;
    const v = await k.db.verdict(segs).catch(() => null);
    if (!v || !v.hash) return;
    const meta = obj(v.meta ? await k.blobs.getJSON(v.meta).catch(() => null) : null);
    const h = await history(k);
    const list = Array.isArray(h[key]) ? h[key] : [];
    const ver = String(meta.version || "").slice(0, 40);
    const stamp = Date.now();
    const at = list.findIndex((x) => x && x.hash === v.hash);
    const builtinAbi = Number(meta.builtin) || 0;
    if (at >= 0) { list[at] = { hash: v.hash, version: ver, builtin: builtinAbi || undefined, n: (Number(list[at].n) || 0) + 1, last: stamp }; }
    else list.unshift({ hash: v.hash, version: ver, builtin: builtinAbi || undefined, n: 1, last: stamp });
    h[key] = list.slice(0, HIST_MAX);
    await k.local.set(HISTORY, h).catch(() => null);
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
  const S = new WeakMap();
  function state(k) {
    let s = S.get(k);
    if (!s) { s = { track: null, loading: null, rising: null }; S.set(k, s); }
    return s;
  }
  async function trackMap(k) {
    const s = state(k);
    if (s.track) return s.track;
    if (!s.loading) s.loading = k.local.get(TRACK).catch(() => null).then((v) => { s.track = obj(v); return s.track; });
    return s.loading;
  }
  function trackHit(map, segs) {
    const key = segs.join("\n");
    let best = "";
    for (const root of Object.keys(map)) {
      if ((key === root || key.startsWith(root + "\n")) && root.length > best.length) best = root;
    }
    return best ? { root: best, spec: obj(map[best]) } : null;
  }
  async function lensTrack(k, segs, v) {
    const s = state(k);
    const map = s.track || await trackMap(k);
    if (!Object.keys(map).length) return v;
    const hit = trackHit(map, segs);
    if (!hit) return v;
    const claims = await k.ledger.at(segs).catch(() => []);
    const live = (c) => c && c.hash;
    if (hit.spec.hash && segs.join("\n") === hit.root) {
      const c = claims.filter((x) => live(x) && x.hash === hit.spec.hash).sort((a, b) => b.ts - a.ts)[0];
      if (c) return { hash: c.hash, meta: c.meta, votes: 1, pub: c.pub, ts: c.ts, tracked: "hash" };
    }
    const pub = String(hit.spec.pub || "").toLowerCase();
    if (pub) {
      const c = claims.filter((x) => String(x.pub).toLowerCase() === pub).sort((a, b) => b.ts - a.ts)[0];
      if (live(c)) return { hash: c.hash, meta: c.meta, votes: 1, pub: c.pub, ts: c.ts, tracked: "pub" };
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
      const signed = (await k.ledger.at(base)).some((c) => c.hash && ((hash && c.hash === hash) || (!hash && String(c.pub).toLowerCase() === pub)));
      if (!signed) throw new Error("nobody signed that version here");
      const what = hash ? "run version " + hash.slice(0, 12) + "…" : "follow " + pub.slice(0, 12) + "…'s latest";
      if (!(await confirmFor(spec.by, "wants this identity to " + what + " of /" + base.join("/") + ". Others are not affected."))) throw new Error("cancelled");
      map[key] = { hash: hash || undefined, pub: pub || undefined, at: Date.now() };
      if (!map[key].hash) delete map[key].hash;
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

  function mount(k) {
    if (k.db) k.db.track = (segs, v) => lensTrack(k, segs, v);
    trackMap(k).catch(() => null);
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
    }, {
      _hint: "Hub units: a node brings its closure (body + .icon + signed meta.need); children are their own units",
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
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Pkg: { mount, noteRun, isShellPath },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/pkg.js", __lt_core_pkg);
})();
