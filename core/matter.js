// core/matter.js — universal matter engine: any signed program, device, robot, game or community
// places a data item at <node path>/.ask/<id> (body eus.matter/1). The realm IS the path, so
// ordinary path laws govern audience, privacy and reach.
// Single answers live at <matter>/.r/<pub>. Bulk answers publish one signed Merkle-committed batch
// per asking realm/app root (<scope>/.r/<pub>/<batch>) with chunked relative ids beside it so every
// asking program verifies answers cryptographically without learning ids from any other realm.
// Undo publishes a signed withdrawal at <scope>/.r/<pub>/<batch>/w (or revokes single claims).
// Standing answers ("ways") are private signed docs under activity/<me>/ways/<id>.
// Scale: columnar typed-array store + incremental prefix-tree rollups + due min-heap + sharded
// binary snapshot persistence (< 3 s restore for 1M matters) + flood budgets.
(function __lt_core_matter() {
  const ASK = ".ask";
  const ANS = ".r";
  const MATTER_V = "eus.matter/1";
  const BATCH_V = "eus.matter.batch/1";
  const CHUNK_V = "eus.matter.chunk/1";
  const WITHDRAW_V = "eus.matter.withdraw/1";
  const PUB_RE = /^[0-9a-f]{64}$/;
  const HASH_RE = /^[0-9a-f]{64}$/;
  const ID_RE = /^[a-z0-9._-]{1,80}$/i;
  const KIND_RE = /^[a-z][a-z0-9_-]{0,31}\.[a-z][a-z0-9_.-]{0,63}$/i;
  const BAD_SEG = new Set(["__proto__", "constructor", "prototype", ".", ".."]);
  const FACT_TYPES = new Set(["text", "num", "tp", "time", "path", "person", "place", "image", "bool"]);
  const TAKE_TYPES = new Set(["num", "text", "time", "person", "pick"]);
  // What an act does: { op, params, how?, on?, by? }. op is any service or any program's own ("lamp.set"), a key, a path, a
  // thing: there is no list. how: "once" (kept by a receipt) · "keep" (db.set only: while the promise stands, this path IS
  // this version, for every reader) · "each" (every time the event `on` happens; "$name" in params takes the event's field).
  // by: "owner" (one of my devices does it, the default) · "device" (each of them does).
  const OP_RE = /^[A-Za-z][\w-]{0,47}\.[A-Za-z]\w{0,47}$/, HOWS = new Set(["once", "keep", "each"]);
  const WAY_OPS = new Set(["==", "!=", "<", "<=", ">", ">=", "in", "contains"]);
  const STATES = ["open", "mine", "done", "auto"];
  const ST_OPEN = 0, ST_MINE = 1, ST_DONE = 2, ST_AUTO = 3, ST_HUSH = 4;

  const BODY_MAX = 32768;
  const TEXT_MAX = 2000;
  const FACTS_MAX = 32;
  const ACTS_MAX = 12;
  const TAKES_MAX = 8;
  const LINK_MAX = 16;
  const BODY_LRU_MAX = 512;
  const EMIT_MS = 250; // <= 4 events/s
  const DUE_TICK_MS = 5000;
  const BATCH_SLICE = 2000;
  const BATCH_DIRECT_MAX = 8; // > 8 answers use verifiable per-realm Merkle batch claims
  const BATCH_INLINE_MAX = 256;
  const CHUNK_IDS = 5000;
  const SHARD_SLOTS = 100000;
  const SLOT_BYTES = 34;
  const DEFAULT_SOURCE_BUDGET = 50000;
  const DEFAULT_REALM_BUDGET = 100000;
  const MAX_PASS_HOPS = 3;
  const PER_MS = { min: 60000, hour: 3600000, day: 86400000, week: 604800000 };

  const L = () => window.LT;
  const U = () => L().U;
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const lc = (v) => String(v == null ? "" : v).trim().toLowerCase();
  const str = (v, n) => String(v == null ? "" : v).trim().slice(0, n || 200);
  const keyOf = (segs) => segs.join("\n");
  const unref = (t) => { if (t && typeof t.unref === "function") t.unref(); return t; };

  function toSegs(p) {
    const raw = Array.isArray(p) ? p : String(p == null ? "" : p).split(/[\n/]/);
    const out = [];
    for (const part of raw) {
      const s = String(part == null ? "" : part).trim();
      if (!s) continue;
      if (BAD_SEG.has(s) || s.includes("\n") || s.includes("/") || s.includes("\0") || s.length > 120) {
        throw new Error("invalid path segment: " + s.slice(0, 32));
      }
      out.push(s);
    }
    return out;
  }
  function safeSegs(p) { try { return toSegs(p); } catch { return null; } }
  function checkPathUnder(path, root) {
    return root.length <= path.length && root.every((s, i) => path[i] === s);
  }
  function langText(v, max) {
    if (typeof v === "string") return v.trim().slice(0, max || TEXT_MAX);
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const out = {};
      let n = 0;
      for (const [k, val] of Object.entries(v)) {
        if (n >= 12) break;
        if (!/^[a-z]{2}(-[a-z0-9]{2,8})?$/i.test(k) || typeof val !== "string") continue;
        out[k.toLowerCase()] = val.trim().slice(0, max || TEXT_MAX);
        n++;
      }
      if (n) return out;
    }
    return "";
  }
  function plainLabel(v) {
    if (typeof v === "string") return v;
    if (v && typeof v === "object") return String(v.en || v["zh-tw"] || v["zh-cn"] || Object.values(v)[0] || "");
    return "";
  }
  /** Asking realm/app root where a bulk batch claim is published so only that realm sees its ids. */
  function scopeOf(atSegs) {
    if (!atSegs.length) return [];
    if (atSegs[0] === "hub" && atSegs.length >= 3) return atSegs.slice(0, 3);
    return atSegs.slice(0, Math.min(3, atSegs.length));
  }
  function appOf(at) {
    const segs = Array.isArray(at) ? at : [];
    const path = scopeOf(segs);
    return { name: path.length ? path[path.length - 1] : "eus", path };
  }
  function realmLabel(segs) { return segs.length ? segs[segs.length - 1] : "All"; }

  // ---- SHA-256 Merkle helpers for verifiable realm-scoped bulk answer batches ---------------
  async function shaHex(bytes) { return U().hex(await U().sha256(bytes)); }
  async function chunkLeafHash(items) {
    const body = U().utf8(U().canon(items));
    const buf = new Uint8Array(1 + body.length);
    buf[0] = 0x00;
    buf.set(body, 1);
    return shaHex(buf);
  }
  async function merkleRoot(leafHexes) {
    if (!leafHexes.length) return shaHex(new Uint8Array([0x00]));
    let level = leafHexes.map((h) => U().unhex(h));
    while (level.length > 1) {
      const next = [];
      for (let i = 0; i < level.length; i += 2) {
        const left = level[i];
        const right = i + 1 < level.length ? level[i + 1] : left;
        const buf = new Uint8Array(1 + left.length + right.length);
        buf[0] = 0x01;
        buf.set(left, 1);
        buf.set(right, 1 + left.length);
        next.push(await U().sha256(buf));
      }
      level = next;
    }
    return U().hex(level[0]);
  }
  /** Validate and expand one relative matter path inside `scope` (blocks escapes & foreign realms). */
  function expandRelMatterPath(scope, rel) {
    if (typeof rel !== "string" || !rel || rel.startsWith("/") || rel.includes("\0") || rel.includes("\n")) return null;
    const parts = rel.split("/");
    for (const seg of parts) {
      if (!seg || BAD_SEG.has(seg)) return null;
    }
    if (parts.length < 2 || parts[parts.length - 2] !== ASK || !ID_RE.test(parts[parts.length - 1])) return null;
    const full = [...scope, ...parts];
    if (!checkPathUnder(full, scope)) return null;
    return full;
  }

  // ---- matter body validation ---------------------------------------------------------------
  /** What an "each" listens for: an event, and what has to be so in it: "boiler.cold?zone=z2&temp<=10". Conditions live in the
   *  name itself, so a device too old to read them hears nothing, and never acts without them. */
  function hearing(on) {
    const [ev, q] = String(on || "").split("?"), dec = (x) => { try { return decodeURIComponent(x); } catch { return null; } };
    const tests = (q === undefined ? [] : q.split("&")).slice(0, 8).map((x) => { const m = /^([^<>=]+)(<=|>=|=)(.*)$/.exec(x), a = m && dec(m[1]), b = m && dec(m[3]); return m && a && b != null && !BAD_SEG.has(a) ? [a, m[2], b] : null; });
    const one = (t, d) => { if (!t) return false; const v = t[0].split(".").reduce((a, b) => (a && typeof a === "object" ? a[b] : undefined), d); if (v == null) return false; return t[1] === "=" ? String(v) === t[2] : t[2].trim() !== "" && Number.isFinite(Number(v)) && Number.isFinite(Number(t[2])) && (t[1] === "<=" ? Number(v) <= Number(t[2]) : Number(v) >= Number(t[2])); };
    return { ev, tests, ok: (d) => tests.every((t) => one(t, obj(d))) };
  }
  function normDoes(d) {
    if (d == null) return undefined;
    if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error("invalid does");
    const op = String(d.op || "").trim();
    if (!OP_RE.test(op)) throw new Error("does op not allowed: " + op);
    const params = d.params !== undefined ? d.params : null;
    if (params !== null && typeof params !== "object") throw new Error("invalid does params");
    const out = { op, params };
    if (d.how != null && d.how !== "once") { if (!HOWS.has(d.how)) throw new Error("does how: once, keep or each"); out.how = d.how; }
    if (out.how === "keep" && op !== "db.set") throw new Error("only db.set can be kept");
    if (out.how === "each") { out.on = str(d.on, 240); const h = hearing(out.on); if (!h.ev) throw new Error("each needs on: an event"); if (h.tests.includes(null) || String(d.on).length > 240) throw new Error("each: a condition that cannot be read"); }
    if (d.by === "device") out.by = "device";
    return out;
  }
  function normTakes(list) {
    if (list == null) return undefined;
    if (!Array.isArray(list)) throw new Error("takes must be array");
    const out = [];
    for (const raw of list.slice(0, TAKES_MAX)) {
      const t = obj(raw);
      const k = str(t.k, 40);
      const ty = String(t.t || "");
      if (!k || BAD_SEG.has(k) || !TAKE_TYPES.has(ty)) throw new Error("invalid take field");
      const item = { k, t: ty };
      if (t.min != null && Number.isFinite(Number(t.min))) item.min = Number(t.min);
      if (t.max != null && Number.isFinite(Number(t.max))) item.max = Number(t.max);
      if (t.step != null && Number.isFinite(Number(t.step))) item.step = Number(t.step);
      if (Array.isArray(t.opts)) item.opts = t.opts.slice(0, 64).map((x) => (typeof x === "object" && x ? { id: str(x.id, 60), label: langText(x.label, 80) } : str(x, 60)));
      if (t.v !== undefined) item.v = t.v;
      out.push(item);
    }
    return out.length ? out : undefined;
  }
  function normActs(list) {
    if (!Array.isArray(list) || !list.length) throw new Error("matter requires at least one act");
    const seen = new Set();
    const out = [];
    for (const raw of list.slice(0, ACTS_MAX)) {
      const a = obj(raw);
      const id = str(a.id, 48);
      if (!id || !ID_RE.test(id) || seen.has(id)) throw new Error("invalid act id");
      seen.add(id);
      const label = langText(a.label, 120) || id;
      const item = { id, label };
      const takes = normTakes(a.takes);
      if (takes) item.takes = takes;
      if (a.does !== undefined) item.does = normDoes(a.does);
      out.push(item);
    }
    return out;
  }
  function normFacts(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const raw of list.slice(0, FACTS_MAX)) {
      const f = obj(raw);
      const k = langText(f.k, 80);
      const t = String(f.t || "text");
      if (!k || !FACT_TYPES.has(t)) continue;
      const item = { k, v: f.v === undefined ? "" : f.v, t };
      if (f.u != null) item.u = str(f.u, 24);
      if (f.was !== undefined) item.was = f.was;
      out.push(item);
    }
    return out;
  }
  function normBody(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("matter body must be an object");
    if (JSON.stringify(raw).length > BODY_MAX) throw new Error("matter body exceeds " + BODY_MAX + " bytes");
    const kind = String(raw.kind || "").trim();
    if (!KIND_RE.test(kind)) throw new Error("invalid matter kind: " + kind);
    const text = langText(raw.text, TEXT_MAX);
    if (!text) throw new Error("matter requires text");
    const acts = normActs(raw.acts);
    const facts = normFacts(raw.facts);
    const weight = Math.max(0, Math.min(3, Math.floor(Number(raw.weight) || 0)));
    const due = raw.due != null && Number.isFinite(Number(raw.due)) && Number(raw.due) > 0 ? Math.floor(Number(raw.due)) : 0;
    const out = { v: MATTER_V, kind, text, facts, acts, weight };
    if (due) out.due = due;
    if (raw.need && typeof raw.need === "object" && !Array.isArray(raw.need)) {
      out.need = { who: str(raw.need.who || "any", 64), rule: obj(raw.need.rule) };
    }
    if (raw.group != null && str(raw.group, 64)) out.group = str(raw.group, 64);
    if (Array.isArray(raw.link)) {
      out.link = raw.link.slice(0, LINK_MAX).map(safeSegs).filter((s) => s && s.length);
    }
    if (Array.isArray(raw.in)) {
      out.in = raw.in.slice(0, LINK_MAX).map(safeSegs).filter((s) => s && s.length);
    }
    if (raw.tx && typeof raw.tx === "object" && !Array.isArray(raw.tx)) {
      const cid = Math.floor(Number(raw.tx.chainId));
      if (!Number.isSafeInteger(cid) || cid <= 0) throw new Error("matter tx requires positive chainId");
      const rawTo = String(raw.tx.to || "").trim();
      if (!/^0x[0-9a-fA-F]{40}$/.test(rawTo)) throw new Error("matter tx requires 0x 40-hex to address");
      const to = (L() && L().Outer && typeof L().Outer.assertAddress === "function") ? L().Outer.assertAddress(rawTo, false) : rawTo;
      const vStr = String(raw.tx.value == null ? "0" : raw.tx.value).trim();
      if (!/^(0x[0-9a-f]+|\d+)$/i.test(vStr)) throw new Error("matter tx value must be a non-negative integer");
      const value = BigInt(vStr).toString(10);
      const data = String(raw.tx.data == null ? "0x" : raw.tx.data).trim();
      if (!/^0x([0-9a-f]{2})*$/i.test(data) || data.length > 8194) throw new Error("matter tx data must be even-length 0x hex <= 4 KB");
      const passAct = raw.tx.passAct ? str(raw.tx.passAct, 32) : "yes";
      out.tx = { chainId: cid, to, value, data: data.toLowerCase(), passAct };
    }
    return out;
  }
  function actSigOf(acts) {
    return Array.isArray(acts) && acts.length ? acts.map((a) => String(a.id || "")).join(",") : "";
  }
  function validateArgs(actDef, args) {
    if (!actDef.takes || !actDef.takes.length) return args && typeof args === "object" ? Object.assign({}, args) : {};
    const src = obj(args);
    const out = {};
    for (const f of actDef.takes) {
      const v = src[f.k] !== undefined ? src[f.k] : f.v;
      if (v === undefined) continue;
      if (f.t === "num" || f.t === "time") {
        const n = Number(v);
        if (!Number.isFinite(n)) throw new Error("invalid numeric arg: " + f.k);
        if (f.min != null && n < f.min) throw new Error(f.k + " below min");
        if (f.max != null && n > f.max) throw new Error(f.k + " above max");
        out[f.k] = n;
      } else if (f.t === "pick") {
        const sv = String(v);
        const allowed = (f.opts || []).map((x) => (typeof x === "object" ? x.id : String(x)));
        if (allowed.length && !allowed.includes(sv)) throw new Error("invalid option for " + f.k);
        out[f.k] = sv;
      } else if (f.t === "person") {
        const p = lc(v);
        if (!PUB_RE.test(p)) throw new Error("invalid person pub: " + f.k);
        out[f.k] = p;
      } else {
        out[f.k] = str(v, 500);
      }
    }
    return out;
  }

  /** Parse matter, single-answer, bulk-batch, batch-chunk, or batch-withdrawal paths. */
  function parsePath(pathStr) {
    const segs = String(pathStr || "").split("\n").filter(Boolean);
    const ai = segs.indexOf(ASK);
    if (ai >= 1 && ai + 1 < segs.length) {
      const at = segs.slice(0, ai);
      const id = segs[ai + 1];
      if (!ID_RE.test(id)) return null;
      if (segs.length === ai + 2) return { type: "matter", at, id, path: segs };
      if (segs.length === ai + 4 && segs[ai + 2] === ANS && PUB_RE.test(segs[ai + 3])) {
        return { type: "answer", at, id, matterPath: segs.slice(0, ai + 2), pub: segs[ai + 3], path: segs };
      }
      return null;
    }
    // Bulk answer batch under asking scope: <scope>/.r/<pub>/<batch>[/c/<i> | /w]
    const ri = segs.indexOf(ANS);
    if (ri >= 1 && ri + 2 < segs.length && PUB_RE.test(segs[ri + 1]) && ID_RE.test(segs[ri + 2])) {
      const scope = segs.slice(0, ri);
      const pub = segs[ri + 1];
      const batch = segs[ri + 2];
      const batchPath = segs.slice(0, ri + 3);
      if (segs.length === ri + 3) return { type: "batch", scope, pub, batch, batchPath, path: segs };
      if (segs.length === ri + 5 && segs[ri + 3] === "c" && /^\d+$/.test(segs[ri + 4])) {
        return { type: "chunk", scope, pub, batch, batchPath, index: Number(segs[ri + 4]), path: segs };
      }
      if (segs.length === ri + 4 && segs[ri + 3] === "w") {
        return { type: "withdraw", scope, pub, batch, batchPath, path: segs };
      }
    }
    return null;
  }

  // ---- compact min-heap for clock-following `late` tracking (O(log N), zero rescans) --------
  class DueHeap {
    constructor() {
      this.cap = 256;
      this.len = 0;
      this.due = new Float64Array(this.cap);
      this.slot = new Uint32Array(this.cap);
    }
    _grow() {
      const next = this.cap * 2;
      const d = new Float64Array(next); d.set(this.due);
      const s = new Uint32Array(next); s.set(this.slot);
      this.due = d; this.slot = s; this.cap = next;
    }
    push(dueTs, slot) {
      if (this.len >= this.cap) this._grow();
      let i = this.len++;
      this.due[i] = dueTs;
      this.slot[i] = slot;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (this.due[p] <= this.due[i]) break;
        const td = this.due[p], ts = this.slot[p];
        this.due[p] = this.due[i]; this.slot[p] = this.slot[i];
        this.due[i] = td; this.slot[i] = ts;
        i = p;
      }
    }
    peekDue() { return this.len > 0 ? this.due[0] : Infinity; }
    pop() {
      if (this.len === 0) return -1;
      const topSlot = this.slot[0];
      const last = --this.len;
      if (last > 0) {
        this.due[0] = this.due[last];
        this.slot[0] = this.slot[last];
        let i = 0;
        while (true) {
          const l = (i << 1) + 1, r = l + 1;
          let m = i;
          if (l < last && this.due[l] < this.due[m]) m = l;
          if (r < last && this.due[r] < this.due[m]) m = r;
          if (m === i) break;
          const td = this.due[i], ts = this.slot[i];
          this.due[i] = this.due[m]; this.slot[i] = this.slot[m];
          this.due[m] = td; this.slot[m] = ts;
          i = m;
        }
      }
      return topSlot;
    }
  }

  // ---- compact paged columnar store (64K slabs: zero reallocation spikes, low peak RAM) -----
  const PAGE_BITS = 16;
  const PAGE_SIZE = 1 << PAGE_BITS;
  const PAGE_MASK = PAGE_SIZE - 1;

  class Index {
    constructor(opts = {}) {
      this.count = 0;
      this.pages = []; // each page: { realm, kind, pile, from, state, weight, late, ts, due, id, source }

      this.realmToId = new Map(); this.idToRealm = [];
      this.kindToId = new Map();  this.idToKind = [];
      this.actToId = new Map();   this.idToAct = [];
      this.pubToId = new Map();   this.idToPub = [];
      // Program-signed human labels (never raw ids when known) + does flags for way safety.
      this.kindLabels = new Map();    // kind -> signed label/text
      this.kindActLabels = new Map(); // kind -> Map<actId, signed label>
      this.kindActDoes = new Set();   // "kind\0actId" when act carries `does`

      this.pathToSlot = new Map();
      this.nodes = new Map();
      this._ensureNode([]);
      this.dueHeap = new DueHeap();

      this.pileToId = new Map();
      this.piles = [];
      this.pilesByKind = new Map();
      this.pilesByFrom = new Map();

      this.sourceBudget = opts.sourceBudget || DEFAULT_SOURCE_BUDGET;
      this.realmBudget = opts.realmBudget || DEFAULT_REALM_BUDGET;
      this.sourceCounts = new Map();
      this.realmCounts = new Map();
      this.sourceExcess = new Map();
      this.realmExcess = new Map();
      this.totalExcess = 0;

      this.bodyLru = new Map();
      this.inLinks = new Map();
      this.inRoots = new Set();
      this.mineAns = new Map();
      this.otherAns = new Map();
      this.epoch = 0;
      this.viewSnap = new Map();
    }

    _pageFor(slot) {
      const pi = slot >>> PAGE_BITS;
      while (this.pages.length <= pi) {
        this.pages.push({
          realm: new Uint32Array(PAGE_SIZE),
          kind: new Uint32Array(PAGE_SIZE),
          pile: new Uint32Array(PAGE_SIZE),
          from: new Uint32Array(PAGE_SIZE),
          state: new Uint8Array(PAGE_SIZE),
          weight: new Uint8Array(PAGE_SIZE),
          late: new Uint8Array(PAGE_SIZE),
          ts: new Float64Array(PAGE_SIZE),
          due: new Float64Array(PAGE_SIZE),
          id: new Array(PAGE_SIZE),
          source: new Array(PAGE_SIZE),
        });
      }
      return this.pages[pi];
    }
    _get(slot, field) { return this.pages[slot >>> PAGE_BITS][field][slot & PAGE_MASK]; }
    _set(slot, field, v) { this.pages[slot >>> PAGE_BITS][field][slot & PAGE_MASK] = v; }

    intern(map, arr, val) {
      let id = map.get(val);
      if (id === undefined) {
        id = arr.length;
        arr.push(val);
        map.set(val, id);
      }
      return id;
    }

    _ensureNode(segs) {
      const key = keyOf(segs);
      let node = this.nodes.get(key);
      if (node) return node;
      let parentKey = null;
      if (segs.length > 0) {
        const parent = this._ensureNode(segs.slice(0, -1));
        parentKey = parent.key;
        parent.children.add(key);
      }
      node = {
        key,
        path: segs.slice(),
        seg: segs.length ? segs[segs.length - 1] : "",
        parentKey,
        children: new Set(),
        byState: new Int32Array(5),
        late: new Int32Array(5),
        weightCounts: new Int32Array(20),
        directPiles: new Set(),
        rateTs: Date.now(),
        rateCur: 0,
        ratePrev: 0,
      };
      this.nodes.set(key, node);
      return node;
    }

    _bumpNode(realmSegs, state, weight, isLate, delta, countRate) {
      const now = countRate ? Date.now() : 0;
      let node = this.nodes.get(keyOf(realmSegs)) || this._ensureNode(realmSegs);
      while (node) {
        node.byState[state] += delta;
        if (isLate) node.late[state] += delta;
        node.weightCounts[state * 4 + weight] += delta;
        if (countRate) {
          if (now - node.rateTs > 60000) {
            node.ratePrev = now - node.rateTs > 120000 ? 0 : node.rateCur;
            node.rateCur = 0;
            node.rateTs = now;
          }
          node.rateCur++;
        }
        node = node.parentKey !== null ? this.nodes.get(node.parentKey) : null;
      }
    }

    _bumpNodeLate(realmSegs, state, delta) {
      let node = this.nodes.get(keyOf(realmSegs));
      while (node) {
        node.late[state] += delta;
        node = node.parentKey !== null ? this.nodes.get(node.parentKey) : null;
      }
    }

    /** Advance clock-based `late` counters using min-heap only — never scans non-due items. */
    advanceDue(now = Date.now()) {
      let flipped = 0;
      while (this.dueHeap.peekDue() <= now) {
        const slot = this.dueHeap.pop();
        if (slot < 0 || slot >= this.count) continue;
        const pg = this.pages[slot >>> PAGE_BITS], off = slot & PAGE_MASK;
        if (pg.late[off] || pg.state[off] !== ST_OPEN) continue;
        const d = pg.due[off];
        if (d <= 0 || d > now) continue;
        pg.late[off] = 1;
        const pile = this.piles[pg.pile[off]];
        pile.late[ST_OPEN]++;
        this._bumpNodeLate(pile.at, ST_OPEN, 1);
        flipped++;
      }
      if (flipped) this.epoch++;
      return flipped;
    }

    nodeMaxWeight(node, stateIdx) {
      const base = stateIdx * 4;
      for (let w = 3; w >= 0; w--) if (node.weightCounts[base + w] > 0) return w;
      return 0;
    }
    nodeRate(node, now) {
      const age = now - node.rateTs;
      if (age > 120000) return 0;
      if (age > 60000) return node.rateCur;
      return Math.round(node.rateCur + node.ratePrev * (1 - age / 60000));
    }

    putBody(pathKey, body) {
      if (this.bodyLru.has(pathKey)) this.bodyLru.delete(pathKey);
      this.bodyLru.set(pathKey, body);
      if (this.bodyLru.size > BODY_LRU_MAX) this.bodyLru.delete(this.bodyLru.keys().next().value);
    }
    getBody(pathKey) {
      const b = this.bodyLru.get(pathKey);
      if (b !== undefined) { this.bodyLru.delete(pathKey); this.bodyLru.set(pathKey, b); }
      return b;
    }

    recordLabels(kind, body) {
      if (!kind || !body || typeof body !== "object") return;
      if (body.label && !this.kindLabels.has(kind)) this.kindLabels.set(kind, body.label);
      else if (body.text && !this.kindLabels.has(kind)) this.kindLabels.set(kind, body.text);
      if (Array.isArray(body.acts)) {
        let m = this.kindActLabels.get(kind);
        if (!m) { m = new Map(); this.kindActLabels.set(kind, m); }
        for (const a of body.acts) {
          if (!a || !a.id) continue;
          if (a.label && !m.has(a.id)) m.set(a.id, a.label);
          if (a.does) this.kindActDoes.add(kind + "\0" + a.id);
        }
      }
    }
    actLabelOf(kind, actId) {
      const m = this.kindActLabels.get(kind);
      return (m && m.get(actId)) || actId;
    }
    kindLabelOf(kind) {
      return this.kindLabels.get(kind) || kind;
    }

    /** Resolve a matter path to its slot even right after binary snapshot restore (before ledger catch-up). */
    findSlot(segs) {
      const pk = keyOf(segs);
      const hit = this.pathToSlot.get(pk);
      if (hit !== undefined) return hit;
      const ai = segs.indexOf(ASK);
      if (ai < 1 || ai + 1 >= segs.length) return undefined;
      const atKey = keyOf(segs.slice(0, ai));
      const id = segs[ai + 1];
      const node = this.nodes.get(atKey);
      if (!node) return undefined;
      for (const pid of node.directPiles) {
        const pile = this.piles[pid];
        for (let i = 0; i < pile.slotsLen; i++) {
          const sl = pile.slots[i];
          if (this._get(sl, "id") === id) {
            this.pathToSlot.set(pk, sl);
            return sl;
          }
        }
      }
      return undefined;
    }

    slotPath(slot) {
      const pg = this.pages[slot >>> PAGE_BITS], off = slot & PAGE_MASK;
      const realmKey = this.idToRealm[pg.realm[off]];
      const segs = realmKey ? realmKey.split("\n") : [];
      return [...segs, ASK, pg.id[off] || ("s" + slot)];
    }

    add({ at, id, kind, actSig, group, fromPub, ts, due, weight, state, body, source, skipPathMap }) {
      const realmSegs = Array.isArray(at) ? at : toSegs(at);
      const realmKey = keyOf(realmSegs);
      const pathKey = realmKey + "\n" + ASK + "\n" + id;
      if (body) this.recordLabels(kind, body);

      const existing = skipPathMap ? undefined : this.pathToSlot.get(pathKey);
      if (existing !== undefined) {
        if (body) {
          this.putBody(pathKey, body);
          if (Array.isArray(body.in) && body.in.length) this.noteIn(existing, body.in);
        }
        return { slot: existing, dropped: false, pileId: this._get(existing, "pile"), existed: true };
      }

      const fromId = this.intern(this.pubToId, this.idToPub, lc(fromPub || ""));
      const realmId = this.intern(this.realmToId, this.idToRealm, realmKey);

      const sc = this.sourceCounts.get(fromId) || 0;
      const rc = this.realmCounts.get(realmId) || 0;
      if (sc >= this.sourceBudget || rc >= this.realmBudget) {
        this.totalExcess++;
        if (sc >= this.sourceBudget) {
          const p = this.idToPub[fromId];
          this.sourceExcess.set(p, (this.sourceExcess.get(p) || 0) + 1);
        }
        if (rc >= this.realmBudget) {
          this.realmExcess.set(realmKey, (this.realmExcess.get(realmKey) || 0) + 1);
        }
        this.epoch++;
        return { slot: -1, dropped: true, pileId: -1 };
      }

      const slot = this.count++;
      const pg = this._pageFor(slot);
      const pOff = slot & PAGE_MASK;
      const kindId = this.intern(this.kindToId, this.idToKind, kind);
      const actId = this.intern(this.actToId, this.idToAct, actSig || "");
      const stIdx = state != null ? state : ST_OPEN;
      const w = Math.max(0, Math.min(3, weight | 0));
      const d = Number(due) || 0;
      const t = Number(ts) || Date.now();
      const now = Date.now();
      const isLate = d > 0 && d <= now;

      const gKey = group ? String(group) : "";
      const pileKey = kindId + "|" + actId + "|" + realmId + "|" + gKey;
      let pileId = this.pileToId.get(pileKey);
      let pile;
      if (pileId === undefined) {
        pileId = this.piles.length;
        this.pileToId.set(pileKey, pileId);
        pile = {
          id: pileId,
          key: pileKey,
          kindId,
          actId,
          realmId,
          realmKey,
          at: realmSegs.slice(),
          group: gKey,
          slotsCap: 8,
          slotsLen: 0,
          slots: new Uint32Array(8),
          byState: new Int32Array(5),
          late: new Int32Array(5),
          weightCounts: new Int32Array(20),
          whoSet: new Set(),
          whoSample: [],
          first: t,
          last: t,
          due: d,
          repSlot: slot,
          same: true,
        };
        this.piles.push(pile);
        this._ensureNode(realmSegs).directPiles.add(pileId);
        let ks = this.pilesByKind.get(kindId);
        if (!ks) { ks = new Set(); this.pilesByKind.set(kindId, ks); }
        ks.add(pileId);
      } else {
        pile = this.piles[pileId];
      }

      if (pile.slotsLen >= pile.slotsCap) {
        const next = new Uint32Array(pile.slotsCap * 2);
        next.set(pile.slots);
        pile.slots = next;
        pile.slotsCap = next.length;
      }
      pile.slots[pile.slotsLen++] = slot;
      pile.ver = (pile.ver | 0) + 1;
      pile.byState[stIdx]++;
      if (isLate) pile.late[stIdx]++;
      pile.weightCounts[stIdx * 4 + w]++;
      if (t < pile.first) pile.first = t;
      if (t >= pile.last) { pile.last = t; pile.repSlot = slot; }
      if (d > 0 && (!pile.due || d < pile.due)) pile.due = d;
      if (!pile.whoSet.has(fromId)) {
        pile.whoSet.add(fromId);
        if (pile.whoSample.length < 8) pile.whoSample.push(this.idToPub[fromId]);
        let fs = this.pilesByFrom.get(fromId);
        if (!fs) { fs = new Set(); this.pilesByFrom.set(fromId, fs); }
        fs.add(pileId);
      }

      pg.realm[pOff] = realmId;
      pg.kind[pOff] = kindId;
      pg.pile[pOff] = pileId;
      pg.from[pOff] = fromId;
      pg.state[pOff] = stIdx;
      pg.weight[pOff] = w;
      pg.late[pOff] = isLate ? 1 : 0;
      pg.ts[pOff] = t;
      pg.due[pOff] = d;
      pg.id[pOff] = id;
      pg.source[pOff] = source || null;

      if (d > 0 && !isLate && stIdx === ST_OPEN) this.dueHeap.push(d, slot);
      if (!skipPathMap) this.pathToSlot.set(pathKey, slot);
      this.sourceCounts.set(fromId, sc + 1);
      this.realmCounts.set(realmId, rc + 1);
      this._bumpNode(realmSegs, stIdx, w, isLate, 1, true);
      if (body) {
        this.putBody(pathKey, body);
        if (Array.isArray(body.in) && body.in.length) this.noteIn(slot, body.in);
      }
      this.epoch++;
      return { slot, dropped: false, pileId, existed: false };
    }

    setState(slot, nextState) {
      const pg = this.pages[slot >>> PAGE_BITS], off = slot & PAGE_MASK;
      const prev = pg.state[off];
      if (prev === nextState) return false;
      const w = pg.weight[off];
      const wasLate = pg.late[off] === 1;
      const pile = this.piles[pg.pile[off]];
      pile.ver = (pile.ver | 0) + 1;
      pile.byState[prev]--;
      pile.byState[nextState]++;
      if (wasLate) {
        pile.late[prev]--;
        pile.late[nextState]++;
      }
      pile.weightCounts[prev * 4 + w]--;
      pile.weightCounts[nextState * 4 + w]++;
      pg.state[off] = nextState;
      this._bumpNode(pile.at, prev, w, wasLate, -1, false);
      this._bumpNode(pile.at, nextState, w, wasLate, 1, false);
      const d = pg.due[off];
      if (nextState === ST_OPEN && d > 0 && !wasLate) {
        if (d <= Date.now()) {
          pg.late[off] = 1;
          pile.late[ST_OPEN]++;
          this._bumpNodeLate(pile.at, ST_OPEN, 1);
        } else {
          this.dueHeap.push(d, slot);
        }
      }
      this.epoch++;
      return true;
    }

    /** What stands for a pile in one state: the soonest due of those really in it (else the newest),
     *  never one that has already left. Kept until the pile changes. */
    pileFace(pile, stIdx) {
      if (pile.byState[stIdx] === pile.slotsLen) return { slot: pile.repSlot, due: pile.due };
      const c = pile.face;
      if (c && c.ver === (pile.ver | 0) && c.st === stIdx) return c;
      let newest = -1, first = -1, due = 0;
      for (let i = pile.slotsLen - 1; i >= 0; i--) {
        const sl = pile.slots[i], pg = this.pages[sl >>> PAGE_BITS], off = sl & PAGE_MASK;
        if (pg.state[off] !== stIdx) continue;
        if (newest < 0) newest = sl;
        const d = pg.due[off];
        if (d > 0 && (!due || d < due)) { due = d; first = sl; }
      }
      pile.face = { ver: pile.ver | 0, st: stIdx, slot: first >= 0 ? first : newest >= 0 ? newest : pile.repSlot, due };
      return pile.face;
    }
    /** Does anything that lives elsewhere say it is part of this path? */
    linkedInto(path) {
      const pre = keyOf(path);
      for (const key of this.inRoots) if (key === pre || key.startsWith(pre + "\n")) return true;
      return false;
    }
    noteIn(slot, list) { this.inLinks.set(slot, list); for (const p of list) this.inRoots.add(keyOf(p)); }
    pileWeight(pile, stIdx) {
      const base = stIdx * 4;
      for (let w = 3; w >= 0; w--) if (pile.weightCounts[base + w] > 0) return w;
      return 0;
    }

    collectPiles(atSegs, stIdx, kindFilter, fromPub, qLower) {
      const atKey = keyOf(atSegs);
      const prefix = atKey ? atKey + "\n" : "";
      let cand = null;

      if (kindFilter) {
        if (kindFilter.endsWith(".*")) {
          const pre = kindFilter.slice(0, -1);
          cand = [];
          for (const [kStr, kId] of this.kindToId.entries()) {
            if (!kStr.startsWith(pre)) continue;
            const s = this.pilesByKind.get(kId);
            if (s) for (const pid of s) cand.push(pid);
          }
        } else {
          const kId = this.kindToId.get(kindFilter);
          cand = kId !== undefined ? [...(this.pilesByKind.get(kId) || [])] : [];
        }
      } else if (fromPub) {
        const fId = this.pubToId.get(lc(fromPub));
        cand = fId !== undefined ? [...(this.pilesByFrom.get(fId) || [])] : [];
      } else if (atSegs.length === 0) {
        const out = [];
        for (let i = 0; i < this.piles.length; i++) {
          const p = this.piles[i];
          if (p.byState[stIdx] <= 0) continue;
          if (qLower && !this._pileMatchesQ(p, qLower)) continue;
          out.push(p);
        }
        return out;
      } else {
        const rootNode = this.nodes.get(atKey);
        if (!rootNode) return [];
        const out = [];
        const stack = [rootNode];
        while (stack.length) {
          const n = stack.pop();
          if (n.byState[stIdx] <= 0) continue;
          for (const pid of n.directPiles) {
            const p = this.piles[pid];
            if (p.byState[stIdx] <= 0) continue;
            if (qLower && !this._pileMatchesQ(p, qLower)) continue;
            out.push(p);
          }
          for (const ck of n.children) {
            const cn = this.nodes.get(ck);
            if (cn && cn.byState[stIdx] > 0) stack.push(cn);
          }
        }
        return out;
      }

      const out = [];
      const fromId = fromPub ? this.pubToId.get(lc(fromPub)) : -1;
      for (const pid of cand) {
        const p = this.piles[pid];
        if (!p || p.byState[stIdx] <= 0) continue;
        if (atKey && p.realmKey !== atKey && !p.realmKey.startsWith(prefix)) continue;
        if (fromPub && (fromId === undefined || !p.whoSet.has(fromId))) continue;
        if (qLower && !this._pileMatchesQ(p, qLower)) continue;
        out.push(p);
      }
      return out;
    }

    _pileMatchesQ(p, qLower) {
      const kStr = this.idToKind[p.kindId] || "";
      if (kStr.toLowerCase().includes(qLower)) return true;
      if (p.realmKey.toLowerCase().includes(qLower)) return true;
      if (p.group && p.group.toLowerCase().includes(qLower)) return true;
      const body = this.bodyLru.get(keyOf(this.slotPath(p.repSlot)));
      if (body && plainLabel(body.text).toLowerCase().includes(qLower)) return true;
      return false;
    }

    // ---- sharded binary snapshot (with real short ids + signed labels; < 1s restore for 1M) --
    async saveBinarySnapshot(local) {
      if (!local) return { shards: 0, bytes: 0 };
      const n = this.count;
      const shards = Math.ceil(n / SHARD_SLOTS);
      const pilesMeta = this.piles.map((p) => [p.kindId, p.actId, p.realmId, p.group]);
      const kindLabelsObj = Object.fromEntries(this.kindLabels.entries());
      const kindActLabelsObj = {};
      for (const [k, m] of this.kindActLabels.entries()) kindActLabelsObj[k] = Object.fromEntries(m.entries());
      const meta = {
        v: 2,
        ts: Date.now(),
        count: n,
        shards,
        idToRealm: this.idToRealm,
        idToKind: this.idToKind,
        idToAct: this.idToAct,
        idToPub: this.idToPub,
        pilesMeta,
        kindLabels: kindLabelsObj,
        kindActLabels: kindActLabelsObj,
        kindActDoes: [...this.kindActDoes],
      };
      let totalBytes = JSON.stringify(meta).length;
      await local.set(["matter", "snap", "meta"], meta);
      const te = new TextEncoder();
      for (let s = 0; s < shards; s++) {
        const start = s * SHARD_SLOTS;
        const len = Math.min(SHARD_SLOTS, n - start);
        const buf = new Uint8Array(len * SLOT_BYTES);
        const dv = new DataView(buf.buffer);
        const ids = new Array(len);
        for (let i = 0; i < len; i++) {
          const sl = start + i;
          const pg = this.pages[sl >>> PAGE_BITS], po = sl & PAGE_MASK;
          const off = i * SLOT_BYTES;
          dv.setUint32(off, pg.realm[po], true);
          dv.setUint32(off + 4, pg.kind[po], true);
          dv.setUint32(off + 8, pg.pile[po], true);
          dv.setUint32(off + 12, pg.from[po], true);
          buf[off + 16] = pg.state[po];
          buf[off + 17] = pg.weight[po];
          dv.setFloat64(off + 18, pg.ts[po], true);
          dv.setFloat64(off + 26, pg.due[po], true);
          ids[i] = pg.id[po] || "";
        }
        const idBuf = te.encode(ids.join("\n"));
        totalBytes += buf.byteLength + idBuf.byteLength;
        await local.set(["matter", "snap", "s", String(s)], buf);
        await local.set(["matter", "snap", "id", String(s)], idBuf);
      }
      return { shards, bytes: totalBytes, count: n, ts: meta.ts };
    }

    async loadBinarySnapshot(local) {
      if (!local) return null;
      const meta = await local.get(["matter", "snap", "meta"]).catch(() => null);
      if (!meta || (meta.v !== 1 && meta.v !== 2) || !Number.isFinite(meta.count) || meta.count <= 0) return null;
      const n = meta.count;
      this._pageFor(n - 1);
      this.count = n;
      this.idToRealm = meta.idToRealm.slice();
      this.idToKind = meta.idToKind.slice();
      this.idToAct = meta.idToAct.slice();
      this.idToPub = meta.idToPub.slice();
      this.realmToId = new Map(this.idToRealm.map((v, i) => [v, i]));
      this.kindToId = new Map(this.idToKind.map((v, i) => [v, i]));
      this.actToId = new Map(this.idToAct.map((v, i) => [v, i]));
      this.pubToId = new Map(this.idToPub.map((v, i) => [v, i]));
      if (meta.kindLabels && typeof meta.kindLabels === "object") {
        for (const [k, v] of Object.entries(meta.kindLabels)) this.kindLabels.set(k, v);
      }
      if (meta.kindActLabels && typeof meta.kindActLabels === "object") {
        for (const [k, m] of Object.entries(meta.kindActLabels)) this.kindActLabels.set(k, new Map(Object.entries(m || {})));
      }
      if (Array.isArray(meta.kindActDoes)) for (const x of meta.kindActDoes) this.kindActDoes.add(x);

      const nPiles = meta.pilesMeta.length;
      const pileCounts = new Uint32Array(nPiles);
      const pileCursors = new Uint32Array(nPiles);
      const realmNodes = new Array(this.idToRealm.length);
      for (let r = 0; r < this.idToRealm.length; r++) {
        const segs = this.idToRealm[r] ? this.idToRealm[r].split("\n") : [];
        realmNodes[r] = this._ensureNode(segs);
      }
      this.piles = new Array(nPiles);
      for (let pi = 0; pi < nPiles; pi++) {
        const [kindId, actId, realmId, group] = meta.pilesMeta[pi];
        const realmKey = this.idToRealm[realmId];
        const segs = realmNodes[realmId].path;
        const pileKey = kindId + "|" + actId + "|" + realmId + "|" + group;
        this.pileToId.set(pileKey, pi);
        this.piles[pi] = {
          id: pi, key: pileKey, kindId, actId, realmId, realmKey, at: segs, group,
          slotsCap: 0, slotsLen: 0, slots: null,
          byState: new Int32Array(5), late: new Int32Array(5), weightCounts: new Int32Array(20),
          whoSet: new Set(), whoSample: [], first: Infinity, last: 0, due: 0, repSlot: 0, same: true,
        };
        realmNodes[realmId].directPiles.add(pi);
        let ks = this.pilesByKind.get(kindId);
        if (!ks) { ks = new Set(); this.pilesByKind.set(kindId, ks); }
        ks.add(pi);
      }

      const now = Date.now();
      const td = new TextDecoder();
      for (let s = 0; s < meta.shards; s++) {
        const [raw, rawIds] = await Promise.all([
          local.get(["matter", "snap", "s", String(s)]).catch(() => null),
          local.get(["matter", "snap", "id", String(s)]).catch(() => null),
        ]);
        if (!raw || !raw.byteLength) return null;
        const buf = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
        const ids = rawIds && rawIds.byteLength
          ? td.decode(rawIds instanceof Uint8Array ? rawIds : new Uint8Array(rawIds)).split("\n")
          : null;
        const len = Math.floor(buf.byteLength / SLOT_BYTES);
        const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        const start = s * SHARD_SLOTS;
        for (let i = 0; i < len; i++) {
          const sl = start + i;
          const off = i * SLOT_BYTES;
          const rId = dv.getUint32(off, true);
          const kId = dv.getUint32(off + 4, true);
          const pId = dv.getUint32(off + 8, true);
          const fId = dv.getUint32(off + 12, true);
          const stIdx = buf[off + 16];
          const w = buf[off + 17];
          const ts = dv.getFloat64(off + 18, true);
          const due = dv.getFloat64(off + 26, true);
          const pg = this.pages[sl >>> PAGE_BITS], po = sl & PAGE_MASK;
          pg.realm[po] = rId;
          pg.kind[po] = kId;
          pg.pile[po] = pId;
          pg.from[po] = fId;
          pg.state[po] = stIdx;
          pg.weight[po] = w;
          pg.ts[po] = ts;
          pg.due[po] = due;
          if (ids && ids[i]) pg.id[po] = ids[i];
          const isLate = due > 0 && due <= now;
          pg.late[po] = isLate ? 1 : 0;
          if (due > 0 && !isLate && stIdx === ST_OPEN) this.dueHeap.push(due, sl);
          pileCounts[pId]++;
          const pile = this.piles[pId];
          pile.byState[stIdx]++;
          if (isLate) pile.late[stIdx]++;
          pile.weightCounts[stIdx * 4 + w]++;
          if (ts < pile.first) pile.first = ts;
          if (ts >= pile.last) { pile.last = ts; pile.repSlot = sl; }
          if (due > 0 && (!pile.due || due < pile.due)) pile.due = due;
          if (pile.whoSample.length < 8 && !pile.whoSet.has(fId)) {
            pile.whoSet.add(fId);
            pile.whoSample.push(this.idToPub[fId]);
          }
          const rn = realmNodes[rId];
          rn.byState[stIdx]++;
          if (isLate) rn.late[stIdx]++;
          rn.weightCounts[stIdx * 4 + w]++;
        }
      }
      // Allocate exact pile slot buffers & fill in Pass 2.
      for (let pi = 0; pi < nPiles; pi++) {
        const c = pileCounts[pi];
        this.piles[pi].slots = new Uint32Array(c);
        this.piles[pi].slotsCap = c;
        this.piles[pi].slotsLen = c;
      }
      for (let sl = 0; sl < n; sl++) {
        const pi = this.pages[sl >>> PAGE_BITS].pile[sl & PAGE_MASK];
        this.piles[pi].slots[pileCursors[pi]++] = sl;
      }
      // Propagate leaf realm totals up the prefix tree ONCE per realm (O(realms * depth), ~2 ms!).
      for (let r = 0; r < realmNodes.length; r++) {
        const leaf = realmNodes[r];
        let pKey = leaf.parentKey;
        while (pKey !== null) {
          const par = this.nodes.get(pKey);
          for (let x = 0; x < 5; x++) { par.byState[x] += leaf.byState[x]; par.late[x] += leaf.late[x]; }
          for (let x = 0; x < 20; x++) par.weightCounts[x] += leaf.weightCounts[x];
          pKey = par.parentKey;
        }
      }
      this.epoch++;
      return { count: n, shards: meta.shards, ts: meta.ts };
    }
  }

  // ---- ways (standing answers) --------------------------------------------------------------
  function waySpecificity(match) {
    let sc = 0;
    const f = obj(match.from);
    if (f.pub && PUB_RE.test(lc(f.pub))) sc += 1000;
    else if (f.role) sc += 250;
    else if (f.tag) sc += 200;
    const k = String(match.kind || "*");
    if (k && k !== "*") sc += k.endsWith(".*") ? 100 + k.length : 500;
    sc += (safeSegs(match.at) || []).length * 40;
    if (Array.isArray(match.when)) sc += match.when.length * 25;
    return sc;
  }

  function normWay(raw) {
    const o = obj(raw);
    const id = str(o.id, 64) || ("w-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6));
    if (!ID_RE.test(id)) throw new Error("invalid way id");
    const m = obj(o.match);
    const at = m.at ? toSegs(m.at) : [];
    const kind = str(m.kind || "*", 96);
    if (kind !== "*" && !kind.endsWith(".*") && !KIND_RE.test(kind)) throw new Error("invalid way kind");
    const from = obj(m.from);
    const normFrom = {};
    if (from.pub) { const p = lc(from.pub); if (!PUB_RE.test(p)) throw new Error("invalid way from.pub"); normFrom.pub = p; }
    else if (from.role) normFrom.role = str(from.role, 40);
    else if (from.tag) normFrom.tag = str(from.tag, 40);
    else normFrom.any = true;
    const when = [];
    if (Array.isArray(m.when)) {
      for (const pred of m.when.slice(0, 12)) {
        if (!Array.isArray(pred) || pred.length !== 3) throw new Error("invalid when predicate");
        const [fk, op, val] = pred;
        if (!WAY_OPS.has(String(op))) throw new Error("invalid when op: " + op);
        when.push([str(fk, 64), String(op), val]);
      }
    }
    const th = obj(o.then);
    let then;
    if (th.act) then = { act: str(th.act, 48), args: th.args && typeof th.args === "object" ? Object.assign({}, th.args) : {} };
    else if (th.to) then = { to: str(th.to, 80) };
    else if (th.round) then = { round: toSegs(th.round) };
    else if (th.hush) then = { hush: true };
    else if (th.digest === "day" || th.digest === "week") then = { digest: th.digest };
    else throw new Error("way requires then");
    const doc = { id, match: { at, kind, from: normFrom, when }, then, ts: Date.now() };
    if (o.until != null && Number(o.until) > 0) doc.until = Math.floor(Number(o.until));
    if (o.cap && typeof o.cap === "object") {
      const n = Math.max(1, Math.floor(Number(o.cap.n) || 1));
      const per = typeof o.cap.per === "string" ? (PER_MS[o.cap.per] || 86400000) : Math.max(1000, Math.floor(Number(o.cap.per) || 86400000));
      doc.cap = { n, per };
    }
    return doc;
  }

  function matchPredicate(facts, [fk, op, expected]) {
    const f = (facts || []).find((x) => plainLabel(x.k) === fk || (typeof x.k === "string" && x.k === fk));
    if (!f) return false;
    const actual = f.v;
    if (op === "==") return actual === expected || String(actual) === String(expected);
    if (op === "!=") return actual !== expected && String(actual) !== String(expected);
    if (op === "<") return Number(actual) < Number(expected);
    if (op === "<=") return Number(actual) <= Number(expected);
    if (op === ">") return Number(actual) > Number(expected);
    if (op === ">=") return Number(actual) >= Number(expected);
    if (op === "in") return Array.isArray(expected) && expected.some((x) => x === actual || String(x) === String(actual));
    if (op === "contains") return String(actual).toLowerCase().includes(String(expected).toLowerCase());
    return false;
  }

  // Conditions named "~..." ask who stands behind a matter (core/sense.js) instead of what it says.
  // Unknown means no: a way never answers on what this device cannot see.
  const senseConds = (when) => (Array.isArray(when) ? when.filter((c) => String(c[0]).startsWith("~")) : []);
  const asksSense = (s) => [...s.ways.values()].some((w) => senseConds(w.match && w.match.when).length);
  async function senseHolds(k, when, act, matter) {
    const list = senseConds(when);
    if (!list.length) return true;
    const Se = L().Sense;
    if (!Se || typeof Se.test !== "function") return false;
    for (const c of list) if (await Se.test(k, [c[0], c[1], c[2], act], matter) !== true) return false;
    return true;
  }
  function wayMatches(way, matter, fromTags, fromRoles) {
    const m = way.match || {};
    if (way.until && Date.now() > way.until) return false;
    if (m.at && m.at.length && !checkPathUnder(matter.at || [], m.at)) return false;
    const k = String(m.kind || "*");
    if (k !== "*") {
      if (k.endsWith(".*")) {
        if (!String(matter.kind || "").startsWith(k.slice(0, -1))) return false;
      } else if (matter.kind !== k) return false;
    }
    const f = m.from || {};
    if (f.pub && lc(matter.fromPub) !== f.pub) return false;
    if (f.tag && !(fromTags || []).includes(f.tag)) return false;
    if (f.role && !(fromRoles || []).includes(f.role)) return false;
    if (Array.isArray(m.when) && m.when.length) {
      for (const pred of m.when) if (!String(pred[0]).startsWith("~") && !matchPredicate(matter.facts, pred)) return false;
    }
    return true;
  }

  // ---- per-kernel runtime state -------------------------------------------------------------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        ix: new Index(),
        ways: new Map(),
        wayCaps: new Map(),
        wayUsed: new Map(),
        digests: new Map(),       // wayId -> { way, items: [], lastSent }
        batches: new Map(),       // batchId -> undo record
        // Verified external & own bulk batches keyed by batchPathKey:
        // { scope, pub, batch, act, args, note, ts, items: string[] (full pathKeys), withdrawnTs }
        bulkBatches: new Map(),
        // Pending batch parts awaiting all chunks or header:
        rawBatches: new Map(),    // batchPathKey -> { scope, pub, batch, doc?, chunks: Map<i, doc>, withdraw?: doc }
        // Fast lookup: matterPathKey -> Map<pub, { path, pub, act, args, note, ts, batch? }>
        answersByMatter: new Map(),
        inFlight: new Set(),
        wayQueue: Promise.resolve(),
        log: [],
        sources: new Map(),
        emitQ: null,
        emitAt: 0,
        emitT: 0,
        dueT: 0,
        loaded: false,
        ready: null,
      };
      S.set(k, s);
    }
    return s;
  }

  function scheduleEmit(k, ev) {
    const s = st(k);
    if (!s.emitQ) s.emitQ = { t: ev.t, at: ev.at || [], n: ev.n || 1 };
    else {
      s.emitQ.n += (ev.n || 1);
      if (ev.t === "batch" || ev.t === "way") s.emitQ.t = ev.t;
    }
    if (s.emitT) return;
    const wait = Math.max(0, EMIT_MS - (Date.now() - s.emitAt));
    s.emitT = unref(setTimeout(() => {
      s.emitT = 0;
      const payload = s.emitQ;
      s.emitQ = null;
      s.emitAt = Date.now();
      if (payload && k.emit) k.emit("matter", payload);
    }, wait));
  }

  function recordAnswer(s, matterPath, pub, ans) {
    const mk = keyOf(matterPath);
    let m = s.answersByMatter.get(mk);
    if (!m) { m = new Map(); s.answersByMatter.set(mk, m); }
    const prev = m.get(pub);
    if (!prev || ans.ts >= prev.ts) {
      m.set(pub, Object.assign({ path: matterPath, pub }, ans));
    }
  }
  function dropAnswerBatch(s, pub, batchId, items) {
    for (const mk of items) {
      const m = s.answersByMatter.get(mk);
      if (!m) continue;
      const cur = m.get(pub);
      if (cur && cur.batch === batchId) {
        m.delete(pub);
        if (!m.size) s.answersByMatter.delete(mk);
      }
    }
  }

  /** Cryptographically verify a realm-scoped bulk batch (signer, Merkle root, chunks, scope containment, withdrawal). */
  async function reconcileBatch(k, s, bKey) {
    const raw = s.rawBatches.get(bKey);
    if (!raw || !raw.doc) return;
    const doc = raw.doc;
    if (doc.v !== BATCH_V || doc.batch !== raw.batch || !HASH_RE.test(String(doc.merkle || ""))) return;
    const docScope = safeSegs(doc.scope);
    if (!docScope || keyOf(docScope) !== keyOf(raw.scope)) return;

    // Withdrawal check: ONLY valid if signed by same pub, same batch, AND ts >= batch.ts (blocks replayed old withdrawals!).
    if (raw.withdraw && raw.withdraw.v === WITHDRAW_V && raw.withdraw.batch === raw.batch && Number(raw.withdraw.ts) >= Number(doc.ts)) {
      const prev = s.bulkBatches.get(bKey);
      if (prev && !prev.withdrawn) {
        dropAnswerBatch(s, raw.pub, raw.batch, prev.itemKeys);
        prev.withdrawn = true;
        prev.withdrawnTs = Number(raw.withdraw.ts);
        if (k.emit) k.emit("matter.answer", { at: raw.scope, pub: raw.pub, batch: raw.batch, n: prev.itemKeys.length, withdrawn: true });
      }
      return;
    }

    let allRels = [];
    if (Array.isArray(doc.items) && (!doc.chunks || !doc.chunks.length)) {
      // Inline small batch
      const leaf = await chunkLeafHash(doc.items);
      const root = await merkleRoot([leaf]);
      if (root !== doc.merkle) return; // tampered merkle root!
      allRels = doc.items;
    } else if (Array.isArray(doc.chunks) && doc.chunks.length) {
      if (raw.chunks.size < doc.chunks.length) return; // waiting for remaining chunks
      const leafHexes = [];
      for (let i = 0; i < doc.chunks.length; i++) {
        const ch = raw.chunks.get(i);
        if (!ch || ch.v !== CHUNK_V || ch.batch !== raw.batch || ch.i !== i || !Array.isArray(ch.items)) return;
        const lh = await chunkLeafHash(ch.items);
        if (lh !== doc.chunks[i]) return; // tampered chunk!
        leafHexes.push(lh);
        for (const r of ch.items) allRels.push(r);
      }
      const root = await merkleRoot(leafHexes);
      if (root !== doc.merkle) return; // merkle root mismatch!
    } else {
      return;
    }

    // Strict realm containment: EVERY item MUST be a valid relative path inside raw.scope!
    const expanded = [];
    for (const rel of allRels) {
      const full = expandRelMatterPath(raw.scope, rel);
      if (!full) return; // reject entire batch if any id attempts escape or belongs outside realm!
      expanded.push(full);
    }

    const ansMeta = { act: String(doc.act), args: obj(doc.args), note: str(doc.note || "", 500), ts: Number(doc.ts) || Date.now(), batch: raw.batch };
    const itemKeys = [];
    for (const full of expanded) {
      const mk = keyOf(full);
      itemKeys.push(mk);
      recordAnswer(s, full, raw.pub, ansMeta);
      const slot = s.ix.pathToSlot.get(mk);
      if (slot !== undefined) {
        if (raw.pub === k.id.pubHex) {
          s.ix.mineAns.set(slot, ansMeta);
          s.ix.setState(slot, ST_MINE);
        } else {
          let m = s.ix.otherAns.get(slot);
          if (!m) { m = new Map(); s.ix.otherAns.set(slot, m); }
          m.set(raw.pub, ansMeta);
        }
      }
    }
    s.bulkBatches.set(bKey, { scope: raw.scope, pub: raw.pub, batch: raw.batch, act: ansMeta.act, args: ansMeta.args, ts: ansMeta.ts, itemKeys, withdrawn: false });
    if (k.emit) k.emit("matter.answer", { at: raw.scope, pub: raw.pub, act: ansMeta.act, batch: raw.batch, n: itemKeys.length });
    scheduleEmit(k, { t: "out", at: raw.scope, n: itemKeys.length });
  }

  async function fromMeta(k, pub) {
    const p = lc(pub);
    if (!PUB_RE.test(p)) return { pub: p, tid: "", name: p || "system", tags: [], vouch: 0 };
    if (p === k.id.pubHex) return { pub: p, tid: k.id.traceid, name: k.id.traceid, tags: [], vouch: 0 };
    const info = await k.trust.peerInfo(p).catch(() => ({}));
    const tags = (await k.trust.tagsOf(p).catch(() => [])).filter((t) => !(L().isThreadTag && L().isThreadTag(t)));
    const imps = await k.trust.impressions([p]).catch(() => ({}));
    const imp = imps[p] || { vouch: 0 };
    const roles = k._svc && k._svc.has("key") ? ((await k.call("key.roles").catch(() => ({})))[p] || []) : [];
    const out = { pub: p, tid: info.traceid || "", name: info.traceid || (L().Sense && L().Sense.name && L().Sense.name(k, p)) || p.slice(0, 8), tags, vouch: imp.vouch | 0 };
    if (roles.length) out.role = roles[0];
    return out;
  }

  async function resolveBody(k, s, slot) {
    const path = s.ix.slotPath(slot);
    const pk = keyOf(path);
    const cached = s.ix.getBody(pk);
    if (cached) return cached;
    const raw = await k.db.resolveJSON(path).catch(() => null);
    if (raw && typeof raw === "object") {
      const kind = s.ix.idToKind[s.ix._get(slot, "kind")];
      s.ix.recordLabels(kind, raw);
      s.ix.putBody(pk, raw);
      return raw;
    }
    const kind = s.ix.idToKind[s.ix._get(slot, "kind")] || "eus.item";
    return {
      v: MATTER_V,
      kind,
      text: s.ix.kindLabelOf(kind),
      facts: [],
      acts: (s.ix.idToAct[s.ix.piles[s.ix._get(slot, "pile")].actId] || "ok").split(",").filter(Boolean).map((id) => ({ id, label: s.ix.actLabelOf(kind, id) })),
      weight: s.ix._get(slot, "weight"),
      due: s.ix._get(slot, "due") || 0,
    };
  }

  async function materializeMatter(k, s, slot) {
    const path = s.ix.slotPath(slot);
    const pile = s.ix.piles[s.ix._get(slot, "pile")];
    const body = await resolveBody(k, s, slot);
    const fromPub = s.ix.idToPub[s.ix._get(slot, "from")] || "";
    const from = await fromMeta(k, fromPub);
    const stIdx = s.ix._get(slot, "state");
    const mine = s.ix.mineAns.get(slot) || undefined;
    let need = null;
    if (body.need && typeof body.need === "object") {
      const ansMap = s.ix.otherAns.get(slot);
      const tallyFor = {};
      let got = 0;
      if (mine && mine.act) { tallyFor[mine.act] = (tallyFor[mine.act] || 0) + 1; got++; }
      if (ansMap) {
        for (const [pub, a] of ansMap.entries()) {
          if (pub === k.id.pubHex || !a || !a.act) continue;
          tallyFor[a.act] = (tallyFor[a.act] || 0) + 1;
          got++;
        }
      }
      let of = Math.max(got, 1);
      if (body.need.who && body.need.who !== "any") {
        const dir = await k.trust.directory().catch(() => ({ people: [] }));
        of = Math.max(got, (dir.people || []).filter((p) => (p.tags || []).includes(body.need.who)).length + 1);
      }
      need = { who: body.need.who || "any", rule: body.need.rule || { pass: "each" }, got, of, for: tallyFor };
    }
    return {
      id: s.ix._get(slot, "id") || ("s" + slot),
      path,
      at: pile.at.slice(),
      atLabel: realmLabel(pile.at),
      kind: s.ix.idToKind[s.ix._get(slot, "kind")],
      app: appOf(pile.at),
      from,
      text: body.text || "",
      facts: Array.isArray(body.facts) ? body.facts : [],
      acts: Array.isArray(body.acts) ? body.acts : [],
      due: s.ix._get(slot, "due") || 0,
      need,
      ts: s.ix._get(slot, "ts"),
      state: STATES[stIdx] || "open",
      mine: mine ? Object.assign({}, mine) : undefined,
      link: Array.isArray(body.link) ? body.link : [],
    };
  }

  async function materializePile(k, s, pile, stIdx) {
    const shown = s.ix.pileFace(pile, stIdx);
    const rep = await materializeMatter(k, s, shown.slot);
    return {
      key: pile.key,
      kind: s.ix.idToKind[pile.kindId],
      app: appOf(pile.at),
      at: pile.at.slice(),
      atLabel: realmLabel(pile.at),
      n: pile.byState[stIdx],
      whoN: pile.whoSet.size,
      who: pile.whoSample.slice(),
      first: pile.first,
      last: pile.last,
      due: shown.due,
      weight: s.ix.pileWeight(pile, stIdx),
      same: pile.same,
      one: rep,
    };
  }

  // ---- OS consent for closed `does` operations ----------------------------------------------
  async function confirmDoes(k, does, matter, apart) {
    if (typeof k._matterConfirmDoes === "function") {
      const ok = await k._matterConfirmDoes({ does, matter, apart: !!apart });
      if (!ok) throw new Error("cancelled");
      return;
    }
    const ui = L() && L().ui;
    if (ui && typeof ui.confirm === "function") {
      const G = L().Lang, text = G && G.pick ? G.pick(matter.text) : typeof matter.text === "string" ? matter.text : Object.values(obj(matter.text))[0] || matter.kind;
      // In the system's own words, made from what will really run, never from what the asker wrote.
      const w = k._svc && k._svc.has("able") ? await k.call("able.tell", { does, at: matter.at }).catch(() => null) : null, say = w ? [(w.app && w.app.pic) || "", (w.app && w.app.name) || w.service, "·", w.text].filter(Boolean).join(" ") + (w.args.length ? "\n" + w.args.map((x) => [x.k, x.v].filter(Boolean).join(" ")).join(" · ") : "") : does.op + "  " + JSON.stringify(does.params == null ? "" : does.params).slice(0, 400);
      const ok = await ui.confirm(String(text) + "\n\n" + say + (apart ? "\n\n" + (G && G.t ? G.t : (x) => x)("Another device of yours cannot be reached and may have done this already.", "你另一部裝置聯絡不上，可能已經做過這件事。", "你另一部设备联系不上，可能已经做过这件事。") : ""));
      if (!ok) throw new Error("cancelled");
      return;
    }
    throw new Error("Confirmation required for " + does.op);
  }
  /** o: { ev: the event of an "each", once: the receipt's name, sure: consent was given before }. */
  async function execDoes(k, does, matter, o) {
    const op = does && does.op, x = obj(o);
    if (!OP_RE.test(String(op || ""))) throw new Error("does op not allowed: " + op);
    if (!x.sure) await confirmDoes(k, does, matter, x.apart);
    const fill = (v) => (typeof v === "string" && /^\$\w+$/.test(v) && x.ev ? obj(x.ev)[v.slice(1)] : Array.isArray(v) ? v.map(fill) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a, fill(b)])) : v);
    let p = fill(does.params);
    if (x.once && p && typeof p === "object" && !Array.isArray(p) && !/^(db|people|key|bond)\./.test(op)) p = Object.assign({}, p, { _once: x.once }); // a thing that must never act twice can check it too
    if (op === "db.put") { // one or more fields of a body, the rest as it is
      const q = obj(p), at = toSegs(q.path), who = k.trust.pathAuthor ? k.trust.pathAuthor(at) : null; if (who && who !== k.id.pubHex) throw new Error("another person's own place");
      const now = obj(await k.db.resolveJSON(at).catch(() => null)), neu = JSON.parse(JSON.stringify(now)), meta = await k.db.meta(at).catch(() => null);
      for (const [key, v] of Object.entries(obj(q.set))) { const s = key.split("."); if (s.some((x) => BAD_SEG.has(x))) throw new Error("bad field"); let t = neu; for (const x of s.slice(0, -1)) t = t[x] && typeof t[x] === "object" ? t[x] : (t[x] = {}); t[s[s.length - 1]] = v; }
      return k.db.writeJSON(at, neu, meta || null);
    }
    if (op === "db.set") { const q = obj(p); return q.hash ? k.db.endorse(toSegs(q.path), String(q.hash), q.meta || undefined) : k.db.remove(toSegs(q.path)); }
    if (op === "db.endorse") {
      const o = obj(p);
      return k.db.endorse(toSegs(o.path), String(o.hash || ""), o.meta || undefined);
    }
    if (op === "db.remove") return k.db.remove(toSegs(obj(p).path || p));
    return k.call(op, p);
  }

  // ---- digests & automatic way evaluation ---------------------------------------------------
  async function flushDigests(k, nowIn) {
    const s = st(k);
    const now = Number(nowIn) || Date.now();
    const sent = [];
    for (const [wayId, bucket] of s.digests.entries()) {
      if (!bucket.items.length) continue;
      const period = PER_MS[bucket.way.then.digest] || PER_MS.day;
      if (now - bucket.lastSent < period) continue;
      const items = bucket.items.splice(0);
      bucket.lastSent = now;
      const id = "digest-" + wayId + "-" + Math.floor(now / period); // the same on each of my devices, so it is one
      const at = [...k.trust.activityHome(), "digest"];
      const body = {
        v: MATTER_V,
        kind: "eus.digest",
        text: `${bucket.way.then.digest} digest: ${items.length} items (${bucket.way.match.kind})`,
        facts: [
          { k: "count", v: items.length, t: "num" },
          { k: "way", v: wayId, t: "text" },
          ...items.slice(0, 5).map((it, i) => ({ k: "item " + (i + 1), v: plainLabel(it.text), t: "text" })),
        ],
        acts: [{ id: "seen", label: { en: "Mark read", "zh-tw": "已閱", "zh-cn": "已阅" } }],
        weight: 0,
        link: items.slice(0, LINK_MAX).map((it) => it.path),
      };
      await k.db.writeJSON([...at, ASK, id], body);
      if (k._svc && k._svc.has("notify")) {
        await k.call("notify.push", { id, kind: "digest", title: body.text, body: items.slice(0, 3).map((x) => plainLabel(x.text)).join(" · ") }).catch(() => {});
      }
      sent.push({ wayId, count: items.length, path: [...at, ASK, id] });
    }
    return sent;
  }

  /** A new voice changes who stands behind a matter, so ways that asked about that look again. */
  function reweigh(k, s, slot) {
    if (!asksSense(s)) return;
    (s.reweigh || (s.reweigh = new Set())).add(slot);
    if (s.reweighT) return;
    s.reweighT = unref(setTimeout(() => {
      const list = [...s.reweigh]; s.reweigh.clear(); s.reweighT = 0;
      s.wayQueue = (s.wayQueue || Promise.resolve()).then(async () => { for (const sl of list) await maybeApplyWays(k, s, sl, null, s.ix.idToPub[s.ix._get(sl, "from")] || "").catch(() => {}); });
    }, 400));
  }
    const wayDevId = (k) => (L().Activity && typeof L().Activity.deviceId === "function" ? L().Activity.deviceId(k) : (k._deviceId || "d0"));
    const wayCapDir = (k, id) => [...k.trust.activityHome(), "ways-cap", id];
    async function wayCapOwn(k, s, id, per, now) {
      let arr = s.wayCaps.get(id);
      if (!arr) {
        const saved = await k.db.resolveJSON([...wayCapDir(k, id), wayDevId(k)]).catch(() => null);
        arr = saved && Array.isArray(saved.ts) ? saved.ts : [];
      }
      const kept = arr.filter((t) => now - t < per);
      s.wayCaps.set(id, kept);
      return kept;
    }
    async function wayCapUsed(k, s, id, per, now) {
      const me = wayDevId(k);
      let n = (await wayCapOwn(k, s, id, per, now)).length;
      const dir = wayCapDir(k, id);
      for (const dev of await k.ledger.childrenOf(dir).catch(() => [])) {
        if (!dev || dev === me) continue;
        const doc = await k.db.resolveJSON([...dir, dev]).catch(() => null);
        if (doc && Array.isArray(doc.ts)) for (const t of doc.ts) if (now - t < per) n++;
      }
      return n;
    }
    async function wayCapAdd(k, s, id, per, times, now) {
      const arr = (await wayCapOwn(k, s, id, per, now)).concat(times).slice(-500);
      s.wayCaps.set(id, arr);
      await k.db.writeJSON([...wayCapDir(k, id), wayDevId(k)], { ts: arr }).catch(() => {});
    }

    async function maybeApplyWays(k, s, slot, body, fromPub) {
    if (!s.ways.size || s.ix._get(slot, "state") !== ST_OPEN || s.ix.mineAns.has(slot)) return;
    const pile = s.ix.piles[s.ix._get(slot, "pile")];
    const kind = s.ix.idToKind[s.ix._get(slot, "kind")];
    if (kind === "eus.digest") return; // never recurse on digests
    // If body is absent from memory (e.g. LRU evicted), load from storage so `when` conditions never silently miss!
    let fullBody = body;
    if (!fullBody) {
      const path = s.ix.slotPath(slot);
      fullBody = s.ix.getBody(keyOf(path)) || await k.db.resolveJSON(path).catch(() => null);
      if (fullBody) s.ix.putBody(keyOf(path), fullBody);
    }
    const matterInfo = { at: pile.at, kind, fromPub, facts: fullBody && Array.isArray(fullBody.facts) ? fullBody.facts : [] };
    const fromTags = PUB_RE.test(fromPub) ? await k.trust.tagsOf(fromPub).catch(() => []) : [];
    const fromRoles = PUB_RE.test(fromPub) && k._svc && k._svc.has("key")
      ? ((await k.call("key.roles").catch(() => ({})))[fromPub] || [])
      : [];

    const matched = [];
    for (const w of s.ways.values()) {
      // If a way has `when` conditions and the body has not landed on disk yet, never silently skip — wait for body settle!
      if (!fullBody && w.match && Array.isArray(w.match.when) && w.match.when.length) continue;
      if (!wayMatches(w, matterInfo, fromTags, fromRoles)) continue;
      if (senseConds(w.match.when).length && !(await senseHolds(k, w.match.when, w.then.act, { path: s.ix.slotPath(slot), at: pile.at, kind, from: { pub: fromPub, tags: fromTags }, facts: matterInfo.facts, acts: (fullBody && fullBody.acts) || [], weight: s.ix._get(slot, "weight") }))) continue;
      matched.push(w);
    }
    if (!matched.length) return;
    matched.sort((a, b) => (waySpecificity(b.match) - waySpecificity(a.match)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const win = matched[0];
    body = fullBody || { text: s.ix.kindLabelOf(kind), acts: [] };

    if (win.cap) {
      const now = Date.now();
      if ((await wayCapUsed(k, s, win.id, win.cap.per, now)) >= win.cap.n) return;
      await wayCapAdd(k, s, win.id, win.cap.per, [now], now);
    }

    const th = win.then;
    const path = s.ix.slotPath(slot);
    if (th.hush) {
      s.ix.setState(slot, ST_HUSH);
      s.wayUsed.set(win.id, (s.wayUsed.get(win.id) || 0) + 1);
      scheduleEmit(k, { t: "way", at: pile.at, n: 1 });
      return;
    }
    if (th.digest) {
      s.ix.setState(slot, ST_HUSH);
      let b = s.digests.get(win.id);
      if (!b) { b = { way: win, items: [], lastSent: Date.now() }; s.digests.set(win.id, b); }
      b.items.push({ path, kind, text: body.text || "", ts: Date.now() });
      s.wayUsed.set(win.id, (s.wayUsed.get(win.id) || 0) + 1);
      scheduleEmit(k, { t: "way", at: pile.at, n: 1 });
      return;
    }
    if (th.to) {
      if (lc(th.to) === k.id.pubHex) return;
      await passMatters(k, { paths: [path], to: th.to, note: "way:" + win.id, _hops: 1 }).catch(() => {});
      s.wayUsed.set(win.id, (s.wayUsed.get(win.id) || 0) + 1);
      return;
    }
    if (th.round && k._svc && k._svc.has("round")) {
      await k.call("round.add", { path: th.round, matter: path }).catch(() => {});
      s.wayUsed.set(win.id, (s.wayUsed.get(win.id) || 0) + 1);
      scheduleEmit(k, { t: "way", at: pile.at, n: 1 });
      return;
    }
    if (th.act) {
      const acts = body && Array.isArray(body.acts) ? body.acts : [];
      const actDef = acts.find((a) => a.id === th.act);
      if (!actDef || actDef.does) return;
      const cleanArgs = validateArgs(actDef, th.args);
      const ts = Date.now();
      const batch = "way-" + win.id + "-" + ts;
      const ans = { act: th.act, args: cleanArgs, note: "", ts, batch, way: win.id };
      await k.db.writeJSON([...path, ANS, k.id.pubHex], ans);
      recordAnswer(s, path, k.id.pubHex, ans);
      s.ix.mineAns.set(slot, ans);
      s.ix.setState(slot, ST_AUTO);
      s.wayUsed.set(win.id, (s.wayUsed.get(win.id) || 0) + 1);
      s.batches.set(batch, { batch, slots: Uint32Array.from([slot]), prevStates: Uint8Array.from([ST_OPEN]), paths: [path], scopes: [], act: th.act, args: cleanArgs, way: win.id, ts, bulk: false });
      s.log.unshift({ batch, app: appOf(pile.at), text: body.text || s.ix.kindLabelOf(kind), act: actDef.label || s.ix.actLabelOf(kind, th.act), actId: th.act, args: cleanArgs, note: "", n: 1, ts, way: win.id, at: pile.at });
      if (s.log.length > 500) s.log.length = 500;
      scheduleEmit(k, { t: "way", at: pile.at, n: 1 });
    }
  }

  // ---- ledger claim watcher & initial load --------------------------------------------------
  async function ingestClaim(k, pathStr, claimPub, rec) {
    const s = st(k);
    const parsed = parsePath(pathStr);
    if (!parsed) return;
    const signer = lc(claimPub);

    if (parsed.type === "batch" || parsed.type === "chunk" || parsed.type === "withdraw") {
      // Signer MUST match the `.r/<pub>` path segment — rejects forged batches & withdrawals!
      if (signer !== parsed.pub) return;
      if (!rec || !rec.hash) return;
      const doc = await k.blobs.getJSON(rec.hash).catch(() => null);
      if (!doc || typeof doc !== "object") return;
      const bKey = keyOf(parsed.batchPath);
      let raw = s.rawBatches.get(bKey);
      if (!raw) {
        raw = { scope: parsed.scope, pub: parsed.pub, batch: parsed.batch, doc: null, chunks: new Map(), withdraw: null };
        s.rawBatches.set(bKey, raw);
      }
      if (parsed.type === "batch") raw.doc = doc;
      else if (parsed.type === "chunk") raw.chunks.set(parsed.index, doc);
      else if (parsed.type === "withdraw") {
        if (!raw.withdraw || (Number(doc.ts) || 0) > (Number(raw.withdraw.ts) || 0)) raw.withdraw = doc;
      }
      await reconcileBatch(k, s, bKey);
      return;
    }

    if (parsed.type === "answer") {
      if (signer !== parsed.pub) return;
      const mk = keyOf(parsed.matterPath);
      const slot = s.ix.pathToSlot.get(mk);
      if (!rec || !rec.hash) {
        const m = s.answersByMatter.get(mk);
        if (m) { m.delete(parsed.pub); if (!m.size) s.answersByMatter.delete(mk); }
        if (slot !== undefined) {
          if (parsed.pub === k.id.pubHex) {
            s.ix.mineAns.delete(slot);
            s.ix.setState(slot, ST_OPEN);
            scheduleEmit(k, { t: "out", at: parsed.at, n: 1 });
          } else {
            const om = s.ix.otherAns.get(slot);
            if (om) om.delete(parsed.pub);
          }
        }
        return;
      }
      const doc = await k.blobs.getJSON(rec.hash).catch(() => null);
      if (!doc || typeof doc !== "object" || !doc.act) return;
      const ans = { act: String(doc.act), args: obj(doc.args), note: str(doc.note || "", 500), ts: Number(doc.ts) || rec.ts || Date.now(), batch: doc.batch || undefined, way: doc.way || undefined };
      if (doc.key || rec.meta) ans._hasKey = true;
      recordAnswer(s, parsed.matterPath, parsed.pub, ans);
      if (slot !== undefined) {
        if (parsed.pub === k.id.pubHex) {
          s.ix.mineAns.set(slot, ans);
          s.ix.setState(slot, ans.way ? ST_AUTO : ST_MINE);
        } else {
          let om = s.ix.otherAns.get(slot);
          if (!om) { om = new Map(); s.ix.otherAns.set(slot, om); }
          om.set(parsed.pub, ans);
          reweigh(k, s, slot);
        }
      }
      if (k.emit) k.emit("matter.answer", { path: parsed.matterPath, at: parsed.at, pub: parsed.pub, act: ans.act, n: 1 });
      scheduleEmit(k, { t: "out", at: parsed.at, n: 1 });
      return;
    }

    // Matter claim — if blob has not arrived yet (e.g. Port claim before blob), wait for body so ways never miss!
    if (!rec || !rec.hash) return;
    const raw = await k.blobs.getJSON(rec.hash).catch(() => null);
    if (!raw) {
      if (!s.pendingBodies) s.pendingBodies = new Set();
      if (!s.pendingBodies.has(pathStr)) {
        s.pendingBodies.add(pathStr);
        const delays = [40, 120, 350, 900, 2000];
        let i = 0;
        const retry = async () => {
          const doc = await k.blobs.getJSON(rec.hash).catch(() => null);
          if (doc) {
            s.pendingBodies.delete(pathStr);
            await ingestClaim(k, pathStr, claimPub, rec).catch(() => {});
            return;
          }
          if (i < delays.length) unref(setTimeout(retry, delays[i++]));
          else s.pendingBodies.delete(pathStr);
        };
        unref(setTimeout(retry, delays[i++]));
      }
      return;
    }
    let body;
    try { body = normBody(raw); } catch { return; }
    const res = s.ix.add({
      at: parsed.at,
      id: parsed.id,
      kind: body.kind,
      actSig: actSigOf(body.acts),
      group: body.group || "",
      fromPub: signer,
      ts: rec.ts || Date.now(),
      due: body.due || 0,
      weight: body.weight || 0,
      state: ST_OPEN,
      body,
    });
    if (res.dropped) return;
    scheduleEmit(k, { t: "in", at: parsed.at, n: 1 }); if (!res.existed && k._able && k._able.told) k._able.told(body.acts, signer);
    if (!res.existed && signer !== k.id.pubHex) {
      const job = s.wayQueue.then(() => maybeApplyWays(k, s, res.slot, body, signer).catch(() => {}));
      s.wayQueue = job;
      // Readers wait for arrivals; a way that asks who stands behind a matter is itself a reader.
      if (!asksSense(s)) await job;
    }
  }

  async function loadWays(k) {
    const s = st(k);
    const base = [...k.trust.activityHome(), "ways"];
    s.ways.clear();
    for (const id of await k.ledger.childrenOf(base).catch(() => [])) {
      const doc = await k.db.resolveJSON([...base, id]).catch(() => null);
      if (doc && typeof doc === "object" && doc.match && doc.then) s.ways.set(id, doc);
    }
  }

  async function loadAll(k) {
    const s = st(k);
    await loadWays(k);
    const snap = await s.ix.loadBinarySnapshot(k.local).catch(() => null);
    const snapTs = snap ? snap.ts : 0;
    const matters = [];
    const answers = [];
    const batchParts = [];
    await k.ledger.each("", (c) => {
      if (!c.hash || !c.path) return;
      if (!c.path.includes("\n" + ASK + "\n") && !c.path.includes("\n" + ANS + "\n")) return;
      const parsed = parsePath(c.path);
      if (!parsed) return;
      if (parsed.type === "matter") {
        if (!snapTs || c.ts >= snapTs) matters.push({ parsed, c });
      } else if (parsed.type === "answer" && lc(c.pub) === parsed.pub) {
        answers.push({ parsed, c });
      } else if ((parsed.type === "batch" || parsed.type === "chunk" || parsed.type === "withdraw") && lc(c.pub) === parsed.pub) {
        batchParts.push({ parsed, c });
      }
    });
    for (const { parsed, c } of matters) {
      const raw = await k.blobs.getJSON(c.hash).catch(() => null);
      let body;
      try { body = normBody(raw); } catch { continue; }
      s.ix.add({
        at: parsed.at, id: parsed.id, kind: body.kind, actSig: actSigOf(body.acts), group: body.group || "",
        fromPub: lc(c.pub), ts: c.ts || Date.now(), due: body.due || 0, weight: body.weight || 0, state: ST_OPEN, body,
      });
    }
    for (const { parsed, c } of answers) await ingestClaim(k, c.path, c.pub, c);
    for (const { parsed, c } of batchParts) await ingestClaim(k, c.path, c.pub, c);
    s.ix.advanceDue(Date.now());
    s.loaded = true;
  }

  // ---- source adapter registration ----------------------------------------------------------
  function registerSource(k, name, adapter) {
    const s = st(k);
    const id = str(name, 48);
    if (!id || !adapter || typeof adapter.list !== "function") throw new Error("source needs name and list()");
    const prev = s.sources.get(id);
    if (prev && prev.offs) for (const fn of prev.offs) { try { fn(); } catch {} }
    const rec = { name: id, list: adapter.list, watch: adapter.watch, answer: adapter.answer, offs: [], live: null, gone: new Set() };
    s.sources.set(id, rec);

    // What a restart brought back from this source, so that it too can be let go.
    const before = () => {
      const m = new Map(), kid = adapter.kind ? s.ix.kindToId.get(adapter.kind) : undefined;
      if (kid !== undefined) for (const pl of s.ix.piles) if (pl && pl.kindId === kid) for (let i = 0; i < pl.slotsLen; i++) {
        const sl = pl.slots[i], iid = String(s.ix._get(sl, "id") || "");
        if (iid.startsWith(adapter.prefix)) m.set(keyOf(pl.at) + "\n" + iid, sl);
      }
      return m;
    };
    let busy = null, again = false; // a storm of changes is read once now and once after, not once each
    const sync = () => { if (busy) { again = true; return busy; } let took = Date.now(); busy = once().catch(() => {}).then(async () => { took = Date.now() - took; while (again) { await new Promise((r) => unref(setTimeout(r, Math.min(5000, 150 + took * 8)))); again = false; const t0 = Date.now(); await once().catch(() => {}); took = Date.now() - t0; } busy = null; }); return busy; };
    const once = async () => {
      let items;
      try { items = await rec.list(k); } catch { return; }
      const now = new Map(), was = rec.live || before();
      for (const item of items || []) {
        if (!item || !item.id || !item.at || !item.body) continue;
        let body;
        try { body = normBody(item.body); } catch { continue; }
        const got = s.ix.add({
          at: item.at, id: String(item.id), kind: body.kind, actSig: actSigOf(body.acts), group: body.group || "",
          fromPub: lc(item.from || ""), ts: item.ts || Date.now(), due: body.due || 0, weight: body.weight || 0,
          state: ST_OPEN, body, source: id,
        });
        if (got.dropped) continue;
        const key = keyOf(item.at) + "\n" + item.id; now.set(key, got.slot);
        if (rec.gone.delete(key)) s.ix.setState(got.slot, ST_OPEN); // asked again
      }
      if (adapter.keep) return;
      // Settled in its own place (a dialog, another screen, another device): it stops asking here.
      for (const [key, slot] of was) if (!now.has(key) && s.ix._get(slot, "state") === ST_OPEN) { s.ix.setState(slot, ST_DONE); rec.gone.add(key); }
      rec.live = now;
    };
    if (typeof rec.watch === "function") {
      try {
        const off = rec.watch(k, () => { sync().then(() => scheduleEmit(k, { t: "in", at: [], n: 1 })).catch(() => {}); });
        if (typeof off === "function") rec.offs.push(off);
      } catch {}
    }
    sync().catch(() => {});
    return { name: id };
  }

  function registerDefaultSources(k) {
    registerSource(k, "contacts", { kind: "contact.request", prefix: "req-",
      async list() {
        const inc = await k.incomingTags().catch(() => []);
        const follow = new Set((L().FOLLOW_TAGS) || ["follow", "hub"]);
        const out = [];
        for (const r of inc || []) {
          if (!r || !r.pub || r.mutual || follow.has(r.tag)) continue;
          out.push({
            at: ["contact"],
            id: "req-" + lc(r.pub).slice(0, 16),
            from: r.pub,
            ts: r.ts || Date.now(),
            body: {
              v: MATTER_V,
              kind: "contact.request",
              text: `${r.traceid || r.pub.slice(0, 8)} (${r.tag})`,
              facts: [{ k: "tag", v: r.tag, t: "text" }, { k: "from", v: r.pub, t: "person" }],
              acts: [
                { id: "accept", label: { en: "Accept", "zh-tw": "接受", "zh-cn": "接受" }, does: { op: "people.link", params: [r.traceid || "", r.pub, "friend"] } },
                { id: "later", label: { en: "Later", "zh-tw": "稍後", "zh-cn": "稍后" } },
              ],
              weight: 1,
            },
          });
        }
        return out;
      },
      watch(kern, bump) {
        return kern.db && kern.db.watch ? kern.db.watch(["contact"], () => bump()) : null;
      },
    });
    registerSource(k, "access", { kind: "gate.access", prefix: "ask-",
      list() {
        const asks = L().Gate && typeof L().Gate.pendingAsks === "function" ? L().Gate.pendingAsks(k) : [];
        return asks.map((a) => ({
          at: a.app,
          id: "ask-" + a.id,
          from: "",
          ts: a.ts || Date.now(),
          body: {
            v: MATTER_V,
            kind: "gate.access",
            text: `${a.name}: ${a.need}`,
            facts: [{ k: "capability", v: a.label, t: "text" }, { k: "app", v: "/" + a.app.join("/"), t: "path" }],
            acts: [
              { id: "allow", label: { en: "Allow", "zh-tw": "允許", "zh-cn": "允许" } },
              { id: "deny", label: { en: "Don't allow", "zh-tw": "不允許", "zh-cn": "不允许" } },
            ],
            weight: 2,
          },
        }));
      },
      watch(kern, bump) { return kern.on ? kern.on("gate.ask", () => bump()) : null; },
      answer(kern, itemId, ans) {
        const rawId = String(itemId || "").replace(/^ask-/, "");
        return L().Gate && L().Gate.resolveAsk ? L().Gate.resolveAsk(kern, rawId, ans.act === "allow") : false;
      },
    });
    registerSource(k, "kin", { kind: "bond.kin", prefix: "kin-",
      watch(kern, bump) { return kern.on ? kern.on("bond", (e) => { if (!e || e.t !== "flow") bump(); }) : null; },
      async list() {
        if (!k._svc || !k._svc.has("bond")) return [];
        const res = await k.call("bond.kin").catch(() => null);
        // A change my lock already knows how to settle is asked there, once.
        const pins = L().Lock && L().Lock._state ? L().Lock._state(k).pins : null, asked = (a) => { const p = pins && pins.get(lc(a.old)); return !!(p && p.rootId); };
        return ((res && res.asks) || []).filter((a) => !asked(a)).map((a) => ({
          at: ["bond", "kin"],
          id: "kin-" + String(a.id || lc(a.pub).slice(0, 16)),
          from: a.pub || "",
          ts: a.ts || Date.now(),
          body: {
            v: MATTER_V,
            kind: "bond.kin",
            text: `${a.name || a.tid || String(a.pub || "").slice(0, 8)}`,
            facts: [{ k: "person", v: a.pub || "", t: "person" }],
            acts: [
              { id: "yes", label: { en: "Confirm", "zh-tw": "確認", "zh-cn": "确认" }, does: { op: "bond.know", params: { id: a.id, yes: true } } },
              { id: "no", label: { en: "Decline", "zh-tw": "否認", "zh-cn": "否认" }, does: { op: "bond.know", params: { id: a.id, yes: false } } },
            ],
            weight: 2,
          },
        }));
      },
    });
    registerSource(k, "updates", { kind: "pkg.update", prefix: "ver-",
      watch(kern, bump) { return kern.db && kern.db.watch ? kern.db.watch(["hub"], () => { clearTimeout(st(kern).verT); st(kern).verT = unref(setTimeout(bump, 2000)); }) : null; },
      async list() {
        if (!k._svc || !k._svc.has("pkg")) return [];
        const rising = await k.call("pkg.rising", { days: 40, limit: 20 }).catch(() => []);
        return (Array.isArray(rising) ? rising : []).map((u) => {
          const p = safeSegs(u.path) || ["hub"];
          return {
            at: p,
            id: "ver-" + String(u.hash || "").slice(0, 16),
            from: (u.pubs && u.pubs[0]) || "",
            ts: u.ts || Date.now(),
            body: {
              v: MATTER_V,
              kind: "pkg.update",
              text: `${p[p.length - 1]} ${u.version || String(u.hash || "").slice(0, 8)}`,
              facts: [{ k: "path", v: "/" + p.join("/"), t: "path" }, { k: "votes", v: u.votes || 0, t: "num" }],
              acts: [
                { id: "endorse", label: { en: "Back version", "zh-tw": "支持此版", "zh-cn": "支持此版" }, does: { op: "db.endorse", params: { path: p, hash: u.hash } } },
                { id: "skip", label: { en: "Skip", "zh-tw": "略過", "zh-cn": "跳过" } },
              ],
              weight: 0,
            },
          };
        });
      },
    });
    registerSource(k, "forms", { keep: true,
      list: () => [],
      watch(kern, bump) {
        if (typeof kern.on !== "function") return null;
        return kern.on("post", (ev) => {
          const txt = ev && ev.msg && ev.msg.text;
          if (typeof txt !== "string" || !txt.trim().startsWith("{")) return;
          try {
            const j = JSON.parse(txt);
            if (j && j.wt === "form" && j.id) {
              st(kern).ix.add({
                at: ["hub", "worldtalk"],
                id: "form-" + str(j.id, 48),
                kind: "desk.form",
                actSig: "open,skip",
                group: "",
                fromPub: lc(ev.claim && ev.claim.pub),
                ts: (ev.msg && ev.msg.ts) || Date.now(),
                due: Number(j.expires) || 0,
                weight: 1,
                state: ST_OPEN,
                body: {
                  v: MATTER_V,
                  kind: "desk.form",
                  text: str(j.title || "Form", 200),
                  facts: [{ k: "fields", v: Array.isArray(j.fields) ? j.fields.length : 0, t: "num" }],
                  acts: [
                    { id: "open", label: { en: "Open", "zh-tw": "開啟", "zh-cn": "打开" } },
                    { id: "skip", label: { en: "Later", "zh-tw": "稍後", "zh-cn": "稍后" } },
                  ],
                  weight: 1,
                },
                source: "forms",
              });
              bump();
            }
          } catch {}
        });
      },
    });
  }

  function splitPileKey(s, rawKey) {
    const strKey = String(rawKey || "");
    if (s.ix.pileToId.has(strKey)) return { base: strKey, ref: "" };
    let pos = strKey.indexOf("|");
    while (pos > 0) {
      const base = strKey.slice(0, pos);
      if (s.ix.pileToId.has(base)) return { base, ref: strKey.slice(pos + 1) };
      pos = strKey.indexOf("|", pos + 1);
    }
    return { base: strKey, ref: "" };
  }
  async function allowedSetForRef(k, ref, stateName) {
    const Layer = L() && L().Layer;
    if (!Layer || typeof Layer.slots !== "function") throw new Error("layer engine unavailable for ref");
    const list = await Layer.slots(k, ref, stateName);
    return new Set(list);
  }

  // ---- core operations ----------------------------------------------------------------------
  // ---- Whose matter is it: the nearest mark on the place says so -----------------------------
  const NOT_CIRCLE = new Set(["chat", "follow", "hub", "bond", "service", "blocked", "ignored"]);
  /** A place opened to a circle is that circle's; a place inside a program is that program's; the rest is mine.
   *  Asked once for each place, and again only when the marks change. */
  async function sideOf(k, s, at) {
    const marks = k.trust && k.trust._localTrustIndex ? await k.trust._localTrustIndex().catch(() => null) : null;
    if (!s.sides || s.sides.marks !== marks) s.sides = { marks, of: new Map() };
    const key = keyOf(at), had = s.sides.of.get(key); if (had) return had;
    const r = marks ? await k.trust.pathTagsFor(at).catch(() => null) : null, deep = r && !r.cut ? toSegs(r.at).length : 0;
    const tag = deep > 1 ? (r.tags || []).map((t) => (t && typeof t === "object" ? t.tag : t)).find((t) => t && !NOT_CIRCLE.has(t) && !String(t).startsWith("p:")) : "";
    const side = tag ? { id: "tag:" + tag, tag } : at[0] === "hub" && at.length > 1 ? { id: "app:" + at[1], app: appOf(at.slice(0, 2)) } : { id: "me" };
    s.sides.of.set(key, side); return side;
  }
  async function sides(k, p) {
    const s = st(k), stIdx = Math.max(0, STATES.indexOf(obj(p).state || "open")), out = new Map(); s.ix.advanceDue(Date.now());
    for (const pile of s.ix.piles) { const n = pile.byState[stIdx]; if (n <= 0) continue; const side = await sideOf(k, s, pile.at), x = out.get(side.id) || Object.assign({ n: 0, late: 0 }, side); x.n += n; x.late += pile.late[stIdx]; out.set(side.id, x); }
    return [...out.values()].sort((a, b) => (b.id === "me") - (a.id === "me") || (b.id[0] === "t") - (a.id[0] === "t") || b.n - a.n);
  }

  async function view(k, p) {
    const s = st(k);
    const o = obj(p);
    const now = Number(o.now) || Date.now();
    s.ix.advanceDue(now);
    const refStr = o.ref != null ? String(o.ref) : "";
    const Layer = L() && L().Layer;
    const stateName = STATES.includes(o.state) ? o.state : "open";
    const stIdx = STATES.indexOf(stateName);
    const sort = ["due", "weight", "new", "size"].includes(o.sort) ? o.sort : "weight";
    const limit = Math.max(1, Math.min(100, Math.floor(Number(o.limit) || 30)));
    const off = Math.max(0, Math.floor(Number(o.after) || 0));
    const q = str(o.q || "", 120).toLowerCase();
    const kind = str(o.kind || "", 96);
    const from = o.from ? lc(o.from) : "";

    // An object may hold what lives on other paths: then its own members are what is shown.
    const objPath = refStr && Layer ? Layer.parse(refStr).path : [];
    if (Layer && typeof Layer.slots === "function" && (refStr.includes("~") || (objPath.length && s.ix.linkedInto(objPath)))) {
      const canonRef = Layer.format(Layer.parse(refStr));
      const matchSlots = await Layer.slots(k, canonRef, stateName);
      const fromId = from ? s.ix.pubToId.get(from) : undefined;
      const kindPre = kind.endsWith(".*") ? kind.slice(0, -1) : "";
      const byPile = new Map();
      let total = 0, late = 0;

      for (let i = 0; i < matchSlots.length; i++) {
        const sl = matchSlots[i];
        const pg = s.ix.pages[sl >>> PAGE_BITS], pOff = sl & PAGE_MASK;
        const pid = pg.pile[pOff];
        const pile = s.ix.piles[pid];
        const kStr = s.ix.idToKind[pg.kind[pOff]] || "";
        if (kind) {
          if (kindPre ? !kStr.startsWith(kindPre) : kStr !== kind) continue;
        }
        if (from) {
          if (fromId === undefined || pg.from[pOff] !== fromId) continue;
        }
        if (q) {
          const hit = kStr.toLowerCase().includes(q) || pile.realmKey.toLowerCase().includes(q)
            || pile.group.toLowerCase().includes(q) || plainLabel(s.ix.kindLabelOf(kStr)).toLowerCase().includes(q);
          if (!hit) continue;
        }
        const isL = pg.late[pOff] === 1 ? 1 : 0;
        const w = pg.weight[pOff];
        const t = pg.ts[pOff];
        const d = pg.due[pOff];
        const fId = pg.from[pOff];
        total++; late += isL;
        let rec = byPile.get(pid);
        if (!rec) {
          rec = {
            pile, n: 0, late: 0, weight: 0, whoSet: new Set(), whoSample: [],
            first: t, last: t, due: 0, dueSlot: -1, newestSlot: sl, newestTs: t,
          };
          byPile.set(pid, rec);
        }
        rec.n++; rec.late += isL;
        if (w > rec.weight) rec.weight = w;
        if (!rec.whoSet.has(fId)) {
          rec.whoSet.add(fId);
          if (rec.whoSample.length < 8) rec.whoSample.push(s.ix.idToPub[fId]);
        }
        if (t < rec.first) rec.first = t;
        if (t >= rec.last) { rec.last = t; rec.newestSlot = sl; rec.newestTs = t; }
        if (d > 0 && (!rec.due || d < rec.due)) { rec.due = d; rec.dueSlot = sl; }
      }

      const recs = [...byPile.values()];
      const cmp = sort === "due"
        ? (a, b) => ((a.due || 1e18) - (b.due || 1e18)) || (b.last - a.last)
        : sort === "new"
          ? (a, b) => b.last - a.last
          : sort === "size"
            ? (a, b) => (b.n - a.n) || (b.last - a.last)
            : (a, b) => (b.weight - a.weight) || (b.late - a.late) || (b.last - a.last);
      recs.sort(cmp);
      const page = recs.slice(off, off + limit);
      const piles = await Promise.all(page.map(async (rec) => {
        const faceSlot = rec.dueSlot >= 0 ? rec.dueSlot : rec.newestSlot;
        const rep = await materializeMatter(k, s, faceSlot);
        return {
          key: rec.pile.key + "|" + canonRef,
          kind: s.ix.idToKind[rec.pile.kindId],
          app: appOf(rec.pile.at),
          at: rec.pile.at.slice(),
          atLabel: realmLabel(rec.pile.at),
          n: rec.n,
          whoN: rec.whoSet.size,
          who: rec.whoSample,
          first: rec.first,
          last: rec.last,
          due: rec.due,
          weight: rec.weight,
          same: rec.pile.same,
          one: rep,
        };
      }));
      const at = Layer.parse(canonRef).path;
      const crumbs = at.map((seg, i) => ({ seg, path: at.slice(0, i + 1), label: seg }));
      return { at, crumbs, total, late, kids: [], piles, next: off + limit < recs.length ? String(off + limit) : null };
    }

    const at = o.at ? toSegs(o.at) : (refStr ? (Layer ? Layer.parse(refStr).path : toSegs(refStr)) : []);
    const atKey = keyOf(at);

    // Crumbs contain only `at` segments (UI prepends its own root "My world").
    const crumbs = at.map((seg, i) => ({ seg, path: at.slice(0, i + 1), label: seg }));
    const node = s.ix.nodes.get(atKey);
    const total = node ? node.byState[stIdx] : 0;
    const late = node ? node.late[stIdx] : 0;

    const kids = [];
    if (node) {
      for (const ck of node.children) {
        const cn = s.ix.nodes.get(ck);
        if (!cn) continue;
        const n = cn.byState[stIdx];
        if (n <= 0) continue;
        kids.push({
          path: cn.path.slice(),
          label: cn.seg,
          n,
          late: cn.late[stIdx],
          weight: s.ix.nodeMaxWeight(cn, stIdx),
          rate: s.ix.nodeRate(cn, now),
        });
      }
      kids.sort((a, b) => (b.weight - a.weight) || (b.late - a.late) || (b.n - a.n));
    }

    const side = str(o.side || "", 120); if (side) for (const pile of s.ix.piles) if (pile.byState[stIdx] > 0) await sideOf(k, s, pile.at);
    const snapKey = `${s.ix.epoch}|${side}|${atKey}|${stateName}|${kind}|${from}|${q}|${sort}`;
    let sortedPiles = s.ix.viewSnap.get(snapKey);
    if (!sortedPiles) {
      let cand = s.ix.collectPiles(at, stIdx, kind, from, q); if (side) cand = cand.filter((x) => (s.sides.of.get(keyOf(x.at)) || {}).id === side);
      const cmp = sort === "due"
        ? (a, b) => ((s.ix.pileFace(a, stIdx).due || 1e18) - (s.ix.pileFace(b, stIdx).due || 1e18)) || (b.last - a.last)
        : sort === "new"
          ? (a, b) => b.last - a.last
          : sort === "size"
            ? (a, b) => (b.byState[stIdx] - a.byState[stIdx]) || (b.last - a.last)
            : (a, b) => (s.ix.pileWeight(b, stIdx) - s.ix.pileWeight(a, stIdx)) || (b.late[stIdx] - a.late[stIdx]) || (b.last - a.last);
      cand.sort(cmp);
      sortedPiles = cand;
      if (s.ix.viewSnap.size > 64) s.ix.viewSnap.clear();
      s.ix.viewSnap.set(snapKey, sortedPiles);
    }

    const page = sortedPiles.slice(off, off + limit);
    const piles = await Promise.all(page.map(async (pile) => Object.assign(await materializePile(k, s, pile, stIdx), { side: (await sideOf(k, s, pile.at)).id })));
    return {
      at,
      crumbs,
      total,
      late,
      kids,
      piles,
      next: off + limit < sortedPiles.length ? String(off + limit) : null,
    };
  }

  async function listPile(k, p) {
    const s = st(k);
    const o = obj(p);
    const { base, ref } = splitPileKey(s, o.pile);
    const pileId = s.ix.pileToId.get(base);
    if (pileId === undefined) return { items: [], total: 0, next: null };
    const pile = s.ix.piles[pileId];
    const limit = Math.max(1, Math.min(100, Math.floor(Number(o.limit) || 30)));
    const off = Math.max(0, Math.floor(Number(o.after) || 0));
    const stateFilter = o.state && STATES.includes(o.state) ? STATES.indexOf(o.state) : -1;
    const allowed = ref ? await allowedSetForRef(k, ref, stateFilter >= 0 ? o.state : null) : null;
    const matched = [];
    let total = 0;
    for (let i = pile.slotsLen - 1; i >= 0; i--) {
      const slot = pile.slots[i];
      if (stateFilter >= 0 && s.ix._get(slot, "state") !== stateFilter) continue;
      if (allowed && !allowed.has(slot)) continue;
      total++;
      if (matched.length < off + limit) matched.push(slot);
      else if (!allowed) break;
    }
    if (!allowed) total = stateFilter >= 0 ? pile.byState[stateFilter] : pile.slotsLen;
    const items = await Promise.all(matched.slice(off, off + limit).map((slot) => materializeMatter(k, s, slot)));
    return { items, total, next: off + limit < total ? String(off + limit) : null };
  }

  async function getMatter(k, p) {
    const s = st(k);
    if (s.inFlight.size) await Promise.all([...s.inFlight]);
    const segs = toSegs(obj(p).path || p);
    const slot = s.ix.findSlot(segs);
    if (slot !== undefined) return materializeMatter(k, s, slot);
    const parsed = parsePath(keyOf(segs));
    if (!parsed || parsed.type !== "matter") return null;
    const claims = await k.ledger.at(segs).catch(() => []);
    let best = null;
    for (const c of claims) if (c.hash && (!best || c.ts > best.ts)) best = c;
    if (!best) return null;
    await ingestClaim(k, keyOf(segs), best.pub, best);
    const slot2 = s.ix.findSlot(segs);
    return slot2 !== undefined ? materializeMatter(k, s, slot2) : null;
  }

  /** Unified answer reader for asking programs: merges single + verified realm-scoped bulk batches. */
  async function answers(k, p) {
    const s = st(k);
    if (s.inFlight.size) await Promise.all([...s.inFlight]);
    const o = obj(p);
    const after = Number(o.after) || 0;
    const out = [];
    const decorate = async (rows) => {
      const hasMine = !!(k._svc && k._svc.has("mine"));
      for (const r of rows) {
        const check = r._hasKey;
        delete r._hasKey;
        if (!check || !hasMine) continue;
        const a = await k.call("mine.attribution", { path: r.path, pub: r.pub }).catch(() => null);
        if (a && a.ok && a.kind === "thing") { r.for = a.for; r.by = a.by; if (a.label) r.label = a.label; }
      }
      return rows;
    };
    if (o.path) {
      const segs = toSegs(o.path);
      const m = s.answersByMatter.get(keyOf(segs));
      if (m) {
        for (const row of m.values()) {
          if (row.ts > after) out.push(Object.assign({}, row));
        }
      }
      out.sort((a, b) => a.ts - b.ts);
      return decorate(out);
    }
    const at = o.at ? toSegs(o.at) : [];
    const atKey = keyOf(at);
    const pre = atKey ? atKey + "\n" : "";
    for (const [mk, m] of s.answersByMatter.entries()) {
      if (atKey && mk !== atKey && !mk.startsWith(pre)) continue;
      for (const row of m.values()) {
        if (row.ts > after) out.push(Object.assign({}, row));
      }
    }
    out.sort((a, b) => a.ts - b.ts);
    return decorate(out);
  }

  async function answer(k, p) {
    const s = st(k);
    const o = obj(p);
    const actId = str(o.act, 48);
    if (!actId) throw new Error("answer requires act");
    const note = str(o.note || "", 500);
    const onProgress = typeof o.onProgress === "function" ? o.onProgress : null;
    const ts = Date.now();
    const batch = "b-" + ts + "-" + Math.random().toString(36).slice(2, 7);

    let targetSlots = [];
    let pileObj = null;
    if (o.pile) {
      const { base, ref } = splitPileKey(s, o.pile);
      const pid = s.ix.pileToId.get(base);
      if (pid === undefined) throw new Error("pile not found");
      const allowed = ref ? await allowedSetForRef(k, ref, "open") : null;
      pileObj = s.ix.piles[pid];
      for (let i = 0; i < pileObj.slotsLen; i++) {
        const sl = pileObj.slots[i];
        if (s.ix._get(sl, "state") === ST_OPEN && (!allowed || allowed.has(sl))) targetSlots.push(sl);
      }
    } else if (Array.isArray(o.piles) && o.piles.length) {
      for (const pk of o.piles) {
        const { base, ref } = splitPileKey(s, pk);
        const pid = s.ix.pileToId.get(base);
        if (pid === undefined) continue;
        const allowed = ref ? await allowedSetForRef(k, ref, "open") : null;
        const pl = s.ix.piles[pid];
        for (let i = 0; i < pl.slotsLen; i++) {
          const sl = pl.slots[i];
          if (s.ix._get(sl, "state") === ST_OPEN && (!allowed || allowed.has(sl))) targetSlots.push(sl);
        }
      }
    } else if (Array.isArray(o.paths) && o.paths.length) {
      for (const rawP of o.paths) {
        const segs = toSegs(rawP);
        let slot = s.ix.findSlot(segs);
        if (slot === undefined) {
          await getMatter(k, { path: segs });
          slot = s.ix.findSlot(segs);
        }
        if (slot === undefined) throw new Error("matter not found: /" + segs.join("/"));
        targetSlots.push(slot);
      }
    } else {
      throw new Error("answer requires pile, piles, or paths");
    }
    if (!targetSlots.length) return { batch, n: 0, sigs: 0, bytes: 0 };

    const repSlot = targetSlots[0];
    const repBody = await resolveBody(k, s, repSlot);
    const acts = Array.isArray(repBody.acts) ? repBody.acts : [];
    const actDef = acts.find((a) => a.id === actId);
    if (!actDef) throw new Error("unknown act for this matter: " + actId);
    const cleanArgs = validateArgs(actDef, o.args);

    if (targetSlots.length <= BATCH_DIRECT_MAX && !pileObj && !(Array.isArray(o.piles))) {
      for (const sl of targetSlots) {
        const b = await resolveBody(k, s, sl);
        if (!(Array.isArray(b.acts) && b.acts.some((a) => a.id === actId))) {
          throw new Error("act not valid on all selected matters: " + actId);
        }
      }
    }

    if (actDef.does) {
      const onTbl = LT.Round && LT.Round.onTable ? await LT.Round.onTable(k, s.ix.slotPath(repSlot)) : false;
      if (!onTbl) {
        const repMat = await materializeMatter(k, s, repSlot);
        await execDoes(k, actDef.does, repMat);
      }
    }

    const total = targetSlots.length;
    const prevStates = new Uint8Array(total);
    const writtenPaths = [];
    const publishedScopes = [];
    const ansDoc = { act: actId, args: cleanArgs, note, ts, batch };
    let sigs = 0;
    let bytes = 0;

    if (total <= BATCH_DIRECT_MAX) {
      for (let i = 0; i < total; i++) {
        const sl = targetSlots[i];
        prevStates[i] = s.ix._get(sl, "state");
        const mPath = s.ix.slotPath(sl);
        const srcName = s.ix._get(sl, "source");
        if (srcName && s.sources.has(srcName) && typeof s.sources.get(srcName).answer === "function") {
          await s.sources.get(srcName).answer(k, s.ix._get(sl, "id"), ansDoc).catch(() => {});
        } else {
          await k.db.writeJSON([...mPath, ANS, k.id.pubHex], ansDoc);
          sigs++;
          bytes += JSON.stringify(ansDoc).length;
          writtenPaths.push(mPath);
        }
        recordAnswer(s, mPath, k.id.pubHex, ansDoc);
        if (LT.Round && typeof LT.Round.onAnswer === "function") {
          await LT.Round.onAnswer(k, mPath, ansDoc).catch(() => {});
        }
        s.ix.mineAns.set(sl, ansDoc);
        s.ix.setState(sl, ST_MINE);
      }
    } else {
      // Group answered matters by asking app/realm scope so each realm learns ONLY its own ids!
      const byScope = new Map(); // scopeKey -> { scope, rels: [] }
      for (let i = 0; i < total; i += BATCH_SLICE) {
        const end = Math.min(total, i + BATCH_SLICE);
        for (let j = i; j < end; j++) {
          const sl = targetSlots[j];
          prevStates[j] = s.ix._get(sl, "state");
          const full = s.ix.slotPath(sl);
          const atSegs = full.slice(0, -2);
          const sc = scopeOf(atSegs);
          const sk = keyOf(sc);
          let entry = byScope.get(sk);
          if (!entry) { entry = { scope: sc, rels: [] }; byScope.set(sk, entry); }
          const rel = full.slice(sc.length).join("/");
          entry.rels.push(rel);
          s.ix.mineAns.set(sl, ansDoc);
          s.ix.setState(sl, ST_MINE);
        }
        if (onProgress) onProgress({ batch, done: end, total });
        scheduleEmit(k, { t: "batch", at: pileObj ? pileObj.at : [], n: end - i });
        if (end < total) await new Promise((r) => setTimeout(r, 0));
      }

      // Publish one signed Merkle-committed batch claim per scope + chunked id lists beside it.
      for (const { scope, rels } of byScope.values()) {
        rels.sort();
        const batchPath = [...scope, ANS, k.id.pubHex, batch];
        publishedScopes.push({ scope, batchPath });
        if (rels.length <= BATCH_INLINE_MAX) {
          const leaf = await chunkLeafHash(rels);
          const root = await merkleRoot([leaf]);
          const body = { v: BATCH_V, batch, scope, act: actId, args: cleanArgs, note, ts, n: rels.length, merkle: root, items: rels, chunks: [] };
          bytes += JSON.stringify(body).length;
          await k.db.writeJSON(batchPath, body);
          sigs++;
        } else {
          const chunkHashes = [];
          const chunkBodies = [];
          for (let ci = 0, off = 0; off < rels.length; ci++, off += CHUNK_IDS) {
            const slice = rels.slice(off, off + CHUNK_IDS);
            const lh = await chunkLeafHash(slice);
            chunkHashes.push(lh);
            chunkBodies.push({ ci, body: { v: CHUNK_V, batch, i: ci, items: slice } });
          }
          const root = await merkleRoot(chunkHashes);
          for (const { ci, body } of chunkBodies) {
            bytes += JSON.stringify(body).length;
            await k.db.writeJSON([...batchPath, "c", String(ci)], body);
            sigs++;
          }
          const batchBody = { v: BATCH_V, batch, scope, act: actId, args: cleanArgs, note, ts, n: rels.length, merkle: root, chunks: chunkHashes };
          bytes += JSON.stringify(batchBody).length;
          await k.db.writeJSON(batchPath, batchBody);
          sigs++;
        }
      }
    }

    const repAt = pileObj ? pileObj.at.slice() : s.ix.piles[s.ix._get(repSlot, "pile")].at.slice();
    const undoRec = {
      batch,
      slots: Uint32Array.from(targetSlots),
      prevStates,
      paths: writtenPaths,
      scopes: publishedScopes,
      at: repAt,
      act: actId,
      args: cleanArgs,
      note,
      ts,
      n: total,
      bulk: total > BATCH_DIRECT_MAX,
    };
    s.batches.set(batch, undoRec);
    const repKind = s.ix.idToKind[s.ix._get(repSlot, "kind")];
    s.log.unshift({ batch, app: appOf(repAt), text: repBody.text || s.ix.kindLabelOf(repKind), act: actDef.label || s.ix.actLabelOf(repKind, actId), actId, args: cleanArgs, note, n: total, ts, at: repAt });
    if (s.log.length > 500) s.log.length = 500;
    scheduleEmit(k, { t: "out", at: repAt, n: total });
    return { batch, n: total, sigs, bytes };
  }

  async function undo(k, p) {
    const s = st(k);
    const batch = str(obj(p).batch || p, 80);
    const rec = s.batches.get(batch);
    if (!rec) throw new Error("unknown batch: " + batch);
    const total = rec.slots.length;
    if (rec.bulk) {
      const wTs = Math.max(Date.now(), rec.ts + 1);
      for (const { scope, batchPath } of rec.scopes || []) {
        await k.db.writeJSON([...batchPath, "w"], { v: WITHDRAW_V, batch, scope, ts: wTs });
      }
      for (let i = 0; i < total; i += BATCH_SLICE) {
        const end = Math.min(total, i + BATCH_SLICE);
        for (let j = i; j < end; j++) {
          const sl = rec.slots[j];
          s.ix.mineAns.delete(sl);
          s.ix.setState(sl, rec.prevStates[j]);
        }
        if (end < total) await new Promise((r) => setTimeout(r, 0));
      }
    } else {
      for (let i = 0; i < total; i++) {
        const sl = rec.slots[i];
        s.ix.mineAns.delete(sl);
        s.ix.setState(sl, rec.prevStates[i]);
      }
      for (const mPath of rec.paths) {
        await k.db.remove([...mPath, ANS, k.id.pubHex]).catch(() => {});
      }
    }
    s.batches.delete(batch);
    const logItem = s.log.find((x) => x.batch === batch);
    if (logItem) logItem.undone = true;
    scheduleEmit(k, { t: "out", at: rec.at, n: total });
    return { batch, n: total };
  }

  async function passMatters(k, p) {
    const s = st(k);
    const o = obj(p);
    const to = str(o.to, 80);
    if (!to) throw new Error("pass requires to");
    const hops = Math.floor(Number(o._hops) || 0);
    if (hops > MAX_PASS_HOPS) throw new Error("pass hop limit reached");
    if (lc(to) === k.id.pubHex) throw new Error("cannot pass to self");

    const paths = [];
    if (o.pile) {
      const { base, ref } = splitPileKey(s, o.pile);
      const pid = s.ix.pileToId.get(base);
      if (pid === undefined) throw new Error("pile not found");
      const allowed = ref ? await allowedSetForRef(k, ref, "open") : null;
      const pile = s.ix.piles[pid];
      for (let i = 0; i < pile.slotsLen && paths.length < 500; i++) {
        const sl = pile.slots[i];
        if (s.ix._get(sl, "state") === ST_OPEN && (!allowed || allowed.has(sl))) paths.push(s.ix.slotPath(sl));
      }
    } else if (Array.isArray(o.paths)) {
      for (const x of o.paths) paths.push(toSegs(x));
    }
    if (!paths.length) return { batch: "", n: 0, to };

    const ts = Date.now();
    const batch = "pass-" + ts + "-" + Math.random().toString(36).slice(2, 6);
    const note = str(o.note || "", 300);
    for (const mPath of paths) {
      const doc = { act: "pass", to, note, hops: hops + 1, ts, batch };
      await k.db.writeJSON([...mPath, ANS, k.id.pubHex], doc);
      recordAnswer(s, mPath, k.id.pubHex, doc);
      const slot = s.ix.pathToSlot.get(keyOf(mPath));
      if (slot !== undefined) {
        s.ix.mineAns.set(slot, doc);
        s.ix.setState(slot, ST_MINE);
      }
    }
    scheduleEmit(k, { t: "out", at: paths[0].slice(0, -2), n: paths.length });
    return { batch, n: paths.length, to };
  }

  async function raise(k, a, b) {
    let rawBody, opts;
    if (b && typeof b === "object") { rawBody = a; opts = b; }
    else { const o = obj(a); rawBody = o.body && typeof o.body === "object" ? o.body : o; opts = o; }
    const at = toSegs(opts.at);
    if (!at.length) throw new Error("raise requires non-empty path at");
    // Where a program may speak is asked once, by the gate; a second answer here would undo the person's own yes.
    const body = normBody(rawBody);
    const id = String(window.LT.U.tick()).padStart(14, "0") + "-" + k.id.pubHex.slice(0, 12) + "-" + Math.random().toString(36).slice(2, 6).padEnd(4, "0");
    const path = [...at, ASK, id];
    const claim = await k.db.writeJSON(path, body);
    st(k).ix.add({
      at, id, kind: body.kind, actSig: actSigOf(body.acts), group: body.group || "",
      fromPub: k.id.pubHex, ts: (claim && claim.ts) || Date.now(), due: body.due || 0, weight: body.weight || 0,
      state: ST_OPEN, body,
    });
    return { id, path, at };
  }

  async function log(k, p) {
    const s = st(k);
    const o = obj(p);
    const refStr = o.ref != null ? String(o.ref) : "";
    const Layer = L() && L().Layer;
    const allowed = refStr.includes("~") && Layer && typeof Layer.slots === "function"
      ? await allowedSetForRef(k, refStr, null) : null;
    const at = o.at ? toSegs(o.at) : (refStr && !allowed ? (Layer ? Layer.parse(refStr).path : toSegs(refStr)) : []);
    const limit = Math.max(1, Math.min(100, Math.floor(Number(o.limit) || 30)));
    const off = Math.max(0, Math.floor(Number(o.after) || 0));
    const filtered = s.log.filter((x) => {
      if (x.undone) return false;
      if (allowed) {
        const rec = s.batches.get(x.batch);
        if (rec && rec.slots) {
          let hit = false;
          for (let i = 0; i < rec.slots.length; i++) if (allowed.has(rec.slots[i])) { hit = true; break; }
          if (!hit) return false;
        } else if (x.slot != null) {
          if (!allowed.has(x.slot)) return false;
        } else return false;
      } else if (at.length && !checkPathUnder(x.at || [], at)) return false;
      if (o.auto === true && !x.way) return false;
      if (o.auto === false && x.way) return false;
      return true;
    });
    return { items: filtered.slice(off, off + limit), total: filtered.length, next: off + limit < filtered.length ? String(off + limit) : null };
  }

  /** Resolve a way's `from` filter ONCE into a fast O(1) pubId predicate (zero awaits per slot). */
  async function resolveFromFilter(k, s, from) {
    const f = obj(from);
    if (f.pub) {
      const id = s.ix.pubToId.get(lc(f.pub));
      return { any: false, empty: id === undefined, pubId: id, set: null };
    }
    if (f.tag) {
      const dir = await k.trust.directory().catch(() => ({ people: [] }));
      const set = new Set();
      for (const p of dir.people || []) {
        if (!(p.tags || []).includes(f.tag)) continue;
        const id = s.ix.pubToId.get(lc(p.pub));
        if (id !== undefined) set.add(id);
      }
      return { any: false, empty: set.size === 0, pubId: -1, set };
    }
    if (f.role) {
      const roles = k._svc && k._svc.has("key") ? await k.call("key.roles").catch(() => ({})) : {};
      const set = new Set();
      for (const [pub, list] of Object.entries(roles || {})) {
        if (!Array.isArray(list) || !list.includes(f.role)) continue;
        const id = s.ix.pubToId.get(lc(pub));
        if (id !== undefined) set.add(id);
      }
      return { any: false, empty: set.size === 0, pubId: -1, set };
    }
    return { any: true, empty: false, pubId: -1, set: null };
  }

  function pileMatchesFrom(pile, ff) {
    if (ff.any) return true;
    if (ff.empty) return false;
    if (ff.pubId >= 0) return pile.whoSet.has(ff.pubId);
    for (const id of ff.set) if (pile.whoSet.has(id)) return true;
    return false;
  }
  function slotMatchesFrom(s, slot, ff) {
    if (ff.any) return true;
    const fid = s.ix._get(slot, "from");
    return ff.pubId >= 0 ? fid === ff.pubId : ff.set.has(fid);
  }

  /** Collect ALL piles (across all states) matching `(at, kind, from)` via narrowest index. */
  function collectWayPiles(s, atSegs, kindFilter, ff) {
    if (ff.empty) return [];
    const atKey = keyOf(atSegs);
    const prefix = atKey ? atKey + "\n" : "";
    const out = [];
    const pushIf = (p) => {
      if (!p || p.slotsLen <= 0) return;
      if (atKey && p.realmKey !== atKey && !p.realmKey.startsWith(prefix)) return;
      if (!pileMatchesFrom(p, ff)) return;
      out.push(p);
    };

    if (kindFilter && kindFilter !== "*") {
      if (kindFilter.endsWith(".*")) {
        const pre = kindFilter.slice(0, -1);
        for (const [kStr, kId] of s.ix.kindToId.entries()) {
          if (!kStr.startsWith(pre)) continue;
          const set = s.ix.pilesByKind.get(kId);
          if (set) for (const pid of set) pushIf(s.ix.piles[pid]);
        }
      } else {
        const kId = s.ix.kindToId.get(kindFilter);
        const set = kId !== undefined ? s.ix.pilesByKind.get(kId) : null;
        if (set) for (const pid of set) pushIf(s.ix.piles[pid]);
      }
      return out;
    }
    if (!ff.any && ff.pubId >= 0) {
      const set = s.ix.pilesByFrom.get(ff.pubId);
      if (set) for (const pid of set) pushIf(s.ix.piles[pid]);
      return out;
    }
    if (atSegs.length > 0) {
      const rootNode = s.ix.nodes.get(atKey);
      if (!rootNode) return [];
      const stack = [rootNode];
      while (stack.length) {
        const n = stack.pop();
        for (const pid of n.directPiles) pushIf(s.ix.piles[pid]);
        for (const ck of n.children) {
          const cn = s.ix.nodes.get(ck);
          if (cn) stack.push(cn);
        }
      }
      return out;
    }
    for (let i = 0; i < s.ix.piles.length; i++) pushIf(s.ix.piles[i]);
    return out;
  }

  /**
   * Shared, exact way evaluator used by BOTH `way({ try })` and `way({ save })` so previewed `now`
   * matches saved `applied` identically. Narrows by pile/kind/realm first; loads bodies in slices
   * only when `when` conditions exist (never silent-missing LRU-evicted bodies).
   */
  async function evaluateWay(k, s, wayDoc, opts = {}) {
    const budget = opts.budget != null ? opts.budget : 2000;
    const collectSlots = !!opts.collectSlots;
    const wantSample = opts.wantSample !== false;
    const m = wayDoc.match || {};
    const th = wayDoc.then || {};
    const wantAct = th.act ? String(th.act) : "";
    const hasWhen = Array.isArray(m.when) && m.when.length > 0;
    const nowTs = Date.now();
    const expired = !!(wayDoc.until && nowTs > wayDoc.until);
    const selfLoop = !!(th.to && lc(th.to) === k.id.pubHex);

    let remCap = Infinity;
    if (wayDoc.cap) {
      remCap = Math.max(0, wayDoc.cap.n - (await wayCapUsed(k, s, wayDoc.id, wayDoc.cap.per, nowTs)));
    }

    const ff = await resolveFromFilter(k, s, m.from);
    if (ff.empty) {
      return { exact: true, read: 0, past: { n: 0, same: 0 }, now: { n: 0, sample: [], slots: [] } };
    }
    const piles = collectWayPiles(s, m.at || [], String(m.kind || "*"), ff);

    const pileOpenEligible = (pile) => {
      if (expired || selfLoop || remCap <= 0) return false;
      const kind = s.ix.idToKind[pile.kindId];
      if (kind === "eus.digest") return false;
      if (!wantAct) return true;
      const acts = (s.ix.idToAct[pile.actId] || "").split(",");
      if (!acts.includes(wantAct)) return false;
      if (s.ix.kindActDoes.has(kind + "\0" + wantAct)) return false;
      return true;
    };

    // Fast path: NO `when` conditions -> O(piles) for `from.any`, zero body reads, < 5ms at 1M!
    if (!hasWhen) {
      let pastN = 0, pastSame = 0, nowN = 0;
      const nowSlots = [];
      const sampleSlots = [];
      for (let pi = 0; pi < piles.length; pi++) {
        const pile = piles[pi];
        const openOk = pileOpenEligible(pile) && pile.byState[ST_OPEN] > 0;
        const hasPast = (pile.byState[ST_MINE] + pile.byState[ST_DONE] + pile.byState[ST_AUTO]) > 0;
        if (ff.any && !collectSlots && !hasPast) {
          if (openOk) {
            nowN += pile.byState[ST_OPEN];
            if (wantSample && sampleSlots.length < 3) {
              for (let i = pile.slotsLen - 1; i >= 0 && sampleSlots.length < 3; i--) {
                const sl = pile.slots[i];
                if (s.ix._get(sl, "state") === ST_OPEN) sampleSlots.push(sl);
              }
            }
          }
          continue;
        }
        // Check open slots
        if (openOk) {
          if (ff.any && !collectSlots) {
            nowN += pile.byState[ST_OPEN];
            if (wantSample && sampleSlots.length < 3) {
              for (let i = pile.slotsLen - 1; i >= 0 && sampleSlots.length < 3; i--) {
                const sl = pile.slots[i];
                if (s.ix._get(sl, "state") === ST_OPEN) sampleSlots.push(sl);
              }
            }
          } else {
            for (let i = 0; i < pile.slotsLen; i++) {
              const sl = pile.slots[i];
              if (s.ix._get(sl, "state") !== ST_OPEN || !slotMatchesFrom(s, sl, ff)) continue;
              nowN++;
              if (collectSlots && nowSlots.length < remCap) nowSlots.push(sl);
              if (wantSample && sampleSlots.length < 3) sampleSlots.push(sl);
            }
          }
        }
        // Check past answered slots
        if (hasPast) {
          for (let i = 0; i < pile.slotsLen; i++) {
            const sl = pile.slots[i];
            const stIdx = s.ix._get(sl, "state");
            if (stIdx !== ST_MINE && stIdx !== ST_DONE && stIdx !== ST_AUTO) continue;
            if (!slotMatchesFrom(s, sl, ff)) continue;
            const ans = s.ix.mineAns.get(sl);
            if (!ans || !ans.act) continue;
            pastN++;
            if (wantAct && ans.act === wantAct) pastSame++;
          }
        }
      }
      if (nowN > remCap) nowN = remCap;
      if (sampleSlots.length > nowN) sampleSlots.length = nowN;
      const sample = wantSample ? await Promise.all(sampleSlots.map((sl) => materializeMatter(k, s, sl))) : [];
      return { exact: true, read: 0, past: { n: pastN, same: pastSame }, now: { n: nowN, sample, slots: nowSlots } };
    }

    // Condition path (`when.length > 0`): narrow to candidate slots first, then read bodies in slices!
    const openCand = [];
    const pastCand = [];
    for (let pi = 0; pi < piles.length; pi++) {
      const pile = piles[pi];
      const openOk = pileOpenEligible(pile) && pile.byState[ST_OPEN] > 0;
      const hasPast = (pile.byState[ST_MINE] + pile.byState[ST_DONE] + pile.byState[ST_AUTO]) > 0;
      if (!openOk && !hasPast) continue;
      for (let i = 0; i < pile.slotsLen; i++) {
        const sl = pile.slots[i];
        const stIdx = s.ix._get(sl, "state");
        if (!slotMatchesFrom(s, sl, ff)) continue;
        if (stIdx === ST_OPEN && openOk) openCand.push(sl);
        else if ((stIdx === ST_MINE || stIdx === ST_DONE || stIdx === ST_AUTO) && s.ix.mineAns.has(sl)) pastCand.push(sl);
      }
    }

    const totalCand = openCand.length + pastCand.length;
    const readOne = async (sl) => {
      const path = s.ix.slotPath(sl);
      const pk = keyOf(path);
      const cached = s.ix.getBody(pk);
      if (cached) return cached;
      const doc = await k.db.resolveJSON(path).catch(() => null);
      if (doc && typeof doc === "object") s.ix.putBody(pk, doc);
      return doc;
    };
    const matchesBody = async (body, checkOpenAct, sl) => {
      if (!body || !Array.isArray(body.facts)) return false;
      for (const pred of m.when) if (!String(pred[0]).startsWith("~") && !matchPredicate(body.facts, pred)) return false;
      if (checkOpenAct && wantAct) {
        const ad = (Array.isArray(body.acts) ? body.acts : []).find((a) => a.id === wantAct);
        if (!ad || ad.does) return false;
      }
      if (!senseConds(m.when).length) return true;
      const pub = s.ix.idToPub[s.ix._get(sl, "from")] || "";
      return senseHolds(k, m.when, wantAct, { path: s.ix.slotPath(sl), at: s.ix.piles[s.ix._get(sl, "pile")].at, kind: s.ix.idToKind[s.ix._get(sl, "kind")], from: { pub, tags: PUB_RE.test(pub) ? await k.trust.tagsOf(pub).catch(() => []) : [] }, facts: body.facts, acts: body.acts || [], weight: s.ix._get(sl, "weight") });
    };

    if (totalCand <= budget) {
      let read = 0, nowN = 0, pastN = 0, pastSame = 0;
      const nowSlots = [], sampleSlots = [];
      for (let i = 0; i < openCand.length; i++) {
        const sl = openCand[i];
        const body = await readOne(sl);
        read++;
        if (await matchesBody(body, true, sl)) {
          nowN++;
          if (collectSlots && nowSlots.length < remCap) nowSlots.push(sl);
          if (wantSample && sampleSlots.length < 3) sampleSlots.push(sl);
        }
        if (read % 200 === 0) await new Promise((r) => setTimeout(r, 0));
      }
      for (let i = 0; i < pastCand.length; i++) {
        const sl = pastCand[i];
        const body = await readOne(sl);
        read++;
        if (await matchesBody(body, false, sl)) {
          pastN++;
          const ans = s.ix.mineAns.get(sl);
          if (wantAct && ans && ans.act === wantAct) pastSame++;
        }
        if (read % 200 === 0) await new Promise((r) => setTimeout(r, 0));
      }
      if (nowN > remCap) nowN = remCap;
      if (sampleSlots.length > nowN) sampleSlots.length = nowN;
      const sample = wantSample ? await Promise.all(sampleSlots.map((sl) => materializeMatter(k, s, sl))) : [];
      return { exact: true, read, past: { n: pastN, same: pastSame }, now: { n: nowN, sample, slots: nowSlots } };
    }

    // Budget exceeded: strided sample across open & past -> return exact:false + fair estimate + read count!
    const openBudget = totalCand ? Math.max(openCand.length ? 1 : 0, Math.round(budget * (openCand.length / totalCand))) : 0;
    const pastBudget = Math.max(0, budget - openBudget);
    let read = 0, rOpen = 0, mOpen = 0, rPast = 0, mPast = 0, mSame = 0;
    const sampleSlots = [];
    if (openCand.length && openBudget > 0) {
      const step = openCand.length / openBudget;
      for (let idx = 0; idx < openBudget; idx++) {
        const sl = openCand[Math.min(openCand.length - 1, Math.floor(idx * step))];
        const body = await readOne(sl);
        read++; rOpen++;
        if (await matchesBody(body, true, sl)) {
          mOpen++;
          if (wantSample && sampleSlots.length < 3) sampleSlots.push(sl);
        }
        if (read % 200 === 0) await new Promise((r) => setTimeout(r, 0));
      }
    }
    if (pastCand.length && pastBudget > 0) {
      const step = pastCand.length / pastBudget;
      for (let idx = 0; idx < pastBudget; idx++) {
        const sl = pastCand[Math.min(pastCand.length - 1, Math.floor(idx * step))];
        const body = await readOne(sl);
        read++; rPast++;
        if (await matchesBody(body, false, sl)) {
          mPast++;
          const ans = s.ix.mineAns.get(sl);
          if (wantAct && ans && ans.act === wantAct) mSame++;
        }
        if (read % 200 === 0) await new Promise((r) => setTimeout(r, 0));
      }
    }
    const estNow = Math.min(remCap, rOpen ? Math.round(openCand.length * (mOpen / rOpen)) : 0);
    const estPast = rPast ? Math.round(pastCand.length * (mPast / rPast)) : 0;
    const estSame = rPast ? Math.round(pastCand.length * (mSame / rPast)) : 0;
    if (sampleSlots.length > estNow) sampleSlots.length = estNow;
    const sample = wantSample ? await Promise.all(sampleSlots.map((sl) => materializeMatter(k, s, sl))) : [];
    return { exact: false, read, past: { n: estPast, same: estSame }, now: { n: estNow, sample, slots: [] } };
  }

  /** Apply a newly saved way to its exact matching open `now` slots as ONE undoable batch. */
  async function applyWayBatch(k, s, doc, slots) {
    if (!slots.length) return { batch: null, n: 0 };
    const ts = Date.now();
    const batch = "way-" + doc.id + "-" + ts;
    const total = slots.length;
    const prevStates = new Uint8Array(total);
    const th = doc.then;
    const repSlot = slots[0];
    const repBody = await resolveBody(k, s, repSlot);
    const repAt = s.ix.piles[s.ix._get(repSlot, "pile")].at.slice();
    const writtenPaths = [];
    const publishedScopes = [];
    let bulk = false;

    if (th.act) {
      const actId = th.act;
      const acts = Array.isArray(repBody.acts) ? repBody.acts : [];
      const actDef = acts.find((a) => a.id === actId) || { id: actId, label: s.ix.actLabelOf(doc.match.kind, actId) };
      const cleanArgs = validateArgs(actDef, th.args);
      const ansDoc = { act: actId, args: cleanArgs, note: "", ts, batch, way: doc.id };

      if (total <= BATCH_DIRECT_MAX) {
        for (let i = 0; i < total; i++) {
          const sl = slots[i];
          prevStates[i] = s.ix._get(sl, "state");
          const mPath = s.ix.slotPath(sl);
          await k.db.writeJSON([...mPath, ANS, k.id.pubHex], ansDoc);
          writtenPaths.push(mPath);
          recordAnswer(s, mPath, k.id.pubHex, ansDoc);
          s.ix.mineAns.set(sl, ansDoc);
          s.ix.setState(sl, ST_AUTO);
        }
      } else {
        bulk = true;
        const byScope = new Map();
        for (let i = 0; i < total; i += BATCH_SLICE) {
          const end = Math.min(total, i + BATCH_SLICE);
          for (let j = i; j < end; j++) {
            const sl = slots[j];
            prevStates[j] = s.ix._get(sl, "state");
            const full = s.ix.slotPath(sl);
            const sc = scopeOf(full.slice(0, -2));
            const sk = keyOf(sc);
            let entry = byScope.get(sk);
            if (!entry) { entry = { scope: sc, rels: [] }; byScope.set(sk, entry); }
            entry.rels.push(full.slice(sc.length).join("/"));
            s.ix.mineAns.set(sl, ansDoc);
            s.ix.setState(sl, ST_AUTO);
          }
          if (end < total) await new Promise((r) => setTimeout(r, 0));
        }
        for (const { scope, rels } of byScope.values()) {
          rels.sort();
          const batchPath = [...scope, ANS, k.id.pubHex, batch];
          publishedScopes.push({ scope, batchPath });
          if (rels.length <= BATCH_INLINE_MAX) {
            const root = await merkleRoot([await chunkLeafHash(rels)]);
            await k.db.writeJSON(batchPath, { v: BATCH_V, batch, scope, act: actId, args: cleanArgs, note: "", ts, n: rels.length, merkle: root, items: rels, chunks: [], way: doc.id });
          } else {
            const chunkHashes = [];
            for (let ci = 0, off = 0; off < rels.length; ci++, off += CHUNK_IDS) {
              const slice = rels.slice(off, off + CHUNK_IDS);
              chunkHashes.push(await chunkLeafHash(slice));
              await k.db.writeJSON([...batchPath, "c", String(ci)], { v: CHUNK_V, batch, i: ci, items: slice });
            }
            const root = await merkleRoot(chunkHashes);
            await k.db.writeJSON(batchPath, { v: BATCH_V, batch, scope, act: actId, args: cleanArgs, note: "", ts, n: rels.length, merkle: root, chunks: chunkHashes, way: doc.id });
          }
        }
      }
      s.batches.set(batch, { batch, slots: Uint32Array.from(slots), prevStates, paths: writtenPaths, scopes: publishedScopes, at: repAt, act: actId, args: cleanArgs, note: "", way: doc.id, ts, n: total, bulk });
      s.log.unshift({ batch, app: appOf(repAt), text: repBody.text || s.ix.kindLabelOf(doc.match.kind), act: actDef.label || s.ix.actLabelOf(doc.match.kind, actId), actId, args: cleanArgs, note: "", n: total, ts, way: doc.id, at: repAt });
    } else if (th.hush || th.digest) {
      let bucket = null;
      if (th.digest) {
        bucket = s.digests.get(doc.id);
        if (!bucket) { bucket = { way: doc, items: [], lastSent: ts }; s.digests.set(doc.id, bucket); }
      }
      for (let i = 0; i < total; i++) {
        const sl = slots[i];
        prevStates[i] = s.ix._get(sl, "state");
        if (bucket) {
          const b = await resolveBody(k, s, sl);
          bucket.items.push({ path: s.ix.slotPath(sl), kind: s.ix.idToKind[s.ix._get(sl, "kind")], text: b.text || "", ts });
        }
        s.ix.setState(sl, ST_HUSH);
      }
      s.batches.set(batch, { batch, slots: Uint32Array.from(slots), prevStates, paths: [], scopes: [], at: repAt, act: th.digest ? "digest" : "hush", args: {}, note: "", way: doc.id, ts, n: total, bulk: false });
      s.log.unshift({ batch, app: appOf(repAt), text: repBody.text || s.ix.kindLabelOf(doc.match.kind), act: th.digest ? "digest" : "hush", n: total, ts, way: doc.id, at: repAt });
    } else if (th.to) {
      const mPaths = slots.map((sl) => s.ix.slotPath(sl));
      const r = await passMatters(k, { paths: mPaths, to: th.to, note: "way:" + doc.id, _hops: 1 });
      return { batch: r.batch, n: r.n };
    }

    if (doc.cap) {
      const times = new Array(total).fill(ts);
      await wayCapAdd(k, s, doc.id, doc.cap.per, times, ts);
    }
    s.wayUsed.set(doc.id, (s.wayUsed.get(doc.id) || 0) + total);
    if (s.log.length > 500) s.log.length = 500;
    scheduleEmit(k, { t: "way", at: repAt, n: total });
    return { batch, n: total };
  }

  async function way(k, p) {
    const s = st(k);
    const o = obj(p);
    if (o.save) {
      const doc = normWay(o.save);
      // Attach program-signed labels when known so UI never shows raw kind/act ids.
      const kLabel = s.ix.kindLabels.get(doc.match.kind);
      if (kLabel && !doc.text) doc.text = kLabel;
      if (doc.then && doc.then.act) {
        const aLabel = s.ix.actLabelOf(doc.match.kind, doc.then.act);
        if (aLabel && aLabel !== doc.then.act) doc.label = aLabel;
      }
      await k.db.writeJSON([...k.trust.activityHome(), "ways", doc.id], doc);
      s.ways.set(doc.id, doc);
      const ev = await evaluateWay(k, s, doc, { budget: Infinity, collectSlots: true, wantSample: false });
      const applied = await applyWayBatch(k, s, doc, ev.now.slots);
      scheduleEmit(k, { t: "way", at: doc.match.at, n: Math.max(1, applied.n) });
      return Object.assign({}, doc, { applied: applied.n, batch: applied.batch });
    }
    if (o.drop) {
      const id = str(o.drop, 64);
      if (!ID_RE.test(id)) throw new Error("invalid way id");
      await k.db.remove([...k.trust.activityHome(), "ways", id]).catch(() => {});
      s.ways.delete(id);
      s.wayCaps.delete(id);
      await k.db.remove([...wayCapDir(k, id), wayDevId(k)]).catch(() => {});
      s.digests.delete(id);
      scheduleEmit(k, { t: "way", at: [], n: 1 });
      return { dropped: id };
    }
    if (o.flush) {
      return { sent: await flushDigests(k, o.now) };
    }
    if (o.try) {
      const tryObj = obj(o.try);
      const probe = tryObj.match && typeof tryObj.match === "object"
        ? normWay(Object.assign({ id: "probe", then: { hush: true } }, tryObj))
        : normWay({ id: "probe", match: tryObj, then: { hush: true } });
      const res = await evaluateWay(k, s, probe, { budget: o.budget != null ? Number(o.budget) : 2000, collectSlots: false, wantSample: true });
      return {
        exact: res.exact,
        read: res.read,
        past: res.past,
        now: { n: res.now.n, sample: res.now.sample },
      };
    }
    const items = [...s.ways.values()]
      .sort((a, b) => (waySpecificity(b.match) - waySpecificity(a.match)) || (a.id < b.id ? -1 : 1))
      .map((w) => {
        const text = w.text || s.ix.kindLabelOf(w.match.kind);
        const label = w.label
          || (w.then && w.then.act ? s.ix.actLabelOf(w.match.kind, w.then.act) : "")
          || (w.then && w.then.digest ? (w.then.digest === "day" ? "Daily digest" : "Weekly digest") : "")
          || (w.then && w.then.hush ? "Quiet" : "")
          || (w.then && w.then.to ? "Hand over" : "");
        return Object.assign({}, w, {
          app: appOf(w.match.at || []),
          text,
          label,
          used: s.wayUsed.get(w.id) || 0,
        });
      });
    return { items };
  }

  function mount(k) {
    const s = st(k);
    if (k.db && k.db.watch) {
      k.db.watch("", (path, pub, rec) => {
        if (!path) return;
        const ps = String(path);
        // A way kept or stopped on one of my devices holds on all of them at once.
        const wp = [...k.trust.activityHome(), "ways"].join("\n") + "\n";
        if (ps.startsWith(wp) && lc(pub) === k.id.pubHex) {
          const id = ps.slice(wp.length);
          if (ID_RE.test(id)) Promise.resolve(rec && rec.hash ? k.blobs.getJSON(rec.hash) : null).then((doc) => {
            if (doc && doc.match && doc.then) s.ways.set(id, doc); else if (!rec || !rec.hash) s.ways.delete(id);
            scheduleEmit(k, { t: "way", at: [], n: 1 });
          }).catch(() => {});
          return;
        }
        if (!ps.includes("\n" + ASK + "\n") && !ps.includes("\n" + ANS + "\n")) return;
        const p = ingestClaim(k, ps, pub, rec).catch(() => {});
        s.inFlight.add(p);
        p.finally(() => s.inFlight.delete(p));
      });
    }
    if (k.on) k.on("identity", () => {
      if (s.dueT) clearInterval(s.dueT);
      S.delete(k);
    });
    s.dueT = unref(setInterval(() => {
      const flipped = s.ix.advanceDue(Date.now());
      if (flipped) scheduleEmit(k, { t: "in", at: [], n: flipped });
      flushDigests(k).catch(() => {});
    }, DUE_TICK_MS));
    s.ready = loadAll(k).then(() => registerDefaultSources(k)).catch((e) => console.warn("matter load", e && e.message || e));
    const ready = (fn) => async (...a) => { await st(k).ready; return fn(k, ...a); };
    k.svc("matter", {
      view: ready(view),
      sides: ready(sides),
      list: ready(listPile),
      get: ready(getMatter),
      answers: ready(answers),
      answer: ready(answer),
      undo: ready(undo),
      pass: ready(passMatters),
      raise: ready(raise),
      log: ready(log),
      way: ready(way),
      source: (name, adapter) => registerSource(k, name, adapter),
    }, {
      _hint: "universal matters: asks at <path>/.ask/<id>, verifiable single or realm-scoped Merkle bulk answers via matter.answers({at|path, after}) and event 'matter.answer'",
      sides: { hint: "how what waits divides: mine, each circle's places, each program's {state?} -> [{id, tag|app, n, late}]", sig: "<json>", readOnly: true },
      view: { hint: "rollup view {at, side?, q?, kind?, from?, state?, sort?, limit?, after?}", sig: "<json>", readOnly: true },
      list: { hint: "items inside one pile {pile, after?, limit?}", sig: "<json>", readOnly: true },
      get: { hint: "one matter {path}", sig: "<json>", readOnly: true },
      answers: { hint: "verified single + bulk answers {at|path, after?} -> [{path,pub,act,args,ts}] (listen to event 'matter.answer')", sig: "<json>", readOnly: true },
      answer: { hint: "sign single or realm-scoped Merkle bulk answer {pile|piles|paths, act, args?, note?}", sig: "<json>" },
      undo: { hint: "revert answer batch and publish signed withdrawal {batch}", sig: "<json>" },
      pass: { hint: "pass/delegate matters {pile|paths, to, note?}", sig: "<json>" },
      raise: { hint: "raise a matter (body, {at})", sig: "<json>" },
      log: { hint: "history of answers and batches {at?, auto?, after?}", sig: "<json>", readOnly: true },
      way: { hint: "standing answers {list|save|drop|try|flush}", sig: "<json>" },
      source: { hint: "register a data-ish source adapter (name, {list, watch, answer})", sig: "<name>" },
    });
    return s.ready;
  }

  window.LT = Object.assign(window.LT || {}, {
    Matter: {
      mount,
      source: registerSource,
      _state: st,
      _normBody: normBody,
      _Index: Index,
      _merkleRoot: merkleRoot,
      _chunkLeafHash: chunkLeafHash,
      execDoes, confirmDoes, hearing,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/matter.js", __lt_core_matter);
})();
