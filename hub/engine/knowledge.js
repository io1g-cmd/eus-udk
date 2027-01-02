LT.registerApp("engine/knowledge", function (kernel, container, LT, target) {
// hub/knowledge — a living knowledge base (eus.knowledge/1, packs still eus.library/3).
// Shelves, works, editions. Text is <edition>/.pkg/toc and <edition>/.pkg/c/<chunk>.
// Per-work search shards live at <work>/.pkg/ix/<shard>. Notes are signed overlays
// at <work>/.overlays/<reader>.
const FORMAT = "eus.knowledge/1";
const ROOT = [...((LT.PATHS && LT.PATHS.HUB) || ["hub"]), "engine", "knowledge"];
const HOME = [...kernel.trust.activityHome(), "knowledge"];
const STATE = [...HOME, "state.json"];
const MARKS = [...HOME, "marks.json"];
const ORDERS = [...HOME, "orders.json"];
const HL = ["#f5c518", "#4cc36f", "#4a9ff0", "#f06fa3"];
const COVER = ["#8a5a2b", "#2f6f8f", "#6b4fa0", "#3f7d4e", "#a0453f", "#4b5563"];
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function paintUnit(t) {
  const s = String(t == null ? "" : t);
  if (!s.includes("*r")) return esc(s);
  let out = "";
  let i = 0;
  while (i < s.length) {
    const at = s.indexOf("*r", i);
    if (at < 0) { out += esc(s.slice(i)); break; }
    let w = at;
    while (w > i && !/\s/.test(s[w - 1])) w--;
    out += esc(s.slice(i, w)) + `<span class="em">${esc(s.slice(w, at))}</span>`;
    i = at + 2;
  }
  return out;
}
const pre = (k) => { const s = String(k); const i = s.lastIndexOf("."); return i < 0 ? s : s.slice(0, i); };
const tail = (k) => { const s = String(k); return s.slice(s.lastIndexOf(".") + 1); };
const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f\u0591-\u05c7]/g, "").toLowerCase();
const fmt = (n) => { n = Number(n) || 0; return n < 1048576 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + " MB"; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errText = (e) => String((e && e.message) || e);
const hue = (s) => { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const keyOf = (p) => p.join("/");
const relOf = (p) => p.slice(ROOT.length).join("/");
function i18n(v) {
  if (v == null) return "";
  if (typeof v !== "object") return String(v);
  const l = String((navigator.languages && navigator.languages[0]) || navigator.language || "en").toLowerCase();
  if (/^zh-(hant|hk|tw|mo)/.test(l) && v["zh-Hant"]) return String(v["zh-Hant"]);
  if (l.startsWith("zh") && (v["zh-Hans"] || v["zh-Hant"])) return String(v["zh-Hans"] || v["zh-Hant"]);
  return String(v.en || v["zh-Hant"] || v["zh-Hans"] || "");
}
const zh = (en, hant, hans) => {
  if (LT.Lang && LT.Lang.t) return LT.Lang.t(en, hant, hans);
  const l = String((navigator.languages && navigator.languages[0]) || navigator.language || "en").toLowerCase();
  if (/^zh-(hant|hk|tw|mo)/.test(l)) return hant;
  return l.startsWith("zh") ? hans : en;
};
const ICON = {
  back: "M15 5l-7 7 7 7", toc: "M4 6h16M4 12h16M4 18h10", cols: "M4 5h7v14H4zM13 5h7v14h-7z",
    search: "M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM16.5 16.5L20 20", mark: "M7 4h10v16l-5-4-5 4z",
    order: "M4 6h16M4 12h10M4 18h13",
  prev: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", close: "M6 6l12 12M18 6L6 18",
};
const svg = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;

let here = ROOT.slice();
let view = "home";
let R = null;
let W = null;
let state = { works: {}, last: "" };
let marks = [];
let prefs = { size: 20, layout: "auto", serif: true, layers: {} };
let privOrders = {};
let lang = "";
let q = "";
let homeTab = "explore";
let renderSeq = 0;
let sel = null;
let catCache = null;

async function claimListed(path, spec) {
  if (!spec || !/^[0-9a-f]{64}$/.test(String(spec.sha256 || ""))) return false;
  const at = await kernel.ledger.at(path).catch(() => []);
  if (at.some((c) => c.hash === spec.sha256)) return false;
  const derived = LT.Carry && LT.Carry.cidOf ? LT.Carry.cidOf(spec.sha256) : "";
  const rawList = Array.isArray(spec.sources) && spec.sources.length
    ? spec.sources.slice()
    : [spec.source || spec.cid || derived].filter(Boolean);
  if (derived && !rawList.some((u) => String(u).includes(derived))) rawList.push("ipfs://" + derived);
  let okAny = false;
  for (const item of rawList) {
    const s = String(item || "").trim();
    if (!s) continue;
    const uri = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : "ipfs://" + s.replace(/^ipfs:\/\//i, "");
    const r = await kernel.call("carry.addSource", {
      path, hash: spec.sha256, uri,
      size: Number(spec.size) || 0, kind: "data", mime: "application/json",
    }).catch(() => null);
    if (r && r.hash === spec.sha256) okAny = true;
  }
  return okAny;
}
async function getJSON(path, ms = 8000) {
  const now = await kernel.db.resolveJSON(path).catch(() => undefined);
  if (now !== undefined) return now;
  kernel.call("net.need", [path, { bundledMs: 0 }]).catch(() => {});
  for (const end = Date.now() + ms; Date.now() < end;) {
    await sleep(400);
    const got = await kernel.db.resolveJSON(path).catch(() => undefined);
    if (got !== undefined) return got;
  }
  return undefined;
}
const children = (segs) => kernel.ledger.childrenOf(segs).catch(() => []);

async function nodeAt(segs, opt) {
  const meta = await kernel.db.meta(segs).catch(() => null);
  if (!meta || (meta.kind !== "shelf" && meta.kind !== "work" && meta.kind !== "edition")) return null;
  let body = await kernel.db.resolveJSON(segs).catch(() => null);
  if (body == null && opt && opt.wait) body = await getJSON(segs, opt.wait);
  return { path: segs.slice(), meta, body: body || {} };
}
async function kidsOf(segs) {
  const names = await children(segs);
  const out = [];
  for (const n of names) {
    if (!n || n.startsWith(".")) continue;
    const row = await nodeAt([...segs, n]);
    if (row) out.push(row);
  }
  out.sort((a, b) => (Number(a.body.order) || 0) - (Number(b.body.order) || 0) || titleOf(a).localeCompare(titleOf(b)));
  return out;
}
function titleOf(row) {
  const b = row.body || {};
  return i18n(b.name || b.title) || (row.meta && row.meta.name) || row.path[row.path.length - 1];
}
function descOf(row) { return i18n((row.body || {}).description || (row.body || {}).desc || ""); }
function sizeOf(row) { return Number((row.body && row.body.bytes) || (row.meta && (row.meta.bytes || row.meta.size)) || 0); }
function langNameOf(code, known) {
  const rows = (known || []).filter((r) => r.meta && r.meta.kind === "edition" && (r.meta.lang || (r.body && r.body.lang)) === code && r.body && r.body.langName);
  const nameOf = (r) => textOf(r.body.langName);
  const real = (r) => {
    const n = nameOf(r);
    return n && n.toLowerCase() !== String(code).toLowerCase();
  };
  const shown = rows.filter((r) => !isSourceCopy(r) && real(r));
  if (shown.length) return nameOf(shown[0]);
  const any = rows.filter(real);
  return any.length ? nameOf(any[0]) : code;
}
async function editionsOf(workPath) {
  return (await kidsOf(workPath)).filter((r) => r.meta.kind === "edition");
}
function asVer(row) {
  const b = row.body || {};
  const id = row.path[row.path.length - 1];
  return {
    id, path: row.path,
    meta: {
      title: typeof b.title === "string" ? b.title : i18n(b.title) || (row.meta && row.meta.name) || id,
      abbrev: b.abbrev || (row.meta && row.meta.name) || id,
      lang: b.lang || (row.meta && row.meta.lang) || "",
      dir: b.dir || "ltr",
      license: b.license || { id: (row.meta && row.meta.license) || "" },
      chunks: Array.isArray(b.chunks) ? b.chunks : [],
      attribution: b.attribution, source: b.source, sub: b.sub, year: b.year,
      sources: Array.isArray(b.sources) ? b.sources : [], role: b.role || "", of: b.of || "",
      bytes: b.bytes || (row.meta && row.meta.size) || 0,
      map: b.map || "",
      shape: b.shape || "",
      layers: Array.isArray(b.layers) ? b.layers : [],
    },
  };
}
async function catalog() {
  if (catCache) return catCache;
  const out = [];
  async function walk(segs) {
    for (const row of await kidsOf(segs)) {
      out.push(row);
      if (row.meta.kind === "shelf" || row.meta.kind === "work") await walk(row.path);
    }
  }
  await walk(ROOT);
  catCache = out;
  return out;
}
async function resolveTarget(at) {
  if (!Array.isArray(at) || at.length < ROOT.length || !ROOT.every((s, i) => at[i] === s)) return null;
  let rest = at.slice(ROOT.length);
  const cut = rest.indexOf(".pkg");
  if (cut >= 0) rest = rest.slice(0, cut);
  let best = null;
  for (let i = 1; i <= rest.length; i++) {
    const row = await nodeAt([...ROOT, ...rest.slice(0, i)]);
    if (!row) continue;
    best = { row, ref: rest.slice(i) };
  }
  return best;
}

const tocs = new Map();
function toc(ver) {
  const key = keyOf(ver.path);
  if (!tocs.has(key)) {
    tocs.set(key, (async () => {
      const t = await getJSON([...ver.path, ".pkg", "toc"]);
      if (!t || !Array.isArray(t.nodes)) throw new Error("Contents of " + (ver.meta.abbrev || ver.id) + " are not on this device yet");
      const leaves = [];
      const byId = new Map();
      const walk = (list, trail) => {
        for (const n of list) {
          if (Array.isArray(n.kids)) walk(n.kids, [...trail, n]);
          else { const leaf = { id: n.id, t: n.t, c: n.c, trail, i: leaves.length }; leaves.push(leaf); byId.set(n.id, leaf); }
        }
      };
      walk(t.nodes, []);
      return { nodes: t.nodes, alias: t.alias || {}, leaves, byId };
    })().catch((e) => { tocs.delete(key); throw e; }));
  }
  return tocs.get(key);
}
const chunks = new Map();
function pagesOf(ver, cid) {
  const key = keyOf(ver.path) + "#" + cid;
  if (!chunks.has(key)) {
    chunks.set(key, (async () => {
      const spec = (ver.meta.chunks || []).find((c) => c.id === cid);
      if (spec) await claimListed([...ver.path, ".pkg", "c", cid], spec);
      const c = await getJSON([...ver.path, ".pkg", "c", cid], 20000);
      if (!c || !Array.isArray(c.pages)) throw new Error("Part " + cid + " of " + (ver.meta.abbrev || ver.id) + " is not here yet");
      return new Map(c.pages.map((p) => [p.id, p]));
    })().catch((e) => { chunks.delete(key); throw e; }));
  }
  return chunks.get(key);
}
async function pageOf(ver, id) {
  const t = await toc(ver);
  const leaf = t.byId.get(id);
  if (!leaf || !leaf.c) return null;
  return (await pagesOf(ver, leaf.c)).get(id) || null;
}
function leafTitle(leaf) {
  if (!leaf) return "";
  const book = leaf.trail.length >= 2 ? textOf(leaf.trail[leaf.trail.length - 1].t) : "";
  const name = textOf(leaf.t);
  return book ? book + " " + name : name;
}
function textOf(v) {
  if (v && typeof v === "object") return i18n(v);
  return String(v == null ? "" : v);
}
function asMap(raw) {
  const t = new Map();
  if (!raw) return t;
  if (raw instanceof Map) return raw;
  const pairs = raw.pairs || raw.entries;
  if (Array.isArray(pairs)) {
    for (const p of pairs) if (Array.isArray(p) && p.length >= 2) t.set(String(p[0]), String(p[1]));
  } else if (typeof raw === "object") {
    for (const [a, b] of Object.entries(raw)) if (typeof b === "string") t.set(a, b);
  }
  return t;
}
function mapsOf(opt) {
  const src = (opt && opt.maps) || {};
  const out = new Map();
  const entries = src instanceof Map ? src.entries() : Object.entries(src);
  for (const [k, v] of entries) out.set(k, v instanceof Map ? v : asMap(v));
  return out;
}
function pageKey(k) {
  const s = String(k || "");
  const h = s.indexOf("#");
  if (h >= 0) return s.slice(0, h);
  const i = s.lastIndexOf(".");
  return i < 0 ? s : s.slice(0, i);
}
function applyKey(k, table) {
  const s = String(k || "");
  if (!table || !table.size || !table.has(s)) return s;
  return table.get(s);
}
function flattenOrder(order) {
  const leaves = [];
  const walk = (list, trail) => {
    for (const n of list || []) {
      if (n.kids && n.kids.length) walk(n.kids, [...trail, n]);
      else leaves.push({ id: n.id, t: textOf(n.t), ts: n.ts, band: n.band || (trail[0] && trail[0].id) || "", trail, i: leaves.length });
    }
  };
  walk(order && order.nodes, []);
  if (order && order.kind === "time") {
    leaves.sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0) || a.i - b.i);
    leaves.forEach((l, i) => { l.i = i; });
  }
  return leaves;
}
function layerOn(id, kind) {
  const p = prefs.layers || {};
  if (Object.prototype.hasOwnProperty.call(p, id)) return !!p[id];
  return kind !== "morph";
}
function withLayers(u, bags) {
  const layers = {};
  for (const b of bags || []) {
    if (!b || b.off) continue;
    const hit = (b.entries && (b.entries[u.wk || u.k] || b.entries[u.k])) || null;
    if (hit && (Array.isArray(hit) ? hit.length : true)) layers[b.id] = { kind: b.kind || "note", title: b.title || b.id, weight: b.weight || 1, items: Array.isArray(hit) ? hit : [hit] };
  }
  return Object.keys(layers).length ? Object.assign({}, u, { layers }) : u;
}
async function align(vers, pid, opt) {
  const tables = mapsOf(opt);
  const tableOf = (v) => tables.get((v.meta && v.meta.map) || "") || null;
  const keyOf = (v, u) => applyKey(u.k, tableOf(v));
  const [first, ...rest] = vers;
  const p0 = await pageOf(first, pid);
  if (!p0) throw new Error("Page not found in " + (first.meta.abbrev || first.id));
  const keyed = (p0.u || []).map((u) => Object.assign({}, u, { wk: keyOf(first, u) }));
  const keys = new Set(keyed.map((u) => u.wk));
  const pres = new Set(keyed.map((u) => pageKey(u.wk)));
  pres.add(pid);
  const cols = [{ ver: first, pages: [p0], units: keyed }];
  for (const v of rest) {
    try {
      const t = await toc(v);
      const ids = new Set();
      for (const p of [pid, ...pres]) {
        if (t.byId.has(p)) ids.add(p);
        for (const a of t.alias[p] || []) if (t.byId.has(a)) ids.add(a);
      }
      const order = [...ids].sort((a, b) => t.byId.get(a).i - t.byId.get(b).i);
      const pages = (await Promise.all(order.map((id) => pageOf(v, id)))).filter(Boolean);
      const units = [];
      for (const p of pages) for (const u of p.u || []) {
        const wk = keyOf(v, u);
        if (keys.has(wk) || pres.has(pageKey(wk)) || pageKey(wk) === pid || pre(u.k) === pid) units.push(Object.assign({}, u, { wk }));
      }
      cols.push({ ver: v, pages, units });
    } catch (e) {
      cols.push({ ver: v, pages: [], units: [], err: errText(e) });
    }
  }
  const rows = [];
  const at = new Map();
  cols.forEach((col, ci) => {
    let last = -1;
    for (const u of col.units) {
      const rk = u.wk || u.k;
      let r = at.get(rk);
      if (!r) {
        r = { k: rk, cells: cols.map(() => []), extra: ci > 0 };
        at.set(rk, r);
        rows.splice(last + 1, 0, r);
      }
      r.cells[ci].push(u);
      last = rows.indexOf(r);
    }
  });
  return { cols, rows };
}
function pageFromRef(ref, t) {
  const id = Array.isArray(ref) ? ref.join(".") : String(ref || "");
  if (!id) return "";
  if (t.byId.has(id)) return id;
  const pk = pageKey(id);
  if (pk !== id && t.byId.has(pk)) return pk;
  const via = (t.alias[id] || t.alias[pk] || [])[0];
  if (via && t.byId.has(via)) return via;
  const chap = id.split(".").slice(0, 2).join(".");
  if (t.byId.has(chap)) return chap;
  const leaf = t.leaves.find((l) => l.id === id || pre(l.id) === pre(id));
  return leaf ? leaf.id : "";
}

function shardOf(term) {
  let h = 2166136261;
  for (const c of fold(term)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return ((h >>> 0) % 256).toString(16).padStart(2, "0");
}
function termsOf(text) {
  const words = fold(text).split(/[^a-z0-9\u4e00-\u9fff]+/).filter((w) => w.length >= 2 && w.length <= 48);
  const out = [];
  for (const w of words) {
    if (out.length >= 24) break;
    out.push(w);
    if (/[\u4e00-\u9fff]/.test(w)) {
      for (let i = 0; i < w.length - 1 && out.length < 24; i++) out.push(w.slice(i, i + 2));
    }
  }
  return out;
}
function searchHits(spec) {
  const terms = [...new Set(termsOf(spec.q || ""))];
  const hits = [];
  for (const w of spec.works || []) {
    const score = new Map();
    for (const term of terms) {
      const shard = (w.shards && w.shards[shardOf(term)]) || {};
      for (const k of (shard.terms && shard.terms[term]) || []) score.set(k, (score.get(k) || 0) + 1);
    }
    for (const [k, n] of score) hits.push({ work: w.key, title: w.title || w.key, k, n, kind: "entry" });
  }
  for (const layer of spec.layers || []) {
    const weight = Number(layer.weight || 0);
    if (weight <= 0) continue;
    const blob = fold((layer.t || "") + " " + (layer.key || ""));
    if (!terms.some((t) => blob.includes(t))) continue;
    hits.push({ work: layer.work, title: layer.title || layer.work, k: layer.key, n: 1, kind: "layer", t: layer.t, weight });
  }
  hits.sort((a, b) => b.n - a.n || String(a.k).localeCompare(String(b.k)));
  return { terms, hits: hits.slice(0, 40) };
}
function overlayClaim(pub, workPath, entryKey, kind, text, link, prev, at) {
  const entries = Object.assign({}, (prev && prev.entries) || {});
  const item = { t: String(text || ""), at: at || Date.now(), kind: kind || "note" };
  if (link) item.k = link;
  const list = Array.isArray(entries[entryKey]) ? entries[entryKey].slice() : [];
  list.push(item);
  entries[entryKey] = list.slice(-30);
  return {
    path: [...workPath, ".overlays", pub],
    body: {
      format: FORMAT, id: pub, kind: "note", scope: "community",
      title: { en: "Notes", "zh-Hant": "筆記", "zh-Hans": "笔记" },
      entries,
    },
  };
}
function feedOf(spec) {
  const rows = [];
  for (const layer of spec.layers || []) {
    const weight = layer.pub && spec.me && String(layer.pub).toLowerCase() === String(spec.me).toLowerCase()
      ? 5 : Number((spec.trust || {})[String(layer.pub || "").toLowerCase()] || 0);
    if (weight <= 0) continue;
    rows.push(Object.assign({ weight }, layer));
  }
  rows.sort((a, b) => (b.at || 0) - (a.at || 0) || b.weight - a.weight);
  return rows.slice(0, spec.limit || 20);
}

if (target && target.probe === "align") return align(target.vers, target.pid, { maps: target.maps });
if (target && target.probe === "order") {
  const leaves = flattenOrder(target.order || {});
  return { ids: leaves.map((l) => l.id), kind: (target.order && target.order.kind) || "list", bands: [...new Set(leaves.map((l) => l.band).filter(Boolean))] };
}
if (target && target.probe === "layer") {
  const bags = Object.entries(target.layers || {}).map(([id, entries]) => ({
    id, kind: (target.kinds && target.kinds[id]) || "note", entries, off: target.on && target.on[id] === false,
  }));
  return { units: (target.units || []).map((u) => withLayers(Object.assign({ wk: u.k }, u), bags)) };
}
if (target && target.probe === "shelf") return kidsOf(target.path || ROOT);
if (target && target.probe === "shard") return { id: shardOf(target.term || ""), terms: termsOf(target.text || "") };
if (target && target.probe === "search") return searchHits(target);
if (target && target.probe === "claim") return overlayClaim(target.pub, target.work || [], target.key, target.kind, target.text, target.link, target.prev, target.at);
if (target && target.probe === "feed") return feedOf(target);

async function loadPrivate() {
  const s = await kernel.db.resolveJSON(STATE).catch(() => null);
  if (s && typeof s === "object") state = Object.assign({ works: {}, last: "" }, s);
  else {
    const old = await kernel.db.resolveJSON([...kernel.trust.activityHome(), "library", "state.json"]).catch(() => null);
    if (old && typeof old === "object") state = Object.assign({ works: {}, last: "" }, old);
  }
  const m = await kernel.db.resolveJSON(MARKS).catch(() => null);
  marks = m && Array.isArray(m.list) ? m.list : [];
  const o = await kernel.db.resolveJSON(ORDERS).catch(() => null);
  privOrders = o && typeof o === "object" ? o : {};
  const p = await kernel.local.get("prefs").catch(() => null);
  if (p && typeof p === "object") prefs = Object.assign(prefs, p);
  if (!prefs.layers) prefs.layers = {};
}
let saveT = 0;
function saveStateSoon() {
  clearTimeout(saveT);
  saveT = setTimeout(() => kernel.db.writeJSON(STATE, state).catch((e) => console.warn("knowledge state", e)), 1500);
}
async function saveMarks() { await kernel.db.writeJSON(MARKS, { list: marks.slice(0, 2000) }); }
const savePrefs = () => kernel.local.set("prefs", prefs).catch(() => {});
const markOf = (wk, k) => marks.find((m) => m.work === wk && m.k === k);

container.innerHTML = `<style>
  .lb{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--lt-bg);color:var(--lt-text);font:14px var(--lt-font)}
  .lb *{box-sizing:border-box}
  .lb button,.lb input,.lb select{font:inherit;color:inherit}
  .lb button{cursor:pointer}
  .lb-hd{flex:none;display:flex;align-items:center;gap:4px;padding:calc(8px + var(--lt-sat,0px)) 8px 8px;background:var(--lt-surface);border-bottom:1px solid var(--lt-border);min-width:0;overflow-x:auto;scrollbar-width:none}
  .lb-hd::-webkit-scrollbar{display:none}
  @media (max-width:380px){
    .lb-page{padding-left:10px;padding-right:10px}
    .lb-home{padding-left:10px;padding-right:10px}
    .lb-facts{grid-template-columns:minmax(72px,42%) 1fr;gap:4px 8px;padding:8px}
    .lb-ic.txt span{display:none}
    .lb-langs{padding-inline-end:16px}
  }
  .lb-ic{flex:none;height:36px;min-width:36px;padding:0 8px;border:1px solid transparent;border-radius:9px;background:transparent;display:inline-flex;align-items:center;justify-content:center;gap:6px;font-weight:650;white-space:nowrap}
  .lb-ic:hover{background:var(--lt-surface-2);border-color:var(--lt-border)}
  .lb-ic svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
  .lb-ic.txt{font-size:12px;max-width:34vw;overflow:hidden;text-overflow:ellipsis}
  .lb-ttl{flex:1 1 96px;min-width:96px;display:flex;flex-direction:column;border:0;background:transparent;text-align:left;padding:2px 6px;border-radius:8px}
  .lb-ttl b{font-size:16px;font-weight:720;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .lb-ttl small{color:var(--lt-muted);font-size:12px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:normal}
  button.lb-ttl:hover{background:var(--lt-surface-2)}
  .lb-bd{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch}
  .lb-home{max-width:880px;margin:0 auto;padding:12px 14px calc(28px + var(--lt-sab,0px))}
  .lb-crumb{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:0 0 10px}
  .lb-crumb button{border:0;background:transparent;color:var(--lt-accent);font-weight:700;padding:4px 2px;border-radius:6px}
  .lb-crumb i{color:var(--lt-muted);font-style:normal}
  .lb-q{width:100%;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-surface);padding:11px 12px;font-size:16px;margin:0 0 8px}
  .lb-langs{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}
  .lb-langs button{flex:none;border:1px solid var(--lt-border);border-radius:999px;background:var(--lt-surface);padding:6px 12px;font-weight:650;font-size:13px}
  .lb-langs button.on{background:var(--lt-text);color:var(--lt-bg);border-color:var(--lt-text)}
  .lb-sec{display:flex;align-items:center;gap:8px;margin:18px 2px 8px;font-weight:750;font-size:12px;color:var(--lt-muted);text-transform:uppercase;letter-spacing:.05em}
  .lb-sec .sp{flex:1}
  .lb-card,.lb-shelf{display:flex;gap:14px;align-items:flex-start;width:100%;text-align:left;border:1px solid var(--lt-border);border-radius:14px;background:var(--lt-surface);padding:14px;margin:0 0 10px}
  .lb-card:hover,.lb-shelf:hover{border-color:var(--lt-accent)}
  .lb-cv{flex:none;width:46px;height:60px;border-radius:4px 9px 9px 4px;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:19px;box-shadow:inset 5px 0 0 rgba(0,0,0,.2)}
  .lb-shelf .mk{flex:none;width:44px;height:44px;border-radius:12px;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:22px;line-height:1}
  .lb-card .tx,.lb-shelf .tx,.lb-dev .tx{flex:1;min-width:0}
  .lb-card .tx>b,.lb-shelf .tx>b{display:block;font-size:16px}
  .lb-card p,.lb-shelf p{margin:4px 0 8px;color:var(--lt-muted);font-size:13px;line-height:1.45}
  .lb-chips{display:flex;flex-wrap:wrap;gap:5px}
  .lb-chip{padding:2px 8px;border-radius:999px;background:var(--lt-surface-2);border:1px solid var(--lt-border);font-size:11px;color:var(--lt-muted)}
  .lb-cont,.lb-dev{display:flex;align-items:center;gap:12px;width:100%;text-align:left;border:0;border-radius:14px;background:var(--lt-accent-soft,#e8f0fe);padding:12px 14px;margin:4px 0 6px}
  .lb-dev{background:var(--lt-surface);border:1px solid var(--lt-border)}
  .lb-cont .tx,.lb-dev .tx{flex:1;min-width:0}
  .lb-cont b,.lb-dev b{display:block;font-size:15px}
  .lb-cont small,.lb-dev small{color:var(--lt-muted)}
  .lb-empty{color:var(--lt-muted);text-align:center;padding:28px 12px;line-height:1.6}
  .lb-btn{border:1px solid var(--lt-border);background:var(--lt-surface-2);border-radius:9px;padding:8px 13px;font-weight:650;white-space:nowrap}
  .lb-btn.pri{background:var(--lt-accent);border-color:var(--lt-accent);color:#fff}
  .lb-btn.sm{padding:5px 9px;font-size:12px}
  .lb-btn.warn{color:var(--lt-danger,#d93025)}
  .lb-btn:disabled{opacity:.5;cursor:default}
  .lb-mk{display:flex;gap:10px;align-items:flex-start;width:100%;text-align:left;border:0;border-bottom:1px solid var(--lt-border);background:transparent;padding:10px 4px}
  .lb-mk .sw{flex:none;width:10px;height:10px;border-radius:3px;margin-top:5px;background:var(--lt-border)}
  .lb-mk .tx{flex:1;min-width:0}
  .lb-mk b{display:block;font-size:13px}
  .lb-mk span{display:block;color:var(--lt-muted);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .lb-page{padding:6px 16px calc(40px + var(--lt-sab,0px));font-size:var(--lb-size,18px);line-height:1.68}
  .lb.serif .lb-page{font-family:ui-serif,Georgia,"Times New Roman","Noto Serif","Noto Serif CJK TC","Songti TC",PMingLiU,serif}
  .lb-wrap{max-width:calc(var(--lb-n,1) * 700px);margin:0 auto}
  .lb-h1{font-size:1.45em;font-weight:760;line-height:1.25;margin:14px 0 4px;letter-spacing:-.01em}
  .lb-src{font-size:12px;color:var(--lt-muted);margin:0 0 10px;line-height:1.45;font-family:var(--lt-font)}
  .lb-src a{color:var(--lt-accent);cursor:pointer;text-decoration:underline}
  .lb-row{display:grid;grid-template-columns:repeat(var(--lb-n,1),minmax(0,1fr));column-gap:22px;border-radius:8px;cursor:pointer;position:relative}
  .lb-row.head{position:sticky;top:0;z-index:3;cursor:default;background:var(--lt-bg);border-bottom:1px solid var(--lt-border);margin-bottom:6px;font-family:var(--lt-font);font-size:12px;line-height:1.35}
  .lb-row.head>div{padding:8px 6px 7px}
  .lb-row.head b{display:block;font-size:13px}
  .lb-row.head small{color:var(--lt-muted)}
  .lb-cell{padding:3px 6px;min-width:0;overflow-wrap:anywhere}
  .lb-cell .n{font-family:var(--lt-font);font-size:.6em;font-weight:700;color:var(--lt-muted);margin-inline-end:5px;vertical-align:.35em}
  .lb-cell .h{font-family:var(--lt-font);font-weight:750;font-size:.82em;margin:10px 0 2px;color:var(--lt-text)}
  .lb-cell .ttl{font-style:italic;color:var(--lt-muted)}
  .lb-cell .fn{border:0;background:transparent;color:var(--lt-accent);font-size:.62em;font-weight:800;vertical-align:.4em;padding:0 2px}
  .lb-cell .em, .lb-art .em{color:#9a3412}
  .lb-cell .tag{display:none;font-family:var(--lt-font);font-style:normal;font-size:10px;font-weight:750;color:var(--lt-muted);letter-spacing:.03em;margin-inline-end:6px}
  .lb-cell.gap{color:var(--lt-faint,#9aa0a6);font-family:var(--lt-font);font-size:12px;display:flex;align-items:center}
  .lb-row.extra .lb-cell:not(.gap){background:linear-gradient(90deg,color-mix(in srgb,var(--lt-accent) 9%,transparent),transparent 60%)}
  .lb-row:not(.head):hover{background:color-mix(in srgb,var(--lt-text) 4%,transparent)}
  .lb-row.on{outline:2px solid var(--lt-accent);outline-offset:-1px}
  .lb-row.flash{animation:lbflash 1.6s ease-out}
  @keyframes lbflash{0%{background:color-mix(in srgb,var(--lt-accent) 30%,transparent)}100%{background:transparent}}
  ${HL.map((c, i) => `.lb-row.hl${i}{background:color-mix(in srgb,${c} 26%,transparent)}.lb-row.hl${i}:hover{background:color-mix(in srgb,${c} 34%,transparent)}`).join("")}
  .lb-row.mk::before{content:"";position:absolute;left:-12px;top:6px;width:7px;height:14px;background:var(--lt-accent);clip-path:polygon(0 0,100% 0,100% 100%,50% 72%,0 100%)}
  .lb.lines .lb-row{display:block;padding:8px 0;border-bottom:1px solid color-mix(in srgb,var(--lt-border) 55%,transparent)}
  .lb.lines .lb-row.head{display:none}
  .lb.lines .lb-cell{display:block;width:100%;padding:6px 0 8px}
  .lb.lines .lb-cell .tag{display:block;font-size:11px;font-weight:750;letter-spacing:.04em;margin:0 0 2px}
  .lb.lines .lb-cell.gap{display:block}
  .lb-nav{display:flex;gap:10px;justify-content:space-between;max-width:calc(var(--lb-n,1) * 700px);margin:22px auto 0;font-family:var(--lt-font);font-size:13px}
  .lb-nav button{flex:1;min-width:0;display:flex;align-items:center;gap:8px;border:1px solid var(--lt-border);background:var(--lt-surface);border-radius:12px;padding:10px 12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .lb-nav button.nx{justify-content:flex-end;text-align:right}
  .lb-nav svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;flex:none}
  .lb-nav button:disabled{visibility:hidden}
  .lb-note{color:var(--lt-muted);font-size:12px;line-height:1.5;margin:0 0 12px}
  .lb-lic{max-width:calc(var(--lb-n,1) * 700px);margin:18px auto 0;font:11px/1.5 var(--lt-font);color:var(--lt-muted)}
  .lb-sheet{position:absolute;inset:0;z-index:20;background:rgba(0,0,0,.35);display:flex;align-items:flex-end;justify-content:center}
  .lb-sheet-in{width:min(620px,100%);max-height:92%;display:flex;flex-direction:column;background:var(--lt-surface);border-radius:16px 16px 0 0;box-shadow:0 -8px 30px rgba(0,0,0,.22)}
  @media (min-width:700px){.lb-sheet{align-items:center}.lb-sheet-in{border-radius:16px;max-height:86%}}
  .lb-sheet-hd{flex:none;display:flex;align-items:center;gap:8px;padding:12px 12px 8px 16px}
  .lb-sheet-hd b{flex:1;font-size:16px}
  .lb-sheet-bd{flex:1;min-height:0;overflow:auto;padding:4px 16px 14px}
  .lb-sheet-ft{flex:none;display:flex;gap:8px;align-items:center;justify-content:flex-end;padding:10px 14px calc(12px + var(--lt-sab,0px));border-top:1px solid var(--lt-border)}
  .lb-sheet-ft .sp{flex:1;color:var(--lt-muted);font-size:12px}
  .lb-in{width:100%;min-width:0;font:inherit;font-size:16px;padding:9px 11px;border-radius:10px;border:1px solid var(--lt-border);background:var(--lt-surface-2);color:inherit}
  .lb-f{margin:0 0 14px}
  .lb-f>label{display:block;font-weight:700;margin:0 0 6px}
  .lb-line{display:flex;gap:8px;align-items:center}
  .lb-line>.lb-in{flex:1}
  .lb-grp{margin:12px 0 4px;font-weight:760;font-size:12px;color:var(--lt-muted);text-transform:uppercase;letter-spacing:.05em}
  .lb-toc details{border-bottom:1px solid var(--lt-border)}
  .lb-toc summary{cursor:pointer;padding:9px 2px;font-weight:620;list-style:none;display:flex;gap:8px;align-items:center}
  .lb-toc summary::-webkit-details-marker{display:none}
  .lb-toc summary small{color:var(--lt-muted);font-weight:500;margin-left:auto}
  .lb-toc summary.cur{color:var(--lt-accent)}
  .lb-nums{display:grid;grid-template-columns:repeat(auto-fill,minmax(46px,1fr));gap:6px;padding:4px 0 12px}
  .lb-nums button{border:1px solid var(--lt-border);background:var(--lt-surface-2);border-radius:8px;padding:8px 0;font-size:13px}
  .lb-nums button.cur{background:var(--lt-accent);border-color:var(--lt-accent);color:#fff}
  .lb-list button{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid var(--lt-border);background:transparent;padding:9px 4px}
  .lb-list button.cur{color:var(--lt-accent);font-weight:700}
  .lb-list button small{display:block;color:var(--lt-muted);font-size:12px}
  .lb-readbar{flex:none;display:flex;justify-content:flex-end;gap:8px;padding:8px 14px calc(10px + var(--lt-sab));background:var(--lt-surface);border-top:1px solid var(--lt-border)}
  .lb-secs{padding-inline-end:16px}
  @media (max-width:720px){ .lb-ic.txt span{display:none} }
  @media (max-width:400px){
    .lb-hd{gap:0;padding-left:4px;padding-right:4px}
    .lb-ic{min-width:32px;height:32px;padding:0 3px}
    .lb-ttl{min-width:64px;flex-basis:64px}
  }
  .lb-seg{display:inline-flex;border:1px solid var(--lt-border);border-radius:10px;overflow:hidden}
  .lb-seg button{border:0;background:transparent;padding:8px 12px;font-weight:650}
  .lb-seg button.on{background:var(--lt-accent);color:#fff}
  .lb-bar{height:6px;border-radius:3px;background:var(--lt-surface-2);overflow:hidden;margin:8px 0}
  .lb-bar i{display:block;height:100%;background:var(--lt-accent);width:0}
  .lb-hit{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid var(--lt-border);background:transparent;padding:9px 2px;line-height:1.45}
  .lb-hit b{font-size:12px;color:var(--lt-accent);display:block}
  .lb-hit mark{background:color-mix(in srgb,#f5c518 45%,transparent);color:inherit;border-radius:3px}
  .lb-sel{position:absolute;left:50%;bottom:calc(14px + var(--lt-sab,0px));transform:translateX(-50%);z-index:15;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px;background:var(--lt-surface);border:1px solid var(--lt-border);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.22);padding:6px 8px;max-width:calc(100% - 20px);font-family:var(--lt-font)}
  .lb-notes{margin:18px 0 0;font:13px/1.45 var(--lt-font)}
  .lb-notes h3{margin:0 0 6px;font-size:12px;letter-spacing:.05em;text-transform:uppercase;color:var(--lt-muted)}
  .lb-notes .row{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid var(--lt-border);background:transparent;padding:8px 0}
  .lb-notes .row b{display:block;font-size:12px;color:var(--lt-accent)}
  .lb-sel b{font-size:12px;padding:0 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:120px}
  .lb-sel .dot{width:24px;height:24px;border-radius:50%;border:2px solid transparent;flex:none;padding:0}
  .lb-sel .dot.on{border-color:var(--lt-text)}
  .lb-sel .lb-ic{height:32px;min-width:32px;font-size:12px}
  .lb-sel .lb-ic.on svg{fill:currentColor}
  .lb-toast{position:absolute;left:50%;top:calc(60px + var(--lt-sat,0px));transform:translateX(-50%);z-index:40;background:#222;color:#fff;padding:9px 14px;border-radius:10px;font-size:13px;max-width:90%;line-height:1.4}
  .lb-menu{position:fixed;z-index:80;min-width:200px;max-height:70vh;overflow:auto;padding:6px;border-radius:12px;background:var(--lt-surface);border:1px solid var(--lt-border);box-shadow:0 12px 32px rgba(0,0,0,.24)}
  .lb-menu button{display:block;width:100%;text-align:left;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;padding:8px 10px;cursor:pointer}
  .lb-menu button:hover{background:var(--lt-surface-2)}
  .lb-pop{position:absolute;z-index:25;right:8px;top:calc(52px + var(--lt-sat,0px));width:min(300px,calc(100% - 16px));background:var(--lt-surface);border:1px solid var(--lt-border);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.2);padding:12px}
  .lb-pop .rw{display:flex;align-items:center;gap:8px;margin:0 0 10px}
  .lb-pop .rw:last-child{margin:0}
  .lb-pop .rw>span{flex:1;font-weight:650}
  .lb-morph{display:block;margin:6px 0 0 1.4em;color:var(--lt-muted);font:13px/1.4 var(--lt-mono,ui-monospace,monospace)}
  .lb-art h2{font-size:1.2em;margin:20px 0 8px;line-height:1.3}
  .lb-art p{margin:0 0 12px}
  .lb-facts{display:grid;grid-template-columns:minmax(88px,34%) 1fr;gap:6px 12px;border:1px solid var(--lt-border);border-radius:14px;background:var(--lt-surface);padding:12px;margin:0 0 14px}
  .lb-facts b{color:var(--lt-muted);font-weight:700}
  .lb-secs{display:flex;flex-wrap:wrap;gap:8px;padding:2px 0 12px}
  .lb-art .fn{border:0;background:transparent;color:var(--lt-accent);font-weight:700;padding:0 3px;text-decoration:underline}
  .lb-secs button{flex:none;border:1px solid var(--lt-border);border-radius:999px;background:var(--lt-surface);padding:8px 12px;font-weight:700}
  .lb-band{display:block;width:100%;text-align:left;border:1px solid var(--lt-border);border-radius:14px;background:var(--lt-surface);padding:14px;margin:0 0 10px}
  .lb-band small{display:block;color:var(--lt-muted);margin-top:4px}
  .lb-btn{min-height:40px}
  .lb-home{max-width:1120px}
  .lb-hero{margin:4px 0 16px}
  .lb-hero .kicker{margin:0;font-size:12px;font-weight:750;letter-spacing:.08em;text-transform:uppercase;color:var(--lt-accent)}
  .lb-hero h1{margin:4px 0 6px;font-size:clamp(26px,7vw,40px);line-height:1.05;letter-spacing:-.03em}
  .lb-hero p{margin:0;color:var(--lt-muted);max-width:46ch;line-height:1.45}
  .lb-rowx{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;padding:2px 2px 12px;scrollbar-width:thin}
  .lb-rowx::-webkit-scrollbar{height:8px}
  .lb-cover{flex:none;width:132px;scroll-snap-align:start;border:0;background:transparent;padding:0;text-align:left}
  .lb-cover.big{width:176px}
  .lb-cover .face{display:flex;flex-direction:column;justify-content:flex-end;gap:6px;height:196px;padding:12px;border-radius:4px 14px 14px 4px;color:#fff;box-shadow:inset 8px 0 0 rgba(0,0,0,.22);background:#4b5563}
  .lb-cover.big .face{height:248px}
  .lb-cover .face i{font-style:normal;font-weight:800;font-size:28px;line-height:1;text-shadow:0 1px 2px rgba(0,0,0,.25)}
  .lb-cover .face b{font-size:15px;line-height:1.25;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
  .lb-cover .cap{display:block;padding:8px 2px 0}
  .lb-cover .cap b{display:block;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .lb-cover .cap small{display:block;color:var(--lt-muted);font-size:11px;line-height:1.35;margin-top:2px}
  .lb-sec button{border:0;background:transparent;color:inherit;font:inherit;font-weight:750;padding:0;cursor:pointer}
  .lb-hitrow{display:flex;gap:10px;align-items:center;width:100%;text-align:left;border:0;border-bottom:1px solid var(--lt-border);background:transparent;padding:10px 2px}
  .lb-hitrow .sw{flex:none;width:36px;height:48px;border-radius:3px 8px 8px 3px;box-shadow:inset 4px 0 0 rgba(0,0,0,.2)}
  .lb-hitrow b{display:block}
  .lb-hitrow small{display:block;color:var(--lt-muted);font-size:12px}
  .lb-ed{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 10px;align-items:center;padding:12px 0;border-bottom:1px solid var(--lt-border)}
  .lb-ed .tx b{display:block}
  .lb-ed .sz{font-weight:800;font-size:15px;font-variant-numeric:tabular-nums}
  .lb-ed small{display:block;color:var(--lt-muted);font-size:12px;line-height:1.35}
  .lb-ed .acts{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}
  .lb-tabs{display:flex;gap:6px;overflow-x:auto;padding:2px 0 10px;scrollbar-width:none}
  .lb-tabs button{flex:none;border:1px solid var(--lt-border);border-radius:999px;background:var(--lt-surface);padding:8px 12px;font-weight:700}
  .lb-tabs button.on{background:var(--lt-text);color:var(--lt-bg);border-color:var(--lt-text)}
  .lb-work{display:grid;grid-template-columns:176px minmax(0,1fr);gap:16px;align-items:start;margin:0 0 14px}
  .lb-work .lb-cover{width:176px}
  .lb-work h1{margin:0 0 6px;font-size:clamp(26px,6vw,36px);line-height:1.1;letter-spacing:-.02em}
  .lb-work .desc{margin:0 0 8px;color:var(--lt-muted);line-height:1.45}
  .lb-skel{height:12px;border-radius:7px;margin:12px 0;background:linear-gradient(90deg,var(--lt-surface-2),var(--lt-border),var(--lt-surface-2));background-size:200% 100%;animation:lbsh 1.2s ease-in-out infinite}
  .lb-skel.short{width:58%}
  .lb-skel.tall{height:18px;width:70%}
  @keyframes lbsh{0%{background-position:100% 0}100%{background-position:-100% 0}}
  .lb-fetch{height:3px;border-radius:2px;background:var(--lt-accent);width:35%;margin:8px 0 0;animation:lbgrow 1.2s ease-in-out infinite}
  @keyframes lbgrow{0%{width:12%}50%{width:70%}100%{width:12%}}
  @media (min-width:960px){
    .lb-rowx.shelf{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));overflow:visible}
    .lb-rowx.shelf .lb-cover{width:auto}
  }
  @media (max-width:520px){
    .lb-work{grid-template-columns:112px minmax(0,1fr);gap:12px}
    .lb-work .lb-cover,.lb-work .face{width:112px}
    .lb-work .face,.lb-cover .face{height:156px}
    .lb-cover.big{width:150px}
    .lb-cover.big .face{height:210px}
    .lb-ed{grid-template-columns:minmax(0,1fr)}
    .lb-ed .acts{justify-content:flex-start}
  }
</style>
<div class="lb" id="lb">
  <div class="lb-hd" id="lb-hd"></div>
  <div class="lb-bd" id="lb-bd"></div>
</div>`;
const root = container.querySelector("#lb");
const hd = container.querySelector("#lb-hd");
const bd = container.querySelector("#lb-bd");

function toast(msg, ms) {
  const t = document.createElement("div");
  t.className = "lb-toast";
  t.textContent = msg;
  root.appendChild(t);
  setTimeout(() => t.remove(), ms || 2600);
}
function sheet(title, body, foot) {
  closePop();
  const el = document.createElement("div");
  el.className = "lb-sheet";
  el.innerHTML = `<div class="lb-sheet-in" role="dialog" aria-label="${esc(title)}"><div class="lb-sheet-hd"><b>${esc(title)}</b><button type="button" class="lb-ic" data-x aria-label="Close">${svg("close")}</button></div>
    <div class="lb-sheet-bd">${body}</div>${foot ? `<div class="lb-sheet-ft">${foot}</div>` : ""}</div>`;
  el.close = () => { el.remove(); if (el.onclose) el.onclose(); };
  el.addEventListener("click", (e) => { if (e.target === el || e.target.closest("[data-x]")) el.close(); });
  root.appendChild(el);
  return el;
}
function closePop() { for (const p of root.querySelectorAll(".lb-pop")) p.remove(); }
function applyPrefs() {
  root.style.setProperty("--lb-size", prefs.size + "px");
  root.classList.toggle("serif", !!prefs.serif);
}
function header(html) { hd.innerHTML = html; }
async function offlineOf(path) {
  const p = await kernel.call("pkg.progress", { path }).catch(() => null) || { files: 0, done: 0, total: 0, have: 0, complete: false, active: false, items: [] };
  const row = await nodeAt(path);
  const listed = row && row.body && Array.isArray(row.body.chunks) ? row.body.chunks : null;
  if (!listed) return p;
  const total = listed.reduce((n, c) => n + (Number(c.size) || 0), 0);
  let have = 0, done = 0;
  for (const c of listed) {
    const it = (p.items || []).find((x) => Array.isArray(x.path) && x.path[x.path.length - 1] === c.id && x.path.includes(".pkg"));
    if (!it || !(it.have > 0)) continue;
    have += Math.min(it.have, Number(c.size) || it.have);
    if (it.have >= (Number(c.size) || 1)) done++;
  }
  return Object.assign({}, p, { files: listed.length, done, total, have, complete: listed.length > 0 && done === listed.length });
}
async function keep(path) {
  const row = await nodeAt(path);
  if (row && row.meta.kind === "edition") {
    const ver = asVer(row);
    let n = 0;
    for (const c of ver.meta.chunks || []) {
      await claimListed([...path, ".pkg", "c", c.id], c);
      if (++n % 40 === 0) await sleep(0);
    }
  }
  const r = await kernel.call("pkg.keep", { path });
  if (r && r.blocked === "wifi") throw new Error("Waiting for Wi-Fi. This item is over the Wi-Fi-only size.");
  return r;
}
async function dropOffline(path) {
  await kernel.call("pkg.pause", { path }).catch(() => {});
  await kernel.db.remove([...path, ".pkg"], { tree: true });
  tocs.delete(keyOf(path));
  for (const k of [...chunks.keys()]) if (k.startsWith(keyOf(path) + "#")) chunks.delete(k);
}

function crumbHtml(path, names) {
  const bits = [`<button type="button" data-crumb="${esc(keyOf(ROOT))}">${esc(zh("Knowledge", "知識", "知识"))}</button>`];
  for (let i = ROOT.length + 1; i <= path.length; i++) {
    const p = path.slice(0, i);
    const label = (names && names.get(keyOf(p))) || p[p.length - 1];
    bits.push(`<button type="button" data-crumb="${esc(keyOf(p))}">${esc(label)}</button>`);
  }
  return `<nav class="lb-crumb">${bits.join("<i>›</i>")}</nav>`;
}
function friendlyErr(e) {
  const s = errText(e);
  if (/not on this device|not here yet|Waiting for Wi-Fi|could not be fetched/i.test(s)) return s;
  if (/Page not found/i.test(s)) return zh("That part is not in the lead edition yet.", "首要版本裡還沒有這一部分。", "首要版本里还没有这一部分。");
  return zh("This part could not be fetched. A gateway or a peer may be unreachable.", "這一部分取不回來。閘道或節點可能連不上。", "这一部分取不回来。网关或节点可能连不上。");
}
function failPanel(e, retry) {
  bd.innerHTML = `<div class="lb-empty"><p>${esc(friendlyErr(e))}</p><button type="button" class="lb-btn" id="lb-retry">${esc(zh("Retry", "再試", "再试"))}</button></div>`;
  const b = bd.querySelector("#lb-retry");
  if (b) b.onclick = () => retry();
}
function coverColor(row) {
  const c = row.body && row.body.color;
  if (typeof c === "string" && /^#[0-9a-fA-F]{3,8}$/.test(c)) return c;
  return COVER[hue(keyOf(row.path)) % COVER.length];
}
function coverGlyph(row) {
  const g = row.body && (row.body.glyph || row.body.icon);
  const t = g ? textOf(g) : titleOf(row).slice(0, 1);
  return String(t || "·").slice(0, 2);
}
function isSourceCopy(row) {
  const b = (row && row.body) || {};
  const m = (row && row.meta) || {};
  return b.role === "source" || m.role === "source" || !!b.of || !!m.of;
}
function editionSig(row) {
  const b = (row && row.body) || {};
  const m = (row && row.meta) || {};
  const bit = (s) => fold(String(s || "")).replace(/[^\p{L}\p{N}]+/gu, "");
  const title = bit(typeof b.title === "string" ? b.title : (b.title ? i18n(b.title) : "") || m.title || "");
  const lang = bit(b.lang || m.lang || "");
  const abbrev = bit(b.abbrev || m.abbrev || "");
  if (!title || !lang || !abbrev) return "";
  return title + "|" + lang + "|" + abbrev;
}
function dedupeEditions(rows) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    if (!r || isSourceCopy(r)) continue;
    const sig = editionSig(r);
    if (sig) {
      if (seen.has(sig)) continue;
      seen.add(sig);
    }
    out.push(r);
  }
  return out;
}
function editionsIn(all, workPath) {
  const p = keyOf(workPath) + "/";
  return dedupeEditions(all.filter((r) => r.meta.kind === "edition" && keyOf(r.path).startsWith(p) && !keyOf(r.path).slice(p.length).includes("/")));
}
function countLine(list) {
  const langs = new Set(list.map((e) => e.meta.lang || (e.body && e.body.lang)).filter(Boolean));
  const bytes = list.reduce((n, e) => n + sizeOf(e), 0);
  const f = (en, vars, hant, hans) => (LT.Lang && LT.Lang.f ? LT.Lang.f(en, vars, hant, hans) : zh(en, hant, hans).replace(/\{(\w+)\}/g, (_, k) => vars[k]));
  const ed = list.length === 1 ? f("{n} edition", { n: list.length }, "{n} 個版本", "{n} 个版本") : f("{n} editions", { n: list.length }, "{n} 個版本", "{n} 个版本");
  const lg = langs.size === 1 ? f("{n} language", { n: langs.size }, "{n} 種語言", "{n} 种语言") : f("{n} languages", { n: langs.size }, "{n} 種語言", "{n} 种语言");
  return ed + " · " + lg + " · " + fmt(bytes);
}
function coverHtml(row, list, big) {
  const title = titleOf(row);
  return `<button type="button" class="lb-cover${big ? " big" : ""}" data-work="${esc(keyOf(row.path))}">
    <span class="face" style="background:${esc(coverColor(row))}"><i>${esc(coverGlyph(row))}</i><b>${esc(title)}</b></span>
    <span class="cap"><b>${esc(title)}</b><small>${esc(countLine(list || []))}</small></span>
  </button>`;
}
function worksUnder(all, shelfPath) {
  const p = keyOf(shelfPath) + "/";
  return all.filter((r) => r.meta.kind === "work" && keyOf(r.path).startsWith(p));
}
function langOk(list) {
  if (!lang) return true;
  return list.some((e) => (e.meta.lang || (e.body && e.body.lang)) === lang);
}
let focusQ = false;
let qT = 0;
async function entryHits(all, qf) {
  const hits = [];
  const eds = all.filter((r) => r.meta.kind === "edition" && !isSourceCopy(r) && (!lang || (r.meta.lang || (r.body && r.body.lang)) === lang));
  for (const ed of eds) {
    if (hits.length >= 24) break;
    const t = await kernel.db.resolveJSON([...ed.path, ".pkg", "toc"]).catch(() => null);
    if (!t || !Array.isArray(t.nodes)) continue;
    const walk = (list) => {
      for (const n of list || []) {
        if (hits.length >= 24) return;
        if (n.kids) walk(n.kids);
        else if (fold(textOf(n.t) + " " + (n.id || "")).includes(qf)) hits.push({ ed, id: n.id, title: textOf(n.t) });
      }
    };
    walk(t.nodes);
  }
  return hits;
}
async function showHome() {
  view = "home";
  R = null;
  W = null;
  closeSel();
  const seq = ++renderSeq;
  const rootish = here.length === ROOT.length;
  header(`<div class="lb-ttl"><b>${esc(zh("Knowledge", "知識", "知识"))}</b><small>${esc(rootish ? zh("Explore", "探索", "探索") : relOf(here))}</small></div>`);
  bd.innerHTML = `<div class="lb-home"><div class="lb-skel tall"></div><div class="lb-skel"></div><div class="lb-skel short"></div></div>`;
  const rows = await kidsOf(here);
  if (seq !== renderSeq || view !== "home") return;
  const all = await catalog();
  if (seq !== renderSeq || view !== "home") return;
  const names = new Map(all.map((r) => [keyOf(r.path), titleOf(r)]));
  const qf = fold(q);
  const langs = new Set();
  for (const r of all) if (r.meta.kind === "edition" && !isSourceCopy(r)) {
    const code = (r.meta && r.meta.lang) || (r.body && r.body.lang);
    if (code) langs.add(code);
  }
  const langBtns = ["", ...langs].map((l) => `<button type="button" data-lang="${esc(l)}" class="${lang === l ? "on" : ""}">${esc(l ? langNameOf(l, all) : zh("All languages", "所有語言", "所有语言"))}</button>`).join("");
  const bar = root.querySelector(":scope > .lb-readbar");
  if (bar) bar.remove();
  bd.onclick = null;
  let body = "";
  if (qf) {
    const hits = [];
    for (const r of all) {
      const blob = fold(titleOf(r) + " " + descOf(r) + " " + ((r.meta && r.meta.name) || "") + " " + ((r.body && r.body.abbrev) || ""));
      if (!blob.includes(qf)) continue;
      if (r.meta.kind === "work" && !langOk(editionsIn(all, r.path))) continue;
      if (r.meta.kind === "edition" && isSourceCopy(r)) continue;
      if (r.meta.kind === "edition" && lang && (r.meta.lang || (r.body && r.body.lang)) !== lang) continue;
      if (r.meta.kind === "shelf" || r.meta.kind === "work" || r.meta.kind === "edition") hits.push(r);
    }
    const entries = await entryHits(all, qf);
    if (seq !== renderSeq || view !== "home") return;
    const rowOf = (r) => {
      const workPath = r.meta.kind === "edition" ? r.path.slice(0, -1) : r.path;
      const ed = r.meta.kind === "edition" ? r.path[r.path.length - 1] : "";
      const kind = r.meta.kind === "shelf" ? zh("Shelf", "書架", "书架") : r.meta.kind === "edition" ? zh("Edition", "版本", "版本") : zh("Work", "著作", "著作");
      const go = r.meta.kind === "shelf"
        ? "data-go=\"" + esc(keyOf(r.path)) + "\""
        : "data-work=\"" + esc(keyOf(workPath)) + "\"" + (ed ? " data-ed=\"" + esc(ed) + "\"" : "");
      const extra = (r.meta.lang ? " · " + r.meta.lang : "") + (r.meta.kind === "work" ? " · " + countLine(editionsIn(all, r.path)) : "");
      return "<button type=\"button\" class=\"lb-hitrow\" " + go + "><span class=\"sw\" style=\"background:" + esc(coverColor(r)) + "\"></span><span><b>" + esc(titleOf(r)) + "</b><small>" + esc(kind + extra) + "</small></span></button>";
    };
    const ent = entries.map((h) => {
      const work = h.ed.path.slice(0, -1);
      return `<button type="button" class="lb-hitrow" data-entry="${esc(keyOf(work) + "|" + h.ed.path[h.ed.path.length - 1] + "|" + h.id)}"><span class="sw" style="background:${esc(coverColor(h.ed))}"></span><span><b>${esc(h.title)}</b><small>${esc(titleOf(h.ed) + " · " + (names.get(keyOf(work)) || ""))}</small></span></button>`;
    }).join("");
    const indexed = await searchAll(q);
    if (seq !== renderSeq || view !== "home") return;
    const idx = indexed.map((h) => {
      const label = h.kind === "layer" ? zh("Note", "筆記", "笔记") : zh("Entry", "條目", "条目");
      const extra = h.text ? " · " + String(h.text).slice(0, 80) : "";
      return `<button type="button" class="lb-hitrow" data-entry="${esc(keyOf(h.work.path) + "||" + h.k)}"><span class="sw" style="background:${esc(coverColor(h.work))}"></span><span><b>${esc(h.k)}</b><small>${esc(label + " · " + titleOf(h.work) + extra)}</small></span></button>`;
    }).join("");
    body = (hits.map(rowOf).join("") + ent + idx) || `<div class="lb-empty">${esc(zh("Nothing matches.", "沒有相符的。", "没有相符的。"))}</div>`;
  } else if (rootish) {
    const works = all.filter((r) => r.meta.kind === "work").filter((w) => langOk(editionsIn(all, w.path)));
    const featuredFlag = works.filter((w) => w.body && w.body.featured);
    const featured = (featuredFlag.length ? featuredFlag : works.slice().sort((a, b) => editionsIn(all, b.path).length - editionsIn(all, a.path).length)).slice(0, 8);
    let cont = "";
    if (state.last) {
      const parts = state.last.split("/").filter(Boolean);
      const wpath = [...ROOT, ...parts];
      const st = state.works[state.last];
      const wrow = await nodeAt(wpath);
      if (wrow && st && st.pid) cont = `<button type="button" class="lb-cont" data-cont="${esc(state.last)}"><div class="tx"><small>${esc(zh("Continue reading", "繼續閱讀", "继续阅读"))}</small><b>${esc(st.label || titleOf(wrow))}</b><small>${esc(titleOf(wrow))}</small></div></button>`;
    }
    const held = [];
    for (const e of all.filter((r) => r.meta.kind === "edition" && !isSourceCopy(r))) {
      const p = await offlineOf(e.path);
      if (p.have > 0 || p.done > 0) held.push({ e, p });
    }
    const device = held.length ? `<div class="lb-sec"><span>${esc(zh("On this device", "在這部裝置上", "在这部装置上"))}</span></div>` + held.map(({ e, p }) => `<div class="lb-dev"><div class="tx"><b>${esc(titleOf(e))}</b><small>${esc((e.meta.lang || "") + " · " + fmt(p.have || sizeOf(e)) + (p.complete ? "" : " · " + (p.done || 0) + "/" + (p.files || "?")))}</small></div><button type="button" class="lb-btn sm" data-work="${esc(keyOf(e.path.slice(0, -1)))}" data-ed="${esc(e.path[e.path.length - 1])}">${esc(zh("Open", "開啟", "打开"))}</button><button type="button" class="lb-btn sm warn" data-drop="${esc(keyOf(e.path))}">${esc(zh("Remove", "移除", "移除"))}</button></div>`).join("") : "";
    const made = all.filter((r) => r.meta.kind === "edition" && !isSourceCopy(r) && r.body && r.body.made).slice().sort((a, b) => String(b.body.made).localeCompare(String(a.body.made)));
    const seenW = new Set();
    const fresh = [];
    for (const e of made) {
      const wp = e.path.slice(0, -1);
      const k = keyOf(wp);
      if (seenW.has(k)) continue;
      const w = all.find((r) => r.meta.kind === "work" && keyOf(r.path) === k);
      if (!w || !langOk(editionsIn(all, w.path))) continue;
      seenW.add(k);
      fresh.push(w);
      if (fresh.length >= 8) break;
    }
    const shelves = rows.filter((r) => r.meta.kind === "shelf");
    const shelfHtml = shelves.map((s) => {
      const ws = worksUnder(all, s.path).filter((w) => langOk(editionsIn(all, w.path)));
      if (!ws.length) return "";
      return `<div class="lb-sec"><button type="button" data-go="${esc(keyOf(s.path))}">${esc(titleOf(s))}</button><span class="sp"></span></div><div class="lb-rowx shelf">${ws.map((w) => coverHtml(w, editionsIn(all, w.path), false)).join("")}</div>`;
    }).join("");
    const feed = await recentFeed();
    if (seq !== renderSeq || view !== "home") return;
    const feedHtml = feed.length ? feed.slice(0, 8).map((r) => `<button type="button" class="lb-hitrow" data-entry="${esc(keyOf([...ROOT, ...String(r.work).split("/")]) + "||" + r.key)}"><span class="sw" style="background:${COVER[hue(r.work) % COVER.length]}"></span><span><b>${esc(r.title || r.work)}</b><small>${esc((r.kind === "edit" ? zh("Edit", "修訂", "修订") : zh("Note", "筆記", "笔记")) + " · " + (r.t || r.key))}</small></span></button>`).join("") : `<p class="lb-note">${esc(zh("Notes from people you trust show up here.", "你信任的人留下的筆記會出現在這裡。", "你信任的人留下的笔记会出现在这里。"))}</p>`;
    const tabs = `<div class="lb-tabs">${[["explore", zh("Explore", "探索", "探索")], ["shelves", zh("Shelves", "書架", "书架")], ["device", zh("On this device", "在這部裝置上", "在这部装置上")]].map(([id, label]) => `<button type="button" data-tab="${id}" class="${homeTab === id ? "on" : ""}">${esc(label)}</button>`).join("")}</div>`;
    const hero = `<header class="lb-hero"><p class="kicker">${esc(zh("Knowledge", "知識", "知识"))}</p><h1>${esc(zh("A living knowledge base", "活的知識庫", "活的知识库"))}</h1><p>${esc(zh("Works, editions, and the notes people you trust add to them.", "著作、版本，以及你信任的人加上的筆記。", "著作、版本，以及你信任的人加上的笔记。"))}</p></header>`;
    const featuredHtml = `<div class="lb-sec"><span>${esc(zh("Featured", "焦點", "焦点"))}</span></div><div class="lb-rowx">${featured.map((w) => coverHtml(w, editionsIn(all, w.path), true)).join("") || `<div class="lb-empty">${esc(zh("Nothing on the shelves yet.", "書架上還沒有著作。", "书架上还没有著作。"))}</div>`}</div>`;
    const trending = fresh.length ? `<div class="lb-sec"><span>${esc(zh("Trending", "正在流傳", "正在流传"))}</span></div><div class="lb-rowx shelf">${fresh.map((w) => coverHtml(w, editionsIn(all, w.path), false)).join("")}</div>` : "";
    const changes = `<div class="lb-sec"><span>${esc(zh("Recent changes", "最近的改動", "最近的改动"))}</span></div>${feedHtml}`;
    const deviceHtml = device || `<div class="lb-empty">${esc(zh("Nothing kept on this device yet.", "這部裝置上還沒有保存的內容。", "这部装置上还没有保存的内容。"))}</div>`;
    const shelfPane = shelfHtml || `<div class="lb-empty">${esc(zh("Nothing on the shelves yet.", "書架上還沒有著作。", "书架上还没有著作。"))}</div>`;
    const pane = homeTab === "device" ? deviceHtml : homeTab === "shelves" ? shelfPane : `${cont}${featuredHtml}${trending}${changes}`;
    body = `${hero}${tabs}${pane}`;
  } else {
    const shelves = rows.filter((r) => r.meta.kind === "shelf");
    const direct = rows.filter((r) => r.meta.kind === "work" && langOk(editionsIn(all, r.path)));
    const blocks = [];
    if (direct.length) blocks.push(`<div class="lb-rowx shelf">${direct.map((w) => coverHtml(w, editionsIn(all, w.path), false)).join("")}</div>`);
    for (const s of shelves) {
      const ws = worksUnder(all, s.path).filter((w) => langOk(editionsIn(all, w.path)));
      blocks.push(`<div class="lb-sec"><button type="button" data-go="${esc(keyOf(s.path))}">${esc(titleOf(s))}</button></div>` + (ws.length ? `<div class="lb-rowx shelf">${ws.map((w) => coverHtml(w, editionsIn(all, w.path), false)).join("")}</div>` : `<p class="lb-note">${esc(descOf(s) || zh("Open this shelf.", "打開這個書架。", "打开这个书架。"))}</p>`));
    }
    const hereTitle = names.get(keyOf(here)) || here[here.length - 1];
    header(`<div class="lb-ttl"><b>${esc(hereTitle)}</b><small>${esc(zh("Knowledge", "知識", "知识"))}</small></div>`);
    body = blocks.join("") || `<div class="lb-empty">${esc(zh("Nothing on this shelf yet.", "這個書架還沒有內容。", "这个书架还没有内容。"))}</div>`;
  }
  if (seq !== renderSeq || view !== "home") return;
  bd.innerHTML = `<div class="lb-home">${crumbHtml(here, names)}
    <input class="lb-q" id="lb-q" placeholder="${esc(zh("Search works, entries, notes", "搜尋著作、條目、筆記", "搜寻著作、条目、笔记"))}" value="${esc(q)}" autocomplete="off">
    <div class="lb-langs">${langBtns}</div>
    ${body}</div>`;
  const box = bd.querySelector("#lb-q");
  if (box) box.oninput = () => { q = box.value; focusQ = true; clearTimeout(qT); qT = setTimeout(() => { if (view === "home") showHome(); }, 160); };
  if (focusQ && box) { box.focus(); const n = box.value.length; try { box.setSelectionRange(n, n); } catch {} focusQ = false; }
}
async function showWork(path, opt) {
  const seq = ++renderSeq;
  view = "work";
  R = null;
  closeSel();
  const oldBar = root.querySelector(":scope > .lb-readbar");
  if (oldBar) oldBar.remove();
  header(`<button type="button" class="lb-ic" id="lb-back" aria-label="${esc(zh("Back", "返回", "返回"))}">${svg("back")}</button><div class="lb-ttl"><b>…</b><small></small></div>`);
  const back = container.querySelector("#lb-back");
  if (back) back.onclick = () => { here = path.slice(0, -1); if (here.length < ROOT.length) here = ROOT.slice(); showHome(); };
  bd.innerHTML = `<div class="lb-home"><div class="lb-skel tall"></div><div class="lb-skel"></div><div class="lb-skel short"></div></div>`;
  bd.onclick = null;
  try {
    const row = await nodeAt(path, { wait: 8000 });
    if (seq !== renderSeq) return;
    if (!row) return failPanel(new Error("This work is not on this device yet"), () => showWork(path, opt));
    if (row.meta.kind !== "work") return showHome();
    const kids = await kidsOf(path);
    const editionKids = kids.filter((r) => r.meta.kind === "edition");
    const preload = dedupeEditions(editionKids).filter((r) => !(r.body && (r.body.role || r.body.of || r.body.chunks || r.body.title || r.body.abbrev)));
    await Promise.all(preload.map(async (r) => {
      const body = await getJSON(r.path, 4000);
      if (body) r.body = body;
    }));
    if (seq !== renderSeq) return;
    const copies = editionKids.filter((r) => isSourceCopy(r));
    const eds = dedupeEditions(editionKids).map(asVer);
    if (opt && opt.lead) {
      const copy = copies.find((r) => r.path[r.path.length - 1] === opt.lead);
      if (copy && copy.body && copy.body.of) opt = Object.assign({}, opt, { lead: copy.body.of });
    }
    const wk = relOf(path);
    const body = row.body || {};
    W = { key: wk, path, doc: { title: titleOf(row), description: descOf(row), labels: !!body.labels, scheme: body.scheme || (row.meta && row.meta.scheme) || "", shape: body.shape || "rows", orders: Array.isArray(body.orders) ? body.orders : [], layers: Array.isArray(body.layers) ? body.layers : [] }, vers: eds, row };
    const all = await catalog().catch(() => []);
    const names = new Map(all.map((r) => [keyOf(r.path), titleOf(r)]));
    const st = state.works[wk] || {};
    let chosen = (opt && opt.lead) ? [opt.lead, ...(st.vers || []).filter((id) => id !== opt.lead)] : (st.vers || []).slice();
    chosen = chosen.filter((id) => eds.some((v) => v.id === id));
    if (opt && opt.read && chosen.length < 2) {
      const leadId = chosen[0] || opt.lead || (eds[0] && eds[0].id) || "";
      const leadEd = eds.find((v) => v.id === leadId);
      const mate = eds.find((v) => v.id !== leadId && (!leadEd || v.meta.lang !== leadEd.meta.lang)) || eds.find((v) => v.id !== leadId);
      if (leadId && !chosen.includes(leadId)) chosen.unshift(leadId);
      if (mate && !chosen.includes(mate.id)) chosen.push(mate.id);
    }
    header(`<button type="button" class="lb-ic" id="lb-back" aria-label="${esc(zh("Back", "返回", "返回"))}">${svg("back")}</button><div class="lb-ttl"><b>${esc(W.doc.title)}</b><small>${esc(zh("Work", "著作", "著作"))}</small></div>`);
    const back2 = container.querySelector("#lb-back");
    if (back2) back2.onclick = () => { here = path.slice(0, -1); if (here.length < ROOT.length) here = ROOT.slice(); showHome(); };
    const paint = async () => {
      const mine = ++renderSeq;
      const groups = new Map();
      for (const v of eds) {
        const code = v.meta.lang || "";
        if (!groups.has(code)) groups.set(code, []);
        groups.get(code).push(v);
      }
      const blocks = [];
      for (const [code, list] of groups) {
        blocks.push(`<div class="lb-grp">${esc(code ? langNameOf(code, all) : zh("Language", "語言", "语言"))}</div>`);
        for (const v of list) {
          const m = v.meta;
          const off = await offlineOf(v.path);
          const on = chosen.includes(v.id);
          const lic = (m.license && (m.license.name || m.license.id)) || "";
          const stateTxt = off.complete ? zh("On this device", "在這部裝置上", "在这部装置上") : off.active ? zh("Keeping…", "保存中…", "保存中…") : "";
          const alts = (m.sources || []).map((s) => (s.title ? s.title + " · " : "") + (s.id || "")).filter(Boolean).join(", ");
          blocks.push(`<div class="lb-ed"><div class="tx"><b>${esc(m.title || m.abbrev || v.id)}${m.sub ? " · " + esc(m.sub) : ""}${m.abbrev ? " · " + esc(m.abbrev) : ""}</b><small>${esc([fmt(m.bytes || 0), lic, stateTxt].filter(Boolean).join(" · "))}</small>
            ${alts ? `<small>${esc(zh("Other sources", "其他來源", "其他来源"))}: ${esc(alts)}</small>` : ""}
            ${(off.active || off.have) && !off.complete ? `<div class="lb-bar"><i style="width:${off.total ? Math.floor(100 * off.have / off.total) : 0}%"></i></div>` : ""}</div>
            <div class="acts"><label class="lb-btn sm"><input type="checkbox" data-v="${esc(v.id)}"${on ? " checked" : ""}> ${esc(zh("Compare", "對照", "对照"))}</label>
            <button type="button" class="lb-btn sm pri" data-read="${esc(v.id)}">${esc(zh("Read", "閱讀", "阅读"))}</button>
            <button type="button" class="lb-btn sm" data-keep="${esc(v.id)}">${esc(off.active && !off.complete ? zh("Pause", "暫停", "暂停") : zh("Keep offline", "離線保存", "离线保存"))}</button>
            ${off.have || off.done ? `<button type="button" class="lb-btn sm warn" data-rm="${esc(v.id)}">${esc(zh("Remove", "移除", "移除"))}</button>` : ""}</div></div>`);
        }
      }
      if (mine !== renderSeq || view !== "work") return;
      const orders = W.doc.orders || [];
      const cur = (state.works[wk] || {}).order || "";
      const curOrder = orders.find((o) => o.id === cur);
      const tabs = orders.length ? `<div class="lb-tabs">${orders.map((o) => `<button type="button" data-ord="${esc(o.id)}" class="${o.id === cur ? "on" : ""}">${esc(textOf(o.title) || o.id)}</button>`).join("")}</div>` : "";
      const chrono = curOrder && curOrder.kind === "time" ? `<p class="lb-note">${esc(zh("Dates follow the source chronology.", "日期依來源的紀年。", "日期依来源的纪年。"))}</p>` : "";
      const credit = eds.map((v) => creditLine(v.meta)).filter(Boolean).join("<br>");
      bd.innerHTML = `<div class="lb-home">${crumbHtml(path, names)}
        <div class="lb-work">${coverHtml(row, eds, true)}<div><h1>${esc(W.doc.title)}</h1><p class="desc">${esc(W.doc.description)}</p></div></div>
        ${tabs}${chrono}
        ${blocks.join("") || `<div class="lb-empty">${esc(zh("No editions on this work yet.", "這部著作還沒有版本。", "这部著作还没有版本。"))}</div>`}
        ${credit ? `<div class="lb-lic">${credit}</div>` : ""}</div>`;
      let foot = root.querySelector(":scope > .lb-readbar");
      if (!foot) { foot = document.createElement("div"); foot.className = "lb-readbar"; root.appendChild(foot); }
      foot.innerHTML = `<button type="button" class="lb-btn pri" id="lb-compare">${esc(zh("Compare editions", "對照版本", "对照版本"))}</button>`;
      foot.querySelector("#lb-compare").onclick = () => {
        if (chosen.length < 2) return toast(zh("Pick at least two editions.", "至少選兩個版本。", "至少选两个版本。"));
        openRead(chosen, (state.works[wk] || {}).pid || "");
      };
    };
    await paint();
    if (opt && opt.read && chosen.length) return openRead(chosen, opt.ref || "");
    bd.onclick = async (e) => {
      const ord = e.target.closest("[data-ord]");
      const label = e.target.closest && e.target.closest("label");
      const box = (e.target.matches && e.target.matches("input[data-v]")) ? e.target : (label && label.querySelector("input[data-v]"));
      const readB = e.target.closest("[data-read]");
      const keepB = e.target.closest("[data-keep]");
      const rm = e.target.closest("[data-rm]");
      if (ord) {
        const id = ord.dataset.ord;
        const now = (state.works[wk] || {}).order || "";
        state.works[wk] = Object.assign({}, state.works[wk], { order: now === id ? "" : id });
        saveStateSoon();
        await paint();
        return;
      }
      if (box) {
        if (e.target !== box) { e.preventDefault(); box.checked = !box.checked; }
        const id = box.dataset.v;
        chosen = box.checked ? (chosen.includes(id) ? chosen : chosen.concat(id)) : chosen.filter((x) => x !== id);
        return;
      }
      if (readB) {
        const id = readB.dataset.read;
        const leadEd = eds.find((v) => v.id === id);
        const mate = eds.find((v) => v.id !== id && (!leadEd || v.meta.lang !== leadEd.meta.lang));
        openRead([id, mate && mate.id].filter(Boolean), (state.works[wk] || {}).pid || "");
        return;
      }
      if (keepB) {
        const ed = eds.find((x) => x.id === keepB.dataset.keep);
        const off = await offlineOf(ed.path);
        if (off.active && !off.complete) await kernel.call("pkg.pause", { path: ed.path }).catch((err) => toast(errText(err)));
        else await keep(ed.path).catch((err) => toast(errText(err)));
        await paint();
        return;
      }
      if (rm) {
        const ed = eds.find((x) => x.id === rm.dataset.rm);
        await dropOffline(ed.path).catch((err) => toast(errText(err)));
        await paint();
      }
    };
  } catch (e) {
    if (seq !== renderSeq) return;
    failPanel(e, () => showWork(path, opt));
  }
}
async function openRead(ids, ref) {
  if (!W) return;
  const vers = ids.map((id) => W.vers.find((v) => v.id === id)).filter(Boolean);
  if (!vers.length) return toast(zh("Pick at least one edition.", "至少選一個版本。", "至少选一个版本。"));
  R = { work: W, vers, pid: "", focus: "", ref: ref || "" };
  view = "read";
  state.last = W.key;
  state.works[W.key] = Object.assign({}, state.works[W.key], { vers: vers.map((v) => v.id) });
  await renderPage();
}
async function fixPid() {
  const t = await toc(R.vers[0]);
  if (!R.pid && R.ref) R.pid = pageFromRef(R.ref, t);
  if (t.byId.has(R.pid)) return t;
  const via = (t.alias[R.pid] || [])[0];
  R.pid = via && t.byId.has(via) ? via : (t.leaves.find((l) => pre(l.id) === pre(R.pid)) || t.leaves[0] || {}).id;
  return t;
}
function readerHeader(title, sub) {
  const abbrs = R.vers.map((v) => v.meta.abbrev || v.id).join(" + ");
  header(`<button type="button" class="lb-ic" id="lb-back" aria-label="${esc(zh("Back", "返回", "返回"))}">${svg("back")}</button>
    <button type="button" class="lb-ttl" id="lb-toc" aria-label="${esc(zh("Contents", "目錄", "目录"))}"><b>${esc(title)}</b><small>${esc(sub)}</small></button>
    <button type="button" class="lb-ic txt" id="lb-vers" aria-label="${esc(zh("Editions", "版本", "版本"))}">${svg("cols")}<span>${esc(abbrs)}</span></button>
    <button type="button" class="lb-ic" id="lb-order" aria-label="${esc(zh("Reading order", "閱讀次序", "阅读次序"))}">${svg("order")}</button>
    <button type="button" class="lb-ic" id="lb-find" aria-label="${esc(zh("Search", "搜尋", "搜寻"))}">${svg("search")}</button>
    <button type="button" class="lb-ic" id="lb-aa" aria-label="${esc(zh("Text size", "文字大小", "文字大小"))}">Aa</button>
    <button type="button" class="lb-ic" id="lb-marks" aria-label="${esc(zh("Bookmarks", "書籤", "书签"))}">${svg("mark")}</button>`);
  container.querySelector("#lb-back").onclick = () => { saveStateSoon(); showWork(R.work.path); };
  container.querySelector("#lb-toc").onclick = tocSheet;
  container.querySelector("#lb-vers").onclick = editionsSheet;
  container.querySelector("#lb-order").onclick = orderSheet;
  container.querySelector("#lb-find").onclick = searchSheet;
  container.querySelector("#lb-aa").onclick = aaPop;
  container.querySelector("#lb-marks").onclick = marksSheet;
}
function creditLine(meta) {
  const v = meta || {};
  const l = v.license || {};
  const bits = [l.name || l.id || "", l.note || "", v.attribution || ""].filter(Boolean);
  if (!bits.length) return "";
  return `${esc(v.abbrev || "")} — ${esc(v.title || "")}: ${esc(bits.join(" · "))}`;
}
function notesBlock(res) {
  const rows = [];
  const seen = new Set();
  for (const r of (res && res.rows) || []) {
    for (const list of r.cells || []) for (const u of list || []) {
      for (const b of Object.values(u.layers || {})) {
        for (const x of b.items || []) {
          const kind = x.kind || b.kind || "note";
          if (kind === "morph" || kind === "heading") continue;
          const t = x.t || "";
          const link = x.k || "";
          const id = kind + "\n" + t + "\n" + link;
          if (seen.has(id)) continue;
          seen.add(id);
          rows.push({ k: r.k, kind, t, link });
        }
      }
    }
  }
  if (!rows.length) return "";
  const label = (kind) => kind === "edit" ? zh("Edit", "修訂", "修订") : kind === "link" ? zh("Link", "連結", "链接") : zh("Note", "筆記", "笔记");
  return `<div class="lb-notes"><h3>${esc(zh("Notes and links", "筆記與連結", "笔记与链接"))}</h3>${rows.slice(0, 40).map((r) => `<button type="button" class="row" data-kjump="${esc(r.k)}"${r.link ? ` data-link="${esc(r.link)}"` : ""}><b>${esc(label(r.kind))}</b>${esc(r.t)}</button>`).join("")}</div>`;
}
function layerBits(u) {
  const L = u.layers || {};
  let head = "", notes = "", links = "", morph = "";
  for (const b of Object.values(L)) {
    for (const x of b.items || []) {
      const kind = x.kind || b.kind || "note";
      if (kind === "heading") head += `<div class="h">${esc(x.t || "")}</div>`;
      else if (kind === "morph") morph += `<div class="morph">${esc([x.w, x.l, x.m, x.s].filter(Boolean).join(" · "))}</div>`;
      else if (kind === "xref" || kind === "link" || x.k) links += `<button type="button" class="fn" data-link="${esc(x.k || "")}" title="${esc(zh("Link", "連結", "链接"))}">†</button>`;
      else notes += `<button type="button" class="fn" title="${esc(kind === "edit" ? zh("Edit", "修訂", "修订") : zh("Note", "筆記", "笔记"))}">${kind === "edit" ? "‡" : "†"}</button>`;
    }
  }
  links += (u.links || []).map((x) => `<button type="button" class="fn" data-link="${esc(x.k || "")}">${esc(x.t || x.k || "")}</button>`).join(" ");
  return { head, notes, links, morph };
}
async function mapsFor(vers) {
  const maps = {};
  if (!R || !R.work) return maps;
  const ids = [...new Set(vers.map((v) => v.meta && v.meta.map).filter(Boolean))];
  for (const id of ids) {
    const body = await getJSON([...R.work.path, ".maps", id]).catch(() => undefined);
    if (body) maps[id] = body;
  }
  return maps;
}
async function bagsFor(pageId) {
  const bags = [];
  const take = async (path, idHint, weight) => {
    const body = await getJSON(path).catch(() => undefined);
    if (!body || typeof body !== "object") return;
    if (body.scope === "community" && !(weight > 0)) {
      const ins = await kernel.db.inspect(path).catch(() => null);
      const ok = ins && ((ins.own && ins.own.hash) || (ins.community && ins.community.length));
      if (!ok) return;
    }
    const id = body.id || idHint;
    const on = layerOn(id, body.kind || "note");
    let entries = {};
    if (on) {
      if (body.entries) entries = body.entries;
      else {
        const listed = Array.isArray(body.chunks) ? body.chunks.find((c) => c.id === pageId) : null;
        if (listed) await claimListed([...path, ".pkg", "c", pageId], listed);
        const chunk = await getJSON([...path, ".pkg", "c", pageId]).catch(() => undefined);
        entries = (chunk && chunk.entries) || {};
      }
    }
    bags.push({ id, kind: body.kind || "note", title: textOf(body.title) || id, entries, off: !on, weight: weight == null ? 1 : weight });
  };
  for (const v of R.vers) for (const id of v.meta.layers || []) await take([...v.path, ".layers", id], id, 1);
  for (const name of await children([...R.work.path, ".overlays"])) {
    if (!name || name.startsWith(".")) continue;
    const weight = await trustWeight(name);
    if (weight <= 0) continue;
    await take([...R.work.path, ".overlays", name], name, weight);
  }
  return bags;
}
async function trustWeight(pub) {
  const me = kernel.id && kernel.id.pubHex;
  if (pub && me && String(pub).toLowerCase() === String(me).toLowerCase()) return 5;
  try {
    const map = kernel.trust && kernel.trust.impressions ? await kernel.trust.impressions([pub]) : null;
    const row = map && map[String(pub || "").toLowerCase()];
    if (row && row.level) return row.level;
  } catch { /* strangers stay at zero */ }
  return 0;
}
async function writeOverlay(kind, entryKey, text, link) {
  const pub = kernel.id && kernel.id.pubHex;
  if (!pub || !R || !text) return;
  const path = [...R.work.path, ".overlays", pub];
  const prev = await kernel.db.resolveJSON(path).catch(() => null);
  const claim = overlayClaim(pub, R.work.path, entryKey, kind, text, link, prev);
  await kernel.db.writeJSON(claim.path, claim.body, { kind: "layer", name: "Notes" });
}
async function searchAll(qtext) {
  const terms = [...new Set(termsOf(qtext))].slice(0, 6);
  if (!terms.length) return [];
  const hits = [];
  const all = await catalog();
  for (const w of all.filter((r) => r.meta.kind === "work")) {
    if (hits.length >= 40) break;
    const ids = [...new Set(terms.map(shardOf))];
    const shards = new Map();
    await Promise.all(ids.map(async (id) => {
      const body = await kernel.db.resolveJSON([...w.path, ".pkg", "ix", id]).catch(() => null);
      if (!body) kernel.call("net.need", [[...w.path, ".pkg", "ix", id], { bundledMs: 0 }]).catch(() => {});
      shards.set(id, body);
    }));
    const score = new Map();
    for (const term of terms) {
      const body = shards.get(shardOf(term));
      for (const k of (body && body.terms && body.terms[term]) || []) score.set(k, (score.get(k) || 0) + 1);
    }
    for (const [k, n] of score) hits.push({ work: w, k, n, kind: "entry" });
    for (const pub of await children([...w.path, ".overlays"])) {
      if (!pub || pub.startsWith(".")) continue;
      const weight = await trustWeight(pub);
      if (weight <= 0) continue;
      const body = await kernel.db.resolveJSON([...w.path, ".overlays", pub]).catch(() => null);
      const entries = body && body.entries || {};
      for (const [k, items] of Object.entries(entries)) {
        const text = (Array.isArray(items) ? items : [items]).map((x) => (x && x.t) || "").join(" ");
        if (!terms.some((t) => fold(text + " " + k).includes(t))) continue;
        hits.push({ work: w, k, n: 1, kind: "layer", text, weight });
      }
    }
  }
  hits.sort((a, b) => b.n - a.n);
  return hits.slice(0, 40);
}
async function recentFeed() {
  const me = kernel.id && kernel.id.pubHex;
  const rows = [];
  const all = await catalog();
  for (const w of all.filter((r) => r.meta.kind === "work")) {
    for (const pub of await children([...w.path, ".overlays"])) {
      if (!pub || pub.startsWith(".")) continue;
      const weight = await trustWeight(pub);
      if (weight <= 0) continue;
      const path = [...w.path, ".overlays", pub];
      const body = await kernel.db.resolveJSON(path).catch(() => null);
      const claims = await kernel.ledger.at(path).catch(() => []);
      const at = claims.reduce((n, c) => Math.max(n, Number(c.ts) || 0), 0);
      const entries = body && body.entries || {};
      for (const [k, items] of Object.entries(entries)) {
        const list = Array.isArray(items) ? items : [items];
        const last = list[list.length - 1] || {};
        rows.push({ pub, weight, at: last.at || at, key: k, t: last.t || "", kind: last.kind || "note", work: relOf(w.path), title: titleOf(w) });
      }
    }
  }
  return feedOf({ me, layers: rows, trust: Object.fromEntries(rows.map((r) => [String(r.pub).toLowerCase(), r.weight])) });
}
async function currentOrder() {
  const id = (state.works[R.work.key] || {}).order || "";
  if (!id || id === "edition") return null;
  if (String(id).startsWith("mine:")) {
    const rec = (privOrders[R.work.key] || []).find((o) => "mine:" + o.id === id);
    if (!rec) return null;
    return { id, body: { id: rec.id, kind: "list", title: rec.title, nodes: (rec.pages || []).map((p) => ({ id: p.id || p, t: p.t || p.id || p })) } };
  }
  const body = await getJSON([...R.work.path, ".orders", id]).catch(() => undefined);
  return body ? { id, body } : null;
}
async function navLeaves(t) {
  const order = await currentOrder();
  if (!order) return t.leaves;
  return flattenOrder(order.body).map((l) => {
    const id = pageFromRef(l.id, t) || "";
    return Object.assign({}, l, { id, t: l.t || id });
  }).filter((l) => l.id);
}
function articleHtml(res) {
  const page = (res.cols[0] && res.cols[0].pages[0]) || {};
  const facts = Array.isArray(page.facts) ? page.facts : [];
  const factHtml = facts.length ? `<div class="lb-facts">${facts.map((f) => `<b>${esc(f.k)}</b><span>${esc(f.v)}</span>`).join("")}</div>` : "";
  const secs = [];
  const body = [];
  for (const r of res.rows) {
    const u = r.cells[0] && r.cells[0][0];
    if (!u) continue;
    const bits = layerBits(u);
    if (u.s === "section") {
      secs.push(`<button type="button" data-jump="${esc(r.k)}">${paintUnit(u.t)}</button>`);
      body.push(`<h2 data-k="${esc(r.k)}">${paintUnit(u.t)}</h2>`);
    } else {
      body.push(`<p data-k="${esc(r.k)}">${bits.head}${paintUnit(u.t)} ${bits.links}${bits.notes}</p>${bits.morph}`);
    }
  }
  return `<div class="lb-art">${factHtml}${secs.length ? `<div class="lb-secs">${secs.join("")}</div>` : ""}${body.join("")}</div>`;
}
async function renderTimeline() {
  const order = await currentOrder();
  if (!order || order.body.kind !== "time") { R.surface = ""; return renderPage(); }
  const leaves = flattenOrder(order.body);
  const bands = order.body.bands && order.body.bands.length ? order.body.bands : [...new Set(leaves.map((l) => l.band).filter(Boolean))].map((id) => ({ id, t: id }));
  readerHeader(textOf(order.body.title) || zh("Timeline", "時序", "时序"), R.work.doc.title || "");
  bd.innerHTML = `<div class="lb-home"><p class="lb-note">${esc(zh("Each band is a stretch of time. Open one to start reading there.", "每一段是一段時間。打開一段，從那裡開始讀。", "每一段是一段时间。打开一段，从那里开始读。"))}</p><p class="lb-note">${esc(zh("Dates follow the source chronology.", "日期依來源的紀年。", "日期依来源的纪年。"))}</p>${bands.map((b) => {
    const n = leaves.filter((l) => l.band === b.id).length;
    const unit = textOf(b.unit);
    const span = textOf(b.span);
    const title = textOf(b.t) || b.id;
    const counted = unit ? n + " " + (n === 1 && unit.endsWith("s") ? unit.slice(0, -1) : unit) : String(n);
    return `<button type="button" class="lb-band" data-band="${esc(b.id)}"><b>${esc(span ? title + " · " + span : title)}</b><small>${esc(counted)}</small></button>`;
  }).join("") || `<div class="lb-empty">${esc(zh("This order has no time bands.", "這個次序沒有時間分段。", "这个次序没有时间分段。"))}</div>`}</div>`;
  bd.onclick = async (e) => {
    const b = e.target.closest("[data-band]");
    if (!b) return;
    const first = leaves.find((l) => l.band === b.dataset.band);
    if (!first) return;
    const t = await toc(R.vers[0]).catch(() => null);
    const id = t && pageFromRef(first.id, t);
    R.surface = "";
    if (id) goPage(id);
    else toast("Not in the lead edition");
  };
}
async function openLink(k) {
  const raw = String(k || "");
  const bar = raw.indexOf("|");
  if (bar >= 0) {
    const workRel = raw.slice(0, bar);
    const key = raw.slice(bar + 1);
    const segs = workRel.split("/").filter(Boolean);
    const path = segs[0] === "hub" ? segs : [...ROOT, ...segs];
    return showWork(path, { read: true, ref: key });
  }
  const t = await toc(R.vers[0]).catch(() => null);
  if (!t) return;
  const page = pageFromRef(raw, t);
  if (!page) return toast(zh("That entry is not in this edition", "這個條目不在這個版本裡", "这个条目不在这个版本里"));
  R.focus = raw;
  goPage(page);
}
async function orderSheet() {
  const cur = (state.works[R.work.key] || {}).order || "edition";
  const shipped = (R.work.doc.orders || []).map((o) => ({ id: o.id, t: textOf(o.title) || o.id, kind: o.kind }));
  const mine = (privOrders[R.work.key] || []).map((o) => ({ id: "mine:" + o.id, t: o.title || "My order" }));
  const rows = [{ id: "edition", t: zh("This edition", "這個版本", "这个版本") }, ...shipped, ...mine];
  const el = sheet(zh("Reading order", "閱讀次序", "阅读次序"), `<div class="lb-list">${rows.map((r) => `<button type="button" data-ord="${esc(r.id)}">${esc(r.t)}${r.id === cur ? " · " + esc(zh("now", "現在", "现在")) : ""}</button>`).join("")}</div>
    <div class="lb-sheet-ft"><button type="button" class="lb-btn" id="lb-earlier">${esc(zh("Earlier", "更早", "更早"))}</button><button type="button" class="lb-btn" id="lb-later">${esc(zh("Later", "更晚", "更晚"))}</button><button type="button" class="lb-btn" id="lb-saveord">${esc(zh("Save private", "存成私人次序", "存成私人次序"))}</button><button type="button" class="lb-btn pri" id="lb-timeb">${esc(zh("Timeline", "時序", "时序"))}</button></div>`);
  const pick = async (id) => {
    state.works[R.work.key] = Object.assign({}, state.works[R.work.key], { order: id === "edition" ? "" : id });
    saveStateSoon();
    const order = id && id !== "edition" ? await getJSON([...R.work.path, ".orders", id]).catch(() => null) : null;
    el.close();
    if (order && order.kind === "time") { R.surface = "time"; renderPage(); }
    else { R.surface = ""; renderPage(); }
  };
  for (const b of el.querySelectorAll("[data-ord]")) b.onclick = () => pick(b.dataset.ord);
  el.querySelector("#lb-timeb").onclick = async () => {
    const order = await currentOrder();
    el.close();
    if (!order || order.body.kind !== "time") return toast(zh("Choose a chronological order first", "先選一個紀年次序", "先选一个纪年次序"));
    R.surface = "time";
    renderPage();
  };
  el.querySelector("#lb-saveord").onclick = async () => {
    const t = await toc(R.vers[0]).catch(() => null);
    if (!t) return;
    const leaves = await navLeaves(t);
    const id = "o" + Date.now().toString(36);
    const rec = { id, title: "My order", pages: leaves.map((l) => ({ id: l.id, t: leafTitle(l) || l.t || l.id })) };
    privOrders[R.work.key] = [rec, ...(privOrders[R.work.key] || [])].slice(0, 20);
    await kernel.db.writeJSON(ORDERS, privOrders);
    state.works[R.work.key] = Object.assign({}, state.works[R.work.key], { order: "mine:" + id });
    saveStateSoon();
    el.close();
    toast(zh("Private order saved", "已存私人次序", "已存私人次序"));
    renderPage();
  };
  const nudge = async (dir) => {
    const id = (state.works[R.work.key] || {}).order || "";
    if (!id.startsWith("mine:")) return toast(zh("Save a private order first", "請先存一個私人次序", "请先存一个私人次序"));
    const list = privOrders[R.work.key] || [];
    const rec = list.find((o) => "mine:" + o.id === id);
    if (!rec) return;
    const i = (rec.pages || []).findIndex((p) => (p.id || p) === R.pid);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= rec.pages.length) return;
    const tmp = rec.pages[i];
    rec.pages[i] = rec.pages[j];
    rec.pages[j] = tmp;
    await kernel.db.writeJSON(ORDERS, privOrders);
    toast(dir < 0 ? zh("Moved earlier", "已提前", "已提前") : zh("Moved later", "已延後", "已延后"));
  };
  el.querySelector("#lb-earlier").onclick = () => nudge(-1);
  el.querySelector("#lb-later").onclick = () => nudge(1);
}
function viewWidth() {
  const w = container.clientWidth || 0;
  if (w > 0) return w;
  return window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 0;
}
function useLines() {
  if (!R || R.vers.length < 2) return false;
  if (prefs.layout === "lines") return true;
  const width = viewWidth();
  if (width < 640) return true;
  if (prefs.layout === "cols") return false;
  return width > 0 && width / R.vers.length < 220;
}
async function renderPage() {
  const seq = ++renderSeq;
  closeSel();
  applyPrefs();
  const oldBar = root.querySelector(":scope > .lb-readbar");
  if (oldBar) oldBar.remove();
  readerHeader(R.work.doc.title || "", R.vers.map((v) => v.meta.abbrev || v.id).join(" + "));
  if (R.surface === "time") return renderTimeline();
  bd.innerHTML = `<div class="lb-page"><div class="lb-wrap"><div class="lb-h1">${esc(R.work.doc.title || "")}</div><div class="lb-skel"></div><div class="lb-skel"></div><div class="lb-skel short"></div><div class="lb-fetch"></div><p class="lb-note">${esc(zh("Fetching the first part…", "正在取回開頭…", "正在取回开头…"))}</p></div></div>`;
  let t, res;
  try {
    t = await fixPid();
    if (seq !== renderSeq) return;
    const early = leafTitle(t.byId.get(R.pid));
    readerHeader(early || R.work.doc.title || "", (R.work.doc.title || "") + " · " + R.vers.map((v) => v.meta.abbrev || v.id).join(" + "));
    const h1 = bd.querySelector(".lb-h1");
    if (h1 && early) h1.textContent = early;
    const note = bd.querySelector(".lb-note");
    if (note) note.textContent = zh("Fetching this part…", "正在取回這一部分…", "正在取回这一部分…");
    const maps = await mapsFor(R.vers);
    res = await align(R.vers, R.pid, { maps });
    const bags = await bagsFor(R.pid);
    for (const col of res.cols) col.units = col.units.map((u) => withLayers(u, bags));
    for (const r of res.rows) r.cells = r.cells.map((list) => list.map((u) => withLayers(u, bags)));
  }
  catch (e) {
    if (seq !== renderSeq) return;
    failPanel(e, renderPage);
    return;
  }
  if (seq !== renderSeq) return;
  const leaf = t.byId.get(R.pid);
  const title = leafTitle(leaf);
  const seqLeaves = await navLeaves(t);
  const at = seqLeaves.findIndex((l) => l.id === R.pid);
  const curSeq = at >= 0 ? seqLeaves[at] : null;
  const era = curSeq && typeof curSeq.ts === "number" ? " · " + formatEraTs(curSeq.ts) : "";
  readerHeader(title, (R.work.doc.title || "") + era + " · " + R.vers.map((v) => v.meta.abbrev || v.id).join(" + "));
  const n = R.vers.length;
  const lines = useLines();
  laid = lines;
  root.classList.toggle("lines", lines);
  root.style.setProperty("--lb-n", lines ? 1 : n);
  const labels = !!R.work.doc.labels;
  const wk = R.work.key;
  const otherTitles = await Promise.all(res.cols.map(async (col) => {
    if (col.err) return zh("Not here yet", "還沒到", "还没到");
    if (!col.pages.length) return zh("Not in this edition", "不在這個版本", "不在这个版本");
    const ct = await toc(col.ver).catch(() => null);
    return col.pages.map((p) => p.t || leafTitle(ct && ct.byId.get(p.id))).join(" · ");
  }));
  if (seq !== renderSeq) return;
  const head = n > 1 ? `<div class="lb-row head">${res.cols.map((col, i) => `<div><b>${esc(col.ver.meta.abbrev || col.ver.id)}</b><small>${esc(otherTitles[i])}</small></div>`).join("")}</div>` : "";
  const cell = (col, list, ci) => {
    const v = col.ver.meta;
    const attrs = `lang="${esc(v.lang || "")}" dir="${esc(v.dir || "ltr")}"`;
    const tag = `<i class="tag">${esc(v.abbrev || col.ver.id)}</i>`;
    if (!list.length) return `<div class="lb-cell gap" ${attrs}>${tag}${col.err ? "…" : "—"}</div>`;
    return `<div class="lb-cell" ${attrs}>${list.map((u) => {
      const lab = u.n || tail(u.k);
      const num = labels ? `<span class="n">${esc(u.s === "title" && !u.n ? "¶" : lab)}</span>` : "";
      const bits = layerBits(u);
      const fn = (u.f || []).map((f, i) => `<button type="button" class="fn" title="${esc(f)}">${i ? "‡" : "†"}</button>`).join("") + bits.notes;
      return `${u.h ? `<div class="h">${esc(u.h)}</div>` : ""}${bits.head}${tag}${num}<span class="${u.s === "section" ? "h" : (u.s === "title" ? "ttl" : "")}">${paintUnit(u.t)}</span>${fn}${bits.links}${bits.morph}`;
    }).join(" ")}</div>`;
  };
  const rows = res.rows.map((r) => {
    const m = markOf(wk, r.k);
    const cls = ["lb-row", r.extra ? "extra" : "", m && m.hl != null ? "hl" + m.hl : "", m && m.mark ? "mk" : ""].filter(Boolean).join(" ");
    return `<div class="${cls}" data-k="${esc(r.k)}">${res.cols.map((col, ci) => cell(col, r.cells[ci], ci)).join("")}</div>`;
  }).join("");
  const srcs = res.cols.flatMap((col) => col.pages.filter((p) => p.src).map((p) => `<a data-url="${esc(p.src)}">${esc(p.t || p.src)}</a> (${esc(col.ver.meta.abbrev || col.ver.id)})`));
  const lic = res.cols.map((col) => creditLine(col.ver.meta)).filter(Boolean).join("<br>");
  const prev = at > 0 ? seqLeaves[at - 1] : null;
  const next = at >= 0 ? seqLeaves[at + 1] : null;
  const article = R.work.doc.shape === "article" && n < 2;
  const mainHtml = article ? articleHtml(res) : `${head}${rows || `<div class="lb-empty">${esc(zh("This page is empty.", "這一頁是空的。", "这一页是空的。"))}</div>`}`;
  bd.innerHTML = `<div class="lb-page"><div class="lb-wrap"><div class="lb-h1">${esc(title)}</div>
    ${srcs.length ? `<div class="lb-src">${esc(zh("Source", "來源", "来源"))}: ${srcs.join(" · ")}</div>` : ""}
    ${mainHtml}${notesBlock(res)}</div>
    <div class="lb-nav"><button type="button" data-go="${esc(prev ? prev.id : "")}" ${prev ? "" : "disabled"}>${svg("prev")}<span>${esc(prev ? leafTitle(prev) : "")}</span></button>
      <button type="button" class="nx" data-go="${esc(next ? next.id : "")}" ${next ? "" : "disabled"}><span>${esc(next ? leafTitle(next) : "")}</span>${svg("next")}</button></div>
    ${lic ? `<div class="lb-lic">${lic}</div>` : ""}</div>`;
  bd._align = res;
  for (const b of bd.querySelectorAll("[data-go]")) b.onclick = () => { if (b.dataset.go) goPage(b.dataset.go); };
  for (const a of bd.querySelectorAll("[data-url]")) a.onclick = (e) => { e.preventDefault(); kernel.call("device.openUrl", [a.dataset.url]).catch((err) => toast(errText(err))); };
  for (const b of bd.querySelectorAll(".lb-notes .row")) b.onclick = (e) => {
    e.stopPropagation();
    if (b.dataset.link) { openLink(b.dataset.link); return; }
    const el = bd.querySelector(`[data-k="${CSS.escape(b.dataset.kjump)}"]`);
    if (el) el.scrollIntoView({ block: "start" });
  };
  for (const b of bd.querySelectorAll(".fn")) b.onclick = (e) => {
    e.stopPropagation();
    if (b.dataset.link) { openLink(b.dataset.link); return; }
    if (b.title) toast(b.title, 6000);
  };
  for (const b of bd.querySelectorAll("[data-jump]")) b.onclick = () => {
    const el = bd.querySelector(`[data-k="${CSS.escape(b.dataset.jump)}"]`);
    if (el) el.scrollIntoView({ block: "start" });
  };
  for (const r of bd.querySelectorAll(".lb-row[data-k]")) r.onclick = () => selectRow(r, res);
  state.works[wk] = Object.assign({}, state.works[wk], { vers: R.vers.map((v) => v.id), pid: R.pid, label: title });
  saveStateSoon();
  if (next) {
    for (const v of R.vers) {
      const ct = v === R.vers[0] ? t : await toc(v).catch(() => null);
      if (!ct) continue;
      const nowId = ct.byId.has(R.pid) ? R.pid : (pageFromRef(R.pid, ct) || "");
      const nextId = ct.byId.has(next.id) ? next.id : (pageFromRef(next.id, ct) || "");
      const leafNow = nowId && ct.byId.get(nowId);
      const leafNext = nextId && ct.byId.get(nextId);
      if (!leafNext || !leafNext.c || (leafNow && leafNow.c === leafNext.c)) continue;
      const spec = (v.meta.chunks || []).find((c) => c.id === leafNext.c);
      const segs = [...v.path, ".pkg", "c", leafNext.c];
      const go = () => kernel.call("net.need", [segs]).catch(() => {});
      if (spec) claimListed(segs, spec).then(go).catch(() => {});
      else go();
    }
  }
  const focus = R.focus;
  R.focus = "";
  R.ref = "";
  const row = focus && [...bd.querySelectorAll(".lb-row[data-k]")].find((x) => x.dataset.k === focus);
  if (row) {
    const sticky = bd.querySelector(".lb-row.head");
    bd.scrollTop = Math.max(0, row.getBoundingClientRect().top - bd.getBoundingClientRect().top + bd.scrollTop - (sticky ? sticky.offsetHeight : 0) - 24);
    row.classList.add("flash");
  } else bd.scrollTop = 0;
}
function goPage(id) { R.pid = id; R.focus = ""; renderPage(); }

