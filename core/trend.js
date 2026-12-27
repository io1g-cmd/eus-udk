// core/trend.js — what this node sees people reach for, decayed, kept local, never published.
// Any app counts tokens in its own namespace (`role` in Agents, `cat` in Market, `role` in Key):
// my own use weighs most, people I tag more than strangers, and everything fades with a half-life,
// so a list of choices follows the person and the place instead of a fixed menu. Seeds are only
// where a fresh node starts: they sit under anything real.
(function __lt_core_trend(){
  const HALF_MS = 7 * 86400000;
  const KEEP = 400;
  const TOKEN_MAX = 48;
  const SEED_W = 0.05;
  const SAVE_MS = 1500;
  const W = { me: 3, tagged: 1, stranger: 0.3 };
  const NS_RE = /^[a-z][a-z0-9.-]{0,31}$/;
  const PUB_RE = /^[0-9a-f]{64}$/;

  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const norm = (v) => String(v == null ? "" : v).normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase().slice(0, TOKEN_MAX);
  const unref = (t) => { if (t && typeof t.unref === "function") t.unref(); return t; };
  const decay = (s, t, now) => s * Math.pow(0.5, Math.max(0, now - t) / HALF_MS);

  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) { s = { ns: new Map(), dirty: new Set(), saveT: 0 }; S.set(k, s); }
    return s;
  }
  function nsOf(v) {
    const n = String(v || "").trim().toLowerCase();
    if (!NS_RE.test(n)) throw new Error("trend ns: a-z 0-9 . -");
    return n;
  }
  async function table(k, ns) {
    const s = st(k);
    if (!s.ns.has(ns)) {
      const saved = obj(await k.local.get(["trend", ns]).catch(() => null));
      s.ns.set(ns, new Map(Object.entries(saved)));
    }
    return s.ns.get(ns);
  }
  function save(k, ns) {
    const s = st(k);
    s.dirty.add(ns);
    clearTimeout(s.saveT);
    s.saveT = unref(setTimeout(async () => {
      for (const n of [...s.dirty]) {
        s.dirty.delete(n);
        await k.local.set(["trend", n], Object.fromEntries(s.ns.get(n) || [])).catch(() => {});
      }
    }, SAVE_MS));
  }
  async function weightOf(k, who) {
    const pub = String(who || "").toLowerCase();
    if (!pub || pub === k.id.pubHex) return { w: W.me, mine: true };
    if (!PUB_RE.test(pub)) return { w: W.stranger, mine: false };
    const tags = await k.trust.tagsOf(pub).catch(() => []);
    return { w: tags.length ? W.tagged : W.stranger, mine: false };
  }

  /** Count one use. `who` = whose act it was (default me); `w` scales it (a deal done > a glance). */
  async function bump(k, p) {
    const o = obj(p);
    const ns = nsOf(o.ns);
    const tok = norm(o.token);
    if (!tok) return false;
    const t = await table(k, ns);
    const now = Date.now();
    const { w, mine } = await weightOf(k, o.who);
    const by = Math.max(0, Math.min(10, Number(o.w) || 1)) * w;
    const cur = t.get(tok) || { s: 0, m: 0, n: 0, t: now, label: "" };
    cur.s = decay(cur.s, cur.t, now) + by;
    cur.m = decay(cur.m || 0, cur.t, now) + (mine ? by : 0);
    cur.n = (cur.n || 0) + 1;
    cur.t = now;
    if (o.label) cur.label = String(o.label).slice(0, 60);
    t.set(tok, cur);
    if (t.size > KEEP) {
      const low = [...t].sort((a, b) => decay(a[1].s, a[1].t, now) - decay(b[1].s, b[1].t, now)).slice(0, t.size - KEEP);
      for (const [x] of low) t.delete(x);
    }
    save(k, ns);
    return true;
  }
  /** The list a person sees: theirs first, then what is rising around them, then the seeds. */
  async function top(k, p) {
    const o = obj(p);
    const ns = nsOf(o.ns);
    const n = Math.max(1, Math.min(60, Number(o.n) || 12));
    const t = await table(k, ns);
    const now = Date.now();
    const rows = [...t].map(([token, v]) => {
      const s = decay(v.s, v.t, now), m = decay(v.m || 0, v.t, now);
      return { token, label: v.label || token, score: s, mine: m, seen: Math.max(0, s - m), uses: v.n || 0 };
    }).filter((r) => r.score > 0.01);
    const have = new Set(rows.map((r) => r.token));
    (Array.isArray(o.seed) ? o.seed : []).forEach((x, i, all) => {
      const token = norm(Array.isArray(x) ? x[0] : x);
      if (!token || have.has(token)) return;
      have.add(token);
      rows.push({ token, label: String((Array.isArray(x) ? x[1] : x) || token), score: SEED_W * (all.length - i) / all.length, mine: 0, seen: 0, uses: 0, seed: true });
    });
    const drop = new Set((Array.isArray(o.not) ? o.not : []).map(norm));
    return rows.filter((r) => !drop.has(r.token)).sort((a, b) => b.score - a.score).slice(0, n);
  }
  async function forget(k, p) {
    const o = obj(p);
    const ns = nsOf(o.ns);
    const t = await table(k, ns);
    if (o.token == null) t.clear(); else t.delete(norm(o.token));
    save(k, ns);
    return true;
  }

  function mount(k) {
    if (k.on) k.on("identity", () => S.delete(k));
    k.svc("trend", {
      bump: (p) => bump(k, p), top: (p) => top(k, p), forget: (p) => forget(k, p),
    }, {
      _hint: "what this node sees people reach for — decayed counts per namespace, mine weighed most, kept local",
      bump: { hint: "count one use {ns, token, label, who:<pub>, w}", sig: "<json>" },
      top: { hint: "ranked choices {ns, n, seed:[token|[token,label]], not:[token]}", sig: "<json>", readOnly: true },
      forget: { hint: "drop one token or a whole namespace {ns, token}", sig: "<json>" },
    });
  }

  window.LT = Object.assign(window.LT || {}, { Trend: { mount, HALF_MS } });
  if (window.LT && LT.registerSource) LT.registerSource("core/trend.js", __lt_core_trend);
})();
