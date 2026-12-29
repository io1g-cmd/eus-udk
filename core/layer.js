// core/layer.js — object-declared divisions (facets, levels, contained parts, belonging) and
// layered tree/slot views over matters and rounds. Declarations live at <path>/.layer (signed
// JSON, eus.layer/1) and personal divisions at activity/<me>/layer/<sha>.
(function __lt_core_layer() {
  const LAYER_SEG = ".layer";
  const LAYER_V = "eus.layer/1";
  const MAX_FACETS = 12;
  const MAX_LEVELS = 12;
  const MAX_PARTS = 200;
  const MAX_VALUES = 200;
  const MAX_DEPTH = 64;
  const BODY_MAX = 32768;
  const SLICE_MS = 12;
  const FACT_BUDGET_READS = 2000;
  const BAD_SEG = new Set(["__proto__", "constructor", "prototype", ".", ".."]);
  const FACET_ID_RE = /^[a-z0-9._-]{1,48}$/i;
  const TIME_UNITS = new Set(["day", "week", "month"]);
  const STATES = ["open", "mine", "done", "auto"];

  const L = () => window.LT;
  const U = () => L().U;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const str = (v, n) => String(v == null ? "" : v).trim().slice(0, n || 120);
  const keyOf = (segs) => segs.join("\n");
  const nowPerf = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
  const yieldSlice = () => new Promise((r) => setTimeout(r, 0));

  function toSegs(p) {
    const raw = Array.isArray(p) ? p : String(p == null ? "" : p).split(/[\n/]/);
    const out = [];
    for (const part of raw) {
      const s = String(part == null ? "" : part).trim();
      if (!s) continue;
      if (BAD_SEG.has(s) || s.includes("\n") || s.includes("/") || s.includes("\0") || s.includes("~") || s.length > 120) {
        throw new Error("invalid path segment: " + s.slice(0, 32));
      }
      out.push(s);
    }
    return out;
  }
  function safeSegs(p) { try { return toSegs(p); } catch { return null; } }
  function langText(v, max) {
    if (typeof v === "string") return v.trim().slice(0, max || 120);
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const out = Object.create(null);
      let n = 0;
      for (const [k, val] of Object.entries(v)) {
        if (n >= 12) break;
        if (!/^[a-z]{2}(-[a-z0-9]{2,8})?$/i.test(k) || typeof val !== "string") continue;
        out[k.toLowerCase()] = val.trim().slice(0, max || 120);
        n++;
      }
      if (n) return Object.assign({}, out);
    }
    return "";
  }
  function plainLabel(v) {
    if (typeof v === "string") return v;
    if (v && typeof v === "object") return String(v.en || v["zh-tw"] || v["zh-cn"] || Object.values(v)[0] || "");
    return "";
  }
  function decComp(s) { try { return decodeURIComponent(s); } catch { return s; } }

  // ---- ref parse / format -------------------------------------------------------------------
  function parse(ref) {
    const raw = String(ref == null ? "" : ref).trim();
    if (!raw) return { path: [], choices: [] };
    const parts = raw.split("~");
    const path = parts[0] ? toSegs(parts[0]) : [];
    const choices = [];
    for (let i = 1; i < parts.length && choices.length < MAX_DEPTH; i++) {
      const tok = parts[i];
      if (!tok) continue;
      const eq = tok.indexOf("=");
      if (eq <= 0) continue;
      const facet = decComp(tok.slice(0, eq)).trim();
      if (!FACET_ID_RE.test(facet) || BAD_SEG.has(facet)) continue;
      const value = decComp(tok.slice(eq + 1));
      choices.push({ facet, value });
    }
    return { path, choices };
  }
  function format(parsed) {
    if (typeof parsed === "string") return format(parse(parsed));
    const o = obj(parsed);
    const path = o.path ? toSegs(o.path) : [];
    let out = path.length ? "/" + path.join("/") : "";
    if (Array.isArray(o.choices)) {
      for (const c of o.choices.slice(0, MAX_DEPTH)) {
        if (!c || !FACET_ID_RE.test(String(c.facet || "")) || BAD_SEG.has(String(c.facet))) continue;
        out += "~" + encodeURIComponent(String(c.facet)) + "=" + encodeURIComponent(String(c.value == null ? "" : c.value));
      }
    }
    return out;
  }

  // ---- declaration normalization ------------------------------------------------------------
  function normBy(raw) {
    const b = obj(raw);
    if (b.seg !== undefined) {
      const n = Math.floor(Number(b.seg));
      if (!Number.isFinite(n) || n < 0 || n > 32) throw new Error("invalid seg level");
      return { seg: n };
    }
    if (b.fact !== undefined) {
      const key = str(b.fact, 64);
      if (!key || BAD_SEG.has(key)) throw new Error("invalid fact key");
      const out = { fact: key };
      if (Array.isArray(b.steps) && b.steps.length) {
        const nums = [...new Set(b.steps.map(Number).filter((x) => Number.isFinite(x)))].sort((a, c) => a - c).slice(0, 64);
        if (nums.length) out.steps = nums;
      }
      return out;
    }
    if (b.tag === true) return { tag: true };
    if (b.from === true) return { from: true };
    if (b.kind === true) return { kind: true };
    if (typeof b.time === "string" && TIME_UNITS.has(b.time)) return { time: b.time };
    if (b.part === true) return { part: true };
    throw new Error("invalid level.by");
  }
  function normNames(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    const out = Object.create(null);
    let n = 0;
    for (const [k, v] of Object.entries(raw)) {
      if (n >= 500) break;
      if (!k || BAD_SEG.has(k) || k.length > 160) continue;
      const lab = langText(v, 120);
      if (lab) { out[k] = lab; n++; }
    }
    return n ? out : undefined;
  }
  function normDecl(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("declaration must be object");
    if (JSON.stringify(raw).length > BODY_MAX) throw new Error("declaration too large");
    if (raw.v !== LAYER_V) throw new Error("unsupported layer version");
    const out = { v: LAYER_V, facets: [] };
    const lab = langText(raw.label, 120); if (lab) out.label = lab;
    const knd = langText(raw.kind, 64); if (knd) out.kind = knd;
    if (Array.isArray(raw.facets)) {
      const seen = new Set();
      for (const rf of raw.facets) {
        if (out.facets.length >= MAX_FACETS) break;
        const f = obj(rf);
        const id = str(f.id, 48);
        if (!FACET_ID_RE.test(id) || BAD_SEG.has(id) || seen.has(id)) continue;
        seen.add(id);
        const levels = [];
        if (Array.isArray(f.levels)) {
          for (const rl of f.levels) {
            if (levels.length >= MAX_LEVELS) break;
            const lv = obj(rl);
            let by; try { by = normBy(lv.by); } catch { continue; }
            const item = { by };
            const ll = langText(lv.label, 120); if (ll) item.label = ll;
            const nm = normNames(lv.names); if (nm) item.names = nm;
            levels.push(item);
          }
        }
        if (levels.length || id === "path") {
          const fo = { id, levels };
          const fl = langText(f.label, 120); if (fl) fo.label = fl;
          out.facets.push(fo);
        }
      }
    }
    if (Array.isArray(raw.parts)) {
      const parts = [];
      const seenRef = new Set();
      for (const rp of raw.parts) {
        if (parts.length >= MAX_PARTS) break;
        const p = obj(rp);
        let r; try { r = format(parse(p.ref)); } catch { continue; }
        if (!r || seenRef.has(r)) continue;
        seenRef.add(r);
        const item = { ref: r };
        const pl = langText(p.label, 120); if (pl) item.label = pl;
        parts.push(item);
      }
      if (parts.length) out.parts = parts;
    }
    if (raw.accepts && typeof raw.accepts === "object" && !Array.isArray(raw.accepts)) {
      const fr = str(raw.accepts.from, 48);
      if (fr && !BAD_SEG.has(fr)) out.accepts = { from: fr };
    }
    return out;
  }

  // ---- kernel state & declaration resolution ------------------------------------------------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        declVer: 1,
        trustVer: 1,
        declCache: new Map(),   // pathKey -> { ver, decl, declared, mine }
        treeCache: new Map(),   // cacheKey -> result
        dirCache: null,         // { ver, pubTags: Map<pub, Set<tag>>, pubName: Map<pub, string> }
        knownLayers: new Set(), // pathKey strings that have a .layer claim
        minePaths: new Map(),   // sha -> pathSegs
        unwatch: [],
      };
      S.set(k, s);
    }
    return s;
  }

  async function pathSha(segs) {
    return U().hex(await U().sha256(U().utf8(segs.join("/"))));
  }
  async function minePath(k, path) {
    const segs = Array.isArray(path) ? toSegs(path) : toSegs(path || "");
    const sha = await pathSha(segs);
    return [...k.trust.activityHome(), "layer", sha];
  }

  async function readDecl(k, segs) {
    const s = st(k);
    const pk = keyOf(segs);
    const cached = s.declCache.get(pk);
    if (cached && cached.ver === s.declVer) return cached;

    let decl = null, declared = false, mine = false;
    try {
      const mp = await minePath(k, segs);
      const rawMine = await k.db.resolveJSON(mp).catch(() => undefined);
      if (rawMine && typeof rawMine === "object") {
        decl = normDecl(rawMine);
        declared = true;
        mine = true;
      }
    } catch {}
    if (!decl) {
      try {
        const rawPub = await k.db.resolveJSON([...segs, LAYER_SEG]).catch(() => undefined);
        if (rawPub && typeof rawPub === "object") {
          decl = normDecl(rawPub);
          declared = true;
        }
      } catch {}
    }
    // Nobody says how everything divides: then by the things that do say what they are, or by path.
    if (!decl && !segs.length && s.knownLayers.size) {
      decl = { v: LAYER_V, facets: [
        { id: "things", label: { en: "Things", "zh-tw": "對象", "zh-cn": "对象" }, levels: [{ by: { part: true } }] },
        { id: "path", label: { en: "Path", "zh-tw": "路徑", "zh-cn": "路径" }, levels: [] },
      ] };
    }
    if (!decl) {
      decl = { v: LAYER_V, facets: [{ id: "path", label: "Path", levels: [] }] };
    } else if (!decl.facets.length) {
      decl = Object.assign({}, decl, { facets: [{ id: "path", label: "Path", levels: [] }] });
    }
    const entry = { ver: s.declVer, decl, declared, mine };
    if (s.declCache.size > 4096) s.declCache.clear();
    s.declCache.set(pk, entry);
    return entry;
  }

  async function dirMap(k) {
    const s = st(k);
    if (s.dirCache && s.dirCache.ver === s.trustVer) return s.dirCache;
    const pubTags = new Map();
    const pubName = new Map();
    try {
      const dir = await k.trust.directory();
      for (const p of (dir && dir.people) || []) {
        const pub = lc(p.pub);
        if (!pub) continue;
        const tags = Array.isArray(p.tags) ? p.tags : [];
        if (tags.length) pubTags.set(pub, new Set(tags));
        const nm = p.traceid ? String(p.traceid).split("@")[0] : "";
        if (nm) pubName.set(pub, nm);
      }
    } catch {}
    s.dirCache = { ver: s.trustVer, pubTags, pubName };
    return s.dirCache;
  }

  async function resolveParts(k, segs, decl) {
    const out = [];
    const seen = new Set();
    const pushPart = (refStr, label) => {
      if (!refStr || seen.has(refStr)) return;
      seen.add(refStr);
      out.push({ ref: refStr, label });
    };
    if (decl && Array.isArray(decl.parts)) {
      for (const p of decl.parts) pushPart(p.ref, p.label);
    }
    // Discover direct children having their own .layer (public or personal)
    try {
      const kids = await k.ledger.childrenOf(segs);
      for (const c of kids) {
        if (!c || c.startsWith(".") || BAD_SEG.has(c)) continue;
        const cSegs = [...segs, c];
        const claims = await k.ledger.at([...cSegs, LAYER_SEG]).catch(() => []);
        let hasLayer = claims && claims.some((cl) => cl && cl.hash);
        if (!hasLayer) {
          const mp = await minePath(k, cSegs);
          const mClaims = await k.ledger.at(mp).catch(() => []);
          hasLayer = mClaims && mClaims.some((cl) => cl && cl.hash);
        }
        if (hasLayer) {
          const cd = await readDecl(k, cSegs);
          if (cd.declared) pushPart(format({ path: cSegs, choices: [] }), cd.decl.label || c);
        }
      }
    } catch {}
    // Also check known personal divisions that are direct children of segs
    const s = st(k);
    for (const cSegs of s.minePaths.values()) {
      if (cSegs.length === segs.length + 1 && segs.every((x, i) => cSegs[i] === x)) {
        const cd = await readDecl(k, cSegs);
        if (cd.declared) pushPart(format({ path: cSegs, choices: [] }), cd.decl.label || cSegs[cSegs.length - 1]);
      }
    }
    return out;
  }

  // ---- time & fact bucketing ----------------------------------------------------------------
  function timeBucket(ts, unit) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return null;
    const d = new Date(n);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    if (unit === "month") return `${y}-${m}`;
    const day = String(d.getUTCDate()).padStart(2, "0");
    if (unit === "day") return `${y}-${m}-${day}`;
    // ISO week
    const tmp = new Date(Date.UTC(y, d.getUTCMonth(), d.getUTCDate()));
    const dn = tmp.getUTCDay() || 7;
    tmp.setUTCDate(tmp.getUTCDate() + 4 - dn);
    const ys = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    const wk = Math.ceil((((tmp - ys) / 86400000) + 1) / 7);
    return `${tmp.getUTCFullYear()}-W${String(wk).padStart(2, "0")}`;
  }

  function stepBucket(val, steps) {
    const num = Number(val);
    if (!Number.isFinite(num)) return null;
    for (let i = 0; i < steps.length; i++) {
      if (num < steps[i]) return i === 0 ? `<${steps[0]}` : `${steps[i - 1]}..${steps[i]}`;
    }
    return `>=${steps[steps.length - 1]}`;
  }

  function extractFact(body, key, steps) {
    if (!body || !Array.isArray(body.facts)) return null;
    for (const f of body.facts) {
      if (!f) continue;
      let match = false;
      if (typeof f.k === "string") match = f.k === key;
      else if (f.k && typeof f.k === "object") {
        match = plainLabel(f.k) === key || Object.values(f.k).includes(key);
      }
      if (!match) continue;
      if (steps && steps.length) return stepBucket(f.v, steps);
      if (f.v == null || f.v === "") return null;
      if (Array.isArray(f.v)) return f.v.join("/");
      if (typeof f.v === "object") return plainLabel(f.v) || null;
      return String(f.v);
    }
    return null;
  }

  // ---- belonging, ref walking & slot placement ----------------------------------------------
  function checkUnder(path, root) {
    return root.length <= path.length && root.every((s, i) => path[i] === s);
  }

  function levelName(ix, dir, level, val, kindHint) {
    if (level && level.names && Object.prototype.hasOwnProperty.call(level.names, val)) {
      return level.names[val];
    }
    if (level && level.by) {
      if (level.by.kind && ix) return ix.kindLabelOf(val);
      if (level.by.from && dir && dir.pubName.has(val)) return dir.pubName.get(val);
      if (level.by.from && val.length === 64) return val.slice(0, 8);
    }
    return kindHint || val;
  }

  function acceptsSender(decl, fromPub, dir) {
    if (!decl || !decl.accepts || !decl.accepts.from) return false;
    const rule = decl.accepts.from;
    if (rule === "any") return true;
    const tags = dir && dir.pubTags.get(lc(fromPub));
    return !!(tags && tags.has(rule));
  }

  async function resolveRef(k, refStr, visitedIn) {
    const parsed = parse(refStr);
    const canonRef = format(parsed);
    const visited = new Set(visitedIn || []);
    const ix = L().Matter && L().Matter._state ? L().Matter._state(k).ix : null;
    const dir = await dirMap(k);

    let curPath = parsed.path.slice();
    let curDecl = await readDecl(k, curPath);
    visited.add(keyOf(curPath));

    // Build initial path crumbs
    const crumbs = [];
    for (let i = 0; i < curPath.length; i++) {
      const segPath = curPath.slice(0, i + 1);
      const sd = i === curPath.length - 1 ? curDecl : await readDecl(k, segPath);
      const lab = (sd.declared && sd.decl.label) || segPath[i];
      crumbs.push({ ref: "/" + segPath.join("/"), label: lab });
    }

    let facetDepth = new Map();
    let lastFacet = null;
    let atObject = true;
    const filters = []; // { objPath, level, value }
    let invalid = false;
    let cycleCut = false;
    let accRef = curPath.length ? "/" + curPath.join("/") : "";

    async function applyChoices(choices, recordCrumbs) {
      for (const ch of choices) {
        const fDef = curDecl.decl.facets.find((f) => f.id === ch.facet);
        const depth = facetDepth.get(ch.facet) || 0;
        let level = fDef && fDef.levels[depth];
        // Allow ~path=seg on implicit or empty-level path facet
        if (!level && fDef && fDef.id === "path" && !fDef.levels.length) {
          level = { by: { seg: depth } };
        }
        if (!level) { invalid = true; return; }
        accRef += "~" + encodeURIComponent(ch.facet) + "=" + encodeURIComponent(ch.value);

        if (level.by.part) {
          const parts = await resolveParts(k, curPath, curDecl.decl);
          let part = parts.find((pt) => pt.ref === ch.value);
          if (!part && !ch.value.startsWith("/")) {
            const tryRef = format({ path: [...curPath, ch.value], choices: [] });
            part = parts.find((pt) => pt.ref === tryRef);
          }
          if (!part) { invalid = true; return; }
          const pParsed = parse(part.ref);
          const nextKey = keyOf(pParsed.path);
          if (visited.has(nextKey)) { cycleCut = true; invalid = true; return; }
          visited.add(nextKey);
          const nextDecl = await readDecl(k, pParsed.path);
          const lab = (level.names && Object.prototype.hasOwnProperty.call(level.names, ch.value) && level.names[ch.value])
            || part.label || (nextDecl.declared && nextDecl.decl.label)
            || (pParsed.path.length ? pParsed.path[pParsed.path.length - 1] : ch.value);
          if (recordCrumbs) crumbs.push({ ref: accRef, label: lab });
          curPath = pParsed.path.slice();
          curDecl = nextDecl;
          facetDepth = new Map();
          lastFacet = null;
          atObject = true;
          if (pParsed.choices.length) await applyChoices(pParsed.choices, false);
          if (invalid) return;
        } else {
          filters.push({ objPath: curPath.slice(), level, value: ch.value });
          facetDepth.set(ch.facet, depth + 1);
          lastFacet = ch.facet;
          atObject = false;
          if (recordCrumbs) crumbs.push({ ref: accRef, label: levelName(ix, dir, level, ch.value) });
        }
      }
    }

    await applyChoices(parsed.choices, true);
    return {
      ref: canonRef, rootPath: parsed.path, curPath, curDecl, atObject,
      facetDepth, lastFacet, filters, crumbs, invalid, cycleCut, visited,
    };
  }

  /** Build Uint8Array realm bitmap for all realms under any path in `paths`. */
  function buildRealmMask(ix, paths) {
    const n = ix.idToRealm.length;
    const mask = new Uint8Array(n);
    const hasRoot = paths.some((p) => p.length === 0);
    if (hasRoot) { mask.fill(1); return mask; }
    const keys = paths.map((p) => keyOf(p));
    const pres = keys.map((k) => k + "\n");
    for (let r = 0; r < n; r++) {
      const rk = ix.idToRealm[r];
      for (let i = 0; i < keys.length; i++) {
        if (rk === keys[i] || rk.startsWith(pres[i])) { mask[r] = 1; break; }
      }
    }
    return mask;
  }

  /** Gather all object paths & choice-parts transitively contained in `objPath` (cycles cut). */
  async function gatherScope(k, objPath, visitedIn) {
    const s = st(k);
    const visited = new Set(visitedIn || []);
    const paths = [];
    const choiceParts = [];
    async function walk(segs) {
      const pk = keyOf(segs);
      if (visited.has(pk)) return;
      visited.add(pk);
      paths.push(segs);
      const d = await readDecl(k, segs);
      if (d.declared && d.decl.parts) {
        for (const pt of d.decl.parts) {
          const pp = parse(pt.ref);
          if (pp.choices.length) choiceParts.push(pt.ref);
          else await walk(pp.path);
        }
      }
      // Also walk known child .layer objects under segs in case they declare external parts
      const pre = pk ? pk + "\n" : "";
      for (const lk of s.knownLayers) {
        if (!lk || lk === pk) continue;
        if (pk && !lk.startsWith(pre)) continue;
        if (!visited.has(lk)) await walk(lk.split("\n"));
      }
    }
    await walk(objPath);
    return { paths, choiceParts };
  }

  /** Collect external `in`-claiming slots for `scopePaths` (accepted vs claimed). */
  async function collectInLinks(k, ix, objPath, scopePaths, realmMask, stIdx, dir) {
    const accepted = new Map(); // slot -> matched targetSegs
    const claimed = new Set();
    const links = ix.inLinks;
    if (!links || !links.size) return { accepted, claimed };
    const isUnderScope = (segs) => scopePaths.some((p) => checkUnder(segs, p));

    for (const [slot, targets] of links.entries()) {
      if (slot < 0 || slot >= ix.count) continue;
      if (stIdx >= 0 && ix._get(slot, "state") !== stIdx) continue;
      const rId = ix._get(slot, "realm");
      if (realmMask[rId]) continue; // already belongs by path -> counted once, never claimed
      const fromPub = ix.idToPub[ix._get(slot, "from")] || "";
      let okTarget = null;
      let sawClaim = false;
      for (const tSegs of targets) {
        if (!isUnderScope(tSegs)) continue;
        const td = await readDecl(k, tSegs);
        if (acceptsSender(td.decl, fromPub, dir)) { okTarget = tSegs; break; }
        if (checkUnder(tSegs, objPath)) sawClaim = true;
      }
      if (okTarget) accepted.set(slot, okTarget);
      else if (sawClaim) claimed.add(slot);
    }
    return { accepted, claimed };
  }

  // ---- fast columnar slot evaluators & LT.Layer.slots ---------------------------------------
  function buildSegLookup(ix, objPath, segIdx) {
    const n = ix.idToRealm.length;
    const out = new Array(n);
    const baseLen = objPath.length;
    const baseKey = keyOf(objPath);
    const basePre = baseKey ? baseKey + "\n" : "";
    for (let r = 0; r < n; r++) {
      const rk = ix.idToRealm[r];
      if (!rk) { out[r] = null; continue; }
      if (baseKey && rk !== baseKey && !rk.startsWith(basePre)) { out[r] = null; continue; }
      const segs = rk.split("\n");
      out[r] = segs.length > baseLen + segIdx ? segs[baseLen + segIdx] : null;
    }
    return out;
  }

  function buildTagLookup(ix, dir) {
    const n = ix.idToPub.length;
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      const set = dir.pubTags.get(ix.idToPub[i]);
      out[i] = set && set.size ? [...set] : null;
    }
    return out;
  }

  function makeSyncEval(ix, dir, objPath, level) {
    const by = level.by;
    if (by.seg !== undefined) {
      const tbl = buildSegLookup(ix, objPath, by.seg);
      const baseLen = objPath.length + by.seg;
      return (pg, off, inTarget) => {
        if (inTarget) return inTarget.length > baseLen && checkUnder(inTarget, objPath) ? inTarget[baseLen] : null;
        return tbl[pg.realm[off]];
      };
    }
    if (by.kind) return (pg, off) => ix.idToKind[pg.kind[off]] || null;
    if (by.from) return (pg, off) => ix.idToPub[pg.from[off]] || null;
    if (by.time) {
      const unit = by.time;
      return (pg, off) => timeBucket(pg.ts[off], unit);
    }
    if (by.tag) {
      const tbl = buildTagLookup(ix, dir);
      return (pg, off) => tbl[pg.from[off]];
    }
    return null;
  }

  async function readSlotBody(k, ix, slot, budget) {
    const path = ix.slotPath(slot);
    const pk = keyOf(path);
    const cached = ix.getBody(pk);
    if (cached) return { body: cached, read: true };
    if (budget && budget.left <= 0) return { body: null, read: false };
    if (budget) budget.left--;
    const raw = await k.db.resolveJSON(path).catch(() => null);
    if (raw && typeof raw === "object") ix.putBody(pk, raw);
    return { body: raw, read: true };
  }

  function valMatches(got, want) {
    if (got == null) return false;
    if (Array.isArray(got)) return got.includes(want);
    return got === want;
  }

  async function collectScopeSlots(k, resolved, stIdx, budget) {
    const ix = L().Matter && L().Matter._state ? L().Matter._state(k).ix : null;
    if (!ix || resolved.invalid) {
      return { slots: [], claimed: 0, exact: true, placed: 0, inTargets: new Map() };
    }
    const dir = await dirMap(k);
    const scope = await gatherScope(k, resolved.curPath);
    const realmMask = buildRealmMask(ix, scope.paths);
    const { accepted, claimed } = await collectInLinks(k, ix, resolved.curPath, scope.paths, realmMask, stIdx, dir);

    // Collect slots from choice-parts (parts whose ref itself has facet filters)
    const extraSet = new Set(accepted.keys());
    for (const cpRef of scope.choiceParts) {
      const sub = await resolveRef(k, cpRef, resolved.visited);
      if (sub.invalid) continue;
      const subRes = await collectScopeSlots(k, sub, stIdx, budget);
      for (const sl of subRes.slots) {
        if (!realmMask[ix._get(sl, "realm")]) extraSet.add(sl);
      }
    }

    const syncFilters = [];
    const factFilters = [];
    for (const f of resolved.filters) {
      if (f.level.by.fact !== undefined) factFilters.push(f);
      else syncFilters.push({ fn: makeSyncEval(ix, dir, f.objPath, f.level), value: f.value });
    }

    const cand = [];
    const totalCount = ix.count;
    const PAGE_SIZE = 65536;
    let sliceStart = nowPerf();

    // 1. Scan columnar pages (fast typed-array pass)
    for (let pi = 0; pi < ix.pages.length; pi++) {
      const pg = ix.pages[pi];
      const base = pi << 16;
      const end = Math.min(PAGE_SIZE, totalCount - base);
      const rArr = pg.realm, stArr = pg.state;
      for (let off = 0; off < end; off++) {
        if (stIdx >= 0 && stArr[off] !== stIdx) continue;
        if (!realmMask[rArr[off]]) continue;
        let pass = true;
        for (let fi = 0; fi < syncFilters.length; fi++) {
          if (!valMatches(syncFilters[fi].fn(pg, off, null), syncFilters[fi].value)) { pass = false; break; }
        }
        if (pass) cand.push(base + off);
      }
      if (nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
    }

    // 2. Append accepted external `in` / choice-part slots (deduped against realmMask)
    for (const sl of extraSet) {
      if (stIdx >= 0 && ix._get(sl, "state") !== stIdx) continue;
      const pg = ix.pages[sl >>> 16], off = sl & 65535;
      const inT = accepted.get(sl) || null;
      let pass = true;
      for (let fi = 0; fi < syncFilters.length; fi++) {
        if (!valMatches(syncFilters[fi].fn(pg, off, inT), syncFilters[fi].value)) { pass = false; break; }
      }
      if (pass) cand.push(sl);
    }

    // 3. Apply fact filters if any (budgeted + time-sliced)
    let exact = true;
    let placed = 0;
    let out = cand;
    if (factFilters.length) {
      out = [];
      const b = budget || { left: FACT_BUDGET_READS };
      sliceStart = nowPerf();
      for (let i = 0; i < cand.length; i++) {
        const sl = cand[i];
        const { body, read } = await readSlotBody(k, ix, sl, b);
        if (!read) { exact = false; continue; }
        placed++;
        let pass = true;
        for (let fi = 0; fi < factFilters.length; fi++) {
          const ff = factFilters[fi];
          const val = extractFact(body, ff.level.by.fact, ff.level.by.steps);
          if (val !== ff.value) { pass = false; break; }
        }
        if (pass) out.push(sl);
        if ((i & 63) === 63 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
      }
    } else {
      placed = out.length;
    }

    if (extraSet.size && out.length > 1) out.sort((a, b) => a - b);
    return { slots: out, claimed: claimed.size, exact, placed, inTargets: accepted };
  }

  /** Sorted matching slot list for a ref & optional state ('open'|'mine'|'done'|'auto'|null). */
  async function slots(k, ref, state) {
    const resolved = await resolveRef(k, ref || "");
    const stIdx = state && STATES.includes(state) ? STATES.indexOf(state) : -1;
    const res = await collectScopeSlots(k, resolved, stIdx);
    return res.slots;
  }

  // ---- layer.tree (matter lens) -------------------------------------------------------------
  function sortKids(list, sort) {
    const rest = [];
    const main = [];
    for (const x of list) (x.rest ? rest : main).push(x);
    const cmp = sort === "weight"
      ? (a, b) => (b.weight - a.weight) || (b.late - a.late) || (b.n - a.n)
      : sort === "late"
        ? (a, b) => (b.late - a.late) || (b.n - a.n)
        : sort === "name"
          ? (a, b) => plainLabel(a.label).localeCompare(plainLabel(b.label))
          : (a, b) => (b.n - a.n) || (b.late - a.late) || plainLabel(a.label).localeCompare(plainLabel(b.label));
    main.sort(cmp);
    return rest.length ? main.concat(rest) : main;
  }

  function matchQ(kid, qLow) {
    if (!qLow) return true;
    const lab = kid.label;
    if (typeof lab === "string") return lab.toLowerCase().includes(qLow);
    if (lab && typeof lab === "object") {
      for (const v of Object.values(lab)) if (String(v).toLowerCase().includes(qLow)) return true;
    }
    return String(kid.ref || "").toLowerCase().includes(qLow);
  }

  function pickFacet(resolved, wantFacet) {
    const facets = resolved.curDecl.decl.facets || [];
    if (wantFacet) {
      const f = facets.find((x) => x.id === wantFacet);
      if (f) return f;
    }
    if (!resolved.atObject && resolved.lastFacet) {
      const f = facets.find((x) => x.id === resolved.lastFacet);
      if (f) return f;
    }
    return facets[0] || { id: "path", label: "Path", levels: [] };
  }

  async function treeMatterCore(k, resolved, activeFacet, stateName, stIdx) {
    const s = st(k);
    const ix = L().Matter && L().Matter._state ? L().Matter._state(k).ix : null;
    if (!ix || resolved.invalid) {
      return { total: 0, late: 0, claimed: 0, kids: [], loose: 0, exact: true, placed: 0 };
    }
    const cacheKey = `${ix.epoch}|${s.declVer}|${s.trustVer}|${resolved.ref}|${activeFacet.id}|${stateName}`;
    const hit = s.treeCache.get(cacheKey);
    if (hit) return hit;

    const lvlIdx = resolved.facetDepth.get(activeFacet.id) || 0;
    const level = activeFacet.levels[lvlIdx] || null;
    const isImplicitPath = activeFacet.id === "path" && !activeFacet.levels.length;
    const isSeg0Path = activeFacet.id === "path" && lvlIdx === 0 && level && level.by && level.by.seg === 0;
    const curPath = resolved.curPath;
    const dir = await dirMap(k);

    // Fast path: path facet with no filters and no external parts -> reuse ix.nodes counts (zero scan!)
    const hasExtParts = (resolved.curDecl.decl.parts || []).some((pt) => {
      const pp = parse(pt.ref);
      return pp.choices.length > 0 || !checkUnder(pp.path, curPath);
    });
    if ((isImplicitPath || isSeg0Path) && !resolved.filters.length && !hasExtParts) {
      const atKey = keyOf(curPath);
      const node = ix.nodes.get(atKey);
      let total = node ? node.byState[stIdx] : 0;
      let late = node ? node.late[stIdx] : 0;
      const kidMap = new Map();
      let placedInKids = 0;

      if (node) {
        for (const ck of node.children) {
          const cn = ix.nodes.get(ck);
          if (!cn) continue;
          const n = cn.byState[stIdx];
          if (n <= 0) continue;
          placedInKids += n;
          const hasOwn = s.knownLayers.has(ck);
          const cd = hasOwn ? await readDecl(k, cn.path) : null;
          const lab = (level && level.names && Object.prototype.hasOwnProperty.call(level.names, cn.seg) && level.names[cn.seg])
            || (cd && cd.declared && cd.decl.label) || cn.seg;
          kidMap.set(cn.seg, {
            ref: "/" + cn.path.join("/"),
            label: lab,
            kind: cd && cd.declared ? cd.decl.kind : undefined,
            n,
            late: cn.late[stIdx],
            weight: ix.nodeMaxWeight(cn, stIdx),
            more: (cd && cd.declared) || cn.children.size > 0,
            object: !!(cd && cd.declared),
          });
        }
      }

      // Merge any `in` links (O(#inLinks), 0 cost when empty)
      let claimed = 0;
      let loose = Math.max(0, total - placedInKids);
      if (ix.inLinks && ix.inLinks.size) {
        const realmMask = buildRealmMask(ix, [curPath]);
        const inRes = await collectInLinks(k, ix, curPath, [curPath], realmMask, stIdx, dir);
        claimed = inRes.claimed.size;
        for (const [sl, tSegs] of inRes.accepted.entries()) {
          total++;
          const isL = ix._get(sl, "late") === 1 ? 1 : 0;
          const w = ix._get(sl, "weight");
          late += isL;
          if (tSegs.length > curPath.length) {
            const seg = tSegs[curPath.length];
            let kd = kidMap.get(seg);
            if (!kd) {
              const cPath = [...curPath, seg];
              const ck = keyOf(cPath);
              const cd = s.knownLayers.has(ck) ? await readDecl(k, cPath) : null;
              kd = {
                ref: "/" + cPath.join("/"),
                label: (level && level.names && Object.prototype.hasOwnProperty.call(level.names, seg) && level.names[seg])
                  || (cd && cd.declared && cd.decl.label) || seg,
                kind: cd && cd.declared ? cd.decl.kind : undefined,
                n: 0, late: 0, weight: 0,
                more: !!(cd && cd.declared),
                object: !!(cd && cd.declared),
              };
              kidMap.set(seg, kd);
            }
            kd.n++; kd.late += isL; if (w > kd.weight) kd.weight = w;
          } else {
            loose++;
          }
        }
      }
      // A line says what opens under it: what lives elsewhere in here and is accepted there counts there too.
      if (ix.inLinks && ix.inLinks.size) {
        for (const [sl, targets] of ix.inLinks.entries()) {
          if (sl < 0 || sl >= ix.count || ix._get(sl, "state") !== stIdx) continue;
          const home = (ix.idToRealm[ix._get(sl, "realm")] || "").split("\n");
          if (!checkUnder(home, curPath)) continue;
          const done = new Set([home[curPath.length]]);
          for (const t of targets) {
            const seg = checkUnder(t, curPath) && t.length > curPath.length ? t[curPath.length] : null, kd = seg && !done.has(seg) && kidMap.get(seg);
            if (!kd || !acceptsSender((await readDecl(k, t)).decl, ix.idToPub[ix._get(sl, "from")] || "", dir)) continue;
            done.add(seg); kd.n++; if (ix._get(sl, "late") === 1) kd.late++; kd.weight = Math.max(kd.weight, ix._get(sl, "weight"));
          }
        }
      }
      const res = { total, late, claimed, kids: [...kidMap.values()], loose, exact: true, placed: total };
      if (s.treeCache.size > 128) s.treeCache.clear();
      s.treeCache.set(cacheKey, res);
      return res;
    }

    // Everything, by the things in it: the outermost ones with something waiting, from ready counts.
    if (!curPath.length && !resolved.filters.length && activeFacet.id === "things" && !resolved.curDecl.declared) {
      const all = ix.nodes.get(""), total = all ? all.byState[stIdx] : 0, late = all ? all.late[stIdx] : 0, kids = [];
      let held = 0;
      for (const pk of s.knownLayers) {
        const segs = pk.split("\n"), node = ix.nodes.get(pk);
        const inside = segs.some((_, i) => i > 0 && s.knownLayers.has(segs.slice(0, i).join("\n")));
        if (inside) continue;
        const pd = await readDecl(k, segs);
        if (!pd.declared) continue;
        let n = node ? node.byState[stIdx] : 0, lt = node ? node.late[stIdx] : 0, w = node ? ix.nodeMaxWeight(node, stIdx) : 0;
        held += n;
        if (ix.inLinks && ix.inLinks.size) {
          const inRes = await collectInLinks(k, ix, segs, [segs], buildRealmMask(ix, [segs]), stIdx, dir);
          for (const sl of inRes.accepted.keys()) { n++; if (ix._get(sl, "late") === 1) lt++; w = Math.max(w, ix._get(sl, "weight")); }
        }
        if (n > 0) kids.push({ ref: "/" + segs.join("/"), label: pd.decl.label || segs[segs.length - 1], kind: pd.decl.kind, n, late: lt, weight: w, more: true, object: true });
      }
      const res = { total, late, claimed: 0, kids, loose: Math.max(0, total - held), exact: true, placed: total };
      if (s.treeCache.size > 128) s.treeCache.clear();
      s.treeCache.set(cacheKey, res);
      return res;
    }
    // { part: true } level
    if (level && level.by && level.by.part) {
      const baseScope = await collectScopeSlots(k, resolved, stIdx);
      let total = baseScope.slots.length, late = 0;
      for (const sl of baseScope.slots) if (ix._get(sl, "late") === 1) late++;
      const parts = await resolveParts(k, curPath, resolved.curDecl.decl);
      const covered = new Set();
      const kids = [];
      for (const pt of parts) {
        const pp = parse(pt.ref);
        if (resolved.visited.has(keyOf(pp.path))) continue; // cut cycle
        const kidRef = resolved.ref + "~" + encodeURIComponent(activeFacet.id) + "=" + encodeURIComponent(pt.ref);
        const subRes = await resolveRef(k, kidRef);
        if (subRes.invalid) continue;
        const subSlots = await collectScopeSlots(k, subRes, stIdx);
        let n = subSlots.slots.length, lt = 0, w = 0;
        for (const sl of subSlots.slots) {
          covered.add(sl);
          if (ix._get(sl, "late") === 1) lt++;
          const sw = ix._get(sl, "weight");
          if (sw > w) w = sw;
        }
        const pd = await readDecl(k, pp.path);
        const lab = (level.names && Object.prototype.hasOwnProperty.call(level.names, pt.ref) && level.names[pt.ref])
          || pt.label || (pd.declared && pd.decl.label) || (pp.path.length ? pp.path[pp.path.length - 1] : pt.ref);
        const pNode = ix.nodes.get(keyOf(pp.path));
        kids.push({
          ref: kidRef, label: lab, kind: pd.declared ? pd.decl.kind : undefined,
          n, late: lt, weight: w,
          more: pd.declared || !!(pNode && pNode.children.size > 0) || n > 0,
          object: true,
        });
      }
      let loose = 0;
      for (const sl of baseScope.slots) if (!covered.has(sl)) loose++;
      const res = { total, late, claimed: baseScope.claimed, kids, loose, exact: baseScope.exact, placed: baseScope.placed };
      if (s.treeCache.size > 128) s.treeCache.clear();
      s.treeCache.set(cacheKey, res);
      return res;
    }

    // No further level in active facet -> leaf counts only
    const effLevel = level || (isImplicitPath ? { by: { seg: lvlIdx } } : null);
    if (!effLevel) {
      const sc = await collectScopeSlots(k, resolved, stIdx);
      let late = 0;
      for (const sl of sc.slots) if (ix._get(sl, "late") === 1) late++;
      const res = { total: sc.slots.length, late, claimed: sc.claimed, kids: [], loose: 0, exact: sc.exact, placed: sc.placed };
      if (s.treeCache.size > 128) s.treeCache.clear();
      s.treeCache.set(cacheKey, res);
      return res;
    }

    // General facet bucketing: Map value -> {n, late, weight}, sliced < 16ms, cap 200 + rest
    const res = await bucketFacetSlots(k, ix, dir, resolved, activeFacet, lvlIdx, effLevel, stIdx);
    if (s.treeCache.size > 128) s.treeCache.clear();
    s.treeCache.set(cacheKey, res);
    return res;
  }

  async function bucketFacetSlots(k, ix, dir, resolved, activeFacet, lvlIdx, effLevel, stIdx) {
    const curPath = resolved.curPath;
    const isFactLevel = effLevel.by.fact !== undefined;
    const hasFactFilter = resolved.filters.some((f) => f.level.by.fact !== undefined);
    const scope = await gatherScope(k, curPath);
    const realmMask = buildRealmMask(ix, scope.paths);
    const { accepted, claimed } = await collectInLinks(k, ix, curPath, scope.paths, realmMask, stIdx, dir);

    const buckets = new Map();
    const rest = { n: 0, late: 0, weight: 0 };
    let total = 0, late = 0, loose = 0, exact = true, placed = 0;

    function addVal(val, isL, w) {
      let b = buckets.get(val);
      if (!b) {
        if (buckets.size >= MAX_VALUES) {
          rest.n++; rest.late += isL; if (w > rest.weight) rest.weight = w;
          return;
        }
        b = { n: 0, late: 0, weight: 0 };
        buckets.set(val, b);
      }
      b.n++; b.late += isL; if (w > b.weight) b.weight = w;
    }

    function placeVal(val, isL, w) {
      if (val == null || val === "") { loose++; return; }
      if (Array.isArray(val)) {
        if (!val.length) { loose++; return; }
        for (let i = 0; i < val.length; i++) addVal(val[i], isL, w);
      } else {
        addVal(val, isL, w);
      }
    }

    if (!isFactLevel && !hasFactFilter && !scope.choiceParts.length) {
      // Streaming columnar pass (zero intermediate slot array)
      const syncFilters = resolved.filters.map((f) => ({ fn: makeSyncEval(ix, dir, f.objPath, f.level), value: f.value }));
      const evalLevel = makeSyncEval(ix, dir, curPath, effLevel);
      const totalCount = ix.count;
      const PAGE_SIZE = 65536;
      let sliceStart = nowPerf();

      for (let pi = 0; pi < ix.pages.length; pi++) {
        const pg = ix.pages[pi];
        const base = pi << 16;
        const end = Math.min(PAGE_SIZE, totalCount - base);
        const rArr = pg.realm, stArr = pg.state, ltArr = pg.late, wArr = pg.weight;
        for (let off = 0; off < end; off++) {
          if (stArr[off] !== stIdx) continue;
          if (!realmMask[rArr[off]]) continue;
          let pass = true;
          for (let fi = 0; fi < syncFilters.length; fi++) {
            if (!valMatches(syncFilters[fi].fn(pg, off, null), syncFilters[fi].value)) { pass = false; break; }
          }
          if (!pass) continue;
          const isL = ltArr[off] === 1 ? 1 : 0, w = wArr[off];
          total++; late += isL; placed++;
          placeVal(evalLevel(pg, off, null), isL, w);
          if ((off & 16383) === 16383 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
        }
      }
      for (const [sl, inT] of accepted.entries()) {
        if (ix._get(sl, "state") !== stIdx) continue;
        const pg = ix.pages[sl >>> 16], off = sl & 65535;
        let pass = true;
        for (let fi = 0; fi < syncFilters.length; fi++) {
          if (!valMatches(syncFilters[fi].fn(pg, off, inT), syncFilters[fi].value)) { pass = false; break; }
        }
        if (!pass) continue;
        const isL = pg.late[off] === 1 ? 1 : 0, w = pg.weight[off];
        total++; late += isL; placed++;
        placeVal(evalLevel(pg, off, inT), isL, w);
      }
    } else {
      const budget = { left: FACT_BUDGET_READS };
      const sc = await collectScopeSlots(k, resolved, stIdx, budget);
      exact = sc.exact;
      const evalSync = isFactLevel ? null : makeSyncEval(ix, dir, curPath, effLevel);
      let sliceStart = nowPerf();
      for (let i = 0; i < sc.slots.length; i++) {
        const sl = sc.slots[i];
        const pg = ix.pages[sl >>> 16], off = sl & 65535;
        const isL = pg.late[off] === 1 ? 1 : 0, w = pg.weight[off];
        total++; late += isL;
        if (isFactLevel) {
          const { body, read } = await readSlotBody(k, ix, sl, budget);
          if (!read) { exact = false; continue; }
          placed++;
          placeVal(extractFact(body, effLevel.by.fact, effLevel.by.steps), isL, w);
        } else {
          placed++;
          placeVal(evalSync(pg, off, sc.inTargets.get(sl) || null), isL, w);
        }
        if ((i & 63) === 63 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
      }
    }

    const isImplicitPath = activeFacet.id === "path" && !activeFacet.levels.length;
    const more = isImplicitPath ? true : (lvlIdx + 1 < activeFacet.levels.length);
    const kids = [];
    for (const [val, b] of buckets.entries()) {
      const kidRef = resolved.ref + "~" + encodeURIComponent(activeFacet.id) + "=" + encodeURIComponent(val);
      kids.push({
        ref: kidRef,
        label: levelName(ix, dir, effLevel, val),
        n: b.n,
        late: b.late,
        weight: b.weight,
        more,
        object: false,
      });
    }
    if (rest.n > 0) {
      kids.push({ ref: "", label: "Other", n: rest.n, late: rest.late, weight: rest.weight, more: false, object: false, rest: true });
    }
    return { total, late, claimed: claimed.size, kids, loose, exact, placed };
  }

  // ---- round lens ---------------------------------------------------------------------------
  function roundEval(r, objPath, level) {
    const by = level.by;
    if (by.seg !== undefined) {
      const at = Array.isArray(r.at) ? r.at : [];
      return checkUnder(at, objPath) && at.length > objPath.length + by.seg ? at[objPath.length + by.seg] : null;
    }
    if (by.time) return timeBucket(r.opens || r.closes, by.time);
    if (by.kind) return r.state || "round";
    return null;
  }

  async function matchRound(k, refStr) {
    const resolved = await resolveRef(k, refStr || "");
    if (resolved.invalid) return () => false;
    const scope = await gatherScope(k, resolved.curPath);
    return (r) => {
      if (!scope.paths.some((p) => checkUnder(r.at || [], p))) return false;
      for (const f of resolved.filters) {
        if (roundEval(r, f.objPath, f.level) !== f.value) return false;
      }
      return true;
    };
  }

  async function treeRoundCore(k, resolved, activeFacet, stateOpt) {
    if (resolved.invalid || !k._svc || !k._svc.has("round")) {
      return { total: 0, late: 0, claimed: 0, kids: [], loose: 0, exact: true, placed: 0 };
    }
    const all = await k.call("round.list", {}).catch(() => []);
    const scope = await gatherScope(k, resolved.curPath);
    const items = [];
    for (const r of all || []) {
      if (stateOpt && r.state !== stateOpt) continue;
      if (!scope.paths.some((p) => checkUnder(r.at || [], p))) continue;
      let pass = true;
      for (const f of resolved.filters) {
        if (roundEval(r, f.objPath, f.level) !== f.value) { pass = false; break; }
      }
      if (pass) items.push(r);
    }
    const lvlIdx = resolved.facetDepth.get(activeFacet.id) || 0;
    const level = activeFacet.levels[lvlIdx] || null;
    const isPath = activeFacet.id === "path" && (!activeFacet.levels.length || (lvlIdx === 0 && level && level.by && level.by.seg === 0));
    const curPath = resolved.curPath;

    if (level && level.by && level.by.part) {
      const parts = await resolveParts(k, curPath, resolved.curDecl.decl);
      const kids = [];
      let covered = 0;
      for (const pt of parts) {
        const pp = parse(pt.ref);
        if (resolved.visited.has(keyOf(pp.path))) continue;
        const n = items.filter((r) => checkUnder(r.at || [], pp.path)).length;
        covered += n;
        const pd = await readDecl(k, pp.path);
        kids.push({
          ref: resolved.ref + "~" + encodeURIComponent(activeFacet.id) + "=" + encodeURIComponent(pt.ref),
          label: pt.label || (pd.declared && pd.decl.label) || pp.path[pp.path.length - 1] || pt.ref,
          kind: pd.declared ? pd.decl.kind : undefined,
          n, late: 0, weight: 0, more: true, object: true,
        });
      }
      return { total: items.length, late: 0, claimed: 0, kids, loose: Math.max(0, items.length - covered), exact: true, placed: items.length };
    }

    const effLevel = level || (isPath ? { by: { seg: lvlIdx } } : null);
    if (!effLevel) return { total: items.length, late: 0, claimed: 0, kids: [], loose: 0, exact: true, placed: items.length };
    const buckets = new Map();
    let loose = 0;
    for (const r of items) {
      const v = roundEval(r, curPath, effLevel);
      if (!v) { loose++; continue; }
      buckets.set(v, (buckets.get(v) || 0) + 1);
    }
    const kids = [];
    for (const [val, n] of buckets.entries()) {
      const kidRef = isPath && !resolved.filters.length
        ? "/" + [...curPath, val].join("/")
        : resolved.ref + "~" + encodeURIComponent(activeFacet.id) + "=" + encodeURIComponent(val);
      kids.push({ ref: kidRef, label: levelName(null, null, effLevel, val), n, late: 0, weight: 0, more: isPath || lvlIdx + 1 < activeFacet.levels.length, object: false });
    }
    return { total: items.length, late: 0, claimed: 0, kids, loose, exact: true, placed: items.length };
  }

  // ---- service API: tree, get, set, mine ----------------------------------------------------
  async function tree(k, p) {
    const o = obj(p);
    const lens = o.lens === "round" ? "round" : "matter";
    const resolved = await resolveRef(k, o.ref || "");
    const activeFacet = pickFacet(resolved, o.facet ? str(o.facet, 48) : "");
    const stateName = STATES.includes(o.state) ? o.state : "open";
    const stIdx = STATES.indexOf(stateName);
    const core = lens === "round"
      ? await treeRoundCore(k, resolved, activeFacet, o.state && ["live", "open", "soon", "done"].includes(o.state) ? o.state : "")
      : await treeMatterCore(k, resolved, activeFacet, stateName, stIdx);

    const qLow = str(o.q || "", 120).toLowerCase();
    const sort = str(o.sort || "n", 16);
    const limit = Math.max(1, Math.min(500, Math.floor(Number(o.limit) || 200)));
    const off = Math.max(0, Math.floor(Number(o.after) || 0));

    let allKids = qLow ? core.kids.filter((x) => matchQ(x, qLow)) : core.kids.slice();
    allKids = sortKids(allKids, sort);
    const page = allKids.slice(off, off + limit);

    const decl = resolved.curDecl.decl;
    const rawFacets = resolved.atObject ? (decl.facets || []) : [];
    const facets = rawFacets.length > 1 ? rawFacets.map((f) => ({ id: f.id, label: f.label || f.id })) : [];
    const out = {
      self: {
        ref: resolved.ref,
        path: resolved.curPath.slice(),
        label: (resolved.curDecl.declared && decl.label) || (resolved.curPath.length ? resolved.curPath[resolved.curPath.length - 1] : ""),
        kind: resolved.curDecl.declared ? decl.kind : undefined,
        declared: resolved.curDecl.declared,
        mine: resolved.curDecl.mine,
      },
      facets,
      facet: activeFacet ? activeFacet.id : undefined,
      crumbs: resolved.crumbs,
      total: core.total,
      late: core.late,
      claimed: core.claimed,
      kids: page,
      loose: core.loose,
      next: off + limit < allKids.length ? String(off + limit) : null,
      exact: core.exact,
    };
    if (!core.exact) out.placed = core.placed;
    return out;
  }

  async function assertCanWrite(k, segs, by) {
    if (!Array.isArray(by) || !by.length) return;
    const appSegs = toSegs(by);
    if (checkUnder(segs, appSegs)) return;
    if (checkUnder(segs, k.trust.activityHome())) return;
    if (k._svc && k._svc.has("key")) {
      const ok = await k.call("key.check", { pub: k.id.pubHex, need: { on: segs.join("/"), can: "write" } }).catch(() => ({ ok: false }));
      if (ok && ok.ok) return;
    }
    throw new Error(`app /${appSegs.join("/")} may not write layer at /${segs.join("/")}`);
  }

  async function get(k, p) {
    const o = obj(p);
    const segs = o.path ? toSegs(o.path) : [];
    const d = await readDecl(k, segs);
    return {
      path: segs,
      ref: format({ path: segs, choices: [] }),
      declared: d.declared,
      mine: d.mine,
      body: d.declared ? d.decl : null,
    };
  }

  async function set(k, p) {
    const o = obj(p);
    const segs = o.path ? toSegs(o.path) : [];
    await assertCanWrite(k, segs, o._by);
    const body = normDecl(o.body);
    await k.db.writeJSON([...segs, LAYER_SEG], body);
    const s = st(k);
    s.knownLayers.add(keyOf(segs));
    s.declVer++;
    s.treeCache.clear();
    if (k.emit) k.emit("layer", { t: "set", path: segs });
    return { path: segs, ref: format({ path: segs, choices: [] }), body };
  }

  async function mine(k, p) {
    const o = obj(p);
    const segs = o.path ? toSegs(o.path) : [];
    const mp = await minePath(k, segs);
    const sha = mp[mp.length - 1];
    const s = st(k);
    if (o.body === null) {
      await k.db.remove(mp);
      s.minePaths.delete(sha);
      s.declVer++;
      s.treeCache.clear();
      if (k.emit) k.emit("layer", { t: "mine", path: segs, removed: true });
      return { path: segs, ref: format({ path: segs, choices: [] }), removed: true };
    }
    const body = normDecl(o.body);
    await k.db.writeJSON(mp, body);
    s.minePaths.set(sha, segs);
    s.knownLayers.add(keyOf(segs));
    s.declVer++;
    s.treeCache.clear();
    if (k.emit) k.emit("layer", { t: "mine", path: segs });
    return { path: segs, ref: format({ path: segs, choices: [] }), body };
  }

  async function indexExistingLayers(k) {
    const s = st(k);
    try {
      await k.ledger.each("", (c) => {
        if (!c || !c.hash || !c.path) return;
        if (c.path === LAYER_SEG) { s.knownLayers.add(""); return; }
        if (c.path.endsWith("\n" + LAYER_SEG)) {
          s.knownLayers.add(c.path.slice(0, -(LAYER_SEG.length + 1)));
        }
      });
    } catch {}
  }

  function mount(k) {
    const s = st(k);
    const ready = indexExistingLayers(k);
    const actPre = keyOf([...k.trust.activityHome(), "layer"]) + "\n";
    if (k.db && k.db.watch) {
      s.unwatch.push(k.db.watch("", (path, pub, rec) => {
        const ps = String(path || "");
        if (ps === LAYER_SEG || ps.endsWith("\n" + LAYER_SEG)) {
          const objKey = ps === LAYER_SEG ? "" : ps.slice(0, -(LAYER_SEG.length + 1));
          if (rec && rec.hash) s.knownLayers.add(objKey);
          s.declVer++;
          s.treeCache.clear();
        } else if (ps.startsWith(actPre)) {
          s.declVer++;
          s.treeCache.clear();
        } else if (ps.startsWith("contact\n") || ps.endsWith("\npolicy")) {
          s.trustVer++;
          s.declVer++;
          s.treeCache.clear();
        }
      }));
    }
    if (k.on) {
      s.unwatch.push(k.on("identity", () => {
        for (const f of s.unwatch) try { f(); } catch {}
        S.delete(k);
      }));
    }

    k.svc("layer", {
      tree: async (p) => { await ready; return tree(k, p); },
      get: async (p) => { await ready; return get(k, p); },
      set: async (p) => { await ready; return set(k, p); },
      mine: async (p) => { await ready; return mine(k, p); },
    }, {
      _hint: "object-declared divisions: facets, levels, contained parts, belonging, and personal divisions",
      tree: { hint: "layered tree view {ref?, facet?, lens?, state?, q?, sort?, after?, limit?}", sig: "<json>", readOnly: true },
      get: { hint: "read resolved layer declaration at {path}", sig: "<json>", readOnly: true },
      set: { hint: "write signed .layer declaration at {path, body}", sig: "<json>" },
      mine: { hint: "set or clear personal division at {path, body|null}", sig: "<json>" },
    });
    return ready;
  }

  window.LT = Object.assign(window.LT || {}, {
    Layer: {
      mount, parse, format, normDecl, minePath, readDecl, slots, matchRound,
      tree, get, set, mine,
      _state: st, _resolveRef: resolveRef, _timeBucket: timeBucket, _extractFact: extractFact,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/layer.js", __lt_core_layer);
})();