function closeSel() {
  sel = null;
  for (const el of root.querySelectorAll(".lb-sel")) el.remove();
  for (const r of bd.querySelectorAll(".lb-row.on")) r.classList.remove("on");
}
function selectRow(rowEl, res) {
  const k = rowEl.dataset.k;
  if (sel && sel.k === k) return closeSel();
  closeSel();
  rowEl.classList.add("on");
  const r = res.rows.find((x) => x.k === k);
  sel = { k, row: r, el: rowEl };
  const label = labelOf(k, r);
  const m = markOf(R.work.key, k);
  const bar = document.createElement("div");
  bar.className = "lb-sel";
  bar.innerHTML = `<b title="${esc(label)}">${esc(label)}</b>
    <button type="button" class="lb-ic${m && m.mark ? " on" : ""}" data-s="mark" aria-label="Bookmark">${svg("mark")}</button>
    ${HL.map((c, i) => `<button type="button" class="dot${m && m.hl === i ? " on" : ""}" data-hl="${i}" style="background:${c}" aria-label="Highlight ${i + 1}"></button>`).join("")}
    <button type="button" class="lb-ic" data-s="note">${esc(zh("Add a note", "加一則筆記", "加一则笔记"))}</button>
    <button type="button" class="lb-ic" data-s="edit">${esc(zh("Suggest an edit", "建議修改", "建议修改"))}</button>
    <button type="button" class="lb-ic" data-s="link">${esc(zh("Link", "連結", "链接"))}</button>
    <button type="button" class="lb-ic" data-s="clear" aria-label="Clear highlight">${svg("close")}</button>
    <button type="button" class="lb-ic" data-s="copy">${esc(zh("Copy", "複製", "复制"))}</button>`;
  root.appendChild(bar);
  bar.querySelector('[data-s="mark"]').onclick = () => setMark(k, r, label, { mark: !(m && m.mark) });
  for (const d of bar.querySelectorAll("[data-hl]")) d.onclick = () => setMark(k, r, label, { hl: Number(d.dataset.hl) });
  bar.querySelector('[data-s="clear"]').onclick = () => setMark(k, r, label, { hl: null });
  const askLayer = (kind) => {
    const title = kind === "edit" ? zh("Suggest an edit", "建議修改", "建议修改") : kind === "link" ? zh("Link an entry", "連結一個條目", "链接一个条目") : zh("Add a note", "加一則筆記", "加一则笔记");
    const el = sheet(title, `<div class="lb-f"><label>${esc(kind === "edit" ? zh("Suggested text", "建議的文字", "建议的文字") : zh("Note", "筆記", "笔记"))}</label><textarea class="lb-in" id="lb-nt" rows="4"></textarea></div>${kind === "link" ? `<div class="lb-f"><label>${esc(zh("Entry key", "條目鍵", "条目键"))}</label><input class="lb-in" id="lb-nk" placeholder="work/path|entry.key"></div>` : ""}`, `<button type="button" class="lb-btn pri" id="lb-nsave">${esc(zh("Save", "儲存", "保存"))}</button>`);
    el.querySelector("#lb-nsave").onclick = async () => {
      const text = el.querySelector("#lb-nt").value.trim();
      const link = kind === "link" && el.querySelector("#lb-nk") ? el.querySelector("#lb-nk").value.trim() : "";
      if (!text) return;
      try {
        await writeOverlay(kind, k, text, link);
        el.close();
        toast(zh("Saved under your name.", "已記在你的名下。", "已记在你的名下。"));
        renderPage();
      } catch (err) { toast(errText(err)); }
    };
  };
  bar.querySelector('[data-s="note"]').onclick = () => askLayer("note");
  bar.querySelector('[data-s="edit"]').onclick = () => askLayer("edit");
  bar.querySelector('[data-s="link"]').onclick = () => askLayer("link");
  bar.querySelector('[data-s="copy"]').onclick = async () => {
    const text = label + "\n" + r.cells.map((list, i) => list.length ? (R.vers[i].meta.abbrev || R.vers[i].id) + ": " + list.map((u) => u.t).join(" ") : "").filter(Boolean).join("\n");
    await kernel.call("device.copy", [text]).then(() => toast("Copied")).catch((e) => toast(errText(e)));
  };
}
function labelOf(k, r) {
  const page = container.querySelector(".lb-h1") ? container.querySelector(".lb-h1").textContent : "";
  if (!R.work.doc.labels) return page + " ¶" + tail(k);
  const u = r && r.cells[0] && r.cells[0][0];
  if (u && u.n) return page + ":" + u.n;
  return tail(k) === "0" ? page + " · title" : page + ":" + tail(k);
}
async function setMark(k, r, label, patch) {
  const wk = R.work.key;
  let m = markOf(wk, k);
  if (!m) {
    const u = r.cells.find((c) => c.length);
    m = { work: wk, k, page: R.pid, vers: R.vers.map((v) => v.id), label, text: u ? u.map((x) => x.t).join(" ").slice(0, 160) : "", mark: false, hl: null };
    marks.unshift(m);
  }
  Object.assign(m, patch, { at: Date.now() });
  if (!m.mark && m.hl == null) marks = marks.filter((x) => x !== m);
  else marks = [m, ...marks.filter((x) => x !== m)];
  const el = sel && sel.el;
  if (el) {
    for (let i = 0; i < HL.length; i++) el.classList.toggle("hl" + i, m.hl === i && marks.includes(m));
    el.classList.toggle("mk", !!m.mark && marks.includes(m));
  }
  closeSel();
  try { await saveMarks(); } catch (e) { toast(errText(e)); }
}

