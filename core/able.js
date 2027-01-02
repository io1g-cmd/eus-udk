// core/able.js — what can be done with this. Given any path, of any program, at any depth, it answers what the thing is,
// what may be done with it, what each of those needs, and what I would most likely choose. Nobody has to declare anything:
// it is inferred on this device from what this device has seen, and it is never sent anywhere.
//   done    every call that changed something: which op, the shape of what it was given, on what kind of path
//   data    bodies of the same shape nearby (siblings, children): which fields, which kinds, which values
//   signed  the versions people signed at the path
//   heard   events that happened, for a promise that acts each time
// A screen, an agent or a program asks able.at and only has to let somebody choose. What is chosen is a `does` of a matter
// (core/matter.js): put it to a round table, or sign it alone.
(function __lt_core_able() {
  const PUB = /^[0-9a-f]{64}$/i, OP = /^[A-Za-z][\w-]{0,47}\.[A-Za-z]\w{0,47}$/, HALF = 14 * 864e5, OPS = 300, KEYS = 16, VALS = 12, EVS = 100, READ = 20;
  const QUIET = new Set(["able", "shell", "trend", "like", "sense", "net", "lang", "parts", "place", "notify", "gate", "local", "log", "activity", "mi", "cli", "ops"]);
  const LOOK = /^(get|list|read|info|status|stats|find|search|near|of|top|query|is|has|can|many|view|open|show|scan|standing|places|feed|match)/i;
  const SECRET = /pin$|^pin|pass|secret|seed|priv|token|mnemonic|answer|^q[123]$|cvv|card/i;
  const EV_OFF = new Set(["svc", "config", "identity", "peer", "port", "able", "kb", "geo.pos", "net"]);
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}), segsOf = (p) => (Array.isArray(p) ? p : String(p == null ? "" : p).split(/[\n/]/)).map(String).filter(Boolean);
  const isPath = (v) => (Array.isArray(v) && v.length > 1 && v.every((x) => typeof x === "string" && x && !x.includes("/"))) || (typeof v === "string" && /^\/?[\w@.~-]+([\/\n][^\s\/\n]+)+$/.test(v) && !/^https?:/.test(v));
  const canon = (v) => { try { return JSON.stringify(v); } catch { return ""; } };
  /** The kind of a path: names of people, times and numbers fall away, so what is learned on one holds for its like. */
  const kindSeg = (s) => (PUB.test(s) ? "*pub" : /@/.test(s) ? "*tid" : /^\d{14}-/.test(s) || /^[0-9a-f]{16,}$/i.test(s) || /^r\d_\d+_\d+$/.test(s) ? "*id" : /\d/.test(s) ? s.replace(/\d+/g, "#") : s);
  const patternOf = (p) => segsOf(p).map(kindSeg);
  function alike(a, b) {
    const n = Math.max(a.length, b.length); if (!n) return 0; let i = 0, j = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++; while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    return Math.min(1, (i + j) / n);
  }
  function typeOf(v, key) {
    if (typeof v === "boolean") return "bool"; if (typeof v === "number") return v > 1e12 && v < 1e13 ? "time" : "num";
    if (typeof v === "string") return PUB.test(v) ? (/hash|meta|sha/i.test(key || "") ? "hash" : "person") : isPath(v) ? "path" : /^\d{4}-\d\d-\d\dT/.test(v) ? "time" : "text";
    if (isPath(v)) return "path"; const o = obj(v); return o.lat != null && o.lng != null ? "place" : Array.isArray(v) ? "list" : "object";
  }
  const S = new WeakMap();
  function st(k) { let s = S.get(k); if (!s) { s = { ops: new Map(), evs: new Map(), t: 0, ready: null }; S.set(k, s); } return s; }
  const fade = (x, now) => x.s * 0.5 ** (Math.max(0, now - x.t) / HALF);
  const bump = (m, key, by, now, max, extra) => { const x = m.get(key) || { s: 0, t: now }; x.s = fade(x, now) + by; x.t = now; if (extra) Object.assign(x, extra); m.set(key, x); if (m.size > max) { let lo = null, v = Infinity; for (const [q, y] of m) { const f = q === key ? Infinity : fade(y, now); if (f < v) { v = f; lo = q; } } m.delete(lo); } return x; };

  const pack = (s) => ({ v: 1, ops: [...s.ops].map(([op, o]) => [op, o.s, o.t, [...o.by].map(([q, f]) => [q, f.type, [...f.vals].map(([c, x]) => [c, +x.s.toFixed(3), x.t])]), [...o.at].map(([q, x]) => [q, +x.s.toFixed(3), x.t])]), evs: [...s.evs].map(([e, x]) => [e, +x.s.toFixed(3), x.t, x.keys]) });
  async function load(k) {
    const s = st(k), d = k.local ? await k.local.get(["able"]).catch(() => null) : null; if (!d || d.v !== 1) return;
    for (const [op, x, t, by, at] of d.ops || []) if (!s.ops.has(op)) s.ops.set(op, { s: x, t, by: new Map((by || []).map(([q, type, vals]) => [q, { type, vals: new Map((vals || []).map(([c, a, b]) => [c, { s: a, t: b }])) }])), at: new Map((at || []).map(([q, a, b]) => [q, { s: a, t: b }])) });
    for (const [e, x, t, keys] of d.evs || []) if (!s.evs.has(e)) s.evs.set(e, { s: x, t, keys });
  }
  function save(k) { const s = st(k); if (s.t || !k.local) return; s.t = setTimeout(() => { s.t = 0; k.local.set(["able"], pack(s)).catch(() => {}); }, 2000); if (s.t && s.t.unref) s.t.unref(); }

  /** One call went by. Costs a few map writes, keeps shapes and short values, never anything that looks secret. */
  function saw(k, op, params) {
    if (!OP.test(op)) return; const [ns, m] = op.split("."); if (QUIET.has(ns) || LOOK.test(m) || (k._methodReadOnly && k._methodReadOnly(ns, m))) return;
    const s = st(k), now = Date.now(), o = s.ops.get(op) || { s: 0, t: now, by: new Map(), at: new Map() }; o.s = fade(o, now) + 1; o.t = now; s.ops.set(op, o);
    const list = params == null ? [] : Array.isArray(params) ? (params.length === 1 && params[0] && typeof params[0] === "object" && !Array.isArray(params[0]) ? Object.entries(params[0]) : params.slice(0, 6).map((v, i) => [String(i), v])) : typeof params === "object" ? Object.entries(params) : [["0", params]];
    for (const [q, v] of list.slice(0, KEYS)) {
      if (q[0] === "_" || v === undefined || v === null || typeof v === "function") continue; const type = SECRET.test(q) ? "secret" : typeOf(v, q), f = o.by.get(q) || { type, vals: new Map() }; f.type = type; o.by.set(q, f);
      if (type === "path") bump(o.at, patternOf(v).join("/"), 1, now, 24);
      if (type !== "secret") { const c = canon(v); if (c && c.length <= 160) bump(f.vals, c, 1, now, VALS); }
    }
    if (s.ops.size > OPS) { let lo = null, v = Infinity; for (const [q, x] of s.ops) { const f = q === op ? Infinity : fade(x, now); if (f < v) { v = f; lo = q; } } s.ops.delete(lo); }
    save(k);
  }
  function heard(k, ev, data) { const e = String(ev || ""); if (!e || EV_OFF.has(e) || e.startsWith("svc.")) return; const s = st(k), now = Date.now(), was = s.evs.get(e); if (was && now - was.t < 250) return; bump(s.evs, e, 1, now, EVS, { keys: Object.keys(obj(data)).filter((q) => !SECRET.test(q)).slice(0, 12) }); save(k); }

  /** Fields of bodies that are alike: what kind each is, and what it has been. */
  function fieldsOf(bodies) {
    const F = new Map(); const walk = (v, pre, d) => { for (const [q, x] of Object.entries(obj(v)).slice(0, 40)) { if (x == null || q === "v" || SECRET.test(q)) continue; const key = pre + q, t = typeOf(x, q); if (t === "object" && d < 2) { walk(x, key + ".", d + 1); continue; } const f = F.get(key) || { k: key, n: 0, types: {}, vals: new Map() }; f.n++; f.types[t] = (f.types[t] || 0) + 1; const c = canon(x); if (c.length <= 160) f.vals.set(c, (f.vals.get(c) || 0) + 1); F.set(key, f); } };
    for (const b of bodies) walk(b, "", 0);
    return [...F.values()].map((f) => { let t = Object.entries(f.types).sort((a, b) => b[1] - a[1])[0][0]; const vals = [...f.vals].sort((a, b) => b[1] - a[1]).map(([c]) => JSON.parse(c)); if (t === "text" && f.n >= 3 && vals.length <= Math.max(1, Math.min(8, f.n / 1.5))) t = "pick"; const o = { k: f.k, t, n: f.n, opts: vals.slice(0, 8) }; if (t === "num") { o.min = Math.min(...vals); o.max = Math.max(...vals); } return o; }).sort((a, b) => b.n - a.n).slice(0, 24);
  }
  const json = async (k, p) => { const b = await k.db.resolve(p).catch(() => undefined); if (!b || b.length > 65536) return null; try { const j = JSON.parse(LT.U.text(b)); return j && typeof j === "object" && !Array.isArray(j) ? j : null; } catch { return null; } };
  const kids = async (k, p) => ((await k.ledger.childrenOf(p).catch(() => [])) || []).filter((x) => x && x[0] !== ".");

  async function at(k, p) {
    const s = st(k); await s.ready; const o = typeof p === "string" || Array.isArray(p) ? { path: p } : obj(p), path = segsOf(o.path), q = String(o.q || "").trim().toLowerCase(), limit = Math.max(1, Math.min(60, Number(o.limit) || 12)), now = Date.now(), guest = !!o._guest; if (!path.length) return { path, what: null, fields: [], acts: [], next: [], events: [] };
    const pat = patternOf(path), par = path.slice(0, -1);
    // what it is: its own word, or that of the nearest thing it is in
    let what = { kind: "", name: path[path.length - 1], of: null }; for (let i = path.length; i > 0; i--) { const m = obj(await k.db.meta(path.slice(0, i)).catch(() => null)); if (!m.kind && !m.name) continue; if (i === path.length) { what.kind = m.kind || ""; what.name = m.name || what.name; } what.of = { path: path.slice(0, i), kind: m.kind || "", name: m.name || path[i - 1] }; break; }
    // the same kind of thing beside it, and what is under it
    const [sib, sub, own] = await Promise.all([par.length ? kids(k, par) : [], kids(k, path), json(k, path)]), like = sib.filter((x) => x !== path[path.length - 1] && kindSeg(x) === kindSeg(path[path.length - 1])).slice(0, READ);
    const near = (like.length ? like : sib.filter((x) => x !== path[path.length - 1]).slice(0, READ)).map((x) => [...par, x]), bodies = (await Promise.all(near.map((x) => json(k, x)))).filter(Boolean); if (own) bodies.unshift(own); const fields = own || !sub.length ? fieldsOf(bodies) : [];
    const acts = [], add = (a) => { if (!q || (a.op + " " + a.label + " " + canon(a.params)).toLowerCase().includes(q)) acts.push(a); };
    // names on every level, so a word that used to mean a neighbour now means this one
    const level = new Map(); for (let i = path.length - 1; i > 0 && i > path.length - 5; i--) for (const x of i === path.length - 1 ? sib : await kids(k, path.slice(0, i))) if (!level.has(x)) level.set(x, path[i]);
    // what has been done to its like, and what the program it belongs to can do
    const G = window.LT.Gate, seen = new Set(), os = (ns) => !!(G && G.isOsNamespace && G.isOsNamespace(ns));
    const offer = (op, x) => {
      const [ns, m] = op.split("."), api = k._svc && k._svc.get(ns); if (!api || typeof api[m] !== "function") return; seen.add(op);
      const d = obj((k._docs.get(ns) || {})[m]), owner = G && G.svcOwner ? G.svcOwner(k, ns) : null, home = owner && owner.path ? segsOf(owner.path) : null; let fit = 0;
      if (x) for (const [pt, y] of x.at) fit = Math.max(fit, alike(pat, pt.split("/")) * Math.min(1, 0.5 + fade(y, now) / 4));
      if (home && home.every((g, i) => path[i] === g)) fit = Math.max(fit, 0.9); if (!os(ns) && path.includes(ns)) fit = Math.max(fit, 0.7);
      const params = {}, takes = []; for (const [key, f] of x ? x.by : []) {
        const vs = [...f.vals].sort((a, b) => fade(b[1], now) - fade(a[1], now)).map(([c]) => { try { return JSON.parse(c); } catch { return undefined; } }).filter((v) => v !== undefined); let v;
        if (f.type === "path") { const l = vs.find((y) => alike(pat, patternOf(y)) > 0.5); v = l !== undefined ? (Array.isArray(l) ? path : "/" + path.join("/")) : vs[0]; }
        else { const h = vs.find((y) => typeof y === "string" && level.has(y)); if (h !== undefined) { v = level.get(h); fit = Math.max(fit, 0.95); } else v = vs[0]; }
        if (!guest && v !== undefined) params[key] = v; takes.push(Object.assign({ k: key, t: f.type === "text" && vs.length > 1 && vs.length < 9 ? "pick" : f.type }, guest ? {} : { v, opts: vs.slice(0, 8) }));
      }
      if (fit < 0.34 && !(q && !os(ns))) return; const use = x ? Math.min(1, fade(x, now) / 6) : 0;
      add({ op, label: d.hint ? String(d.hint).split(/[{(:—]/)[0].trim().slice(0, 60) : ns + " · " + m, app: home, how: "once", hows: ["once", "each"], params, takes, score: +(fit * (0.45 + 0.55 * use)).toFixed(3), why: x ? "done" : "able" });
    };
    for (const [op, x] of s.ops) offer(op, x); for (const [ns, api] of k._svc || []) if (!QUIET.has(ns) && !os(ns)) for (const m of Object.keys(api || {})) if (typeof api[m] === "function" && m[0] !== "_" && !LOOK.test(m) && !seen.has(ns + "." + m) && !(k._methodReadOnly && k._methodReadOnly(ns, m))) offer(ns + "." + m, null);
    // its own data: any field may be put to another value
    if (own) for (const f of fields.filter((y) => /^(bool|num|pick|person|time|place|text)$/.test(y.t)).slice(0, 12)) { const cur = f.k.split(".").reduce((a, b) => (a == null ? a : a[b]), own), v = f.t === "bool" ? !cur : (f.opts || []).find((y) => canon(y) !== canon(cur)); add({ op: "db.put", label: f.k, how: "once", hows: ["once", "each"], params: { path, set: v === undefined ? {} : { [f.k]: v } }, takes: [Object.assign({}, f, { k: "set." + f.k, name: f.k, v, cur })], score: +(0.5 + (f.t === "bool" ? 0.15 : 0) + Math.min(0.1, f.n / 100)).toFixed(3), why: "data" }); }
    // the versions people signed here; and nothing at all
    const ins = await k.db.inspect(path).catch(() => null), best = ins && ins.best, by = new Map(); for (const c of (ins && ins.claims) || []) if (c.hash) { const y = by.get(c.hash) || { n: 0, ts: 0, meta: "" }; y.n++; if (c.ts >= y.ts) { y.ts = c.ts; if (c.meta) y.meta = c.meta; } by.set(c.hash, y); }
    for (const [hash, y] of [...by].sort((a, b) => b[1].n - a[1].n || b[1].ts - a[1].ts).slice(0, 6)) { const m = obj(y.meta ? await k.blobs.getJSON(y.meta).catch(() => null) : null), cur = best && best.hash === hash; add({ op: "db.set", label: String(m.version || m.name || hash.slice(0, 8)), how: "keep", hows: ["keep", "once"], params: { path, hash, meta: y.meta }, takes: [], votes: y.n, current: !!cur, ts: y.ts, score: +(cur ? 0.3 : 0.55 + Math.min(0.2, y.n / 20)).toFixed(3), why: "signed" }); }
    if (by.size) add({ op: "db.set", label: "", how: "keep", hows: ["keep"], params: { path, hash: "" }, takes: [], none: true, score: 0.12, why: "signed" });
    acts.sort((a, b) => b.score - a.score);
    return { path, pattern: pat.join("/"), what, fields: guest ? fields.map(({ opts, ...f }) => f) : fields, acts: acts.slice(0, limit), next: sub.slice(0, 60).map((x) => ({ name: x, path: [...path, x] })), events: [...s.evs].sort((a, b) => fade(b[1], now) - fade(a[1], now)).slice(0, 12).map(([on, e]) => ({ on, keys: e.keys || [] })) };
  }

  function mount(k) {
    const s = st(k); s.ready = load(k).catch(() => {}); k._able = { saw: (op, p) => { try { saw(k, op, p); } catch {} }, heard: (e, d) => { try { heard(k, e, d); } catch {} } };
    if (k.on) k.on("identity", () => S.delete(k));
    k.svc("able", { at: (p) => at(k, p), forget: async (op) => { if (op) s.ops.delete(String(op)); else { s.ops.clear(); s.evs.clear(); } if (k.local) await k.local.set(["able"], pack(s)); return true; } }, {
      _hint: "what can be done with any path, inferred on this device: what it is, its fields, acts ready to be a matter's `does`, likeliest first",
      at: { hint: "what this is and what can be done {path, q?, limit?} → {what, fields, acts:[{op, label, how, hows, params, takes, score, why}], next, events}", sig: "<json>", readOnly: true },
      forget: { hint: "forget what was learned here {op?}", sig: "[op]" },
    });
  }
  window.LT = Object.assign(window.LT || {}, { Able: { mount, patternOf, alike, typeOf, fieldsOf } });
  if (window.LT && LT.registerSource) LT.registerSource("core/able.js", __lt_core_able);
})();
