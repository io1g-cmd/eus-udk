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
  const MAX_DOC_TOKENS = 48;
  const MAX_FACET_VALS_PER_DECL = 64;
  const MAX_TOTAL_FACET_ENTRIES = 20000;
  const MAX_CORRIDOR = 16;
  const SPAM_DECL_THRESHOLD = 20;
  const ST_OPEN = 0, ST_MINE = 1, ST_DONE = 2, ST_AUTO = 3;
  const F_DECL = 1, F_MINE_DECL = 2, F_APP = 4, F_ROUND = 8, F_CLAIMED = 16, F_CIRCLE_DECL = 32, F_CIRCLE_MATTER = 64;
  const BAD_SEG = new Set(["__proto__", "constructor", "prototype", ".", ".."]);
  const FACET_ID_RE = /^[a-z0-9._-]{1,48}$/i;
  const TIME_UNITS = new Set(["day", "week", "month"]);
  const STATES = ["open", "mine", "done", "auto"];

  const L = () => window.LT;
  const U = () => L().U;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const cleanText = (v, n) => String(v == null ? "" : v).replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, n || 120);
  const str = (v, n) => cleanText(v, n || 120);
  const keyOf = (segs) => segs.join("\n");
  const segOfKey = (pk) => { const i = pk.lastIndexOf("\n"); return i < 0 ? pk : pk.slice(i + 1); };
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
    if (typeof v === "string") return cleanText(v, max || 120);
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const out = Object.create(null);
      let n = 0;
      for (const [k, val] of Object.entries(v)) {
        if (n >= 12) break;
        if (!/^[a-z]{2}(-[a-z0-9]{2,8})?$/i.test(k) || typeof val !== "string") continue;
        const t = cleanText(val, max || 120);
        if (t) { out[k.toLowerCase()] = t; n++; }
      }
      if (n) return Object.assign({}, out);
    }
    return "";
  }
  function allLangStrings(v, max) {
    const out = [];
    if (typeof v === "string") {
      const t = cleanText(v, max || 120);
      if (t) out.push(t);
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      let n = 0;
      for (const val of Object.values(v)) {
        if (n >= 12) break;
        if (typeof val !== "string") continue;
        const t = cleanText(val, max || 120);
        if (t) { out.push(t); n++; }
      }
    }
    return out;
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
  /** If a choice corresponds to ONE exact real path (path, seg, or part facet with no content filters), return that path array; else undefined. */
  function exactPathForChoice(resolved, effLevel, val) {
    if (!effLevel || !effLevel.by) return undefined;
    const by = effLevel.by, filters = (resolved && resolved.filters) || [];
    for (let i = 0; i < filters.length; i++) {
      if (!filters[i].level || !filters[i].level.by || filters[i].level.by.seg === undefined) return undefined;
    }
    if (by.part) { const pp = parse(val); return !pp.choices.length && pp.path.length ? pp.path : undefined; }
    if (by.seg !== undefined) {
      const segs = new Map();
      for (let i = 0; i < filters.length; i++) segs.set(filters[i].level.by.seg, String(filters[i].value));
      segs.set(by.seg, String(val));
      const maxS = Math.max(...segs.keys()), tail = [];
      for (let i = 0; i <= maxS; i++) { if (!segs.has(i) || !segs.get(i)) return undefined; tail.push(segs.get(i)); }
      return [...(resolved.curPath || []), ...tail];
    }
    return undefined;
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
  function makeFindIx() {
    const cap = 256;
    return {
      keyToDoc: new Map(),
      docKey: [],
      docParent: new Int32Array(cap),
      docFlags: new Uint8Array(cap),
      docCircleN: new Uint32Array(cap),
      docCap: cap,
      docLen: 0,
      realmIdToDoc: new Int32Array(0),

      docLabel: new Map(),
      docKind: new Map(),
      docOwnText: new Map(),
      docAliases: new Map(),
      docTokens: new Map(),
      docRecent: new Map(),
      docRounds: new Map(),
      docRoundActive: new Map(),
      docClaimed: new Map(),
      docAcceptedIn: new Map(),
      docDeclPub: new Map(),
      untrustedDeclCount: new Map(),
      appMetaCache: new Map(),

      postings: new Map(),
      vocab: null,
      vocabDirty: true,

      facetEntries: new Map(),
      facetPostings: new Map(),
      facetByObj: new Map(),

      lastRealmLen: 0,
      lastSlotCount: 0,
      lastInEpoch: -1,
      lastInTrustVer: 0,
      lastInDeclVer: 0,
      lastLogLen: 0,
      lastLogTs: 0,
      lastMineAnsSize: 0,
      lastTrustVer: 0,
      lastRoundSize: 0,
      appsDirty: true,
      roundsDirty: true,
      dirtyDecls: new Set(),
      seededDecls: false,
      usageCache: null,
      topCache: null,
      syncPromise: null,
      coldBuildMs: 0,
    };
  }

  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        declVer: 1,
        trustVer: 1,
        roundVer: 1,
        declCache: new Map(),   // pathKey -> { ver, decl, declared, mine }
        treeCache: new Map(),   // cacheKey -> result
        nextCache: new Map(),   // cacheKey -> result
        dirCache: null,         // { ver, pubTags: Map<pub, Set<tag>>, pubName: Map<pub, string> }
        knownLayers: new Set(), // pathKey strings that have a .layer claim
        minePaths: new Map(),   // sha -> pathSegs
        findIx: makeFindIx(),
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
            at: cn.path.slice(),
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
                at: cPath.slice(),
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
        if (n > 0) kids.push({ ref: "/" + segs.join("/"), at: segs.slice(), label: pd.decl.label || segs[segs.length - 1], kind: pd.decl.kind, n, late: lt, weight: w, more: true, object: true });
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
        const atPath = !pp.choices.length && pp.path.length ? pp.path.slice() : undefined;
        kids.push({
          ref: kidRef, ...(atPath ? { at: atPath } : {}), label: lab, kind: pd.declared ? pd.decl.kind : undefined,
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
      const atPath = exactPathForChoice(resolved, effLevel, val);
      kids.push({
        ref: kidRef,
        ...(atPath ? { at: atPath } : {}),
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

  // ---- deep search index & layer.find -------------------------------------------------------
  function isCjkCode(c) {
    return (c >= 0x4e00 && c <= 0x9fff)
      || (c >= 0x3400 && c <= 0x4dbf)
      || (c >= 0x3040 && c <= 0x30ff)
      || (c >= 0xac00 && c <= 0xd7af)
      || (c >= 0xf900 && c <= 0xfaff);
  }
  function isWordCode(c) {
    if ((c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39)) return true;
    if (c < 0xc0 || isCjkCode(c)) return false;
    if ((c >= 0x2000 && c <= 0x206f) || (c >= 0x3000 && c <= 0x303f) || (c >= 0xff00 && c <= 0xffef)) return false;
    return true;
  }

  function extractIndexTokens(text, outSet, cap) {
    const s = cleanText(text, 240).toLowerCase();
    const len = s.length;
    const lim = cap || MAX_DOC_TOKENS;
    let i = 0;
    while (i < len && outSet.size < lim) {
      const c = s.charCodeAt(i);
      if (isCjkCode(c)) {
        const start = i;
        while (i < len && isCjkCode(s.charCodeAt(i))) i++;
        const runLen = i - start;
        for (let j = start; j < i && outSet.size < lim; j++) {
          outSet.add(s[j]);
          if (j + 1 < i && outSet.size < lim) outSet.add(s.slice(j, j + 2));
        }
        if (runLen >= 3 && runLen <= 12 && outSet.size < lim) outSet.add(s.slice(start, i));
      } else if (isWordCode(c)) {
        const start = i;
        while (i < len && isWordCode(s.charCodeAt(i))) i++;
        const w = s.slice(start, i);
        if (w.length <= 64) outSet.add(w);
      } else {
        i++;
      }
    }
  }

  function parseQueryTerms(q) {
    const s = cleanText(q, 160).toLowerCase();
    const len = s.length;
    const terms = [];
    let i = 0;
    while (i < len && terms.length < 12) {
      const c = s.charCodeAt(i);
      if (isCjkCode(c)) {
        const start = i;
        while (i < len && isCjkCode(s.charCodeAt(i))) i++;
        terms.push({ type: "cjk", text: s.slice(start, i) });
      } else if (isWordCode(c)) {
        const start = i;
        while (i < len && isWordCode(s.charCodeAt(i))) i++;
        terms.push({ type: "word", text: s.slice(start, i) });
      } else {
        i++;
      }
    }
    return terms;
  }

  function addPosting(f, tok, docId) {
    const cur = f.postings.get(tok);
    if (cur === undefined) {
      f.postings.set(tok, docId);
      if (!isCjkCode(tok.charCodeAt(0))) f.vocabDirty = true;
    } else if (typeof cur === "number") {
      if (cur !== docId) f.postings.set(tok, [cur, docId]);
    } else if (cur[cur.length - 1] !== docId && !cur.includes(docId)) {
      cur.push(docId);
    }
  }

  function removePosting(f, tok, docId) {
    const cur = f.postings.get(tok);
    if (cur === undefined) return;
    if (typeof cur === "number") {
      if (cur === docId) { f.postings.delete(tok); if (!isCjkCode(tok.charCodeAt(0))) f.vocabDirty = true; }
      return;
    }
    const idx = cur.indexOf(docId);
    if (idx < 0) return;
    cur.splice(idx, 1);
    if (cur.length === 0) { f.postings.delete(tok); if (!isCjkCode(tok.charCodeAt(0))) f.vocabDirty = true; }
    else if (cur.length === 1) f.postings.set(tok, cur[0]);
  }

  function growDocs(f, need) {
    let cap = f.docCap;
    while (cap <= need) cap *= 2;
    const p = new Int32Array(cap); p.set(f.docParent); f.docParent = p;
    const fl = new Uint8Array(cap); fl.set(f.docFlags); f.docFlags = fl;
    const cn = new Uint32Array(cap); cn.set(f.docCircleN); f.docCircleN = cn;
    f.docCap = cap;
  }

  function ensureDoc(f, pk) {
    if (!pk) return -1;
    let id = f.keyToDoc.get(pk);
    if (id !== undefined) return id;
    const cut = pk.lastIndexOf("\n");
    const parentId = cut < 0 ? -1 : ensureDoc(f, pk.slice(0, cut));
    id = f.docLen++;
    if (id >= f.docCap) growDocs(f, id);
    f.keyToDoc.set(pk, id);
    f.docKey.push(pk);
    f.docParent[id] = parentId;
    f.docFlags[id] = 0;
    f.docCircleN[id] = 0;
    const seg = cut < 0 ? pk : pk.slice(cut + 1);
    const toks = new Set();
    extractIndexTokens(seg, toks, MAX_DOC_TOKENS);
    for (const t of toks) addPosting(f, t, id);
    return id;
  }

  function ownTextOf(f, docId) {
    const custom = f.docOwnText.get(docId);
    if (custom !== undefined) return custom;
    return segOfKey(f.docKey[docId]).toLowerCase();
  }

  function rebuildMutableDocText(f, docId) {
    const oldToks = f.docTokens.get(docId);
    if (oldToks) {
      for (let i = 0; i < oldToks.length; i++) removePosting(f, oldToks[i], docId);
    }
    const seg = segOfKey(f.docKey[docId]);
    const parts = [seg];
    const lab = f.docLabel.get(docId);
    if (lab) for (const s of allLangStrings(lab, 120)) parts.push(s);
    const knd = f.docKind.get(docId);
    if (knd) for (const s of allLangStrings(knd, 64)) parts.push(s);
    const al = f.docAliases.get(docId);
    if (al) {
      for (const v of al.values()) for (const s of allLangStrings(v, 160)) parts.push(s);
    }
    const low = parts.join(" ").toLowerCase().slice(0, 512);
    f.docOwnText.set(docId, low);
    const toks = new Set();
    for (let i = 0; i < parts.length && toks.size < MAX_DOC_TOKENS; i++) {
      extractIndexTokens(parts[i], toks, MAX_DOC_TOKENS);
    }
    const arr = [...toks];
    for (let i = 0; i < arr.length; i++) addPosting(f, arr[i], docId);
    f.docTokens.set(docId, arr);
  }

  function clearFacetEntriesForObj(f, objKey) {
    const old = f.facetByObj.get(objKey);
    if (!old) return;
    for (const fk of old) {
      const fe = f.facetEntries.get(fk);
      if (fe) {
        for (const t of fe.tokens) {
          const ps = f.facetPostings.get(t);
          if (ps) { ps.delete(fk); if (!ps.size) f.facetPostings.delete(t); }
        }
        f.facetEntries.delete(fk);
      }
    }
    f.facetByObj.delete(objKey);
  }

  function addFacetEntry(f, objKey, objDocId, facetId, facetLabel, level, bySig, val, label) {
    if (f.facetEntries.size >= MAX_TOTAL_FACET_ENTRIES) return;
    const fk = objKey + "\0" + bySig + "\0" + val;
    if (f.facetEntries.has(fk)) return;
    const objSegs = objKey ? objKey.split("\n") : [];
    const ref = format({ path: objSegs, choices: [{ facet: facetId, value: val }] });
    const textParts = [val, ...allLangStrings(label, 120), ...allLangStrings(facetLabel, 64), ...allLangStrings(level.label, 64)];
    const toks = new Set();
    for (let i = 0; i < textParts.length && toks.size < 24; i++) extractIndexTokens(textParts[i], toks, 24);
    const tokArr = [...toks];
    const fe = {
      key: fk, ref, objKey, objDocId, facetId, facetLabel: facetLabel || facetId,
      level, val, label: label || val,
      textLow: textParts.join(" ").toLowerCase().slice(0, 256),
      tokens: tokArr,
    };
    f.facetEntries.set(fk, fe);
    let set = f.facetByObj.get(objKey);
    if (!set) { set = new Set(); f.facetByObj.set(objKey, set); }
    set.add(fk);
    for (const t of tokArr) {
      let ps = f.facetPostings.get(t);
      if (!ps) { ps = new Set(); f.facetPostings.set(t, ps); }
      ps.add(fk);
    }
  }

  function bySigOf(by) {
    if (!by) return "";
    if (by.seg !== undefined) return "seg:" + by.seg;
    if (by.fact !== undefined) return "fact:" + by.fact + (by.steps ? ":" + by.steps.join(",") : "");
    if (by.kind) return "kind";
    if (by.from) return "from";
    if (by.tag) return "tag";
    if (by.time) return "time:" + by.time;
    if (by.part) return "part";
    return "";
  }

  function adjustUntrustedDecl(f, docId, nextPub) {
    const prev = f.docDeclPub.get(docId);
    if (prev && prev !== nextPub) {
      const c = (f.untrustedDeclCount.get(prev) || 0) - 1;
      if (c > 0) f.untrustedDeclCount.set(prev, c);
      else f.untrustedDeclCount.delete(prev);
      f.docDeclPub.delete(docId);
    }
    if (nextPub && prev !== nextPub) {
      f.docDeclPub.set(docId, nextPub);
      f.untrustedDeclCount.set(nextPub, (f.untrustedDeclCount.get(nextPub) || 0) + 1);
    }
  }

  async function indexOneDecl(k, s, f, dir, ix, objKey) {
    const segs = objKey ? objKey.split("\n") : [];
    const d = await readDecl(k, segs);
    clearFacetEntriesForObj(f, objKey);
    if (!objKey) return; // root isn't a search result item
    const docId = ensureDoc(f, objKey);
    let fl = f.docFlags[docId] & ~(F_DECL | F_MINE_DECL | F_CIRCLE_DECL);
    if (!d.declared) {
      f.docFlags[docId] = fl;
      adjustUntrustedDecl(f, docId, "");
      if (!(fl & F_APP)) { f.docLabel.delete(docId); f.docKind.delete(docId); }
      rebuildMutableDocText(f, docId);
      return;
    }
    fl |= F_DECL;
    const mePub = lc(k.id && k.id.pubHex);
    if (d.mine) {
      fl |= F_MINE_DECL;
      adjustUntrustedDecl(f, docId, "");
    } else {
      let signer = "";
      try {
        const best = await k.trust.best([...segs, LAYER_SEG]).catch(() => null);
        signer = lc(best && best.pub);
        if (!signer) {
          const cls = await k.ledger.at([...segs, LAYER_SEG]).catch(() => []);
          let latest = null;
          for (const c of cls) if (c && c.hash && (!latest || c.ts >= latest.ts)) latest = c;
          signer = lc(latest && latest.pub);
        }
      } catch {}
      if (signer && signer === mePub) {
        fl |= F_CIRCLE_DECL;
        adjustUntrustedDecl(f, docId, "");
      } else if (signer && dir.pubTags.has(signer)) {
        fl |= F_CIRCLE_DECL;
        adjustUntrustedDecl(f, docId, "");
      } else {
        adjustUntrustedDecl(f, docId, signer || "unknown");
      }
    }
    f.docFlags[docId] = fl;
    if (d.decl.label) f.docLabel.set(docId, d.decl.label);
    if (d.decl.kind) f.docKind.set(docId, d.decl.kind);
    rebuildMutableDocText(f, docId);

    // Fold part labels & seg:0 names onto canonical target objects; index non-path facet values.
    const isSpam = !(fl & (F_MINE_DECL | F_CIRCLE_DECL))
      && (f.untrustedDeclCount.get(f.docDeclPub.get(docId) || "") || 0) > SPAM_DECL_THRESHOLD;
    if (isSpam) return;

    if (Array.isArray(d.decl.parts)) {
      for (const pt of d.decl.parts) {
        if (!pt || !pt.label) continue;
        const pp = parse(pt.ref);
        if (!pp.path.length || pp.choices.length) continue;
        const tId = ensureDoc(f, keyOf(pp.path));
        let al = f.docAliases.get(tId);
        if (!al) { al = new Map(); f.docAliases.set(tId, al); }
        al.set("part:" + objKey, pt.label);
        rebuildMutableDocText(f, tId);
      }
    }
    let addedFacets = 0;
    for (const fc of d.decl.facets || []) {
      const lv0 = fc.levels && fc.levels[0];
      if (!lv0 || !lv0.by) continue;
      if (lv0.by.seg === 0 && lv0.names) {
        let segNamed = 0;
        for (const [val, nm] of Object.entries(lv0.names)) {
          if (segNamed >= MAX_FACET_VALS_PER_DECL) break;
          if (!val || BAD_SEG.has(val)) continue;
          const cKey = objKey + "\n" + val;
          const cId = ensureDoc(f, cKey);
          let al = f.docAliases.get(cId);
          if (!al) { al = new Map(); f.docAliases.set(cId, al); }
          al.set("seg:" + objKey + ":" + fc.id, nm);
          rebuildMutableDocText(f, cId);
          segNamed++;
        }
        continue;
      }
      if (lv0.by.part || lv0.by.seg !== undefined) continue;
      const bSig = bySigOf(lv0.by);
      if (lv0.names) {
        for (const [val, nm] of Object.entries(lv0.names)) {
          if (addedFacets >= MAX_FACET_VALS_PER_DECL) break;
          addFacetEntry(f, objKey, docId, fc.id, fc.label, lv0, bSig, val, nm);
          addedFacets++;
        }
      }
      if (lv0.by.kind && ix) {
        const node = ix.nodes.get(objKey);
        if (node) {
          const seenK = new Set();
          const stack = [node];
          let visited = 0;
          while (stack.length && visited < 512 && addedFacets < MAX_FACET_VALS_PER_DECL) {
            const cur = stack.pop(); visited++;
            for (const pid of cur.directPiles) {
              const p = ix.piles[pid];
              if (!p) continue;
              const kStr = ix.idToKind[p.kindId];
              if (!kStr || seenK.has(kStr)) continue;
              seenK.add(kStr);
              addFacetEntry(f, objKey, docId, fc.id, fc.label, lv0, bSig, kStr, levelName(ix, dir, lv0, kStr));
              addedFacets++;
              if (addedFacets >= MAX_FACET_VALS_PER_DECL) break;
            }
            for (const ck of cur.children) { const cn = ix.nodes.get(ck); if (cn) stack.push(cn); }
          }
        }
      }
      if (lv0.by.fact && ix && ix.bodyLru && ix.bodyLru.size) {
        const pre = objKey + "\n";
        for (const [bKey, body] of ix.bodyLru.entries()) {
          if (addedFacets >= MAX_FACET_VALS_PER_DECL) break;
          if (!bKey.startsWith(pre)) continue;
          const v = extractFact(body, lv0.by.fact, lv0.by.steps);
          if (!v) continue;
          addFacetEntry(f, objKey, docId, fc.id, fc.label, lv0, bSig, v, levelName(ix, dir, lv0, v));
          addedFacets++;
        }
      }
    }
  }

  function ensureVocab(f) {
    if (!f.vocabDirty && f.vocab) return f.vocab;
    const arr = [];
    for (const tok of f.postings.keys()) {
      if (tok && !isCjkCode(tok.charCodeAt(0))) arr.push(tok);
    }
    arr.sort();
    f.vocab = arr;
    f.vocabDirty = false;
    return arr;
  }

  function lowerBound(arr, target) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  async function syncFindIndex(k) {
    const s = st(k);
    const f = s.findIx;
    if (f.syncPromise) return f.syncPromise;
    const run = (async () => {
      const t0 = nowPerf();
      const isCold = f.docLen === 0;
      const ms = L().Matter && L().Matter._state ? L().Matter._state(k) : null;
      const ix = ms ? ms.ix : null;
      const rs = L().Round && L().Round._state ? L().Round._state(k) : null;
      const dir = await dirMap(k);
      let sliceStart = nowPerf();

      // 1. Incremental realm sync from ix.idToRealm (append-only)
      if (ix) {
        const rLen = ix.idToRealm.length;
        if (f.realmIdToDoc.length < rLen) {
          let nCap = Math.max(256, f.realmIdToDoc.length || 256);
          while (nCap < rLen) nCap *= 2;
          const nextArr = new Int32Array(nCap);
          nextArr.fill(-1);
          if (f.realmIdToDoc.length) nextArr.set(f.realmIdToDoc);
          f.realmIdToDoc = nextArr;
        }
        if (rLen > f.lastRealmLen) {
          for (let r = f.lastRealmLen; r < rLen; r++) {
            const rk = ix.idToRealm[r];
            f.realmIdToDoc[r] = rk ? ensureDoc(f, rk) : -1;
            if ((r & 2047) === 2047 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
          }
          f.lastRealmLen = rLen;
          f.topCache = null;
        }

        // 2. Circle activity counts from ix.pages (incremental by slot; reset only on trustVer change)
        const trustChanged = f.lastTrustVer !== s.trustVer;
        if (trustChanged) {
          f.docCircleN.fill(0, 0, f.docLen);
          for (let d = 0; d < f.docLen; d++) f.docFlags[d] &= ~F_CIRCLE_MATTER;
          f.lastSlotCount = 0;
          f.lastTrustVer = s.trustVer;
          f.topCache = null;
        }
        const totalSlots = ix.count;
        if (totalSlots > f.lastSlotCount) {
          const mePub = lc(k.id && k.id.pubHex);
          const nPubs = ix.idToPub.length;
          let hasCircle = false;
          const circleMask = new Uint8Array(nPubs);
          for (let i = 0; i < nPubs; i++) {
            const p = ix.idToPub[i];
            if (p && (p === mePub || dir.pubTags.has(p))) { circleMask[i] = 1; hasCircle = true; }
          }
          if (hasCircle) {
            const touched = new Map(); // leafDocId -> delta
            const PAGE_SIZE = 65536;
            const startSlot = f.lastSlotCount;
            const startPi = startSlot >>> 16;
            for (let pi = startPi; pi < ix.pages.length; pi++) {
              const pg = ix.pages[pi];
              const base = pi << 16;
              const off0 = pi === startPi ? (startSlot & 65535) : 0;
              const end = Math.min(PAGE_SIZE, totalSlots - base);
              const fromArr = pg.from, rArr = pg.realm;
              for (let off = off0; off < end; off++) {
                if (!circleMask[fromArr[off]]) continue;
                const dId = f.realmIdToDoc[rArr[off]];
                if (dId >= 0) touched.set(dId, (touched.get(dId) || 0) + 1);
              }
              if (nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
            }
            for (const [leaf, delta] of touched.entries()) {
              let cur = leaf;
              while (cur >= 0) {
                f.docCircleN[cur] += delta;
                f.docFlags[cur] |= F_CIRCLE_MATTER;
                cur = f.docParent[cur];
              }
            }
          }
          f.lastSlotCount = totalSlots;
          f.topCache = null;
        }
      }

      // 3. Seed & incrementally update declared .layer objects
      if (!f.seededDecls) {
        for (const pk of s.knownLayers) f.dirtyDecls.add(pk);
        for (const segs of s.minePaths.values()) f.dirtyDecls.add(keyOf(segs));
        f.seededDecls = true;
      }
      if (f.dirtyDecls.size) {
        const list = [...f.dirtyDecls];
        f.dirtyDecls.clear();
        for (let i = 0; i < list.length; i++) {
          await indexOneDecl(k, s, f, dir, ix, list[i]);
          if ((i & 31) === 31 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
        }
        f.topCache = null;
      }

      // 4. Sync external `in` links (claimed vs accepted belonging)
      if (ix && ix.inLinks && ix.inLinks.size > 0
        && (f.lastInEpoch !== ix.epoch || f.lastInTrustVer !== s.trustVer || f.lastInDeclVer !== s.declVer)) {
        for (const dId of f.docClaimed.keys()) f.docFlags[dId] &= ~F_CLAIMED;
        f.docClaimed.clear();
        f.docAcceptedIn.clear();
        for (const [slot, targets] of ix.inLinks.entries()) {
          if (slot < 0 || slot >= ix.count) continue;
          if (ix._get(slot, "state") !== ST_OPEN) continue;
          const homeKey = ix.idToRealm[ix._get(slot, "realm")] || "";
          const homeSegs = homeKey ? homeKey.split("\n") : [];
          const fromPub = ix.idToPub[ix._get(slot, "from")] || "";
          const isL = ix._get(slot, "late") === 1 ? 1 : 0;
          for (const tSegs of targets) {
            if (!tSegs || !tSegs.length || checkUnder(homeSegs, tSegs)) continue;
            const td = await readDecl(k, tSegs);
            const tKey = keyOf(tSegs);
            const tId = ensureDoc(f, tKey);
            if (acceptsSender(td.decl, fromPub, dir)) {
              let cur = tId;
              while (cur >= 0) {
                const cSegs = f.docKey[cur].split("\n");
                if (checkUnder(homeSegs, cSegs)) break;
                const rec = f.docAcceptedIn.get(cur) || { n: 0, late: 0 };
                rec.n++; rec.late += isL;
                f.docAcceptedIn.set(cur, rec);
                cur = f.docParent[cur];
              }
            } else {
              f.docClaimed.set(tId, (f.docClaimed.get(tId) || 0) + 1);
              f.docFlags[tId] |= F_CLAIMED;
            }
          }
        }
        f.lastInEpoch = ix.epoch;
        f.lastInTrustVer = s.trustVer;
        f.lastInDeclVer = s.declVer;
        f.topCache = null;
      }

      // 5. Sync rounds (realms that only exist as paths of rounds + round titles)
      if (rs && rs.rounds && (f.roundsDirty || rs.rounds.size !== f.lastRoundSize)) {
        for (const dId of f.docRounds.keys()) f.docFlags[dId] &= ~F_ROUND;
        f.docRounds.clear();
        f.docRoundActive.clear();
        const now = Date.now();
        let rc = 0;
        for (const entry of rs.rounds.values()) {
          if (!entry || !Array.isArray(entry.at) || !entry.at.length) continue;
          const rk = keyOf(entry.at);
          const dId = ensureDoc(f, rk);
          const hasRes = rs.results && rs.results.has(keyOf(entry.path));
          const active = !hasRes && (!entry.doc.closes || now <= entry.doc.closes);
          let cur = dId;
          while (cur >= 0) {
            f.docRounds.set(cur, (f.docRounds.get(cur) || 0) + 1);
            if (active) f.docRoundActive.set(cur, (f.docRoundActive.get(cur) || 0) + 1);
            f.docFlags[cur] |= F_ROUND;
            cur = f.docParent[cur];
          }
          if (entry.doc && entry.doc.title) {
            let al = f.docAliases.get(dId);
            if (!al) { al = new Map(); f.docAliases.set(dId, al); }
            al.set("round:" + entry.id, entry.doc.title);
            rebuildMutableDocText(f, dId);
          }
          if ((++rc & 63) === 63 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
        }
        f.lastRoundSize = rs.rounds.size;
        f.roundsDirty = false;
        f.topCache = null;
      }

      // 6. Sync installed programs under /hub
      if (f.appsDirty) {
        f.appsDirty = false;
        const rows = [];
        try {
          if (typeof k.listMenu === "function") {
            const m = await k.listMenu().catch(() => []);
            if (Array.isArray(m)) rows.push(...m);
          }
          if (typeof k.listInstall === "function") {
            const inst = await k.listInstall().catch(() => []);
            if (Array.isArray(inst)) rows.push(...inst);
          }
        } catch {}
        const seenApp = new Set();
        for (const r of rows) {
          const pSegs = r && Array.isArray(r.path) ? safeSegs(r.path) : null;
          if (!pSegs || pSegs.length < 2 || pSegs[0] !== "hub") continue;
          const ak = keyOf(pSegs);
          if (seenApp.has(ak)) continue;
          seenApp.add(ak);
          const dId = ensureDoc(f, ak);
          f.docFlags[dId] |= F_APP;
          let meta = f.appMetaCache.get(ak);
          if (!meta) {
            meta = (k.db && typeof k.db.meta === "function") ? await k.db.meta(pSegs).catch(() => null) : null;
            meta = obj(meta);
            f.appMetaCache.set(ak, meta);
          }
          const appName = cleanText(meta.name || r.name || pSegs[pSegs.length - 1], 120);
          if (!f.docLabel.has(dId) || !(f.docFlags[dId] & F_DECL)) f.docLabel.set(dId, appName);
          if (!f.docKind.has(dId)) f.docKind.set(dId, cleanText(meta.kind || "app", 64));
          const extra = [];
          if (meta.description || meta.desc) extra.push(cleanText(meta.description || meta.desc, 160));
          if (Array.isArray(r.shelf)) for (const sh of r.shelf) extra.push(cleanText(sh, 64));
          if (extra.length) {
            let al = f.docAliases.get(dId);
            if (!al) { al = new Map(); f.docAliases.set(dId, al); }
            al.set("app", extra.join(" "));
          }
          rebuildMutableDocText(f, dId);
        }
        f.topCache = null;
      }

      // 7. Sync recent usage (pkg.usage + matter.log + mineAns)
      const now = Date.now();
      if (!f.usageCache || now - f.usageCache.ts > 2000) {
        const u = k.local ? obj(await k.local.get(["pkg", "usage"]).catch(() => null)) : {};
        f.usageCache = { ts: now, map: u };
        for (const [pStr, row] of Object.entries(u)) {
          const last = Number(row && row.last) || 0;
          if (!last) continue;
          const pSegs = safeSegs(pStr);
          if (!pSegs || !pSegs.length) continue;
          const dId = f.keyToDoc.get(keyOf(pSegs));
          if (dId !== undefined && last > (f.docRecent.get(dId) || 0)) f.docRecent.set(dId, last);
        }
      }
      if (ms && Array.isArray(ms.log) && ms.log.length) {
        const topTs = Number(ms.log[0] && ms.log[0].ts) || 0;
        if (ms.log.length !== f.lastLogLen || topTs !== f.lastLogTs) {
          for (let i = 0; i < Math.min(200, ms.log.length); i++) {
            const e = ms.log[i];
            if (!e || !Array.isArray(e.at) || !e.at.length) continue;
            const dId = f.keyToDoc.get(keyOf(e.at));
            const ts = Number(e.ts) || 0;
            if (dId !== undefined && ts > (f.docRecent.get(dId) || 0)) f.docRecent.set(dId, ts);
          }
          f.lastLogLen = ms.log.length;
          f.lastLogTs = topTs;
        }
      }
      if (ix && ix.mineAns && ix.mineAns.size !== f.lastMineAnsSize) {
        let seen = 0;
        for (const [sl, ans] of ix.mineAns.entries()) {
          if (++seen > 4000) break;
          if (sl < 0 || sl >= ix.count) continue;
          const dId = f.realmIdToDoc[ix._get(sl, "realm")];
          const ts = Number(ans && ans.ts) || 0;
          if (dId >= 0 && ts > (f.docRecent.get(dId) || 0)) f.docRecent.set(dId, ts);
        }
        f.lastMineAnsSize = ix.mineAns.size;
      }

      if (isCold) f.coldBuildMs = nowPerf() - t0;
    })();
    f.syncPromise = run;
    try { await run; } finally { f.syncPromise = null; }
    return f;
  }

  function displayLabelOf(f, docId) {
    const lab = f.docLabel.get(docId);
    if (lab) return lab;
    const al = f.docAliases.get(docId);
    if (al) {
      for (const [k, v] of al.entries()) {
        if (k.startsWith("seg:") || k.startsWith("part:")) return v;
      }
    }
    return segOfKey(f.docKey[docId]);
  }

  function crumbsOfDoc(f, docId) {
    const chain = [];
    let cur = docId;
    while (cur >= 0) { chain.push(cur); cur = f.docParent[cur]; }
    const out = [];
    for (let i = chain.length - 1; i >= 0; i--) {
      const id = chain[i];
      const segs = f.docKey[id].split("\n");
      out.push({ ref: "/" + segs.join("/"), label: displayLabelOf(f, id) });
    }
    return out;
  }

  function docStats(f, ix, docId, lens) {
    const pk = f.docKey[docId];
    const node = ix ? ix.nodes.get(pk) : null;
    const acc = f.docAcceptedIn.get(docId);
    const openN = (node ? node.byState[ST_OPEN] : 0) + (acc ? acc.n : 0);
    const lateN = (node ? node.late[ST_OPEN] : 0) + (acc ? acc.late : 0);
    const mineN = node ? (node.byState[ST_MINE] + node.byState[ST_AUTO]) : 0;
    const roundN = f.docRounds.get(docId) || 0;
    const roundAct = f.docRoundActive.get(docId) || 0;
    const claimedN = f.docClaimed.get(docId) || 0;
    const circleN = f.docCircleN[docId] || 0;
    const recentTs = f.docRecent.get(docId) || 0;
    const flags = f.docFlags[docId];
    const rate = node && ix ? ix.nodeRate(node, Date.now()) : 0;
    const n = lens === "round" ? roundN : (lens === "matter" ? openN : (openN > 0 ? openN : roundN));
    const late = lens === "round" ? 0 : lateN;
    const hasDirect = !!(node && node.directPiles && node.directPiles.size > 0) || !!(flags & F_APP) || recentTs > 0;
    return { openN, lateN, mineN, roundN, roundAct, claimedN, circleN, recentTs, flags, rate, n, late, hasDirect };
  }

  function proximityScore(pk, fromKey, fromPre, fromParentKey, fromParentPre) {
    if (!fromKey) return 0;
    if (pk.startsWith(fromPre)) return 3;
    if (pk === fromKey) return 2;
    if (fromParentKey && pk.startsWith(fromParentPre)) return 1;
    return 0;
  }

  function scoreDoc(f, stObj, nearScore, textScore, matchWhy, now) {
    const { openN, lateN, mineN, roundN, roundAct, claimedN, circleN, recentTs, flags, rate, n, late } = stObj;
    const declPub = f.docDeclPub.get(stObj.docId) || "";
    const isSpamDecl = (flags & F_DECL) !== 0
      && (flags & (F_MINE_DECL | F_CIRCLE_DECL)) === 0
      && declPub !== ""
      && (f.untrustedDeclCount.get(declPub) || 0) > SPAM_DECL_THRESHOLD
      && mineN === 0 && circleN === 0 && recentTs === 0;
    const isClaimedOnly = claimedN > 0 && n === 0 && mineN === 0 && roundN === 0 && (flags & (F_DECL | F_APP)) === 0;

    const hasMine = mineN > 0 || (flags & F_MINE_DECL) !== 0;
    const hasCircle = circleN > 0 || (flags & F_CIRCLE_DECL) !== 0;
    const hasRecent = recentTs > 0;
    const hasLate = !isSpamDecl && late > 0;
    const hasOpen = !isSpamDecl && openN > 0;
    const isApp = (flags & F_APP) !== 0;
    const hasRound = roundN > 0;

    let concernTier = 0;
    let concernScore = 0;
    let activityScore = 0;
    if (!isSpamDecl && !isClaimedOnly) {
      if ((hasMine || hasCircle || hasRecent) && hasLate) concernTier = 5;
      else if ((hasMine || hasCircle || hasRecent) && hasOpen) concernTier = 4;
      else if (hasMine || hasCircle || hasRecent) concernTier = 3;
      else if (hasLate) concernTier = 2;
      else if (hasOpen || hasRound || isApp) concernTier = 1;

      if (hasLate) concernScore += 400 + Math.min(200, Math.log2(1 + late) * 20);
      if (hasMine) concernScore += 300 + Math.min(150, Math.log2(1 + mineN) * 15);
      if (hasCircle) concernScore += 250 + Math.min(150, Math.log2(1 + circleN) * 15);
      if (hasRecent) {
        const ageDays = Math.max(0, (now - recentTs) / 86400000);
        concernScore += 180 + Math.max(0, 100 - ageDays * 3);
      }
      if (hasOpen) concernScore += 80 + Math.min(80, Math.log2(1 + openN) * 8);
      if (hasRound) concernScore += 60 + Math.min(40, (roundAct || roundN) * 10);
      if (isApp) concernScore += 40;
      if (stObj.hasDirect) concernScore += 75;

      activityScore = Math.log2(1 + n) * 10 + Math.log2(1 + late) * 15 + Math.min(100, rate * 2) + (roundAct > 0 ? 12 : roundN > 0 ? 5 : 0);
    } else if (isSpamDecl) {
      concernTier = 0;
      concernScore = -10;
    } else {
      concernTier = 0;
      concernScore = -20;
    }

    const why = [];
    if (hasLate) why.push("late");
    if (hasMine) why.push("mine");
    if (hasCircle) why.push("circle");
    if (hasRecent) why.push("recent");
    if (hasOpen) why.push("open");
    if (hasRound) why.push("round");
    if (isApp) why.push("app");
    if (nearScore > 0) why.push("near");
    if (claimedN > 0) why.push("claimed");
    if (matchWhy) for (const w of matchWhy) if (!why.includes(w)) why.push(w);

    return { concernTier, concernScore, textScore, activityScore, nearScore, why };
  }

  function addPostingToMap(val, outMap, qual, cap) {
    if (val === undefined) return;
    if (typeof val === "number") {
      const prev = outMap.get(val) || 0;
      if (qual > prev) outMap.set(val, qual);
      return;
    }
    for (let i = 0; i < val.length; i++) {
      const d = val[i];
      const prev = outMap.get(d) || 0;
      if (qual > prev) outMap.set(d, qual);
      if (cap && outMap.size >= cap) break;
    }
  }

  function matchWordTerm(f, ix, word) {
    const hits = new Map();
    const kindHits = new Set();
    // 1. Exact token posting
    addPostingToMap(f.postings.get(word), hits, 100, 0);
    // 2. Prefix matches via sorted vocab binary search
    const vocab = ensureVocab(f);
    let idx = lowerBound(vocab, word);
    let matchedVocab = 0;
    while (idx < vocab.length && matchedVocab < 400) {
      const tok = vocab[idx++];
      if (!tok.startsWith(word)) break;
      if (tok !== word) {
        addPostingToMap(f.postings.get(tok), hits, 65, 25000);
        matchedVocab++;
      }
    }
    // 3. Substring fallback on vocab when exact+prefix yielded few hits
    if (hits.size < 32 && word.length >= 2) {
      let subM = 0;
      for (let i = 0; i < vocab.length && subM < 200; i++) {
        const tok = vocab[i];
        if (tok.length > word.length && !tok.startsWith(word) && tok.includes(word)) {
          addPostingToMap(f.postings.get(tok), hits, 35, 10000);
          subM++;
        }
      }
    }
    // 4. Kind index via existing ix.pilesByKind (no duplicate index!)
    if (ix && ix.idToKind.length) {
      for (let kid = 0; kid < ix.idToKind.length; kid++) {
        const kStr = ix.idToKind[kid] || "";
        const kLab = ix.kindLabels.get(kStr);
        const kTexts = [kStr, ...allLangStrings(kLab, 120)];
        let q = 0;
        for (let j = 0; j < kTexts.length; j++) {
          const low = kTexts[j].toLowerCase();
          if (low === word) { q = 95; break; }
          if (low.includes(word)) { if (60 > q) q = 60; }
        }
        if (q > 0) {
          const pSet = ix.pilesByKind.get(kid);
          if (pSet) {
            let added = 0;
            for (const pid of pSet) {
              const p = ix.piles[pid];
              if (!p) continue;
              const dId = f.realmIdToDoc[p.realmId];
              if (dId >= 0) {
                const prev = hits.get(dId) || 0;
                if (q > prev) hits.set(dId, q);
                kindHits.add(dId);
                if (++added >= 500) break;
              }
            }
          }
        }
      }
    }
    return { hits, kindHits };
  }

  function matchCjkAcrossChain(cjkStr, selfText, ancTexts) {
    if (selfText.includes(cjkStr)) return { ok: true, qual: 105, selfOnly: true };
    const L = cjkStr.length;
    if (L === 1) return { ok: false, qual: 0, selfOnly: false };
    // Exact DP over cjkStr (<= 32 chars): cover entire query across self + ancestors, with >=1 piece in self
    const capL = Math.min(L, 32);
    const s = capL === L ? cjkStr : cjkStr.slice(0, capL);
    const dp = new Uint8Array(capL + 1); // bit 1 = anc only, bit 2 = includes self
    dp[0] = 1;
    let maxSelf = 0;
    for (let i = 0; i < capL; i++) {
      if (!dp[i]) continue;
      for (let j = i + 1; j <= capL; j++) {
        const sub = s.slice(i, j);
        const pieceLen = j - i;
        if (selfText.includes(sub)) {
          dp[j] |= 2;
          if (pieceLen > maxSelf) maxSelf = pieceLen;
        } else {
          for (let a = 0; a < ancTexts.length; a++) {
            if (ancTexts[a].includes(sub)) { dp[j] |= dp[i]; break; }
          }
        }
      }
    }
    if ((dp[capL] & 2) === 0) return { ok: false, qual: 0, selfOnly: false };
    // Guard against spurious 1-char coincidences on long queries when self has multi-char CJK
    if (capL >= 4 && maxSelf < 2 && selfText.length > 1) return { ok: false, qual: 0, selfOnly: false };
    return { ok: true, qual: 75 + Math.min(20, maxSelf * 5), selfOnly: false };
  }

  function matchCjkTerm(f, ix, cjkStr) {
    const hits = new Map();
    const kindHits = new Set();
    const L = cjkStr.length;
    if (L === 1) {
      addPostingToMap(f.postings.get(cjkStr), hits, 90, 20000);
    } else if (L === 2) {
      addPostingToMap(f.postings.get(cjkStr), hits, 100, 20000);
      // Also allow 2-char cross-level (1 char at parent + 1 char at child)
      const tail = f.postings.get(cjkStr[1]);
      if (tail !== undefined) {
        const cands = typeof tail === "number" ? [tail] : tail;
        for (let i = 0; i < cands.length && i < 2000; i++) {
          const dId = cands[i];
          if (hits.has(dId)) continue;
          let p = f.docParent[dId];
          while (p >= 0) {
            if (ownTextOf(f, p).includes(cjkStr[0])) { hits.set(dId, 70); break; }
            p = f.docParent[p];
          }
        }
      }
    } else {
      const cands = new Set();
      const collect = (val) => {
        if (val === undefined) return;
        if (typeof val === "number") { cands.add(val); return; }
        for (let i = 0; i < val.length && cands.size < 10000; i++) cands.add(val[i]);
      };
      collect(f.postings.get(cjkStr));
      collect(f.postings.get(cjkStr.slice(-2)));
      collect(f.postings.get(cjkStr.slice(0, 2)));
      if (cands.size < 64) {
        collect(f.postings.get(cjkStr[L - 1]));
        collect(f.postings.get(cjkStr[0]));
      }
      for (const dId of cands) {
        const selfText = ownTextOf(f, dId);
        const ancTexts = [];
        let p = f.docParent[dId];
        while (p >= 0) { ancTexts.push(ownTextOf(f, p)); p = f.docParent[p]; }
        const res = matchCjkAcrossChain(cjkStr, selfText, ancTexts);
        if (res.ok) hits.set(dId, res.qual);
      }
    }
    // Check CJK kindLabels
    if (ix && ix.kindLabels && ix.kindLabels.size) {
      for (let kid = 0; kid < ix.idToKind.length; kid++) {
        const kLab = ix.kindLabels.get(ix.idToKind[kid]);
        if (!kLab) continue;
        const strs = allLangStrings(kLab, 120);
        if (strs.some((x) => x.includes(cjkStr))) {
          const pSet = ix.pilesByKind.get(kid);
          if (pSet) {
            let added = 0;
            for (const pid of pSet) {
              const p = ix.piles[pid];
              if (!p) continue;
              const dId = f.realmIdToDoc[p.realmId];
              if (dId >= 0) {
                const prev = hits.get(dId) || 0;
                if (70 > prev) hits.set(dId, 70);
                kindHits.add(dId);
                if (++added >= 500) break;
              }
            }
          }
        }
      }
    }
    return { hits, kindHits };
  }

  function matchFacetCandidates(f, terms, termMaps) {
    if (!f.facetEntries.size) return [];
    const candKeys = new Set();
    for (const t of terms) {
      if (t.type === "cjk") {
        const keys = [t.text];
        if (t.text.length >= 2) { keys.push(t.text.slice(-2)); keys.push(t.text.slice(0, 2)); }
        else keys.push(t.text[0]);
        for (const k of keys) {
          const ps = f.facetPostings.get(k);
          if (ps) for (const fk of ps) candKeys.add(fk);
        }
      } else {
        const ps = f.facetPostings.get(t.text);
        if (ps) for (const fk of ps) candKeys.add(fk);
        for (const [tok, set] of f.facetPostings.entries()) {
          if (tok !== t.text && tok.startsWith(t.text)) {
            for (const fk of set) { candKeys.add(fk); if (candKeys.size >= 500) break; }
          }
          if (candKeys.size >= 500) break;
        }
      }
    }
    const matched = [];
    for (const fk of candKeys) {
      const fe = f.facetEntries.get(fk);
      if (!fe) continue;
      let selfHitCount = 0;
      let score = 0;
      let okAll = true;
      for (let ti = 0; ti < terms.length; ti++) {
        const t = terms[ti];
        const inFe = fe.textLow.includes(t.text);
        if (inFe) {
          selfHitCount++;
          score += (fe.val.toLowerCase() === t.text || plainLabel(fe.label).toLowerCase() === t.text) ? 110 : 75;
          continue;
        }
        // Check if parent object or its ancestors match term ti
        let cur = fe.objDocId;
        let ancQ = 0;
        while (cur >= 0) {
          const q = termMaps[ti].hits.get(cur) || 0;
          if (q > ancQ) { ancQ = q; break; }
          cur = f.docParent[cur];
        }
        if (ancQ > 0) score += Math.floor(ancQ * 0.6);
        else { okAll = false; break; }
      }
      if (okAll && selfHitCount > 0) matched.push({ fe, textScore: score });
    }
    return matched;
  }

  function compareFind(a, b, hasQ, hasFrom) {
    if (b.concernTier !== a.concernTier) return b.concernTier - a.concernTier;
    if (hasFrom && b.nearScore !== a.nearScore) return b.nearScore - a.nearScore;
    if (hasQ) {
      if (b.textScore !== a.textScore) return b.textScore - a.textScore;
      if (b.concernScore !== a.concernScore) return b.concernScore - a.concernScore;
      if (b.activityScore !== a.activityScore) return b.activityScore - a.activityScore;
    } else {
      if (b.concernScore !== a.concernScore) return b.concernScore - a.concernScore;
      if (b.activityScore !== a.activityScore) return b.activityScore - a.activityScore;
    }
    return a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0;
  }

  async function find(k, p) {
    const o = obj(p);
    const qRaw = cleanText(o.q || "", 160);
    const qLow = qRaw.toLowerCase();
    const lens = o.lens === "round" ? "round" : o.lens === "matter" ? "matter" : "all";
    const limit = Math.max(1, Math.min(200, Math.floor(Number(o.limit) || 20)));
    const off = Math.max(0, Math.floor(Number(o.after) || 0));

    let fromPath = [];
    if (o.from) {
      try { fromPath = Array.isArray(o.from) ? toSegs(o.from) : parse(o.from).path; } catch {}
    }
    const fromKey = keyOf(fromPath);
    const fromPre = fromKey ? fromKey + "\n" : "";
    const fromParentKey = fromPath.length > 1 ? keyOf(fromPath.slice(0, -1)) : "";
    const fromParentPre = fromParentKey ? fromParentKey + "\n" : "";

    const s = st(k);
    const f = await syncFindIndex(k);
    const ix = L().Matter && L().Matter._state ? L().Matter._state(k).ix : null;
    const terms = parseQueryTerms(qRaw);
    const now = Date.now();

    // ---- Empty q: return what concerns me most right now ----
    if (!terms.length) {
      const topKey = `${ix ? ix.epoch : 0}|${s.declVer}|${s.trustVer}|${s.roundVer}|${lens}`;
      let baseList = f.topCache && f.topCache.key === topKey ? f.topCache.list : null;
      if (!baseList) {
        const cap = Math.max(256, off + limit + 64);
        const top = []; // bounded top-K array
        let minTier = -1;
        let minScore = -Infinity;
        let sliceStart = nowPerf();
        const recalcFloor = () => {
          top.sort((a, b) => compareFind(a, b, false, false));
          if (top.length > cap) top.length = cap;
          const last = top[top.length - 1];
          minTier = last.concernTier;
          minScore = last.concernScore;
        };
        for (let dId = 0; dId < f.docLen; dId++) {
          const pk = f.docKey[dId];
          const node = ix ? ix.nodes.get(pk) : null;
          const acc = f.docAcceptedIn.get(dId);
          const openN = (node ? node.byState[ST_OPEN] : 0) + (acc ? acc.n : 0);
          const lateN = (node ? node.late[ST_OPEN] : 0) + (acc ? acc.late : 0);
          const mineN = node ? (node.byState[ST_MINE] + node.byState[ST_AUTO]) : 0;
          const roundN = f.docRounds.get(dId) || 0;
          const flags = f.docFlags[dId];
          if (lens === "round" && roundN === 0) continue;
          if (lens === "matter" && openN === 0 && mineN === 0 && lateN === 0 && !(flags & (F_DECL | F_APP | F_CLAIMED))) continue;
          const circleN = f.docCircleN[dId] || 0;
          const recentTs = f.docRecent.get(dId) || 0;
          const hasMine = mineN > 0 || (flags & F_MINE_DECL) !== 0;
          const hasCircle = circleN > 0 || (flags & F_CIRCLE_DECL) !== 0;
          const hasRecent = recentTs > 0;
          const late = lens === "round" ? 0 : lateN;
          const n = lens === "round" ? roundN : (lens === "matter" ? openN : (openN > 0 ? openN : roundN));
          // Fast upper-bound tier check before allocating objects
          let estTier = 0;
          if ((hasMine || hasCircle || hasRecent) && late > 0) estTier = 5;
          else if ((hasMine || hasCircle || hasRecent) && openN > 0) estTier = 4;
          else if (hasMine || hasCircle || hasRecent) estTier = 3;
          else if (late > 0) estTier = 2;
          else if (openN > 0 || roundN > 0 || (flags & F_APP)) estTier = 1;
          if (top.length >= cap && estTier < minTier) {
            if ((dId & 8191) === 8191 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
            continue;
          }
          const stObj = docStats(f, ix, dId, lens);
          stObj.docId = dId;
          const sc = scoreDoc(f, stObj, 0, 0, null, now);
          if (sc.concernTier === 0 && stObj.claimedN === 0 && !(flags & (F_DECL | F_APP))) continue;
          if (top.length >= cap && (sc.concernTier < minTier || (sc.concernTier === minTier && sc.concernScore < minScore))) continue;
          top.push({ docId: dId, ref: "/" + pk.replace(/\n/g, "/"), stObj, ...sc });
          if (top.length >= cap * 2) recalcFloor();
          if ((dId & 8191) === 8191 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
        }
        top.sort((a, b) => compareFind(a, b, false, false));
        baseList = top.slice(0, cap);
        f.topCache = { key: topKey, list: baseList };
      }

      let scored;
      if (fromKey) {
        const seen = new Set();
        scored = [];
        const pushWithNear = (dId) => {
          if (seen.has(dId)) return;
          seen.add(dId);
          const pk = f.docKey[dId];
          const stObj = docStats(f, ix, dId, lens);
          stObj.docId = dId;
          if (lens === "round" && stObj.roundN === 0) return;
          const near = proximityScore(pk, fromKey, fromPre, fromParentKey, fromParentPre);
          const sc = scoreDoc(f, stObj, near, 0, null, now);
          scored.push({ docId: dId, ref: "/" + pk.replace(/\n/g, "/"), stObj, ...sc });
        };
        for (let i = 0; i < baseList.length; i++) pushWithNear(baseList[i].docId);
        // Also pull direct children / descendants near `from`
        const fromNode = ix ? ix.nodes.get(fromKey) : null;
        if (fromNode) {
          const stack = [fromNode];
          let walked = 0;
          while (stack.length && walked < 256) {
            const cur = stack.pop(); walked++;
            const dId = f.keyToDoc.get(cur.key);
            if (dId !== undefined) pushWithNear(dId);
            for (const ck of cur.children) { const cn = ix.nodes.get(ck); if (cn) stack.push(cn); }
          }
        }
        scored.sort((a, b) => compareFind(a, b, false, true));
      } else {
        scored = baseList;
      }

      const page = scored.slice(off, off + limit);
      const items = page.map((c) => {
        const path = f.docKey[c.docId].split("\n");
        return {
          ref: c.ref,
          path,
          label: displayLabelOf(f, c.docId),
          kind: f.docKind.get(c.docId),
          crumbs: crumbsOfDoc(f, c.docId),
          n: c.stObj.n,
          late: c.stObj.late,
          mine: c.stObj.mineN,
          why: c.why,
        };
      });
      return { items, next: off + limit < scored.length ? String(off + limit) : null };
    }

    // ---- Non-empty q: multi-term + cross-level + CJK + kinds + facet values ----
    const termMaps = [];
    for (let i = 0; i < terms.length; i++) {
      const t = terms[i];
      termMaps.push(t.type === "cjk" ? matchCjkTerm(f, ix, t.text) : matchWordTerm(f, ix, t.text));
    }

    const results = [];
    const seenDoc = new Set();

    if (terms.length === 1) {
      const m0 = termMaps[0];
      let cnt = 0;
      let sliceStart = nowPerf();
      for (const [dId, tQual] of m0.hits.entries()) {
        seenDoc.add(dId);
        const pk = f.docKey[dId];
        const stObj = docStats(f, ix, dId, lens);
        stObj.docId = dId;
        if (lens === "round" && stObj.roundN === 0) continue;
        const near = proximityScore(pk, fromKey, fromPre, fromParentKey, fromParentPre);
        const labLow = plainLabel(displayLabelOf(f, dId)).toLowerCase();
        const segLow = segOfKey(pk).toLowerCase();
        let textScore = tQual + 40;
        if (labLow === qLow || segLow === qLow) textScore += 600;
        else if (labLow.startsWith(qLow) || segLow.startsWith(qLow)) textScore += 400;
        else if (ownTextOf(f, dId).includes(qLow)) textScore += 150;
        // Prefer shallower canonical object on equal text match
        const depth = pk.split("\n").length;
        textScore -= Math.min(20, depth * 2);
        const mWhy = [m0.kindHits.has(dId) ? "kind" : (f.docLabel.has(dId) ? "label" : "path")];
        const sc = scoreDoc(f, stObj, near, textScore, mWhy, now);
        results.push({ docId: dId, fe: null, ref: "/" + pk.replace(/\n/g, "/"), stObj, ...sc });
        if ((++cnt & 4095) === 4095 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
      }
    } else {
      // Multi-term: every term must match self or an ancestor, and >=1 term must match self directly.
      // Gather candidate docs from term hit maps (preferring smaller sets + leaf terms).
      const order = termMaps.map((m, i) => ({ i, size: m.hits.size })).sort((a, b) => a.size - b.size);
      const cands = new Set();
      // Any term with 0 hits means no canonical doc can match all terms
      if (order[0].size > 0) {
        for (let oi = 0; oi < order.length; oi++) {
          const m = termMaps[order[oi].i];
          if (m.hits.size <= 15000 || cands.size === 0) {
            for (const dId of m.hits.keys()) {
              cands.add(dId);
              if (cands.size >= 30000) break;
            }
          }
        }
        // Also if smallest term is an ancestor (e.g., "harbour" = 2 docs) and another term is huge,
        // expand small ancestor subtrees via ix.nodes so deep descendants are never missed!
        if (ix && order[0].size <= 64) {
          const mSmall = termMaps[order[0].i];
          for (const ancId of mSmall.hits.keys()) {
            const ancNode = ix.nodes.get(f.docKey[ancId]);
            if (!ancNode) continue;
            const stack = [ancNode];
            let walked = 0;
            while (stack.length && walked < 4000) {
              const cur = stack.pop(); walked++;
              const dId = f.keyToDoc.get(cur.key);
              if (dId !== undefined) {
                for (let ti = 0; ti < termMaps.length; ti++) {
                  if (ti !== order[0].i && termMaps[ti].hits.has(dId)) { cands.add(dId); break; }
                }
              }
              for (const ck of cur.children) { const cn = ix.nodes.get(ck); if (cn) stack.push(cn); }
            }
          }
        }
      }

      let cnt = 0;
      let sliceStart = nowPerf();
      for (const dId of cands) {
        let selfMatched = 0;
        let textScore = 0;
        let allOk = true;
        let hitKind = false;
        for (let ti = 0; ti < termMaps.length; ti++) {
          const m = termMaps[ti];
          const sq = m.hits.get(dId) || 0;
          if (sq > 0) {
            selfMatched++;
            textScore += sq + 40;
            if (m.kindHits.has(dId)) hitKind = true;
            continue;
          }
          let p = f.docParent[dId];
          let bestAnc = 0;
          while (p >= 0) {
            const aq = m.hits.get(p) || 0;
            if (aq > bestAnc) { bestAnc = aq; break; }
            p = f.docParent[p];
          }
          if (bestAnc > 0) textScore += bestAnc + 10;
          else { allOk = false; break; }
        }
        if (!allOk || selfMatched === 0) continue;
        seenDoc.add(dId);
        const pk = f.docKey[dId];
        const stObj = docStats(f, ix, dId, lens);
        stObj.docId = dId;
        if (lens === "round" && stObj.roundN === 0) continue;
        const near = proximityScore(pk, fromKey, fromPre, fromParentKey, fromParentPre);
        const labLow = plainLabel(displayLabelOf(f, dId)).toLowerCase();
        if (labLow === qLow) textScore += 600;
        else if (labLow.startsWith(qLow)) textScore += 400;
        textScore += selfMatched * 25;
        const mWhy = [hitKind ? "kind" : (f.docLabel.has(dId) ? "label" : "path")];
        const sc = scoreDoc(f, stObj, near, textScore, mWhy, now);
        results.push({ docId: dId, fe: null, ref: "/" + pk.replace(/\n/g, "/"), stObj, ...sc });
        if ((++cnt & 4095) === 4095 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
      }
    }

    // Add matching non-path facet values (canonical per objKey + bySig + val)
    const facetMatches = matchFacetCandidates(f, terms, termMaps);
    for (let i = 0; i < facetMatches.length; i++) {
      const { fe, textScore } = facetMatches[i];
      const stObj = docStats(f, ix, fe.objDocId, lens);
      stObj.docId = fe.objDocId;
      if (lens === "round" && stObj.roundN === 0) continue;
      const pk = f.docKey[fe.objDocId];
      const near = proximityScore(pk, fromKey, fromPre, fromParentKey, fromParentPre);
      const sc = scoreDoc(f, stObj, near, textScore, ["facet"], now);
      results.push({ docId: fe.objDocId, fe, ref: fe.ref, stObj, ...sc });
    }

    results.sort((a, b) => compareFind(a, b, true, !!fromKey));
    const page = results.slice(off, off + limit);
    const items = [];
    for (let i = 0; i < page.length; i++) {
      const c = page[i];
      const path = f.docKey[c.docId].split("\n");
      if (c.fe) {
        const fe = c.fe;
        let n = 0, late = 0, mine = 0;
        if (lens === "round") {
          const rPred = await matchRound(k, fe.ref).catch(() => null);
          const rs = L().Round && L().Round._state ? L().Round._state(k) : null;
          if (rPred && rs && rs.rounds) {
            for (const entry of rs.rounds.values()) {
              if (rPred({ at: entry.at, opens: entry.doc.opens || 0, closes: entry.doc.closes || 0, state: "" })) n++;
            }
          }
        } else if (ix) {
          if (fe.level.by.kind) {
            const kId = ix.kindToId.get(fe.val);
            const pSet = kId !== undefined ? ix.pilesByKind.get(kId) : null;
            const pre = fe.objKey + "\n";
            if (pSet) {
              for (const pid of pSet) {
                const pl = ix.piles[pid];
                if (!pl) continue;
                if (pl.realmKey === fe.objKey || pl.realmKey.startsWith(pre)) {
                  n += pl.byState[ST_OPEN];
                  late += pl.late[ST_OPEN];
                  mine += pl.byState[ST_MINE] + pl.byState[ST_AUTO];
                }
              }
            }
          } else {
            const resolved = await resolveRef(k, fe.ref);
            const sc = await collectScopeSlots(k, resolved, ST_OPEN, { left: 500 });
            n = sc.slots.length;
            for (let j = 0; j < sc.slots.length; j++) if (ix._get(sc.slots[j], "late") === 1) late++;
          }
        }
        const crumbs = crumbsOfDoc(f, c.docId);
        crumbs.push({ ref: fe.ref, label: fe.label });
        items.push({
          ref: fe.ref,
          path,
          label: fe.label,
          kind: fe.facetLabel,
          crumbs,
          n,
          late,
          mine,
          why: c.why,
        });
      } else {
        items.push({
          ref: c.ref,
          path,
          label: displayLabelOf(f, c.docId),
          kind: f.docKind.get(c.docId),
          crumbs: crumbsOfDoc(f, c.docId),
          n: c.stObj.n,
          late: c.stObj.late,
          mine: c.stObj.mineN,
          why: c.why,
        });
      }
    }
    return { items, next: off + limit < results.length ? String(off + limit) : null };
  }

  // ---- layer.next (relevance-weighted information gain narrowing) ---------------------------
  function scoreFacetSplit(buckets, totalW, looseW, overflowW, limit) {
    if (buckets.length < 2) return 0;
    let placedW = overflowW;
    for (let i = 0; i < buckets.length; i++) placedW += buckets[i].relW;
    const W = Math.max(placedW + looseW, totalW, 1e-9);
    const m = Math.min(buckets.length, limit);
    let h = 0;
    for (let i = 0; i < m; i++) {
      const p = buckets[i].relW / W;
      if (p > 0) h -= p * Math.log2(p);
    }
    const coverage = placedW / W;
    return h * coverage;
  }

  function sortChoicesRel(buckets) {
    buckets.sort((a, b) => (b.relW - a.relW) || (b.late - a.late) || (b.n - a.n) || plainLabel(a.label).localeCompare(plainLabel(b.label)));
    return buckets;
  }

  function evalNodeRelW(ix, f, cn, stIdx) {
    const n = cn.byState[stIdx];
    const lt = cn.late[stIdx];
    const mineN = cn.byState[ST_MINE] + cn.byState[ST_AUTO];
    const maxW = ix.nodeMaxWeight(cn, stIdx);
    const dId = f.keyToDoc.get(cn.key);
    const circleN = dId !== undefined ? f.docCircleN[dId] : 0;
    return n + lt * 6 + Math.min(n, mineN) * 4 + Math.min(n, circleN) * 8 + n * maxW * 0.5;
  }

  async function evalNextMatterAt(k, s, f, ix, dir, resolved, chosenFacets, stIdx, limit) {
    const facets = (resolved.curDecl.decl.facets || []).filter((fc) => !chosenFacets.has(fc.id));
    if (!facets.length) return [];

    const curPath = resolved.curPath;
    const curKey = keyOf(curPath);
    const hasExtParts = (resolved.curDecl.decl.parts || []).some((pt) => {
      const pp = parse(pt.ref);
      return pp.choices.length > 0 || !checkUnder(pp.path, curPath);
    });
    const hasIn = !!(ix.inLinks && ix.inLinks.size);
    const mePub = lc(k.id && k.id.pubHex);
    const circlePubMask = new Uint8Array(ix.idToPub.length);
    for (let i = 0; i < ix.idToPub.length; i++) {
      const p = ix.idToPub[i];
      if (p && (p === mePub || dir.pubTags.has(p))) circlePubMask[i] = 1;
    }

    const candidates = []; // { facet, label, buckets, totalN, totalW, looseW, overflow, exact, order }
    const pileFacets = []; // fast pile-level facets (by.seg, by.kind when no filters & no extParts & no inLinks)
    const scanFacets = []; // columnar single-pass facets (by.from, by.tag, by.time, or filtered)
    const factFacets = []; // budgeted body-read facets

    for (let fi = 0; fi < facets.length; fi++) {
      const fc = facets[fi];
      const lvlIdx = resolved.facetDepth.get(fc.id) || 0;
      const level = fc.levels[lvlIdx] || null;
      const isImplicitPath = fc.id === "path" && !fc.levels.length;
      const isSeg0Path = fc.id === "path" && lvlIdx === 0 && level && level.by && level.by.seg === 0;
      const effLevel = level || (isImplicitPath ? { by: { seg: lvlIdx } } : null);
      if (!effLevel || !effLevel.by) continue;
      const qLabel = (effLevel.label) || fc.label || fc.id;

      // 1. Fast path for implicit/seg0 path with no filters & no external parts
      if ((isImplicitPath || isSeg0Path) && !resolved.filters.length && !hasExtParts) {
        const node = ix.nodes.get(curKey);
        let totalN = node ? node.byState[stIdx] : 0;
        let totalW = 0;
        let placedN = 0;
        const kidMap = new Map();
        if (node) {
          for (const ck of node.children) {
            const cn = ix.nodes.get(ck);
            if (!cn) continue;
            const n = cn.byState[stIdx];
            if (n <= 0) continue;
            placedN += n;
            const relW = evalNodeRelW(ix, f, cn, stIdx);
            totalW += relW;
            const hasOwn = s.knownLayers.has(ck);
            const cd = hasOwn ? await readDecl(k, cn.path) : null;
            const lab = (effLevel.names && Object.prototype.hasOwnProperty.call(effLevel.names, cn.seg) && effLevel.names[cn.seg])
              || (cd && cd.declared && cd.decl.label) || cn.seg;
            kidMap.set(cn.seg, {
              ref: "/" + cn.path.join("/"),
              at: cn.path.slice(),
              label: lab,
              kind: cd && cd.declared ? cd.decl.kind : undefined,
              object: !!(cd && cd.declared),
              n,
              late: cn.late[stIdx],
              relW,
            });
          }
        }
        let looseN = Math.max(0, totalN - placedN);
        if (hasIn) {
          const realmMask = buildRealmMask(ix, [curPath]);
          const inRes = await collectInLinks(k, ix, curPath, [curPath], realmMask, stIdx, dir);
          for (const [sl, tSegs] of inRes.accepted.entries()) {
            totalN++;
            const isL = ix._get(sl, "late") === 1 ? 1 : 0;
            const w = ix._get(sl, "weight");
            const isC = circlePubMask[ix._get(sl, "from")];
            const rw = 1 + isL * 6 + isC * 8 + w * 0.5;
            totalW += rw;
            if (tSegs.length > curPath.length) {
              const seg = tSegs[curPath.length];
              let kd = kidMap.get(seg);
              if (!kd) {
                const cPath = [...curPath, seg];
                const ck = keyOf(cPath);
                const cd = s.knownLayers.has(ck) ? await readDecl(k, cPath) : null;
                kd = {
                  ref: "/" + cPath.join("/"),
                  at: cPath.slice(),
                  label: (effLevel.names && Object.prototype.hasOwnProperty.call(effLevel.names, seg) && effLevel.names[seg])
                    || (cd && cd.declared && cd.decl.label) || seg,
                  kind: cd && cd.declared ? cd.decl.kind : undefined,
                  object: !!(cd && cd.declared),
                  n: 0, late: 0, relW: 0,
                };
                kidMap.set(seg, kd);
              }
              kd.n++; kd.late += isL; kd.relW += rw;
            } else {
              looseN++;
            }
          }
        }
        const looseW = looseN;
        totalW += looseW;
        candidates.push({
          facet: fc.id, label: qLabel,
          buckets: sortChoicesRel([...kidMap.values()]),
          totalN, totalW, looseW, overflow: { n: 0, relW: 0 }, exact: true, order: fi,
        });
        continue;
      }

      // 2. Root implicit `things` facet
      if (!curPath.length && !resolved.filters.length && fc.id === "things" && !resolved.curDecl.declared) {
        const all = ix.nodes.get("");
        const totalN = all ? all.byState[stIdx] : 0;
        const buckets = [];
        let heldN = 0, placedW = 0;
        for (const pk of s.knownLayers) {
          const segs = pk.split("\n");
          if (segs.some((_, i) => i > 0 && s.knownLayers.has(segs.slice(0, i).join("\n")))) continue;
          const pd = await readDecl(k, segs);
          if (!pd.declared) continue;
          const cn = ix.nodes.get(pk);
          const n = cn ? cn.byState[stIdx] : 0;
          if (n <= 0) continue;
          const relW = evalNodeRelW(ix, f, cn, stIdx);
          heldN += n; placedW += relW;
          buckets.push({
            ref: "/" + segs.join("/"),
            at: segs.slice(),
            label: pd.decl.label || segs[segs.length - 1],
            kind: pd.decl.kind,
            object: true,
            n, late: cn.late[stIdx], relW,
          });
        }
        const looseW = Math.max(0, totalN - heldN);
        candidates.push({
          facet: fc.id, label: qLabel,
          buckets: sortChoicesRel(buckets),
          totalN, totalW: placedW + looseW, looseW, overflow: { n: 0, relW: 0 }, exact: true, order: fi,
        });
        continue;
      }

      // 3. Declared `{ by: { part: true } }` facet
      if (effLevel.by.part) {
        const parts = await resolveParts(k, curPath, resolved.curDecl.decl);
        const curNode = ix.nodes.get(curKey);
        const useFast = !resolved.filters.length && !hasIn && !hasExtParts;
        const baseScope = useFast ? null : await collectScopeSlots(k, resolved, stIdx);
        const totalN = useFast ? (curNode ? curNode.byState[stIdx] : 0) : baseScope.slots.length;
        const buckets = [];
        let placedN = 0, placedW = 0;
        for (const pt of parts) {
          const pp = parse(pt.ref);
          if (resolved.visited.has(keyOf(pp.path))) continue;
          const kidRef = resolved.ref + "~" + encodeURIComponent(fc.id) + "=" + encodeURIComponent(pt.ref);
          let n = 0, lt = 0, relW = 0;
          if (useFast && !pp.choices.length) {
            const pNode = ix.nodes.get(keyOf(pp.path));
            if (pNode) { n = pNode.byState[stIdx]; lt = pNode.late[stIdx]; relW = evalNodeRelW(ix, f, pNode, stIdx); }
          } else {
            const subRes = await resolveRef(k, kidRef);
            if (subRes.invalid) continue;
            const subSlots = await collectScopeSlots(k, subRes, stIdx);
            n = subSlots.slots.length;
            for (let j = 0; j < n; j++) {
              const sl = subSlots.slots[j];
              const isL = ix._get(sl, "late") === 1 ? 1 : 0;
              lt += isL;
              relW += 1 + isL * 6 + circlePubMask[ix._get(sl, "from")] * 8 + ix._get(sl, "weight") * 0.5;
            }
          }
          if (n <= 0) continue;
          placedN += n; placedW += relW;
          const pd = await readDecl(k, pp.path);
          const lab = (effLevel.names && Object.prototype.hasOwnProperty.call(effLevel.names, pt.ref) && effLevel.names[pt.ref])
            || pt.label || (pd.declared && pd.decl.label) || (pp.path.length ? pp.path[pp.path.length - 1] : pt.ref);
          const atPath = !pp.choices.length && pp.path.length ? pp.path.slice() : undefined;
          buckets.push({ ref: kidRef, ...(atPath ? { at: atPath } : {}), label: lab, kind: pd.declared ? pd.decl.kind : undefined, object: true, n, late: lt, relW });
        }
        const looseW = Math.max(0, totalN - placedN);
        candidates.push({
          facet: fc.id, label: qLabel,
          buckets: sortChoicesRel(buckets),
          totalN, totalW: placedW + looseW, looseW, overflow: { n: 0, relW: 0 }, exact: baseScope ? baseScope.exact : true, order: fi,
        });
        continue;
      }

      // 4. Fact facets (budgeted body reads)
      if (effLevel.by.fact !== undefined) {
        factFacets.push({ fc, effLevel, qLabel, order: fi });
        continue;
      }

      // 5. Fast pile-level aggregation for seg / kind when no filters, no extParts, no inLinks
      if (!resolved.filters.length && !hasExtParts && !hasIn && (effLevel.by.seg !== undefined || effLevel.by.kind)) {
        pileFacets.push({ fc, effLevel, qLabel, order: fi, buckets: new Map(), overflow: { n: 0, relW: 0 }, looseW: 0 });
        continue;
      }

      // 6. Remaining sync facets (from, tag, time, or filtered) -> single combined columnar pass
      scanFacets.push({
        fc, effLevel, qLabel, order: fi,
        evalFn: makeSyncEval(ix, dir, curPath, effLevel),
        buckets: new Map(), overflow: { n: 0, relW: 0 }, looseW: 0,
      });
    }

    // Helper to place a value into a facet bucket map
    const addB = (entry, val, n, lt, relW) => {
      if (val == null || val === "") { entry.looseW += relW; return; }
      if (Array.isArray(val)) {
        if (!val.length) { entry.looseW += relW; return; }
        for (let j = 0; j < val.length; j++) addB(entry, val[j], n, lt, relW);
        return;
      }
      let b = entry.buckets.get(val);
      if (!b) {
        if (entry.buckets.size >= MAX_VALUES) { entry.overflow.n += n; entry.overflow.relW += relW; return; }
        b = { n: 0, late: 0, relW: 0 };
        entry.buckets.set(val, b);
      }
      b.n += n; b.late += lt; b.relW += relW;
    };

    // Execute fast node-level aggregation for by.seg facets & pile-level for by.kind facets
    if (pileFacets.length) {
      const rootNode = ix.nodes.get(curKey);
      const segPfs = [];
      const kindPfs = [];
      for (let i = 0; i < pileFacets.length; i++) {
        if (pileFacets[i].effLevel.by.kind) kindPfs.push(pileFacets[i]);
        else segPfs.push(pileFacets[i]);
      }

      // 1. Node-level O(nodes at depth <= segIdx) for by.seg facets (zero pile scan!)
      for (let si = 0; si < segPfs.length; si++) {
        const pf = segPfs[si];
        const wantDepth = pf.effLevel.by.seg;
        let totalN = rootNode ? rootNode.byState[stIdx] : 0;
        let placedN = 0, placedW = 0;
        if (rootNode && totalN > 0) {
          let frontier = [rootNode];
          let sliceStart = nowPerf();
          for (let d = 0; d <= wantDepth && frontier.length; d++) {
            const nextF = [];
            for (let fi = 0; fi < frontier.length; fi++) {
              const nd = frontier[fi];
              for (const ck of nd.children) {
                const cn = ix.nodes.get(ck);
                if (!cn || cn.byState[stIdx] <= 0) continue;
                if (d === wantDepth) {
                  const n = cn.byState[stIdx];
                  const lt = cn.late[stIdx];
                  const rw = evalNodeRelW(ix, f, cn, stIdx);
                  placedN += n; placedW += rw;
                  addB(pf, cn.seg, n, lt, rw);
                } else {
                  nextF.push(cn);
                }
              }
              if ((fi & 2047) === 2047 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
            }
            frontier = nextF;
          }
        }
        const looseW = Math.max(0, totalN - placedN);
        const list = [];
        for (const [val, b] of pf.buckets.entries()) {
          const atPath = exactPathForChoice(resolved, pf.effLevel, val);
          list.push({
            ref: resolved.ref + "~" + encodeURIComponent(pf.fc.id) + "=" + encodeURIComponent(val),
            ...(atPath ? { at: atPath } : {}),
            label: levelName(ix, dir, pf.effLevel, val),
            n: b.n, late: b.late, relW: b.relW,
          });
        }
        candidates.push({
          facet: pf.fc.id, label: pf.qLabel,
          buckets: sortChoicesRel(list),
          totalN, totalW: placedW + looseW, looseW, overflow: pf.overflow,
          exact: pf.overflow.n === 0, order: pf.order,
        });
      }

      // 2. Pile-level single pass for by.kind facets
      if (kindPfs.length) {
        let totalN = 0, totalW = 0;
        if (rootNode && rootNode.byState[stIdx] > 0) {
          const nKinds = ix.idToKind.length;
          const kN = new Int32Array(nKinds);
          const kL = new Int32Array(nKinds);
          const kW = new Float64Array(nKinds);
          const stack = [rootNode];
          let visited = 0;
          let sliceStart = nowPerf();
          while (stack.length) {
            const nd = stack.pop();
            if (nd.byState[stIdx] <= 0) continue;
            if (nd.directPiles.size) {
              const dId = f.keyToDoc.get(nd.key);
              const hasMineNode = (nd.byState[ST_MINE] + nd.byState[ST_AUTO]) > 0 ? 2 : 0;
              const ndCircle = dId !== undefined && f.docCircleN[dId] > 0 ? 4 : 0;
              const mult = 1 + hasMineNode + ndCircle;
              for (const pid of nd.directPiles) {
                const pl = ix.piles[pid];
                if (!pl) continue;
                const n = pl.byState[stIdx];
                if (n <= 0) continue;
                const lt = pl.late[stIdx];
                const relW = n * mult + lt * 6;
                totalN += n; totalW += relW;
                const kid = pl.kindId;
                kN[kid] += n; kL[kid] += lt; kW[kid] += relW;
              }
            }
            for (const ck of nd.children) {
              const cn = ix.nodes.get(ck);
              if (cn && cn.byState[stIdx] > 0) stack.push(cn);
            }
            if ((++visited & 4095) === 4095 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
          }
          for (let i = 0; i < kindPfs.length; i++) {
            const pf = kindPfs[i];
            const list = [];
            for (let kid = 0; kid < nKinds; kid++) {
              if (kN[kid] <= 0) continue;
              const val = ix.idToKind[kid];
              if (!val) continue;
              list.push({
                ref: resolved.ref + "~" + encodeURIComponent(pf.fc.id) + "=" + encodeURIComponent(val),
                label: levelName(ix, dir, pf.effLevel, val),
                n: kN[kid], late: kL[kid], relW: kW[kid],
              });
            }
            candidates.push({
              facet: pf.fc.id, label: pf.qLabel,
              buckets: sortChoicesRel(list),
              totalN, totalW, looseW: 0, overflow: { n: 0, relW: 0 },
              exact: true, order: pf.order,
            });
          }
        }
      }
    }

    // Execute single-pass columnar / subtree scan for remaining sync facets
    if (scanFacets.length) {
      const hasFactFilter = resolved.filters.some((fl) => fl.level.by.fact !== undefined);
      const scope = await gatherScope(k, curPath);
      const realmMask = buildRealmMask(ix, scope.paths);
      const { accepted } = await collectInLinks(k, ix, curPath, scope.paths, realmMask, stIdx, dir);
      let totalN = 0, totalW = 0, exact = true;

      if (!hasFactFilter && !scope.choiceParts.length) {
        const syncFilters = resolved.filters.map((fl) => ({ fn: makeSyncEval(ix, dir, fl.objPath, fl.level), value: fl.value }));
        const curNode = ix.nodes.get(curKey);
        const useSubtreeSlots = !resolved.filters.length && !hasExtParts && curPath.length > 0
          && curNode && curNode.byState[stIdx] < ix.count * 0.35;
        let sliceStart = nowPerf();

        if (useSubtreeSlots) {
          const stack = [curNode];
          let seen = 0;
          while (stack.length) {
            const nd = stack.pop();
            if (nd.byState[stIdx] <= 0) continue;
            for (const pid of nd.directPiles) {
              const pl = ix.piles[pid];
              if (!pl || pl.byState[stIdx] <= 0) continue;
              for (let si = 0; si < pl.slotsLen; si++) {
                const sl = pl.slots[si];
                const pg = ix.pages[sl >>> 16], off = sl & 65535;
                if (pg.state[off] !== stIdx) continue;
                const isL = pg.late[off] === 1 ? 1 : 0;
                const rw = 1 + isL * 6 + circlePubMask[pg.from[off]] * 8 + pg.weight[off] * 0.5;
                totalN++; totalW += rw;
                for (let fi = 0; fi < scanFacets.length; fi++) {
                  addB(scanFacets[fi], scanFacets[fi].evalFn(pg, off, null), 1, isL, rw);
                }
                if ((++seen & 16383) === 16383 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
              }
            }
            for (const ck of nd.children) { const cn = ix.nodes.get(ck); if (cn && cn.byState[stIdx] > 0) stack.push(cn); }
          }
        } else {
          const totalCount = ix.count;
          const PAGE_SIZE = 65536;
          for (let pi = 0; pi < ix.pages.length; pi++) {
            const pg = ix.pages[pi];
            const base = pi << 16;
            const end = Math.min(PAGE_SIZE, totalCount - base);
            const rArr = pg.realm, stArr = pg.state, ltArr = pg.late, wArr = pg.weight, fArr = pg.from;
            for (let off = 0; off < end; off++) {
              if (stArr[off] !== stIdx) continue;
              if (!realmMask[rArr[off]]) continue;
              let pass = true;
              for (let kfi = 0; kfi < syncFilters.length; kfi++) {
                if (!valMatches(syncFilters[kfi].fn(pg, off, null), syncFilters[kfi].value)) { pass = false; break; }
              }
              if (!pass) continue;
              const isL = ltArr[off] === 1 ? 1 : 0;
              const rw = 1 + isL * 6 + circlePubMask[fArr[off]] * 8 + wArr[off] * 0.5;
              totalN++; totalW += rw;
              for (let fi = 0; fi < scanFacets.length; fi++) {
                addB(scanFacets[fi], scanFacets[fi].evalFn(pg, off, null), 1, isL, rw);
              }
              if ((off & 16383) === 16383 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
            }
          }
        }
        for (const [sl, inT] of accepted.entries()) {
          if (ix._get(sl, "state") !== stIdx) continue;
          const pg = ix.pages[sl >>> 16], off = sl & 65535;
          let pass = true;
          for (let kfi = 0; kfi < syncFilters.length; kfi++) {
            if (!valMatches(syncFilters[kfi].fn(pg, off, inT), syncFilters[kfi].value)) { pass = false; break; }
          }
          if (!pass) continue;
          const isL = pg.late[off] === 1 ? 1 : 0;
          const rw = 1 + isL * 6 + circlePubMask[pg.from[off]] * 8 + pg.weight[off] * 0.5;
          totalN++; totalW += rw;
          for (let fi = 0; fi < scanFacets.length; fi++) {
            addB(scanFacets[fi], scanFacets[fi].evalFn(pg, off, inT), 1, isL, rw);
          }
        }
      } else {
        const sc = await collectScopeSlots(k, resolved, stIdx, { left: FACT_BUDGET_READS });
        exact = sc.exact;
        let sliceStart = nowPerf();
        for (let i = 0; i < sc.slots.length; i++) {
          const sl = sc.slots[i];
          const pg = ix.pages[sl >>> 16], off = sl & 65535;
          const isL = pg.late[off] === 1 ? 1 : 0;
          const rw = 1 + isL * 6 + circlePubMask[pg.from[off]] * 8 + pg.weight[off] * 0.5;
          totalN++; totalW += rw;
          const inT = sc.inTargets.get(sl) || null;
          for (let fi = 0; fi < scanFacets.length; fi++) {
            addB(scanFacets[fi], scanFacets[fi].evalFn(pg, off, inT), 1, isL, rw);
          }
          if ((i & 4095) === 4095 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
        }
      }
      for (let fi = 0; fi < scanFacets.length; fi++) {
        const sf = scanFacets[fi];
        const list = [];
        for (const [val, b] of sf.buckets.entries()) {
          const atPath = exactPathForChoice(resolved, sf.effLevel, val);
          list.push({
            ref: resolved.ref + "~" + encodeURIComponent(sf.fc.id) + "=" + encodeURIComponent(val),
            ...(atPath ? { at: atPath } : {}),
            label: levelName(ix, dir, sf.effLevel, val),
            n: b.n, late: b.late, relW: b.relW,
          });
        }
        candidates.push({
          facet: sf.fc.id, label: sf.qLabel,
          buckets: sortChoicesRel(list),
          totalN, totalW, looseW: sf.looseW, overflow: sf.overflow,
          exact: exact && sf.overflow.n === 0, order: sf.order,
        });
      }
    }

    // Execute budgeted fact facets in ONE shared body-read pass
    if (factFacets.length) {
      const budget = { left: FACT_BUDGET_READS };
      const sc = await collectScopeSlots(k, resolved, stIdx, budget);
      const totalCand = sc.slots.length;
      const sampleCap = Math.min(totalCand, Math.max(1, budget.left));
      const sampled = totalCand > sampleCap;
      let exact = sc.exact && !sampled;
      const entries = factFacets.map((ff) => ({ ...ff, buckets: new Map(), overflow: { n: 0, relW: 0 }, looseW: 0 }));
      let readN = 0, totalW = 0;
      let sliceStart = nowPerf();
      const step = sampled ? totalCand / sampleCap : 1;
      for (let i = 0; i < (sampled ? sampleCap : totalCand); i++) {
        const sl = sc.slots[sampled ? Math.min(totalCand - 1, Math.floor(i * step)) : i];
        const { body, read } = await readSlotBody(k, ix, sl, budget);
        if (!read) { exact = false; break; }
        const pg = ix.pages[sl >>> 16], off = sl & 65535;
        const isL = pg.late[off] === 1 ? 1 : 0;
        const rw = 1 + isL * 6 + circlePubMask[pg.from[off]] * 8 + pg.weight[off] * 0.5;
        readN++; totalW += rw;
        for (let fi = 0; fi < entries.length; fi++) {
          const ef = entries[fi];
          const val = extractFact(body, ef.effLevel.by.fact, ef.effLevel.by.steps);
          addB(ef, val, 1, isL, rw);
        }
        if ((i & 63) === 63 && nowPerf() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = nowPerf(); }
      }
      const scale = readN > 0 && sampled ? (totalCand / readN) : 1;
      for (let fi = 0; fi < entries.length; fi++) {
        const ef = entries[fi];
        const list = [];
        for (const [val, b] of ef.buckets.entries()) {
          list.push({
            ref: resolved.ref + "~" + encodeURIComponent(ef.fc.id) + "=" + encodeURIComponent(val),
            label: levelName(ix, dir, ef.effLevel, val),
            n: Math.round(b.n * scale),
            late: Math.round(b.late * scale),
            relW: b.relW * scale,
          });
        }
        candidates.push({
          facet: ef.fc.id, label: ef.qLabel,
          buckets: sortChoicesRel(list),
          totalN: totalCand, totalW: totalW * scale, looseW: ef.looseW * scale,
          overflow: { n: Math.round(ef.overflow.n * scale), relW: ef.overflow.relW * scale },
          exact: exact && ef.overflow.n === 0, order: ef.order,
        });
      }
    }

    return candidates;
  }

  async function evalNextRoundAt(k, resolved, chosenFacets) {
    const facets = (resolved.curDecl.decl.facets || []).filter((fc) => !chosenFacets.has(fc.id));
    if (!facets.length || !k._svc || !k._svc.has("round")) return [];
    const all = await k.call("round.list", {}).catch(() => []);
    const scope = await gatherScope(k, resolved.curPath);
    const items = [];
    for (const r of all || []) {
      if (!scope.paths.some((p) => checkUnder(r.at || [], p))) continue;
      let pass = true;
      for (const fl of resolved.filters) {
        if (roundEval(r, fl.objPath, fl.level) !== fl.value) { pass = false; break; }
      }
      if (pass) items.push(r);
    }
    if (!items.length) return [];
    const stateWeight = (st) => (st === "live" ? 8 : st === "open" ? 5 : st === "soon" ? 2 : 1);
    const curPath = resolved.curPath;
    const candidates = [];

    for (let fi = 0; fi < facets.length; fi++) {
      const fc = facets[fi];
      const lvlIdx = resolved.facetDepth.get(fc.id) || 0;
      const level = fc.levels[lvlIdx] || null;
      const isPath = fc.id === "path" && (!fc.levels.length || (lvlIdx === 0 && level && level.by && level.by.seg === 0));
      const effLevel = level || (isPath ? { by: { seg: lvlIdx } } : null);
      if (!effLevel || !effLevel.by) continue;
      const qLabel = effLevel.label || fc.label || fc.id;
      const buckets = new Map();
      let totalW = 0, looseW = 0;

      if (effLevel.by.part) {
        const parts = await resolveParts(k, curPath, resolved.curDecl.decl);
        let coveredW = 0;
        for (const r of items) totalW += stateWeight(r.state);
        const list = [];
        for (const pt of parts) {
          const pp = parse(pt.ref);
          if (resolved.visited.has(keyOf(pp.path))) continue;
          let n = 0, rw = 0;
          for (const r of items) {
            if (checkUnder(r.at || [], pp.path)) { n++; rw += stateWeight(r.state); }
          }
          if (n <= 0) continue;
          coveredW += rw;
          const pd = await readDecl(k, pp.path);
          const atPath = !pp.choices.length && pp.path.length ? pp.path.slice() : undefined;
          list.push({
            ref: resolved.ref + "~" + encodeURIComponent(fc.id) + "=" + encodeURIComponent(pt.ref),
            ...(atPath ? { at: atPath } : {}),
            label: pt.label || (pd.declared && pd.decl.label) || pp.path[pp.path.length - 1] || pt.ref,
            object: true, n, late: 0, relW: rw,
          });
        }
        candidates.push({
          facet: fc.id, label: qLabel,
          buckets: sortChoicesRel(list),
          totalN: items.length, totalW, looseW: Math.max(0, totalW - coveredW),
          overflow: { n: 0, relW: 0 }, exact: true, order: fi,
        });
        continue;
      }

      for (const r of items) {
        const rw = stateWeight(r.state);
        totalW += rw;
        const val = roundEval(r, curPath, effLevel);
        if (!val) { looseW += rw; continue; }
        const b = buckets.get(val) || { n: 0, late: 0, relW: 0 };
        b.n++; b.relW += rw;
        buckets.set(val, b);
      }
      const list = [];
      for (const [val, b] of buckets.entries()) {
        const kidRef = isPath && !resolved.filters.length
          ? "/" + [...curPath, val].join("/")
          : resolved.ref + "~" + encodeURIComponent(fc.id) + "=" + encodeURIComponent(val);
        const atPath = exactPathForChoice(resolved, effLevel, val);
        list.push({ ref: kidRef, ...(atPath ? { at: atPath } : {}), label: levelName(null, null, effLevel, val), n: b.n, late: 0, relW: b.relW });
      }
      candidates.push({
        facet: fc.id, label: qLabel,
        buckets: sortChoicesRel(list),
        totalN: items.length, totalW, looseW, overflow: { n: 0, relW: 0 }, exact: true, order: fi,
      });
    }
    return candidates;
  }

  async function next(k, p) {
    const o = obj(p);
    const refIn = o.ref != null ? String(o.ref) : "";
    const lens = o.lens === "round" ? "round" : "matter";
    const limit = Math.max(1, Math.min(200, Math.floor(Number(o.limit) || 7)));
    const stateName = STATES.includes(o.state) ? o.state : "open";
    const stIdx = STATES.indexOf(stateName);

    let wantFacet = o.facet ? str(o.facet, 48) : "";
    let off = 0;
    if (o.after != null && String(o.after).trim() !== "") {
      const raw = String(o.after).trim();
      const col = raw.indexOf(":");
      if (col > 0) {
        if (!wantFacet) wantFacet = raw.slice(0, col);
        off = Math.max(0, Math.floor(Number(raw.slice(col + 1)) || 0));
      } else {
        off = Math.max(0, Math.floor(Number(raw) || 0));
      }
    }

    const s = st(k);
    const ix = L().Matter && L().Matter._state ? L().Matter._state(k).ix : null;
    if (lens === "matter" && !ix) {
      return { facet: null, label: "", ref: "", choices: [], rest: 0, next: null, exact: true };
    }

    const cacheKey = `${ix ? ix.epoch : 0}|${s.declVer}|${s.trustVer}|${s.roundVer}|${lens}|${stateName}|${refIn}|${limit}|${wantFacet}`;
    let winner = s.nextCache.get(cacheKey);
    if (!winner) {
      const f = await syncFindIndex(k);
      const dir = await dirMap(k);
      let resolved = await resolveRef(k, refIn);
      if (resolved.invalid) {
        return { facet: null, label: "", ref: resolved.ref, choices: [], rest: 0, next: null, exact: true };
      }

      const chosenFacets = new Set(parse(refIn).choices.map((c) => c.facet));
      if (wantFacet && chosenFacets.has(wantFacet)) wantFacet = "";
      const seenRefs = new Set([resolved.ref]);
      let best = null;
      let allExact = true;

      for (let hop = 0; hop < MAX_CORRIDOR; hop++) {
        const cands = lens === "round"
          ? await evalNextRoundAt(k, resolved, chosenFacets)
          : await evalNextMatterAt(k, s, f, ix, dir, resolved, chosenFacets, stIdx, limit);
        for (let i = 0; i < cands.length; i++) if (!cands[i].exact) allExact = false;

        if (wantFacet) {
          const hit = cands.find((c) => c.facet === wantFacet);
          if (hit && hit.buckets.length) { best = { ...hit, atRef: resolved.ref }; break; }
        }

        // Score all candidates by relevance-weighted information gain
        let topScore = 0;
        let topCand = null;
        for (let i = 0; i < cands.length; i++) {
          const c = cands[i];
          if (c.buckets.length < 2) continue;
          const sc = scoreFacetSplit(c.buckets, c.totalW, c.looseW, c.overflow.relW, limit);
          if (sc > topScore || (sc === topScore && topCand && c.order < topCand.order)) {
            topScore = sc;
            topCand = c;
          }
        }
        if (topCand && topScore > 0) {
          best = { ...topCand, atRef: resolved.ref };
          break;
        }

        // Skip corridors with a single child (preferring path/part/seg with loose === 0)
        const corridor = cands.find((c) => c.buckets.length === 1 && c.looseW === 0 && c.overflow.n === 0 && c.buckets[0].ref && !seenRefs.has(c.buckets[0].ref));
        if (corridor) {
          const nextRef = corridor.buckets[0].ref;
          seenRefs.add(nextRef);
          const nextParsed = parse(nextRef);
          for (const ch of nextParsed.choices) chosenFacets.add(ch.facet);
          const nextResolved = await resolveRef(k, nextRef);
          if (nextResolved.invalid) break;
          resolved = nextResolved;
          continue;
        }

        // No split and not a pure corridor (e.g. 1 child with loose items): return if 1 narrowing choice exists, else empty
        const singleNarrow = cands.find((c) => c.buckets.length === 1 && c.looseW > 0 && c.buckets[0].n > 0);
        if (singleNarrow) best = { ...singleNarrow, atRef: resolved.ref };
        break;
      }

      winner = best
        ? {
          facet: best.facet,
          label: best.label,
          ref: best.atRef,
          totalN: best.totalN,
          allChoices: best.buckets,
          overflowN: best.overflow.n,
          exact: best.exact,
        }
        : { facet: null, label: "", ref: resolved.ref, totalN: 0, allChoices: [], overflowN: 0, exact: allExact };

      if (s.nextCache.size > 256) s.nextCache.clear();
      s.nextCache.set(cacheKey, winner);
    }

    if (!winner.facet || !winner.allChoices.length) {
      return { facet: null, label: "", ref: winner.ref, choices: [], rest: 0, next: null, exact: winner.exact };
    }
    const pageRaw = winner.allChoices.slice(off, off + limit);
    const denom = winner.totalN > 0 ? winner.totalN : 1;
    const choices = pageRaw.map((b) => {
      const item = {
        ref: b.ref,
        label: b.label,
        n: b.n,
        share: b.n / denom,
      };
      if (b.late) item.late = b.late;
      if (b.kind !== undefined) item.kind = b.kind;
      if (b.object) item.object = true;
      if (b.at) item.at = b.at;
      return item;
    });
    const rem = Math.max(0, winner.allChoices.length - (off + choices.length)) + (winner.overflowN > 0 ? 1 : 0);
    const nextCursor = (off + choices.length < winner.allChoices.length) ? `${winner.facet}:${off + choices.length}` : null;
    return {
      facet: winner.facet,
      label: winner.label,
      ref: winner.ref,
      choices,
      rest: rem,
      next: nextCursor,
      exact: winner.exact,
    };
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
    const body = normDecl(o.body);
    await k.db.writeJSON([...segs, LAYER_SEG], body);
    const s = st(k);
    const pk = keyOf(segs);
    s.knownLayers.add(pk);
    s.findIx.dirtyDecls.add(pk);
    s.findIx.topCache = null;
    s.declVer++;
    s.treeCache.clear();
    s.nextCache.clear();
    if (k.emit) k.emit("layer", { t: "set", path: segs });
    return { path: segs, ref: format({ path: segs, choices: [] }), body };
  }

  async function mine(k, p) {
    const o = obj(p);
    const segs = o.path ? toSegs(o.path) : [];
    const mp = await minePath(k, segs);
    const sha = mp[mp.length - 1];
    const s = st(k);
    const pk = keyOf(segs);
    if (o.body === null) {
      await k.db.remove(mp);
      s.minePaths.delete(sha);
      s.findIx.dirtyDecls.add(pk);
      s.findIx.topCache = null;
      s.declVer++;
      s.treeCache.clear();
      s.nextCache.clear();
      if (k.emit) k.emit("layer", { t: "mine", path: segs, removed: true });
      return { path: segs, ref: format({ path: segs, choices: [] }), removed: true };
    }
    const body = normDecl(o.body);
    await k.db.writeJSON(mp, body);
    s.minePaths.set(sha, segs);
    s.knownLayers.add(pk);
    s.findIx.dirtyDecls.add(pk);
    s.findIx.topCache = null;
    s.declVer++;
    s.treeCache.clear();
    s.nextCache.clear();
    if (k.emit) k.emit("layer", { t: "mine", path: segs });
    return { path: segs, ref: format({ path: segs, choices: [] }), body };
  }

  async function indexExistingLayers(k) {
    const s = st(k);
    try {
      await k.ledger.each("", (c) => {
        if (!c || !c.hash || !c.path) return;
        if (c.path === LAYER_SEG) { s.knownLayers.add(""); s.findIx.dirtyDecls.add(""); return; }
        if (c.path.endsWith("\n" + LAYER_SEG)) {
          const pk = c.path.slice(0, -(LAYER_SEG.length + 1));
          s.knownLayers.add(pk);
          s.findIx.dirtyDecls.add(pk);
        }
      });
    } catch {}
  }

  // ---- realm owner's register of accepted programs (<realm>/.programs, eus.programs/1) ------
  const PROGRAMS_SEG = ".programs";
  const PROGRAMS_V = "eus.programs/1";
  const PROGRAM_CANS = new Set(["speak", "layer"]);

  function normProgramEntry(raw) {
    const o = obj(raw);
    const segs = safeSegs(o.path || o.program);
    if (!segs || segs.length < 2 || segs[0] !== "hub") return null;
    const rawCan = Array.isArray(o.can) ? o.can : (typeof o.can === "string" ? [o.can] : ["speak"]);
    const can = [...new Set(rawCan.map((x) => String(x || "").trim().toLowerCase()).filter((x) => PROGRAM_CANS.has(x)))];
    if (!can.length) return null;
    const until = o.until != null && Number.isFinite(Number(o.until)) && Number(o.until) > 0 ? Math.floor(Number(o.until)) : 0;
    const note = cleanText(o.note || "", 160);
    const out = { path: segs, can };
    if (until) out.until = until;
    if (note) out.note = note;
    return out;
  }

  function normProgramsDoc(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.v !== PROGRAMS_V) return null;
    const seen = new Set();
    const items = [];
    for (const r of (Array.isArray(raw.items) ? raw.items : []).slice(0, 128)) {
      const e = normProgramEntry(r);
      if (!e) continue;
      const pk = keyOf(e.path);
      if (seen.has(pk)) continue;
      seen.add(pk);
      items.push(e);
    }
    return { v: PROGRAMS_V, items, ts: Number(raw.ts) || 0 };
  }

  async function readPrograms(k, p) {
    const o = obj(p);
    const segs = toSegs(o.at || o.path || (Array.isArray(p) || typeof p === "string" ? p : []));
    const now = Date.now();
    for (let i = segs.length; i >= 1; i--) {
      const at = segs.slice(0, i);
      const raw = await k.db.resolveJSON([...at, PROGRAMS_SEG]).catch(() => null);
      const doc = normProgramsDoc(raw);
      if (doc) {
        const items = doc.items.map((e) => Object.assign({}, e, {
          active: !e.until || e.until > now,
          expired: !!(e.until && e.until <= now),
        }));
        return { hasRegister: true, at, items, ts: doc.ts };
      }
    }
    return { hasRegister: false, at: null, items: [], ts: 0 };
  }

  async function checkProgram(k, p) {
    const o = obj(p);
    const at = toSegs(o.at || o.path || []);
    const reg = await readPrograms(k, { at });
    if (!reg.hasRegister) return { hasRegister: false, accepted: true, reason: "no register", registerAt: null, entry: null };
    const prog = safeSegs(o.program || o.by);
    if (!prog || !prog.length) return { hasRegister: true, accepted: true, reason: "direct", registerAt: reg.at, entry: null };
    const pk = keyOf(prog);
    const entry = reg.items.find((e) => keyOf(e.path) === pk) || null;
    if (!entry) return { hasRegister: true, accepted: false, reason: "not registered", registerAt: reg.at, entry: null };
    const now = Date.now();
    if (entry.until && entry.until <= now) return { hasRegister: true, accepted: false, reason: "expired", registerAt: reg.at, entry };
    const wantCan = o.can ? String(o.can).trim().toLowerCase() : "";
    if (wantCan && PROGRAM_CANS.has(wantCan) && !entry.can.includes(wantCan)) {
      return { hasRegister: true, accepted: false, reason: "not allowed to " + wantCan, registerAt: reg.at, entry };
    }
    return { hasRegister: true, accepted: true, reason: "accepted", registerAt: reg.at, entry };
  }

  async function acceptProgram(k, p) {
    const o = obj(p);
    const at = toSegs(o.at || o.path);
    if (!at.length) throw new Error("layer.acceptProgram requires at path");
    const entry = normProgramEntry({ path: o.program || o.app, can: o.can || ["speak"], until: o.until, note: o.note });
    if (!entry) throw new Error("invalid program entry (needs /hub path and can: speak|layer)");
    const curRaw = await k.db.resolveJSON([...at, PROGRAMS_SEG]).catch(() => null);
    const cur = normProgramsDoc(curRaw) || { v: PROGRAMS_V, items: [], ts: 0 };
    const pk = keyOf(entry.path);
    const items = cur.items.filter((e) => keyOf(e.path) !== pk).concat(entry);
    const next = { v: PROGRAMS_V, items, ts: Date.now() };
    await k.db.writeJSON([...at, PROGRAMS_SEG], next);
    if (k.emit) k.emit("layer", { t: "programs", path: at });
    return { at, entry, items };
  }

  async function revokeProgram(k, p) {
    const o = obj(p);
    const at = toSegs(o.at || o.path);
    if (!at.length) throw new Error("layer.revokeProgram requires at path");
    if (o.all) {
      await k.db.remove([...at, PROGRAMS_SEG]).catch(() => {});
      if (k.emit) k.emit("layer", { t: "programs", path: at, removed: true });
      return { at, removed: true, items: [] };
    }
    const prog = toSegs(o.program || o.app);
    const curRaw = await k.db.resolveJSON([...at, PROGRAMS_SEG]).catch(() => null);
    const cur = normProgramsDoc(curRaw) || { v: PROGRAMS_V, items: [], ts: 0 };
    const pk = keyOf(prog);
    const items = cur.items.filter((e) => keyOf(e.path) !== pk);
    const next = { v: PROGRAMS_V, items, ts: Date.now() };
    await k.db.writeJSON([...at, PROGRAMS_SEG], next);
    if (k.emit) k.emit("layer", { t: "programs", path: at });
    return { at, removed: true, items };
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
          s.findIx.dirtyDecls.add(objKey);
          s.findIx.topCache = null;
          s.declVer++;
          s.treeCache.clear();
          s.nextCache.clear();
        } else if (ps.startsWith(actPre)) {
          const sha = ps.slice(actPre.length);
          const mSegs = s.minePaths.get(sha);
          if (mSegs) s.findIx.dirtyDecls.add(keyOf(mSegs));
          s.findIx.topCache = null;
          s.declVer++;
          s.treeCache.clear();
          s.nextCache.clear();
        } else if (ps.startsWith("contact\n") || ps.endsWith("\npolicy")) {
          s.trustVer++;
          s.declVer++;
          s.treeCache.clear();
          s.nextCache.clear();
          s.findIx.topCache = null;
          // Re-evaluate trust on declared objects incrementally on next sync
          for (const pk of s.knownLayers) s.findIx.dirtyDecls.add(pk);
        } else if (ps.startsWith("hub\n") || ps.endsWith("\ninstall")) {
          s.findIx.appsDirty = true;
          s.findIx.topCache = null;
        }
      }));
    }
    if (k.on) {
      s.unwatch.push(k.on("matter", () => {
        s.treeCache.clear();
        s.nextCache.clear();
        s.findIx.topCache = null;
      }));
      s.unwatch.push(k.on("matter.answer", () => {
        s.treeCache.clear();
        s.nextCache.clear();
        s.findIx.topCache = null;
      }));
      s.unwatch.push(k.on("round", () => {
        s.roundVer++;
        s.findIx.roundsDirty = true;
        s.findIx.topCache = null;
        s.treeCache.clear();
        s.nextCache.clear();
      }));
      s.unwatch.push(k.on("install", () => {
        s.findIx.appsDirty = true;
        s.findIx.topCache = null;
      }));
      s.unwatch.push(k.on("identity", () => {
        for (const f of s.unwatch) try { f(); } catch {}
        S.delete(k);
      }));
    }

    k.svc("layer", {
      tree: async (p) => { await ready; return tree(k, p); },
      find: async (p) => { await ready; return find(k, p); },
      next: async (p) => { await ready; return next(k, p); },
      get: async (p) => { await ready; return get(k, p); },
      set: async (p) => { await ready; return set(k, p); },
      mine: async (p) => { await ready; return mine(k, p); },
      programs: async (p) => { await ready; return readPrograms(k, p); },
      checkProgram: async (p) => { await ready; return checkProgram(k, p); },
      acceptProgram: async (p) => { await ready; return acceptProgram(k, p); },
      revokeProgram: async (p) => { await ready; return revokeProgram(k, p); },
    }, {
      _hint: "object-declared divisions: facets, levels, contained parts, belonging, realm program register, deep search, and narrowing",
      tree: { hint: "layered tree view {ref?, facet?, lens?, state?, q?, sort?, after?, limit?}", sig: "<json>", readOnly: true },
      find: { hint: "deep search across all depths, languages, kinds, facets, realms, rounds and /hub apps {q?, from?, lens?, limit?, after?}", sig: "<json>", readOnly: true },
      next: { hint: "best next narrowing question by relevance-weighted information gain {ref?, limit?, lens?, after?}", sig: "<json>", readOnly: true },
      get: { hint: "read resolved layer declaration at {path}", sig: "<json>", readOnly: true },
      set: { hint: "write signed .layer declaration at {path, body}", sig: "<json>" },
      mine: { hint: "set or clear personal division at {path, body|null}", sig: "<json>" },
      programs: { hint: "read realm owner's register of accepted programs {at}", sig: "<json>", readOnly: true },
      checkProgram: { hint: "check if a program is accepted at a realm {at, program, can?:'speak'|'layer'}", sig: "<json>", readOnly: true },
      acceptProgram: { hint: "register an accepted program at a realm {at, program, can?:['speak','layer'], until?, note?}", sig: "<json>" },
      revokeProgram: { hint: "remove a program (or all:true) from a realm's register {at, program?, all?}", sig: "<json>" },
    });
    return ready;
  }

  window.LT = Object.assign(window.LT || {}, {
    Layer: {
      mount, parse, format, normDecl, minePath, readDecl, slots, matchRound,
      tree, find, next, get, set, mine,
      programs: readPrograms, checkProgram, acceptProgram, revokeProgram,
      _state: st, _resolveRef: resolveRef, _timeBucket: timeBucket, _extractFact: extractFact,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/layer.js", __lt_core_layer);
})();