function formatEraTs(ts) {
  if (typeof ts !== "number" || !Number.isFinite(ts)) return "";
  const y = new Date(ts * 1000).getUTCFullYear();
  if (y <= 0) return zh(`c. ${1 - y} BCE`, `約公元前 ${1 - y} 年`, `约公元前 ${1 - y} 年`);
  return zh(`c. ${y} CE`, `約公元 ${y} 年`, `约公元 ${y} 年`);
}
async function editionsSheet() {
  if (!R || !R.work) return;
  const all = R.work.vers || [];
  let picked = R.vers.map((v) => v.id);
  const layers = R.work.doc.layers || [];
  const el = sheet(zh("Compare editions & layers", "版本對照與研究層", "版本对照与研究层"),
    `<div class="lb-f"><input class="lb-in" id="lb-eq" placeholder="${esc(zh("Filter editions (e.g. KJV, 和合本, WLC, Greek)", "篩選版本（如 和合本、KJV、WLC、希臘文）", "筛选版本（如 和合本、KJV、WLC、希腊文）"))}" autocomplete="off"></div>
    <div id="lb-elist" class="lb-list" style="max-height:46vh;overflow:auto"></div>
    ${layers.length ? `<div class="lb-sec" style="margin-top:12px">${esc(zh("Study layers", "研究層", "研究层"))}</div><div id="lb-ely">${layers.map((l) => `<label class="lb-mk" style="align-items:center;cursor:pointer"><input type="checkbox" data-ly="${esc(l.id)}" ${layerOn(l.id, l.kind || "") ? "checked" : ""} style="width:18px;height:18px"><span><b>${esc(textOf(l.title) || l.id)}</b></span></label>`).join("")}</div>` : ""}`,
    `<button type="button" class="lb-btn" id="lb-eall">${esc(zh("Work page", "著作頁", "著作页"))}</button><button type="button" class="lb-btn pri" id="lb-eapply">${esc(zh("Apply", "套用", "应用"))}</button>`);
  const paint = () => {
    const qq = fold(el.querySelector("#lb-eq").value.trim());
    const shown = all.filter((v) => !qq || fold([v.id, v.meta.abbrev, v.meta.title, v.meta.lang, v.meta.langName].join(" ")).includes(qq));
    const box = el.querySelector("#lb-elist");
    box.innerHTML = shown.map((v) => {
      const idx = picked.indexOf(v.id);
      const on = idx >= 0;
      return `<button type="button" data-vid="${esc(v.id)}" class="${on ? "cur" : ""}" style="display:flex;align-items:center;justify-content:space-between;gap:8px;${on ? "background:var(--lt-accent-soft,#e8f0fe);border-radius:8px;padding:9px 8px" : ""}">
        <span><b>${esc(v.meta.abbrev || v.id)}</b> · ${esc(v.meta.title || "")} <small style="color:var(--lt-muted)">${esc(v.meta.langName || v.meta.lang || "")}</small></span>
        <span class="lb-chip">${on ? "#" + (idx + 1) : "+"}</span></button>`;
    }).join("") || `<div class="lb-empty">${esc(zh("Nothing matches.", "沒有符合的版本。", "没有符合的版本。"))}</div>`;
    for (const b of box.querySelectorAll("[data-vid]")) b.onclick = () => {
      const id = b.dataset.vid;
      if (picked.includes(id)) { if (picked.length > 1) picked = picked.filter((x) => x !== id); }
      else picked = [...picked, id];
      paint();
    };
  };
  el.querySelector("#lb-eq").oninput = paint;
  el.querySelector("#lb-eall").onclick = () => { el.close(); showWork(R.work.path); };
  el.querySelector("#lb-eapply").onclick = () => {
    for (const box of el.querySelectorAll("[data-ly]")) {
      prefs.layers = Object.assign({}, prefs.layers, { [box.dataset.ly]: box.checked });
    }
    savePrefs();
    const vers = picked.map((id) => all.find((v) => v.id === id)).filter(Boolean);
    if (vers.length) R.vers = vers;
    el.close();
    renderPage();
  };
  paint();
}
async function tocSheet() {
  const others = R.vers.length > 1;
  const el = sheet("Contents", `${others ? `<div class="lb-f"><select class="lb-in" id="lb-tv">${R.vers.map((v, i) => `<option value="${i}">${esc(v.meta.abbrev || v.id)} — ${esc(v.meta.title || "")}</option>`).join("")}</select></div>` : ""}
    <div class="lb-f"><input class="lb-in" id="lb-tq" placeholder="${esc(zh("Filter or jump (e.g. Gen 1:1, John 3)", "篩選或跳轉（如 Gen 1:1、創 1:1）", "筛选或跳转（如 Gen 1:1、创 1:1）"))}" autocomplete="off"></div><div class="lb-toc" id="lb-tt"></div>`);
  let vi = 0;
  const parseRef = (raw, t) => {
    const m = String(raw || "").trim().match(/^(.+?)\s*[.\s]\s*(\d+)(?:\s*[:.]\s*(\d+))?$/);
    if (!m) return null;
    const bookQ = fold(m[1]), ch = m[2], vs = m[3] || "";
    const hit = t.leaves.find((l) => {
      const id = String(l.id || "");
      return (id.endsWith("." + ch) && (fold(pre(id)).startsWith(bookQ) || fold(l.trail.map((x) => x.t).join(" ")).includes(bookQ)));
    });
    return hit ? { pid: hit.id, focus: vs ? hit.id + "." + vs : "" } : null;
  };
  const paint = async () => {
    const box = el.querySelector("#lb-tt");
    const v = R.vers[vi];
    let t;
    try { t = await toc(v); } catch (e) { box.innerHTML = `<div class="lb-empty">${esc(errText(e))}</div>`; return; }
    const qq = fold(el.querySelector("#lb-tq").value.trim());
    const cur = R.pid;
    if (qq) {
      const hits = t.leaves.filter((l) => fold(leafTitle(l)).includes(qq) || fold(l.trail.map((x) => x.t).join(" ")).includes(qq)).slice(0, 300);
      box.innerHTML = `<div class="lb-list">${hits.map((l) => `<button type="button" data-p="${esc(l.id)}" class="${l.id === cur ? "cur" : ""}">${esc(leafTitle(l))}<small>${esc(l.trail.map((x) => x.t).join(" › "))}</small></button>`).join("") || `<div class="lb-empty">Nothing matches.</div>`}</div>`;
    } else {
      const has = (n, id) => (n.kids ? n.kids.some((x) => has(x, id)) : n.id === id);
      const node = (n) => {
        if (!n.kids) return `<div class="lb-list"><button type="button" data-p="${esc(n.id)}" class="${n.id === cur ? "cur" : ""}">${esc(textOf(n.t))}</button></div>`;
        const leavesOnly = n.kids.every((x) => !x.kids);
        if (leavesOnly) {
          const short = n.kids.every((x) => String(x.t).length <= 7);
          const inner = short
            ? `<div class="lb-nums">${n.kids.map((x) => `<button type="button" data-p="${esc(x.id)}" class="${x.id === cur ? "cur" : ""}">${esc(textOf(x.t))}</button>`).join("")}</div>`
            : `<div class="lb-list">${n.kids.map((x) => `<button type="button" data-p="${esc(x.id)}" class="${x.id === cur ? "cur" : ""}">${esc(x.t)}</button>`).join("")}</div>`;
          return `<details${has(n, cur) ? " open" : ""}><summary class="${has(n, cur) ? "cur" : ""}">${esc(textOf(n.t))}<small>${n.kids.length}</small></summary>${inner}</details>`;
        }
        return `<div class="lb-grp">${esc(textOf(n.t))}</div>${n.kids.map(node).join("")}`;
      };
      box.innerHTML = t.nodes.map(node).join("");
    }
    for (const b of box.querySelectorAll("[data-p]")) b.onclick = () => {
      el.close();
      if (vi) R.vers = [R.vers[vi], ...R.vers.filter((_, i) => i !== vi)];
      goPage(b.dataset.p);
    };
  };
  if (others) el.querySelector("#lb-tv").onchange = (e) => { vi = Number(e.target.value) || 0; paint(); };
  let qt = 0;
  const tq = el.querySelector("#lb-tq");
  tq.oninput = () => { clearTimeout(qt); qt = setTimeout(paint, 150); };
  tq.onkeydown = async (e) => {
    if (e.key !== "Enter") return;
    const t = await toc(R.vers[vi]).catch(() => null);
    const jump = t && parseRef(tq.value, t);
    if (jump) {
      el.close();
      if (vi) R.vers = [R.vers[vi], ...R.vers.filter((_, i) => i !== vi)];
      R.pid = jump.pid;
      R.focus = jump.focus;
      renderPage();
    }
  };
  paint();
}
function searchSheet() {
  const el = sheet("Search", `${R.vers.length > 1 ? `<div class="lb-f"><select class="lb-in" id="lb-sv">${R.vers.map((v, i) => `<option value="${i}">${esc(v.meta.abbrev || v.id)} — ${esc(v.meta.title || "")}</option>`).join("")}</select></div>` : ""}
    <div class="lb-f lb-line"><input class="lb-in" id="lb-sq" placeholder="Words to find" autocomplete="off" enterkeyhint="search"><button type="button" class="lb-btn pri" id="lb-sgo">Find</button></div>
    <div id="lb-miss"></div><div id="lb-sp" class="lb-note"></div><div class="lb-bar" id="lb-sb" hidden><i></i></div><div id="lb-sr"></div>`);
  let run = 0;
  el.onclose = () => { run++; };
  const go = async () => {
    const qq = el.querySelector("#lb-sq").value.trim();
    if (qq.length < 2) return toast("Type at least two letters");
    const my = ++run;
    const vi = el.querySelector("#lb-sv") ? Number(el.querySelector("#lb-sv").value) || 0 : 0;
    const v = R.vers[vi];
    const needle = fold(qq);
    const out = el.querySelector("#lb-sr");
    const prog = el.querySelector("#lb-sp");
    const bar = el.querySelector("#lb-sb");
    const miss = el.querySelector("#lb-miss");
    out.innerHTML = "";
    bar.hidden = false;
    let hits = 0, missN = 0, missB = 0;
    const list = v.meta.chunks || [];
    const t = await toc(v).catch(() => null);
    const mark = (s) => {
      const f = fold(s);
      const i = f.indexOf(needle);
      if (i < 0 || f.length !== s.length) return esc(s.length > 220 ? s.slice(0, 220) + "…" : s);
      const a = Math.max(0, i - 80);
      return (a ? "…" : "") + esc(s.slice(a, i)) + "<mark>" + esc(s.slice(i, i + qq.length)) + "</mark>" + esc(s.slice(i + qq.length, i + qq.length + 120)) + (i + qq.length + 120 < s.length ? "…" : "");
    };
    for (let i = 0; i < list.length; i++) {
      if (my !== run) return;
      let pages;
      try { pages = await pagesOf(v, list[i].id); }
      catch { missN++; missB += Number(list[i].size) || 0; continue; }
      const html = [];
      for (const p of pages.values()) {
        for (const u of p.u) {
          if (hits >= 300) break;
          if (!fold(u.t).includes(needle)) continue;
          hits++;
          const leaf = t && t.byId.get(p.id);
          const lab = (p.t || leafTitle(leaf) || p.id) + (R.work.doc.labels ? ":" + (u.n || tail(u.k)) : "");
          html.push(`<button type="button" class="lb-hit" data-p="${esc(p.id)}" data-k="${esc(u.k)}"><b>${esc(lab)}</b>${mark(u.t)}</button>`);
        }
      }
      if (html.length) out.insertAdjacentHTML("beforeend", html.join(""));
      prog.textContent = `${hits >= 300 ? "300+" : hits} found · ${i + 1} of ${list.length} parts`;
      bar.firstElementChild.style.width = (100 * (i + 1)) / list.length + "%";
      if (hits >= 300) break;
    }
    miss.innerHTML = missN ? `<button type="button" class="lb-btn" id="lb-dlall">Download ${esc(fmt(missB))} to search all of ${esc(v.meta.abbrev || v.id)}</button>` : "";
    const dl = miss.querySelector("#lb-dlall");
    if (dl) dl.onclick = () => keep(v.path).then(() => toast("Keeping " + (v.meta.abbrev || v.id) + " offline")).catch((e) => toast(errText(e)));
    if (!hits) out.innerHTML = `<div class="lb-empty">No matches in the parts on this device.</div>`;
  };
  el.querySelector("#lb-sgo").onclick = go;
  el.querySelector("#lb-sq").onkeydown = (e) => { if (e.key === "Enter") go(); };
  el.querySelector("#lb-sr").onclick = (e) => {
    const b = e.target.closest("[data-p]");
    if (!b) return;
    const vi = el.querySelector("#lb-sv") ? Number(el.querySelector("#lb-sv").value) || 0 : 0;
    el.close();
    if (vi) R.vers = [R.vers[vi], ...R.vers.filter((_, i) => i !== vi)];
    R.pid = b.dataset.p;
    R.focus = b.dataset.k;
    renderPage();
  };
  setTimeout(() => el.querySelector("#lb-sq").focus(), 30);
}
function aaPop() {
  if (root.querySelector(".lb-pop")) return closePop();
  const p = document.createElement("div");
  p.className = "lb-pop";
  const lay = [["auto", zh("Auto", "自動", "自动")], ["cols", zh("Side by side", "並排", "并排")], ["lines", zh("Interleaved", "交錯", "交错")]];
  p.innerHTML = `<div class="rw"><span>${esc(zh("Size", "大小", "大小"))}</span><button type="button" class="lb-btn sm" data-z="-1">A−</button><b id="lb-zs" style="min-width:32px;text-align:center">${prefs.size}</b><button type="button" class="lb-btn sm" data-z="1">A+</button></div>
    <div class="rw"><span>${esc(zh("Serif", "襯線", "衬线"))}</span><input type="checkbox" id="lb-serif"${prefs.serif ? " checked" : ""} style="width:20px;height:20px"></div>
    <div class="rw"><div class="lb-seg">${lay.map(([k, l]) => `<button type="button" data-lay="${k}" class="${prefs.layout === k ? "on" : ""}">${l}</button>`).join("")}</div></div>
    ${(R && R.work && R.work.doc.layers || []).map((l) => `<div class="rw"><span>${esc(textOf(l.title) || l.id)}</span><input type="checkbox" data-ly="${esc(l.id)}" data-kind="${esc(l.kind || "")}" ${layerOn(l.id, l.kind || "") ? "checked" : ""} style="width:22px;height:22px"></div>`).join("")}`;
  root.appendChild(p);
  for (const b of p.querySelectorAll("[data-z]")) b.onclick = () => {
    prefs.size = Math.max(12, Math.min(34, prefs.size + Number(b.dataset.z) * 2));
    p.querySelector("#lb-zs").textContent = prefs.size;
    applyPrefs();
    savePrefs();
  };
  p.querySelector("#lb-serif").onchange = (e) => { prefs.serif = e.target.checked; applyPrefs(); savePrefs(); };
  for (const box of p.querySelectorAll("[data-ly]")) box.onchange = () => {
    prefs.layers = Object.assign({}, prefs.layers, { [box.dataset.ly]: box.checked });
    savePrefs();
    closePop();
    renderPage();
  };
  for (const b of p.querySelectorAll("[data-lay]")) b.onclick = () => {
    prefs.layout = b.dataset.lay;
    savePrefs();
    closePop();
    R.focus = (state.works[R.work.key] || {}).k || "";
    renderPage();
  };
}
function marksSheet() {
  const mine = R ? marks.filter((m) => m.work === R.work.key) : marks;
  const el = sheet("Bookmarks & highlights", mine.length ? mine.map((m) => {
    const sw = m.hl != null ? HL[m.hl] : "var(--lt-accent)";
    return `<button type="button" class="lb-mk" data-mk="${esc(m.work)}" data-page="${esc(m.page || "")}" data-k="${esc(m.k)}"><span class="sw" style="background:${sw}"></span><div class="tx"><b>${esc(m.label || m.k)}</b><span>${esc(m.text || "")}</span></div></button>`;
  }).join("") : `<div class="lb-empty">Tap a line while reading to bookmark or highlight it.</div>`);
  el.onclick = (e) => {
    const b = e.target.closest("[data-mk]");
    if (!b || !R) return;
    el.close();
    R.pid = b.dataset.page;
    R.focus = b.dataset.k;
    renderPage();
  };
}

