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
  const SKIP_TREE_DOT = new Set([".talk", ".rate", ".ask", ".round", ".settle", ".lang"]);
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
      const owners = await blobRefOwners(k, base.join("\n"));
      for (const f of (await filesOf(k, base, true)).files) {
        if (!keep.has(f.hash) && !owners.has(f.hash)) await k.blobs.del(f.hash).catch(() => null);
      }
    }
    const r = await performAction(k, base, spec._action || "resume", { tree, wifi: spec.wifi, wifiOnly: spec.wifiOnly, by: spec.by });
    const out = await progress(k, base, { tree });
    if (r && r.blocked) return Object.assign(out, { blocked: r.blocked });
    return out;
  }
  async function pause(k, path, opts) {
    const base = toSegs(path);
    await performAction(k, base, "pause", obj(opts));
    return progress(k, base);
  }
  async function cancel(k, path, opts) {
    const base = toSegs(path);
    await performAction(k, base, "cancel", obj(opts));
    return progress(k, base);
  }
  async function remove(k, path, opts) {
    const base = toSegs(path);
    await performAction(k, base, "remove", Object.assign({ keepStart: true }, obj(opts)));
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
    const spec = obj(o);
    const cur = await loadSettings(k);
    const next = await pkgSettings(k, {
      metered: spec.on != null ? (spec.on ? "wifi-only" : "allow") : cur.metered,
      wifiMinBytes: Number(spec.min) > 0 ? Number(spec.min) : cur.wifiMinBytes,
      by: spec.by,
    });
    return { on: next.metered !== "allow", min: next.wifiMinBytes };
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
        act[nKey] = Object.assign(snap, { by: await handsOf(k, segs, snap.hash) });
        await saveActive(k, act);
      }
    }
  }
  const hubLoose = (k, segs) => k.trust.best(segs, { requireOwnIfSolo: false }).catch(() => null);
  const hubBest = async (k, segs) => {
    const b = await k.trust.best(segs).catch(() => null);
    return b && b.hash ? b : hubLoose(k, segs);
  };
  /** Follow settled key moves (core/lock.js / core/bond.js) so a publisher's new key can still move
   *  his program on and his retired/old key cannot. */
  function resolveHand(k, pub) {
    let cur = String(pub || "").toLowerCase();
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      let next = "";
      try {
        const ls = window.LT && LT.Lock && typeof LT.Lock._state === "function" ? LT.Lock._state(k) : null;
        const pin = ls && ls.pins ? ls.pins.get(cur) : null;
        if (pin) {
          if (pin.carry && pin.carry.to) next = String(pin.carry.to).toLowerCase();
          else if (pin.manualApproved && pin.manualApproved.to) next = String(pin.manualApproved.to).toLowerCase();
        }
      } catch {}
      if (!next) {
        try {
          const bs = window.LT && LT.Bond && typeof LT.Bond._state === "function" ? LT.Bond._state(k) : null;
          const ed = bs && bs.edges ? bs.edges.get(cur) : null;
          if (ed && ed.moved && ed.movedTo) next = String(ed.movedTo).toLowerCase();
        } catch {}
      }
      if (!next || next === cur) break;
      cur = next;
    }
    return cur;
  }
  /** The people I trust who stand behind this exact version now. */
  const handsOf = async (k, segs, hash) => (((await hubLoose(k, segs)) || {}).signers || []).filter((x) => x.hash === hash).map((x) => String(x.pub || "").toLowerCase());
  /** Short of agreement, one trusted word is enough to fetch a program, never to replace another's: only
   *  the same hands (following settled key moves) may move it on, and only once all of them say the same. */
  async function bySameHands(k, segs, hands) {
    const b = await k.trust.best(segs).catch(() => null); if (b && b.hash) return b;
    const expected = [...new Set((hands || []).map((p) => resolveHand(k, p)).filter(Boolean))];
    if (!expected.length) return null;
    const signers = ((await hubLoose(k, segs)) || {}).signers || [];
    const now = signers.filter((x) => x.hash && expected.includes(String(x.pub || "").toLowerCase()));
    if (now.length !== expected.length || now.some((x) => x.hash !== now[0].hash)) return null;
    const claims = await k.ledger.at(segs).catch(() => []);
    const c = claims
      .filter((x) => String(x.pub || "").toLowerCase() === String(now[0].pub || "").toLowerCase() && x.hash === now[0].hash)
      .sort((a, b2) => (b2.ts || 0) - (a.ts || 0))[0];
    return c ? { hash: c.hash, meta: c.meta || "", votes: now.length, pub: c.pub, ts: c.ts } : null;
  }
  async function info(k, path) {
    const segs = toSegs(path);
    const best = await hubBest(k, segs);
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
  async function validClaimsAt(k, segs) {
    const raw = await k.ledger.at(segs).catch(() => []);
    if (!raw.length) return raw;
    if (window.LT && LT.Cosign && typeof LT.Cosign.filterClaims === "function") {
      return LT.Cosign.filterClaims(k, segs, raw).catch(() => raw);
    }
    return raw;
  }
  async function tallyClaims(k, segs, since, me) {
    const claims = await validClaimsAt(k, segs);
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
    const best = await hubBest(k, segs);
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
  const SETTINGS_KEY = ["pkg", "settings"];
  const ACTIVITY_KEY = ["pkg", "activity"];
  const INFLIGHT_KEY = ["pkg", "inflight"];
  const PAUSED_KEY = ["pkg", "paused"];
  const ACTIVITY_MAX = 200;
  const STATUS_THROTTLE_MS = 120;
  const DEFAULT_SETTINGS = Object.freeze({
    downCapBps: 0,
    upCapBps: 0,
    maxConcurrent: 3,
    sources: { peer: true, ipfs: true, http: true, native: true },
    sourceOrder: ["peer", "http", "ipfs", "native"],
    allowedHours: null,
    metered: "wifi-only",
    wifiMinBytes: WIFI_MIN,
    diskBudgetBytes: 0,
    keepOld: 2,
  });
  const EXTRA_SOURCES = new Map(); // sourceId -> { list, status?, plan?, act? }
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
        settings: null, settingsLoading: null,
        activity: null, activityLoading: null,
        paused: null, pausedLoading: null,
        locks: new Map(),     // pathKey -> Promise tail (per-path mutex)
        statusDirty: new Map(), // pathKey -> segs
        statusT: 0,
        speedHist: new Map(), // pathKey -> { got, at, bps }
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
    const claims = await validClaimsAt(k, segs);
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
        const claims = await validClaimsAt(k, segs);
        const live = (c) => c && c.hash;
        if (hit.spec.hash && segs.join("\n") === hit.root) {
          const c = claims.filter((x) => live(x) && x.hash === hit.spec.hash).sort((a, b) => b.ts - a.ts)[0];
          if (c) return { hash: c.hash, meta: c.meta, votes: 1, pub: c.pub, ts: c.ts, tracked: "hash" };
          const rawHad = (await k.ledger.at(segs).catch(() => [])).some((x) => live(x) && x.hash === hit.spec.hash);
          if (!rawHad && await k.blobs.has(hit.spec.hash)) {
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
          // If raw ledger had claims for direct.hash that were invalidated by a newly arrived .cosign rule,
          // treat it as withdrawn and do NOT override the valid community verdict v!
          const rawHad = (await k.ledger.at(segs).catch(() => [])).some((x) => x && x.hash === direct.hash);
          if (!rawHad) return { hash: direct.hash, meta: direct.meta || "", votes: 1, pub: "", ts: direct.at || 0, active: true };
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
      const matched = (await validClaimsAt(k, base)).find((c) => c.hash && ((hash && c.hash === hash) || (!hash && String(c.pub).toLowerCase() === pub)));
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
    // Self-restraint shared-signing guard (core/cosign.js): a rule binds ONLY the keys that signed it!
    // Unrelated community members are untouched; a bound key must satisfy EVERY active rule binding it.
    const bindingRules = window.LT && LT.Cosign && typeof LT.Cosign.resolveRulesBinding === "function"
      ? await LT.Cosign.resolveRulesBinding(k, path, "pkg.publish", k.id.pubHex).catch(() => []) : [];
    let verifiedCosign = undefined;
    if (bindingRules.length) {
      const srcHash = U.hex(await U.sha256(U.utf8(src)));
      const provided = [];
      if (Array.isArray(spec.cosign)) provided.push(...spec.cosign);
      else if (spec.cosign && typeof spec.cosign === "object") provided.push(spec.cosign);
      if (Array.isArray(spec.cosigns)) provided.push(...spec.cosigns);
      if (!provided.length) {
        if (bindingRules.length === 1) {
          const res = await k.call("cosign.start", {
            path, act: "pkg.publish", rule: bindingRules[0],
            body: { name, version, srcHash },
            size: src.length,
          });
          return Object.assign({ pendingCosign: true, path, version, srcHash }, res);
        }
        const drafts = [];
        for (const br of bindingRules) {
          drafts.push(await k.call("cosign.start", {
            path, act: "pkg.publish", rule: br,
            body: { name, version, srcHash },
            size: src.length,
          }));
        }
        return Object.assign({ pendingCosign: true, path, version, srcHash, drafts }, drafts[0]);
      }
      const matched = [];
      for (const br of bindingRules) {
        if (Array.isArray(br.base) && br.base.includes(srcHash)) continue;
        let okProof = null;
        for (const cand of provided) {
          if (!cand || String(cand.ruleHash || "").toLowerCase() !== String(br.hash || "").toLowerCase()) continue;
          const cv = await LT.Cosign.verifyDone(cand, br, { ignoreExp: true });
          if (cv.ok && cand.body && String(cand.body.srcHash || cand.body.hash || "").toLowerCase() === srcHash && cand.body.version === version) {
            okProof = cand;
            break;
          }
        }
        if (!okProof) throw new Error("cosign verification failed for pkg.publish: missing valid proof for rule " + String(br.hash || "").slice(0, 12));
        matched.push(okProof);
      }
      verifiedCosign = matched.length === 1 ? matched[0] : (matched.length > 1 ? matched : undefined);
    }
    const meta = {
      kind: "app", name,
      description: String(spec.description || "").trim().slice(0, 400),
      version,
      notes: String(spec.notes || "").trim().slice(0, 600) || undefined,
      shelf: Array.isArray(spec.shelf) ? spec.shelf.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 4) : undefined,
      base: before && before.hash ? before.hash : undefined,
      cosign: verifiedCosign,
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
  /** Structured authoritative capability/escalation codes (screens turn these into words). */
  function powerCodes(more) {
    const out = [], seen = new Set();
    for (const m of (Array.isArray(more) ? more : [])) {
      const s = String((m && (m.cap || m.what)) || m || "").trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      const i = s.indexOf(":");
      out.push({ code: s, kind: i < 0 ? "" : s.slice(0, i), value: i < 0 ? s : s.slice(i + 1) });
    }
    return out;
  }

  /** What a new version asks for beyond the old one, in system words only (never app .lang/). */
  function powerWords(more) {
    const t = (a, b, c) => (window.LT && LT.Lang && (LT.Lang.sysT || LT.Lang.t) ? (LT.Lang.sysT || LT.Lang.t)(a, b, c) : a);
    const W = {
      camera: ["Camera", "相機", "相机"], mic: ["Microphone", "麥克風", "麦克风"], geo: ["Location", "定位", "定位"], net: ["Network", "網絡", "网络"],
      write: ["Change data outside its own place", "改動自己以外的資料", "改动自己以外的数据"], key: ["Sign keys", "簽發鑰匙", "签发钥匙"], bond: ["Bonds", "羈絆", "羁绊"], outer: ["Outer keys", "對外鑰匙", "对外钥匙"],
      social: ["Speak as you", "以你的名義說話", "以你的名义说话"], civic: ["Votes and tables", "投票與圓桌", "投票与圆桌"], hw: ["Connected devices", "外接裝置", "外接设备"], clip: ["Clipboard", "剪貼簿", "剪贴板"],
      ties: ["Your people", "你的人際", "你的人际"], device: ["Device functions", "裝置功能", "设备功能"], system: ["System", "系統", "系统"], view: ["Show other apps inside", "內嵌其他程式", "内嵌其他程序"], parts: ["Use other apps", "使用其他程式", "使用其他程序"],
      "zero-removed": ["Leave its sealed box", "離開零權限隔間", "离开零权限隔间"], read: ["Read more places", "讀取更多地方", "读取更多地方"], reachwrite: ["Change more places", "改動更多地方", "改动更多地方"],
    };
    return [...new Set((Array.isArray(more) ? more : []).map((m) => {
      const s = String((m && (m.cap || m.what)) || m || ""), i = s.indexOf(":"), kind = i < 0 ? "" : s.slice(0, i), v = s.slice(i + 1);
      if (kind === "provides") return t("Offer to other apps: ", "供其他程式使用：", "供其他程序使用：") + v.split("@")[0];
      const w = W[kind === "reach" && v === "write" ? "reachwrite" : v];
      return w ? t(...w) : v;
    }).filter(Boolean))];
  }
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
    const files = [], hands = await handsOf(k, segs, targetVerdict && targetVerdict.hash);
    const curAct = (await activeMap(k))[rootKey] || null;
    const prevFileBy = obj(curAct && curAct.fileBy);
    for (const [ek, fSegs] of paths.entries()) {
      const ownSubtree = ek === rootKey || ek.startsWith(rootKey + "\n");
      let best;
      if (ek === rootKey) best = targetVerdict;
      else if (ownSubtree) best = await bySameHands(k, fSegs, hands);
      else best = Array.isArray(prevFileBy[ek]) && prevFileBy[ek].length
        ? await bySameHands(k, fSegs, prevFileBy[ek])
        : await hubBest(k, fSegs);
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
      const fBy = ek === rootKey ? hands : (ownSubtree ? hands : await handsOf(k, fSegs, best.hash));
      files.push({ segs: fSegs, key: ek, hash: best.hash, size, meta, held, by: fBy });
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
    const cfg = await loadSettings(k);
    const keepOld = Math.max(0, Math.min(10, Number(cfg.keepOld != null ? cfg.keepOld : DEFAULT_SETTINGS.keepOld)));
    const fileMap = {}, fileBy = {};
    for (const f of files) {
      fileMap[f.key] = f.hash;
      if (f.key !== key && !f.key.startsWith(key + "\n") && Array.isArray(f.by) && f.by.length) fileBy[f.key] = f.by;
    }
    const prevEntry = prevActive && prevActive.hash && prevActive.hash !== targetVerdict.hash
      ? { hash: prevActive.hash, meta: prevActive.meta || "", version: prevActive.version || "", files: prevActive.files || {}, by: prevActive.by || null, fileBy: prevActive.fileBy || {} }
      : null;
    const oldStack = Array.isArray(act[key] && act[key].prevStack)
      ? act[key].prevStack.slice()
      : (act[key] && act[key].prevGood ? [act[key].prevGood] : []);
    if (prevEntry) {
      const dedup = oldStack.filter((x) => x && x.hash && x.hash !== prevEntry.hash && x.hash !== targetVerdict.hash);
      dedup.unshift(prevEntry);
      oldStack.length = 0;
      oldStack.push(...dedup.slice(0, keepOld));
    }
    const prevGood = oldStack[0] || null;
    act[key] = {
      hash: targetVerdict.hash,
      meta: targetVerdict.meta || "",
      version: String((targetMeta && targetMeta.version) || "").slice(0, 40),
      at: nowMs(k),
      files: fileMap,
      by: await handsOf(k, segs, targetVerdict.hash),
      fileBy,
      prevGood,
      prevStack: oldStack,
    };
    await saveActive(k, act);
    if (remountIfRunning && window.LT && LT.Sandbox && typeof LT.Sandbox.remountApp === "function") {
      await LT.Sandbox.remountApp(k, segs).catch(() => null);
    }
    emitStatus(k, segs);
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
      const claims = await validClaimsAt(k, segs);
      const c = claims.filter((x) => x && x.hash && String(x.pub || "").toLowerCase() === pub).sort((a, b) => b.ts - a.ts)[0];
      return c ? { hash: c.hash, meta: c.meta || "", votes: 1, pub: c.pub, ts: c.ts } : null;
    }
    // k.trust.best(segs) and LT.About.standing BOTH go through THE ONE LT.Cosign.filterClaims function!
    const cur = (await activeMap(k))[segs.join("\n")];
    const hasPinnedHands = cur && (cur.hash || (Array.isArray(cur.by) && cur.by.length));
    const best = hasPinnedHands ? await bySameHands(k, segs, cur.by || await handsOf(k, segs, cur.hash)) : await hubBest(k, segs);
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
      out.askCodes = powerCodes(out.morePower);
      out.asks = powerWords(out.morePower);
      if (prevState !== stName || opts.emitProgress) {
        emitUpdate(k, Object.assign({ t: stName === "downloading" && prevState === "downloading" ? "progress" : stName }, out));
      }
      return out;
    };

    const { byHash } = await tallyClaims(k, segs, now - RISE_MS, me);

    // Late-arriving cosign rule (withdrawn version): if currently active hash was invalidated by a self-restraint
    // cosign rule, quietly return to the last good version with ZERO alerts and ONE journal line!
    if (act && act.hash && !byHash.has(act.hash)) {
      const rawAt = await k.ledger.at(segs).catch(() => []);
      const hadRaw = rawAt.some((c) => c && c.hash === act.hash);
      if (hadRaw) {
        const prevList = (Array.isArray(act.prevStack) && act.prevStack.length)
          ? act.prevStack.slice()
          : (act.prevGood && act.prevGood.hash ? [act.prevGood] : []);
        let good = null;
        let remainStack = [];
        for (let i = 0; i < prevList.length; i++) {
          const cand = prevList[i];
          if (cand && cand.hash && byHash.has(cand.hash) && (await k.blobs.has(cand.hash))) {
            good = cand;
            remainStack = prevList.slice(i + 1);
            break;
          }
        }
        if (!good && target && target.hash && target.hash !== act.hash && (await k.blobs.has(target.hash))) {
          const tm = target.meta ? obj(await k.blobs.getJSON(target.meta).catch(() => null)) : {};
          good = { hash: target.hash, meta: target.meta || "", version: String(tm.version || "").slice(0, 40), files: { [key]: target.hash } };
        }
        if (good) {
          const invalidHash = act.hash;
          const goodMeta = good.meta ? obj(await k.blobs.getJSON(good.meta).catch(() => null)) : {};
          const goodVer = good.version || String(goodMeta.version || "").slice(0, 40);
          actAll[key] = {
            hash: good.hash,
            meta: good.meta || "",
            version: goodVer,
            at: now,
            files: good.files && Object.keys(good.files).length ? good.files : { [key]: good.hash },
            by: (good.by && good.by.length) ? good.by : act.by,
            fileBy: good.fileBy || act.fileBy || {},
            prevGood: remainStack[0] || null,
            prevStack: remainStack,
          };
          await saveActive(k, actAll);
          if (rec.lastFiles && rec.lastFiles.length) cancelCandidateNeeds(k, rec.lastFiles);
          rec.toHash = good.hash;
          rec.firstSeenAt = 0; rec.settleUntil = 0; rec.readyAt = 0; rec.vetoStartAt = 0;
          rec.demanded = false; rec.deferred = false; rec.lastFiles = [];
          const runInfo = getRunningInfo(k, segs);
          if (runInfo.running) rec.reloadOnReturn = true;
          await logActivity(k, {
            path: segs, action: "revert", by: "auto", reason: "cosign_withdrawn",
            fromHash: invalidHash, toHash: good.hash, undo: null,
          });
          emitUpdate(k, {
            t: "reverted", path: segs.slice(),
            from: { version: fromVersion, hash: invalidHash },
            to: { version: goodVer, hash: good.hash },
            reason: "cosign_withdrawn",
          });
          emitStatus(k, segs);
          return baseOut("up-to-date", {
            from: { version: goodVer, hash: good.hash },
            to: { version: goodVer, hash: good.hash, votes: (byHash.get(good.hash) || {}).votes || 0, notes: "" },
            revertedFrom: invalidHash,
            behind: 0,
          });
        }
      }
    }

    if (!target || !target.hash) return baseOut("up-to-date");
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
    // Switching now also accepts whatever more the new version asks for, so no app may do it on its own word.
    if ((o.now || o.skip) && !(await confirmFor(o.by, (o.now ? "wants to switch /" : "wants to skip the new version of /") + segs.join("/") + (o.now ? " to its new version now, with whatever more it asks for." : ".")))) throw new Error("cancelled");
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
    if ((mode || o.clear || o.policy === null || o.mode === null) && !(await confirmFor(o.by, "wants to change how " + (o.path ? "/" + toSegs(o.path).join("/") + " updates" : "every program updates") + (mode ? ": " + mode : "") + "."))) throw new Error("cancelled");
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
        by: (prevGood.by && prevGood.by.length) ? prevGood.by : cur.by,
        fileBy: prevGood.fileBy || cur.fileBy || {},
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

  // ============================================================================================
  // Coherent Hub Engine: single status, plan, batch act, activity/undo, settings & LRU eviction
  // ============================================================================================
  const isHostOrHub = (by) => !Array.isArray(by) || !by.length || samePath(by, hubPath()) || samePath(by, shellPath());
  function deniedErr(msg) { const e = new Error(msg || "Permission denied"); e.name = "PermissionDenied"; return e; }

  function withPathLock(k, segs, fn) {
    const s = state(k);
    const key = toSegs(segs).join("\n");
    const prev = s.locks.get(key) || Promise.resolve();
    const run = prev.then(() => fn());
    const tail = run.catch(() => {});
    s.locks.set(key, tail);
    tail.finally(() => { if (s.locks.get(key) === tail) s.locks.delete(key); });
    return run;
  }

  // ---- Expert Settings (device-local, synced into existing Port/carry pacing) ---------------
  function normSettings(raw) {
    const o = obj(raw);
    const srcIn = obj(o.sources);
    const sources = {
      peer: srcIn.peer !== false,
      ipfs: srcIn.ipfs !== false,
      http: srcIn.http !== false,
      native: srcIn.native !== false,
    };
    const validKinds = ["peer", "http", "ipfs", "native"];
    const orderIn = Array.isArray(o.sourceOrder) ? o.sourceOrder.map((x) => String(x || "").toLowerCase()).filter((x) => validKinds.includes(x)) : [];
    const sourceOrder = [...new Set(orderIn.concat(DEFAULT_SETTINGS.sourceOrder))];
    let allowedHours = null;
    if (o.allowedHours && typeof o.allowedHours === "object") {
      const stH = Math.floor(Number(o.allowedHours.start)), enH = Math.floor(Number(o.allowedHours.end));
      if (Number.isInteger(stH) && Number.isInteger(enH) && stH >= 0 && stH <= 23 && enH >= 0 && enH <= 23) {
        allowedHours = { start: stH, end: enH };
      }
    }
    return {
      downCapBps: Math.max(0, Math.floor(Number(o.downCapBps) || 0)),
      upCapBps: Math.max(0, Math.floor(Number(o.upCapBps) || 0)),
      maxConcurrent: Math.max(1, Math.min(8, Math.floor(Number(o.maxConcurrent != null ? o.maxConcurrent : DEFAULT_SETTINGS.maxConcurrent)) || 3)),
      sources,
      sourceOrder,
      allowedHours,
      metered: ["allow", "wifi-only", "pause"].includes(o.metered) ? o.metered : DEFAULT_SETTINGS.metered,
      wifiMinBytes: Number(o.wifiMinBytes) > 0 ? Math.floor(Number(o.wifiMinBytes)) : DEFAULT_SETTINGS.wifiMinBytes,
      diskBudgetBytes: Math.max(0, Math.floor(Number(o.diskBudgetBytes) || 0)),
      keepOld: Math.max(0, Math.min(10, o.keepOld != null ? Math.floor(Number(o.keepOld)) : DEFAULT_SETTINGS.keepOld)),
    };
  }

  async function loadSettings(k) {
    const s = state(k);
    if (s.settings) return s.settings;
    if (!s.settingsLoading) {
      s.settingsLoading = (async () => {
        const raw = await k.local.get(SETTINGS_KEY).catch(() => null);
        const w = await k.local.get(WIFI).catch(() => null);
        const base = raw ? normSettings(raw) : normSettings(w ? { metered: w.on === false ? "allow" : "wifi-only", wifiMinBytes: w.min } : {});
        s.settings = base;
        applySettingsToPort(k, base);
        return base;
      })();
    }
    return s.settingsLoading;
  }

  function applySettingsToPort(k, cfg) {
    if (!k || !k.config) return;
    if (!k.config.carry || typeof k.config.carry !== "object") k.config.carry = {};
    k.config.carry.maxConcurrent = cfg.maxConcurrent;
    k.config.carry.downCapBps = cfg.downCapBps;
    k.config.carry.upCapBps = cfg.upCapBps;
    k.config.carry.peerOff = !(cfg.sources && cfg.sources.peer !== false);
    k.config.carry.sources = Object.assign({}, cfg.sources);
    k.config.carry.allowedHours = cfg.allowedHours ? Object.assign({}, cfg.allowedHours) : null;
    k.config.carry.metered = cfg.metered;
    k.config.carry.wifiMinBytes = cfg.wifiMinBytes;
    k.config.carry.keepOld = cfg.keepOld;
    if (k.port && typeof k.port.setLimits === "function") {
      k.port.setLimits({
        downCapBps: cfg.downCapBps,
        upCapBps: cfg.upCapBps,
        peerOff: !(cfg.sources && cfg.sources.peer !== false),
      });
    }
    if (Array.isArray(k.config.carry.lanes)) {
      const rankOf = (kind) => {
        const lk = String(kind || "").toLowerCase();
        const cls = lk === "rtc" || lk === "station" ? "peer" : (lk === "ipfs" || lk === "s3ipfs" ? "ipfs" : (lk === "http" ? "http" : "native"));
        const idx = cfg.sourceOrder.indexOf(cls);
        return idx < 0 ? 99 : idx;
      };
      for (const lane of k.config.carry.lanes) {
        if (!lane || typeof lane !== "object") continue;
        const lk = String(lane.kind || "").toLowerCase();
        const cls = lk === "rtc" || lk === "station" ? "peer" : (lk === "ipfs" || lk === "s3ipfs" ? "ipfs" : (lk === "http" ? "http" : "native"));
        if (Object.prototype.hasOwnProperty.call(cfg.sources, cls)) lane.on = !!cfg.sources[cls];
      }
      k.config.carry.lanes.sort((a, b) => rankOf(a && a.kind) - rankOf(b && b.kind));
    }
  }

  function inAllowedHours(cfg, ts) {
    if (!cfg || !cfg.allowedHours) return true;
    const h = new Date(ts || Date.now()).getHours();
    const { start, end } = cfg.allowedHours;
    if (start === end) return true;
    return start < end ? (h >= start && h < end) : (h >= start || h < end);
  }

  function backgroundBlockedReason(k, cfg, sizeBytes) {
    if (!inAllowedHours(cfg, nowMs(k))) return "hours";
    const metered = !!(k.port && typeof k.port._meteredDown === "function" && k.port._meteredDown());
    if (cfg.metered === "pause" && metered) return "metered";
    if (cfg.metered === "wifi-only" && (metered || !wifiOk(sizeBytes || 0, { on: true, min: cfg.wifiMinBytes }))) return "metered";
    return "";
  }

  async function pkgSettings(k, p) {
    const o = obj(p);
    const cur = await loadSettings(k);
    const keys = Object.keys(o).filter((x) => x !== "by" && x !== "_by");
    if (!keys.length) return Object.assign({}, cur, { sources: Object.assign({}, cur.sources), sourceOrder: cur.sourceOrder.slice() });
    if (!(await confirmFor(o.by, "wants to change device-local Hub download and storage settings."))) throw new Error("cancelled");
    const merged = normSettings(Object.assign({}, cur, o, {
      sources: o.sources ? Object.assign({}, cur.sources, o.sources) : cur.sources,
    }));
    state(k).settings = merged;
    await k.local.set(SETTINGS_KEY, merged).catch(() => null);
    await k.local.set(WIFI, { on: merged.metered !== "allow", min: merged.wifiMinBytes }).catch(() => null);
    applySettingsToPort(k, merged);
    if (merged.diskBudgetBytes > 0) await enforceDiskBudget(k).catch(() => null);
    applySettingsToPort(k, merged);
    if (k && typeof k.emit === "function") k.emit("pkg.settings", Object.assign({}, merged));
    return Object.assign({}, merged, { sources: Object.assign({}, merged.sources), sourceOrder: merged.sourceOrder.slice() });
  }

  // ---- Activity Journal, Live Summary & Single Throttled pkg.status Event -------------------
  async function loadActivity(k) {
    const s = state(k);
    if (s.activity) return s.activity;
    if (!s.activityLoading) {
      s.activityLoading = k.local.get(ACTIVITY_KEY).catch(() => null).then((v) => {
        s.activity = Array.isArray(v) ? v.slice(-ACTIVITY_MAX) : [];
        return s.activity;
      });
    }
    return s.activityLoading;
  }

  async function logActivity(k, entry) {
    const list = await loadActivity(k);
    const row = Object.assign({
      id: String(nowMs(k)) + "-" + Math.random().toString(36).slice(2, 7),
      at: nowMs(k),
      path: toSegs(entry.path),
      action: String(entry.action || ""),
      by: entry.by === "auto" ? "auto" : "me",
      reason: String(entry.reason || ""),
      undo: entry.undo || null,
    }, entry.extra || {});
    if (entry.fromHash) row.fromHash = entry.fromHash;
    if (entry.toHash) row.toHash = entry.toHash;
    if (entry.bytes != null) row.bytes = Number(entry.bytes) || 0;
    list.push(row);
    if (list.length > ACTIVITY_MAX) list.splice(0, list.length - ACTIVITY_MAX);
    state(k).activity = list;
    await k.local.set(ACTIVITY_KEY, list).catch(() => null);
    return row;
  }

  async function loadPaused(k) {
    const s = state(k);
    if (s.paused) return s.paused;
    if (!s.pausedLoading) s.pausedLoading = k.local.get(PAUSED_KEY).catch(() => null).then((v) => { s.paused = obj(v); return s.paused; });
    return s.pausedLoading;
  }

  async function savePaused(k, map) {
    state(k).paused = map;
    await k.local.set(PAUSED_KEY, map).catch(() => null);
  }

  function liveSummary(k) {
    const s = state(k);
    let active = 0, queued = 0, speed = 0, remaining = 0, paused = 0, why = "";
    for (const [key, rec] of s.recs.entries()) {
      if (rec.state === "downloading") {
        active++;
        const sp = s.speedHist.get(key);
        if (sp && sp.bps > 0) speed += sp.bps;
      } else if (rec.state === "settling") {
        queued++;
      } else if (rec.state === "paused") {
        paused++;
        if (!why) why = "paused";
      }
    }
    if (s.paused) {
      for (const v of Object.values(s.paused)) if (v) { paused++; if (!why) why = String(v.why || "user"); }
    }
    if (s.settings && !inAllowedHours(s.settings, nowMs(k)) && !why) why = "hours";
    const tStats = k.port && typeof k.port.transferStats === "function" ? k.port.transferStats() : null;
    if (tStats && tStats.downBps > speed) speed = tStats.downBps;
    const eta = speed > 0 && remaining > 0 ? Math.ceil(remaining / speed) : 0;
    return { active, queued, speed: Math.round(speed), upSpeed: tStats ? Math.round(tStats.upBps) : 0, eta, paused, why };
  }

  function emitStatus(k, segs) {
    if (!k || typeof k.emit !== "function") return;
    const s = state(k);
    const arr = toSegs(segs);
    if (arr.length) s.statusDirty.set(arr.join("\n"), arr);
    if (s.statusT) return;
    s.statusT = unref(setTimeout(() => {
      s.statusT = 0;
      const paths = [...s.statusDirty.values()];
      s.statusDirty.clear();
      if (!paths.length) return;
      k.emit("pkg.status", { paths, summary: liveSummary(k) });
    }, STATUS_THROTTLE_MS));
  }

  async function pkgActivity(k, p) {
    const o = obj(p);
    const list = await loadActivity(k);
    const since = Number(o.since) || 0;
    const limit = Math.max(1, Math.min(ACTIVITY_MAX, Number(o.limit) || 50));
    let filtered = since ? list.filter((e) => e.at >= since) : list.slice();
    if (o.path) {
      const pk = toSegs(o.path).join("/");
      filtered = filtered.filter((e) => e.path.join("/") === pk);
    }
    if (!isHostOrHub(o.by)) {
      const ownKey = toSegs(o.by).join("/");
      filtered = filtered.filter((e) => e.path.join("/") === ownKey);
    }
    filtered.sort((a, b) => b.at - a.at);
    return { entries: filtered.slice(0, limit), summary: liveSummary(k) };
  }

  // ---- Shared-blob reference counting, saved data sizing & safe LRU disk eviction -----------
  async function installedSet(k) {
    const out = new Map(); // pathKey ("\n") -> segs
    for (const r of (k.config && k.config.install) || []) {
      if (r && Array.isArray(r.path) && r.path.length) out.set(r.path.join("\n"), toSegs(r.path));
    }
    const kept = obj(await k.local.get(KEPT).catch(() => null));
    for (const key of Object.keys(kept)) {
      const segs = key.split("\n").filter(Boolean);
      if (segs.length >= 2) out.set(key, segs);
    }
    return out;
  }

  async function blobRefOwners(k, excludePathKey) {
    const owners = new Map(); // blobHash -> Set(pathKey)
    const inst = await installedSet(k);
    const act = await activeMap(k);
    const tr = await trackMap(k);
    for (const key of [...new Set([...inst.keys(), ...Object.keys(act), ...Object.keys(tr)])]) {
      if (key === excludePathKey) continue;
      const segs = key.split("\n").filter(Boolean);
      if (segs.length < 2) continue;
      const { files } = await filesOf(k, segs, false).catch(() => ({ files: [] }));
      for (const f of files) {
        if (!f || !f.hash) continue;
        let set = owners.get(f.hash);
        if (!set) { set = new Set(); owners.set(f.hash, set); }
        set.add(key);
      }
      const ae = act[key];
      if (ae) {
        const hs = [ae.hash, ...Object.values(obj(ae.files))];
        for (const pv of (Array.isArray(ae.prevStack) ? ae.prevStack : (ae.prevGood ? [ae.prevGood] : []))) {
          if (pv && pv.hash) hs.push(pv.hash, ...Object.values(obj(pv.files)));
        }
        for (const h of hs) {
          if (!h) continue;
          let set = owners.get(h);
          if (!set) { set = new Set(); owners.set(h, set); }
          set.add(key);
        }
      }
    }
    return owners;
  }

  async function savedDataSizeOf(k, segs) {
    if (!k || !k.appStatePath || !k.ledger) return 0;
    const leaf = segs[segs.length - 1];
    if (!leaf) return 0;
    const sp = k.appStatePath(leaf);
    const best = await k.trust.best(sp).catch(() => null);
    if (!best || !best.hash) return 0;
    const b = await k.blobs.get(best.hash).catch(() => null);
    return b ? b.length : 0;
  }

  async function isRecoverableElsewhere(k, segs) {
    const me = String((k.id && k.id.pubHex) || "").toLowerCase();
    const claims = await k.ledger.at(segs).catch(() => []);
    for (const c of claims) {
      if (!c || !c.hash) continue;
      // Signed by someone other than me -> recoverable from network/peers
      if (String(c.pub || "").toLowerCase() !== me) return true;
      // Or carries external carry entries (http/ipfs/native)
      if (c.meta) {
        const m = obj(await k.blobs.getJSON(c.meta).catch(() => null));
        if (Array.isArray(m.carry) && m.carry.length) return true;
      }
    }
    return false;
  }

  async function enforceDiskBudget(k) {
    const cfg = await loadSettings(k);
    if (!cfg.diskBudgetBytes || cfg.diskBudgetBytes <= 0) return { evicted: [] };
    const inst = await installedSet(k);
    const tr = await trackMap(k);
    const u = await usage(k);
    const kept = obj(await k.local.get(KEPT).catch(() => null));
    const candidates = [];
    let totalHeld = 0;

    for (const [key, segs] of inst.entries()) {
      if (isSysPath(segs) || isShellPath(segs)) continue;
      const { files } = await filesOf(k, segs, false).catch(() => ({ files: [] }));
      let bytes = 0;
      for (const f of files) {
        if (await k.blobs.has(f.hash)) {
          const b = await k.blobs.get(f.hash).catch(() => null);
          bytes += (b && b.length) || f.size || 0;
        }
      }
      totalHeld += bytes;
      const isPinned = !!(tr[key] && (tr[key].hash || tr[key].pub));
      const isRunning = getRunningInfo(k, segs).running;
      const recoverable = await isRecoverableElsewhere(k, segs);
      if (isPinned || isRunning || !recoverable || bytes <= 0) continue;
      const lastUsed = Number((u[segs.join("/")] && u[segs.join("/")].last) || (kept[key] && kept[key].at) || 0);
      candidates.push({ key, segs, bytes, lastUsed });
    }

    if (totalHeld <= cfg.diskBudgetBytes) return { evicted: [] };
    candidates.sort((a, b) => (a.lastUsed - b.lastUsed) || a.key.localeCompare(b.key));
    const evicted = [];
    for (const cand of candidates) {
      if (totalHeld <= cfg.diskBudgetBytes) break;
      const res = await performAction(k, cand.segs, "remove", { byAuto: true, reason: "disk-budget", isEvict: true });
      if (res && res.ok) {
        totalHeld = Math.max(0, totalHeld - (res.bytesFreed || cand.bytes));
        evicted.push(cand.segs);
      }
    }
    return { evicted };
  }

  // ---- Unified Single Status Row (CODES ONLY, NO LOCALIZED WORDS!) --------------------------
  async function measureStartAndFull(k, segs, target, toMeta) {
    const rootKey = segs.join("\n");
    const hands = await handsOf(k, segs, target && target.hash);
    const curAct = (await activeMap(k))[rootKey] || null;
    const prevFileBy = obj(curAct && curAct.fileBy);
    const startEntries = N().startClosureOf ? N().startClosureOf(segs, toMeta) : [{ path: segs, tree: false }];
    const fullEntries = N().closureOf(segs, toMeta);
    const expand = async (entries) => {
      const seen = new Map();
      for (const e of entries) {
        seen.set(e.path.join("\n"), e.path);
        if (!e.tree) continue;
        await k.ledger.each(e.path.join("\n"), (c) => {
          if (!c.path.startsWith(e.path.join("\n") + "\n")) return;
          const rel = c.path.slice(e.path.join("\n").length + 1).split("\n");
          if (rel.some((s) => SKIP_TREE_DOT.has(s))) return;
          seen.set(c.path, c.path.split("\n"));
        });
      }
      const list = [];
      for (const [key, p] of seen.entries()) {
        const ownSubtree = key === rootKey || key.startsWith(rootKey + "\n");
        let best;
        if (key === rootKey && target) best = target;
        else if (ownSubtree) best = await bySameHands(k, p, hands);
        else best = Array.isArray(prevFileBy[key]) && prevFileBy[key].length
          ? await bySameHands(k, p, prevFileBy[key])
          : await hubBest(k, p);
        if (!best || !best.hash) continue;
        const meta = best.meta ? obj(await k.blobs.getJSON(best.meta).catch(() => null)) : {};
        if (meta.kind === "dir") continue;
        const fBy = key === rootKey ? hands : (ownSubtree ? hands : await handsOf(k, p, best.hash));
        list.push({ key, segs: p, hash: best.hash, size: Number(meta.size) || 0, meta, by: fBy });
      }
      return list;
    };
    const [startFiles, allFiles] = await Promise.all([expand(startEntries), expand(fullEntries)]);
    const startKeys = new Set(startFiles.map((f) => f.key));
    const restFiles = allFiles.filter((f) => !startKeys.has(f.key));

    let bytes = 0, got = 0, startBytes = 0, startGot = 0, startHaveAll = startFiles.length > 0;
    const sources = { peer: 0, ipfs: 0, http: 0, local: 0 };
    const missingStart = [], missingRest = [];

    for (const f of allFiles) {
      const isStart = startKeys.has(f.key);
      const held = await k.blobs.has(f.hash);
      let sz = f.size;
      let have = 0;
      if (held) {
        if (!sz) { const b = await k.blobs.get(f.hash).catch(() => null); sz = b ? b.length : 0; }
        have = sz;
        const from = await sourceOf(k, f.hash);
        if (from && Object.prototype.hasOwnProperty.call(sources, from)) sources[from]++;
        else sources.local++;
      } else {
        if (isStart) { startHaveAll = false; missingStart.push(f); }
        else missingRest.push(f);
        const pr = await k.blobs.progress(f.hash).catch(() => null);
        if (pr && pr.total) have = Math.floor(sz * (pr.have.length / pr.total));
      }
      bytes += sz;
      got += have;
      if (isStart) { startBytes += sz; startGot += have; }
    }
    return { allFiles, startFiles, restFiles, bytes, got, startBytes, startGot, openable: startHaveAll, complete: allFiles.length > 0 && !missingStart.length && !missingRest.length, sources, missingStart, missingRest };
  }

  async function buildStatusRow(k, pathIn, opts = {}) {
    const segs = toSegs(pathIn);
    const key = segs.join("\n");
    const id = segs.join("/");
    const s = state(k);
    const now = nowMs(k);
    const me = String((k.id && k.id.pubHex) || "").toLowerCase();

    const instList = (k.config && k.config.install) || [];
    const onStart = instList.some((e) => e && Array.isArray(e.path) && e.path.join("\n") === key);
    const kept = await keptOf(k, segs);
    const act = (await activeMap(k))[key] || null;
    const tr = (await trackMap(k))[key] || null;
    const pol = await effectivePolicy(k, segs);
    const pausedMap = await loadPaused(k);
    const pauseRec = pausedMap[key] || null;
    const badForPath = obj((await badMap(k))[key]);
    const rec = s.recs.get(key) || null;

    const { byHash } = await tallyClaims(k, segs, now - RISE_MS, me);
    const communityBest = await resolveCommunityTarget(k, segs, null);
    const target = await resolveCommunityTarget(k, segs, tr);
    const targetMeta = target && target.meta ? obj(await k.blobs.getJSON(target.meta).catch(() => null)) : {};
    const newestRow = communityBest ? (byHash.get(communityBest.hash) || {}) : {};
    const newestMeta = communityBest && communityBest.meta ? obj(await k.blobs.getJSON(communityBest.meta).catch(() => null)) : {};

    // Determine what runs here & why
    let runsWhy = "community";
    let runsHash = (act && act.hash) || (target && target.hash) || "";
    let runsVersion = (act && act.version) || String(targetMeta.version || "").slice(0, 40);
    if (tr && tr.hash) {
      runsWhy = "pinned";
      runsHash = tr.hash;
      const pm = tr.meta ? obj(await k.blobs.getJSON(tr.meta).catch(() => null)) : {};
      runsVersion = String(pm.version || (byHash.get(tr.hash) && byHash.get(tr.hash).version) || runsVersion).slice(0, 40);
    } else if (tr && tr.pub) {
      runsWhy = "following";
      if (target && target.hash) { runsHash = target.hash; runsVersion = String(targetMeta.version || runsVersion).slice(0, 40); }
    } else if (runsHash && (!communityBest || !communityBest.hash) && (await k.blobs.has(runsHash))) {
      runsWhy = "local";
    }

    const fromMetaHash = (act && act.meta) || (runsHash === (target && target.hash) ? (target && target.meta) : "") || "";
    const fromMeta = fromMetaHash ? obj(await k.blobs.getJSON(fromMetaHash).catch(() => null)) : {};
    const newestHash = (communityBest && communityBest.hash) || "";
    const newestVersion = String(newestMeta.version || newestRow.version || "").slice(0, 40);
    const newestVotes = Number(newestRow.votes != null ? newestRow.votes : ((communityBest && communityBest.votes) || 0));
    const behind = runsHash && newestHash && runsHash !== newestHash ? countBehind(k, key, byHash, runsHash, newestHash) : 0;
    const curAbi = Number(window.LT && window.LT.BOOT_ABI) || 0;
    const reqAbi = Number(newestMeta.minAbi || newestMeta.abi || 0);
    const needsAbi = reqAbi > 0 && curAbi > 0 && reqAbi > curAbi ? reqAbi : null;
    const morePower = runsHash && newestHash && runsHash !== newestHash ? checkMorePower(fromMeta, newestMeta) : false;

    // My public vote (backed)
    let backedMine = false, backedHash = "", backedVotes = newestVotes;
    for (const v of byHash.values()) {
      if (v.mine) { backedMine = true; backedHash = v.hash; backedVotes = v.votes; break; }
    }

    // Measure start-set + full closure
    const meas = target ? await measureStartAndFull(k, segs, target, targetMeta) : { allFiles: [], bytes: 0, got: 0, startBytes: 0, startGot: 0, openable: false, complete: false, sources: { peer: 0, ipfs: 0, http: 0, local: 0 }, missingStart: [], missingRest: [] };
    // Decision #1: Start list syncs across own devices; files stay per-device.
    // On another device where Start lists it but files are not kept/here yet -> listed: true, installed: false, can includes "install"!
    const listed = onStart;
    const installed = !!kept || (onStart && (meas.openable || meas.got > 0));

    // Speed & ETA estimation
    let speed = 0, eta = 0;
    const prevSp = s.speedHist.get(key);
    if (prevSp && meas.got > prevSp.got && now > prevSp.at) {
      speed = Math.round(((meas.got - prevSp.got) * 1000) / Math.max(1, now - prevSp.at));
      s.speedHist.set(key, { got: meas.got, at: now, bps: speed });
    } else if (!prevSp) {
      s.speedHist.set(key, { got: meas.got, at: now, bps: 0 });
    } else {
      speed = prevSp.bps || 0;
    }
    if (speed > 0 && meas.bytes > meas.got) eta = Math.ceil((meas.bytes - meas.got) / speed);

    // Disk breakdown (skip expensive cross-app scan in fast catalog mode unless requested or single row)
    let disk = { program: meas.got, shared: 0, saved: 0 };
    if (!opts.fast) {
      const owners = await blobRefOwners(k, key);
      let ownBytes = 0, sharedBytes = 0;
      for (const f of meas.allFiles) {
        if (!(await k.blobs.has(f.hash))) continue;
        const b = await k.blobs.get(f.hash).catch(() => null);
        const sz = (b && b.length) || f.size || 0;
        if (owners.has(f.hash)) sharedBytes += sz;
        else ownBytes += sz;
      }
      const saved = await savedDataSizeOf(k, segs);
      disk = { program: ownBytes, shared: sharedBytes, saved };
    }

    // Phase & phaseReason (strictly codes!)
    const runInfo = getRunningInfo(k, segs);
    const activeNeeds = k.port && k.port._needs ? [...k.port._needs.keys()] : [];
    const portActive = activeNeeds.some((x) => x === key || x.startsWith(key + "\n")) || (rec && rec.state === "downloading");
    let phase = "none", phaseReason = "";
    if (!installed && meas.got === 0) {
      phase = "none";
    } else if (runInfo.running) {
      phase = "running";
    } else if (pauseRec) {
      phase = "paused";
      phaseReason = String(pauseRec.why || "user");
    } else if (badForPath[newestHash] && runsHash !== newestHash) {
      phase = "failed";
      phaseReason = "crashed";
    } else if (portActive && !meas.complete) {
      phase = "downloading";
    } else if (rec && rec.state === "settling") {
      phase = "waiting";
      phaseReason = "settling";
    } else if (rec && rec.state === "needs-approval") {
      phase = "waiting";
      phaseReason = morePower ? "more-power" : "policy-ask";
    } else if (rec && rec.state === "blocked-abi") {
      phase = "failed";
      phaseReason = "abi";
    } else if (installed && meas.complete) {
      phase = "ready";
    } else if (installed && meas.openable) {
      phase = "downloading";
    } else if (installed) {
      phase = "waiting";
    }

    // Last activity for this program
    const actList = await loadActivity(k);
    let last = null;
    for (let i = actList.length - 1; i >= 0; i--) {
      if (actList[i].path.join("/") === id) {
        last = { what: actList[i].action, at: actList[i].at, by: actList[i].by };
        break;
      }
    }

    // Exact valid action codes right now (`can`)
    const can = [];
    if (!installed) can.push("install");
    if (installed && meas.openable) can.push("open");
    if (installed && !meas.complete && phase !== "paused") can.push("get-now", "keep-offline", "pause", "cancel");
    else if (installed && !meas.complete) can.push("keep-offline");
    if (phase === "paused") can.push("resume", "cancel");
    if (installed && newestHash && runsHash !== newestHash && !needsAbi) can.push("switch");
    if (backedMine) can.push("unback");
    else if (newestHash || runsHash) can.push("back");
    if (tr && (tr.hash || tr.pub)) can.push("unpin");
    else if (runsHash || newestHash) can.push("pin");
    const hasRollback = !!(act && ((Array.isArray(act.prevStack) && act.prevStack.length) || (act.prevGood && act.prevGood.hash)));
    if (hasRollback) can.push("rollback");
    if (installed) can.push("remove");
    if (disk.saved > 0) can.push("remove-data");

    const name = String(newestMeta.name || targetMeta.name || fromMeta.name || segs[segs.length - 1]).slice(0, 80);
    const kind = String(newestMeta.kind || targetMeta.kind || fromMeta.kind || "app");
    return {
      path: segs,
      id,
      name,
      kind,
      source: "eus",
      listed,
      installed,
      openable: meas.openable,
      runs: { version: runsVersion, hash: runsHash, why: runsWhy },
      newest: { version: newestVersion, hash: newestHash, votes: newestVotes, behind, needsAbi },
      backed: { mine: backedMine, votes: backedVotes, hash: backedHash },
      phase,
      phaseReason,
      bytes: meas.bytes,
      got: meas.got,
      bytesSoFar: meas.got,
      totalBytes: meas.bytes,
      complete: meas.complete,
      startBytes: meas.startBytes,
      startGot: meas.startGot,
      speed,
      eta,
      sources: meas.sources,
      disk,
      morePower,
      askCodes: powerCodes(morePower),
      policy: pol,
      last,
      can,
    };
  }

  function normExternalRow(sourceId, raw) {
    const segs = toSegs(raw.path || ["hub", sourceId, raw.id || raw.name || "item"]);
    return Object.assign({
      path: segs,
      id: segs.join("/"),
      name: String(raw.name || segs[segs.length - 1]).slice(0, 80),
      kind: String(raw.kind || "app"),
      source: sourceId,
      installed: !!raw.installed,
      openable: raw.openable != null ? !!raw.openable : !!raw.installed,
      runs: Object.assign({ version: "", hash: "", why: sourceId }, obj(raw.runs)),
      newest: Object.assign({ version: "", hash: "", votes: 0, behind: 0, needsAbi: null }, obj(raw.newest)),
      backed: Object.assign({ mine: false, votes: 0, hash: "" }, obj(raw.backed)),
      phase: String(raw.phase || "none"),
      phaseReason: String(raw.phaseReason || ""),
      bytes: Number(raw.bytes) || 0,
      got: Number(raw.got) || 0,
      bytesSoFar: Number(raw.got) || 0,
      totalBytes: Number(raw.bytes) || 0,
      complete: raw.complete != null ? !!raw.complete : (Number(raw.bytes) > 0 ? Number(raw.got) >= Number(raw.bytes) : true),
      startBytes: Number(raw.startBytes) || 0,
      startGot: Number(raw.startGot) || 0,
      speed: Number(raw.speed) || 0,
      eta: Number(raw.eta) || 0,
      sources: Object.assign({ peer: 0, ipfs: 0, http: 0, local: 0 }, obj(raw.sources)),
      disk: Object.assign({ program: 0, shared: 0, saved: 0 }, obj(raw.disk)),
      morePower: raw.morePower || false,
      askCodes: Array.isArray(raw.askCodes) ? raw.askCodes : powerCodes(raw.morePower),
      policy: String(raw.policy || "ask"),
      last: raw.last || null,
      can: Array.isArray(raw.can) ? raw.can.slice() : [],
    });
  }

  async function pkgStatus(k, p) {
    const o = obj(p);
    const callerBy = o.by;
    const isRestrictedApp = !isHostOrHub(callerBy);
    const ownSegs = isRestrictedApp ? toSegs(callerBy) : null;

    // Single path or explicit paths list
    if (o.path || Array.isArray(o.paths)) {
      const reqList = o.path ? [toSegs(o.path)] : o.paths.map(toSegs).filter((x) => x.length);
      if (isRestrictedApp) {
        for (const req of reqList) if (!samePath(req, ownSegs)) throw deniedErr("sandboxed app may only read its own pkg.status row");
      }
      const items = [];
      for (const segs of reqList) {
        let extRow = null;
        for (const [sid, prov] of EXTRA_SOURCES.entries()) {
          if (typeof prov.status === "function") {
            const r = await prov.status(k, segs).catch(() => null);
            if (r) { extRow = normExternalRow(sid, r); break; }
          }
        }
        items.push(extRow || await buildStatusRow(k, segs, { fast: false }));
      }
      return { items, total: items.length, next: null, summary: liveSummary(k) };
    }

    // Sandboxed app calling pkg.status({}) sees ONLY its own row!
    if (isRestrictedApp) {
      const row = await buildStatusRow(k, ownSegs, { fast: false });
      return { items: [row], total: 1, next: null, summary: liveSummary(k) };
    }

    // Catalog discovery (optimized for 5,000+ programs: filter/sort cheaply BEFORE materializing page!)
    const limit = Math.max(1, Math.min(500, Number(o.limit) || 50));
    const q = String(o.q || "").trim().toLowerCase();
    const filter = String(o.filter || "").trim().toLowerCase();
    const sort = String(o.sort || "name").trim().toLowerCase();
    const after = String(o.after || "").trim();

    const entries = new Map(); // id -> { segs, id, source, extRow? }
    // 1. External registered sources (e.g. core/github.js)
    for (const [sid, prov] of EXTRA_SOURCES.entries()) {
      if (filter && filter !== sid && filter !== "installed" && filter !== "updates") continue;
      if (typeof prov.list === "function") {
        const list = await prov.list(k).catch(() => []);
        for (const raw of (Array.isArray(list) ? list : [])) {
          const r = normExternalRow(sid, raw);
          entries.set(r.id, { segs: r.path, id: r.id, source: sid, extRow: r });
        }
      }
    }

    // 2. EUS /hub entries (unless filter strictly names an external source like "github")
    if (!filter || !EXTRA_SOURCES.has(filter)) {
      if (filter === "installed" || filter === "pinned") {
        const inst = await installedSet(k);
        const tr = await trackMap(k);
        const keys = filter === "pinned" ? Object.keys(tr) : [...inst.keys()];
        for (const key of keys) {
          const segs = key.split("\n").filter(Boolean);
          if (segs.length < 2 || isSysPath(segs) || isShellPath(segs)) continue;
          const id = segs.join("/");
          if (!entries.has(id)) entries.set(id, { segs, id, source: "eus" });
        }
      } else {
        const topNames = await k.ledger.childrenOf(["hub"]).catch(() => []);
        const sysTop = ((window.LT && LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"])[1] || "sys";
        for (const n of topNames) {
          if (!n || n.startsWith(".") || n === sysTop) continue;
          const segs = ["hub", n];
          if (isShellPath(segs)) continue;
          const id = segs.join("/");
          if (!entries.has(id)) entries.set(id, { segs, id, source: "eus" });
        }
        for (const segs of await managedPaths(k)) {
          const id = segs.join("/");
          if (!entries.has(id)) entries.set(id, { segs, id, source: "eus" });
        }
      }
    }

    let cands = [...entries.values()];
    if (filter && EXTRA_SOURCES.has(filter)) cands = cands.filter((c) => c.source === filter);
    if (q) cands = cands.filter((c) => c.id.toLowerCase().includes(q) || (c.extRow && c.extRow.name.toLowerCase().includes(q)));

    // Cheap sort before materializing when sorting by name/id!
    const deepFilter = filter && !["installed", "pinned", ...EXTRA_SOURCES.keys()].includes(filter);
    const deepSort = sort && sort !== "name";
    if (!deepFilter && !deepSort) {
      cands.sort((a, b) => a.id.localeCompare(b.id));
      const total = cands.length;
      let startIdx = 0;
      if (after) {
        const idx = cands.findIndex((c) => c.id === after);
        if (idx >= 0) startIdx = idx + 1;
      }
      const slice = cands.slice(startIdx, startIdx + limit);
      const items = [];
      for (const c of slice) items.push(c.extRow || await buildStatusRow(k, c.segs, { fast: total > 200 || o.fast === true }));
      const next = startIdx + limit < total ? slice[slice.length - 1].id : null;
      return { items, total, next, summary: liveSummary(k) };
    }

    // Deep filter or deep sort (materialize rows; cap scan cleanly)
    const mat = [];
    for (const c of cands) {
      const r = c.extRow || await buildStatusRow(k, c.segs, { fast: cands.length > 200 });
      if (filter === "updates" && !(r.newest.behind > 0)) continue;
      if (filter === "downloading" && r.phase !== "downloading") continue;
      if (filter === "backed" && !r.backed.mine) continue;
      if (filter === "paused" && r.phase !== "paused") continue;
      if (filter === "failed" && r.phase !== "failed") continue;
      mat.push(r);
    }
    if (sort === "size") mat.sort((a, b) => (b.bytes - a.bytes) || a.id.localeCompare(b.id));
    else if (sort === "behind") mat.sort((a, b) => (b.newest.behind - a.newest.behind) || a.id.localeCompare(b.id));
    else if (sort === "votes") mat.sort((a, b) => (b.newest.votes - a.newest.votes) || a.id.localeCompare(b.id));
    else if (sort === "recent") mat.sort((a, b) => ((b.last ? b.last.at : 0) - (a.last ? a.last.at : 0)) || a.id.localeCompare(b.id));
    else mat.sort((a, b) => a.id.localeCompare(b.id));

    const total = mat.length;
    let startIdx = 0;
    if (after) {
      const idx = mat.findIndex((r) => r.id === after);
      if (idx >= 0) startIdx = idx + 1;
    }
    const items = mat.slice(startIdx, startIdx + limit);
    const next = startIdx + limit < total ? items[items.length - 1].id : null;
    return { items, total, next, summary: liveSummary(k) };
  }

  // ---- Pre-action pkg.plan({ path, action, ... }) -------------------------------------------
  async function pkgPlan(k, p) {
    const o = obj(p);
    const segs = toSegs(o.path);
    let action = String(o.action || "").trim().toLowerCase();
    if (action === "keep-all-offline") action = "keep-offline";
    if (!segs.length || !action) throw new Error("pkg.plan requires path and action");
    if (!isHostOrHub(o.by) && !samePath(o.by, segs)) throw deniedErr("sandboxed app may only plan for its own path");

    for (const [sid, prov] of EXTRA_SOURCES.entries()) {
      if (typeof prov.plan === "function") {
        const ext = await prov.plan(k, segs, action, o).catch(() => null);
        if (ext) return Object.assign({ ok: true, source: sid, path: segs, action }, ext);
      }
    }

    const row = await buildStatusRow(k, segs, { fast: false });
    const key = segs.join("\n");
    const owners = await blobRefOwners(k, key);
    const { files } = await filesOf(k, segs, !!o.tree).catch(() => ({ files: [] }));
    const sharedWithKeys = new Set();
    let unsharedHeldBytes = 0;
    for (const f of files) {
      if (owners.has(f.hash)) {
        for (const okKey of owners.get(f.hash)) sharedWithKeys.add(okKey);
      } else if (await k.blobs.has(f.hash)) {
        const b = await k.blobs.get(f.hash).catch(() => null);
        unsharedHeldBytes += (b && b.length) || f.size || 0;
      }
    }
    const sharedWith = [...sharedWithKeys].map((x) => x.split("\n"));
    const savedBytes = row.disk.saved;

    let bytesToFetch = 0, bytesFreed = 0, savedDataKept = true, voteChanged = false, voteAction = "none";
    let askCodes = [], undoable = false, undoAction = null, allowed = true, reason = "";

    if (action === "install" || action === "get-now" || action === "resume" || action === "keep-offline") {
      bytesToFetch = Math.max(0, row.bytes - row.got);
      undoable = action === "install" && !row.installed;
      undoAction = undoable ? "remove" : (action === "resume" ? "pause" : null);
    } else if (action === "open-ready") {
      bytesToFetch = Math.max(0, row.startBytes - row.startGot);
    } else if (action === "pause") {
      undoable = true; undoAction = "resume";
    } else if (action === "cancel") {
      bytesFreed = Math.max(0, row.got - row.disk.program);
    } else if (action === "switch") {
      bytesToFetch = Math.max(0, row.bytes - row.got);
      askCodes = row.askCodes;
      undoable = true; undoAction = "rollback";
      if (row.newest.needsAbi) { allowed = false; reason = "abi"; }
    } else if (action === "back") {
      voteChanged = true; voteAction = "back";
      undoable = true; undoAction = "unback";
      if (!isHostOrHub(o.by)) { allowed = false; reason = "host-only"; }
    } else if (action === "unback") {
      voteChanged = true; voteAction = "unback";
      undoable = true; undoAction = "back";
      if (!isHostOrHub(o.by)) { allowed = false; reason = "host-only"; }
    } else if (action === "pin") {
      undoable = true; undoAction = "unpin";
    } else if (action === "unpin") {
      undoable = true; undoAction = "pin";
    } else if (action === "rollback") {
      allowed = row.can.includes("rollback");
      if (!allowed) reason = "no-previous";
      undoable = allowed; undoAction = allowed ? "switch" : null;
    } else if (action === "remove") {
      bytesFreed = unsharedHeldBytes;
      savedDataKept = true;
      voteChanged = false;
      undoable = true; undoAction = "install";
    } else if (action === "remove-data") {
      bytesFreed = savedBytes;
      savedDataKept = false;
      voteChanged = false;
      undoable = false; undoAction = null;
    } else {
      allowed = false; reason = "unknown-action";
    }

    return {
      ok: allowed,
      path: segs,
      action,
      allowed,
      reason,
      startBytes: row.startBytes,
      bytesSoFar: row.got,
      totalBytes: row.bytes,
      bytesToFetch,
      bytesFreed,
      sharedWith,
      savedDataKept,
      savedDataBytes: savedBytes,
      voteChanged,
      voteAction,
      askCodes,
      undoable,
      undoAction,
    };
  }

  // ---- Crash-safe Inflight Persistence & Unified performAction / pkgAct ---------------------
  async function setInflight(k, key, rec) {
    const cur = obj(await k.local.get(INFLIGHT_KEY).catch(() => null));
    if (rec) cur[key] = rec;
    else delete cur[key];
    await k.local.set(INFLIGHT_KEY, cur).catch(() => null);
  }

  async function resumeInflight(k) {
    const cur = obj(await k.local.get(INFLIGHT_KEY).catch(() => null));
    const keys = Object.keys(cur);
    let resumed = 0;
    for (const key of keys) {
      const rec = obj(cur[key]);
      const segs = toSegs(rec.path || key.split("\n"));
      const action = String(rec.action || "");
      if (!segs.length || !action) { await setInflight(k, key, null); continue; }
      if (["install", "get-now", "resume", "switch"].includes(action)) {
        await performAction(k, segs, action, Object.assign({}, obj(rec.opts), { byAuto: true, reason: "resume-after-crash" })).catch(() => null);
        resumed++;
      } else {
        await setInflight(k, key, null);
      }
    }
    return { resumed };
  }

  async function performAction(k, segsIn, actionIn, opts = {}) {
    const segs = toSegs(segsIn);
    const key = segs.join("\n");
    let action = String(actionIn || "").trim().toLowerCase();
    if (action === "keep-all-offline") action = "keep-offline";
    const byApp = opts.by;
    const actor = opts.byAuto ? "auto" : "me";

    // Strict host rules!
    if ((action === "back" || action === "unback") && !isHostOrHub(byApp)) {
      throw deniedErr("no sandboxed app may back or unback in your name");
    }
    if (action !== "open-ready" && !opts.byAuto && !isHostOrHub(byApp)) {
      if (!samePath(byApp, segs) || ["switch", "remove", "remove-data", "pin", "unpin"].includes(action)) {
        if (!(await confirmFor(byApp, `wants to run "${action}" on /${segs.join("/")}.`))) throw new Error("cancelled");
      }
    }

    // Delegate to registered external source if it owns this path (logging into the SAME journal!)
    for (const [sid, prov] of EXTRA_SOURCES.entries()) {
      if (typeof prov.act === "function") {
        let ext = null;
        try { ext = await prov.act(k, segs, action, opts); }
        catch (e) {
          if (e && e.code && e.code !== "not_owner") throw e;
          throw e;
        }
        if (ext) {
          if (ext.ok !== false && action !== "open-ready") {
            await logActivity(k, {
              path: segs,
              action: ext.action || action,
              by: actor,
              reason: opts.reason || sid,
              fromHash: ext.fromHash,
              toHash: ext.toHash || ext.hash,
              bytes: ext.bytesFreed != null ? ext.bytesFreed : ext.bytes,
              undo: ext.undo || null,
            });
          }
          emitStatus(k, segs);
          return Object.assign({ ok: true, source: sid, path: segs, action }, ext);
        }
      }
    }

    return withPathLock(k, segs, async () => {
      const durable = ["install", "get-now", "resume", "switch"].includes(action);
      if (durable) await setInflight(k, key, { path: segs, action, opts: { hash: opts.hash, tree: !!opts.tree }, at: nowMs(k) });
      try {
        const s = state(k);
        const cfg = await loadSettings(k);

        if (action === "install" || action === "get-now" || action === "resume" || action === "keep-offline") {
          const pausedMap = await loadPaused(k);
          if (pausedMap[key]) { delete pausedMap[key]; await savePaused(k, pausedMap); }

          const tr = (await trackMap(k))[key] || null;
          const target = await resolveCommunityTarget(k, segs, tr);
          const toMeta = target && target.meta ? obj(await k.blobs.getJSON(target.meta).catch(() => null)) : {};
          const tree = !!opts.tree || action === "keep-offline";

          if (action === "install" && typeof k.install === "function" && !isShellPath(segs) && !isSysPath(segs)) {
            const name = String(opts.name || toMeta.name || segs[segs.length - 1]).slice(0, 80);
            await k.install({ path: segs, name, shelf: opts.shelf }).catch(() => null);
          }

          await markKept(k, segs, tree);
          const meas = target ? await measureStartAndFull(k, segs, target, toMeta) : null;
          const forceWifi = opts.wifi === false || opts.wifiOnly === false || action === "get-now" || action === "keep-offline";

          if (meas && !meas.complete) {
            const blockedBy = forceWifi ? "" : backgroundBlockedReason(k, cfg, meas.bytes);
            if (blockedBy && !opts.byAuto && action !== "install") {
              emitStatus(k, segs);
              return { ok: true, path: segs, action, blocked: blockedBy === "metered" ? "wifi" : blockedBy, openable: meas.openable, bytes: meas.bytes, got: meas.got };
            }
            // Fast first install: queue ordered start-set at high priority FIRST, rest in background!
            if (meas.missingStart.length) await queueDownload(k, meas.missingStart, true);
            if (meas.missingRest.length) await queueDownload(k, meas.missingRest, action === "get-now");
          }
          if (k.port && typeof k.port.need === "function" && (!meas || !meas.complete)) {
            const ent = await entriesOf(k, segs, tree).catch(() => [{ path: segs, tree }]);
            for (const e of ent) {
              await Promise.race([
                k.port.need(e.path, e.tree ? { subtree: true } : {}).catch(() => null),
                new Promise((r) => unref(setTimeout(r, 30))),
              ]);
            }
          }

          if (target && target.hash) {
            const actAll = await activeMap(k);
            if (!actAll[key] || !actAll[key].hash) {
              if (meas && meas.openable) {
                await commitSwitch(k, segs, target, toMeta, meas.allFiles, null, false);
              } else if (!actAll[key]) {
                // Pin chosen publisher hands before first download finishes so restart/race cannot swap publishers.
                actAll[key] = { hash: "", meta: "", version: "", at: nowMs(k), files: {}, by: await handsOf(k, segs, target.hash), fileBy: {} };
                await saveActive(k, actAll);
              }
            }
          }

          await logActivity(k, {
            path: segs, action, by: actor, reason: opts.reason || action,
            toHash: target && target.hash, bytes: meas ? meas.bytes : 0,
            undo: action === "install" ? { path: segs, action: "remove" } : (action === "resume" ? { path: segs, action: "pause" } : null),
          });
          if (cfg.diskBudgetBytes > 0) await enforceDiskBudget(k).catch(() => null);
          emitStatus(k, segs);
          return { ok: true, path: segs, action, openable: !!(meas && meas.openable), complete: !!(meas && meas.complete), bytes: meas ? meas.bytes : 0, got: meas ? meas.got : 0 };
        }

        if (action === "open-ready") {
          const tr = (await trackMap(k))[key] || null;
          const target = await resolveCommunityTarget(k, segs, tr);
          const toMeta = target && target.meta ? obj(await k.blobs.getJSON(target.meta).catch(() => null)) : {};
          const meas = target ? await measureStartAndFull(k, segs, target, toMeta) : { openable: false, missingStart: [], bytes: 0, got: 0, startBytes: 0, startGot: 0 };
          if (!meas.openable && meas.missingStart.length) await queueDownload(k, meas.missingStart, true);
          return { ok: true, path: segs, action, openable: meas.openable, missingStart: meas.missingStart.length, bytes: meas.bytes, got: meas.got, startBytes: meas.startBytes, startGot: meas.startGot };
        }

        if (action === "pause") {
          const cur = await progress(k, segs);
          if (k.port) for (const e of cur.entries) await k.port.clearNeed(e.path).catch(() => null);
          const rec = s.recs.get(key);
          if (rec && rec.lastFiles && rec.lastFiles.length) cancelCandidateNeeds(k, rec.lastFiles);
          const pausedMap = await loadPaused(k);
          pausedMap[key] = { at: nowMs(k), why: opts.reason || "user" };
          await savePaused(k, pausedMap);
          await logActivity(k, { path: segs, action: "pause", by: actor, reason: opts.reason || "user", undo: { path: segs, action: "resume" } });
          emitStatus(k, segs);
          return { ok: true, path: segs, action: "pause" };
        }

        if (action === "cancel") {
          const cur = await progress(k, segs);
          if (k.port) for (const e of cur.entries) await k.port.clearNeed(e.path).catch(() => null);
          const rec = s.recs.get(key);
          if (rec && rec.lastFiles && rec.lastFiles.length) cancelCandidateNeeds(k, rec.lastFiles);
          const tree = !!(await keptOf(k, segs) || {}).tree;
          for (const f of (await filesOf(k, segs, tree)).files) {
            if (!(await k.blobs.has(f.hash))) await k.blobs.clearPartial(f.hash).catch(() => null);
          }
          const pausedMap = await loadPaused(k);
          delete pausedMap[key];
          await savePaused(k, pausedMap);
          await logActivity(k, { path: segs, action: "cancel", by: actor, reason: opts.reason || "user", undo: null });
          emitStatus(k, segs);
          return { ok: true, path: segs, action: "cancel" };
        }

        if (action === "switch") {
          const actAll = await activeMap(k);
          const prevAct = actAll[key] || null;
          let target = null;
          if (opts.hash) {
            target = await claimForHash(k, segs, String(opts.hash).toLowerCase());
            if (!target && (await k.blobs.has(String(opts.hash).toLowerCase()))) {
              target = { hash: String(opts.hash).toLowerCase(), meta: opts.meta || "", votes: 0 };
            }
            if (!target) throw new Error("version not found");
          } else {
            const tr = (await trackMap(k))[key] || null;
            target = await resolveCommunityTarget(k, segs, tr);
            if (!target || !target.hash) throw new Error("no target version");
          }
          const toMeta = target.meta ? obj(await k.blobs.getJSON(target.meta).catch(() => null)) : {};
          const { files } = await closureFilesFor(k, segs, target, toMeta);
          const meas = await measureClosure(k, files);
          if (!meas.complete) {
            await queueDownload(k, meas.missing, true);
            emitStatus(k, segs);
            return { ok: true, path: segs, action: "switch", pending: true, bytes: meas.bytes, got: meas.got };
          }
          // Unpin hash if switching explicitly to a different hash
          const tMap = await trackMap(k);
          if (tMap[key] && tMap[key].hash && tMap[key].hash !== target.hash) {
            delete tMap[key];
            s.track = tMap;
            await k.local.set(TRACK, tMap).catch(() => null);
          }
          await commitSwitch(k, segs, target, toMeta, files, prevAct, !!opts.remount);
          await logActivity(k, {
            path: segs, action: "switch", by: actor, reason: opts.reason || "user",
            fromHash: prevAct && prevAct.hash, toHash: target.hash,
            undo: prevAct && prevAct.hash ? { path: segs, action: "rollback" } : null,
          });
          emitStatus(k, segs);
          return { ok: true, path: segs, action: "switch", hash: target.hash, version: String(toMeta.version || "") };
        }

        if (action === "rollback") {
          const actAll = await activeMap(k);
          const cur = actAll[key];
          const stack = cur && Array.isArray(cur.prevStack) && cur.prevStack.length
            ? cur.prevStack.slice()
            : (cur && cur.prevGood && cur.prevGood.hash ? [cur.prevGood] : []);
          if (!stack.length) throw new Error("no previous version to roll back to");
          const prev = stack.shift();
          const fromHash = cur.hash;
          actAll[key] = {
            hash: prev.hash,
            meta: prev.meta || "",
            version: prev.version || "",
            at: nowMs(k),
            files: prev.files || {},
            by: (prev.by && prev.by.length) ? prev.by : cur.by,
            fileBy: prev.fileBy || cur.fileBy || {},
            prevGood: stack[0] || null,
            prevStack: stack,
          };
          await saveActive(k, actAll);
          if (opts.remount && window.LT && LT.Sandbox && typeof LT.Sandbox.remountApp === "function") {
            await LT.Sandbox.remountApp(k, segs).catch(() => null);
          }
          await logActivity(k, {
            path: segs, action: "rollback", by: actor, reason: opts.reason || "user",
            fromHash, toHash: prev.hash,
            undo: fromHash ? { path: segs, action: "switch", hash: fromHash } : null,
          });
          emitStatus(k, segs);
          return { ok: true, path: segs, action: "rollback", hash: prev.hash, version: prev.version || "" };
        }

        if (action === "back") {
          let hash = opts.hash ? String(opts.hash).toLowerCase() : "";
          let metaHash = opts.meta || "";
          if (!hash) {
            const tr = (await trackMap(k))[key] || null;
            const target = await resolveCommunityTarget(k, segs, tr);
            if (!target || !target.hash) throw new Error("no version to back");
            hash = target.hash;
            metaHash = target.meta || "";
          } else if (!metaHash) {
            const c = await claimForHash(k, segs, hash);
            if (c && c.meta) metaHash = c.meta;
          }
          if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("bad hash");
          await k.db.endorse(segs, hash, metaHash);
          s.rising = null;
          await logActivity(k, {
            path: segs, action: "back", by: actor, reason: opts.reason || "user",
            toHash: hash, undo: { path: segs, action: "unback" },
          });
          emitStatus(k, segs);
          return { ok: true, path: segs, action: "back", hash };
        }

        if (action === "unback") {
          // Withdraw ONLY my public claim on this exact node; never uninstalls or deletes blobs!
          const me = String((k.id && k.id.pubHex) || "").toLowerCase();
          const prevMine = (await k.ledger.at(segs).catch(() => [])).filter((c) => c && c.hash && String(c.pub).toLowerCase() === me).sort((a, b) => b.ts - a.ts)[0] || null;
          await k.db.remove(segs, { tree: false });
          s.rising = null;
          await logActivity(k, {
            path: segs, action: "unback", by: actor, reason: opts.reason || "user",
            fromHash: prevMine && prevMine.hash,
            undo: prevMine && prevMine.hash ? { path: segs, action: "back", hash: prevMine.hash, meta: prevMine.meta || "" } : null,
          });
          emitStatus(k, segs);
          return { ok: true, path: segs, action: "unback" };
        }

        if (action === "pin") {
          const map = await trackMap(k);
          const prev = map[key] ? Object.assign({}, map[key]) : null;
          const hash = opts.hash ? String(opts.hash).toLowerCase() : "";
          const pub = opts.pub ? String(opts.pub).toLowerCase() : "";
          if (hash && !/^[0-9a-f]{64}$/.test(hash)) throw new Error("bad hash");
          if (pub && !/^[0-9a-f]{64}$/.test(pub)) throw new Error("bad pub");
          if (!hash && !pub) throw new Error("pin needs hash or pub");
          const matched = (await validClaimsAt(k, segs)).find((c) => c.hash && ((hash && c.hash === hash) || (!hash && String(c.pub).toLowerCase() === pub)));
          const heldLocally = !matched && hash ? await k.blobs.has(hash) : false;
          if (!matched && !heldLocally) throw new Error("nobody signed that version here");
          const entry = { at: nowMs(k) };
          if (hash) entry.hash = hash;
          if (hash && matched && matched.meta) entry.meta = matched.meta;
          else if (hash && opts.meta) entry.meta = opts.meta;
          if (pub) entry.pub = pub;
          map[key] = entry;
          s.track = map;
          s.rising = null;
          await k.local.set(TRACK, map);
          if (k.port) for (const e of (await progress(k, segs)).entries) k.port.need(e.path, e.tree ? { subtree: true } : {}).catch(() => null);
          await logActivity(k, {
            path: segs, action: "pin", by: actor, reason: opts.reason || "user",
            toHash: hash || undefined,
            undo: prev ? { path: segs, action: "pin", hash: prev.hash, pub: prev.pub } : { path: segs, action: "unpin" },
          });
          emitStatus(k, segs);
          return Object.assign({ ok: true, path: segs, action: "pin" }, entry);
        }

        if (action === "unpin") {
          const map = await trackMap(k);
          const prev = map[key] ? Object.assign({}, map[key]) : null;
          delete map[key];
          s.track = map;
          s.rising = null;
          await k.local.set(TRACK, map);
          await logActivity(k, {
            path: segs, action: "unpin", by: actor, reason: opts.reason || "user",
            fromHash: prev && prev.hash,
            undo: prev ? { path: segs, action: "pin", hash: prev.hash, pub: prev.pub } : null,
          });
          emitStatus(k, segs);
          return { ok: true, path: segs, action: "unpin", off: true };
        }

        if (action === "remove") {
          // Stop downloads, take off Start (NEVER revokeProgram / withdraw public vote!), clear active/track/kept,
          // and delete ONLY unshared blobs (never touching blobs shared with other installed programs or user saved data!).
          const cur = await progress(k, segs);
          if (k.port) for (const e of cur.entries) await k.port.clearNeed(e.path).catch(() => null);
          const rec = s.recs.get(key);
          if (rec && rec.lastFiles && rec.lastFiles.length) cancelCandidateNeeds(k, rec.lastFiles);

          const owners = await blobRefOwners(k, key);
          const tree = !!(await keptOf(k, segs) || {}).tree;
          const { files } = await filesOf(k, segs, tree).catch(() => ({ files: [] }));
          let bytesFreed = 0;
          for (const f of files) {
            if (owners.has(f.hash)) continue; // Shared with another installed program -> KEEP!
            if (await k.blobs.has(f.hash)) {
              const b = await k.blobs.get(f.hash).catch(() => null);
              bytesFreed += (b && b.length) || f.size || 0;
              await k.blobs.del(f.hash).catch(() => null);
            }
          }
          // Clear kept, active, track, paused
          const kept = obj(await k.local.get(KEPT).catch(() => null));
          delete kept[key];
          await k.local.set(KEPT, kept).catch(() => null);
          const actAll = await activeMap(k);
          delete actAll[key];
          await saveActive(k, actAll);
          const tMap = await trackMap(k);
          if (tMap[key]) { delete tMap[key]; s.track = tMap; await k.local.set(TRACK, tMap).catch(() => null); }
          const pausedMap = await loadPaused(k);
          if (pausedMap[key]) { delete pausedMap[key]; await savePaused(k, pausedMap); }

          // Take off Start menu WITHOUT del/revokeProgram (vote stays intact!)
          if (!opts.keepStart && typeof k.uninstall === "function") {
            await k.uninstall(segs, { del: false }).catch(() => null);
          }

          await logActivity(k, {
            path: segs, action: opts.isEvict ? "evict" : "remove", by: actor, reason: opts.reason || "user",
            bytes: bytesFreed, undo: { path: segs, action: "install" },
          });
          emitStatus(k, segs);
          return { ok: true, path: segs, action: opts.isEvict ? "evict" : "remove", bytesFreed, voteChanged: false, savedDataKept: true };
        }

        if (action === "remove-data") {
          // Delete ONLY this user's own saved app data & local usage/history; public vote stays intact!
          const leaf = segs[segs.length - 1];
          let bytesFreed = await savedDataSizeOf(k, segs);
          if (leaf && k.appStatePath && k.db && typeof k.db.remove === "function") {
            await k.db.remove(k.appStatePath(leaf), { tree: true }).catch(() => null);
          }
          const u = await usage(k);
          delete u[segs.join("/")];
          await k.local.set(USAGE, u).catch(() => null);
          const h = await history(k);
          delete h[segs.join("/")];
          await k.local.set(HISTORY, h).catch(() => null);
          await logActivity(k, {
            path: segs, action: "remove-data", by: actor, reason: opts.reason || "user",
            bytes: bytesFreed, undo: null,
          });
          emitStatus(k, segs);
          return { ok: true, path: segs, action: "remove-data", bytesFreed, voteChanged: false, savedDataKept: false };
        }

        throw new Error("unknown pkg action: " + action);
      } finally {
        if (durable) await setInflight(k, key, null);
      }
    });
  }

  async function pkgAct(k, p) {
    const o = obj(p);
    const action = String(o.action || "").trim().toLowerCase();
    if (!action) throw new Error("pkg.act requires action");

    // Undo an entry from pkg.activity
    if (action === "undo") {
      if (!isHostOrHub(o.by) && !(await confirmFor(o.by, "wants to undo a Hub action."))) throw new Error("cancelled");
      const list = await loadActivity(k);
      const entry = list.find((e) => e.id === String(o.id || ""));
      if (!entry || !entry.undo) throw new Error("nothing to undo");
      if (entry.undone) return { ok: true, alreadyUndone: true, id: entry.id };
      const u = entry.undo;
      const res = await performAction(k, u.path, u.action, Object.assign({}, u, { by: o.by, reason: "undo:" + entry.id }));
      entry.undone = true;
      await k.local.set(ACTIVITY_KEY, list).catch(() => null);
      return Object.assign({ ok: true, undone: entry.id }, res);
    }

    // Batch paths
    if (Array.isArray(o.paths)) {
      const results = [];
      for (const rawP of o.paths) {
        const segs = toSegs(rawP);
        try {
          const r = await performAction(k, segs, action, o);
          results.push(r);
        } catch (e) {
          results.push({ ok: false, path: segs, action, error: String((e && e.message) || e) });
        }
      }
      return { ok: results.every((r) => r.ok), action, results };
    }

    const segs = toSegs(o.path);
    if (!segs.length) throw new Error("pkg.act requires path or paths");
    return performAction(k, segs, action, o);
  }

  /** Registration point for additional package sources (e.g. core/github.js) feeding into pkg.status/plan/act. */
  function registerSource(id, provider) {
    const sid = String(id || "").trim().toLowerCase();
    if (!sid || !provider || typeof provider !== "object") throw new Error("registerSource requires id and provider");
    EXTRA_SOURCES.set(sid, provider);
    return () => { if (EXTRA_SOURCES.get(sid) === provider) EXTRA_SOURCES.delete(sid); };
  }

  function mount(k) {
    if (k.db) k.db.track = (segs, v) => lensTrack(k, segs, v);
    trackMap(k).catch(() => null);
    activeMap(k).catch(() => null);
    policyStore(k).catch(() => null);
    badMap(k).catch(() => null);
    loadSettings(k).catch(() => null);
    loadActivity(k).catch(() => null);
    loadPaused(k).catch(() => null);
    resumeInflight(k).catch(() => null);
    const s = state(k);
    if (k.db && typeof k.db.watch === "function") {
      k.db.watch(["hub"], (path, _pub, rec) => {
        const ps = String(path || "");
        if (!ps || ps === "hub" || ps.startsWith("hub\nsys\n") || ps === "hub\nsys") return;
        const segs = ps.split("\n").filter(Boolean);
        if (segs.length < 2) return;
        if (segs[segs.length - 1] === ".cosign") s.rising = null;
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
            if (ps === rk || ps.startsWith(rk + "\n")) { scheduleReconcile(k, r); emitStatus(k, r); }
          }
        }).catch(() => null);
      });
    }
    if (k.on) {
      k.on("sync.progress", () => {
        for (const rec of s.recs.values()) {
          if (rec.state === "downloading") { scheduleReconcile(k, rec.path); emitStatus(k, rec.path); }
        }
      });
      k.on("install", () => { if (s.settings) applySettingsToPort(k, s.settings); });
      k.on("config", () => { if (s.settings) applySettingsToPort(k, s.settings); });
      k.on("identity", () => {
        if (s.checkT) clearInterval(s.checkT);
        if (s.statusT) clearTimeout(s.statusT);
        for (const t of s.debounce.values()) clearTimeout(t);
        s.debounce.clear();
        S.delete(k);
      });
    }
    s.checkT = unref(setInterval(() => { tickUpdates(k).catch(() => null); }, s.cfg.checkMs));

    k.svc("pkg", {
      status: (p) => pkgStatus(k, p),
      plan: (p) => pkgPlan(k, p),
      act: (p) => pkgAct(k, p),
      activity: (p) => pkgActivity(k, p),
      settings: (p) => pkgSettings(k, p),
      info: (p) => info(k, obj(p).path || p),
      icon: (p) => icon(k, obj(p).path || p),
      children: (p) => children(k, obj(p).path || p),
      progress: (p) => progress(k, obj(p).path || p, obj(p)),
      get: (p) => get(k, obj(p).path || p, obj(p)),
      keep: (p) => get(k, obj(p).path || p, obj(p)),
      pause: (p) => pause(k, obj(p).path || p, obj(p)),
      resume: (p) => get(k, obj(p).path || p, obj(p)),
      cancel: (p) => cancel(k, obj(p).path || p, obj(p)),
      remove: (p) => remove(k, obj(p).path || p, obj(p)),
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
      _hint: "Coherent Hub engine: single status row (codes only), pre-action plan, batch act, visible activity journal with undo, expert local settings & safe LRU eviction",
      status: { hint: "unified paged program status {path?|paths?|q?, filter?, sort?, limit?, after?} -> {items, total, next, summary} (codes only)", sig: "<json>", readOnly: true },
      plan: { hint: "preview an action before running {path, action, ...} -> bytesToFetch, bytesFreed, sharedWith, savedDataKept, voteChanged, askCodes, undoable", sig: "<json>", readOnly: true },
      act: { hint: "execute one or batch actions {path|paths, action: install|open-ready|get-now|keep-offline|pause|resume|cancel|switch|back|unback|pin|unpin|rollback|remove|remove-data|undo}", sig: "<json>" },
      activity: { hint: "local journal of automatic and user actions + live summary {since?, limit?}", sig: "<json>", readOnly: true },
      settings: { hint: "device-local expert controls {downCapBps?, upCapBps?, maxConcurrent?, sources?, sourceOrder?, allowedHours?, metered?, diskBudgetBytes?, keepOld?}", sig: "<json>" },
      info: { hint: "name, description, version, icon, child apps, my usage {path}", sig: "<json>", readOnly: true },
      icon: { hint: "icon as a data URL {path}", sig: "<json>", readOnly: true },
      children: { hint: "child apps under a program {path}", sig: "<json>", readOnly: true },
      progress: { hint: "closure entries, signed size, held bytes, per file, where bytes came from {path, tree?}", sig: "<json>", readOnly: true },
      get: { hint: "fetch the closure: body + .icon + signed meta.need (resumable). Large items wait for Wi-Fi {path}", sig: "<json>" },
      keep: { hint: "Keep offline: the closure, or everything under the node with tree:true {path, tree?}", sig: "<json>" },
      pause: { hint: "stop fetching; partial bytes stay {path}", sig: "<json>" },
      resume: { hint: "continue a paused fetch {path}", sig: "<json>" },
      cancel: { hint: "stop fetching and drop partial bytes {path}", sig: "<json>" },
      remove: { hint: "delete unshared downloaded bytes; signed claim and saved data stay {path}", sig: "<json>" },
      storage: { hint: "installed and kept items, sizes, and source", sig: "", readOnly: true },
      wifi: { hint: "Wi-Fi only for items over min bytes {on, min?}", sig: "<json>" },
      usage: { hint: "how often each program was opened here (device-local)", sig: "", readOnly: true },
      track: { hint: "try a version here only: {path, hash} pins one, {path, pub} follows a signer, {path, off:true} back to main, {path} reads, {} lists", sig: "<json>" },
      versions: { hint: "every version of one node: mainstream and rising exclude the ABI builtin, plus what I backed and ran {path}", sig: "<json>", readOnly: true },
      rising: { hint: "versions backed in the last {days:40} that are not the main one yet, by votes; pioneers {days?, limit?, under?, fresh?}", sig: "<json>", readOnly: true },
      publish: { hint: "sign a program from your workspace onto /hub {path, from|source, name, version, description?, notes?, shelf?, icon?, payload?, need?}; payload adds .pkg/** to need; you confirm unless Hub asks", sig: "<json>" },
      updates: { hint: "per-app update status {path?} -> [{path, from, to, behind, bytes, got, state, sources, needsAbi, morePower, askCodes}]", sig: "<json>", readOnly: true },
      update: { hint: "act on an app update {path, now|later|useOld|skip}", sig: "<json>" },
      updatePolicy: { hint: "read or set auto-update policy {path?, auto|ask|off}", sig: "<json>" },
      launchCheck: { hint: "launcher status when opening an app {path} -> outdated, canRunOld, progress, state", sig: "<json>", readOnly: true },
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Pkg: {
      mount, noteRun, isShellPath, noteCrash, onGuestClosed, checkMorePower, powerCodes, powerWords,
      status: pkgStatus, plan: pkgPlan, act: pkgAct, activity: pkgActivity, settings: pkgSettings,
      registerSource, emitStatus,
      updates, update: updateAction, updatePolicy, launchCheck,
      _tick: tickUpdates,
      _reconcile: reconcilePath,
      _resumeInflight: resumeInflight,
      _setClock: (k, fn) => { state(k).clock = fn; },
      _setConfig: (k, patch) => { Object.assign(state(k).cfg, obj(patch)); },
      _mockRunning: (k, path, info) => {
        const key = toSegs(path).join("\n");
        if (info == null) state(k).mockRun.delete(key);
        else state(k).mockRun.set(key, info);
      },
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