function closeKbMenu() { for (const m of root.querySelectorAll(".lb-menu")) m.remove(); }
function kbSpec(node) {
  const el = node && (node.nodeType === 1 ? node : node.parentElement);
  if (!el || (el.closest && el.closest("input,textarea,select"))) return null;
  const row = el.closest(".lb-row[data-k]");
  if (row && view === "read" && R && R.work) {
    const ver = R.vers && R.vers[0];
    return { kind: "entry", key: row.dataset.k, work: R.work.path.slice(), lead: ver && ver.id, edition: ver && ver.path, el: row };
  }
  const entry = el.closest("[data-entry]");
  if (entry) {
    const bits = String(entry.dataset.entry || "").split("|");
    return { kind: "entry", work: (bits[0] || "").split("/").filter(Boolean), lead: bits[1] || "", key: bits[2] || "", el: entry };
  }
  const ed = el.closest(".lb-ed");
  if (ed && W) {
    const read = ed.querySelector("[data-read]");
    const id = (read && read.dataset.read) || "";
    const ver = (W.vers || []).find((v) => v.id === id);
    return { kind: "edition", id, work: W.path.slice(), lead: id, edition: ver && ver.path, el: ed };
  }
  const work = el.closest("[data-work]");
  if (work) return { kind: "work", work: String(work.dataset.work || "").split("/").filter(Boolean), lead: work.dataset.ed || "", el: work };
  if (el.closest(".lb-work") && W) return { kind: "work", work: W.path.slice(), el: el.closest(".lb-work") };
  return null;
}
async function copyOut(text) {
  try { if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text); } catch {}
  await kernel.call("device.copy", [text]).catch(() => {});
  toast(zh("Copied", "已複製", "已复制"));
}
async function shareOut(spec) {
  const ref = refOf(spec);
  const blurb = spec && spec.el ? String(spec.el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 240) : "";
  const text = [blurb, ref].filter(Boolean).join("\n");
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title: blurb.slice(0, 80) || zh("Knowledge", "知識", "知识"), text, url: ref });
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
  }
  const el = sheet(zh("Share", "分享", "分享"), `<p style="white-space:pre-wrap;word-break:break-word">${esc(text)}</p>`, `<button type="button" class="lb-btn pri" id="lb-sh-copy">${esc(zh("Copy", "複製", "复制"))}</button>`);
  const b = el.querySelector("#lb-sh-copy");
  if (b) b.onclick = () => { copyOut(text); el.close(); };
}
function refOf(spec) {
  const base = "eus:/" + (spec.work || []).join("/");
  if (spec.kind === "edition" && spec.id) return base + "/" + spec.id;
  if (spec.kind === "entry") return base + (spec.lead ? "/" + spec.lead : "") + (spec.key ? "#" + spec.key : "");
  return base;
}
function askKbNote(workPath, entryKey) {
  const el = sheet(zh("Add a note", "加一則筆記", "加一则笔记"), `<div class="lb-f"><label>${esc(zh("Note", "筆記", "笔记"))}</label><textarea class="lb-in" id="lb-nt" rows="4"></textarea></div>`, `<button type="button" class="lb-btn pri" id="lb-nsave">${esc(zh("Save", "儲存", "保存"))}</button>`);
  el.querySelector("#lb-nsave").onclick = async () => {
    const text = el.querySelector("#lb-nt").value.trim();
    if (!text || !workPath) return;
    try {
      const pub = kernel.id && kernel.id.pubHex;
      const prev = await kernel.db.resolveJSON([...workPath, ".overlays", pub]).catch(() => null);
      const claim = overlayClaim(pub, workPath, entryKey || "work", "note", text, "", prev);
      await kernel.db.writeJSON(claim.path, claim.body, { kind: "layer", name: "Notes" });
      el.close();
      toast(zh("Saved under your name.", "已記在你的名下。", "已记在你的名下。"));
      if (view === "read") renderPage();
    } catch (err) { toast(errText(err)); }
  };
}
async function keepSpec(spec) {
  if (spec.edition && spec.edition.length) return keep(spec.edition);
  const eds = await editionsOf(spec.work);
  const row = eds.find((r) => !isSourceCopy(r)) || eds[0];
  if (!row) return toast(zh("Nothing to keep offline", "沒有可離線保存的內容", "没有可离线保存的内容"));
  return keep(row.path);
}
function openKbMenu(spec, x, y) {
  if (!spec) return;
  closeKbMenu();
  const items = [];
  const add = (label, fn) => items.push({ label, fn });
  add(zh("Open", "開啟", "打开"), () => {
    if (spec.kind === "entry" && view === "read" && spec.el) spec.el.scrollIntoView({ block: "nearest" });
    else showWork(spec.work, spec.kind === "work" && !spec.lead ? undefined : { read: spec.kind !== "work", lead: spec.lead || spec.id || "", ref: spec.key || "" });
  });
  add(zh("Compare", "對照", "对照"), () => showWork(spec.work, { read: true, lead: spec.lead || spec.id || "", ref: spec.key || "" }));
  add(zh("Keep offline", "離線保存", "离线保存"), () => keepSpec(spec).catch((err) => toast(errText(err))));
  add(zh("Add a note", "加一則筆記", "加一则笔记"), () => askKbNote(spec.work, spec.kind === "entry" ? spec.key : spec.kind === "edition" ? spec.id : "work"));
  add(zh("Copy reference", "複製參照", "复制参照"), () => copyOut(refOf(spec)));
  add(zh("Share", "分享", "分享"), () => shareOut(spec));
  const m = document.createElement("div");
  m.className = "fx-menu lb-menu";
  m.innerHTML = items.map((it, i) => `<button type="button" data-i="${i}">${esc(it.label)}</button>`).join("");
  root.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(window.innerWidth - r.width - 8, x)) + "px";
  m.style.top = Math.max(8, Math.min(window.innerHeight - r.height - 8, y)) + "px";
  const close = () => { m.remove(); document.removeEventListener("pointerdown", away, true); };
  const away = (e) => { if (!m.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
  for (const b of m.querySelectorAll("[data-i]")) b.onclick = (e) => { e.stopPropagation(); close(); items[+b.dataset.i].fn(); };
}
bd.addEventListener("contextmenu", (e) => {
  const spec = kbSpec(e.target);
  if (!spec) return;
  e.preventDefault();
  openKbMenu(spec, e.clientX, e.clientY);
});
bd.addEventListener("click", (e) => {
  const crumb = e.target.closest("[data-crumb]");
  const go = e.target.closest("[data-go]");
  const work = e.target.closest("[data-work]");
  const entry = e.target.closest("[data-entry]");
  const cont = e.target.closest("[data-cont]");
  const drop = e.target.closest("[data-drop]");
  const langB = e.target.closest("[data-lang]");
  const tabB = e.target.closest("[data-tab]");
  if (tabB && view === "home") {
    homeTab = tabB.dataset.tab || "explore";
    if (here.length !== ROOT.length) { here = ROOT.slice(); q = ""; }
    showHome();
    return;
  }
  if (crumb && view !== "read") {
    here = crumb.dataset.crumb.split("/");
    if (here.length < ROOT.length) here = ROOT.slice();
    q = "";
    showHome();
    return;
  }
  if (langB && view === "home") { lang = langB.dataset.lang || ""; showHome(); return; }
  if (work && view === "home") { showWork(work.dataset.work.split("/"), work.dataset.ed ? { lead: work.dataset.ed } : undefined); return; }
  if (entry && view === "home") {
    const bits = String(entry.dataset.entry || "").split("|");
    showWork((bits[0] || "").split("/").filter(Boolean), { read: true, lead: bits[1] || "", ref: bits[2] || "" });
    return;
  }
  if (go && view === "home") { here = go.dataset.go.split("/"); q = ""; showHome(); return; }
  if (cont) {
    const parts = cont.dataset.cont.split("/").filter(Boolean);
    const st = state.works[cont.dataset.cont] || {};
    showWork([...ROOT, ...parts], { read: true, lead: (st.vers || [])[0], ref: st.pid || "" });
    return;
  }
  if (drop) {
    dropOffline(drop.dataset.drop.split("/")).then(() => showHome()).catch((err) => toast(errText(err)));
  }
});
let scrollT = 0;
bd.addEventListener("scroll", () => {
  if (view !== "read" || !R) return;
  clearTimeout(scrollT);
  scrollT = setTimeout(() => {
    const top = bd.scrollTop + 50;
    const row = [...bd.querySelectorAll(".lb-row[data-k]")].find((r) => r.offsetTop + r.offsetHeight > top);
    if (!row || !R) return;
    state.works[R.work.key] = Object.assign({}, state.works[R.work.key], { k: row.dataset.k });
    saveStateSoon();
  }, 600);
}, { passive: true });
container.addEventListener("keydown", (e) => {
  if (view !== "read" || e.target.closest("input,textarea,select") || root.querySelector(".lb-sheet")) return;
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    const b = bd.querySelector(e.key === "ArrowRight" ? ".lb-nav .nx" : ".lb-nav button:not(.nx)");
    if (b && !b.disabled) { e.preventDefault(); b.click(); }
  }
});

let laid = null;
let layT = 0;
if (typeof ResizeObserver === "function") {
  new ResizeObserver(() => {
    if (view !== "read" || !R || R.vers.length < 2 || prefs.layout !== "auto") return;
    const next = useLines();
    if (next === laid) return;
    clearTimeout(layT);
    layT = setTimeout(() => { if (view === "read" && useLines() !== laid) renderPage(); }, 80);
  }).observe(container);
}
let rescanT = 0;
kernel.db.watch(ROOT, () => {
  catCache = null;
  if (view !== "home") return;
  clearTimeout(rescanT);
  rescanT = setTimeout(() => { if (view === "home") showHome(); }, 2500);
});
return (async () => {
  try {
    if (LT.seedBundledCatalog) await LT.seedBundledCatalog(kernel.db, { prefix: ROOT }).catch(() => null);
    await loadPrivate();
    applyPrefs();
    const hit = await resolveTarget(Array.isArray(target) ? target : []);
    if (hit && hit.row.meta.kind === "edition") {
      const ref = (hit.ref || []).join(".");
      return showWork(hit.row.path.slice(0, -1), { read: true, lead: hit.row.path[hit.row.path.length - 1], ref });
    }
    if (hit && hit.row.meta.kind === "work") return showWork(hit.row.path);
    if (hit && hit.row.meta.kind === "shelf") { here = hit.row.path; return showHome(); }
    showHome();
  } catch (e) {
    failPanel(e, () => showHome());
  }
})();
});
